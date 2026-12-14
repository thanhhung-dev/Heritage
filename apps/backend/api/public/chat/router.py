"""Chat grounded in complete text chunks retrieved from OpenSearch."""
from __future__ import annotations

import asyncio
import json
import logging
import os
import time

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse

from apps.backend.ai.answering.conversation import (
    ConversationAnswer, append_graph_follow_up_hint, prompt_evidence,
    dialogue_turns, is_social_turn, related_follow_ups, rewrite_followup,
    visible_answer,
)
from apps.backend.api.public.chat.schemas import ChatRequest, ChatResponse, ChatSuggestionsResponse
from apps.backend.shared.common.config import chat_requires_sources, chat_timeout_seconds
from apps.backend.services.companion_chat import CompanionChatError, answer_as_companion
from apps.backend.integrations.providers.llm import generate_response, get_generation_details
from apps.backend.shared.observability import correlation_id, observe_grounded_qa, rag_observation
from apps.backend.integrations.common.search.opensearch import PassageStore, SearchError
from apps.backend.ai.retrieval.passages import EmbeddingError, PassageRepository, PassageSearch, RetrievalQuery

from apps.backend.services.tour_chat import TourChatError, answer_in_area
from apps.backend.services.tour_suggestions import suggest_tour_questions
from apps.backend.integrations.answer_cache import RedisAnswerStore, answer_cache_lifespan

from apps.backend.api.conversations import abort_llama_on_disconnect, get_chat_db, get_conversation_service, mount_conversation_routes, publish_stream_status, validated_tour_context
from apps.backend.services.chat_context import question_with_context
from apps.backend.services.evidence_context import (
    ASSESS_CONTEXT_BUDGET, COMBINED_ANSWER_BUDGET, answer_budget, answer_max_tokens, compact_evidence,
)
from apps.backend.services.graph_index import evidence_relation_groups
from apps.backend.services.web_research import WEB_LABEL, ResearchResult, research_heritage, search_assessment, web_search_requested

log = logging.getLogger(__name__)
router = APIRouter(lifespan=answer_cache_lifespan)


async def get_repository():
    async with PassageStore() as store:
        yield PassageRepository(store)


@router.post("/chat/suggestions", response_model=ChatSuggestionsResponse)
async def chat_suggestions(
    req: ChatRequest, request: Request, repository: PassageRepository = Depends(get_repository),
):
    """Generate optional opening chips from server-validated tour evidence."""
    if req.active_area_id is None or req.heritage_id is None or req.tour_context is None:
        raise HTTPException(422, "Gợi ý tham quan cần đầy đủ ngữ cảnh tour.")
    reply_context = await validated_tour_context(req)
    if reply_context is None:
        raise HTTPException(422, "Không thể xác minh ngữ cảnh tham quan.")
    suggestion_timeout = min(chat_timeout_seconds(), 60.0)
    try:
        async with abort_llama_on_disconnect(request):
            suggestions = await asyncio.wait_for(
                suggest_tour_questions(
                    request=req,
                    repository=repository,
                    reply_context=reply_context,
                    area_id=req.active_area_id,
                    generate=generate_response,
                    generation_details=get_generation_details,
                    answer_cache=getattr(request.app.state, "answer_cache", None),
                    timeout=min(chat_timeout_seconds(), 45.0),
                ),
                timeout=suggestion_timeout,
            )
    except TimeoutError:
        log.warning("tour_opening_suggestions_failed reason=timeout area_id=%s timeout_seconds=%.3f",
                    req.active_area_id, suggestion_timeout)
        suggestions = []
    return ChatSuggestionsResponse(active_area_id=req.active_area_id, suggestions=suggestions)


