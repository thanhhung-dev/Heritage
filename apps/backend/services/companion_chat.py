"""Companion chat with evidence required for tour facts and visitor information."""
from __future__ import annotations

import asyncio
import json
import logging
import re
import unicodedata

import httpx

from apps.backend.ai.answering.conversation import (
    ConversationAnswer, dialogue_turns, evidence_cite_id, prompt_evidence,
    is_dialogue_question, is_scene_deictic, is_social_turn, prior_user_questions,
    retrieval_question, rewrite_followup, visible_answer,
)
from apps.backend.shared.common.config import chat_requires_sources
from apps.backend.services.chat_intent import has_visitor_info, is_visit_advice
from apps.backend.services.evidence_context import (
    ASSESS_CONTEXT_BUDGET, COMBINED_ANSWER_BUDGET, answer_budget, answer_max_tokens,
    compact_evidence, evidence_relevant, is_overview_question,
)
from apps.backend.integrations.answer_cache import CachedAnswer, RedisAnswerStore
from apps.backend.services.graph_index import evidence_relation_groups, is_relation_question
from apps.backend.services.heritage_graph import grounded_follow_ups
from apps.backend.services.tour_guide import guide_stories
from apps.backend.services.stage_time import stage_timer
from apps.backend.services.tour_scope import normalized, question_outside_area, resolve_area, scoped_refusal
from apps.backend.services.web_research import (
    WEB_LABEL, ResearchResult, assess_evidence, research_heritage, search_assessment, web_search_requested,
)

log = logging.getLogger(__name__)


class CompanionChatError(RuntimeError):
    def __init__(self, status: int, detail: str):
        self.status = status
        self.detail = detail
        super().__init__(detail)


def _assemble_evidence(
    internal, web, question: str = "", *, focus: str = "", area_title: str = "", budget: int | None = None,
) -> tuple[list, str]:
    """Keep each retained citation attached to its verbatim excerpt within the prompt budget."""
    if not web:
        target = budget if budget is not None else answer_budget(question)
        pack = compact_evidence(internal, question, focus=focus, area_title=area_title, budget=target)
        return pack.evidence, pack.context

    selected = []
    selected_ids = set()
    web_blocks = []
    used = 0
    for item in web:
        source_id = evidence_cite_id(item)
        block = f"[Passage {source_id}]\n{item.text}"
        cost = len(block) + (2 if web_blocks else 0)
        if source_id not in selected_ids and used + cost <= 1600:
            selected.append(item)
            selected_ids.add(source_id)
            web_blocks.append(block)
            used += cost

    total_limit = budget if budget is not None else COMBINED_ANSWER_BUDGET
    remaining = max(0, total_limit - (used + (2 if web_blocks else 0)))
    filtered_internal = [item for item in internal if evidence_cite_id(item) not in selected_ids]
    context = "\n\n".join(web_blocks)
    if filtered_internal and remaining >= 180:
        internal_pack = compact_evidence(
            filtered_internal, question, focus=focus, area_title=area_title, budget=remaining,
        )
        if internal_pack.context:
            selected.extend(internal_pack.evidence)
            context = f"{context}\n\n{internal_pack.context}" if context else internal_pack.context
    return selected, context


