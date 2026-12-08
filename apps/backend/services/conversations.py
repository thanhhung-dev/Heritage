"""Transactional conversation persistence around the existing grounded-answer pipeline."""
from __future__ import annotations

import asyncio
import json
import math
from hashlib import sha256
from collections.abc import Awaitable, Callable
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit
from uuid import UUID, uuid4

from sqlalchemy import func, select, text, tuple_
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from apps.backend.shared.common.config import chat_timeout_seconds
from apps.backend.data.models.admin import AdminAccount
from apps.backend.data.models.chat import ChatMessage, Conversation, MessageCitation
from apps.backend.data.models.heritage import Heritage
from apps.backend.data.models.scene import Scene
from apps.backend.schemas.chat import (
    ChatAnswer as GroundedAnswer, ChatContextMessage, ChatMessageCreate, ChatMessageResponse, ChatOutcome,
    ChatResponse, ConversationDetailResponse, MAX_CONTEXT_MESSAGES,
    ConversationResponse, MessageCitationResponse, TourChatMessageCreate,
)
from apps.backend.services.chat_context import bounded_history
from apps.backend.integrations.context_store import enqueue_quietly, forget_quietly, history_if_fresh, mark_down


class ChatServiceError(Exception):
    """Application error translated into HTTP only at the router boundary."""

    def __init__(self, code: str, detail: str):
        self.code = code
        self.detail = detail
        super().__init__(detail)


def citation_from_source(source: dict, message_id: UUID) -> MessageCitation:
    url = source.get("url") or None
    if url:
        try:
            parsed = urlsplit(url)
            if parsed.scheme not in {"http", "https"} or not parsed.hostname or parsed.username or parsed.password:
                url = None
        except (TypeError, ValueError):
            url = None
    score = source.get("score")
    if not isinstance(score, (int, float)) or isinstance(score, bool) or not math.isfinite(score):
        score = None
    return MessageCitation(
        id=uuid4(), message_id=message_id,
        source_title=str(source.get("doc") or source.get("passage_id") or "").strip(),
        source_url=url, relevance_score=score,
    )


def message_response(message: ChatMessage) -> ChatMessageResponse:
    metadata = message.response_metadata or {}
    outcome = ChatOutcome.model_validate({
        **metadata, "abstained": message.abstained,
    })
    citation_order = metadata.get("citation_order", [])
    positions = {value: index for index, value in enumerate(citation_order)} if isinstance(citation_order, list) else {}
    citations = sorted(message.citation_records, key=lambda item: (positions.get(str(item.id), len(positions)), str(item.id)))
    return ChatMessageResponse(
        **outcome.outcome_data(), id=message.id, conversation_id=message.conversation_id,
        role=message.role, content=message.content, created_at=message.created_at,
        citations=citations, sources=message.citations or [],
    )