@router.post("/chat", response_model=ChatResponse, responses={
    504: {"description": "AI vượt CHAT_TIMEOUT_SECONDS (mặc định 120 giây)."},
    500: {"description": "Lỗi retrieval nội bộ; detail chứa code=RETRIEVAL_INTERNAL_ERROR và message."},
    503: {"description": "Lỗi embedding/OpenSearch; detail chứa code=EMBEDDING_FAILED hoặc "
                         "OPENSEARCH_FAILED và message. Lỗi LLM giữ detail dạng chuỗi."},
})
async def chat(req: ChatRequest, request: Request, repository: PassageRepository = Depends(get_repository)):
    """Hỏi đáp di sản; chat có area và lịch sử thêm một lượt phân giải câu hỏi.

    `conversation` và `out_of_scope` không có sources. `answered` chỉ trả sources
    được model trích và backend kiểm tra ID thuộc các Passage đã cung cấp.
    Không có bằng chứng: `insufficient_evidence`, resolution_status=`not_found`.
    Retrieval lỗi vẫn cho phép hội thoại; yêu cầu kiến thức thiếu bằng chứng giữ
    lỗi 500/503 tương ứng. LLM lỗi, JSON sai hoặc bị cắt: 503, không gọi lại model.
    `use_rag=false` không cho phép trả lời dữ kiện ngoài nguồn. JSON nội bộ không
    được gửi ra client; các trường response hiện có được giữ nguyên.
    """
    with rag_observation('rag.request', input={'question': req.message}, metadata={
        'correlation_id': correlation_id.get(), 'corpus_version': 'opensearch',
        'grounding_verified': False,
    }) as observation:
        timeout = chat_timeout_seconds()
        try:
            async with abort_llama_on_disconnect(request):
                response = await asyncio.wait_for(_chat(
                    req, repository, answer_cache=getattr(request.app.state, "answer_cache", None),
                ), timeout=timeout)
        except TimeoutError:
            raise HTTPException(504, f"AI phản hồi quá thời gian chờ {timeout:g} giây.") from None
        observation.update(output=response.model_dump(), metadata={
            'resolution_status': response.resolution_status,
            'answer_type': response.answer_type,
            'selected_passage_ids': [s['passage_id'] for s in response.sources],
        })
        return response


@router.post("/chat/stream", responses={
    200: {"description": "Server-sent events: status, result hoặc error."},
})
async def chat_stream(req: ChatRequest, request: Request, repository: PassageRepository = Depends(get_repository)):
    """Stream real processing stages while preserving the established JSON endpoint."""
    async def events():
        queue: asyncio.Queue[str] = asyncio.Queue()
        task = None
        timeout = chat_timeout_seconds()

        def report(stage: str):
            publish_stream_status(queue, stage)

        def encode(event: dict) -> str:
            return f"data: {json.dumps(event, ensure_ascii=False)}\n\n"

        try:
            async with abort_llama_on_disconnect(request):
                yield encode({"type": "status", "stage": "analyzing"})
                task = asyncio.create_task(asyncio.wait_for(
                    _chat(req, repository, on_status=report,
                          answer_cache=getattr(request.app.state, "answer_cache", None)), timeout=timeout,
                ))
                last_sent = time.monotonic()
                while not task.done() or not queue.empty():
                    try:
                        stage = await asyncio.wait_for(queue.get(), timeout=0.1)
                    except TimeoutError:
                        if time.monotonic() - last_sent >= 10.0:
                            last_sent = time.monotonic()
                            yield ": keepalive\n\n"
                        continue
                    last_sent = time.monotonic()
                    yield encode({"type": "status", "stage": stage})
                result = await task
                yield encode({"type": "result", "data": result.model_dump()})
        except HTTPException as error:
            detail = error.detail
            message = detail.get("message", "AI hiện không thể trả lời. Vui lòng thử lại.") if isinstance(detail, dict) else str(detail)
            yield encode({"type": "error", "message": message, "status": error.status_code})
        except TimeoutError:
            yield encode({
                "type": "error", "message": f"AI phản hồi quá thời gian chờ {timeout:g} giây.", "status": 504,
            })
        except asyncio.CancelledError:
            if task and not task.done():
                task.cancel()
            raise
        except Exception:
            log.exception("Chat stream failed")
            yield encode({"type": "error", "message": "AI hiện không thể trả lời. Vui lòng thử lại."})

    return StreamingResponse(events(), media_type="text/event-stream", headers={
        "Cache-Control": "no-cache", "X-Accel-Buffering": "no",
    })