async def answer_as_companion(
    request, generate, generation_details, *, reply_context=None, on_status=None, repository=None,
    answer_cache: RedisAnswerStore | None = None,
) -> dict:
    question = original_question = request.message.strip()
    if not question:
        raise CompanionChatError(400, "message trống")

    force_web = web_search_requested(question)
    history = [item.model_dump() for item in request.conversation_context]
    area_id = request.active_area_id
    area = resolve_area(area_id) if area_id else None
    viewing = {"area_title": area.title} if area else {}
    if reply_context:
        viewing.update({
            "scene_id": reply_context.scene_id,
            "scene_key": reply_context.scene_key,
            "scene_title": reply_context.scene_title,
            "mode": reply_context.mode,
            "highlight_id": reply_context.highlight_id,
            "selected_point_title": reply_context.highlight_title,
            "selected_point_description": reply_context.highlight_description,
        })
    elif isinstance(request.scene_context, dict):
        viewing["client_scene_hint"] = request.scene_context

    snapshot = reply_context.model_copy(update={"story_id": None}).model_dump() if reply_context else None

    def unconfirmed_answer(message: str):
        return {'answer': message, 'answer_type': 'insufficient_evidence', 'sources': [],
                'active_area_id': area_id, 'reply_context': snapshot, 'follow_up_questions': [],
                'resolution_status': 'not_found'}

    def blocked_research(research):
        if research.status == 'out_of_scope':
            return {'answer': scoped_refusal(area) if area else
                    'Mình hỗ trợ tìm hiểu văn hóa, lịch sử và di sản. Bạn muốn tìm hiểu di sản nào?',
                    'answer_type': 'out_of_scope', 'sources': [], 'active_area_id': area_id,
                    'reply_context': snapshot, 'follow_up_questions': [], 'resolution_status': 'resolved'}
        if research.status == 'scope_unverified':
            return {'answer': 'Bạn muốn hỏi về nhân vật, hiện vật hoặc chi tiết nào'
                    + (f' tại {area.title}' if area else '') + '? Bạn nói rõ tên hoặc đối tượng giúp mình nhé.',
                    'answer_type': 'clarification', 'sources': [], 'active_area_id': area_id,
                    'reply_context': snapshot, 'follow_up_questions': [], 'resolution_status': 'not_found'}
        return None

    turns = dialogue_turns(history)
    if not turns and is_social_turn(question):
        return {"answer": "Mình là trợ lý AI HeritageGraph.", "answer_type": "conversation", "sources": [],
                "active_area_id": area_id, "reply_context": snapshot, "follow_up_questions": [],
                "resolution_status": "unverified"}
    evidence = []
    retrieval_failed = False
    knowledge_fallback = False
    context = ""
    research_status = "not_required"
    fingerprint = None
    public_story = None
    recall = is_dialogue_question(question)
    social_turn = is_social_turn(question)
    if turns and not social_turn:
        try:
            with stage_timer("rewrite"):
                resolution = await asyncio.to_thread(
                    rewrite_followup, question, history, generate, viewing=viewing, generation_details=generation_details,
                )
        except TimeoutError:
            raise
        except httpx.HTTPError as error:
            log.warning("companion_resolution_failed reason=llm_unavailable error_type=%s", type(error).__name__)
            raise CompanionChatError(503, "Model trả lời hiện chưa sẵn sàng. Bạn thử gửi lại sau ít giây nhé.") from None
        except Exception as error:
            log.warning("companion_resolution_failed reason=invalid_resolution error_type=%s detail=%s",
                        type(error).__name__, str(error)[:200])
            raise CompanionChatError(503, "AI hiện chưa xác định được ngữ cảnh. Bạn thử gửi lại nhé.") from None
        if resolution.decision == "clarify":
            return {"answer": resolution.clarification_question, "answer_type": "clarification", "sources": [],
                    "active_area_id": area_id, "reply_context": snapshot, "follow_up_questions": [],
                    "resolution_status": "not_found"}
        question = resolution.standalone_question
        recall = resolution.decision == "recall"
        social_turn = resolution.decision == "social"

    advice = is_visit_advice(original_question) or is_visit_advice(question)
    visitor_info = has_visitor_info(original_question) or has_visitor_info(question)
    force_web = force_web or advice

    plain_task = re.match(
        r"^(?:noi chuyen\b|dich (?:cau|doan|sang)\b|"
        r"ke (?:chuyen cuoi|mot cau chuyen)\b|viet (?:ma|code|tho)\b)",
        normalized(question),
    )
    factual_turn = not plain_task and not social_turn and not recall
    require_evidence = bool(factual_turn and (area or visitor_info or chat_requires_sources()))
    retrieve = repository is not None and factual_turn
    if retrieve:
        if area and (destination := question_outside_area(question, area)):
            return {"answer": scoped_refusal(area, destination), "answer_type": "out_of_scope",
                    "sources": [], "active_area_id": area_id, "reply_context": snapshot,
                    "follow_up_questions": [], "resolution_status": "resolved"}
        links = reply_context.passage_links if reply_context and reply_context.highlight_id else None
        focus = (reply_context.highlight_title or "") if reply_context and reply_context.highlight_id else ""
        scene_title = (reply_context.scene_title or "") if reply_context and is_scene_deictic(question) and not visitor_info else ""
        effective_focus = "" if visitor_info else focus or scene_title
        area_title = area.title if area else ""
        narrowed = bool(scene_title) and not (reply_context and reply_context.highlight_id is not None)
        widened = False
        if (answer_cache is not None and area and reply_context and request.tour_context
                and request.heritage_id and not history and not force_web and not visitor_info
                and not is_relation_question(question)
                and request.heritage_context is None and request.scene_context is None):
            public_story = next((story for story in guide_stories(
                area.id, reply_context.scene_title, reply_context.highlight_title,
            ) if story.question == question
                and (reply_context.story_id is None or story.id == reply_context.story_id)), None)
            if public_story:
                fingerprint = {
                    "policy": "companion-public-v3-evidence",
                    "question": unicodedata.normalize("NFC", question),
                    "heritage_id": request.heritage_id, "area": area.id, "use_rag": request.use_rag,
                    "snapshot": reply_context.model_dump(mode="json"),
                    "selected_point_description": reply_context.highlight_description,
                    "passage_links": reply_context.passage_links,
                    "story": public_story.model_dump(mode="json"),
                }
                with stage_timer("answer_cache"):
                    cached = await answer_cache.load(fingerprint)
                story_ids = {str(item) for item in public_story.source_ids}
                cited = {str(item.get("passage_id") or "") for item in (cached.sources if cached else ())}
                if cached and cached.sources and set(cached.source_ids) == story_ids == cited:
                    log.info("companion_answer_cache outcome=hit")
                    recent = {normalized(item) for item in request.recent_suggestions}
                    return {"answer": cached.answer, "answer_type": "answered",
                        "sources": list(cached.sources), "active_area_id": area_id, "reply_context": snapshot,
                        "follow_up_questions": [item for item in cached.follow_up_questions
                                                if normalized(item) not in recent],
                        "resolution_status": "resolved"}
        search_text = retrieval_question(
            question, area_title=area_title, scene_title=scene_title, artifact_title=focus,
        )
        if request.use_rag:
            if on_status:
                on_status("searching")
            options = {"active_area_id": area_id} if area_id else {}
            options["limit"] = 6 if is_overview_question(question) else 4
            if links is not None:
                options["passage_links"] = links
            try:
                with stage_timer("retrieval"):
                    result = await repository.search_evidence(search_text, **options)
                evidence = [item for item in result.evidence
                    if (not area_id or getattr(item, "active_area_id", None) == area_id)
                    and (links is None or str(item.id) in links)]
            except Exception as error:
                retrieval_failed = True
                log.warning("companion_retrieval_failed error_type=%s", type(error).__name__)
        names = area.names if area else ()
        assess_pack = compact_evidence(
            evidence, question, focus=effective_focus, area_title=area_title,
            budget=ASSESS_CONTEXT_BUDGET, expanded_budget=answer_budget(question),
        )
        evidence = assess_pack.evidence
        context = assess_pack.assessment_context
        if evidence and not force_web and not evidence_relevant(question, evidence, focus, scene_title, area_title):
            evidence, context = [], ""


        searched_web = False

        async def widen_to_area() -> bool:
            nonlocal evidence, context, widened
            if not narrowed or widened or not request.use_rag:
                return False
            widened = True
            broad_text = retrieval_question(question, area_title=area_title)
            broad_options = {"active_area_id": area_id} if area_id else {}
            broad_options["limit"] = 6 if is_overview_question(question) else 4
            try:
                with stage_timer("retrieval_area_fallback"):
                    broad_result = await repository.search_evidence(broad_text, **broad_options)
            except Exception as error:
                log.warning("companion_area_fallback_failed error_type=%s", type(error).__name__)
                return False
            existing_ids = {str(item.id) for item in evidence}
            broad_items = [
                item for item in broad_result.evidence
                if (not area_id or getattr(item, "active_area_id", None) == area_id)
                and str(item.id) not in existing_ids
            ]
            if not broad_items:
                return False
            broad_pack = compact_evidence(
                broad_items, question, focus="", area_title=area_title,
                budget=ASSESS_CONTEXT_BUDGET, expanded_budget=answer_budget(question),
            )
            if not broad_pack.evidence:
                return False
            evidence = list(broad_pack.evidence)
            context = broad_pack.assessment_context
            return True

        if not evidence and not force_web:
            await widen_to_area()

        visitor_checked_context = None
        visitor_coverage = "none"

        async def visitor_evidence_sufficient() -> bool:
            nonlocal visitor_checked_context, visitor_coverage
            if not context.strip():
                return False
            if context != visitor_checked_context:
                # This gate runs independently of Tavily availability. A historical
                # passage mentioning the place cannot stand in for ticket/hours evidence.
                assessed_question = search_assessment(question, area_title=area_title).resolved_question
                assessment = await assess_evidence(
                    assessed_question, context=context, area_title=area_title,
                    generate=generate, generation_details=generation_details,
                )
                visitor_checked_context = context
                visitor_coverage = assessment.coverage
            return visitor_coverage == "sufficient"

        if visitor_info and not force_web:
            force_web = not await visitor_evidence_sufficient()

        async def lookup_web(reason: str) -> ResearchResult:
            nonlocal evidence, context, research_status, searched_web
            internal_count = len(evidence)
            searched_web = True
            if on_status:
                on_status("analyzing")
            with stage_timer("tavily"):
                research = await research_heritage(
                    question, area_title, names, area_id=area_id or "", context=context,
                    focus=effective_focus, generate=generate, generation_details=generation_details,
                    on_status=on_status, force=True, assessment=search_assessment(
                        question, area_title=area_title,
                        scene_title=reply_context.scene_title if reply_context else "",
                        artifact_title=focus,
                    ),
                    internal_evidence=() if reason == 'model_insufficient_evidence' else tuple(evidence),
                )
            research_status = research.status
            if research.internal_source_ids is not None:
                retained_ids = set(research.internal_source_ids)
                # Preserve atomic relation bundles when at least one supported link is retained.
                for item in evidence:
                    group = set(getattr(item, 'relation_group', ()))
                    if group & retained_ids:
                        retained_ids.update(group)
                evidence = [item for item in evidence if item.id in retained_ids]
                evidence, context = _assemble_evidence(evidence, (), question,
                    focus=effective_focus, area_title=area_title)
            if research.evidence:
                evidence, context = _assemble_evidence(
                    evidence, research.evidence, question, focus=effective_focus, area_title=area_title,
                )
            web_count = sum(item.to_source().get('source_type') == 'web' for item in evidence)
            log.info("companion_web_fallback status=%s reason=%s internal_evidence_count=%d "
                     "web_evidence_count=%d web_returned_count=%d evidence_count=%d",
                     research_status, reason, internal_count, web_count,
                     len(research.evidence), len(evidence))
            return research

        if force_web or not evidence:
            research = await lookup_web('forced_web' if force_web else
                                        'retrieval_failed' if retrieval_failed else 'no_internal_evidence')
            if blocked := blocked_research(research):
                return blocked
            if not evidence:
                if require_evidence:
                    return unconfirmed_answer('Chi tiết này cần được kiểm tra thêm trong tư liệu của địa điểm. '
                                              'Mình chưa có nguồn phù hợp để xác nhận.')
                knowledge_fallback = True
                log.info('companion_knowledge_fallback reason=no_internal_or_web_evidence')
        else:
            research_status = "not_needed"

        if visitor_info and not await visitor_evidence_sufficient():
            return unconfirmed_answer('Mình chưa xác nhận được thông tin tham quan bạn hỏi từ nguồn '
                                      'phù hợp với địa điểm, thời điểm và điều kiện được hỏi. '
                                      'Bạn nên kiểm tra thông báo chính thức trước khi đi.')

    if require_evidence and not (evidence and context.strip()):
        return unconfirmed_answer('Mình chưa có đủ tư liệu phù hợp để xác nhận câu trả lời cho câu hỏi này.')

    answer_evidence = []

    def infer():
        answer_context = '' if knowledge_fallback else context
        answer_history = [] if answer_context and not recall else history
        groups = () if knowledge_fallback else evidence_relation_groups(evidence)
        raw = generate(question=original_question, resolved_question=question, dialogue_recall=recall,
                       context=answer_context, conversation=True, max_tokens=answer_max_tokens(question),
                       retrieval_status=('knowledge_fallback' if knowledge_fallback else
                                         'available' if evidence else 'not_required'),
                       active_area_id=area_id, user_history=prior_user_questions(answer_history),
                       dialogue=dialogue_turns(answer_history),
                       selected_point_title=reply_context.highlight_title if reply_context else None,
                       viewing_context=json.dumps(viewing, ensure_ascii=False) if viewing else None,
                       **({'relation_groups': groups} if groups else {}))
        # Providers keep details in thread-local state; read them in the generating thread.
        return raw, generation_details()

    def parse(raw, details):
        nonlocal answer_evidence
        answer_evidence = prompt_evidence(evidence, details)
        if getattr(details, "truncated", False) is True:
            raise ValueError("Truncated answer")
        parsed = ConversationAnswer.model_validate_json(raw)
        if parsed.answer_type == 'out_of_scope' and not (area and question_outside_area(question, area)):
            # Only the scope gate or an explicit other destination can justify refusal.
            return parsed.model_copy(update={
                'answer_type': 'insufficient_evidence',
                'answer': 'Mình chưa xác nhận được thông tin phù hợp với câu hỏi này.',
            })
        return parsed

    def unverified_answer(answer):
        kind = answer.answer_type if answer.answer_type in {'insufficient_evidence', 'out_of_scope'} else 'conversation'
        return {'answer': visible_answer(answer.answer), 'answer_type': kind, 'sources': [],
                'active_area_id': area_id, 'reply_context': snapshot, 'follow_up_questions': [],
                'resolution_status': ('not_found' if kind == 'insufficient_evidence' else
                                      'resolved' if kind == 'out_of_scope' else 'unverified')}

    async def missing_answer():
        nonlocal knowledge_fallback
        # Model memory cannot repair an incomplete chain of historical evidence.
        if any(getattr(item, 'relation_group', ()) for item in evidence):
            return unconfirmed_answer('Mình chưa xác nhận được đầy đủ các mắt xích của quan hệ này. '
                                      'Bạn muốn tìm hiểu riêng nhân vật hay sự kiện nào trước?')
        if require_evidence:
            return unconfirmed_answer('Mình chưa thể xác nhận chi tiết này từ tư liệu vừa tra được. '
                                      'Mình cần thêm bằng chứng phù hợp để trả lời.')
        knowledge_fallback = True
        log.info('companion_knowledge_fallback reason=grounded_answer_unavailable')
        if on_status:
            on_status('synthesizing')
        try:
            with stage_timer('knowledge_fallback'):
                fallback = parse(*await asyncio.to_thread(infer))
        except Exception as error:
            log.warning('companion_generation_failed error_type=%s', type(error).__name__)
            raise CompanionChatError(503, 'AI hiện chưa tạo được câu trả lời hoàn chỉnh. Bạn thử gửi lại nhé.') from None
        return unverified_answer(fallback)

    if on_status:
        on_status("synthesizing")
    try:
        with stage_timer("generation"):
            answer = parse(*await asyncio.to_thread(infer))
    except Exception as error:
        log.warning("companion_generation_failed error_type=%s", type(error).__name__)
        raise CompanionChatError(503, "AI hiện chưa tạo được câu trả lời hoàn chỉnh. Bạn thử gửi lại nhé.") from None

    if knowledge_fallback:
        return unverified_answer(answer)

    if retrieve and answer.answer_type == "insufficient_evidence" and not searched_web:
        if await widen_to_area():
            if on_status:
                on_status("synthesizing")
            try:
                answer = parse(*await asyncio.to_thread(infer))
            except Exception as error:
                log.warning("companion_generation_failed error_type=%s", type(error).__name__)
                raise CompanionChatError(503, "AI hiện chưa tạo được câu trả lời hoàn chỉnh. Bạn thử gửi lại nhé.") from None
    if retrieve and answer.answer_type == "insufficient_evidence" and not searched_web:
        research = await lookup_web('model_insufficient_evidence')
        if blocked := blocked_research(research):
            return blocked
        if not research.evidence:
            return await missing_answer()
        if on_status:
            on_status("synthesizing")
        try:
            answer = parse(*await asyncio.to_thread(infer))
        except Exception as error:
            log.warning("companion_generation_failed error_type=%s", type(error).__name__)
            raise CompanionChatError(503, "AI hiện chưa tạo được câu trả lời hoàn chỉnh. Bạn thử gửi lại nhé.") from None
    if answer.answer_type == "out_of_scope":
        return {"answer": scoped_refusal(area) if area else answer.answer, "answer_type": "out_of_scope",
                "sources": [], "active_area_id": area_id, "reply_context": snapshot, "follow_up_questions": [],
                "resolution_status": "resolved"}
    if answer.answer_type == "conversation":
        if require_evidence or any(getattr(item, 'relation_group', ()) for item in evidence):
            return await missing_answer()
        return {"answer": answer.answer, "answer_type": "conversation", "sources": [],
                "active_area_id": area_id, "reply_context": snapshot, "follow_up_questions": [],
                "resolution_status": "unverified"}

    if retrieve and answer.answer_type == "insufficient_evidence":
        return await missing_answer()


    sources = [item.to_source() for item in answer_evidence]
    if require_evidence and not sources:
        return await missing_answer()
    spoken = visible_answer(answer.answer) if sources else answer.answer
    internal = [item for item in answer_evidence if item.to_source().get("source_type") != "web"]
    evidence_ids = [evidence_cite_id(item) for item in answer_evidence]
    questions = grounded_follow_ups(
        question, spoken, internal, area_title=area.title if area else "",
        focus_title=(reply_context.highlight_title or "") if reply_context else "",
        recent_suggestions=request.recent_suggestions,
    ) if sources and area else []
    if (fingerprint is not None and public_story and answer_cache is not None
            and research_status == "not_needed" and sources
            and set(public_story.source_ids) == set(evidence_ids)
            and len(evidence_ids) <= 8 and all(len(sid) <= 200 for sid in evidence_ids)):
        public_questions = grounded_follow_ups(
            question, spoken, internal, area_title=area.title,
            focus_title=(reply_context.highlight_title or "") if reply_context else "",
        ) if request.recent_suggestions else questions
        await answer_cache.save(fingerprint, CachedAnswer(
            version=1, answer=spoken, source_ids=evidence_ids, sources=sources,
            follow_up_questions=public_questions,
        ))
    if any(source.get("source_type") == "web" for source in sources):
        spoken = f"{WEB_LABEL}\n\n{spoken}"
    return {
        "answer": spoken, "answer_type": "answered" if sources else "conversation", "sources": sources,
        "active_area_id": area_id, "reply_context": snapshot, "follow_up_questions": questions,
        "resolution_status": "resolved" if sources else "unverified",
    }
