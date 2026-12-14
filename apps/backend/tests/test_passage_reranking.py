"""Retrieve broadly, rerank in scope, then bound complete evidence chunks."""
import asyncio
import hashlib
import importlib
import os
import threading
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from apps.backend.ai.retrieval.passages import PassageRepository
from apps.backend.integrations.common.search.opensearch import PassageStore

AREA = 'lang-tu-duc'


def row(identity, text=None, **extra):
    return {'id': identity, 'text': text or f'Tư liệu {identity}.', 'score': 0.8,
            'active_area_id': AREA, 'source_url': f'https://example.org/{identity}',
            'object_key': f'knowledge/{identity}.txt', 'location_note': identity, **extra}


class PassageRerankingTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {
            'PASSAGE_RERANK_ENABLED': 'true', 'PASSAGE_RERANK_CANDIDATES': '20',
            'PASSAGE_RERANK_FILTER_SIMILARITY': 'true',
        }))
        self.scorer = Mock(return_value=[0.0])

    async def search(self, rows, *, limit=4, links=None):
        self.store = SimpleNamespace(search=AsyncMock(return_value=rows))
        repository = PassageRepository(self.store, embedder=lambda _: [[1.0]], reranker=self.scorer)
        return await repository.search_evidence('Bia này do ai soạn?', limit=limit,
            active_area_id=AREA, passage_links=links)

    async def test_answer_at_rank_twenty_survives_rerank_before_top_four(self):
        rows = [row(str(i)) for i in range(20)]
        rows[-1]['text'] = 'Văn bia Khiêm Cung Ký do vua Tự Đức tự soạn.'
        self.scorer.return_value = [0.01] * 19 + [0.99]
        result = await self.search(rows)
        self.assertEqual(result.evidence[0].id, '19')
        self.assertEqual(len(result.evidence), 4)
        query, texts = self.scorer.call_args.args
        self.assertIn('Lăng Tự Đức', query)
        self.assertEqual(texts, [item['text'] for item in rows])
        self.assertEqual(self.store.search.call_args.kwargs['limit'], 20)
        source = result.evidence[0].to_source()
        self.assertEqual(source['url'], rows[-1]['source_url'])
        self.assertEqual(source['object_key'], rows[-1]['object_key'])
        self.assertEqual(source['score'], 0.8)
        self.assertIn('cross_encoder_rerank', source['retrieval_methods'])

    async def test_rerank_keeps_top_k_whole_passages_even_above_old_character_cap(self):
        rows = [row(str(i), 'Nội dung kiến trúc. ' * 100) for i in range(5)]
        self.scorer.return_value = [0.1, 0.2, 0.3, 0.4, 0.99]
        with patch('apps.backend.ai.retrieval.passages.graph_for_passages', return_value=[]) as graph:
            result = await self.search(rows)
        self.assertEqual(result.evidence[0].id, '4')
        self.assertEqual(len(result.evidence), 4)
        self.assertGreater(sum(len(item.text) for item in result.evidence), 4800)
        self.assertTrue(all(item.text == rows[0]['text'] for item in result.evidence))
        self.assertEqual(graph.call_args.args[0], {item.id for item in result.evidence})
        self.assertEqual(graph.call_args.kwargs['active_area_id'], AREA)

    async def test_single_long_passage_is_available_to_excerpt_selection(self):
        content = 'Mô tả cảnh quan. ' * 400 + 'Giá vé là 150.000 đồng.'
        result = await self.search([row('long', content)])
        self.assertEqual(result.evidence[0].text, content)

    async def test_invalid_scope_blank_and_duplicate_ids_never_reach_reranker(self):
        good = row('good')
        rows = [row('foreign', active_area_id='dai-noi-hue'), row('blank', text=' '),
                good, good, row('other')]
        self.scorer.return_value = [0.9, 0.1]
        result = await self.search(rows)
        self.assertEqual(self.scorer.call_args.args[1], [good['text'], 'Tư liệu other.'])
        self.assertEqual([item.id for item in result.evidence], ['good', 'other'])

    async def test_reviewed_links_cannot_be_bypassed_by_reranking(self):
        good = row('reviewed', bucket='knowledge')
        good['content_hash'] = hashlib.sha256(good['text'].encode()).hexdigest()
        link = {key: good[key] for key in ('content_hash', 'bucket', 'object_key')}
        rows = [row('unreviewed'), {**good, 'text': 'Changed text'}, good]
        self.scorer.return_value = [0.9]
        result = await self.search(rows, links={'reviewed': link})
        self.assertEqual([item.id for item in result.evidence], ['reviewed'])
        self.assertEqual(self.scorer.call_args.args[1], [good['text']])
        self.assertEqual(self.store.search.call_args.kwargs['passage_ids'], ['reviewed'])

    async def test_empty_links_or_no_candidates_never_load_reranker(self):
        for rows, links in (([row('x')], {}), ([], None)):
            with self.subTest(links=links):
                result = await self.search(rows, links=links)
                self.assertEqual(result.evidence, [])
        self.scorer.assert_not_called()

    async def test_ties_keep_retrieval_order(self):
        self.scorer.return_value = [0.5, 0.5, 0.5]
        result = await self.search([row('a'), row('b'), row('c')], limit=2)
        self.assertEqual([item.id for item in result.evidence], ['a', 'b'])

    async def test_bad_scores_or_model_failure_do_not_silently_use_old_ranking(self):
        for scores in ([0.9], [float('nan'), 0.1], [0.1, float('inf')]):
            with self.subTest(scores=scores), self.assertRaises(RuntimeError):
                self.scorer.return_value = scores
                await self.search([row('a'), row('b')])
        self.scorer.side_effect = OSError('private model path')
        with self.assertRaises(RuntimeError) as error:
            await self.search([row('a')])
        self.assertNotIn('private model path', str(error.exception))

    async def test_model_inference_runs_outside_event_loop(self):
        loop_thread = threading.get_ident()
        threads = []

        def score(query, texts):
            threads.append(threading.get_ident())
            return [0.9] * len(texts)

        self.scorer.side_effect = score
        await self.search([row('a')])
        self.assertNotEqual(threads, [loop_thread])

    async def test_default_provider_receives_the_scoped_question_and_settings(self):
        store = SimpleNamespace(search=AsyncMock(return_value=[row('a')]))
        repository = PassageRepository(store, embedder=lambda _: [[1.0]])
        with patch('apps.backend.ai.retrieval.passages.score_passages_async',
                   new_callable=AsyncMock, return_value=[0.9]) as score:
            result = await repository.search_evidence('Ai soạn bia?', active_area_id=AREA)
        self.assertEqual([item.id for item in result.evidence], ['a'])
        self.assertIn('Lăng Tự Đức', score.call_args.args[0])
        self.assertEqual(score.call_args.args[1], ['Tư liệu a.'])
        self.assertTrue(score.call_args.kwargs['settings'].enabled)

    async def test_disabled_mode_preserves_legacy_ranking_and_similarity_gate(self):
        with patch.dict(os.environ, {'PASSAGE_RERANK_ENABLED': 'false'}):
            result = await self.search([row('a'), row('b')])
        self.assertEqual([item.id for item in result.evidence], ['a', 'b'])
        self.scorer.assert_not_called()
        self.assertNotIn('similarity_gate', self.store.search.call_args.kwargs)

    async def test_similarity_gate_can_be_disabled_only_for_rerank_experiment(self):
        with patch.dict(os.environ, {'PASSAGE_RERANK_FILTER_SIMILARITY': 'false'}):
            await self.search([row('a')])
        self.assertFalse(self.store.search.call_args.kwargs['similarity_gate'])


