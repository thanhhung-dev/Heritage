"""Exercise startup readiness and web evidence loss without downloads or services."""
import importlib
import json
import os
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

import httpx

from apps.backend.api.public.chat.schemas import ChatRequest
from apps.backend.services import web_research as web
from apps.backend.services.companion_chat import answer_as_companion


class RerankerReadinessTests(unittest.TestCase):
    def setUp(self):
        self.provider = importlib.import_module('apps.backend.integrations.providers.reranker')
        self.provider._model.cache_clear()
        self.addCleanup(self.provider._model.cache_clear)

    def test_disabled_warmup_does_not_load_or_score(self):
        with patch.dict(os.environ, {'PASSAGE_RERANK_ENABLED': 'false'}), \
                patch.object(self.provider, '_model') as model:
            self.assertFalse(self.provider.warm_reranker())
        model.assert_not_called()

    def test_enabled_warmup_scores_one_pair_using_runtime_settings(self):
        with patch.dict(os.environ, {'PASSAGE_RERANK_ENABLED': 'true',
                                    'PASSAGE_RERANK_CACHE_DIR': '/cached/reranker'}), \
                patch.object(self.provider, 'score_passages', return_value=[0.5]) as score:
            self.assertTrue(self.provider.warm_reranker())
        self.assertEqual(len(score.call_args.args[1]), 1)
        self.assertEqual(score.call_args.kwargs['settings'].cache_dir, '/cached/reranker')

    def test_missing_weights_stop_readiness_with_sanitized_error(self):
        settings = self.provider.RerankSettings(enabled=True)
        with patch.object(self.provider, '_model', side_effect=OSError('secret-cache-location')), \
                self.assertRaises(self.provider.RerankError) as caught:
            self.provider.warm_reranker(settings=settings)
        self.assertNotIn('secret-cache-location', str(caught.exception))

    def test_nonfinite_smoke_score_cannot_mark_model_ready(self):
        from apps.backend.tests.test_phoranker_windows import WordTokenizer

        model = Mock(tokenizer=WordTokenizer(), predict=Mock(return_value=[float('nan')]))
        segmenter = Mock(word_segment=Mock(side_effect=lambda text: [text]))
        with patch.object(self.provider, '_model', return_value=model), \
                patch.object(self.provider, '_segmenter', return_value=segmenter), \
                self.assertRaises(self.provider.RerankError):
            self.provider.warm_reranker(settings=self.provider.RerankSettings(enabled=True))

    def test_runtime_loads_only_pinned_model_from_configured_cache(self):
        constructor = Mock()
        with patch.dict('sys.modules', {'sentence_transformers': SimpleNamespace(CrossEncoder=constructor)}), \
                patch.dict(os.environ, {'PASSAGE_RERANK_CACHE_DIR': '/cached/reranker'}):
            self.provider._model(self.provider.RerankSettings.from_env())
        self.assertEqual(constructor.call_args.kwargs['cache_folder'], '/cached/reranker')
        self.assertTrue(constructor.call_args.kwargs['local_files_only'])
        self.assertEqual(constructor.call_args.kwargs['revision'], self.provider.RERANK_REVISION)

    def test_explicit_preparation_downloads_into_runtime_cache_then_verifies(self):
        download = Mock()
        segment_download = Mock()
        with patch.dict('sys.modules', {'huggingface_hub': SimpleNamespace(snapshot_download=download)}), \
                patch.dict('sys.modules', {'py_vncorenlp': SimpleNamespace(download_model=segment_download)}), \
                patch.object(self.provider.Path, 'mkdir') as mkdir, \
                patch.object(self.provider, 'warm_reranker', return_value=True) as warm, \
                patch.dict(os.environ, {'PASSAGE_RERANK_ENABLED': 'false',
                                      'PASSAGE_RERANK_CACHE_DIR': '/cached/reranker'}):
            self.provider.prepare_reranker()
        self.assertEqual(download.call_args.kwargs['repo_id'], self.provider.RERANK_MODEL)
        self.assertEqual(download.call_args.kwargs['revision'], self.provider.RERANK_REVISION)
        self.assertEqual(download.call_args.kwargs['cache_dir'], '/cached/reranker')
        mkdir.assert_called_once_with(parents=True, exist_ok=True)
        segment_download.assert_called_once_with(save_dir='/cached/reranker/vncorenlp')
        self.assertTrue(warm.call_args.kwargs['settings'].enabled)


class WebLookupDiagnosticTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.client_class = httpx.AsyncClient

    async def lookup(self, search_rows, extract_rows=(), *, error=False, names=(),
                     extract_errors=(), extract_status=200):
        def respond(request):
            if error:
                raise httpx.ConnectError('secret-upstream-url', request=request)
            rows = search_rows if request.url.path == '/search' else extract_rows
            extracting = request.url.path == '/extract'
            return httpx.Response(extract_status if extracting else 200, json={
                'results': rows, 'failed_results': extract_errors if extracting else [],
            })
        with patch.object(web.httpx, 'AsyncClient', side_effect=lambda **kw: self.client_class(
                transport=httpx.MockTransport(respond), **kw)), \
                self.assertLogs(web.log, level='INFO') as captured:
            result = await web._lookup(['PRIVATE QUESTION'], area_id='', names=names, focus='',
                domains=('vi.wikipedia.org',), api_key='PRIVATE API KEY')
        output = '\n'.join(captured.output)
        self.assertNotIn('PRIVATE', output)
        self.assertNotIn('secret-upstream-url', output)
        return result, output

    async def test_search_zero_results_has_a_distinct_reason(self):
        result, logs = await self.lookup([])
        self.assertEqual(result.status, 'not_found')
        self.assertIn('search_results=0', logs)
        self.assertIn('reason=search_empty', logs)

    async def test_search_candidates_rejected_by_url_and_subject_are_counted(self):
        result, logs = await self.lookup([
            {'url': 'https://evil.example/page', 'title': 'Tự Đức', 'content': 'Tự Đức'},
            {'url': 'https://vi.wikipedia.org/wiki/Other', 'title': 'Khác', 'content': 'Khác'},
        ], names=('Tự Đức',))
        self.assertEqual(result.status, 'not_found')
        self.assertIn('search_results=2', logs)
        self.assertIn('url_rejected=1', logs)
        self.assertIn('subject_rejected=1', logs)
        self.assertIn('reason=search_filtered', logs)

    async def test_extract_empty_and_short_body_are_distinct(self):
        url = 'https://vi.wikipedia.org/wiki/Tu_Duc'
        for rows, reason in (([], 'extract_empty'), ([{'url': url, 'raw_content': 'short'}], 'extract_filtered')):
            with self.subTest(reason=reason):
                result, logs = await self.lookup([{'url': url, 'title': 'Tự Đức', 'content': 'PRIVATE'}], rows)
                self.assertEqual(result.status, 'not_found')
                self.assertIn(f'reason={reason}', logs)
                if reason == 'extract_filtered':
                    self.assertIn('short_content=1', logs)

    async def test_no_relevant_excerpt_is_counted(self):
        url = 'https://vi.wikipedia.org/wiki/Tu_Duc'
        with patch.object(web, '_relevant_excerpt', return_value=''):
            result, logs = await self.lookup([{'url': url, 'title': 'Tự Đức', 'content': 'PRIVATE'}],
                [{'url': url, 'raw_content': 'Một đoạn nội dung đủ dài để qua kiểm tra độ dài văn bản.'}])
        self.assertEqual(result.status, 'not_found')
        self.assertIn('excerpt_empty=1', logs)

    async def test_failed_extractions_are_counted_without_exposing_upstream_errors(self):
        url = 'https://vi.wikipedia.org/wiki/Tu_Duc'
        result, logs = await self.lookup([{'url': url, 'title': 'PRIVATE', 'content': 'PRIVATE'}],
            extract_errors=[{'url': url, 'error': 'PRIVATE upstream error'}])
        self.assertEqual(result.status, 'not_found')
        self.assertIn('extract_failures=1', logs)
        self.assertIn('extract_results=0', logs)

    async def test_extract_http_failure_records_stage_without_raw_response(self):
        url = 'https://vi.wikipedia.org/wiki/Tu_Duc'
        def respond(request):
            if request.url.path == '/search':
                return httpx.Response(200, json={'results': [{'url': url, 'title': 'PRIVATE', 'content': ''}]})
            return httpx.Response(503, text='PRIVATE upstream error')
        with patch.object(web.httpx, 'AsyncClient', side_effect=lambda **kw: self.client_class(
                transport=httpx.MockTransport(respond), **kw)), \
                self.assertLogs(web.log, level='INFO') as captured, self.assertRaises(httpx.HTTPStatusError):
            await web._lookup(['PRIVATE QUESTION'], area_id='', names=(), focus='',
                domains=('vi.wikipedia.org',), api_key='PRIVATE API KEY')
        output = '\n'.join(captured.output)
        self.assertIn('reason=extract_unavailable', output)
        self.assertNotIn('PRIVATE', output)

    async def test_malformed_search_payload_is_unavailable(self):
        result, logs = await self.lookup(None)
        self.assertEqual(result.status, 'unavailable')
        self.assertIn('reason=search_unavailable', logs)

    async def test_all_request_failures_are_unavailable_not_empty_search(self):
        result, logs = await self.lookup([], error=True)
        self.assertEqual(result.status, 'unavailable')
        self.assertIn('reason=search_unavailable', logs)
        self.assertIn('search_failures=1', logs)

    async def test_accepted_excerpt_preserves_source_and_counts(self):
        url = 'https://vi.wikipedia.org/wiki/Tu_Duc'
        text = 'PRIVATE QUESTION là câu hỏi trong đoạn nguồn đủ dài để làm bằng chứng.'
        result, logs = await self.lookup([{'url': url, 'title': 'PRIVATE', 'content': text}],
            [{'url': url, 'raw_content': text}])
        self.assertEqual(result.evidence[0].url, url)
        self.assertEqual(result.evidence[0].text, text)
        self.assertIn('excerpts=1', logs)
        self.assertIn('reason=available', logs)


