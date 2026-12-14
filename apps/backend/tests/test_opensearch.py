"""OpenSearch passage contract; integration tests use a disposable local index."""
import importlib
import json
import os
import unittest
import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import httpx

from apps.backend.integrations.search import PassageStore, SearchError
from apps.backend.integrations.embedding import EMBEDDING_ID
from apps.backend.data.db.import_passages import import_passages
from apps.backend.services.passages import PassageRepository


def vectors(texts):
    return [[1.0, 0.0] + [0.0] * 1022 if 'thiên mụ' in t.lower()
            or 'thien mu' in t.lower() else [0.0, 1.0] + [0.0] * 1022 for t in texts]


class SearchScopeContractTests(unittest.IsolatedAsyncioTestCase):
    """The legacy runtime and refactored adapter must accept the same scope."""

    async def test_scope_filters_apply_to_both_search_channels_and_returned_hits(self):
        for name in ('apps.backend.integrations.search', 'apps.backend.integrations.common.search.opensearch'):
            with self.subTest(module=name):
                module = importlib.import_module(name)
                def hit(identity, area='lang-tu-duc', artifacts=None):
                    return {'_id': identity, '_score': 1.0, '_source': {
                        'text': 'Lăng Tự Đức', 'embedding': [1.0, 0.0],
                        'active_area_id': area, 'artifact_keys': artifacts or ['marker-1'],
                    }}
                store = module.PassageStore(client=object())
                store._request = AsyncMock(return_value={'hits': {'hits': [
                    hit('allowed'), hit('allowed', area='dai-noi-hue'),
                    hit('allowed', artifacts=['marker-2']), hit('not-allowed'),
                ]}})
                result = await store.search('Lăng Tự Đức', [1.0, 0.0], active_area_id='lang-tu-duc',
                    artifact_key='marker-1', passage_ids=['allowed'])
                self.assertEqual([row['id'] for row in result], ['allowed'])
                self.assertNotIn('embedding', result[0])
                args, kwargs = store._request.call_args
                self.assertEqual(args, ('POST', f'/{store.index}/_search'))
                self.assertEqual(kwargs['params']['search_pipeline'], f'{store.index}-hybrid')
                branches = kwargs['json']['query']['hybrid']['queries']
                expected = [
                    {'term': {'embedding_model': module.EMBEDDING_ID}},
                    {'term': {'active_area_id': 'lang-tu-duc'}},
                    {'term': {'artifact_keys': 'marker-1'}},
                    {'ids': {'values': ['allowed']}},
                ]
                self.assertEqual(branches[0]['bool']['filter'], expected)
                self.assertEqual(branches[1]['function_score']['query']['knn']['embedding']['filter'],
                    {'bool': {'filter': expected}})

    async def test_empty_allowed_passages_never_query_opensearch(self):
        for name in ('apps.backend.integrations.search', 'apps.backend.integrations.common.search.opensearch'):
            with self.subTest(module=name):
                store = importlib.import_module(name).PassageStore(client=object())
                store._request = AsyncMock()
                self.assertEqual(await store.search('Lăng Tự Đức', [1.0, 0.0], passage_ids=[]), [])
                store._request.assert_not_awaited()

    async def test_existing_unscoped_search_still_works(self):
        for name in ('apps.backend.integrations.search', 'apps.backend.integrations.common.search.opensearch'):
            with self.subTest(module=name):
                store = importlib.import_module(name).PassageStore(client=object())
                store._request = AsyncMock(return_value={'hits': {'hits': []}})
                self.assertEqual(await store.search('Di sản Huế', [1.0, 0.0]), [])
                store._request.assert_awaited_once()


