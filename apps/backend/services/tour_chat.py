"""Area-locked tour application service; independent of the HTTP adapter."""
from __future__ import annotations

import asyncio
import json
import logging
import re
import time
import unicodedata
from collections.abc import Callable

import httpx

from apps.backend.ai.answering.conversation import (
    ConversationAnswer, append_graph_follow_up_hint, prompt_evidence,
    dialogue_turns, is_dialogue_question, is_scene_deictic, is_social_turn, is_visitor_ops,
    prior_user_questions, rewrite_followup, visible_answer,
)
from apps.backend.shared.common.config import chat_requires_sources, chat_timeout_seconds
from apps.backend.services.chat_intent import is_visit_advice
from apps.backend.services.companion_chat import CompanionChatError, answer_as_companion
from apps.backend.integrations.answer_cache import CachedAnswer, RedisAnswerStore
from apps.backend.services.stage_time import stage_timer
from apps.backend.services.evidence_context import (
    ASSESS_CONTEXT_BUDGET, COMBINED_ANSWER_BUDGET, answer_budget, answer_max_tokens,
    compact_evidence, is_overview_question,
)
from apps.backend.services.heritage_graph import grounded_follow_ups
from apps.backend.services.graph_index import evidence_relation_groups
from apps.backend.services.tour_guide import GUIDE_STORIES, TourFocus, guide_stories
from apps.backend.services.tour_scope import (
    allowed_output, allowed_tour_output, normalized,
    question_outside_area, resolve_area, scoped_missing, scoped_refusal,
)
from apps.backend.services.web_research import WEB_LABEL, research_heritage, search_assessment, web_search_requested


class TourChatError(RuntimeError):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status = status
        self.detail = detail


log = logging.getLogger(__name__)


async def answer_in_area(
    request, repository, generate, generation_details, *, reply_context=None,
    on_status: Callable[[str], None] | None = None,
    answer_cache: RedisAnswerStore | None = None,
) -> dict:
    timeout = chat_timeout_seconds()
    try:
        return await asyncio.wait_for(
            _answer_in_area(request, repository, generate, generation_details,
                            reply_context=reply_context, on_status=on_status, answer_cache=answer_cache),
            timeout=timeout,
        )
    except TimeoutError as error:
        raise TourChatError(504, f"AI phản hồi quá thời gian chờ {timeout:g} giây. Vui lòng thử lại.") from error