class RerankCandidateSearchTests(unittest.IsolatedAsyncioTestCase):
    async def test_disabled_similarity_gate_ignores_unused_legacy_threshold(self):
        store = PassageStore(client=object())
        store._request = AsyncMock(return_value={'hits': {'hits': []}})
        with patch.dict(os.environ, {'PASSAGE_MIN_SIMILARITY': 'unused-legacy-value'}):
            result = await store.search('Ai soạn bia?', [1.0, 0.0], similarity_gate=False)
        self.assertEqual(result, [])
        self.assertNotIn('min_score', store._request.call_args.kwargs['json'][
            'query']['hybrid']['queries'][1]['function_score'])

    async def test_default_policy_reranks_low_cosine_candidates_without_similarity_floor(self):
        store = PassageStore(client=object())
        store._request = AsyncMock(return_value={'hits': {'hits': [{
            '_id': 'answer', '_score': 0.1, '_source': {
                **row('answer', 'Một văn bản không trùng từ khóa.'), 'embedding': [0.0, 1.0],
            },
        }]}})
        score = Mock(return_value=[0.9])
        repository = PassageRepository(store, embedder=lambda _: [[1.0, 0.0]], reranker=score)
        with patch.dict(os.environ, {}, clear=True):
            result = await repository.search_evidence('zzqxv', limit=4, active_area_id=AREA)
        self.assertEqual([item.id for item in result.evidence], ['answer'])
        score.assert_called_once()
        request = store._request.call_args.kwargs['json']
        self.assertEqual(request['size'], 10)
        self.assertNotIn('min_score', request['query']['hybrid']['queries'][1]['function_score'])
        self.assertIn('cross_encoder_rerank', result.evidence[0].to_source()['retrieval_methods'])

    async def test_low_cosine_candidate_survives_only_when_gate_explicitly_disabled(self):
        def hit(identity, area):
            return {'_id': identity, '_score': 0.9, '_source': {
                **row(identity, 'Văn bản không trùng từ.', active_area_id=area),
                'embedding': [0.0, 1.0],
            }}

        for gate in (True, False):
            with self.subTest(gate=gate):
                store = PassageStore(client=object())
                store._request = AsyncMock(return_value={'hits': {'hits': [
                    hit('right', AREA), hit('foreign', 'dai-noi-hue'),
                ]}})
                result = await store.search('zzqxv', [1.0, 0.0], active_area_id=AREA,
                                            similarity_gate=gate)
                self.assertEqual([item['id'] for item in result], [] if gate else ['right'])
                branch = store._request.call_args.kwargs['json']['query']['hybrid']['queries'][1]
                self.assertEqual('min_score' in branch['function_score'], gate)


