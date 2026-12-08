"""Pinned cross-encoder scoring; never download weights on the chat request path."""
from __future__ import annotations

import argparse
import asyncio
import math
import os
from collections import Counter
from collections.abc import Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, replace
from functools import lru_cache, partial
from pathlib import Path
from threading import Lock

RERANK_MODEL = 'itdainb/PhoRanker'
RERANK_REVISION = 'cb3e1f155e71896fb7f6f1e0efbdab0e83e88f10'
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


def _integer(env: Mapping[str, str], key: str, default: int, maximum: int, minimum: int = 1) -> int:
    value = int(env.get(key, str(default)))
    if not minimum <= value <= maximum:
        raise ValueError(f'{key} must be between {minimum} and {maximum}.')
    return value


@dataclass(frozen=True)
class RerankSettings:
    # Prepare the pinned weights before starting the backend.
    enabled: bool = True
    candidates: int = 10
    filter_similarity: bool = False
    batch_size: int = 4
    max_length: int = 256
    device: str = 'cpu'
    cache_dir: str = ''

    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None) -> RerankSettings:
        env = os.environ if env is None else env
        return cls(
            enabled=_boolean(env, 'PASSAGE_RERANK_ENABLED', True),
            candidates=_integer(env, 'PASSAGE_RERANK_CANDIDATES', 10, 100),
            filter_similarity=_boolean(env, 'PASSAGE_RERANK_FILTER_SIMILARITY', False),
            batch_size=_integer(env, 'PASSAGE_RERANK_BATCH_SIZE', 4, 32),
            max_length=_integer(env, 'PASSAGE_RERANK_MAX_LENGTH', 256, 256, minimum=16),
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


def _segmenter_dir(settings: RerankSettings) -> Path:
    return Path(settings.cache_dir or Path.home() / '.cache' / 'heritage' / 'reranker').resolve() / 'vncorenlp'


@lru_cache(maxsize=1)
def _segmenter(settings: RerankSettings):
    import py_vncorenlp

    original_dir = Path.cwd()
    try:
        return py_vncorenlp.VnCoreNLP(annotators=['wseg'], save_dir=str(_segmenter_dir(settings)))
    finally:
        # py_vncorenlp changes the process-wide working directory during initialization.
        os.chdir(original_dir)


def _scoring_windows(question: str, text: str, model, segmenter, max_length: int) -> list[tuple[str, str]]:
    tokenizer = model.tokenizer
    segmented_question = ' '.join(segmenter.word_segment(question))
    query_ids = tokenizer.encode(segmented_question, add_special_tokens=False)
    query_ids = query_ids[-min(80, max_length // 3):]
    query = tokenizer.decode(query_ids, skip_special_tokens=True)
    budget = max_length - len(tokenizer.encode(query, add_special_tokens=False)) - tokenizer.num_special_tokens_to_add(pair=True)
    if budget < 1:
        raise ValueError('PhoRanker input budget is too small.')

    def bounded(ids: list[int]) -> str:
        while ids:
            text = tokenizer.decode(ids, skip_special_tokens=True)
            if len(tokenizer.encode(text, add_special_tokens=False)) <= budget:
                return text
            ids = ids[:-1]
        return ''

    segmented_text = ' '.join(segmenter.word_segment(text))
    doc_ids = tokenizer.encode(segmented_text, add_special_tokens=False)
    if len(doc_ids) <= budget:
        return [(query, segmented_text)]

    stride = max(1, budget - min(32, budget // 4))
    starts = list(range(0, len(doc_ids) - budget + 1, stride))
    last = len(doc_ids) - budget
    if starts[-1] != last:
        starts.append(last)
    chunks = [doc_ids[start:start + budget] for start in starts]
    terms = set(query_ids)
    frequencies = Counter(term for chunk in chunks for term in set(chunk) & terms)
    relevance = [sum(1 / frequencies[term] for term in set(chunk) & terms) for chunk in chunks]
    if max(relevance) == 0:
        selected = [0, len(chunks) - 1]
    else:
        first = max(range(len(chunks)), key=lambda index: (relevance[index], -index))
        remaining = [index for index in range(len(chunks)) if index != first]
        second = max(remaining, key=lambda index: (relevance[index], index))
        selected = [first, second]
    return [(query, bounded(chunks[index]))
            for index in selected]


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
            segmenter = _segmenter(settings)
            pairs = []
            passage_indices = []
            for index, text in enumerate(texts):
                windows = _scoring_windows(question, text, model, segmenter, settings.max_length)
                pairs.extend(windows)
                passage_indices.extend([index] * len(windows))
            scores = model.predict(
                pairs, batch_size=settings.batch_size,
                show_progress_bar=False, convert_to_numpy=True,
            )
            if len(scores) != len(pairs):
                raise ValueError('Invalid reranker scores')
            result = [float('-inf')] * len(texts)
            for index, score in zip(passage_indices, scores):
                value = float(score)
                if not math.isfinite(value):
                    raise ValueError('Invalid reranker scores')
                result[index] = max(result[index], value)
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
    import py_vncorenlp

    settings = replace(RerankSettings.from_env(), enabled=True)
    snapshot_download(repo_id=RERANK_MODEL, revision=RERANK_REVISION, cache_dir=settings.cache_dir or None)
    _segmenter_dir(settings).mkdir(parents=True, exist_ok=True)
    py_vncorenlp.download_model(save_dir=str(_segmenter_dir(settings)))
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
