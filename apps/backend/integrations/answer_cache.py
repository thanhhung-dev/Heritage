"""Opt-in answer storage, not chat history. Callers own eligibility and grounding."""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import time
from collections.abc import Mapping
from contextlib import asynccontextmanager
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, JsonValue, ValidationError
from redis.asyncio import Redis
from redis.asyncio.retry import Retry
from redis.backoff import NoBackoff
from redis.exceptions import RedisError

from apps.backend.shared.common.config import answer_cache_revision
from apps.backend.integrations.context_store import redis_settings

log = logging.getLogger(__name__)

ANSWER_TTL_SECONDS = 3600
MAX_PAYLOAD_BYTES = 64 * 1024
IO_TIMEOUT_SECONDS = 0.2
DOWN_SECONDS = 5.0


class CachedAnswer(BaseModel):
    """Only public, gated text and source IDs may cross request boundaries."""

    model_config = ConfigDict(extra="forbid", strict=True, frozen=True, str_strip_whitespace=True)
    version: Literal[1]
    answer: str = Field(min_length=1)
    source_ids: list[Annotated[str, Field(min_length=1, max_length=200)]] = Field(min_length=1, max_length=8)
    sources: list[dict[str, JsonValue]] = Field(default_factory=list, max_length=8)
    follow_up_questions: list[Annotated[str, Field(min_length=1, max_length=200)]] = Field(default_factory=list, max_length=2)


class CachedSuggestions(BaseModel):
    """Short, already validated questions for one server-owned tour context."""

    model_config = ConfigDict(extra="forbid", strict=True, frozen=True, str_strip_whitespace=True)
    version: Literal[1]
    questions: list[Annotated[str, Field(min_length=1, max_length=200)]] = Field(default_factory=list, max_length=3)


class RedisAnswerStore:
    """One owner per application lifecycle; close with aclose when that owner ends."""

    def __init__(self, client: Redis, *, revision: str):
        self.client = client
        self.revision = revision
        self._down_until = 0.0

    def _key(self, fingerprint: Mapping[str, JsonValue], *, kind: str = "answer") -> str:
        # Callers supply the complete, server-validated inference fingerprint.
        document = json.dumps(
            {"revision": self.revision, "fingerprint": dict(fingerprint)},
            ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False,
        )
        digest = hashlib.sha256(document.encode("utf-8")).hexdigest()
        return f"heritage:ai:{kind}:v1:{digest}"

    def _unavailable(self) -> None:
        self._down_until = time.monotonic() + DOWN_SECONDS
        # Exception text may contain credentials or user content.
        log.warning("answer_cache_redis_unavailable")

    async def load(self, fingerprint: Mapping[str, JsonValue]) -> CachedAnswer | None:
        if time.monotonic() < self._down_until:
            return None
        try:
            async with asyncio.timeout(IO_TIMEOUT_SECONDS):
                raw = await self.client.get(self._key(fingerprint))
        except (RedisError, OSError, ValueError):
            self._unavailable()
            return None
        if raw is None:
            return None
        try:
            size = len(raw.encode("utf-8")) if isinstance(raw, str) else len(raw)
            if size > MAX_PAYLOAD_BYTES:
                return None
            return CachedAnswer.model_validate_json(raw)
        except (ValidationError, UnicodeError):
            return None

    async def load_suggestions(self, fingerprint: Mapping[str, JsonValue]) -> CachedSuggestions | None:
        if time.monotonic() < self._down_until:
            return None
        try:
            async with asyncio.timeout(IO_TIMEOUT_SECONDS):
                raw = await self.client.get(self._key(fingerprint, kind="suggestions"))
        except (RedisError, OSError, ValueError):
            self._unavailable()
            return None
        if raw is None:
            return None
        try:
            size = len(raw.encode("utf-8")) if isinstance(raw, str) else len(raw)
            if size > MAX_PAYLOAD_BYTES:
                return None
            return CachedSuggestions.model_validate_json(raw)
        except (ValidationError, UnicodeError):
            return None

    async def save_suggestions(
        self, fingerprint: Mapping[str, JsonValue], suggestions: CachedSuggestions,
    ) -> bool:
        if time.monotonic() < self._down_until:
            return False
        try:
            payload = suggestions.model_dump_json()
            if len(payload.encode("utf-8")) > MAX_PAYLOAD_BYTES:
                return False
        except (ValueError, UnicodeError):
            return False
        try:
            async with asyncio.timeout(IO_TIMEOUT_SECONDS):
                return bool(await self.client.set(
                    self._key(fingerprint, kind="suggestions"), payload, nx=True, ex=ANSWER_TTL_SECONDS,
                ))
        except (RedisError, OSError, ValueError):
            self._unavailable()
            return False

    async def save(self, fingerprint: Mapping[str, JsonValue], answer: CachedAnswer) -> bool:
        if time.monotonic() < self._down_until:
            return False
        try:
            payload = answer.model_dump_json(exclude_defaults=True)
            if len(payload.encode("utf-8")) > MAX_PAYLOAD_BYTES:
                return False
        except (ValueError, UnicodeError):
            return False
        try:
            async with asyncio.timeout(IO_TIMEOUT_SECONDS):
                return bool(await self.client.set(
                    self._key(fingerprint), payload, nx=True, ex=ANSWER_TTL_SECONDS,
                ))
        except (RedisError, OSError, ValueError):
            self._unavailable()
            return False

    async def aclose(self) -> None:
        try:
            async with asyncio.timeout(IO_TIMEOUT_SECONDS):
                await self.client.aclose()
        except (RedisError, OSError):
            log.warning("answer_cache_close_failed")


def configured_store(environ: Mapping[str, str] | None = None) -> RedisAnswerStore | None:
    """Create a lazy client without connecting; callers must retain and close it."""
    env = os.environ if environ is None else environ
    revision = answer_cache_revision(env)
    if revision is None:
        return None
    try:
        settings = redis_settings(env)
    except ValueError:
        log.warning("answer_cache_redis_config_invalid")
        return None
    if settings is None:
        return None
    host, port, password = settings
    client = Redis(
        host=host, port=port, password=password or None, decode_responses=True,
        socket_connect_timeout=IO_TIMEOUT_SECONDS, socket_timeout=IO_TIMEOUT_SECONDS,
        retry=Retry(NoBackoff(), 0),
    )
    return RedisAnswerStore(client, revision=revision)


@asynccontextmanager
async def answer_cache_lifespan(app):
    """Retain one lazy pool for the mounted chat router, never one per request."""
    store = configured_store()
    app.state.answer_cache = store
    try:
        yield
    finally:
        app.state.answer_cache = None
        if store is not None:
            await store.aclose()