class RerankerProviderTests(unittest.TestCase):
    def setUp(self):
        self.provider = importlib.import_module('apps.backend.integrations.providers.reranker')

    def test_defaults_enable_reranking_without_similarity_filter(self):
        for settings in (self.provider.RerankSettings(), self.provider.RerankSettings.from_env({})):
            with self.subTest(settings=settings):
                self.assertTrue(settings.enabled)
                self.assertFalse(settings.filter_similarity)
                self.assertEqual(settings.candidates, 10)
                self.assertEqual(settings.max_length, 256)

    def test_settings_are_bounded_and_invalid_config_is_rejected(self):
        for key, bad in (('PASSAGE_RERANK_ENABLED', 'typo'),
                         ('PASSAGE_RERANK_CANDIDATES', '0'),
                         ('PASSAGE_RERANK_CANDIDATES', '101'),
                         ('PASSAGE_RERANK_BATCH_SIZE', '0'),
                         ('PASSAGE_RERANK_MAX_LENGTH', '8'),
                         ('PASSAGE_RERANK_MAX_LENGTH', '257'),
                         ('PASSAGE_RERANK_MAX_LENGTH', '99999'),
                         ('PASSAGE_RERANK_FILTER_SIMILARITY', 'typo')):
            with self.subTest(key=key), patch.dict(os.environ, {key: bad}), self.assertRaises(ValueError):
                self.provider.RerankSettings.from_env()

    def test_model_is_pinned_loaded_from_cache_and_reused(self):
        settings = self.provider.RerankSettings()
        self.provider._model.cache_clear()
        constructor = Mock(return_value=Mock())
        with patch.dict('sys.modules', {'sentence_transformers': SimpleNamespace(CrossEncoder=constructor)}):
            first = self.provider._model(settings)
            second = self.provider._model(settings)
        self.assertIs(first, second)
        self.assertEqual(constructor.call_count, 1)
        self.assertEqual(constructor.call_args.args[0], 'itdainb/PhoRanker')
        self.assertTrue(constructor.call_args.kwargs['local_files_only'])
        self.assertFalse(constructor.call_args.kwargs['trust_remote_code'])
        self.assertEqual(len(constructor.call_args.kwargs['revision']), 40)
        self.provider._model.cache_clear()

    def test_provider_scores_pairs_in_a_batch_without_replacing_passage_text(self):
        settings = self.provider.RerankSettings()
        from apps.backend.tests.test_phoranker_windows import WordTokenizer

        model = Mock(tokenizer=WordTokenizer())
        model.predict.return_value = [0.2, 0.8]
        segmenter = Mock(word_segment=Mock(side_effect=lambda text: [text]))
        with patch.object(self.provider, '_model', return_value=model), \
                patch.object(self.provider, '_segmenter', return_value=segmenter):
            result = self.provider.score_passages('Câu hỏi', ['Đoạn một.', 'Đoạn hai.'], settings=settings)
        self.assertEqual(result, [0.2, 0.8])
        self.assertEqual(model.predict.call_args.args[0],
                         [('Câu hỏi', 'Đoạn một.'), ('Câu hỏi', 'Đoạn hai.')])
        self.assertFalse(model.predict.call_args.kwargs['show_progress_bar'])

    def test_empty_batch_never_initializes_model(self):
        with patch.object(self.provider, '_model') as load:
            self.assertEqual(self.provider.score_passages('Question', []), [])
        load.assert_not_called()

    def test_missing_weights_raise_a_safe_provider_error(self):
        with (patch.object(self.provider, '_model', side_effect=OSError('private model path')),
              self.assertRaises(self.provider.RerankError) as error):
            self.provider.score_passages('Question', ['Evidence'])
        self.assertNotIn('private model path', str(error.exception))


class RerankerQueueTests(unittest.IsolatedAsyncioTestCase):
    async def test_cancelled_queued_request_does_not_run_inference(self):
        provider = importlib.import_module('apps.backend.integrations.providers.reranker')
        started = threading.Event()
        release = threading.Event()
        calls = []

        def score(question, texts, **kwargs):
            calls.append(question)
            if question == 'first':
                started.set()
                if not release.wait(2):
                    raise TimeoutError('Test did not release the first inference.')
            return [0.9]

        with patch.object(provider, 'score_passages', side_effect=score):
            first = asyncio.create_task(provider.score_passages_async('first', ['a']))
            try:
                self.assertTrue(await asyncio.to_thread(started.wait, 2))
                cancelled = asyncio.create_task(provider.score_passages_async('cancelled', ['b']))
                await asyncio.sleep(0)
                cancelled.cancel()
                with self.assertRaises(asyncio.CancelledError):
                    await cancelled
                release.set()
                self.assertEqual(await first, [0.9])
                self.assertEqual(await provider.score_passages_async('last', ['c']), [0.9])
                self.assertEqual(calls, ['first', 'last'])
            finally:
                release.set()
                await asyncio.gather(first, return_exceptions=True)


if __name__ == '__main__':
    unittest.main()
