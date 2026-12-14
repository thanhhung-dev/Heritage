"""OpenSearch owns passage text, BM25, vector indexing and hybrid scoring."""
from __future__ import annotations

import json
import math
import os
import re
from urllib.parse import urlsplit

import httpx

from apps.backend.integrations.providers.embedding import EMBEDDING_DIMENSION, EMBEDDING_ID
from apps.backend.shared.common.utils.text import strip_accents

_TOKEN = re.compile(r'[a-z0-9]+')
_STOP = frozenset({
    'la', 'cua', 'va', 'cho', 'voi', 'trong', 'ngoai', 'nao', 'gi', 'ai', 'dau',
    'the', 'bao', 'nhieu', 'co', 'khong', 'duoc', 'mot', 'cac', 'nhung', 'nay',
    'hom', 'toi', 'ban', 'hay', 'den', 'nam', 'nhat', 'nhu', 'khi', 'de', 'bi',
    'tai', 'tren', 'duoi', 'sau', 'truoc', 'van', 'con', 'rat', 'hon', 'cung',
    'neu', 'thi', 'ma', 'ra', 'vao', 'len', 'lam', 'anh', 'em', 'minh',
})


def _cosine(left, right) -> float:
    if not left or not right or len(left) != len(right):
        return 0.0
    return float(sum(x * y for x, y in zip(left, right)))


def _strong_lexical(question: str, *texts: str) -> bool:
    tokens = {
        token for token in _TOKEN.findall(strip_accents(question))
        if len(token) >= 4 and token not in _STOP
    }
    if not tokens:
        return False
    blob = strip_accents(' '.join(texts))
    matched = [token for token in tokens if token in blob]
    return len(matched) >= 2 or any(len(token) >= 6 for token in matched)


def _keep_hit(question, vector, source, threshold) -> bool:
    embedding = source.get('embedding')
    if isinstance(embedding, list) and _cosine(vector, embedding) >= threshold:
        return True
    return _strong_lexical(question, source.get('text') or '', source.get('location_note') or '')



class SearchError(RuntimeError):
    """Safe-to-display dependency failure, without URLs or server bodies."""