class SearchTransportTests(unittest.IsolatedAsyncioTestCase):
    async def test_pruning_is_scoped_and_preserves_new_chunks(self):
        requests = []
        def respond(request):
            requests.append(request)
            return httpx.Response(200, json={'deleted': 2})
        async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
            async with PassageStore(client=client) as store:
                await store.prune_source('knowledge/history.txt', 'bucket', ['new-id'])
                with self.assertRaises(ValueError):
                    await store.prune_source('knowledge/history.txt', 'bucket', [])
        self.assertEqual(len(requests), 1)
        query = json.loads(requests[0].content)['query']['bool']
        self.assertEqual(query['filter'], [{'term': {'object_key': 'knowledge/history.txt'}},
                                           {'term': {'bucket': 'bucket'}}])
        self.assertEqual(query['must_not'], [{'ids': {'values': ['new-id']}}])

    async def test_pruning_conflicts_are_failures(self):
        async with httpx.AsyncClient(transport=httpx.MockTransport(
                lambda request: httpx.Response(200, json={'version_conflicts': 1}))) as client:
            async with PassageStore(client=client) as store:
                with self.assertRaises(SearchError):
                    await store.prune_source('knowledge/history.txt', 'bucket', ['new-id'])

    async def test_partial_bulk_failure_is_reported_not_a_successful_import(self):
        def respond(request):
            if request.url.path == '/_bulk':
                return httpx.Response(200, json={'errors': True, 'items': [
                    {'index': {'status': 400, 'error': {'reason': 'private-server-details'}}},
                ]})
            return httpx.Response(200, json={})

        async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
            async with PassageStore(client=client) as store:
                with self.assertRaises(SearchError) as error:
                    await import_passages([{'text': 'Chùa Thiên Mụ ở Huế.'}],
                                          store=store, embedder=vectors)
        self.assertNotIn('private-server-details', str(error.exception))

    async def test_invalid_batch_does_not_publish_any_documents(self):
        async with httpx.AsyncClient(transport=httpx.MockTransport(
            lambda request: self.fail('invalid batch must not reach OpenSearch'),
        )) as client:
            async with PassageStore(client=client) as store:
                with self.assertRaises(ValueError):
                    await import_passages([{'text': 'valid'}, {'text': ' '}],
                                          store=store, embedder=vectors)

    async def test_search_failure_does_not_leak_dependency_body(self):
        async with httpx.AsyncClient(transport=httpx.MockTransport(
            lambda request: httpx.Response(503, text='password=private'),
        )) as client:
            async with PassageStore(client=client) as store:
                with self.assertRaises(SearchError) as error:
                    await PassageRepository(store, embedder=vectors).search_evidence('Thiên Mụ')
        self.assertNotIn('private', str(error.exception))

    async def test_post_mix_drops_weak_hits_unless_cosine_or_lexical_supports_them(self):
        aligned = [1.0, 0.0]
        orthogonal = [0.0, 1.0]
        for name in ('apps.backend.integrations.search', 'apps.backend.integrations.common.search.opensearch'):
            with self.subTest(module=name):
                def respond(request):
                    question = json.loads(request.content)['query']['hybrid']['queries'][0]['bool']['must'][0]['multi_match']['query']
                    if 'bitcoin' in question.casefold():
                        hits = [{'_id': 'leak', '_score': 1.0, '_source': {
                            'text': 'Lăng Tự Đức tại Huế.', 'embedding': orthogonal,
                        }}]
                    elif 'thien mu' in question.casefold():
                        hits = [{'_id': 'lexical', '_score': 0.4, '_source': {
                            'text': 'Chùa Thiên Mụ dựng năm 1601.', 'embedding': orthogonal,
                        }}]
                    else:
                        hits = [{'_id': 'semantic', '_score': 0.4, '_source': {
                            'text': 'Văn hóa miền Trung.', 'embedding': aligned,
                        }}]
                    return httpx.Response(200, json={'hits': {'hits': hits}})
                module = importlib.import_module(name)
                async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
                    store = module.PassageStore(client=client)
                    with patch.dict(os.environ, {'PASSAGE_MIN_SIMILARITY': '0.55'}):
                        bitcoin = await store.search('Giá bitcoin hôm nay bao nhiêu?', aligned)
                        temple = await store.search('chua thien mu xay nam nao', orthogonal)
                        semantic = await store.search('zzqxv ancient', aligned)
                self.assertEqual([row['id'] for row in bitcoin], [])
                self.assertEqual([row['id'] for row in temple], ['lexical'])
                self.assertEqual([row['id'] for row in semantic], ['semantic'])
                self.assertNotIn('embedding', temple[0])

    async def test_default_evidence_keeps_up_to_six_in_scope_chunks(self):
        rows = [{'id': str(i), 'text': f'Chùa Thiên Mụ đoạn {i}.'} for i in range(8)]
        store = SimpleNamespace(search=AsyncMock(return_value=rows), get_passages=AsyncMock())
        with patch.dict(os.environ, {'GRAPHRAG_ENABLED': 'false'}):
            result = await PassageRepository(
                store, embedder=lambda texts: [[0.0] * 1024],
                reranker=lambda question, texts: [1.0] * len(texts),
            ).search_evidence('Chùa Thiên Mụ')
        self.assertEqual([item.id for item in result.evidence], [str(i) for i in range(6)])






