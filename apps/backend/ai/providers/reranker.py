"""Pinned cross-encoder scoring; never download weights on the chat request path."""
from __future__ import annotations

import argparse
import asyncio
import math
import os
from collections.abc import Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, replace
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
    # Prepare the pinned weights before starting the backend.
    enabled: bool = True
    candidates: int = 20
    filter_similarity: bool = False
    batch_size: int = 4
    max_length: int = 1024
    device: str = 'cpu'
    cache_dir: str = ''

    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None) -> RerankSettings:
        env = os.environ if env is None else env
        return cls(
            enabled=_boolean(env, 'PASSAGE_RERANK_ENABLED', True),
            candidates=_integer(env, 'PASSAGE_RERANK_CANDIDATES', 20, 100),
            filter_similarity=_boolean(env, 'PASSAGE_RERANK_FILTER_SIMILARITY', False),
            batch_size=_integer(env, 'PASSAGE_RERANK_BATCH_SIZE', 4, 32),
            max_length=_integer(env, 'PASSAGE_RERANK_MAX_LENGTH', 1024, 8192),
            device=env.get('PASSAGE_RERANK_DEVICE', 'cpu').strip() or 'cpu',
            cache_dir=env.get('PASSAGE_RERANK_CACHE_DIR', '').strip(),
        )


@lru_cache(maxsize=1)
def _model(settings: RerankSettings):
    from sentence_transformers import CrossEncoder

    return CrossEncoder(
        RERANK_MODEL, revision=RERANK_REVISION, device=settings.device,
        max_length=settings.max_length, local_files_only=True, trust_remote_code=False,
        cache_folder=settings.cache_dir or None,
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
            result = [float(score) for score in scores]
            if len(result) != len(texts) or not all(math.isfinite(score) for score in result):
                raise ValueError('Invalid reranker scores')
            return result
        except Exception as error:
            raise RerankError('Passage reranker unavailable or returned invalid scores.') from error


def warm_reranker(*, settings: RerankSettings | None = None) -> bool:
    """Verify local weights and inference before an enabled service accepts requests."""
    settings = settings or RerankSettings.from_env()
    if not settings.enabled:
        return False
    score_passages('Di sản văn hóa là gì?', ['Di sản văn hóa lưu giữ giá trị lịch sử.'], settings=settings)
    return True


def prepare_reranker() -> None:
    """Explicit operator action: download the pinned snapshot, then verify inference."""
    from huggingface_hub import snapshot_download

    settings = replace(RerankSettings.from_env(), enabled=True)
    snapshot_download(repo_id=RERANK_MODEL, revision=RERANK_REVISION, cache_dir=settings.cache_dir or None)
    warm_reranker(settings=settings)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['prepare'])
    parser.parse_args()
    try:
        prepare_reranker()
    except Exception:  # noqa: BLE001 - CLI boundary must not expose upstream credentials/URLs.
        print('Reranker preparation failed. Check cache access, network and available memory.')
        return 1
    print(f'Reranker ready: {RERANK_MODEL} revision={RERANK_REVISION}')
    return 0


async def score_passages_async(
    question: str, texts: Sequence[str], *, settings: RerankSettings | None = None,
) -> list[float]:
    """Cancel queued scoring without occupying the shared embedding thread pool."""
    return await asyncio.get_running_loop().run_in_executor(
        _executor, partial(score_passages, question, texts, settings=settings),
    )


if __name__ == '__main__':
    raise SystemExit(main())