class PassageStore:
    def __init__(self, *, url=None, index=None, client=None):
        self.url = (url or os.environ.get('OPENSEARCH_URL', 'http://127.0.0.1:9200')).rstrip('/')
        self.index = index or os.environ.get('OPENSEARCH_INDEX', 'heritage-passages-v1')
        parsed = urlsplit(self.url)
        if parsed.scheme not in {'http', 'https'} or not parsed.hostname or parsed.query or parsed.fragment:
            raise ValueError('OPENSEARCH_URL phải là HTTP(S) URL.')
        if not re.fullmatch(r'[a-z0-9][a-z0-9_-]*', self.index):
            raise ValueError('OPENSEARCH_INDEX chỉ gồm chữ thường, số, dấu gạch ngang/gạch dưới.')
        self.client = client
        self.owned = client is None

    async def __aenter__(self):
        if self.owned:
            username = os.environ.get('OPENSEARCH_USERNAME', '')
            auth = (username, os.environ.get('OPENSEARCH_PASSWORD', '')) if username else None
            self.client = httpx.AsyncClient(timeout=30, auth=auth)
        return self

    async def __aexit__(self, *args):
        if self.owned:
            await self.client.aclose()

    async def _request(self, method, path, **kwargs):
        try:
            response = await self.client.request(method, self.url + path, **kwargs)
            response.raise_for_status()
            result = response.json()
        except (httpx.HTTPError, ValueError):
            raise SearchError('OpenSearch không khả dụng hoặc trả dữ liệu không hợp lệ.') from None
        if result.get('timed_out') or result.get('_shards', {}).get('failed', 0):
            raise SearchError('OpenSearch không hoàn tất truy vấn; không dùng kết quả một phần.')
        return result

    async def ensure_index(self):
        """Explicit ingestion setup, never executed on the question-answer path."""
        tour_properties = {
            **{name: {'type': 'keyword'} for name in (
                'active_area_id', 'content_type', 'heritage_slug', 'scene_key', 'language',
                'artifact_keys',
            )},
            'scene_id': {'type': 'long'},
        }
        mapping = {
            'settings': {
                'index.knn': True, 'number_of_shards': 1, 'number_of_replicas': 0,
                'analysis': {
                    'char_filter': {'vietnamese_d': {'type': 'mapping', 'mappings': ['đ => d', 'Đ => D']}},
                    'analyzer': {'vietnamese_folded': {
                        'type': 'custom', 'char_filter': ['vietnamese_d'],
                        'tokenizer': 'standard', 'filter': ['lowercase', 'asciifolding'],
                    }},
                },
            },
            'mappings': {'dynamic': 'strict', 'properties': {
                **{name: {'type': 'keyword'} for name in (
                    'id', 'document_key', 'source_url', 'object_key', 'bucket',
                    'content_hash', 'embedding_model',
                )},
                **tour_properties,
                'text': {'type': 'text', 'analyzer': 'vietnamese_folded'},
                'location_note': {'type': 'text', 'analyzer': 'vietnamese_folded'},
                'passage_index': {'type': 'integer'},
                'embedding': {'type': 'knn_vector', 'dimension': EMBEDDING_DIMENSION,
                              'method': {'name': 'hnsw', 'engine': 'faiss',
                                         'space_type': 'cosinesimil'}},
            }},
        }
        try:
            response = await self.client.put(f'{self.url}/{self.index}', json=mapping)
            exists = (response.status_code == 400 and
                      response.json().get('error', {}).get('type') == 'resource_already_exists_exception')
            if not exists:
                response.raise_for_status()
            else:
                await self._request('PUT', f'/{self.index}/_mapping', json={
                    'properties': tour_properties,
                })
        except (httpx.HTTPError, ValueError):
            raise SearchError('Không tạo được passage index trong OpenSearch.') from None
        await self._request('PUT', f'/_search/pipeline/{self.index}-hybrid', json={
            'phase_results_processors': [{'normalization-processor': {
                'normalization': {'technique': 'min_max'},
                'combination': {'technique': 'arithmetic_mean', 'parameters': {'weights': [0.5, 0.5]}},
            }}],
        })

    async def index_passages(self, rows):
        for start in range(0, len(rows), 32):
            lines = []
            for row in rows[start:start + 32]:
                lines.extend((json.dumps({'index': {'_index': self.index, '_id': row['id']}}),
                              json.dumps(row, ensure_ascii=False, allow_nan=False)))
            result = await self._request('POST', '/_bulk', params={'refresh': 'wait_for'},
                                         content='\n'.join(lines) + '\n',
                                         headers={'Content-Type': 'application/x-ndjson'})
            if result.get('errors'):
                raise SearchError('Một số passage chưa được index; sửa lỗi và import lại để hoàn tất batch.')

    async def prune_source(self, object_key, bucket, keep_ids):
        """Remove stale source chunks only after replacement chunks are indexed."""
        if not object_key or not bucket or not keep_ids:
            raise ValueError('Source pruning requires a bucket, object key and replacement IDs.')
        result = await self._request('POST', f'/{self.index}/_delete_by_query',
            params={'refresh': 'true'}, json={'query': {'bool': {
                'filter': [{'term': {'object_key': object_key}}, {'term': {'bucket': bucket}}],
                'must_not': [{'ids': {'values': list(keep_ids)}}],
            }}})
        if result.get('failures') or result.get('version_conflicts'):
            raise SearchError('Không xóa hết chunk cũ; cần kiểm tra và chạy lại reindex.')

    async def search(self, question, vector, limit=20, *, active_area_id=None, artifact_key=None,
                     passage_ids=None, similarity_gate: bool = True):
        if passage_ids is not None and not passage_ids:
            return []
        threshold = 0.0
        if similarity_gate:
            threshold = float(os.environ.get('PASSAGE_MIN_SIMILARITY', '0.55'))
            if not math.isfinite(threshold) or not 0 <= threshold <= 1:
                raise ValueError('PASSAGE_MIN_SIMILARITY phải nằm trong [0, 1].')
        model_filter = {'term': {'embedding_model': EMBEDDING_ID}}
        filters = [model_filter]
        if active_area_id is not None:
            filters.append({'term': {'active_area_id': active_area_id}})
        if artifact_key is not None:
            filters.append({'term': {'artifact_keys': artifact_key}})
        if passage_ids is not None:
            filters.append({'ids': {'values': list(passage_ids)}})
        vector_filter = {'bool': {'filter': filters}} if len(filters) > 1 else model_filter
        result = await self._request('POST', f'/{self.index}/_search',
            params={'search_pipeline': f'{self.index}-hybrid'}, json={
                'size': limit,
                'query': {'hybrid': {'queries': [
                    {'bool': {'filter': filters, 'must': [{'multi_match': {
                        'query': question, 'fields': ['text', 'location_note^2'],
                        'minimum_should_match': '50%',
                    }}]}},
                    {'function_score': {
                        'query': {'knn': {'embedding': {
                            'vector': vector, 'filter': vector_filter, 'k': limit,
                        }}},
                        # Faiss cosine score = (1 + cosine) / 2. Gate returned
                        # scores: 3.3's filtered exact radial fallback converts
                        # knn.min_score incorrectly for cosinesimil.
                        **({'min_score': (1 + threshold) / 2} if similarity_gate else {}),
                    }},
                ]}},
            })
        rows = []
        for hit in result['hits']['hits']:
            source = hit['_source']
            if active_area_id is not None and source.get('active_area_id') != active_area_id:
                continue
            if artifact_key is not None and artifact_key not in source.get('artifact_keys', []):
                continue
            if passage_ids is not None and hit['_id'] not in passage_ids:
                continue
            if similarity_gate and not _keep_hit(question, vector, source, threshold):
                continue
            source.pop('embedding', None)
            rows.append({**source, 'id': hit['_id'], 'score': hit['_score']})
        return rows

    async def get_passages(self, ids, *, active_area_id=None, artifact_key=None):
        if not ids:
            return []
        result = await self._request('POST', f'/{self.index}/_mget', json={
            'ids': list(dict.fromkeys(str(i) for i in ids)),
        }, params={'_source_excludes': 'embedding'})
        if any('error' in hit for hit in result['docs']):
            raise SearchError('Không đọc được passage từ OpenSearch.')
        return [{**hit['_source'], 'id': hit['_id']} for hit in result['docs']
                if hit.get('found') and hit['_source']['embedding_model'] == EMBEDDING_ID
                and (active_area_id is None or hit['_source'].get('active_area_id') == active_area_id)
                and (artifact_key is None or artifact_key in hit['_source'].get('artifact_keys', []))]

    async def document_chunks(self, object_key, bucket, *, limit=50, after=None):
        """Admin view of one source's chunks; never expose embedding vectors."""
        body = {
            'size': limit + 1, 'sort': ['id'], '_source': {'excludes': ['embedding']},
            'query': {'bool': {'filter': [
                {'term': {'object_key': object_key}}, {'term': {'bucket': bucket}},
                {'term': {'embedding_model': EMBEDDING_ID}},
            ]}},
        }
        if after:
            body['search_after'] = [after]
        result = await self._request('POST', f'/{self.index}/_search', json=body)
        hits = result['hits']['hits']
        return {'items': [{**h['_source'], 'id': h['_id']} for h in hits[:limit]],
                'next_cursor': hits[limit - 1]['sort'][0] if len(hits) > limit else None}

    async def source_in_use(self, object_key, bucket):
        # Include legacy rows without bucket metadata; fail closed on dependency
        # errors rather than deleting a source still referenced by chat.
        result = await self._request('POST', f'/{self.index}/_count', json={
            'query': {'bool': {'filter': [
                {'term': {'object_key': object_key}},
                {'bool': {'should': [
                    {'terms': {'bucket': [bucket, '']}},
                    {'bool': {'must_not': [{'exists': {'field': 'bucket'}}]}},
                ], 'minimum_should_match': 1}},
            ]}},
        })
        return result['count'] > 0

    async def export_passages(self, limit, ids=(), *, active_area_id=None):
        """Read bounded pages for offline GraphRAG exports, not runtime inventory scans."""
        rows = []
        after = None
        filters = [{'term': {'embedding_model': EMBEDDING_ID}}]
        if active_area_id is not None:
            filters.append({'term': {'active_area_id': active_area_id}})
        if ids:
            filters.append({'ids': {'values': [str(i) for i in ids]}})
        while len(rows) < limit:
            body = {'size': min(100, limit - len(rows)), 'sort': ['id'],
                    '_source': {'excludes': ['embedding']}, 'query': {'bool': {'filter': filters}}}
            if after:
                body['search_after'] = after
            result = await self._request('POST', f'/{self.index}/_search', json=body)
            hits = result['hits']['hits']
            if not hits:
                break
            rows.extend({**h['_source'], 'id': h['_id']} for h in hits)
            after = hits[-1]['sort']
        return [row for row in rows if active_area_id is None or row.get('active_area_id') == active_area_id]