async def _chat(req: ChatRequest, repository: PassageRepository, *, on_status=None,
                answer_cache: RedisAnswerStore | None = None):
    if req.active_area_id:
        context = await validated_tour_context(req)
        try:
            return ChatResponse(**await answer_in_area(
                req, repository, generate_response, get_generation_details, reply_context=context,
                on_status=on_status, answer_cache=answer_cache,
            ))
        except TourChatError as error:
            raise HTTPException(status_code=error.status, detail=error.detail) from None
    if not chat_requires_sources():
        try:
            return ChatResponse(**await answer_as_companion(
                req, generate_response, get_generation_details, on_status=on_status, repository=repository,
                answer_cache=answer_cache,
            ))
        except CompanionChatError as error:
            raise HTTPException(status_code=error.status, detail=error.detail) from None
    started = time.perf_counter()
    question = req.message.strip()
    if not question:
        raise HTTPException(status_code=400, detail="message trống")

    history = [item.model_dump() for item in req.conversation_context]
    dialogue = dialogue_turns(history)
    asked = question
    if dialogue:
        try:
            resolution = await asyncio.to_thread(
                rewrite_followup, question, history, generate_response, generation_details=get_generation_details,
            )
            if resolution.decision == "clarify":
                return ChatResponse(answer=resolution.clarification_question, answer_type="clarification",
                                    sources=[], resolution_status="not_found")
            if resolution.decision == "recall":
                def recall_answer():
                    raw = generate_response(question=question, conversation=True, dialogue=dialogue,
                                            dialogue_recall=True, retrieval_status="not_required")
                    if get_generation_details().truncated is True:
                        raise ValueError("Truncated recall")
                    return ConversationAnswer.model_validate_json(raw)
                recalled = await asyncio.to_thread(recall_answer)
                if recalled.answer_type != "conversation":
                    raise ValueError("Invalid recall outcome")
                return ChatResponse(answer=recalled.answer, answer_type="conversation", sources=[],
                                    resolution_status="resolved")
            asked = resolution.standalone_question
        except TimeoutError:
            raise
        except Exception:
            raise HTTPException(503, "Model trả lời hiện không khả dụng.") from None
    if is_social_turn(asked):
        return ChatResponse(answer="Mình là trợ lý AI HeritageGraph.", answer_type="conversation",
                            sources=[], resolution_status="resolved")
    search_text = asked if asked != question else question_with_context(req)

    # Retrieval remains unchanged; only factual answers require its evidence.
    result = PassageSearch(RetrievalQuery(asked), [])
    try:
        result = await repository.search_evidence(
            search_text, **({"on_status": on_status} if on_status is not None else {}),
        )
    except EmbeddingError:
        log.exception("Query embedding lỗi")
        raise HTTPException(status_code=503, detail={
            "code": "EMBEDDING_FAILED", "message": "Không thể tạo embedding cho câu hỏi.",
        }) from None
    except SearchError:
        log.exception("OpenSearch passage retrieval lỗi")
        raise HTTPException(status_code=503, detail={
            "code": "OPENSEARCH_FAILED", "message": "Không thể truy vấn dữ liệu từ OpenSearch.",
        }) from None
    except Exception:
        log.exception("Passage retrieval lỗi nội bộ")
        raise HTTPException(status_code=500, detail={
            "code": "RETRIEVAL_INTERNAL_ERROR", "message": "Đã xảy ra lỗi nội bộ khi truy xuất bằng chứng.",
        }) from None

    query = result.query
    if query.ambiguous:
        return ChatResponse(
            answer="Bạn muốn hỏi về địa điểm nào?", needs_user_choice=True,
            suggestions=query.corrections, resolution_status="ambiguous",
            answer_type="suggestion",
        )
    missing = "Tôi không tìm thấy bằng chứng phù hợp trong dữ liệu hiện có."
    force_web = web_search_requested(question)
    searched_web = False
    research = ResearchResult(status="not_needed")

    async def lookup_web():
        nonlocal result, research, searched_web
        searched_web = True
        assess_pack = compact_evidence(result.evidence, asked, budget=ASSESS_CONTEXT_BUDGET)
        research_kwargs: dict = {}
        if assess_pack.compacted and assess_pack.residual_relevant:
            research_kwargs["residual_context"] = assess_pack.residual_context
        research = await research_heritage(
            asked, "", (), area_id="", context=assess_pack.context,
            focus="", generate=generate_response, generation_details=get_generation_details,
            on_status=on_status, force=True, assessment=search_assessment(asked), **research_kwargs,
        )
        if research.evidence:
            result = PassageSearch(result.query, [*research.evidence, *result.evidence], result.graph_context)

    if force_web or not result.evidence:
        await lookup_web()
        if not result.evidence:
            return ChatResponse(
                answer=missing, sources=[], resolution_status="not_found", answer_type="insufficient_evidence",
            )

    def build_context(base_text: str) -> tuple[str, list]:
        out = base_text
        items = []
        if result.graph_context:
            header = ('\n\nBỐI CẢNH GRAPHRAG — máy trích xuất, chưa xác minh nội dung. '
                      'Dùng để liên kết ý; đối chiếu các Passage gốc ở trên:\n')
            budget = min(1000, max(0, 3400 - len(out)))
            lines = []
            context_ids = {str(item.id) for item in answer_pack.evidence}
            for item in result.graph_context:
                if not set(map(str, item.get('source_passage_ids', ()))) <= context_ids:
                    continue
                line = json.dumps(item, ensure_ascii=False)
                if len(header) + len('\n'.join([*lines, line])) <= budget:
                    lines.append(line)
                    items.append(item)
            if lines:
                out += header + '\n'.join(lines)
        return append_graph_follow_up_hint(out, result.graph_context), items

    with rag_observation('context.assembly') as observation:
        answer_pack = compact_evidence(
            result.evidence, asked,
            budget=COMBINED_ANSWER_BUDGET if research.evidence else answer_budget(asked),
        )
        context, graph_items = build_context(answer_pack.context)
        observation.update(output={'context': context, 'graph_context': graph_items}, metadata={
            'context_chars': len(context),
            'selected_passage_ids': [item.id for item in result.evidence],
            'graph_context_count': len(graph_items),
        })

    def generate():
        groups = evidence_relation_groups(answer_pack.evidence)
        raw = generate_response(
            question=question, resolved_question=asked, dialogue_recall=False,
            context=context, conversation=True, retrieval_status="available", dialogue=[],
            max_tokens=answer_max_tokens(asked),
            **({'relation_groups': groups} if groups else {}),
        )
        return raw, get_generation_details()

    try:
        if on_status:
            on_status("synthesizing")
        raw, details = await asyncio.to_thread(generate)
        if details.truncated is True:
            raise ValueError("Incomplete model answer")
        parsed = ConversationAnswer.model_validate_json(raw)
        if parsed.answer_type == "insufficient_evidence" and answer_pack.compacted and not research.evidence:
            context, _ = build_context(answer_pack.expanded_context)
            if on_status:
                on_status("synthesizing")
            raw, details = await asyncio.to_thread(generate)
            if details.truncated is True:
                raise ValueError("Incomplete model answer")
            parsed = ConversationAnswer.model_validate_json(raw)
        if parsed.answer_type == "insufficient_evidence" and not searched_web:
            await lookup_web()
            if research.evidence:
                answer_pack = compact_evidence(result.evidence, asked, budget=COMBINED_ANSWER_BUDGET)
                context, graph_items = build_context(answer_pack.context)
                if on_status:
                    on_status("synthesizing")
                raw, details = await asyncio.to_thread(generate)
                if details.truncated is True:
                    raise ValueError("Incomplete model answer")
                parsed = ConversationAnswer.model_validate_json(raw)
    except ValueError:
        # Validation errors can contain generated content; do not log that text.
        log.warning("LLM output không hợp lệ hoặc bị cắt")
        raise HTTPException(status_code=503, detail="Model trả lời hiện không khả dụng.") from None
    except Exception:
        log.exception("LLM generation lỗi")
        raise HTTPException(status_code=503, detail="Model trả lời hiện không khả dụng.") from None

    selected = prompt_evidence(answer_pack.evidence, details)
    if parsed.answer_type != "answered" or not selected:
        return ChatResponse(
            answer=missing, sources=[], resolution_status="not_found",
            answer_type="insufficient_evidence",
        )
    observe_grounded_qa(
        os.environ.get("OBSERVABILITY_CONTENT_CAPTURE", "metadata"),
        model=details.model, corpus_version="opensearch",
        evidence_ids=[str(item.id) for item in selected],
        token_usage=details.token_usage, grounded=True,
        latency_ms=(time.perf_counter() - started) * 1000,
        correlation_id=correlation_id.get(), prompt=question,
        evidence=' '.join(item.text for item in selected),
    )
    correction = query.corrections[0] if query.corrections and selected else {}
    return ChatResponse(
        answer=(WEB_LABEL + "\n\n" if any(item.to_source().get("source_type") == "web" for item in selected) else "")
            + visible_answer(parsed.answer), sources=[item.to_source() for item in selected],
        corrected_from=correction.get("original", ""),
        corrected_to=correction.get("suggested", ""),
        intent=",".join(sorted(query.intent)) if selected else "",
        resolution_status="resolved",
        answer_type="answered",
        follow_up_questions=related_follow_ups(
            [], asked,
            graph_context=result.graph_context, evidence=selected,
        ),
    )


mount_conversation_routes(router, get_repository, _chat)
