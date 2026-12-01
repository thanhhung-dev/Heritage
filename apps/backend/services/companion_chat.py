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
from apps.backend.services.tour_scope import normalized, question_outside_area, resolve_area, scoped_refusal
from apps.backend.services.web_research import WEB_LABEL, research_heritage, web_search_requested

log = logging.getLogger(__name__)


class CompanionChatError(RuntimeError):
    def __init__(self, status: int, detail: str):
        self.status = status
        self.detail = detail
        super().__init__(detail)


async def answer_as_companion(
    request, generate, generation_details, *, reply_context=None, on_status=None, repository=None,
) -> dict:
    question = request.message.strip()
    if not question:
        raise CompanionChatError(400, "message trống")
    force_web = web_search_requested(question)
    history = [item.model_dump() for item in request.conversation_context]
    area_id = request.active_area_id
    viewing = {"area_title": resolve_area(area_id).title} if area_id else {}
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
        area = resolve_area(area_id) if area_id else None
        if area and (destination := question_outside_area(question, area)):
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
        # Biographical sources need not contain the full mausoleum name.
        if area and area.title.startswith("Lăng "):
            names = (*names, area.title.removeprefix("Lăng "))
        research = await research_heritage(
            question, area.title if area else "", names, area_id=area_id or "",
            context="\n\n".join(item.text for item in evidence)[:4800],
            focus=(reply_context.highlight_title or "") if reply_context and reply_context.highlight_id else "",
            generate=generate, generation_details=generation_details, on_status=on_status, force=force_web,
        )
        research_status = research.status
        # Reserve room for new evidence instead of letting long RAG chunks hide it.
        for items, budget in ((list(research.evidence), 2400), (evidence, 4800)):
            for item in items:
                block = f"[Passage {evidence_cite_id(item)}]\n{item.text}"
                if len(context) + len(block) + 2 <= budget:
                    context += ("\n\n" if context else "") + block
        evidence = [item for item in [*research.evidence, *evidence]
                    if f"[Passage {evidence_cite_id(item)}]\n" in context]
        if not evidence and research_status != "not_needed":
            internal_status = (
                "Kho dữ liệu nội bộ hiện không khả dụng. " if retrieval_failed else
                "Mình chưa tìm thấy thông tin trong kho dữ liệu. " if request.use_rag else ""
            )
            message = internal_status + {
                "disabled": "Tìm kiếm web hiện chưa được bật hoặc chưa cấu hình khóa truy cập.",
                "unavailable": "Dịch vụ tìm kiếm web hiện không khả dụng. Bạn thử lại sau nhé.",
            }.get(research_status, "Mình đã tìm thêm trên web nhưng chưa có nguồn phù hợp để xác nhận chi tiết này.")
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

    if on_status:
        on_status("synthesizing")
    try:
        raw, details = await asyncio.to_thread(infer)
        if getattr(details, "truncated", False) is True:
            raise ValueError("Truncated answer")
        payload = json.loads(raw)
        if isinstance(payload, dict):
            # Only citations backed by retrieved evidence can leave this service.
            if not evidence:
                payload["source_ids"] = []
            payload["follow_up_questions"] = []
        answer = ConversationAnswer.model_validate(payload)
    except Exception as error:
        log.warning("companion_generation_failed error_type=%s", type(error).__name__)
        raise CompanionChatError(503, "AI hiện chưa tạo được câu trả lời hoàn chỉnh. Bạn thử gửi lại nhé.") from None

    cited = grounded_source_ids(answer.source_ids, {evidence_cite_id(item) for item in evidence})
    sources = [item.to_source() for item in evidence if evidence_cite_id(item) in cited]
    if evidence and not sources:
        return {"answer": "Mình đã tìm được tài liệu nhưng chưa xác nhận được câu trả lời từ các nguồn này.",
                "answer_type": "insufficient_evidence", "sources": [], "active_area_id": area_id,
                "reply_context": snapshot, "follow_up_questions": [], "resolution_status": "not_found"}
    spoken = visible_answer(answer.answer) if sources else answer.answer
    if any(source.get("source_type") == "web" for source in sources):
        spoken = f"{WEB_LABEL}\n\n{spoken}"
    return {
        "answer": spoken, "answer_type": "answered" if sources else "conversation", "sources": sources,
        "active_area_id": area_id, "reply_context": snapshot, "follow_up_questions": [],
        "resolution_status": "resolved" if sources else "unverified",
    }