@unittest.skipUnless(os.environ.get('OPENSEARCH_TEST_URL'), 'local OpenSearch required')
class OpenSearchIntegrationTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.enterContext(patch.dict(os.environ, {'GRAPHRAG_ENABLED': 'false'}))
        self.index = 'heritage-test-' + uuid.uuid4().hex
        self.store = await PassageStore(url=os.environ['OPENSEARCH_TEST_URL'], index=self.index).__aenter__()

    async def asyncTearDown(self):
        await self.store.client.delete(f'{self.store.url}/{self.index}')
        await self.store.client.delete(f'{self.store.url}/_search/pipeline/{self.index}-hybrid')
        await self.store.__aexit__(None, None, None)

    async def test_ingest_search_and_repeat_need_neither_postgres_nor_r2(self):
        rows = [
            {'text': 'Chùa Thiên Mụ được dựng năm 1601 tại Huế.',
             'location_note': 'Chùa Thiên Mụ', 'source_url': 'https://example.org/thien-mu'},
            {'text': 'Bún bò Huế có mắm ruốc.', 'location_note': 'Bún bò Huế'},
        ]
        self.assertEqual(await import_passages(rows, store=self.store, embedder=vectors), 2)
        first = await self.store.export_passages(10)
        self.assertEqual(await import_passages(rows, store=self.store, embedder=vectors), 2)
        second = await self.store.export_passages(10)
        self.assertEqual({r['id'] for r in first}, {r['id'] for r in second})
        self.assertEqual(len(second), 2)
        with patch.dict(os.environ, {'DATABASE_URL': '', 'R2_ENDPOINT_URL': '',
                                    'R2_ACCESS_KEY_ID': '', 'R2_SECRET_ACCESS_KEY': ''}):
            repo = PassageRepository(self.store, embedder=vectors)
            for question in ('Chùa Thiên Mụ xây năm nào?', 'chua thien mu xay nam nao?'):
                result = await repo.search_evidence(question, limit=1)
                self.assertEqual([e.text for e in result.evidence], [rows[0]['text']])
                self.assertEqual(result.evidence[0].to_source()['url'], rows[0]['source_url'])
            self.assertEqual((await repo.search_evidence(' ')).evidence, [])
            # Both lexical and vector branches must reject unrelated input.
            unrelated = PassageRepository(self.store,
                embedder=lambda texts: [[0.0, 0.0, 1.0] + [0.0] * 1021 for t in texts])
            self.assertEqual((await unrelated.search_evidence('zzqxv')).evidence, [])

    async def test_wrong_embedding_model_cannot_be_returned_by_either_channel(self):
        await self.store.ensure_index()
        await self.store.index_passages([{
            'id': 'stale', 'text': 'Chùa Thiên Mụ năm 9999.',
            'embedding': vectors(['Thiên Mụ'])[0], 'embedding_model': 'different-model',
            'content_hash': 'stale', 'passage_index': 0,
        }])
        result = await PassageRepository(self.store, embedder=vectors).search_evidence('Chùa Thiên Mụ')
        self.assertEqual(result.evidence, [])

    async def test_lexical_channel_survives_vector_miss_and_vector_channel_survives_lexical_miss(self):
        await import_passages([
            {'text': 'Chùa Thiên Mụ năm 1601.'},
            {'text': 'Món ăn miền Trung có mắm ruốc.'},
        ], store=self.store, embedder=vectors)
        # Orthogonal vectors cannot find the temple, so BM25 must supply it.
        lexical = PassageRepository(self.store,
            embedder=lambda texts: [[0.0, 0.0, 1.0] + [0.0] * 1021 for t in texts])
        self.assertIn('1601', (await lexical.search_evidence('chua thien mu', 1)).evidence[0].text)
        # No shared words: only the semantic vector can find the temple.
        semantic = PassageRepository(self.store, embedder=lambda texts: [vectors(['Thiên Mụ'])[0]])
        self.assertIn('1601', (await semantic.search_evidence('ancient pagoda', 1)).evidence[0].text)

    async def test_retrieval_preserves_whole_chunks_for_later_context_selection(self):
        content = 'Chùa Thiên Mụ ở Huế. ' + 'Di sản văn hóa. ' * 120
        await import_passages([{'text': content, 'id': str(i)} for i in range(3)],
                              store=self.store, embedder=vectors)
        result = await PassageRepository(self.store, embedder=vectors).search_evidence('Chùa Thiên Mụ')
        self.assertTrue(result.evidence)
        self.assertEqual(len(result.evidence), 3)
        self.assertTrue(all(e.text == content for e in result.evidence))

    async def test_semantic_threshold_is_cosine_not_opensearch_score(self):
        # Unit query vector along x: cosine equals the document's x coordinate.
        # No lexical overlap, so BM25 cannot mask a wrong score conversion.
        await import_passages([
            {'id': 'above', 'text': 'Văn hóa miền Trung.', 'embedding_model': EMBEDDING_ID,
             'embedding': [0.56, (1 - 0.56 ** 2) ** 0.5] + [0.0] * 1022},
            {'id': 'below', 'text': 'Lịch sử miền Trung.', 'embedding_model': EMBEDDING_ID,
             'embedding': [0.54, (1 - 0.54 ** 2) ** 0.5] + [0.0] * 1022},
        ], store=self.store, reuse_embeddings=True)
        with patch.dict(os.environ, {'PASSAGE_MIN_SIMILARITY': '0.55'}):
            results = await self.store.search('zzqxv', [1.0, 0.0] + [0.0] * 1022)
        self.assertEqual([row['id'] for row in results], ['above'])

    async def test_admin_chunks_are_scoped_paginated_and_sources_are_protected(self):
        await self.store.ensure_index()
        rows = [
            {'id': 'a', 'object_key': 'curated/a.txt', 'bucket': 'knowledge'},
            {'id': 'b', 'object_key': 'curated/a.txt', 'bucket': 'knowledge'},
            {'id': 'c', 'object_key': 'curated/a.txt', 'bucket': 'another-bucket'},
            {'id': 'd', 'object_key': 'curated/b.txt', 'bucket': 'knowledge'},
            {'id': 'legacy', 'object_key': 'curated/legacy.txt'},
        ]
        await self.store.index_passages([{**row, 'text': 'Văn bản nguồn.',
            'embedding_model': EMBEDDING_ID, 'embedding': vectors(['Thiên Mụ'])[0]}
            for row in rows])
        first = await self.store.document_chunks('curated/a.txt', 'knowledge', limit=1)
        second = await self.store.document_chunks('curated/a.txt', 'knowledge', limit=1,
                                                   after=first['next_cursor'])
        self.assertEqual([r['id'] for r in first['items']], ['a'])
        self.assertEqual([r['id'] for r in second['items']], ['b'])
        self.assertIsNone(second['next_cursor'])
        self.assertNotIn('embedding', first['items'][0])
        self.assertTrue(await self.store.source_in_use('curated/a.txt', 'knowledge'))
        self.assertTrue(await self.store.source_in_use('curated/legacy.txt', 'knowledge'))
        self.assertFalse(await self.store.source_in_use('curated/a.txt', 'unrelated-bucket'))
        self.assertFalse(await self.store.source_in_use('curated/missing.txt', 'knowledge'))


if __name__ == '__main__':
    unittest.main()
