"""Companion chat with retrieval independent of the mandatory-citation policy."""
from __future__ import annotations

import asyncio
import json
import logging
import re

from apps.backend.ai.answering.conversation import (
    ConversationAnswer, dialogue_turns, evidence_cite_id, grounded_source_ids,
    is_dialogue_question, is_social_turn, prior_user_questions, rewrite_followup, visible_answer,
)
from apps.backend.common.config import chat_timeout_seconds
from apps.backend.services.tour_follow_ups import propose_follow_ups
from apps.backend.services.tour_scope import normalized, question_outside_area, resolve_area, scoped_refusal
from apps.backend.services.web_research import (
    WEB_LABEL, ResearchResult, assess_evidence, research_heritage, web_search_requested,
)

log = logging.getLogger(__name__)


class CompanionChatError(RuntimeError):
    def __init__(self, status: int, detail: str):
        self.status = status
        self.detail = detail
        super().__init__(detail)


def _assemble_evidence(internal, web) -> tuple[list, str]:
    """Keep each retained citation attached to its text within the prompt budget."""
    selected = []
    selected_ids = set()
    context = ""
    for items, budget in ((web, 2400), (internal, 4800)):
        for item in items:
            source_id = evidence_cite_id(item)
            block = f"[Passage {source_id}]\n{item.text}"
            if source_id not in selected_ids and len(context) + len(block) + 2 <= budget:
                selected.append(item)
                selected_ids.add(source_id)
                context += ("\n\n" if context else "") + block
    return selected, context


