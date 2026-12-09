"""Conversation API tests with real SQLAlchemy persistence and signed JWTs.

Only the retrieval/model boundary is mocked. SQLite is isolated per test; its
small async facade exercises the same service queries, commits and rollbacks
without installing an async SQLite driver or contacting a live database.
"""
from __future__ import annotations

import asyncio
import importlib
import json
import os
import secrets
import threading
import time
import unittest
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch
from uuid import UUID, uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient
from prometheus_client import REGISTRY
from sqlalchemy import Boolean, Column, DateTime, Integer, MetaData, Table, Text, create_engine, event, func, select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from apps.backend.api import chat as chat_api
from apps.backend.shared.security import create_access_token, create_password_reset_token
from apps.backend.data.models.chat import ChatFeedback, ChatMessage, ChatSession, Conversation, MessageCitation
from apps.backend.data.models.revoked_token import RevokedToken
from apps.backend.services.token_revocation import token_digest
from apps.backend.services import conversations as conversation_service


class AsyncTestSession:
    """AsyncSession-compatible facade over an actual, transactional test database."""

    def __init__(self, engine):
        self.session = Session(engine, expire_on_commit=False)

    def add(self, entity):
        self.session.add(entity)

    def add_all(self, entities):
        self.session.add_all(entities)

    def get_bind(self):
        return self.session.get_bind()

    async def execute(self, statement, params=None):
        return self.session.execute(statement, params)

    async def flush(self):
        self.session.flush()

    async def commit(self):
        self.session.commit()

    async def rollback(self):
        self.session.rollback()

    async def delete(self, entity):
        self.session.delete(entity)


class ChatConversationTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict("os.environ", {"CHAT_REQUIRE_SOURCES": "true"}))
        self.enterContext(patch.dict(os.environ, {
            "LANGFUSE_ENABLED": "false", "OTEL_TRACING_ENABLED": "false", "APP_ENVIRONMENT": "test",
            "JWT_SECRET_KEY": secrets.token_urlsafe(48), "JWT_ISSUER": "", "JWT_AUDIENCE": "",
        }))
        metadata = MetaData()
        accounts = Table(
            "account", metadata, Column("id", Integer, primary_key=True),
            Column("is_active", Boolean, nullable=False),
            Column("email", Text), Column("username", Text), Column("password_hash", Text),
            Column("locked_until", DateTime), Column("role_id", Integer),
            Column("token_version", Integer, nullable=False, server_default="0"),
        )
        roles = Table("roles", metadata, Column("id", Integer, primary_key=True), Column("name", Text))
        heritages = Table(
            "heritage", metadata, Column("id", Integer, primary_key=True),
            Column("publish_state", Text, nullable=False),
            Column("title", Text), Column("region", Text), Column("slug", Text),
        )
        scenes = Table("scene", metadata, Column("id", Integer, primary_key=True),
                       Column("heritage_id", Integer), Column("sequence", Integer), Column("title", Text))
        for model in (Conversation, ChatSession, ChatMessage, MessageCitation, ChatFeedback, RevokedToken):
            table = model.__table__.to_metadata(metadata)
            for column in table.columns:
                # Production UUID defaults are PostgreSQL-specific. All inserted
                # test/service rows explicitly supply UUIDs; constraints stay intact.
                if column.server_default is not None and "gen_random_uuid" in str(column.server_default.arg):
                    column.server_default = None
        self.engine = create_engine(
            "sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False},
        )
        self.addCleanup(self.engine.dispose)

        @event.listens_for(self.engine, "connect")
        def configure_sqlite(connection, _):
            connection.execute("PRAGMA foreign_keys=ON")
            connection.create_function("jsonb_array_length", 1, lambda value: len(json.loads(value)))
            connection.create_function("jsonb_extract_path_text", 2, lambda value, key:
                ("true" if json.loads(value).get(key) is True else "false" if json.loads(value).get(key) is False else json.loads(value).get(key)))

        # create_all is restricted to this disposable in-memory test database.
        metadata.create_all(self.engine)
        with self.engine.begin() as connection:
            connection.execute(roles.insert(), {"id": 1, "name": "USER"})
            connection.execute(accounts.insert(), [
                {"id": 1, "is_active": True}, {"id": 2, "is_active": True}, {"id": 3, "is_active": False},
            ])
            connection.execute(heritages.insert(), [
                {"id": 10, "publish_state": "published", "title": "Chùa Thiên Mụ", "region": "Huế", "slug": "chua-thien-mu"},
                {"id": 11, "publish_state": "draft", "title": "Private draft", "region": "Huế", "slug": "private"},
            ])
            connection.execute(scenes.insert(), [
                {"id": 100, "heritage_id": 10, "sequence": 2, "title": "Cảnh Thiên Mụ"},
                {"id": 101, "heritage_id": 10, "sequence": 0, "title": "Cảnh thứ hai"},
                {"id": 102, "heritage_id": 11, "sequence": 0, "title": "Cảnh di sản khác"},
            ])

        self.source = {
            "passage_id": "42", "doc": "Chùa Thiên Mụ",
            "url": "https://example.org/thien-mu", "score": 0.91, "active_area_id": "chua-thien-mu",
        }
        self.query = SimpleNamespace(
            ambiguous=False, corrections=[], intent=frozenset({"general"}), search_text="Câu hỏi đã chuẩn hóa",
        )
        self.evidence = SimpleNamespace(
            id="42", text="Chùa Thiên Mụ được dựng năm 1601.", active_area_id="chua-thien-mu", to_source=lambda: dict(self.source),
        )
        self.retrieval = SimpleNamespace(query=self.query, evidence=[self.evidence], graph_context=[])
        self.repository = SimpleNamespace(search_evidence=AsyncMock(return_value=self.retrieval))
        self.repository_requests = 0

        async def get_db():
            database = AsyncTestSession(self.engine)
            try:
                yield database
            finally:
                database.session.close()

        async def get_repository():
            self.repository_requests += 1
            yield self.repository

        app = FastAPI()
        app.include_router(chat_api.router, prefix="/api")
        app.dependency_overrides[chat_api.get_chat_db] = get_db
        app.dependency_overrides[chat_api.get_repository] = get_repository
        self.actual_generate = chat_api.generate_response
        self.generate = self.enterContext(patch.object(
            chat_api, "generate_response", return_value=json.dumps({
                "answer_type": "answered", "answer":"Chùa Thiên Mụ được dựng năm 1601.", "source_ids":["42"],
            }),
        ))
        self.generate.side_effect = lambda **kwargs: json.dumps({
            'decision': 'keep', 'standalone_question': '', 'context_refs': [], 'clarification_question': '',
        }) if kwargs.get('rewrite') else self.generate.return_value
        self.enterContext(patch.object(
            chat_api, "get_generation_details", return_value=SimpleNamespace(model="test-model", token_usage=25, truncated=False),
        ))
        self.client = self.enterContext(TestClient(app, raise_server_exceptions=False))

    def stream_turn(self, account_id=1, **extra):
        response = self.client.post("/api/chat/message/stream", headers=self.headers(account_id), json={
            "message": "Chùa Thiên Mụ xây năm nào?", "heritage_id": 10, "active_area_id": "chua-thien-mu", **extra,
        })
        self.assertEqual(response.status_code, 200, response.text)
        return [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]

    def test_scene_invitation_persists_and_arrival_uses_destination_history_without_moving_source(self):
        from apps.backend.api.public.chat.schemas import TourReplyContext

        question = "Tháp Phước Duyên có ý nghĩa gì?"
        catalog = [{"scene_id": 101, "scene_key": "s1", "scene_title": "Tháp Phước Duyên"}]

        async def context(request):
            return TourReplyContext(scene_id=request.tour_context.scene_id,
                scene_key="s3" if request.tour_context.scene_id == 100 else "s1",
                scene_title="Cảnh Thiên Mụ", mode="scene", navigation_scenes=catalog)

        def generate(**kwargs):
            if kwargs.get("navigation_schema"):
                return json.dumps({"current_scene_matches": False, "decision": "suggest", "question": question,
                    "destinations": [{"scene_id": 101, "match": "Tháp Phước Duyên"}]})
            return self.generate.return_value

        self.generate.side_effect = generate
        with patch.object(chat_api, "validated_tour_context", side_effect=context):
            invitation = self.stream_turn(message=question, tour_context={"scene_id": 100},
                                          scene_navigation={"action": "suggest"})[-1]
            self.assertEqual(invitation["type"], "result", invitation)
            source = invitation["data"]
            self.assertEqual(source["answer_type"], "suggestion")
            self.assertEqual(source["scene_navigation"]["destinations"][0]["scene_id"], 101)
            restored = self.client.get(f"/api/chat/conversations/{source['conversation_id']}/messages",
                                       headers=self.headers()).json()
            self.assertEqual(restored["messages"][-1]["scene_navigation"], source["scene_navigation"])
            arrival = self.stream_turn(message=question, tour_context={"scene_id": 101}, scene_navigation={
                "action": "arrived", "question": question, "target_scene_id": 101,
            })[-1]
            self.assertEqual(arrival["type"], "result", arrival)
            self.assertNotEqual(arrival["data"]["conversation_id"], source["conversation_id"])
            self.assertEqual(arrival["data"]["reply_context"]["scene_id"], 101)
            self.assertIsNone(arrival["data"]["scene_navigation"])
            self.assertEqual(self.counts(), (2, 4, 1))
            denied = self.client.post(
                "/api/chat/message/stream", headers=self.headers(), json={
                    "message": question, "heritage_id": 10, "active_area_id": "chua-thien-mu",
                    "conversation_id": source["conversation_id"], "tour_context": {"scene_id": 101},
                })
            self.assertEqual(denied.status_code, 400)

    def test_answer_cache_hit_keeps_account_ids_auth_history_and_commits_separate(self):
        from fastapi import HTTPException

        from apps.backend.api.public.chat.schemas import GuideStory, TourReplyContext
        from apps.backend.integrations.answer_cache import RedisAnswerStore
        from apps.backend.services.tour_guide import resolve_tour_context
        from apps.backend.services.web_research import ResearchResult
        from apps.backend.tests.test_answer_cache import RedisMemory

        async def validate(request):
            database = AsyncTestSession(self.engine)
            try:
                return await resolve_tour_context(request, database)
            except ValueError as error:
                raise HTTPException(422, str(error)) from None
            finally:
                database.session.close()

        redis = RedisMemory()
        store = RedisAnswerStore(redis, revision="test-http")
        question = "Chùa Thiên Mụ xây năm nào?"
        snapshot = TourReplyContext(scene_id=100, scene_key="s3", scene_title="Cảnh Thiên Mụ", mode="scene")
        payload = {"message": question, "heritage_id": 10, "active_area_id": "chua-thien-mu",
                   "tour_context": {"scene_id": 100}}
        # Hold the transport connected: this test covers cache/auth/transactions,
        # not Starlette's disconnect polling and cancellation scopes.
        with patch("apps.backend.integrations.answer_cache.configured_store", return_value=store), \
                patch("starlette.requests.Request.is_disconnected", new=AsyncMock(return_value=False)), \
                patch.object(chat_api, "validated_tour_context", new=AsyncMock(return_value=snapshot)), \
                patch("apps.backend.services.tour_chat.research_heritage", new=AsyncMock(return_value=ResearchResult())), \
                patch.dict("apps.backend.services.tour_guide.GUIDE_STORIES", {
                    ("chua-thien-mu", "Cảnh Thiên Mụ", None): (
                        GuideStory(id="test-public", label="Nguồn thử nghiệm", question=question, source_ids=["42"]),
                    ),
                }, clear=True), TestClient(self.client.app, raise_server_exceptions=False) as client:
            first = client.post("/api/chat/message", headers=self.headers(), json=payload)
            self.assertEqual(first.status_code, 201, first.text)
            self.assertTrue(redis.entries)
            self.generate.side_effect = AssertionError("Warm hit should not use inference")
            second_http = client.post("/api/chat/message/stream", headers=self.headers(2), json=payload)
            events = [json.loads(line[6:]) for line in second_http.text.splitlines() if line.startswith("data: ")]
            self.assertEqual(events[-1]["type"], "result", events)
            second = events[-1]["data"]
            self.assertEqual(second["answer"], first.json()["answer"])
            self.assertEqual(second["follow_up_questions"], [])
            self.assertNotEqual(second["conversation_id"], first.json()["conversation_id"])
            self.assertNotEqual(second["message_id"], first.json()["message_id"])
            self.assertEqual(self.counts(), (2, 4, 2))
            self.assertNotIn("synthesizing", [event.get("stage") for event in events])
            denied = client.post("/api/chat/message", headers=self.headers(2), json={
                **payload, "conversation_id": first.json()["conversation_id"],
            })
            self.assertEqual(denied.status_code, 403, denied.text)
            # Use relational validation after the successful writes. Independent
            # sessions must not share SQLite's single connection during a write.
            with patch.object(chat_api, "validated_tour_context", side_effect=validate):
                guest = client.post("/api/chat", json=payload)
                self.assertEqual(guest.status_code, 200, guest.text)
                self.assertEqual(guest.json()["answer"], first.json()["answer"])
                # A warm answer cannot authorize a forged scene or draft tour.
                for path, headers in (("/api/chat", {}), ("/api/chat/message", self.headers())):
                    invalid = client.post(path, headers=headers, json={**payload, "tour_context": {"scene_id": 999}})
                    self.assertEqual(invalid.status_code, 422, invalid.text)
                unpublished = client.post("/api/chat", json={**payload, "heritage_id": 11})
                self.assertEqual(unpublished.status_code, 422, unpublished.text)
            self.assertEqual(self.counts(), (2, 4, 2))
            if "/api/chat/stream" in client.app.openapi()["paths"]:
                stream = client.post("/api/chat/stream", json=payload)
                self.assertIn('"type": "result"', stream.text)
                self.assertNotIn('"stage": "synthesizing"', stream.text)
            with patch.object(AsyncTestSession, "commit", side_effect=SQLAlchemyError("offline")) as commit:
                failed = client.post("/api/chat/message/stream", headers=self.headers(2), json={**payload, "start_new": True})
            commit.assert_awaited_once()
            self.assertIn('"type": "error"', failed.text)
            self.assertNotIn('"type": "result"', failed.text)
            self.assertEqual(self.counts(), (2, 4, 2))
            # A later account turn has server-owned history, despite no history in JSON.
            self.generate.side_effect = lambda **kwargs: json.dumps({
                'decision': 'keep', 'standalone_question': '', 'context_refs': [], 'clarification_question': '',
            }) if kwargs.get('rewrite') else self.generate.return_value
            self.generate.return_value = json.dumps({"answer_type": "answered", "source_ids": ["42"],
                                                    "answer": "Tư liệu ghi chùa được dựng năm 1601."})
            later = client.post("/api/chat/message", headers=self.headers(), json={
                **payload, "conversation_id": first.json()["conversation_id"],
            })
            self.assertEqual(later.status_code, 201, later.text)
            self.assertEqual(later.json()["answer"], "Tư liệu ghi chùa được dựng năm 1601.")
        self.assertTrue(redis.closed)

    def test_scene_sessions_restore_independently_and_reject_cross_scene_appends(self):
        from apps.backend.schemas.chat import ChatAnswer, TourChatMessageCreate

        observed = []

        async def exercise():
            db = AsyncTestSession(self.engine)
            service = conversation_service.ConversationService(db)

            async def answer(request, history):
                observed.append((request.tour_context.scene_id, [item.content for item in history]))
                return ChatAnswer(answer="Phản hồi thử", answer_type="conversation", sources=[])

            def request(scene_id, **extra):
                return TourChatMessageCreate(message="hi " + str(scene_id), heritage_id=10,
                    active_area_id="chua-thien-mu", tour_context={"scene_id": scene_id}, **extra)

            try:
                first = await service.send(request(100), 1, answer)
                second = await service.send(request(101), 1, answer)
                self.assertNotEqual(first.conversation_id, second.conversation_id)
                # A -> B -> A -> B resumes each scene without client conversation IDs.
                again_a = await service.send(request(100), 1, answer)
                again_b = await service.send(request(101), 1, answer)
                self.assertEqual(again_a.conversation_id, first.conversation_id)
                self.assertEqual(again_b.conversation_id, second.conversation_id)
                self.assertEqual(observed[0][1], [])
                self.assertEqual(observed[1][1], [])
                self.assertIn("hi 100", observed[2][1])
                self.assertNotIn("hi 101", observed[2][1])
                self.assertIn("hi 101", observed[3][1])
                self.assertNotIn("hi 100", observed[3][1])

                with self.assertRaises(conversation_service.ChatServiceError):
                    await service.send(request(101, conversation_id=first.conversation_id), 1, answer)
                with self.assertRaises(conversation_service.ChatServiceError):
                    await service.send(request(102), 1, answer)
                with self.assertRaises(conversation_service.ChatServiceError):
                    await service.send(request(100, conversation_id=first.conversation_id), 2, answer)

                async def fail(*args):
                    raise RuntimeError("provider offline")
                with self.assertRaises(RuntimeError):
                    await service.send(request(100, start_new=True), 1, fail)
                self.assertEqual((await service.get_current(1, 10, "chua-thien-mu", 100)).id, first.conversation_id)
                replacement = await service.send(request(100, start_new=True), 1, answer)
                self.assertNotEqual(replacement.conversation_id, first.conversation_id)
                self.assertEqual((await service.get_current(1, 10, "chua-thien-mu", 101)).id, second.conversation_id)
                await service.delete_conversation(replacement.conversation_id, 1)
                self.assertIsNone(await service.get_current(1, 10, "chua-thien-mu", 100))
                self.assertEqual((await service.get_current(1, 10, "chua-thien-mu", 101)).id, second.conversation_id)
                return str(second.conversation_id)
            finally:
                db.session.close()

        cid = asyncio.run(exercise())
        path = "/api/chat/conversations/current?heritage_id=10&active_area_id=chua-thien-mu"
        restored = self.client.get(path + "&scene_id=101", headers=self.headers())
        self.assertEqual(restored.status_code, 200, restored.text)
        self.assertEqual(restored.json()["conversation"]["id"], cid)
        self.assertEqual(restored.json()["conversation"]["scene_id"], 101)
        self.assertEqual(self.client.get(path + "&scene_id=100", headers=self.headers()).json(), {"conversation": None})
        self.assertEqual(self.client.get(path + "&scene_id=101", headers=self.headers(2)).json(), {"conversation": None})
        self.assertEqual(self.client.get(path + "&scene_id=102", headers=self.headers()).status_code, 400)
        self.assertEqual(self.client.get(path + "&scene_id=0", headers=self.headers()).status_code, 422)
        self.assertEqual(self.client.get(path + "&scene_id=101").status_code, 401)
        history = self.client.get(f"/api/chat/conversations/{cid}/messages", headers=self.headers()).json()
        self.assertEqual(history["scene_id"], 101)
        self.assertEqual(history["total_messages"], 4)
        self.assertEqual(self.client.get(path, headers=self.headers()).json(), {"conversation": None})

    def test_companion_answers_without_sources_are_persisted_and_restored(self):
        with patch.dict(os.environ, {"CHAT_REQUIRE_SOURCES": "false"}):
            self.generate.return_value = json.dumps({
                "answer_type": "conversation", "answer": "Mình có thể trò chuyện với bạn.", "source_ids": [],
            })
            response = self.client.post("/api/chat/message", headers=self.headers(), json={"message": "Kể chuyện vui đi"})
            self.assertEqual(response.status_code, 201, response.text)
            data = response.json()
            self.assertEqual(data["answer_type"], "conversation")
            self.assertEqual(data["resolution_status"], "unverified")
            self.assertEqual(data["sources"], [])
            self.assertEqual(self.counts(), (1, 2, 0))
            restored = self.client.get(f"/api/chat/conversations/{data['conversation_id']}/messages", headers=self.headers())
            self.assertEqual(restored.status_code, 200, restored.text)
            assistant = restored.json()["messages"][-1]
            self.assertEqual(assistant["content"], data["answer"])
            self.assertEqual(assistant["answer_type"], "conversation")
            self.assertEqual(assistant["sources"], [])
            again = self.client.post("/api/chat/message", headers=self.headers(), json={
                "message": "Nói tiếp đi", "conversation_id": data["conversation_id"],
            })
            self.assertEqual(again.status_code, 201, again.text)
            self.assertEqual(again.json()["conversation_id"], data["conversation_id"])
            self.assertEqual(self.counts(), (1, 4, 0))

    def test_current_is_read_only_and_stream_reuses_server_history_across_clients(self):
        path = "/api/chat/conversations/current?heritage_id=10&active_area_id=thien-mu-pagoda"
        self.assertEqual(self.client.get(path, headers=self.headers()).json(), {"conversation": None})
        self.assertEqual(self.counts(), (0, 0, 0))
        first = self.stream_turn()[-1]
        self.assertEqual(first["type"], "result", first)
        cid = first["data"]["conversation_id"]
        with TestClient(self.client.app) as another:
            restored = another.get(path, headers=self.headers()).json()
        self.assertEqual(restored["conversation"]["id"], cid)
        self.assertEqual(self.client.get(path, headers=self.headers(2)).json(), {"conversation": None})
        second = self.stream_turn(message="Còn kiến trúc thì sao?")[-1]
        self.assertEqual(second["data"]["conversation_id"], cid)
        self.assertEqual(self.counts(), (1, 4, 2))

    def test_new_current_conflict_rollback_and_delete_never_resurrect_archived(self):
        first = self.stream_turn()[-1]["data"]["conversation_id"]
        # A scoped model failure can produce a valid abstention. Fail the commit
        # instead to exercise rollback after demoting current and flushing turns.
        with patch.object(AsyncTestSession, "commit", side_effect=SQLAlchemyError("offline")):
            failed = self.stream_turn(start_new=True)
        self.assertEqual(failed[-1]["type"], "error", failed)
        self.assertEqual(failed[-1]["status"], 500)
        self.assertFalse(any(item["type"] == "result" for item in failed))
        self.assertEqual(self.counts(), (1, 2, 1))
        current_path = "/api/chat/conversations/current?heritage_id=10&active_area_id=chua-thien-mu"
        self.assertEqual(self.client.get(current_path, headers=self.headers()).json()["conversation"]["id"], first)
        second = self.stream_turn(start_new=True)[-1]["data"]["conversation_id"]
        self.assertNotEqual(first, second)
        stale = self.client.post("/api/chat/message/stream", headers=self.headers(), json={
            "message": "Tab cũ", "heritage_id": 10, "active_area_id": "chua-thien-mu", "conversation_id": first,
        })
        self.assertEqual(stale.status_code, 409, stale.text)
        self.assertEqual(self.client.delete(f"/api/chat/conversations/{second}", headers=self.headers()).status_code, 204)
        current = self.client.get("/api/chat/conversations/current?heritage_id=10&active_area_id=chua-thien-mu", headers=self.headers())
        self.assertEqual(current.json(), {"conversation": None})
        self.assertEqual(self.counts(), (1, 2, 1))

    def test_latest_history_cursor_has_no_overlap_even_with_equal_timestamps(self):
        cid = self.stream_turn()[-1]["data"]["conversation_id"]
        self.stream_turn(message="Lượt hai")
        self.stream_turn(message="Lượt ba")
        with self.engine.begin() as connection:
            connection.execute(ChatMessage.__table__.update().values(created_at=datetime(2026, 11, 30)))
        path = f"/api/chat/conversations/{cid}/messages"
        all_rows = self.client.get(path, headers=self.headers()).json()["messages"]
        collected = []
        before = None
        while True:
            page = self.client.get(path, headers=self.headers(), params={"latest": "true", "limit": 2, **({"before": before} if before else {})}).json()
            collected = page["messages"] + collected
            if not page["has_more"]:
                break
            before = page["before"]
        self.assertEqual([row["id"] for row in collected], [row["id"] for row in all_rows])
        self.assertEqual(len(collected), 6)
        self.assertEqual(self.client.get(path, headers=self.headers(), params={"latest": "true", "offset": 1}).status_code, 400)

    def test_persisted_tour_auth_does_not_fallback_to_guest(self):
        for headers in ({}, {"Authorization": "Bearer invalid"}, self.headers(3)):
            response = self.client.post("/api/chat/message/stream", headers=headers, json={
                "message": "Xin chào", "heritage_id": 10, "active_area_id": "chua-thien-mu",
            })
            self.assertEqual(response.status_code, 401, response.text)
        token = create_access_token({"sub": "1"})
        with self.engine.begin() as connection:
            connection.execute(RevokedToken.__table__.insert().values(token_hash=token_digest(token), expires_at=datetime.now(timezone.utc) + timedelta(hours=1)))
        revoked = self.client.get("/api/chat/conversations", headers={"Authorization": f"Bearer {token}"})
        self.assertEqual(revoked.status_code, 401, revoked.text)
        self.generate.assert_not_called()
        self.assertEqual(self.counts(), (0, 0, 0))

    def test_tour_snapshot_is_validated_before_inference_and_survives_history(self):
        from fastapi import HTTPException
        from apps.backend.services.tour_guide import resolve_tour_context

        async def validate(request):
            database = AsyncTestSession(self.engine)
            try:
                return await resolve_tour_context(request, database)
            except ValueError as error:
                raise HTTPException(422, str(error)) from None
            finally:
                database.session.close()

        with patch.object(chat_api, "validated_tour_context", side_effect=validate):
            response = self.client.post("/api/chat/message", headers=self.headers(), json={
                "message": "Ở đây có gì?", "heritage_id": 10, "active_area_id": "chua-thien-mu",
                "scene_context": {"title": "Nhãn giả"}, "tour_context": {"scene_id": 100},
            })
            self.assertEqual(response.status_code, 201, response.text)
            created = response.json()
            self.assertEqual(created["reply_context"]["scene_title"], "Cảnh Thiên Mụ")
            restored = self.client.get(f"/api/chat/conversations/{created['conversation_id']}/messages", headers=self.headers())
            self.assertEqual(restored.json()["messages"][-1]["reply_context"], created["reply_context"])
            self.generate.reset_mock()
            invalid = self.client.post("/api/chat/message", headers=self.headers(), json={
                "message": "Ở đây có gì?", "heritage_id": 10, "active_area_id": "chua-thien-mu",
                "tour_context": {"scene_id": 999},
            })
            self.assertEqual(invalid.status_code, 422, invalid.text)
            self.generate.assert_not_called()
            self.repository.search_evidence.side_effect = RuntimeError("offline")
            with patch("apps.backend.api.conversations.validated_tour_context", side_effect=validate), patch.dict(
                os.environ, {"APP_ENVIRONMENT": "local", "CHAT_DEVELOPMENT_FALLBACK": "true"},
            ):
                unavailable = self.client.post("/api/chat/message", headers=self.headers(), json={
                    "message": "Ở đây có gì?", "heritage_id": 10, "active_area_id": "chua-thien-mu",
                    "tour_context": {"scene_id": 100},
                })
            self.assertEqual(unavailable.status_code, 201, unavailable.text)
            self.assertEqual(unavailable.json()["abstention_reason"], "service_unavailable")
            self.assertEqual(unavailable.json()["reply_context"], created["reply_context"])
            self.assertEqual(unavailable.json()["follow_up_questions"], [])
            self.generate.assert_not_called()

    def headers(self, account_id=1):
        if account_id is None:
            return {}
        return {"Authorization": f"Bearer {create_access_token({'sub': str(account_id), 'role': 'user'})}"}

    def create_conversation(self, account_id=1, message="Chùa Thiên Mụ xây năm nào?", **extra):
        response = self.client.post(
            "/api/chat/message", headers=self.headers(account_id), json={"message": message, **extra},
        )
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()

    def counts(self):
        with Session(self.engine) as db:
            return tuple(db.scalar(select(func.count()).select_from(model)) for model in (Conversation, ChatMessage, MessageCitation))

    def test_atomic_pair_and_citations_are_restored_after_new_http_client(self):
        created = self.create_conversation()
        self.assertEqual(self.counts(), (1, 2, 1))
        self.assertEqual(created["sources"], [self.source])
        detail = TestClient(self.client.app).get(f"/api/chat/conversations/{created['conversation_id']}/messages", headers=self.headers())
        self.assertEqual(detail.status_code, 200)
        self.assertEqual(detail.json()["total_messages"], 2)
        messages = detail.json()["messages"]
        self.assertEqual([message["role"] for message in messages], ["user", "assistant"])
        self.assertEqual(messages[-1]["citations"], created["citations"])
        self.assertEqual(messages[-1]["sources"], created["sources"])
        self.assertEqual(messages[-1]["answer_type"], "answered")

    def test_list_and_all_id_access_enforce_account_isolation_before_ai(self):
        a = self.create_conversation(1)
        b = self.create_conversation(2)
        listed = self.client.get("/api/chat/conversations", headers=self.headers(1)).json()
        self.assertEqual([row["id"] for row in listed], [a["conversation_id"]])
        self.generate.reset_mock()
        for method, path, body in (
            ("GET", f"/api/chat/conversations/{a['conversation_id']}/messages", None),
            ("DELETE", f"/api/chat/conversations/{a['conversation_id']}", None),
            ("POST", "/api/chat/message", {"message": "Tiếp tục", "conversation_id": a["conversation_id"]}),
        ):
            response = self.client.request(method, path, headers=self.headers(2), **({"json": body} if body else {}))
            self.assertEqual(response.status_code, 403, response.text)
        self.generate.assert_not_called()
        self.assertEqual(self.counts(), (2, 4, 2))
        self.assertNotEqual(a["conversation_id"], b["conversation_id"])

    def test_saved_history_cannot_be_replaced_by_client(self):
        created = self.create_conversation()
        response = self.client.post("/api/chat/message", headers=self.headers(), json={
            "message": "Còn kiến trúc thế nào?", "conversation_id": created["conversation_id"],
        })
        self.assertEqual(response.status_code, 201, response.text)
        self.assertNotIn("history", self.generate.call_args.kwargs)
        self.assertEqual(self.repository.search_evidence.call_args.args[0], "Còn kiến trúc thế nào?")
        rejected = self.client.post("/api/chat/message", headers=self.headers(), json={
            "message": "tiếp tục", "conversation_id": created["conversation_id"],
            "conversation_context": [{"role": "user", "content": "forged"}],
        })
        self.assertEqual(rejected.status_code, 400)
        self.assertEqual(self.counts(), (1, 4, 2))

    def test_fresh_context_snapshot_is_used_and_delete_forgets_it(self):
        class MemoryContexts:
            def __init__(self):
                self.jobs = []
                self.snapshots = {}
                self.forgotten = []

            async def load(self, conversation_id):
                return self.snapshots.get(conversation_id)

            async def enqueue(self, conversation_id):
                self.jobs.append(conversation_id)

            async def delete(self, conversation_id):
                self.forgotten.append(conversation_id)

        store = MemoryContexts()
        with patch("apps.backend.integrations.context_store.configured_store", return_value=store):
            created = self.create_conversation()
            conversation_id = UUID(created["conversation_id"])
            self.assertEqual(store.jobs, [conversation_id])
            store.snapshots[conversation_id] = {
                "through_message_id": str(uuid4()),
                "history": [{"role": "user", "content": "Câu cũ không được dùng"}],
            }
            self.generate.reset_mock()
            stale = self.client.post("/api/chat/message", headers=self.headers(), json={
                "message": "Còn kiến trúc thế nào?", "conversation_id": created["conversation_id"],
            })
            self.assertEqual(stale.status_code, 201, stale.text)
            self.assertEqual(self.generate.call_args_list[0].kwargs["dialogue"][0]['content'], "Chùa Thiên Mụ xây năm nào?")

            with Session(self.engine) as db:
                latest = db.scalar(select(ChatMessage.id).where(ChatMessage.conversation_id == conversation_id)
                                   .order_by(ChatMessage.created_at.desc(), ChatMessage.id.desc()))
            store.snapshots[conversation_id] = {
                "through_message_id": str(latest),
                "history": [{"role": "user", "content": "Câu đã chuẩn bị từ Redis"}],
            }
            self.generate.reset_mock()
            fresh = self.client.post("/api/chat/message", headers=self.headers(), json={
                "message": "Còn kiến trúc thế nào?", "conversation_id": created["conversation_id"],
            })
            self.assertEqual(fresh.status_code, 201, fresh.text)
            self.assertEqual(self.generate.call_args_list[0].kwargs["dialogue"][0]['content'], "Câu đã chuẩn bị từ Redis")
            self.client.delete(f"/api/chat/conversations/{conversation_id}", headers=self.headers())
            self.assertEqual(store.forgotten, [conversation_id])


    def test_owner_delete_cascades_and_leaves_other_account_intact(self):
        a = self.create_conversation(1)
        b = self.create_conversation(2)
        response = self.client.delete(f"/api/chat/conversations/{a['conversation_id']}", headers=self.headers(1))
        self.assertEqual(response.status_code, 204)
        self.assertEqual(response.content, b"")
        self.assertEqual(self.counts(), (1, 2, 1))
        self.assertEqual(self.client.get(f"/api/chat/conversations/{a['conversation_id']}/messages", headers=self.headers()).status_code, 404)
        self.assertEqual(self.client.get(f"/api/chat/conversations/{b['conversation_id']}/messages", headers=self.headers(2)).status_code, 200)

    def test_guest_uuid_never_grants_read_resume_or_account_claim(self):
        guest = self.create_conversation(None)
        with Session(self.engine) as db:
            self.assertIsNone(db.get(Conversation, UUID(guest["conversation_id"])).account_id)
        self.assertEqual(self.client.get("/api/chat/conversations").status_code, 401)
        for account in (None, 1):
            resumed = self.client.post("/api/chat/message", headers=self.headers(account), json={
                "message": "tiếp tục", "conversation_id": guest["conversation_id"],
            })
            self.assertEqual(resumed.status_code, 403)
        self.assertEqual(self.client.get(f"/api/chat/conversations/{guest['conversation_id']}/messages", headers=self.headers()).status_code, 403)

    def test_invalid_expired_wrong_purpose_headers_are_not_treated_as_guests(self):
        tokens = ["bad-token", create_access_token({"sub": "1"}, expires_delta=timedelta(seconds=-1)),
                  create_password_reset_token("test@example.com"), create_access_token({"sub": "bad"})]
        for header in [*(f"Bearer {token}" for token in tokens), "Bearer", "Basic nonsense"]:
            response = self.client.post("/api/chat/message", headers={"Authorization": header}, json={"message": "test"})
            self.assertEqual(response.status_code, 401, response.text)
        self.assertEqual(self.counts(), (0, 0, 0))

    def test_inactive_or_deleted_account_cannot_chat(self):
        for account in (3, 9999):
            response = self.client.post("/api/chat/message", headers=self.headers(account), json={"message": "test"})
            self.assertEqual(response.status_code, 401, response.text)
        self.generate.assert_not_called()

    def test_clarification_and_abstention_restore_their_complete_outcome(self):
        self.query.ambiguous = True
        self.query.corrections = [{"suggested": "Chùa Thiên Mụ", "score": .8}]
        clarify = self.create_conversation(message="Địa điểm nào?")
        self.assertTrue(clarify["needs_user_choice"])
        self.assertTrue(clarify["clarification_question"])
        self.assertEqual(clarify["citations"], [])
        self.query.ambiguous = False
        self.repository.search_evidence.return_value.evidence = []
        self.generate.return_value = json.dumps({"answer_type": "insufficient_evidence", "answer": "Chưa có bằng chứng.", "source_ids": []})
        refusal = self.create_conversation(message="Thiếu nguồn")
        self.assertTrue(refusal["abstained"])
        self.assertEqual(refusal["abstention_reason"], "insufficient_evidence")
        for created in (clarify, refusal):
            message = self.client.get(f"/api/chat/conversations/{created['conversation_id']}/messages", headers=self.headers()).json()["messages"][-1]
            for field in ("needs_user_choice", "clarification_question", "suggestions", "abstained", "abstention_reason", "answer_type"):
                self.assertEqual(message[field], created[field])

    def test_social_response_can_persist_without_fabricated_citations(self):
        created = self.create_conversation(message="Bạn là ai?")
        self.assertFalse(created["abstained"])
        self.assertEqual(created["citations"], [])
        self.assertEqual(created["answer"], "Mình là trợ lý AI HeritageGraph.")
        self.assertEqual(self.counts(), (1, 2, 0))
        self.generate.assert_not_called()

    def test_answer_prompt_does_not_receive_history(self):
        created = self.create_conversation(
            message="Còn mộ thì sao?",
            conversation_context=[
                {"role": "user", "content": "Bia làm bằng gì?"},
                {"role": "assistant", "content": "Bia bằng đá."},
            ],
        )
        self.assertEqual(created["answer_type"], "answered")
        self.assertNotIn("history", self.generate.call_args.kwargs)
        self.assertNotIn("scene_context", self.generate.call_args.kwargs)

    def test_guest_context_and_provider_http_contract_are_connected(self):
        upstream = SimpleNamespace(raise_for_status=lambda: None, json=lambda: {
            "choices": [{"message": {"content": json.dumps({
                "answer_type": "answered", "answer": "Câu trả lời có nguồn.", "source_ids": ["1"],
            })}, "finish_reason": "stop"}],
        })
        resolution = SimpleNamespace(raise_for_status=lambda: None, json=lambda: {
            'choices': [{'message': {'content': json.dumps({
                'decision': 'resolved', 'standalone_question': 'Lịch sử Chùa Thiên Mụ như thế nào?',
                'context_refs': [{'source': 'turn_0', 'quote': 'Thiên Mụ'}], 'clarification_question': '',
            })}, 'finish_reason': 'stop'}],
        })
        http_post = Mock(side_effect=[resolution, upstream])
        with patch.dict(os.environ, {"INFERENCE_BACKEND": "llama_server"}), \
                patch.object(chat_api, "generate_response", self.actual_generate), \
                patch("apps.backend.integrations.llm.llama_http_post", http_post), \
                patch("apps.backend.integrations.providers.llm.llama_http_post", http_post), \
                patch("apps.backend.integrations.llm._count_prompt_tokens", return_value=1000):
            created = self.create_conversation(None, message="Còn lịch sử thì sao?",
                heritage_context="Chùa Thiên Mụ", scene_context="Cảnh giới thiệu",
                conversation_context=[{"role": "user", "content": "Tôi muốn hỏi về Thiên Mụ"}])
        self.assertEqual(http_post.call_count, 2)
        rewrite = http_post.call_args_list[0].kwargs["json"]
        self.assertEqual(rewrite['response_format']['type'], 'json_object')
        self.assertIn('decision', rewrite['response_format']['schema']['properties'])
        self.assertIn("Tôi muốn hỏi về Thiên Mụ", rewrite["messages"][-1]["content"])
        messages = http_post.call_args.kwargs["json"]["messages"]
        self.assertEqual(len(messages), 2)
        self.assertIn("Yêu cầu gốc: Còn lịch sử thì sao?", messages[-1]["content"])
        self.assertIn("Câu hỏi: ", messages[-1]["content"])
        self.assertEqual(created["sources"][0]["passage_id"], "42")


    def test_multiple_source_order_and_bounded_server_history_survive_restoration(self):
        second_source = {**self.source, "passage_id": "91", "doc": "Nguồn thứ hai"}
        self.repository.search_evidence.return_value.evidence.append(SimpleNamespace(
            id="91", text="Nguồn thứ hai", to_source=lambda: second_source,
        ))
        self.generate.return_value = json.dumps({"answer_type": "answered", "answer": "Có hai nguồn.", "source_ids": ["42", "91"]})
        created = self.create_conversation(message="x" * 8000)
        for _ in range(4):
            created = self.create_conversation(message="y" * 8000, conversation_id=created["conversation_id"])
        self.assertNotIn("history", self.generate.call_args.kwargs)
        restored = self.client.get(f"/api/chat/conversations/{created['conversation_id']}/messages?limit=2&offset=8", headers=self.headers()).json()
        self.assertEqual(restored["total_messages"], 10)
        self.assertEqual([item["source_title"] for item in restored["messages"][-1]["citations"]], ["Chùa Thiên Mụ", "Nguồn thứ hai"])

    def test_sources_strip_unsafe_urls_and_nonfinite_scores_before_serialization(self):
        self.source.update(url="https://user:private@example.org/source", score=float("inf"))
        created = self.create_conversation()
        self.assertIsNone(created["sources"][0]["url"])
        self.assertIsNone(created["sources"][0]["score"])
        self.assertIsNone(created["citations"][0]["source_url"])
        self.assertEqual(self.counts(), (1, 2, 1))

    def test_scope_is_inherited_on_resume_and_cannot_be_switched_or_dropped(self):
        created = self.create_conversation(message="Xin chào", active_area_id="chua-thien-mu", heritage_id=10,
                                           heritage_context={"slug": "chua-thien-mu"})
        self.generate.reset_mock()
        self.generate.return_value = json.dumps({
            "answer_type": "out_of_scope",
            "answer": "Cùng tìm hiểu Chùa Thiên Mụ nhé.", "source_ids": [],
        })
        resumed = self.client.post("/api/chat/message", headers=self.headers(), json={
            "conversation_id": created["conversation_id"], "message": "Lăng Minh Mạng ở đâu?",
        })
        self.assertEqual(resumed.status_code, 201, resumed.text)
        self.assertEqual(resumed.json()["active_area_id"], "chua-thien-mu")
        self.assertEqual(resumed.json()["answer_type"], "out_of_scope")
        self.assertEqual(resumed.json()["sources"], [])
        self.assertEqual(resumed.json()["citations"], [])
        self.assertEqual(self.generate.call_count, 2)
        switched = self.client.post("/api/chat/message", headers=self.headers(), json={
            "conversation_id": created["conversation_id"], "message": "hi", "active_area_id": "khiem-lang",
        })
        self.assertEqual(switched.status_code, 400)
        wrong_site = self.client.post("/api/chat/message", headers=self.headers(), json={
            "message": "hi", "active_area_id": "khiem-lang", "heritage_id": 10,
        })
        self.assertEqual(wrong_site.status_code, 400)

    def test_timeout_does_not_leave_partial_new_or_existing_turns(self):
        created = self.create_conversation()
        def slow(**kwargs):
            time.sleep(.08)
            return self.generate.return_value
        with patch.dict(os.environ, {"CHAT_TIMEOUT_SECONDS": "0.01"}), patch.object(chat_api, "generate_response", side_effect=slow):
            for extra in ({}, {"conversation_id": created["conversation_id"]}):
                response = self.client.post("/api/chat/message", headers=self.headers(), json={"message": "test", **extra})
                self.assertEqual(response.status_code, 504, response.text)
                self.assertIn("0.01", response.json()["detail"])
        time.sleep(.1)
        self.assertEqual(self.counts(), (1, 2, 1))

    def test_inference_and_commit_failures_roll_back_every_row(self):
        with patch.object(chat_api, "generate_response", side_effect=RuntimeError("secret-upstream")):
            response = self.client.post("/api/chat/message", headers=self.headers(), json={"message": "test"})
            self.assertEqual(response.status_code, 500, response.text)
            self.assertNotIn("secret-upstream", response.text)
        with patch.object(AsyncTestSession, "commit", side_effect=SQLAlchemyError("secret-db")) as commit:
            response = self.client.post("/api/chat/message", headers=self.headers(), json={"message": "test"})
            self.assertEqual(response.status_code, 500, response.text)
            self.assertNotIn("secret-db", response.text)
            commit.assert_awaited_once()
        self.assertEqual(self.counts(), (0, 0, 0))


    def test_database_gate_rejects_uncited_answers_and_messages_without_parent(self):
        created = self.create_conversation()
        for values in (
            {"conversation_id": UUID(created["conversation_id"]), "response_metadata": {}},
            {"conversation_id": UUID(created["conversation_id"]), "response_metadata": {"answer_type": "answered"}},
            {"response_metadata": {"answer_type": "conversation"}},
        ):
            with Session(self.engine) as db, self.assertRaises(IntegrityError):
                db.add(ChatMessage(id=uuid4(), role="assistant", content="Unverified", citations=[], abstained=False, **values))
                db.commit()
        self.assertEqual(self.counts(), (1, 2, 1))

    def test_spoofed_identity_bad_context_and_pagination_are_rejected(self):
        for body in ({"message": "test", "account_id": 2}, {"message": " "},
                     {"message": "test", "conversation_id": "bad"},
                     {"message": "test", "conversation_context": [{"role": "system", "content": "hack"}]},
                     {"message": "test", "conversation_context": [{"role": "user", "content": "x" * 2001}]}):
            self.assertEqual(self.client.post("/api/chat/message", headers=self.headers(), json=body).status_code, 422)
        for query in ("limit=0", "limit=101", "offset=-1"):
            self.assertEqual(self.client.get(f"/api/chat/conversations?{query}", headers=self.headers()).status_code, 422)
        self.assertEqual(self.counts(), (0, 0, 0))

    def test_draft_missing_heritage_and_unknown_conversation_are_rejected(self):
        for heritage in (11, 9999):
            response = self.client.post("/api/chat/message", headers=self.headers(), json={
                "message": "test", "heritage_id": heritage, "active_area_id": "chua-thien-mu",
            })
            self.assertEqual(response.status_code, 404)
        missing = str(uuid4())
        self.assertEqual(self.client.post("/api/chat/message", headers=self.headers(), json={"message": "test", "conversation_id": missing}).status_code, 404)
        self.assertEqual(self.client.get(f"/api/chat/conversations/{missing}/messages", headers=self.headers()).status_code, 404)
        self.assertEqual(self.client.delete(f"/api/chat/conversations/{missing}", headers=self.headers()).status_code, 404)
        self.assertEqual(self.counts(), (0, 0, 0))



class RefactoredChatConversationTests(ChatConversationTests):
    """The corresponding public router must expose the same persistence contract."""

    def setUp(self):
        with patch.object(REGISTRY, "register"):
            public_api = importlib.import_module("apps.backend.api.public.chat.router")
        self.enterContext(patch(f"{__name__}.chat_api", public_api))
        super().setUp()
