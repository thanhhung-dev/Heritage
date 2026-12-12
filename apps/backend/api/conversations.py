"""HTTP adapters for account-owned conversations around a supplied AI pipeline."""
from __future__ import annotations

import logging
import asyncio
import json
from contextlib import asynccontextmanager, contextmanager, suppress
from uuid import UUID
from types import SimpleNamespace

from fastapi import Depends, HTTPException, Query, Request, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.responses import StreamingResponse
from sqlalchemy.exc import SQLAlchemyError

from apps.backend.shared.common.config import chat_timeout_seconds
from apps.backend.integrations.llm import llama_abort_scope
from apps.backend.shared.security import decode_access_token, get_current_user
from apps.backend.data.db.base import AsyncSessionLocal
from apps.backend.schemas.chat import (
    ChatAnswer, ChatMessageCreate, ChatResponse, ConversationDetailResponse, ConversationResponse,
    CurrentConversationResponse, TourChatMessageCreate,
)
from apps.backend.services.conversations import ChatServiceError, ConversationService
from apps.backend.integrations import context_store
from apps.backend.services import chat_fallback
from apps.backend.services.tour_guide import resolve_tour_context

log = logging.getLogger(__name__)
optional_bearer = HTTPBearer(auto_error=False)
STREAM_STATUS_STAGES = frozenset({
    "analyzing", "searching", "graph_search", "web_search", "synthesizing",
})


def publish_stream_status(queue, stage: str) -> None:
    if stage in STREAM_STATUS_STAGES:
        queue.put_nowait(stage)



async def get_chat_db():
    if AsyncSessionLocal.kw.get("bind") is None:
        raise HTTPException(503, "Cơ sở dữ liệu hội thoại chưa được cấu hình.")
    async with AsyncSessionLocal() as db:
        yield db


async def get_optional_account_id(
    request: Request, credentials: HTTPAuthorizationCredentials | None = Depends(optional_bearer),
    db=Depends(get_chat_db),
):
    if credentials is None:
        if request.headers.get("authorization") is not None:
            raise HTTPException(401, "Thông tin xác thực không hợp lệ.")
        return None
    claims = await get_current_user(
        payload=decode_access_token(credentials.credentials), token=credentials.credentials, db=db,
    )
    try:
        account_id = int(claims["sub"])
        if account_id <= 0 or claims.get("type") not in (None, "access"):
            raise ValueError()
        return account_id
    except (KeyError, ValueError, TypeError):
        raise HTTPException(401, "Token tài khoản không hợp lệ.") from None


async def get_authenticated_account_id(account_id: int | None = Depends(get_optional_account_id)):
    if account_id is None:
        raise HTTPException(401, "Bạn cần đăng nhập để quản lý cuộc trò chuyện.")
    return account_id


def get_conversation_service(db=Depends(get_chat_db)):
    return ConversationService(db, contexts=context_store.configured_store())


async def validated_tour_context(request):
    """Both chat adapters validate optional scene identity before retrieval."""
    if request.tour_context is None:
        return None
    if AsyncSessionLocal.kw.get("bind") is None:
        raise HTTPException(503, "Không thể xác minh ngữ cảnh tham quan lúc này.")
    async with AsyncSessionLocal() as db:
        try:
            return await resolve_tour_context(request, db)
        except ValueError as error:
            raise HTTPException(422, str(error)) from None
        except SQLAlchemyError:
            raise HTTPException(503, "Không thể xác minh tư liệu của điểm tham quan lúc này.") from None


@contextmanager
def conversation_errors():
    try:
        yield
    except ChatServiceError as error:
        codes = {"unauthorized": 401, "forbidden": 403, "not_found": 404, "bad_request": 400, "conflict": 409, "timeout": 504}
        raise HTTPException(codes.get(error.code, 500), error.detail) from None
    except HTTPException:
        raise
    except Exception as error:
        log.error("Conversation transaction failed (%s)", type(error).__name__)
        raise HTTPException(500, "Không thể lưu hoặc đọc cuộc trò chuyện. Vui lòng thử lại.") from None