class ConversationService:
    def __init__(self, db: AsyncSession, contexts=None):
        self.db = db
        self.contexts = contexts

    async def require_account(self, account_id: int) -> None:
        account = (await self.db.execute(
            select(AdminAccount.id, AdminAccount.is_active).where(AdminAccount.id == account_id)
        )).first()
        if account is None or not account.is_active:
            raise ChatServiceError("unauthorized", "Tài khoản không tồn tại hoặc đã bị khóa.")

    async def require_owned(self, conversation_id: UUID, account_id: int | None, *, lock: bool = False) -> Conversation:
        if account_id is None:
            raise ChatServiceError("forbidden", "Bạn cần đăng nhập để truy cập cuộc trò chuyện đã lưu.")
        query = select(Conversation).where(Conversation.id == conversation_id)
        if lock:
            query = query.with_for_update().execution_options(populate_existing=True)
        conversation = (await self.db.execute(query)).scalar_one_or_none()
        if conversation is None:
            raise ChatServiceError("not_found", "Không tìm thấy cuộc trò chuyện.")
        if conversation.account_id != account_id:
            raise ChatServiceError("forbidden", "Bạn không có quyền truy cập cuộc trò chuyện này.")
        return conversation

    async def lock_scope(self, account_id: int, heritage_id: int, area_id: str, scene_id: int | None = None) -> None:
        # The scope lock also covers first-send, when no conversation row exists.
        # SQLite is used only by isolated tests; it cannot establish this guarantee.
        if self.db.get_bind().dialect.name == "postgresql":
            scope_key = f"{account_id}:{heritage_id}:{area_id}"
            if scene_id is not None:
                scope_key += f":scene:{scene_id}"
            key = int.from_bytes(sha256(scope_key.encode()).digest()[:8], "big", signed=True)
            await self.db.execute(text("SET LOCAL lock_timeout = '5s'"))
            await self.db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": key})

    async def validated_heritage(self, heritage_id: int, area_id: str | None):
        heritage = (await self.db.execute(
            select(Heritage.id, Heritage.slug, Heritage.title, Heritage.region).where(
                Heritage.id == heritage_id, Heritage.publish_state == "published",
            )
        )).first()
        if heritage is None:
            raise ChatServiceError("not_found", "Không tìm thấy di sản đã công bố.")
        if area_id:
            from apps.backend.services.tour_scope import resolve_area
            try:
                matches = resolve_area(heritage.slug).id == area_id
            except ValueError:
                matches = False
            if not matches:
                raise ChatServiceError("bad_request", "Khu vực không khớp di sản đã công bố.")
        return heritage

    async def validated_scene(self, heritage_id: int, scene_id: int | None) -> None:
        if scene_id is not None:
            scene = (await self.db.execute(select(Scene.id).where(
                Scene.id == scene_id, Scene.heritage_id == heritage_id,
            ))).scalar_one_or_none()
            if scene is None:
                raise ChatServiceError("bad_request", "Cảnh không thuộc di sản đang tham quan.")

    async def current(self, account_id: int, heritage_id: int, area_id: str, scene_id: int | None = None) -> Conversation | None:
        return (await self.db.execute(select(Conversation).where(
            Conversation.account_id == account_id, Conversation.heritage_id == heritage_id,
            Conversation.active_area_id == area_id, Conversation.is_current.is_(True),
            Conversation.scene_id == scene_id,
        ).execution_options(populate_existing=True))).scalar_one_or_none()

    async def get_current(self, account_id: int, heritage_id: int, area_id: str, scene_id: int | None = None) -> ConversationResponse | None:
        await self.require_account(account_id)
        await self.validated_heritage(heritage_id, area_id)
        await self.validated_scene(heritage_id, scene_id)
        conversation = await self.current(account_id, heritage_id, area_id, scene_id)
        return ConversationResponse.model_validate(conversation) if conversation else None

    async def validate_current_request(self, request: TourChatMessageCreate, account_id: int) -> None:
        await self.require_account(account_id)
        await self.validated_heritage(request.heritage_id, request.active_area_id)
        scene_id = request.tour_context.scene_id if request.tour_context else None
        await self.validated_scene(request.heritage_id, scene_id)
        if request.conversation_id:
            conversation = await self.require_owned(request.conversation_id, account_id)
            if (conversation.heritage_id != request.heritage_id or conversation.active_area_id != request.active_area_id
                    or conversation.scene_id != scene_id):
                raise ChatServiceError("bad_request", "Cuộc trò chuyện không khớp tour đang mở.")
            if not conversation.is_current:
                raise ChatServiceError("conflict", "Tour đã có phiên mới. Hãy tải lại hội thoại hiện hành.")

    async def list_conversations(self, account_id: int, *, limit: int = 50, offset: int = 0) -> list[ConversationResponse]:
        await self.require_account(account_id)
        rows = await self.db.execute(
            select(Conversation).where(Conversation.account_id == account_id)
            .order_by(Conversation.updated_at.desc(), Conversation.id.desc()).limit(limit).offset(offset)
        )
        return [ConversationResponse.model_validate(row) for row in rows.scalars().all()]

    async def get_detail(
        self, conversation_id: UUID, account_id: int, *, limit: int = 100, offset: int = 0,
        latest: bool = False, before: UUID | None = None,
    ) -> ConversationDetailResponse:
        await self.require_account(account_id)
        conversation = await self.require_owned(conversation_id, account_id)
        if (latest or before) and offset:
            raise ChatServiceError("bad_request", "Không kết hợp cursor/trang mới nhất với offset.")
        query = select(ChatMessage).where(ChatMessage.conversation_id == conversation_id).options(selectinload(ChatMessage.citation_records))
        if before:
            anchor = (await self.db.execute(select(ChatMessage.created_at).where(
                ChatMessage.id == before, ChatMessage.conversation_id == conversation_id,
            ))).scalar_one_or_none()
            if anchor is None:
                raise ChatServiceError("bad_request", "Mốc lịch sử không thuộc cuộc trò chuyện.")
            query = query.where(tuple_(ChatMessage.created_at, ChatMessage.id) < tuple_(anchor, before))
        if latest or before:
            rows = (await self.db.execute(query.order_by(ChatMessage.created_at.desc(), ChatMessage.id.desc()).limit(limit + 1))).scalars().all()
            has_more = len(rows) > limit
            messages = list(reversed(rows[:limit]))
        else:
            messages = (await self.db.execute(query.order_by(ChatMessage.created_at.asc(), ChatMessage.id.asc()).limit(limit).offset(offset))).scalars().all()
            has_more = False
        total = (await self.db.execute(select(func.count()).select_from(ChatMessage).where(
            ChatMessage.conversation_id == conversation_id,
        ))).scalar_one()
        return ConversationDetailResponse(
            **ConversationResponse.model_validate(conversation).model_dump(),
            messages=[message_response(row) for row in messages], total_messages=total,
            has_more=has_more if latest or before else offset + len(messages) < total,
            before=messages[0].id if has_more and messages else None,
        )

    async def delete_conversation(self, conversation_id: UUID, account_id: int) -> None:
        try:
            await self.require_account(account_id)
            scope = await self.require_owned(conversation_id, account_id)
            if scope.heritage_id is not None and scope.active_area_id:
                await self.lock_scope(account_id, scope.heritage_id, scope.active_area_id, scope.scene_id)
            conversation = await self.require_owned(conversation_id, account_id, lock=True)
            await self.db.delete(conversation)
            await self.db.commit()
            await forget_quietly(self.contexts, conversation_id)
        except BaseException:
            await self.db.rollback()
            raise

    async def send(
        self, request: ChatMessageCreate, account_id: int | None,
        answerer: Callable[[ChatMessageCreate, list[ChatContextMessage]], Awaitable[GroundedAnswer]],
    ) -> ChatResponse:
        timeout = chat_timeout_seconds()
        try:
            # Includes lock wait, history, inference and commit, not only the model call.
            return await asyncio.wait_for(self._send(request, account_id, answerer), timeout=timeout)
        except TimeoutError:
            await self.db.rollback()
            raise ChatServiceError("timeout", f"Lưu/gửi hội thoại quá thời gian chờ {timeout:g} giây. Hãy tải lại trước khi thử lại.") from None
        except DBAPIError as error:
            await self.db.rollback()
            if getattr(error.orig, "sqlstate", None) == "55P03":
                raise ChatServiceError("conflict", "Tour đang xử lý lượt chat khác. Hãy đợi rồi tải lại.") from None
            raise

    async def _send(
        self, request: ChatMessageCreate, account_id: int | None,
        answerer: Callable[[ChatMessageCreate, list[ChatContextMessage]], Awaitable[GroundedAnswer]],
    ) -> ChatResponse:
        timeout = chat_timeout_seconds()
        try:
            if account_id is not None:
                await self.require_account(account_id)
            tour = isinstance(request, TourChatMessageCreate)
            scene_id = request.tour_context.scene_id if request.tour_context else None
            if tour:
                if account_id is None:
                    raise ChatServiceError("unauthorized", "Bạn cần đăng nhập để lưu hội thoại tour.")
                await self.lock_scope(account_id, request.heritage_id, request.active_area_id, scene_id)
                await self.validate_current_request(request, account_id)
                current = await self.current(account_id, request.heritage_id, request.active_area_id, scene_id)
                if request.start_new:
                    if current:
                        current.is_current = False
                        await self.db.flush()
                elif request.conversation_id is None and current:
                    request = request.model_copy(update={"conversation_id": current.id})
            elif account_id is not None and request.conversation_id:
                scope = await self.require_owned(request.conversation_id, account_id)
                if scope.heritage_id is not None and scope.active_area_id:
                    await self.lock_scope(account_id, scope.heritage_id, scope.active_area_id, scope.scene_id)
            if request.conversation_id is not None:
                conversation = await self.require_owned(request.conversation_id, account_id, lock=True)
                if conversation.scene_id is not None and conversation.scene_id != scene_id:
                    raise ChatServiceError("bad_request", "Cuộc trò chuyện không khớp cảnh đang mở.")
                if tour and not conversation.is_current:
                    raise ChatServiceError("conflict", "Tour đã có phiên mới. Hãy tải lại hội thoại hiện hành.")
                if request.active_area_id is not None and request.active_area_id != conversation.active_area_id:
                    raise ChatServiceError("bad_request", "Khu vực không khớp với cuộc trò chuyện. Hãy bắt đầu hội thoại mới.")
                if request.heritage_id is not None and request.heritage_id != conversation.heritage_id:
                    raise ChatServiceError("bad_request", "Di sản không khớp với cuộc trò chuyện hiện tại.")
                if request.conversation_context:
                    raise ChatServiceError("bad_request", "Hội thoại đã lưu sử dụng lịch sử từ máy chủ; không nhận lịch sử thay thế.")
                latest_id = (await self.db.execute(
                    select(ChatMessage.id).where(ChatMessage.conversation_id == conversation.id)
                    .order_by(ChatMessage.created_at.desc(), ChatMessage.id.desc()).limit(1)
                )).scalar_one_or_none()
                history = None
                if self.contexts is not None and latest_id is not None:
                    try:
                        history = history_if_fresh(await self.contexts.load(conversation.id), latest_id)
                    except Exception:
                        mark_down()
                        history = None
                if history is None:
                    rows = (await self.db.execute(
                        select(ChatMessage.role, ChatMessage.content)
                        .where(ChatMessage.conversation_id == conversation.id)
                        .order_by(ChatMessage.created_at.desc(), ChatMessage.id.desc()).limit(MAX_CONTEXT_MESSAGES)
                    )).all()
                    history = bounded_history(rows)
            else:
                conversation = Conversation(
                    id=uuid4(), account_id=account_id, title=request.message[:200], heritage_id=request.heritage_id,
                    active_area_id=request.active_area_id, is_current=tour, scene_id=scene_id if tour else None,
                )
                history = request.conversation_context

            effective_request = request.model_copy(update={
                "active_area_id": conversation.active_area_id,
                "heritage_id": conversation.heritage_id,
            })
            if conversation.heritage_id is not None:
                heritage = await self.validated_heritage(conversation.heritage_id, conversation.active_area_id)
                effective_request = effective_request.model_copy(update={
                    "heritage_context": {"slug": heritage.slug, "title": heritage.title, "region": heritage.region},
                })

            if request.conversation_id is None:
                self.db.add(conversation)

            answer = await asyncio.wait_for(answerer(effective_request, history), timeout=timeout)
            if not answer.answer.strip() or answer.resolution_status == "unavailable":
                raise ChatServiceError("inference", "Hệ thống AI hiện không thể trả lời. Vui lòng thử lại.")
            if answer.answer_type == "answered" and not answer.sources:
                raise ChatServiceError("inference", "Câu trả lời chưa có bằng chứng hợp lệ. Vui lòng thử lại.")

            now = datetime.now(timezone.utc)
            user_message = ChatMessage(
                id=uuid4(), conversation_id=conversation.id, role="user", content=request.message,
                citations=[], abstained=False, created_at=now, citation_records=[],
            )
            assistant_message = ChatMessage(
                id=uuid4(), conversation_id=conversation.id, role="assistant", content=answer.answer,
                citations=answer.sources, abstained=answer.abstained, response_metadata=answer.outcome_data(),
                retrieval_strategy="development_mock" if answer.answer_type == "development_mock" else "opensearch_hybrid",
                created_at=now + timedelta(microseconds=1),
            )
            assistant_message.citation_records = [citation_from_source(source, assistant_message.id) for source in answer.sources]
            safe_sources = [
                {**source, **({"url": citation.source_url} if "url" in source else {}),
                 **({"score": citation.relevance_score} if "score" in source else {})}
                for source, citation in zip(answer.sources, assistant_message.citation_records)
            ]
            # Fail before committing if an adapter returns non-JSON source metadata.
            json.dumps(safe_sources, allow_nan=False)
            assistant_message.citations = safe_sources
            assistant_message.response_metadata["citation_order"] = [str(item.id) for item in assistant_message.citation_records]
            conversation.updated_at = assistant_message.created_at
            self.db.add_all([user_message, assistant_message])
            await self.db.flush()
            response = ChatResponse(
                conversation_id=conversation.id, message_id=assistant_message.id, answer=answer.answer,
                citations=[MessageCitationResponse.model_validate(citation) for citation in assistant_message.citation_records],
                sources=safe_sources,
                **answer.outcome_data(),
            )
            # Both turns and every citation commit as one unit before the response is sent.
            await self.db.commit()
            await enqueue_quietly(self.contexts, conversation.id)
            return response
        except TimeoutError:
            await self.db.rollback()
            raise ChatServiceError("timeout", f"AI phản hồi quá thời gian chờ {timeout:g} giây. Vui lòng thử lại.") from None
        except BaseException:
            await self.db.rollback()
            raise
