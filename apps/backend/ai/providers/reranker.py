"""Pinned cross-encoder scoring; never download weights on the chat request path."""
from __future__ import annotations

import asyncio
import os
from collections.abc import Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from functools import lru_cache, partial
from threading import Lock

RERANK_MODEL = 'BAAI/bge-reranker-v2-m3'
RERANK_REVISION = '953dc6f6f85a1b2dbfca4c34a2796e7dde08d41e'
_lock = Lock()
_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix='passage-rerank')


class RerankError(RuntimeError):
    """Scoring failed; callers must not claim an unranked result was reranked."""


def _boolean(env: Mapping[str, str], key: str, default: bool) -> bool:
    value = env.get(key, str(default)).strip().lower()
    if value in {'true', '1', 'yes', 'on'}:
        return True
    if value in {'false', '0', 'no', 'off'}:
        return False
    raise ValueError(f'{key} must be a boolean.')


def _integer(env: Mapping[str, str], key: str, default: int, maximum: int) -> int:
    value = int(env.get(key, str(default)))
    if not 1 <= value <= maximum:
        raise ValueError(f'{key} must be between 1 and {maximum}.')
    return value


@dataclass(frozen=True)
class RerankSettings:
    # Provision and evaluate the model before changing a deployed retrieval policy.
    enabled: bool = False
    candidates: int = 20
    filter_similarity: bool = True
    batch_size: int = 4
    max_length: int = 1024
    device: str = 'cpu'

    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None) -> RerankSettings:
        env = os.environ if env is None else env
        return cls(
            enabled=_boolean(env, 'PASSAGE_RERANK_ENABLED', False),
            candidates=_integer(env, 'PASSAGE_RERANK_CANDIDATES', 20, 100),
            filter_similarity=_boolean(env, 'PASSAGE_RERANK_FILTER_SIMILARITY', True),
            batch_size=_integer(env, 'PASSAGE_RERANK_BATCH_SIZE', 4, 32),
            max_length=_integer(env, 'PASSAGE_RERANK_MAX_LENGTH', 1024, 8192),
            device=env.get('PASSAGE_RERANK_DEVICE', 'cpu').strip() or 'cpu',
        )


@lru_cache(maxsize=1)
def _model(settings: RerankSettings):
    from sentence_transformers import CrossEncoder

    return CrossEncoder(
        RERANK_MODEL, revision=RERANK_REVISION, device=settings.device,
        max_length=settings.max_length, local_files_only=True, trust_remote_code=False,
    )


def score_passages(
    question: str, texts: Sequence[str], *, settings: RerankSettings | None = None,
) -> list[float]:
    """Score in batches; truncation affects scoring only, never stored/cited evidence."""
    if not texts:
        return []
    settings = settings or RerankSettings.from_env()
    # Share one model per process and serialize initialization/device inference.
    with _lock:
        try:
            model = _model(settings)
            scores = model.predict(
                [(question, text) for text in texts], batch_size=settings.batch_size,
                show_progress_bar=False, convert_to_numpy=True,
            )
            return [float(score) for score in scores]
        except Exception as error:
            raise RerankError('Passage reranker unavailable or returned invalid scores.') from error


async def score_passages_async(
    question: str, texts: Sequence[str], *, settings: RerankSettings | None = None,
) -> list[float]:
    """Cancel queued scoring without occupying the shared embedding thread pool."""
    return await asyncio.get_running_loop().run_in_executor(
        _executor, partial(score_passages, question, texts, settings=settings),
    )