async def _watch_llama_disconnect(http_request: Request, abort) -> None:
    try:
        while True:
            if await http_request.is_disconnected():
                abort.abort()
                return
            await asyncio.sleep(0.05)
    except asyncio.CancelledError:
        return


@asynccontextmanager
async def abort_llama_on_disconnect(http_request: Request):
    """Close in-flight llama.cpp HTTP so client abort frees the single GPU slot."""
    async with llama_abort_scope() as abort:
        watcher = asyncio.create_task(_watch_llama_disconnect(http_request, abort))
        try:
            yield
        finally:
            watcher.cancel()
            with suppress(asyncio.CancelledError):
                await watcher



def mount_conversation_routes(router, get_repository, pipeline):
    """Use identical persistence/auth semantics for both existing router paths."""
    def make_answerer(repository, on_status=None, *, answer_cache=None):
        async def answerer(message, history):
            local_fallback = chat_fallback.development_fallback_enabled()
            retrieved = None
            async def search_evidence(*args, **kwargs):
                nonlocal retrieved
                retrieved = await repository.search_evidence(*args, **kwargs)
                return retrieved
            async def fallback():
                if message.active_area_id:
                    answer = chat_fallback.scoped_service_unavailable(message.active_area_id)
                    if message.tour_context:
                        snapshot = await validated_tour_context(message)
                        answer = answer.model_copy(update={
                            "reply_context": snapshot.model_copy(update={"story_id": None}),
                            "follow_up_questions": [],
                        })
                    return answer
                evidence = retrieved.evidence if retrieved is not None else []
                return await chat_fallback.development_answer(
                    message.message, history=[item.model_dump() for item in history],
                    context="\n\n".join(item.text for item in evidence)[:4800],
                    sources=[item.to_source() for item in evidence],
                )
            try:
                inference = pipeline(message.model_copy(update={
                    "conversation_context": history,
                }), SimpleNamespace(search_evidence=search_evidence), answer_cache=answer_cache,
                    **({"on_status": on_status} if on_status else {}))
                result = await asyncio.wait_for(inference, timeout=chat_fallback.LOCAL_INFERENCE_TIMEOUT_SECONDS) if local_fallback else await inference
                return ChatAnswer.model_validate(result)
            except TimeoutError:
                if local_fallback:
                    return await fallback()
                raise ChatServiceError("timeout", f"AI phản hồi quá thời gian chờ {chat_timeout_seconds():g} giây.") from None
            except HTTPException as error:
                if error.status_code == 422:
                    raise
                if local_fallback and error.status_code in {500, 503, 504}:
                    return await fallback()
                if error.status_code == 504:
                    raise ChatServiceError("timeout", error.detail) from None
                raise ChatServiceError("inference", "Hệ thống AI hiện không thể trả lời. Vui lòng thử lại.") from None
        return answerer

    @router.post("/chat/message", response_model=ChatResponse, status_code=201, responses={
        401: {"description": "JWT không hợp lệ"}, 403: {"description": "Không phải chủ sở hữu"},
        500: {"description": "AI hoặc lưu trữ hội thoại lỗi"},
        504: {"description": "AI vượt CHAT_TIMEOUT_SECONDS (mặc định 120 giây)."},
    })
    async def create_chat_message(
        request: ChatMessageCreate,
        http_request: Request,
        account_id: int | None = Depends(get_optional_account_id),
        service: ConversationService = Depends(get_conversation_service),
        repository=Depends(get_repository),
    ):
        async with abort_llama_on_disconnect(http_request):
            with conversation_errors():
                return await service.send(request, account_id, make_answerer(
                    repository, answer_cache=getattr(http_request.app.state, "answer_cache", None),
                ))

    @router.get("/chat/conversations/current", response_model=CurrentConversationResponse)
    async def current_conversation(
        heritage_id: int = Query(gt=0), active_area_id: str = Query(min_length=1, max_length=80),
        account_id: int = Depends(get_authenticated_account_id),
        service: ConversationService = Depends(get_conversation_service),
        scene_id: int | None = Query(default=None, gt=0),
    ):
        from apps.backend.services.tour_scope import resolve_area
        try:
            area = resolve_area(active_area_id).id
        except ValueError:
            raise HTTPException(422, "Khu vực tham quan không hợp lệ.") from None
        with conversation_errors():
            return CurrentConversationResponse(conversation=await service.get_current(account_id, heritage_id, area, scene_id))

    @router.post("/chat/message/stream", response_class=StreamingResponse, responses={
        200: {"description": "SSE status/result/error. Result có ID hội thoại/tin nhắn sau commit."},
        401: {"description": "Cần JWT tài khoản hợp lệ"},
        403: {"description": "Không phải chủ sở hữu"},
        409: {"description": "Hội thoại không còn hiện hành; tải lại trước khi gửi"},
    })
    async def persisted_stream(
        request: TourChatMessageCreate, http_request: Request,
        account_id: int = Depends(get_authenticated_account_id),
        service: ConversationService = Depends(get_conversation_service), repository=Depends(get_repository),
    ):
        # Fail known ownership/scope errors before opening SSE. Rechecked under
        # the scope lock by send(), since another device can start a new session.
        with conversation_errors():
            await service.validate_current_request(request, account_id)

        async def events():
            queue: asyncio.Queue[str] = asyncio.Queue()
            task = None

            def encode(value):
                return f"data: {json.dumps(value, ensure_ascii=False)}\n\n"

            try:
                async with abort_llama_on_disconnect(http_request):
                    yield encode({"type": "status", "stage": "analyzing"})
                    task = asyncio.create_task(service.send(request, account_id, make_answerer(
                        repository, lambda stage: publish_stream_status(queue, stage), answer_cache=getattr(http_request.app.state, "answer_cache", None),
                    )))
                    while not task.done() or not queue.empty():
                        try:
                            stage = await asyncio.wait_for(queue.get(), timeout=0.1)
                        except TimeoutError:
                            continue
                        yield encode({"type": "status", "stage": stage})
                    with conversation_errors():
                        result = await task
                    yield encode({"type": "result", "data": result.model_dump(mode="json")})
            except HTTPException as error:
                yield encode({"type": "error", "status": error.status_code, "message": error.detail})
            finally:
                if task and not task.done():
                    task.cancel()
                if task:
                    with suppress(asyncio.CancelledError, Exception):
                        await task

        return StreamingResponse(events(), media_type="text/event-stream", headers={
            "Cache-Control": "no-cache", "X-Accel-Buffering": "no",
        })

    @router.get("/chat/conversations", response_model=list[ConversationResponse])
    async def list_conversations(
        account_id: int = Depends(get_authenticated_account_id),
        service: ConversationService = Depends(get_conversation_service),
        limit: int = Query(default=50, ge=1, le=100), offset: int = Query(default=0, ge=0),
    ):
        with conversation_errors():
            return await service.list_conversations(account_id, limit=limit, offset=offset)

    @router.get("/chat/conversations/{conversation_id}/messages", response_model=ConversationDetailResponse)
    async def get_messages(
        conversation_id: UUID,
        account_id: int = Depends(get_authenticated_account_id),
        service: ConversationService = Depends(get_conversation_service),
        limit: int = Query(default=100, ge=1, le=500), offset: int = Query(default=0, ge=0),
        latest: bool = False, before: UUID | None = None,
    ):
        with conversation_errors():
            return await service.get_detail(conversation_id, account_id, limit=limit, offset=offset, latest=latest, before=before)

    @router.delete("/chat/conversations/{conversation_id}", status_code=204, response_class=Response)
    async def delete_conversation(
        conversation_id: UUID,
        account_id: int = Depends(get_authenticated_account_id),
        service: ConversationService = Depends(get_conversation_service),
    ):
        with conversation_errors():
            await service.delete_conversation(conversation_id, account_id)
        return Response(status_code=204)
