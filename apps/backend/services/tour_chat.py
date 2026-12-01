"""Area-locked tour application service; independent of the HTTP adapter."""
from __future__ import annotations

import asyncio
import json
import logging
import re
import time
import unicodedata
from collections.abc import Callable

from apps.backend.ai.answering.conversation import (
    ConversationAnswer, append_graph_follow_up_hint, grounded_source_ids,
    dialogue_turns, is_dialogue_question, is_social_turn, prior_user_questions, rewrite_followup, visible_answer,
)
from apps.backend.common.config import chat_requires_sources, chat_timeout_seconds
from apps.backend.services.companion_chat import CompanionChatError, answer_as_companion
from apps.backend.services.answer_cache import CachedAnswer, RedisAnswerStore
from apps.backend.services.tour_follow_ups import propose_follow_ups
from apps.backend.services.tour_guide import GUIDE_STORIES, TourFocus, guide_stories
from apps.backend.services.tour_scope import (
    allowed_output, allowed_tour_output, normalized,
    question_outside_area, resolve_area, scoped_missing, scoped_refusal,
)
from apps.backend.services.web_research import WEB_LABEL, research_heritage, web_search_requested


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
                reply_context=reply_context, on_status=on_status, repository=repository)
        except CompanionChatError as error:
            raise TourChatError(error.status, error.detail) from None
    suggestion_deadline = asyncio.get_running_loop().time() + chat_timeout_seconds() - 2
    area = resolve_area(request.active_area_id)
    question = request.message.strip()
    if not question:
        raise TourChatError(400, "message trống")

    force_web = web_search_requested(question)
    history = [item.model_dump() for item in request.conversation_context]
    if history and re.match(r"^(?:ong|ba|nguoi ay|ho|no|lang nay|tim tren mang|search)\b", normalized(question)):
        # Resolve the same subject before both internal and web retrieval.
        question = await asyncio.to_thread(rewrite_followup, question, history, generate)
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
            "resolution_status": "not_found" if kind == "insufficient_evidence" else "resolved",
        }

    scene_hint = request.scene_context
    if reply_context:
        scene_hint = {"title": reply_context.scene_title, "key": reply_context.scene_key,
                      "mode": reply_context.mode, "highlight_title": reply_context.highlight_title or "",
                      "narration": request.tour_context.narration}
        # Only server-owned story labels enter this hint; client history is not evidence.
        scene_hint["completed_stories"] = "; ".join(
            story.label for (area_id, _, _), stories in GUIDE_STORIES.items() if area_id == area.id
            for story in stories if story.id in request.tour_context.completed_story_ids
        )[:200]

    evidence = []
    graph_context = []
    if not social and destination is None and not unmapped_marker:
        search_question = question
        reference = re.match(
            r"^(?:(?:the|con) )?(ong ay|ba ay|nguoi ay|ho|no|lang kia)\b",
            normalized(question),
        )
        if reference and user_history:
            search_question = (
                "Câu hỏi trước của người dùng: " + " | ".join(user_history[-3:])
                + "\nCâu hỏi hiện tại: " + question
            )
        scene_title = scene_hint.get("title") if isinstance(scene_hint, dict) else None
        scene_reference = re.search(
            r"\b(?:(?:bia|vat|co vat) (?:nay|day|do|gi)|o day|"
            r"(?:noi|cho|canh|diem|cong trinh|cai) (?:nay|day|do)|"
            r"(?:dang xem|dang an vao) (?:gi|co vat)?|day la (?:bia|vat|co vat))\b",
            normalized(question),
        )
        if focus:
            search_question += f"\nĐiểm đang chọn: {focus.title}"
        elif ((scene_reference or (reply_context and reply_context.story_id))
              and isinstance(scene_title, str) and scene_title.strip() and allowed_output(scene_title)):
            search_question += f"\nCảnh đang xem: {scene_title[:200]}"
            if reply_context and reply_context.highlight_title:
                search_question += f"\nĐiểm được chọn: {reply_context.highlight_title}"
        try:
            search_options = {"active_area_id": area.id}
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

    web_evidence = ()
    research_status = "disabled"
    if not social and destination is None and not is_dialogue_question(question):
        research_options = {"on_status": on_status} if on_status is not None else {}
        research = await research_heritage(
            question, area.title, (*area.names, area.title.removeprefix("Lăng ")), area_id=area.id,
            context="\n\n".join(item.text for item in evidence)[:4800],
            focus=focus.title if focus else "", generate=generate, generation_details=generation_details,
            force=force_web, **research_options,
        )
        web_evidence = research.evidence
        research_status = research.status
    if unmapped_marker and not web_evidence:
        return response(scoped_missing(area), "insufficient_evidence")

    # Bound whole evidence chunks; never accidentally send unbounded adapter output.
    selected = []
    context = ""
    for item in evidence:
        block = f"[Passage {item.id}]\n{item.text}"
        if len(context) + len(block) + 2 <= (2000 if web_evidence else 4800):
            selected.append(item)
            context += ("\n\n" if context else "") + block
    for item in web_evidence:
        block = f"[Passage {item.id}]\n{item.text}"
        if len(context) + len(block) + 2 <= 4800:
            selected.append(item)
            context += ("\n\n" if context else "") + block
    evidence = selected
    if selected_marker and not evidence and not social and destination is None and not dialogue:
        return response(scoped_missing(area), "insufficient_evidence")
    ids = {str(item.id) for item in evidence}
    story = next((story for story in guide_stories(area.id, reply_context.scene_title, reply_context.highlight_title)
                  if story.id == reply_context.story_id), None) if reply_context else None
    story_evidence_missing = bool(story and not set(story.source_ids) <= ids)

    accepted_graph = []
    for item in graph_context:
        lineage = {str(value) for value in item.get("source_passage_ids", [])}
        block = json.dumps(item, ensure_ascii=False)
        if lineage and lineage <= ids and allowed_output(block) and len(context) + len(block) + 2 <= 4800:
            context += "\n\n" + block
            accepted_graph.append(item)
    context = append_graph_follow_up_hint(context, accepted_graph)
    viewing_context = None
    if reply_context:
        viewing_context = json.dumps({
            "scene_title": reply_context.scene_title,
            "highlight_title": reply_context.highlight_title,
        }, ensure_ascii=False)

    def grounded(answer):
        cited = grounded_source_ids(answer.source_ids, ids)
        spoken = visible_answer(answer.answer)
        if (spoken and cited and not story_evidence_missing
                and (not story or set(story.source_ids) <= set(cited))
                and allowed_tour_output(spoken, "answered", area)):
            return spoken, cited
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
        elif social or destination is not None or is_dialogue_question(question) or not public_story:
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
            checked = grounded(cached) if cached and set(cached.source_ids) <= ids else None
            if checked and not set(public_story.source_ids) <= set(checked[1]):
                checked = None
            log.info("answer_cache_lookup outcome=%s seconds=%.4f",
                     "hit" if checked else "rejected" if cached else "miss", time.perf_counter() - started)
            if checked:
                spoken, cited = checked
                return response(spoken, "answered", [item.to_source() for item in evidence if str(item.id) in cited])
        if bypass:
            log.info("answer_cache_bypass reason=%s", bypass)

    def infer(suffix: str = ""):
        asked = question if not suffix else f"{question}\n\n{suffix}"
        raw = generate(
            question=asked, context=context, conversation=True,
            retrieval_status="available" if evidence else "not_found",
            active_area_id=area.id, user_history=user_history, dialogue=dialogue,
            artifact_title=focus.title if focus else None, viewing_context=viewing_context,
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

    def parse(raw, details):
        if details.truncated is True:
            raise ValueError("Truncated answer")
        payload = json.loads(raw)
        if (
            isinstance(payload, dict)
            and payload.get("answer_type") == "insufficient_evidence"
            and payload.get("source_ids")
        ):
            payload["answer_type"] = "answered"
            raw = json.dumps(payload, ensure_ascii=False)
        return ConversationAnswer.model_validate_json(raw)

    try:
        if on_status:
            on_status("synthesizing")
        answer = parse(*await asyncio.to_thread(infer))
    except Exception:
        return abstain("generation_or_contract_failed")

    if social:
        if answer.answer_type == "conversation" and allowed_tour_output(answer.answer, "conversation", area):
            return response(answer.answer, "conversation", questions=answer.follow_up_questions)
        return response(
            f"Mình ở {area.title} với bạn. Bạn muốn hỏi gì ở đây?",
            "conversation",
        )

    if destination is not None:
        if (answer.answer_type == "out_of_scope"
                and allowed_tour_output(answer.answer, "out_of_scope", area, destination=destination)):
            return response(answer.answer, "out_of_scope", questions=answer.follow_up_questions)
        return response(scoped_refusal(area, destination), "out_of_scope")
    if story_evidence_missing and answer.answer_type != "conversation":
        return abstain("story_evidence_missing")

    if not is_dialogue_question(question) and answer.answer_type == "conversation":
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


    if answer.answer_type == "insufficient_evidence":
        return abstain("insufficient_evidence")

    if answer.answer_type == "answered":
        checked = grounded(answer)
        if not visible_answer(answer.answer):
            return abstain("empty_answer")
        if checked:
            spoken, cited = checked
            sources = [item.to_source() for item in evidence if str(item.id) in cited]
            if (fingerprint is not None and set(public_story.source_ids) <= set(cited)
                    and len(cited) <= 8 and all(len(value) <= 200 for value in cited)):
                started = time.perf_counter()
                stored = await answer_cache.save(fingerprint, CachedAnswer(version=1, answer=spoken, source_ids=cited))
                log.info("answer_cache_write outcome=%s seconds=%.4f",
                         "stored" if stored else "skipped", time.perf_counter() - started)
            questions = await propose_follow_ups(
                question=question, answer=spoken, area=area, focus=focus.title if focus else "",
                dialogue=dialogue, recent_suggestions=request.recent_suggestions,
                evidence=evidence, generate=generate, generation_details=generation_details,
                timeout=min(12.0, suggestion_deadline - asyncio.get_running_loop().time()),
            )
            return response(
                spoken, "answered", sources, questions=questions,
                graph_context=accepted_graph, evidence=evidence,
            )
        return abstain("citation_or_scope_failed")
    if answer.answer_type == "conversation":
        if not is_dialogue_question(question):
            return abstain("unexpected_conversation_outcome")
        if allowed_tour_output(answer.answer, "conversation", area):
            return response(answer.answer, "conversation", questions=answer.follow_up_questions)
        return response("Mình không nhớ lượt trước để nhắc lại.", "conversation")
    if not allowed_tour_output(answer.answer, "out_of_scope", area):
        return response(scoped_refusal(area), "out_of_scope")
    return response(answer.answer, "out_of_scope", questions=answer.follow_up_questions)