async def _answer_in_area(
    request, repository, generate, generation_details, *, reply_context=None,
    on_status: Callable[[str], None] | None = None,
    answer_cache: RedisAnswerStore | None = None,
) -> dict:
    if not chat_requires_sources():
        try:
            return await answer_as_companion(request, generate, generation_details,
                reply_context=reply_context, on_status=on_status, repository=repository,
                answer_cache=answer_cache)
        except CompanionChatError as error:
            raise TourChatError(error.status, error.detail) from None
    started = asyncio.get_running_loop().time()
    answer_deadline = started + chat_timeout_seconds() - 2
    area = resolve_area(request.active_area_id)
    question = original_question = request.message.strip()
    if not question:
        raise TourChatError(400, "message trống")

    history = [item.model_dump() for item in request.conversation_context]
    resolution = None
    recall = is_dialogue_question(question)
    if dialogue_turns(history):
        viewing = {"area_title": area.title}
        if reply_context:
            viewing.update(
                scene_title=reply_context.scene_title,
                selected_point_title=reply_context.highlight_title,
                selected_point_description=reply_context.highlight_description,
            )
        try:
            with stage_timer("rewrite"):
                resolution = await asyncio.to_thread(
                    rewrite_followup, question, history, generate, viewing=viewing, generation_details=generation_details,
                )
        except TimeoutError:
            raise
        except httpx.HTTPError as error:
            log.warning("tour_resolution_failed reason=llm_unavailable error_type=%s", type(error).__name__)
            raise TourChatError(503, "Model trả lời hiện chưa sẵn sàng. Bạn thử gửi lại sau ít giây nhé.") from None
        except Exception as error:
            log.warning("tour_resolution_failed reason=invalid_resolution error_type=%s", type(error).__name__)
            raise TourChatError(503, "AI hiện chưa xác định được ngữ cảnh. Bạn thử gửi lại nhé.") from None
        question = resolution.standalone_question
        recall = resolution.decision == "recall"
    user_history = prior_user_questions(history)
    dialogue = dialogue_turns(history)
    selected_marker = bool(reply_context and reply_context.highlight_id is not None)
    links = reply_context.passage_links if selected_marker else None
    focus = TourFocus(title=reply_context.highlight_title or "Điểm đang chọn") if selected_marker else None
    unmapped_marker = selected_marker and not links
    destination = question_outside_area(question, area)
    social = is_social_turn(question)

    def response(text, kind, sources=(), questions=(), graph_context=None, evidence=(), *, story_complete=True):
        if any(source.get("source_type") == "web" for source in sources):
            text = f"{WEB_LABEL}\n\n{text}"
            story_complete = False
        snapshot = reply_context.model_copy(update={
            "story_id": reply_context.story_id if kind == "answered" and story_complete else None,
        }).model_dump() if reply_context else None
        return {
            "answer": text, "answer_type": kind, "sources": list(sources),
            "active_area_id": area.id,
            "reply_context": snapshot,
            "follow_up_questions": list(questions)[:2] if kind == "answered" else [],
            "resolution_status": "not_found" if kind in {"insufficient_evidence", "clarification"} else "resolved",
        }

    if resolution and resolution.decision == "clarify":
        return response(resolution.clarification_question, "clarification")
    ops = is_visitor_ops(question)
    advice = is_visit_advice(original_question) or is_visit_advice(question)
    force_web = web_search_requested(original_question) or web_search_requested(question) or advice

    scene_hint = request.scene_context
    if reply_context:
        scene_hint = {"title": reply_context.scene_title, "key": reply_context.scene_key,
                      "mode": reply_context.mode, "highlight_title": reply_context.highlight_title or "",
                      "narration": request.tour_context.narration}
        scene_hint["completed_stories"] = "; ".join(
            story.label for (area_id, _, _), stories in GUIDE_STORIES.items() if area_id == area.id
            for story in stories if story.id in request.tour_context.completed_story_ids
        )[:200]

    evidence = []
    graph_context = []
    narrowed = False
    widened = False
    if not social and destination is None and not unmapped_marker and not recall:
        search_question = question
        scene_title = scene_hint.get("title") if isinstance(scene_hint, dict) else None
        scene_reference = is_scene_deictic(question)
        if focus:
            search_question += f"\nĐiểm đang chọn: {focus.title}"
        elif ((scene_reference or (reply_context and reply_context.story_id))
              and isinstance(scene_title, str) and scene_title.strip() and allowed_output(scene_title)):
            search_question += f"\nCảnh đang xem: {scene_title[:200]}"
            narrowed = True
            if reply_context and reply_context.highlight_title:
                search_question += f"\nĐiểm được chọn: {reply_context.highlight_title}"
        try:
            search_options = {"active_area_id": area.id, "limit": 6 if is_overview_question(question) else 4}
            if links is not None:
                search_options["passage_links"] = links
            if on_status is not None:
                search_options["on_status"] = on_status
            result = await repository.search_evidence(search_question, **search_options)
        except Exception as error:
            # Never replace unavailable area evidence with unscoped/model-memory facts.
            raise TourChatError(503, "Kho dữ liệu của khu vực đang tham quan hiện không khả dụng.") from error
        evidence = [
            item for item in result.evidence
            if getattr(item, "active_area_id", None) == area.id
            and (links is None or str(item.id) in links)
        ]
        graph_context = result.graph_context

    async def widen_to_area() -> bool:
        nonlocal evidence, graph_context, widened
        if not narrowed or widened or selected_marker or social or destination is not None or recall:
            return False
        widened = True
        broad_options: dict = {"active_area_id": area.id, "limit": 6 if is_overview_question(question) else 4}
        if on_status is not None:
            broad_options["on_status"] = on_status
        try:
            broad_result = await repository.search_evidence(question, **broad_options)
        except Exception:
            return False
        existing_ids = {str(item.id) for item in evidence}
        broad_items = [
            item for item in broad_result.evidence
            if getattr(item, "active_area_id", None) == area.id and str(item.id) not in existing_ids
        ]
        if not broad_items:
            return False
        evidence = broad_items
        graph_context = broad_result.graph_context
        return True

    if not evidence and not force_web:
        await widen_to_area()

    story = next((story for story in guide_stories(area.id, reply_context.scene_title, reply_context.highlight_title)
                  if story.id == reply_context.story_id), None) if reply_context else None
    required_ids = frozenset(str(sid) for sid in story.source_ids) if story else frozenset()
    focus_title = focus.title if focus else ""
    web_assessment = search_assessment(
        question, area_title=area.title,
        scene_title=reply_context.scene_title if reply_context else "",
        artifact_title=(reply_context.highlight_title or "") if selected_marker else "",
    )

    web_evidence = ()
    research_status = "disabled"
    internal_assessment_context = ""
    searched_web = False
    if not social and destination is None and not recall:
        assess_pack = compact_evidence(
            evidence, question, focus=focus_title, area_title=area.title,
            budget=ASSESS_CONTEXT_BUDGET, id_fn=lambda item: str(item.id), required_ids=required_ids,
        )
        internal_assessment_context = assess_pack.assessment_context
        if force_web or not evidence:
            research_options: dict = {"on_status": on_status} if on_status is not None else {}
            research = await research_heritage(
                question, area.title, area.names, area_id=area.id,
                context=internal_assessment_context,
                focus=focus_title, generate=generate, generation_details=generation_details,
                force=True, assessment=web_assessment, **research_options,
            )
            web_evidence = research.evidence
            research_status = research.status
            searched_web = True
            if research_status == "out_of_scope":
                return response(scoped_refusal(area), "out_of_scope")
            if research_status == "scope_unverified":
                return response(f"Bạn muốn hỏi về nhân vật, hiện vật hoặc chi tiết nào tại {area.title}? "
                                "Bạn nói rõ tên hoặc đối tượng giúp mình nhé.", "clarification")
        else:
            research_status = "not_needed"
    if unmapped_marker and not web_evidence and not recall:
        return response(scoped_missing(area), "insufficient_evidence")

    # Compact verbatim spans per passage while preserving original evidence objects and IDs.
    answer_pack = None
    if web_evidence:
        internal_pack = compact_evidence(
            evidence, question, focus=focus_title, area_title=area.title,
            budget=1400, id_fn=lambda item: str(item.id), required_ids=required_ids,
        )
        selected = list(internal_pack.evidence)
        context = internal_pack.context
        for item in web_evidence:
            block = f"[Passage {item.id}]\n{item.text}"
            if len(context) + len(block) + (2 if context else 0) <= COMBINED_ANSWER_BUDGET:
                selected.append(item)
                context += ("\n\n" if context else "") + block
    else:
        answer_pack = compact_evidence(
            evidence, question, focus=focus_title, area_title=area.title,
            budget=answer_budget(question), id_fn=lambda item: str(item.id), required_ids=required_ids,
        )
        selected = list(answer_pack.evidence)
        context = internal_assessment_context if research_status == "not_needed" else answer_pack.context

    evidence = selected
    if selected_marker and not evidence and not social and destination is None and not dialogue:
        return response(scoped_missing(area), "insufficient_evidence")
    if ops and not evidence and not web_evidence and not social and destination is None and not recall:
        return response(
            "Mình chưa tra được thông tin hiện hành về câu này. "
            "Bạn xem thông báo chính thức của điểm tham quan nhé.",
            "insufficient_evidence",
        )
    ids = {str(item.id) for item in evidence}
    story_evidence_missing = bool(story and not set(story.source_ids) <= ids)

    def attach_graph(base_context: str) -> tuple[str, list]:
        accepted = []
        out = base_context
        for item in graph_context:
            lineage = {str(value) for value in item.get("source_passage_ids", [])}
            block = json.dumps(item, ensure_ascii=False)
            if lineage and lineage <= ids and allowed_output(block) and len(out) + len(block) + 2 <= 3400:
                out += "\n\n" + block
                accepted.append(item)
        return append_graph_follow_up_hint(out, accepted), accepted

    context, accepted_graph = attach_graph(context)
    viewing_context = None
    if reply_context:
        viewing_context = json.dumps({
            "scene_title": reply_context.scene_title,
            "selected_point_title": reply_context.highlight_title,
            "selected_point_description": reply_context.highlight_description,
        }, ensure_ascii=False)

    def grounded(answer, reference_ids):
        spoken = visible_answer(answer.answer)
        if (spoken and reference_ids and not story_evidence_missing
                and (not story or set(story.source_ids) <= set(reference_ids))
                and allowed_tour_output(spoken, "answered", area)):
            return spoken, reference_ids
        return None

    fingerprint = None
    public_story = None
    if answer_cache is not None:
        cache_question = " ".join(unicodedata.normalize("NFC", question).split())
        if reply_context and request.tour_context and request.heritage_id:
            public_story = next((item for item in guide_stories(
                area.id, reply_context.scene_title, reply_context.highlight_title,
            ) if " ".join(unicodedata.normalize("NFC", item.question).split()) == cache_question
                and (reply_context.story_id is None or item.id == reply_context.story_id)), None)
        if history:
            bypass = "history"
        elif not reply_context or not request.tour_context or not request.heritage_id:
            bypass = "unverified_context"
        elif social or destination is not None or recall or not public_story:
            bypass = "not_public_question"
        elif web_evidence or research_status not in {"disabled", "not_needed"}:
            bypass = "web_research"
        elif (not evidence or story_evidence_missing or not set(public_story.source_ids) <= ids
              or any(item.to_source().get("source_type") == "web" for item in evidence)):
            bypass = "missing_internal_evidence"
        else:
            bypass = None
            fingerprint = {
                "question": cache_question, "language": "vi", "use_rag": request.use_rag,
                "heritage_id": request.heritage_id, "area": area.id,
                "snapshot": reply_context.model_dump(mode="json"),
                "passage_links": reply_context.passage_links,
                "public_story": public_story.model_dump(mode="json"),
                "scene_hint": scene_hint, "viewing_context": viewing_context,
                "context": context, "graph": accepted_graph,
                "evidence": [{"id": str(item.id), "text": item.text,
                              "source": {key: value for key, value in item.to_source().items() if key != "score"}}
                             for item in evidence],
            }
            started = time.perf_counter()
            cached = await answer_cache.load(fingerprint)
            checked = grounded(cached, cached.source_ids) if cached and set(cached.source_ids) <= ids else None
            if checked and not set(public_story.source_ids) <= set(cached.source_ids):
                checked = None
            log.info("answer_cache_lookup outcome=%s seconds=%.4f",
                     "hit" if checked else "rejected" if cached else "miss", time.perf_counter() - started)
            if checked:
                spoken, source_ids = checked
                internal_evidence = [item for item in evidence if str(item.id) in source_ids
                                  and item.to_source().get("source_type") != "web"]
                questions = grounded_follow_ups(
                    question, spoken, internal_evidence, area_title=area.title,
                    focus_title=focus.title if focus else "",
                    recent_suggestions=request.recent_suggestions,
                )
                return response(spoken, "answered",
                                [item.to_source() for item in evidence if str(item.id) in source_ids],
                                questions=questions)
        if bypass:
            log.info("answer_cache_bypass reason=%s", bypass)

    def infer(suffix: str = ""):
        asked = original_question if not suffix else f"{original_question}\n\n{suffix}"
        grounded_question = bool(context) and not recall
        raw = generate(
            question=asked, resolved_question=question, dialogue_recall=recall, context=context, conversation=True,
            max_tokens=answer_max_tokens(question),
            retrieval_status="available" if evidence else "not_found",
            active_area_id=area.id, user_history=[] if grounded_question else user_history,
            dialogue=[] if grounded_question else dialogue,
            selected_point_title=focus.title if focus else None, viewing_context=viewing_context,
            **({'relation_groups': evidence_relation_groups(evidence)}
               if evidence_relation_groups(evidence) else {}),
        )
        return raw, generation_details()

    def abstain(reason: str):
        # Log the failure category, never user text, evidence or private model output.
        log.warning("tour_answer_rejected reason=%s area=%s", reason, area.id)
        if destination is not None:
            return response(scoped_refusal(area, destination), "out_of_scope")
        return response(
            "Mình chưa xác nhận được câu trả lời có căn cứ cho câu hỏi này. Bạn thử hỏi rõ hơn nhé.",
            "insufficient_evidence", story_complete=False,
        )

    reference_ids = []

    def parse(raw, details):
        nonlocal reference_ids
        reference_ids = [str(item.id) for item in prompt_evidence(evidence, details)]
        if details.truncated is True:
            raise ValueError("Truncated answer")
        parsed = ConversationAnswer.model_validate_json(raw)
        if parsed.answer_type == "out_of_scope" and destination is None:
            # An unsupported model refusal should trigger evidence lookup, not close the turn.
            return parsed.model_copy(update={
                "answer_type": "insufficient_evidence",
                "answer": "Mình chưa xác nhận được thông tin phù hợp với câu hỏi này.",
            })
        return parsed

    try:
        if on_status:
            on_status("synthesizing")
        answer = parse(*await asyncio.to_thread(infer))
    except Exception:
        return abstain("generation_or_contract_failed")

    if social:
        if answer.answer_type == "conversation" and allowed_tour_output(answer.answer, "conversation", area):
            return response(answer.answer, "conversation")
        return response(
            f"Mình ở {area.title} với bạn. Bạn muốn hỏi gì ở đây?",
            "conversation",
        )

    if destination is not None:
        if (answer.answer_type == "out_of_scope"
                and allowed_tour_output(answer.answer, "out_of_scope", area, destination=destination)):
            return response(answer.answer, "out_of_scope")
        return response(scoped_refusal(area, destination), "out_of_scope")
    if story_evidence_missing and answer.answer_type != "conversation":
        return abstain("story_evidence_missing")

    if not recall and answer.answer_type == "conversation":
        try:
            if on_status:
                on_status("synthesizing")
            answer = parse(*await asyncio.to_thread(lambda: infer(
                "Câu này hỏi tư liệu của địa điểm đang xem, không hỏi lại hội thoại. "
                "answer_type phải là answered hoặc insufficient_evidence. Không chép câu trả lời trước."
            )))
        except Exception:
            return abstain("retry_generation_or_contract_failed")
        if answer.answer_type == "conversation":
            return abstain("nonresponsive_answer")


    if (answer.answer_type == "insufficient_evidence"
            and answer_pack is not None and answer_pack.compacted
            and answer_deadline - asyncio.get_running_loop().time() > 15.0):
        context, accepted_graph = attach_graph(answer_pack.expanded_context)
        fingerprint = None
        try:
            if on_status:
                on_status("synthesizing")
            answer = parse(*await asyncio.to_thread(infer))
        except Exception:
            return abstain("generation_or_contract_failed")

    if (answer.answer_type == "insufficient_evidence" and not searched_web
            and not social and destination is None and not recall
            and answer_deadline - asyncio.get_running_loop().time() > 15.0
            and await widen_to_area()):
        broad_pack = compact_evidence(
            evidence, question, focus="", area_title=area.title,
            budget=answer_budget(question), id_fn=lambda item: str(item.id), required_ids=required_ids,
        )
        evidence = list(broad_pack.evidence)
        ids = {str(item.id) for item in evidence}
        context, accepted_graph = attach_graph(broad_pack.context)
        fingerprint = None
        try:
            if on_status:
                on_status("synthesizing")
            answer = parse(*await asyncio.to_thread(infer))
        except Exception:
            return abstain("generation_or_contract_failed")

    if (answer.answer_type == "insufficient_evidence" and not searched_web
            and not social and destination is None and not recall
            and answer_deadline - asyncio.get_running_loop().time() > 15.0):
        research_options = {"on_status": on_status} if on_status is not None else {}
        research = await research_heritage(
            question, area.title, area.names, area_id=area.id, context=context,
            focus=focus_title, generate=generate, generation_details=generation_details,
            force=True, assessment=web_assessment, **research_options,
        )
        searched_web = True
        research_status = research.status
        if research_status == "out_of_scope":
            return response(scoped_refusal(area), "out_of_scope")
        if research_status == "scope_unverified":
            return response(f"Bạn muốn hỏi về nhân vật, hiện vật hoặc chi tiết nào tại {area.title}? "
                            "Bạn nói rõ tên hoặc đối tượng giúp mình nhé.", "clarification")
        if research.evidence:
            merged = list(evidence)
            merged_context = context
            for item in research.evidence:
                block = f"[Passage {item.id}]\n{item.text}"
                if len(merged_context) + len(block) + (2 if merged_context else 0) <= COMBINED_ANSWER_BUDGET:
                    merged.append(item)
                    merged_context += ("\n\n" if merged_context else "") + block
            if len(merged) > len(evidence):
                evidence = merged
                context, accepted_graph = attach_graph(merged_context)
                ids = {str(item.id) for item in evidence}
                fingerprint = None
                try:
                    if on_status:
                        on_status("synthesizing")
                    answer = parse(*await asyncio.to_thread(infer))
                except Exception:
                    return abstain("generation_or_contract_failed")

    if answer.answer_type == "insufficient_evidence":
        return abstain("insufficient_evidence")

    if answer.answer_type == "answered":
        checked = grounded(answer, reference_ids)
        if not visible_answer(answer.answer):
            return abstain("empty_answer")
        if checked:
            spoken, source_ids = checked
            sources = [item.to_source() for item in evidence if str(item.id) in source_ids]
            internal_evidence = [item for item in evidence if str(item.id) in source_ids
                              and item.to_source().get("source_type") != "web"]
            questions = grounded_follow_ups(
                question, spoken, internal_evidence, area_title=area.title,
                focus_title=focus.title if focus else "",
                recent_suggestions=request.recent_suggestions,
            )
            if (fingerprint is not None and set(public_story.source_ids) <= set(source_ids)
                    and len(source_ids) <= 8 and all(len(value) <= 200 for value in source_ids)):
                started = time.perf_counter()
                stored = await answer_cache.save(fingerprint, CachedAnswer(version=1, answer=spoken, source_ids=source_ids))
                log.info("answer_cache_write outcome=%s seconds=%.4f",
                         "stored" if stored else "skipped", time.perf_counter() - started)
            return response(
                spoken, "answered", sources, questions=questions,
                graph_context=accepted_graph, evidence=evidence,
            )
        return abstain("missing_evidence_or_invalid_scope")
    if answer.answer_type == "conversation":
        if not recall:
            return abstain("unexpected_conversation_outcome")
        if allowed_tour_output(answer.answer, "conversation", area):
            return response(answer.answer, "conversation")
        return response("Mình không nhớ lượt trước để nhắc lại.", "conversation")
    if not allowed_tour_output(answer.answer, "out_of_scope", area):
        return response(scoped_refusal(area), "out_of_scope")
    return response(answer.answer, "out_of_scope")