class WebFallbackDiagnosticTests(unittest.IsolatedAsyncioTestCase):
    async def test_grader_rejection_is_distinct_from_no_search_results(self):
        source = web.WebEvidence('WEB-a', 'Tư liệu đủ dài.', 'PRIVATE', 'https://vi.wikipedia.org/a', '')
        with patch.dict(os.environ, {'TAVILY_API_KEY': 'PRIVATE', 'WEB_RESEARCH_ENABLED': 'true'}), \
                patch.dict(web._CACHE, {}, clear=True), \
                patch.object(web, '_lookup', AsyncMock(return_value=web.ResearchResult((source,), 'available'))), \
                self.assertLogs(web.log, level='INFO') as captured:
            result = await web.research_heritage('PRIVATE QUESTION', '', (), area_id='', context='',
                focus='', generate=Mock(return_value=json.dumps({'grades': [
                    {'source_id': 'WEB-a', 'coverage': 'none'}]})),
                generation_details=lambda: SimpleNamespace(truncated=False),
                assessment=web.EvidenceAssessment('none'))
        self.assertEqual(result.status, 'not_found')
        output = '\n'.join(captured.output)
        self.assertIn('before=1 after=0 rejected=1', output)
        self.assertIn('reason=grader_rejected_all', output)
        self.assertNotIn('PRIVATE', output)

    async def test_invalid_grading_is_not_logged_as_relevance_rejection(self):
        source = web.WebEvidence('WEB-a', 'Tư liệu đủ dài.', 'PRIVATE', 'https://vi.wikipedia.org/a', '')
        with self.assertLogs(web.log, level='INFO') as captured:
            retained = await web.assess_web_evidence('PRIVATE QUESTION', (source,), area_title='',
                generate=Mock(return_value='invalid JSON PRIVATE'),
                generation_details=lambda: SimpleNamespace(truncated=False))
        self.assertEqual(retained, ())
        output = '\n'.join(captured.output)
        self.assertIn('web_evidence_assessment_failed', output)
        self.assertNotIn('grader_rejected_all', output)
        self.assertNotIn('PRIVATE', output)

    async def test_model_insufficient_fallback_counts_internal_and_web_separately(self):
        item = SimpleNamespace(id='a', text='Tự Đức có vợ.', to_source=lambda: {'passage_id': 'a'})
        repo = SimpleNamespace(search_evidence=AsyncMock(return_value=SimpleNamespace(evidence=[item])))
        generate = Mock(return_value=json.dumps({'answer_type': 'insufficient_evidence',
                                                'answer': 'Thiếu thông tin.', 'source_ids': []}))
        with patch('apps.backend.services.companion_chat.research_heritage',
                   AsyncMock(return_value=web.ResearchResult(status='not_found'))) as lookup, \
                self.assertLogs('apps.backend.services.companion_chat', level='INFO') as captured:
            result = await answer_as_companion(ChatRequest(message='Tự Đức có vợ và con không?'),
                generate, lambda: SimpleNamespace(truncated=False), repository=repo)
        self.assertEqual(result['answer_type'], 'insufficient_evidence')
        lookup.assert_awaited_once()
        self.assertEqual(generate.call_count, 2)
        self.assertEqual(generate.call_args.kwargs['retrieval_status'], 'knowledge_fallback')
        output = '\n'.join(captured.output)
        self.assertIn('reason=model_insufficient_evidence', output)
        self.assertIn('internal_evidence_count=1', output)
        self.assertIn('web_evidence_count=0', output)
