"""Bounded follow-up search and source selection without external services."""
import json
import os
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from apps.backend.api.public.chat.schemas import ChatRequest
from apps.backend.services import web_research as web
from apps.backend.services.companion_chat import answer_as_companion

QUESTION = 'Lăng Tự Đức xây năm nào và giá vé bao nhiêu?'


def source(identity, text='Giá vé tham quan Lăng Tự Đức được công bố trong bảng giá chính thức.'):
    return web.WebEvidence(identity, text, 'Tư liệu', f'https://example.org/{identity}', '')


class BoundedResearchTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {'TAVILY_API_KEY': 'test', 'WEB_RESEARCH_ENABLED': 'true',
                                               'WEB_RESEARCH_DOMAINS': ''}))
        self.enterContext(patch.dict(web._CACHE, {}, clear=True))
        self.details = lambda: SimpleNamespace(truncated=False)

    async def research(self, generate, **kwargs):
        return await web.research_heritage(QUESTION, 'Lăng Tự Đức', (), area_id='', context='', focus='',
            generate=generate, generation_details=self.details,
            assessment=web.EvidenceAssessment('none', (QUESTION,), QUESTION), **kwargs)

    def generate(self, grades, *, queries=('Lăng Tự Đức bảng giá vé tham quan',), coverage='partial'):
        def respond(**kwargs):
            if kwargs.get('web_grade_schema'):
                items = json.loads(kwargs['context'])
                return json.dumps({'grades': [{'source_id': item['source_id'],
                    'coverage': grades.get(item['source_id'], 'none')} for item in items]})
            return json.dumps({'coverage': coverage, 'queries': list(queries),
                'resolved_question': QUESTION, 'subject_names': ['Lăng Tự Đức']})
        return Mock(side_effect=respond)

    async def test_empty_first_round_searches_one_new_query_then_stops(self):
        item = source('answer')
        generate = self.generate({'answer': 'sufficient'})
        with patch.object(web, '_lookup', AsyncMock(side_effect=[web.ResearchResult(status='not_found'),
                web.ResearchResult((item,), 'available')])) as lookup:
            result = await self.research(generate)
        self.assertEqual(result.evidence, (item,))
        self.assertEqual(lookup.await_count, 2)
        self.assertEqual(lookup.call_args_list[0].args[0], [QUESTION])
        self.assertEqual(lookup.call_args_list[1].args[0], ['Lăng Tự Đức bảng giá vé tham quan'])

    async def test_sufficient_first_source_skips_planning_and_second_search(self):
        item = source('answer')
        generate = self.generate({'answer': 'sufficient'})
        with patch.object(web, '_lookup', AsyncMock(return_value=web.ResearchResult((item,), 'available'))) as lookup:
            result = await self.research(generate)
        self.assertEqual(result.evidence, (item,))
        lookup.assert_awaited_once()
        generate.assert_called_once()

    async def test_partial_evidence_is_preserved_when_second_round_has_no_answer(self):
        item = source('partial', 'Lăng Tự Đức khởi công năm 1864.')
        generate = self.generate({'partial': 'partial'})
        with patch.object(web, '_lookup', AsyncMock(side_effect=[web.ResearchResult((item,), 'available'),
                web.ResearchResult(status='not_found')])) as lookup:
            result = await self.research(generate)
        self.assertEqual(result.evidence, (item,))
        self.assertEqual(lookup.await_count, 2)

    async def test_equivalent_query_is_not_searched_twice(self):
        generate = self.generate({}, queries=(QUESTION.upper(),))
        with patch.object(web, '_lookup', AsyncMock(return_value=web.ResearchResult(status='not_found'))) as lookup:
            await self.research(generate)
        lookup.assert_awaited_once()

    async def test_provider_failure_does_not_trigger_another_paid_search(self):
        generate = self.generate({})
        with patch.object(web, '_lookup', AsyncMock(return_value=web.ResearchResult(status='unavailable'))) as lookup:
            result = await self.research(generate)
        lookup.assert_awaited_once()
        generate.assert_not_called()
        self.assertEqual(result.status, 'unavailable')

    async def test_invalid_grading_does_not_trigger_another_paid_search(self):
        with patch.object(web, '_lookup', AsyncMock(return_value=web.ResearchResult(
                (source('a'),), 'available'))) as lookup:
            result = await self.research(Mock(return_value='invalid JSON'))
        lookup.assert_awaited_once()
        self.assertEqual(result.status, 'unavailable')
        self.assertEqual(result.evidence, ())

    async def test_two_empty_rounds_do_not_loop(self):
        with patch.object(web, '_lookup', AsyncMock(return_value=web.ResearchResult(status='not_found'))) as lookup:
            result = await self.research(self.generate({}))
        self.assertEqual(lookup.await_count, 2)
        self.assertEqual(result.evidence, ())

    async def test_full_web_answer_drops_unneeded_internal_passages(self):
        internal = SimpleNamespace(id='internal', text='Lăng Tự Đức khởi công năm 1864.')
        full = source('full')
        with patch.object(web, '_lookup', AsyncMock(return_value=web.ResearchResult((full,), 'available'))):
            result = await self.research(self.generate({'internal': 'partial', 'full': 'sufficient'}),
                                         internal_evidence=(internal,))
        self.assertEqual(result.evidence, (full,))
        self.assertEqual(result.internal_source_ids, ())

    async def test_complementary_sources_keep_only_supported_internal_passages(self):
        useful = SimpleNamespace(id='useful', text='Lăng Tự Đức khởi công năm 1864.')
        unrelated = SimpleNamespace(id='unrelated', text='Một câu chuyện không liên quan.')
        ticket = source('ticket')
        generate = self.generate({'useful': 'partial', 'unrelated': 'none', 'ticket': 'partial'},
                                 queries=(), coverage='sufficient')
        with patch.object(web, '_lookup', AsyncMock(return_value=web.ResearchResult((ticket,), 'available'))) as lookup:
            result = await self.research(generate, internal_evidence=(useful, unrelated))
        lookup.assert_awaited_once()
        self.assertEqual(result.internal_source_ids, ('useful',))
        self.assertEqual(result.evidence, (ticket,))


class CompanionSourceSelectionTests(unittest.IsolatedAsyncioTestCase):
    async def test_web_only_answer_does_not_mix_in_internal_context(self):
        internal = SimpleNamespace(id='internal', text='Giá vé Lăng Tự Đức trong tài liệu cũ.',
                                   to_source=lambda: {'passage_id': 'internal'})
        ticket = source('ticket')
        repository = SimpleNamespace(search_evidence=AsyncMock(return_value=SimpleNamespace(evidence=[internal])))
        # The result can carry an explicit empty selection: no local source is needed.
        result = web.ResearchResult((ticket,), 'available', internal_source_ids=())
        generate = Mock(return_value=json.dumps({'answer_type': 'answered', 'answer': 'Thông tin vé.',
                                                'source_ids': ['ticket']}))
        with patch('apps.backend.services.companion_chat.research_heritage', AsyncMock(return_value=result)):
            response = await answer_as_companion(ChatRequest(message='Giá vé Lăng Tự Đức bao nhiêu?'),
                generate, lambda: SimpleNamespace(truncated=False), repository=repository)
        self.assertNotIn('[Passage internal]', generate.call_args.kwargs['context'])
        self.assertIn('[Passage ticket]', generate.call_args.kwargs['context'])
        self.assertEqual(response['sources'][0]['passage_id'], 'ticket')
