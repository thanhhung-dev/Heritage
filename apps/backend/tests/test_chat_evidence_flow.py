"""Source adequacy, not citation failures or topical overlap, controls web fallback."""
import json
import os
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from apps.backend.api.public.chat.schemas import ChatRequest
from apps.backend.services.companion_chat import CompanionChatError, answer_as_companion
from apps.backend.services.web_research import ResearchResult, WebEvidence


class EvidenceFlowTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': 'false',
            'WEB_RESEARCH_ENABLED': 'true', 'TAVILY_API_KEY': 'test-key'}))
        from apps.backend.services.web_research import _CACHE
        self.enterContext(patch.dict(_CACHE, {}, clear=True))
        self.events = []
        self.internal_coverage = 'none'
        self.combined_coverage = 'sufficient'
        self.answer_source = 'WEB-fixture'
        self.internal = SimpleNamespace(id='42', text='Tài liệu chỉ giới thiệu kiến trúc lăng Tự Đức.',
            to_source=lambda: {'passage_id': '42', 'doc': 'Tư liệu nội bộ'})
        self.web = WebEvidence('WEB-fixture', 'Tài liệu mới có thông tin về chính thất của vua Tự Đức.',
                              'Tư liệu gia đình', 'https://vi.wikipedia.org/wiki/fixture', '')
        async def retrieve(*args, **kwargs):
            self.events.append('rag')
            return SimpleNamespace(evidence=[self.internal])
        async def lookup(*args, **kwargs):
            self.events.append('web')
            return ResearchResult((self.web,), 'available')
        def generate(**kwargs):
            if kwargs.get('web_grade_schema'):
                self.events.append('assess_web')
                return json.dumps({'grades': [{'source_id': self.web.id, 'coverage': self.combined_coverage}]})
            if kwargs.get('research_grade'):
                raise AssertionError('coverage grade must not run before the answer')
            self.events.append('answer')
            has_web = 'WEB-fixture' in kwargs.get('context', '')
            if not has_web and self.internal_coverage != 'sufficient':
                return json.dumps({'answer_type': 'insufficient_evidence', 'answer': 'Nguồn nội bộ chưa đủ.',
                                   'source_ids': []})
            return json.dumps({'answer_type': 'answered', 'answer': 'Câu trả lời từ nguồn đã chọn.',
                               'source_ids': [self.answer_source]})
        self.repository = SimpleNamespace(search_evidence=AsyncMock(side_effect=retrieve))
        self.generate = Mock(side_effect=generate)
        self.lookup = self.enterContext(patch('apps.backend.services.web_research._lookup', AsyncMock(side_effect=lookup)))
        self.details = lambda: SimpleNamespace(truncated=False)

    async def answer(self):
        return await answer_as_companion(ChatRequest(message='Vợ vua Tự Đức là ai?'),
            self.generate, self.details, repository=self.repository)

    async def test_insufficient_internal_answer_searches_web_then_regenerates(self):
        result = await self.answer()
        self.assertEqual(self.events, ['rag', 'answer', 'web', 'assess_web', 'answer'])
        self.assertEqual(result['sources'][0]['source_type'], 'web')

    async def test_sufficient_rag_answers_without_web(self):
        self.internal_coverage = 'sufficient'
        self.answer_source = '42'
        result = await self.answer()
        self.assertEqual(self.events, ['rag', 'answer'])
        self.lookup.assert_not_awaited()
        self.assertEqual(result['sources'][0]['passage_id'], '42')

    async def test_sufficient_answer_skips_web_even_when_research_is_disabled(self):
        self.internal_coverage = 'sufficient'
        self.answer_source = '42'
        with patch.dict(os.environ, {'WEB_RESEARCH_ENABLED': 'false'}):
            result = await self.answer()
        self.assertEqual(self.events, ['rag', 'answer'])
        self.assertEqual(result['answer_type'], 'answered')

    async def test_rejected_web_excerpt_does_not_become_an_answer(self):
        self.combined_coverage = 'none'
        result = await self.answer()
        self.assertEqual(self.events, ['rag', 'answer', 'web', 'assess_web'])
        self.assertEqual(result['answer_type'], 'insufficient_evidence')
        self.assertEqual(result['sources'], [])
        self.assertNotIn('đã tìm được tài liệu', result['answer'].lower())

    async def test_disabled_web_does_not_turn_an_insufficient_answer_into_facts(self):
        with patch.dict(os.environ, {'WEB_RESEARCH_ENABLED': 'false'}):
            result = await self.answer()
        self.assertEqual(self.events, ['rag', 'answer'])
        self.assertEqual(result['answer_type'], 'insufficient_evidence')
        self.assertIn('web', result['answer'].lower())

    async def test_insufficient_answer_searches_with_the_question_not_a_grader(self):
        self.internal_coverage = 'partial'
        result = await self.answer()
        self.assertEqual(self.events, ['rag', 'answer', 'web', 'assess_web', 'answer'])
        self.assertIn('Vợ vua Tự Đức', self.lookup.call_args.args[0][0])
        self.assertEqual(result['answer_type'], 'answered')

    async def test_partial_web_grade_can_support_the_second_answer(self):
        self.combined_coverage = 'partial'
        result = await self.answer()
        self.assertEqual(self.events.count('answer'), 2)
        self.assertEqual(result['sources'][0]['passage_id'], 'WEB-fixture')

    async def test_legacy_citation_is_ignored_and_prompt_source_is_returned(self):
        self.internal_coverage = 'sufficient'
        self.answer_source = 'invented'
        result = await self.answer()
        self.assertEqual(result['answer_type'], 'answered')
        self.assertEqual([s['passage_id'] for s in result['sources']], ['42'])
        self.assertEqual(self.events, ['rag', 'answer'])
        self.lookup.assert_not_awaited()

    async def test_invalid_web_grade_does_not_publish_the_excerpt(self):
        def generate(**kwargs):
            if kwargs.get('web_grade_schema'):
                self.events.append('assess_web')
                return 'invalid JSON'
            self.events.append('answer')
            return json.dumps({'answer_type': 'insufficient_evidence', 'answer': 'Thiếu nguồn.', 'source_ids': []})
        self.generate.side_effect = generate
        result = await self.answer()
        self.assertEqual(result['answer_type'], 'insufficient_evidence')
        self.assertEqual(self.events, ['rag', 'answer', 'web', 'assess_web'])
        self.assertNotIn('WEB-fixture', result['answer'])


