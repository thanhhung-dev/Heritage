"""Retrieve complete evidence chunks from OpenSearch, never from R2 or PostgreSQL."""
from __future__ import annotations

import asyncio
import logging
import math
import re
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field

from apps.backend.ai.providers.embedding import embed_texts
from apps.backend.ai.providers.reranker import (
    RerankError,
    RerankSettings,
    score_passages_async,
)
from apps.backend.common.utils.text import strip_accents
from apps.backend.core.observability import rag_observation
from apps.backend.services.graph_index import graph_for_passages
from apps.backend.services.tour_passages import matches_reviewed_passage
from apps.backend.services.tour_scope import resolve_area

log = logging.getLogger(__name__)


class EmbeddingError(RuntimeError):
    """Query embedding failed before passage search could run."""


@dataclass(frozen=True)
class PassageEvidence:
    id: str
    text: str
    location_note: str = ''
    object_key: str = ''
    retrieval_methods: tuple[str, ...] = ('opensearch_hybrid',)
    score: float = 0.0
    source_url: str = ''
    active_area_id: str | None = None

    def to_source(self) -> dict:
        return {'passage_id': self.id, 'chunk_id': self.id,
                'url': self.source_url, 'object_key': self.object_key,
                **({'doc': self.location_note} if self.location_note else {}),
                'retrieval_methods': list(self.retrieval_methods), 'score': self.score,
                **({'active_area_id': self.active_area_id} if self.active_area_id else {})}


@dataclass
class RetrievalQuery:
    search_text: str
    intent: frozenset[str] = frozenset()
    corrections: list[dict] = field(default_factory=list)
    ambiguous: bool = False


@dataclass(frozen=True)
class PassageSearch:
    query: RetrievalQuery
    evidence: list[PassageEvidence]
    graph_context: list[dict] = field(default_factory=list)


class PassageRepository:
    def __init__(self, store, *, embedder=embed_texts,
                 reranker: Callable[[str, list[str]], Sequence[float]] | None = None):
        self.store = store
        self.embedder = embedder
        self.reranker = reranker

    async def search_evidence(
        self, question: str, limit: int = 6, *, active_area_id: str | None = None,
        artifact_key: str | None = None, passage_links: dict[str, dict[str, str]] | None = None,
        on_status: Callable[[str], None] | None = None,
    ) -> PassageSearch:
        question = question.strip()
        intent = frozenset({'relation'} if re.search(r'\b(lien quan|quan he|so sanh|khac nhau)\b',
                                                    strip_accents(question)) else {'general'})
        query = RetrievalQuery(question, intent=intent)
        area = resolve_area(active_area_id) if active_area_id is not None else None
        if not question or limit <= 0 or passage_links is not None and not passage_links:
            return PassageSearch(query, [])
        retrieval_text = f'{area.title}: {question}' if area else question
        rerank = RerankSettings.from_env()

        def in_scope(row):
            return (
                (area is None or row.get('active_area_id') == area.id)
                and (artifact_key is None or artifact_key in row.get('artifact_keys', []))
                and (passage_links is None or row.get('id') in passage_links
                     and matches_reviewed_passage(row, passage_links[row['id']]))
            )

        with rag_observation('retrieval', as_type='retriever', input={'query': question}) as observation:
            if on_status:
                on_status('searching')
            with rag_observation('query.embedding', as_type='embedding'):
                try:
                    vectors = await asyncio.to_thread(self.embedder, [retrieval_text])
                except Exception as error:
                    raise EmbeddingError('Không thể tạo embedding cho câu hỏi.') from error
            with rag_observation('retrieval.opensearch'):
                options = {}
                if area:
                    options['active_area_id'] = area.id
                if artifact_key:
                    options['artifact_key'] = artifact_key
                if passage_links is not None:
                    options['passage_ids'] = list(passage_links)
                if rerank.enabled:
                    options['limit'] = rerank.candidates
                    options['similarity_gate'] = rerank.filter_similarity
                rows = [row for row in await self.store.search(retrieval_text, vectors[0], **options)
                        if in_scope(row)]
            candidate_count = len(rows)
            rerank_seconds = 0.0
            if rerank.enabled:
                seen = set()
                candidates = []
                for row in rows:
                    if row['id'] in seen or not row['text'].strip():
                        continue
                    seen.add(row['id'])
                    candidates.append(row)
                    if len(candidates) >= rerank.candidates:
                        break
                rows = candidates
                candidate_count = len(rows)
                if rows:
                    if on_status:
                        on_status('analyzing')
                    started = time.perf_counter()
                    with rag_observation('retrieval.rerank', metadata={'candidate_count': len(rows)}):
                        try:
                            texts = [row['text'] for row in rows]
                            if self.reranker is not None:
                                scores = await asyncio.to_thread(self.reranker, retrieval_text, texts)
                            else:
                                scores = await score_passages_async(retrieval_text, texts, settings=rerank)
                            scores = [float(score) for score in scores]
                            if len(scores) != len(rows) or not all(math.isfinite(score) for score in scores):
                                raise ValueError('Invalid reranker score count or value.')
                        except Exception as error:
                            log.warning('passage_rerank_failed error_type=%s', type(error).__name__)
                            raise RerankError('Passage reranking failed.') from error
                        # Python's stable sort preserves retrieval order for equal scores.
                        rows = [row for _, row in sorted(
                            zip(scores, rows), key=lambda item: item[0], reverse=True,
                        )]
                    rerank_seconds = time.perf_counter() - started
            methods = {row['id']: ('opensearch_hybrid',) for row in rows}
            if rerank.enabled:
                methods = {row['id']: ('opensearch_hybrid', 'cross_encoder_rerank') for row in rows}
            picked = []
            size = 0
            for row in rows:
                content = row['text']
                cost = len(content) + bool(picked)
                if not content.strip() or size + cost > 4800:
                    continue
                picked.append(PassageEvidence(
                    id=row['id'], text=content, location_note=row.get('location_note', ''),
                    object_key=row.get('object_key', ''), source_url=row.get('source_url', ''),
                    score=float(row.get('score', 0)), retrieval_methods=methods[row['id']],
                    active_area_id=row.get('active_area_id'),
                ))
                size += cost
                if len(picked) >= limit:
                    break
            selected = {p.id for p in picked}
            graph_context = graph_for_passages(selected, active_area_id=area.id if area else None)
            observation.update(output=[p.to_source() for p in picked],
                               metadata={'selected_count': len(picked), 'context_chars': size,
                                         'candidate_count': candidate_count, 'rerank_enabled': rerank.enabled,
                                         'rerank_seconds': rerank_seconds})
            log.info('passage_selection candidates=%d selected=%d context_chars=%d rerank=%s rerank_seconds=%.3f',
                     candidate_count, len(picked), size, rerank.enabled, rerank_seconds)
            return PassageSearch(query, picked, graph_context)