async def answer_as_companion(
    request, generate, generation_details, *, reply_context=None, on_status=None, repository=None,
) -> dict:
    suggestion_deadline = asyncio.get_running_loop().time() + chat_timeout_seconds() - 2
    question = request.message.strip()
    if not question:
        raise CompanionChatError(400, "message trống")
    force_web = web_search_requested(question)
    history = [item.model_dump() for item in request.conversation_context]
    area_id = request.active_area_id
    area = resolve_area(area_id) if area_id else None
    viewing = {"area_title": area.title} if area else {}
    if reply_context:
        viewing.update(reply_context.model_dump(include={
            "scene_id", "scene_key", "scene_title", "mode", "highlight_id", "highlight_title",
        }))
    elif isinstance(request.scene_context, dict):
        viewing["client_scene_hint"] = request.scene_context

    snapshot = reply_context.model_copy(update={"story_id": None}).model_dump() if reply_context else None
    evidence = []
    retrieval_failed = False
    context = ""
    research_status = "not_required"
    # Sources are optional; retrieval is not disabled by that presentation policy.
    plain_task = re.match(
        r"^(?:noi chuyen\b|dich (?:cau|doan|sang)\b|"
        r"ke (?:chuyen cuoi|mot cau chuyen)\b|viet (?:ma|code|tho)\b)",
        normalized(question),
    )
    retrieve = (repository is not None and not plain_task
                and not is_social_turn(question) and not is_dialogue_question(question))
    if retrieve:
        question = await asyncio.to_thread(rewrite_followup, question, history, generate)
        if area and (destination := question_outside_area(question, area)):
            log.info("companion_follow_up_skipped reason=out_of_scope")
            return {"answer": scoped_refusal(area, destination), "answer_type": "out_of_scope",
                    "sources": [], "active_area_id": area_id, "reply_context": snapshot,
                    "follow_up_questions": [], "resolution_status": "resolved"}
        links = reply_context.passage_links if reply_context and reply_context.highlight_id else None
        if request.use_rag:
            if on_status:
                on_status("searching")
            options = {"active_area_id": area_id} if area_id else {}
            if links is not None:
                options["passage_links"] = links
            try:
                result = await repository.search_evidence(question, **options)
                evidence = [item for item in result.evidence
                    if (not area_id or getattr(item, "active_area_id", None) == area_id)
                    and (links is None or str(item.id) in links)]
            except Exception as error:
                retrieval_failed = True
                log.warning("companion_retrieval_failed error_type=%s", type(error).__name__)
        names = area.names if area else ()
        evidence, context = _assemble_evidence(evidence, ())
        focus = (reply_context.highlight_title or "") if reply_context and reply_context.highlight_id else ""
        if on_status:
            on_status("analyzing")
        assessment = await assess_evidence(
            question, context=context, area_title=area.title if area else "", focus=focus,
            generate=generate, generation_details=generation_details,
        )
        research = ResearchResult(status="not_needed")
        if assessment.coverage not in {"sufficient", "out_of_scope"} or force_web:
            research = await research_heritage(
                question, area.title if area else "", names, area_id=area_id or "", context=context,
                focus=focus, generate=generate, generation_details=generation_details,
                on_status=on_status, force=force_web, assessment=assessment,
            )
            evidence, context = _assemble_evidence(evidence, research.evidence)
            if research.evidence:
                if on_status:
                    on_status("analyzing")
                assessment = await assess_evidence(
                    question, context=context, area_title=area.title if area else "", focus=focus,
                    generate=generate, generation_details=generation_details,
                )
        research_status = research.status
        log.info("companion_evidence_ready coverage=%s web_status=%s evidence_count=%d",
                 assessment.coverage, research_status, len(evidence))
        if assessment.coverage == "unknown":
            log.info("companion_follow_up_skipped reason=assessment_unknown")
            raise CompanionChatError(503, "Chưa đánh giá được tài liệu có đủ để trả lời. Bạn thử lại sau nhé.")
        if assessment.coverage == "out_of_scope":
            if area:
                log.info("companion_follow_up_skipped reason=out_of_scope")
                return {"answer": scoped_refusal(area), "answer_type": "out_of_scope", "sources": [],
                        "active_area_id": area_id, "reply_context": snapshot, "follow_up_questions": [],
                        "resolution_status": "resolved"}
            evidence, context = [], ""
        elif assessment.coverage == "none" or not evidence:
            log.info("companion_follow_up_skipped reason=insufficient_evidence")
            internal_status = "Kho dữ liệu nội bộ hiện không khả dụng. " if retrieval_failed else ""
            message = internal_status + {
                "disabled": "Kho dữ liệu chưa trả lời được chi tiết bạn hỏi. Tìm kiếm web hiện chưa được bật hoặc chưa cấu hình khóa truy cập.",
                "unavailable": "Kho dữ liệu chưa trả lời được chi tiết bạn hỏi và tìm kiếm web hiện không khả dụng. Bạn thử lại sau nhé.",
            }.get(research_status, "Mình chưa tìm được nguồn xác nhận chi tiết bạn hỏi trong kho dữ liệu và kết quả web.")
            return {"answer": message, "answer_type": "insufficient_evidence", "sources": [],
                    "active_area_id": area_id, "reply_context": snapshot, "follow_up_questions": [],
                    "resolution_status": "not_found"}

    def infer():
        raw = generate(question=question, context=context, conversation=True,
                       retrieval_status="available" if evidence else "not_required",
                       active_area_id=area_id, user_history=prior_user_questions(history),
                       dialogue=dialogue_turns(history),
                       artifact_title=reply_context.highlight_title if reply_context else None,
                       viewing_context=json.dumps(viewing, ensure_ascii=False) if viewing else None)
        # Providers keep details in thread-local state; read them in the generating thread.
        return raw, generation_details()

    def parse(raw, details):
        if getattr(details, "truncated", False) is True:
            raise ValueError("Truncated answer")
        payload = json.loads(raw)
        if isinstance(payload, dict):
            # Only citations backed by retrieved evidence can leave this service.
            if not evidence:
                payload["source_ids"] = []
            payload["follow_up_questions"] = []
        return ConversationAnswer.model_validate(payload)

    if on_status:
        on_status("synthesizing")
    try:
        answer = parse(*await asyncio.to_thread(infer))
    except Exception as error:
        log.warning("companion_generation_failed error_type=%s", type(error).__name__)
        raise CompanionChatError(503, "AI hiện chưa tạo được câu trả lời hoàn chỉnh. Bạn thử gửi lại nhé.") from None

    cited = grounded_source_ids(answer.source_ids, {evidence_cite_id(item) for item in evidence})
    sources = [item.to_source() for item in evidence if evidence_cite_id(item) in cited]
    if evidence and not sources:
        log.warning("companion_answer_contract_failed answer_type=%s cited_count=%d evidence_count=%d",
                    answer.answer_type, len(answer.source_ids), len(evidence))
        raise CompanionChatError(503, "AI chưa tạo được câu trả lời có trích dẫn hợp lệ. Bạn thử lại sau nhé.")
    spoken = visible_answer(answer.answer) if sources else answer.answer
    questions = []
    if area and sources and answer.answer_type == "answered":
        timeout = min(12.0, suggestion_deadline - asyncio.get_running_loop().time())
        log.info("companion_follow_up_started area_id=%s source_count=%d timeout_seconds=%.3f",
                 area.id, len(sources), timeout)
        questions = await propose_follow_ups(
            question=question, answer=spoken, area=area,
            focus=(reply_context.highlight_title or reply_context.scene_title) if reply_context else "",
            dialogue=dialogue_turns(history), recent_suggestions=request.recent_suggestions,
            evidence=evidence, generate=generate, generation_details=generation_details,
            timeout=timeout,
        )
        log.info("companion_follow_up_completed selected_count=%d", len(questions))
    else:
        log.info("companion_follow_up_skipped reason=%s",
                 "no_area" if not area else "no_sources" if not sources else "answer_not_answered")
    if any(source.get("source_type") == "web" for source in sources):
        spoken = f"{WEB_LABEL}\n\n{spoken}"
    return {
        "answer": spoken, "answer_type": "answered" if sources else "conversation", "sources": sources,
        "active_area_id": area_id, "reply_context": snapshot, "follow_up_questions": questions,
        "resolution_status": "resolved" if sources else "unverified",
    }
