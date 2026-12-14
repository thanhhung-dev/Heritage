"""Retrieve complete evidence chunks from OpenSearch, never from R2 or PostgreSQL."""
from __future__ import annotations

import asyncio
import logging
import math
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field

from apps.backend.integrations.providers.embedding import embed_texts
from apps.backend.integrations.providers.reranker import (
    RerankError,
    RerankSettings,
    score_passages_async,
)
from apps.backend.shared.observability import rag_observation
from apps.backend.services.graph_index import (
    find_relation_paths,
    graph_for_passages,
    is_relation_question,
)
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
    relation_group: tuple[str, ...] = ()
    relation_hint: str = ''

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
        intent = frozenset({'relation'} if is_relation_question(question) else {'general'})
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
            hybrid_ids = {row['id'] for row in rows}
            graph_cap = min(8, rerank.candidates) if rerank.enabled else 8
            paths = await asyncio.to_thread(find_relation_paths, question,
                active_area_id=area.id if area else None, max_sources=min(limit, graph_cap))
            if paths:
                # Reserve no more than eight distinct graph sources per request.
                bounded_paths = []
                source_ids = set()
                for path in paths:
                    proposed = source_ids | set(path.passage_ids)
                    if len(proposed) <= graph_cap:
                        bounded_paths.append(path)
                        source_ids = proposed
                try:
                    fetched = await self.store.get_passages(sorted(source_ids),
                        active_area_id=area.id if area else None, artifact_key=artifact_key)
                    by_id = {str(row['id']): row for row in fetched if in_scope(row)}
                    paths = [path for path in bounded_paths if all(
                        identity in by_id and path.matches(by_id[identity]) for identity in path.passage_ids)]
                    support_ids = {identity for path in paths for identity in path.passage_ids}
                    graph_rows = [by_id[identity] for identity in sorted(support_ids - hybrid_ids)]
                    if rerank.enabled:
                        # Keep complete graph bundles inside the existing candidate ceiling.
                        reserved = support_ids & hybrid_ids
                        remaining = rerank.candidates - len(support_ids)
                        ordinary = [row for row in rows if row['id'] not in support_ids][:max(0, remaining)]
                        keep = reserved | {row['id'] for row in ordinary}
                        rows = [row for row in rows if row['id'] in keep]
                    # Use the current, verified body for chain sources, including hybrid hits.
                    rows = [by_id[row['id']] if row['id'] in support_ids else row for row in rows]
                    rows.extend(graph_rows)
                except (RuntimeError, OSError, ValueError, KeyError, TypeError) as error:
                    log.warning('graph_relation_fallback reason=source_fetch_failed error_type=%s',
                                type(error).__name__)
                    paths = []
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
            rank = {row['id']: index for index, row in enumerate(rows)}
            paths = [path for path in paths if set(path.passage_ids) <= rank.keys()]
            # Rank each path as an indivisible bundle at its best member's position.
            # A low-scoring bridge cannot be discarded while retaining its conclusion.
            bundles = [(min(rank[i] for i in path.passage_ids), path) for path in paths]
            bundles.sort(key=lambda value: value[0])
            selected_group: tuple[str, ...] = ()
            relation_hint = ''
            ordered = []
            by_id = {row['id']: row for row in rows}
            graph_only = {i for path in paths for i in path.passage_ids} - hybrid_ids
            for row in rows:
                if len(ordered) >= limit:
                    break
                if not row['text'].strip():
                    continue
                if row['id'] in {item['id'] for item in ordered}:
                    continue
                matching = next((path for _, path in bundles if row['id'] in path.passage_ids), None)
                if matching and not selected_group and len(ordered) + len(matching.passage_ids) <= limit:
                    selected_group = matching.passage_ids
                    relation_hint = matching.hint
                    ordered.extend(by_id[i] for i in selected_group)
                elif row['id'] not in graph_only:
                    ordered.append(row)
            rows = ordered
            methods = {row['id']: ('opensearch_hybrid',) for row in rows}
            if rerank.enabled:
                methods = {row['id']: ('opensearch_hybrid', 'cross_encoder_rerank') for row in rows}
            for identity in selected_group:
                methods[identity] = tuple(method for method in methods[identity]
                    if method != 'opensearch_hybrid' or identity in hybrid_ids) + ('microsoft_graphrag',)
            picked = []
            size = 0
            for row in rows:
                content = row['text']
                cost = len(content) + bool(picked)
                if not content.strip():
                    continue
                picked.append(PassageEvidence(
                    id=row['id'], text=content, location_note=row.get('location_note', ''),
                    object_key=row.get('object_key', ''), source_url=row.get('source_url', ''),
                    score=float(row.get('score', 0)), retrieval_methods=methods[row['id']],
                    active_area_id=row.get('active_area_id'),
                    relation_group=selected_group if row['id'] in selected_group else (),
                    relation_hint=relation_hint if row['id'] in selected_group else '',
                ))
                size += cost
                if len(picked) >= limit:
                    break
            selected = {p.id for p in picked}
            graph_context = await asyncio.to_thread(graph_for_passages, selected,
                active_area_id=area.id if area else None, source_rows=rows)
            observation.update(output=[p.to_source() for p in picked],
                               metadata={'selected_count': len(picked), 'context_chars': size,
                                         'candidate_count': candidate_count, 'rerank_enabled': rerank.enabled,
                                         'graph_path_count': len(paths),
                                         'graph_selected_source_count': len(selected_group),
                                         'rerank_seconds': rerank_seconds})
            log.info('graph_relation_selection paths=%d selected_sources=%d', len(paths), len(selected_group))
            log.info('passage_selection candidates=%d selected=%d context_chars=%d rerank=%s rerank_seconds=%.3f',
                     candidate_count, len(picked), size, rerank.enabled, rerank_seconds)
            return PassageSearch(query, picked, graph_context)
