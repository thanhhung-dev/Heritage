"""Shared unverified companion chat; no mandatory retrieval or invented citations."""
from __future__ import annotations

import asyncio
import json
import logging

from apps.backend.ai.answering.conversation import ConversationAnswer, dialogue_turns, prior_user_questions
from apps.backend.services.tour_scope import resolve_area

log = logging.getLogger(__name__)


class CompanionChatError(RuntimeError):
    def __init__(self, status: int, detail: str):
        self.status = status
        self.detail = detail
        super().__init__(detail)


async def answer_as_companion(request, generate, generation_details, *, reply_context=None, on_status=None) -> dict:
    question = request.message.strip()
    if not question:
        raise CompanionChatError(400, "message trống")
    history = [item.model_dump() for item in request.conversation_context]
    area_id = request.active_area_id
    viewing = {"area_title": resolve_area(area_id).title} if area_id else {}
    if reply_context:
        viewing.update(reply_context.model_dump(include={
            "scene_id", "scene_key", "scene_title", "mode", "highlight_id", "highlight_title",
        }))
    elif isinstance(request.scene_context, dict):
        viewing["client_scene_hint"] = request.scene_context

    def infer():
        raw = generate(question=question, context="", conversation=True, retrieval_status="not_required",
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
            # This path did not retrieve evidence, so model-supplied citations are not trusted.
            payload["source_ids"] = []
            payload["follow_up_questions"] = []
        answer = ConversationAnswer.model_validate(payload)
    except Exception as error:
        log.warning("companion_generation_failed error_type=%s", type(error).__name__)
        raise CompanionChatError(503, "AI hiện chưa tạo được câu trả lời hoàn chỉnh. Bạn thử gửi lại nhé.") from None

    snapshot = reply_context.model_copy(update={"story_id": None}).model_dump() if reply_context else None
    return {
        "answer": answer.answer, "answer_type": "conversation", "sources": [],
        "active_area_id": area_id, "reply_context": snapshot, "follow_up_questions": [],
        "resolution_status": "unverified",
    }
