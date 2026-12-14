"""Public contract of the opt-in answer store; no Redis/model/DB required."""
from __future__ import annotations

import asyncio
import json
import os
import unittest
from unittest.mock import AsyncMock, patch

from pydantic import ValidationError
from redis.exceptions import ConnectionError as RedisConnectionError

from apps.backend.shared.common.config import answer_cache_revision
from apps.backend.integrations.answer_cache import (
    CachedAnswer,
    RedisAnswerStore,
    configured_store,
)


class RedisMemory:
    """Redis GET and atomic SET NX EX semantics with a controllable clock."""

    def __init__(self):
        self.now = 100.0
        self.entries = {}
        self.error = None
        self.calls = 0
        self.closed = False

    def live(self, key):
        entry = self.entries.get(key)
        if entry is not None and entry[1] <= self.now:
            del self.entries[key]
            return None
        return entry

    async def get(self, key):
        self.calls += 1
        if self.error:
            raise self.error
        entry = self.live(key)
        return entry[0] if entry else None

    async def set(self, key, value, *, nx, ex):
        self.calls += 1
        if self.error:
            raise self.error
        if nx and self.live(key) is not None:
            return None
        self.entries[key] = (value, self.now + ex)
        return True

    async def aclose(self):
        self.closed = True


FINGERPRINT = {"question": "Kiến trúc Lăng Tự Đức?", "scene_id": 31,
               "evidence": [{"id": "p42", "text": "Tư liệu công khai để kiểm thử."}]}


def answer(text="Đáp án công khai để kiểm thử."):
    return CachedAnswer(version=1, answer=text, source_ids=["p42"])


class AnswerCacheConfigTests(unittest.TestCase):
    def test_requires_explicit_enable_and_bounded_revision(self):
        for env in ({}, {"ANSWER_CACHE_REVISION": "prod:c1:p2:m3"},
                    {"ANSWER_CACHE_ENABLED": "false", "ANSWER_CACHE_REVISION": "v1"},
                    {"ANSWER_CACHE_ENABLED": "true"},
                    {"ANSWER_CACHE_ENABLED": "maybe", "ANSWER_CACHE_REVISION": "v1"},
                    {"ANSWER_CACHE_ENABLED": "true", "ANSWER_CACHE_REVISION": "a b"},
                    {"ANSWER_CACHE_ENABLED": "true", "ANSWER_CACHE_REVISION": "x" * 129}):
            with self.subTest(env=env):
                self.assertIsNone(answer_cache_revision(env))
        for flag in ("true", "1", " YES ", "on"):
            self.assertEqual(answer_cache_revision({
                "ANSWER_CACHE_ENABLED": flag, "ANSWER_CACHE_REVISION": " prod:c1:p2:m3 ",
            }), "prod:c1:p2:m3")
        with patch.dict(os.environ, {"ANSWER_CACHE_ENABLED": "off"}, clear=True):
            self.assertIsNone(answer_cache_revision())
            self.assertIsNone(configured_store())


class AnswerStoreTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.redis = RedisMemory()
        self.store = RedisAnswerStore(self.redis, revision="test:corpus1:prompt1:model1")

    async def test_reads_and_late_writers_do_not_extend_one_hour_lifetime(self):
        self.assertTrue(await self.store.save(FINGERPRINT, answer()))
        self.redis.now = 3699.0  # 3,599 seconds since successful insertion.
        self.assertEqual(await self.store.load(FINGERPRINT), answer())
        self.assertFalse(await self.store.save(FINGERPRINT, answer("Đáp án ghi trễ.")))
        self.assertEqual(await self.store.load(FINGERPRINT), answer())
        self.redis.now = 3700.0  # Exactly one hour: the old entry is unusable.
        self.assertIsNone(await self.store.load(FINGERPRINT))
        replacement = answer("Đáp án mới sau khi hết hạn.")
        self.assertTrue(await self.store.save(FINGERPRINT, replacement))
        self.assertEqual(await self.store.load(FINGERPRINT), replacement)
        self.redis.now = 7300.0
        self.assertIsNone(await self.store.load(FINGERPRINT))

    async def test_simultaneous_writers_keep_one_complete_answer(self):
        answers = [answer("Đáp án A."), answer("Đáp án B.")]
        saved = await asyncio.gather(*(self.store.save(FINGERPRINT, value) for value in answers))
        self.assertEqual(sum(saved), 1)
        self.assertEqual(await self.store.load(FINGERPRINT), answers[saved.index(True)])

    async def test_keys_isolate_revisions_scope_and_evidence_content(self):
        self.assertTrue(await self.store.save(FINGERPRINT, answer()))
        reordered = {key: FINGERPRINT[key] for key in reversed(FINGERPRINT)}
        self.assertEqual(await self.store.load(reordered), answer())
        variants = [
            {**FINGERPRINT, "scene_id": 32},
            {**FINGERPRINT, "question": "Kien truc Lang Tu Duc?"},
            {**FINGERPRINT, "evidence": [{"id": "p42", "text": "Nguồn đã sửa."}]},
        ]
        for fingerprint in variants:
            with self.subTest(fingerprint=fingerprint):
                self.assertIsNone(await self.store.load(fingerprint))
        other = RedisAnswerStore(self.redis, revision="test:corpus1:prompt2:model1")
        self.assertIsNone(await other.load(FINGERPRINT))
        key = next(iter(self.redis.entries))
        self.assertTrue(key.startswith("heritage:ai:answer:v1:"))
        self.assertNotIn("Kiến trúc", key)

    async def test_payload_is_minimal_and_unknown_or_invalid_documents_miss(self):
        self.assertTrue(await self.store.save(FINGERPRINT, answer()))
        key = next(iter(self.redis.entries))
        payload, expiry = self.redis.entries[key]
        self.assertEqual(json.loads(payload), {
            "version": 1, "answer": "Đáp án công khai để kiểm thử.", "source_ids": ["p42"],
        })
        invalid = ["{", "[]", "null", "{}", "\ud800", "x" * 65537,
                   json.dumps({"version": 2, "answer": "Cũ", "source_ids": ["p42"]}),
                   json.dumps({"version": 1, "answer": "  ", "source_ids": ["p42"]}),
                   json.dumps({"version": 1, "answer": "Đáp án", "source_ids": []}),
                   json.dumps({"version": 1, "answer": "Đáp án", "source_ids": [42]}),
                   json.dumps({"version": 1, "answer": "Đáp án", "source_ids": ["p42"],
                               "conversation_id": "private-session"})]
        for raw in invalid:
            with self.subTest(raw=repr(raw[:100])):
                self.redis.entries[key] = (raw, expiry)
                self.assertIsNone(await self.store.load(FINGERPRINT))
        self.redis.entries[key] = (payload, expiry)
        self.assertEqual(await self.store.load(FINGERPRINT), answer())
        self.redis.entries[key] = (payload.encode("utf-8"), expiry)
        self.assertEqual(await self.store.load(FINGERPRINT), answer())
        with self.assertRaises(ValidationError):
            CachedAnswer(version=1, answer="Đáp án", source_ids=["p42"], history=[])

    async def test_size_limit_counts_utf8_bytes_not_characters(self):
        self.assertTrue(await self.store.save(FINGERPRINT, answer("ế" * 20000)))
        oversized = {**FINGERPRINT, "scene_id": 32}
        self.assertFalse(await self.store.save(oversized, answer("ế" * 22000)))
        self.assertIsNone(await self.store.load(oversized))

    async def test_redis_failure_bypasses_temporarily_then_recovers_without_leaking(self):
        self.redis.error = RedisConnectionError("secret question and credentials")
        with patch("apps.backend.integrations.answer_cache.time.monotonic", return_value=50.0):
            with self.assertLogs("apps.backend.integrations.answer_cache", level="WARNING") as logged:
                self.assertIsNone(await self.store.load(FINGERPRINT))
            self.assertNotIn("secret question", " ".join(logged.output))
            self.assertFalse(await self.store.save(FINGERPRINT, answer()))
        self.redis.error = None
        with patch("apps.backend.integrations.answer_cache.time.monotonic", return_value=54.9):
            self.assertIsNone(await self.store.load(FINGERPRINT))
            self.assertEqual(self.redis.calls, 1)
        with patch("apps.backend.integrations.answer_cache.time.monotonic", return_value=55.0):
            self.assertTrue(await self.store.save(FINGERPRINT, answer()))
            self.assertEqual(await self.store.load(FINGERPRINT), answer())

    async def test_write_failure_is_best_effort_and_close_releases_owned_client(self):
        self.redis.error = OSError("redis unavailable")
        self.assertFalse(await self.store.save(FINGERPRINT, answer()))
        await self.store.aclose()
        self.assertTrue(self.redis.closed)
        self.redis.aclose = AsyncMock(side_effect=RedisConnectionError("private credentials"))
        with self.assertLogs("apps.backend.integrations.answer_cache", level="WARNING") as logged:
            await self.store.aclose()
        self.assertNotIn("private credentials", " ".join(logged.output))

    async def test_unresponsive_redis_is_bounded_and_cancellation_propagates(self):
        waiting = asyncio.Event()

        async def blocked_get(_key):
            waiting.set()
            await asyncio.Event().wait()

        self.redis.get = blocked_get
        # A two-second outer guard catches an implementation lacking its own timeout.
        self.assertIsNone(await asyncio.wait_for(self.store.load(FINGERPRINT), timeout=2.0))
        fresh = RedisAnswerStore(self.redis, revision="test")
        waiting.clear()
        task = asyncio.create_task(fresh.load(FINGERPRINT))
        await waiting.wait()
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task

        # A separate signature keeps the fake compatible with Redis SET options.
        async def blocked_set(*args, **kwargs):
            await blocked_get(args[0])

        self.redis.set = blocked_set
        fresh = RedisAnswerStore(self.redis, revision="test")
        self.assertFalse(await asyncio.wait_for(fresh.save(FINGERPRINT, answer()), timeout=2.0))

    async def test_factory_is_opt_in_does_not_connect_and_owns_client_lifecycle(self):
        self.assertIsNone(configured_store({}))
        enabled = {"ANSWER_CACHE_ENABLED": "true", "ANSWER_CACHE_REVISION": "test:c1:p1:m1"}
        self.assertIsNone(configured_store(enabled))
        self.assertIsNone(configured_store({**enabled, "REDIS_HOST": "local", "REDIS_PORT": "oops"}))
        with patch("apps.backend.integrations.answer_cache.Redis", return_value=self.redis):
            store = configured_store({**enabled, "REDIS_HOST": "local", "REDIS_PORT": "6381"})
            self.assertIsNotNone(store)
            self.assertEqual(self.redis.calls, 0)
            self.assertTrue(await store.save(FINGERPRINT, answer()))
            self.assertEqual(await store.load(FINGERPRINT), answer())
            await store.aclose()
            self.assertTrue(self.redis.closed)
        # Construct/close the actual pinned Redis client without making a request.
        store = configured_store({**enabled, "REDIS_HOST": "127.0.0.1", "REDIS_PORT": "6381"})
        self.assertIsNotNone(store)
        await store.aclose()


if __name__ == "__main__":
    unittest.main()