class EvidenceAssessmentTests(unittest.IsolatedAsyncioTestCase):
    async def test_research_assesses_primary_and_residual_together_before_web(self):
        from apps.backend.services.web_research import research_heritage, _CACHE
        contexts = []

        def generate(**kwargs):
            contexts.append(kwargs['context'])
            complete = '1864' in kwargs['context'] and '1867' in kwargs['context']
            return json.dumps({'coverage': 'sufficient' if complete else 'partial', 'queries': []})

        with (patch.dict(os.environ, {'WEB_RESEARCH_ENABLED': 'true', 'TAVILY_API_KEY': 'test-key'}),
              patch.dict(_CACHE, {}, clear=True),
              patch('apps.backend.services.web_research._lookup',
                    AsyncMock(return_value=ResearchResult(status='not_found'))) as lookup):
            result = await research_heritage('Lăng xây từ năm nào đến năm nào?', '', (), area_id='',
                context='[Passage start]\nLăng khởi công năm 1864.',
                residual_context='[Passage end]\nLăng hoàn thành năm 1867.', focus='',
                generate=generate, generation_details=lambda: SimpleNamespace(truncated=False))
        self.assertEqual(result.status, 'not_needed')
        lookup.assert_not_awaited()
        self.assertEqual(len(contexts), 1)
        self.assertIn('1864', contexts[0])
        self.assertIn('1867', contexts[0])

    async def test_empty_context_requires_no_model_call(self):
        from apps.backend.services.web_research import assess_evidence
        generate = Mock()
        result = await assess_evidence('Ai?', context='', generate=generate,
                                      generation_details=lambda: SimpleNamespace(truncated=False))
        self.assertEqual(result.coverage, 'none')
        generate.assert_not_called()

    async def test_invalid_or_truncated_grades_are_not_missing_evidence(self):
        from apps.backend.services.web_research import assess_evidence
        for raw,truncated in [('not JSON',False), (json.dumps({'coverage':'sufficient','queries':[]}),True),
                              (json.dumps({'coverage':'guess','queries':[]}),False),
                              (json.dumps({'coverage':'none','queries':[None]}),False)]:
            with self.subTest(raw=raw,truncated=truncated):
                result = await assess_evidence('Ai?', context='Tư liệu.', generate=lambda **kw: raw,
                    generation_details=lambda: SimpleNamespace(truncated=truncated))
            self.assertEqual(result.coverage,'unknown')

    async def test_missing_information_queries_are_bounded_and_deduplicated(self):
        from apps.backend.services.web_research import assess_evidence
        result = await assess_evidence('Câu hỏi gồm nhiều ý?',context='Tư liệu trả lời một ý.',
            generate=lambda **kw: json.dumps({'coverage':'partial','queries':['  ý hai ','ý hai','ý ba','ý bốn','ý năm']}),
            generation_details=lambda: SimpleNamespace(truncated=False))
        self.assertEqual(result.coverage,'partial')
        self.assertEqual(result.queries,('ý hai','ý ba','ý bốn'))

    async def test_assessment_cancellation_propagates(self):
        import asyncio
        from apps.backend.services.web_research import assess_evidence
        with self.assertRaises(asyncio.CancelledError):
            await assess_evidence('Ai?', context='Tư liệu.', generate=Mock(side_effect=asyncio.CancelledError()),
                                  generation_details=lambda: SimpleNamespace(truncated=False))


class WebBatchAssessmentTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        from apps.backend.services.web_research import _CACHE
        self.enterContext(patch.dict(_CACHE, {}, clear=True))
        self.enterContext(patch.dict(os.environ, {'WEB_RESEARCH_ENABLED': 'true', 'TAVILY_API_KEY': 'test-key'}))
        self.web = tuple(WebEvidence(f'WEB-{i}', text, 'Tư liệu', f'https://vi.wikipedia.org/wiki/{i}', '')
                         for i, text in enumerate(('Tự Đức mất năm 1883.', 'Minh Mạng mất năm 1841.',
                                                  'Tự Đức là vua triều Nguyễn.')))
        self.lookup = self.enterContext(patch('apps.backend.services.web_research._lookup',
            AsyncMock(return_value=ResearchResult(self.web, 'available'))))

    async def research(self, raw, *, truncated=False):
        from apps.backend.services.web_research import EvidenceAssessment, research_heritage
        return await research_heritage('Tự Đức mất năm nào và thuộc triều đại nào?', '', (),
            area_id='', context='', focus='', assessment=EvidenceAssessment('none'),
            generate=lambda **kwargs: raw,
            generation_details=lambda: SimpleNamespace(truncated=truncated))

    async def test_batch_keeps_only_supported_sources_by_id_not_result_order(self):
        result = await self.research(json.dumps({'grades': [
            {'source_id': 'WEB-2', 'coverage': 'partial'},
            {'source_id': 'WEB-0', 'coverage': 'sufficient'},
            {'source_id': 'WEB-1', 'coverage': 'none'},
        ]}))
        self.assertEqual(result.evidence, (self.web[0], self.web[2]))
        self.assertEqual(result.status, 'available')

    async def test_invalid_incomplete_or_truncated_batch_cannot_release_sources(self):
        valid = [{'source_id': item.id, 'coverage': 'sufficient'} for item in self.web]
        cases = [
            ('not JSON', False),
            (json.dumps({'grades': valid}), True),
            (json.dumps({'grades': valid[:-1]}), False),
            (json.dumps({'grades': [valid[0], valid[0], valid[2]]}), False),
            (json.dumps({'grades': [*valid[:2], {'source_id': 'invented', 'coverage': 'sufficient'}]}), False),
            (json.dumps({'grades': [*valid[:2], {'source_id': 'WEB-2', 'coverage': 'guess'}]}), False),
        ]
        for raw, truncated in cases:
            with self.subTest(raw=raw, truncated=truncated):
                result = await self.research(raw, truncated=truncated)
                self.assertEqual(result.evidence, ())
                self.assertEqual(result.status, 'not_found')
