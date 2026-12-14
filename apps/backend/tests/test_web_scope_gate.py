"""Scope validation must precede public search, including caller-provided plans."""
import json
import os
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from apps.backend.api.public.chat.schemas import ChatRequest
from apps.backend.services import web_research as web
from apps.backend.services.companion_chat import answer_as_companion
from apps.backend.services.tour_chat import answer_in_area


def grade(coverage, question, *, reason=None):
    return json.dumps({'coverage': coverage, 'queries': [],
                       'resolved_question': question, 'subject_names': [],
                       'scope_reason': reason or ('unrelated_topic' if coverage == 'out_of_scope' else 'in_scope')})


class WebScopeGateTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {
            'WEB_RESEARCH_ENABLED': 'true', 'TAVILY_API_KEY': 'test',
        }))
        self.enterContext(patch.dict(web._CACHE, {}, clear=True))
        self.details = lambda: SimpleNamespace(truncated=False)

    async def research(self, question, generate, *, area='', assessment=None, force=False):
        return await web.research_heritage(question, area, (), area_id=area,
            context='', focus='', generate=generate, generation_details=self.details,
            assessment=assessment, force=force)

    async def test_off_topic_question_cannot_bypass_scope_with_a_plan_or_force(self):
        for area in ('', 'Lăng Tự Đức'):
            for supplied in (False, True):
                for force in (False, True):
                    for question in ('giá bitcoin hôm nay là gì ??',
                                     'Tìm trên web giá BTC hiện tại',
                                     'Kết quả bóng đá hôm nay?'):
                        with self.subTest(area=area, supplied=supplied, force=force, question=question):
                            generate = Mock(return_value=grade('out_of_scope', question))
                            plan = web.search_assessment(question, area_title=area) if supplied else None
                            with patch.object(web, '_lookup', AsyncMock()) as lookup:
                                result = await self.research(question, generate, area=area,
                                                             assessment=plan, force=force)
                            self.assertEqual(result.status, 'out_of_scope')
                            self.assertEqual(result.evidence, ())
                            lookup.assert_not_awaited()
                            generate.assert_called_once()
                            self.assertTrue(generate.call_args.kwargs['research_grade'])

    async def test_invalid_or_truncated_scope_assessment_stops_search(self):
        question = 'giá bitcoin hôm nay là gì ??'
        for generate, details in (
            (Mock(return_value='not json'), self.details),
            (Mock(side_effect=RuntimeError('unavailable')), self.details),
            (Mock(return_value=grade('none', question)), lambda: SimpleNamespace(truncated=True)),
        ):
            with self.subTest(generate=generate), patch.object(web, '_lookup', AsyncMock()) as lookup:
                self.details = details
                result = await self.research(question, generate, assessment=web.search_assessment(question))
            self.assertEqual(result.status, 'scope_unverified')
            lookup.assert_not_awaited()

    async def test_heritage_and_visitor_questions_still_search_the_contextual_query(self):
        for question in ('Vua Minh Mạng có mấy người con?', 'Giá vé ở đây bao nhiêu?',
                         'Ở đây mở cửa lúc nào?', 'Tôi có 45 phút, nên tham quan gì?'):
            with self.subTest(question=question):
                plan = web.search_assessment(question, area_title='Lăng Tự Đức')
                generate = Mock(return_value=grade('none', question))
                with patch.object(web, '_lookup', AsyncMock(return_value=web.ResearchResult(
                        status='not_found'))) as lookup:
                    await self.research(question, generate, area='Lăng Tự Đức', assessment=plan, force=True)
                self.assertTrue(lookup.await_count)
                self.assertEqual(lookup.call_args_list[0].args[0], list(plan.queries))

    async def test_chat_returns_refusal_without_generating_a_bitcoin_answer(self):
        for mode, strict, area in (('companion', 'false', None),
                                   ('companion', 'true', 'lang-tu-duc'),
                                   ('tour', 'false', 'lang-tu-duc'),
                                   ('tour', 'true', 'lang-tu-duc')):
            for forced in (False, True):
                question = ('Tìm trên web ' if forced else '') + 'giá bitcoin hôm nay là gì ??'
                with self.subTest(mode=mode, strict=strict, forced=forced), patch.dict(
                        os.environ, {'CHAT_REQUIRE_SOURCES': strict}):
                    repository = SimpleNamespace(search_evidence=AsyncMock(return_value=
                        SimpleNamespace(evidence=[], graph_context=[])))
                    generate = Mock(return_value=grade('out_of_scope', question))
                    request = ChatRequest(message=question, active_area_id=area)
                    with patch.object(web, '_lookup', AsyncMock()) as lookup:
                        if mode == 'tour':
                            result = await answer_in_area(request, repository, generate, self.details)
                        else:
                            result = await answer_as_companion(request, generate, self.details,
                                                               repository=repository)
                    self.assertEqual(result['answer_type'], 'out_of_scope')
                    self.assertEqual(result['sources'], [])
                    lookup.assert_not_awaited()
                    self.assertTrue(all(call.kwargs.get('research_grade')
                                        for call in generate.call_args_list))

    async def test_failed_scope_asks_for_clarification_without_model_memory(self):
        for mode in ('companion', 'tour'):
            with self.subTest(mode=mode), patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': 'true'}):
                repository = SimpleNamespace(search_evidence=AsyncMock(return_value=
                    SimpleNamespace(evidence=[], graph_context=[])))
                generate = Mock(return_value='invalid grade')
                request = ChatRequest(message='Giá Bitcoin hôm nay?', active_area_id='lang-tu-duc')
                with patch.object(web, '_lookup', AsyncMock()) as lookup:
                    if mode == 'tour':
                        result = await answer_in_area(request, repository, generate, self.details)
                    else:
                        result = await answer_as_companion(request, generate, self.details,
                                                           repository=repository)
                self.assertEqual(result['answer_type'], 'clarification')
                self.assertIn('?', result['answer'])
                self.assertNotIn('ngoài phạm vi', result['answer'])
                self.assertEqual(result['sources'], [])
                generate.assert_called_once()
                lookup.assert_not_awaited()

    async def test_late_web_fallback_also_respects_scope_result(self):
        for mode in ('companion', 'tour'):
            for coverage, expected in (('out_of_scope', 'out_of_scope'),
                                        ('invalid', 'clarification')):
                with self.subTest(mode=mode, coverage=coverage), patch.dict(
                        os.environ, {'CHAT_REQUIRE_SOURCES': 'true'}):
                    question = 'Giá Bitcoin hôm nay?'
                    passage = SimpleNamespace(id='internal', text='Giá Bitcoin chưa được xác nhận.',
                        active_area_id='lang-tu-duc', to_source=lambda: {'passage_id': 'internal'})
                    repository = SimpleNamespace(search_evidence=AsyncMock(return_value=
                        SimpleNamespace(evidence=[passage], graph_context=[])))

                    def infer(**kwargs):
                        if kwargs.get('research_grade'):
                            return grade(coverage, question) if coverage != 'invalid' else 'invalid grade'
                        return json.dumps({'answer_type': 'insufficient_evidence',
                                           'answer': 'Chưa đủ thông tin.', 'source_ids': []})

                    generate = Mock(side_effect=infer)
                    request = ChatRequest(message=question, active_area_id='lang-tu-duc')
                    with patch.object(web, '_lookup', AsyncMock()) as lookup:
                        if mode == 'tour':
                            result = await answer_in_area(request, repository, generate, self.details)
                        else:
                            result = await answer_as_companion(request, generate, self.details,
                                                               repository=repository)
                    self.assertEqual(result['answer_type'], expected)
                    self.assertEqual(result['sources'], [])
                    lookup.assert_not_awaited()
                    self.assertTrue(any(not call.kwargs.get('research_grade')
                                        for call in generate.call_args_list))

    async def test_uncertain_or_unexplained_rejection_still_searches(self):
        questions = ('Bia này do ai soạn?', 'Ông có mấy người con?',
                     'Nguyễn Công Trứ có liên quan gì đến nơi này?')
        for question in questions:
            for reason in (None, 'uncertain', 'in_scope', 'different_area'):
                for supplied in (False, True):
                    with self.subTest(question=question, reason=reason, supplied=supplied):
                        payload = {'coverage': 'out_of_scope', 'queries': [],
                                   'resolved_question': question, 'subject_names': []}
                        if reason is not None:
                            payload['scope_reason'] = reason
                        generate = Mock(return_value=json.dumps(payload))
                        plan = web.search_assessment(question, area_title='Lăng Tự Đức') if supplied else None
                        with patch.object(web, '_lookup', AsyncMock(return_value=web.ResearchResult(
                                status='not_found'))) as lookup:
                            result = await self.research(question, generate, area='Lăng Tự Đức',
                                                         assessment=plan)
                        lookup.assert_awaited_once()
                        self.assertNotEqual(result.status, 'out_of_scope')
                        self.assertEqual(lookup.call_args.args[0], list(plan.queries) if plan else [question])

    async def test_explicit_other_area_stays_outside_active_area(self):
        question = 'Giá vé Đại Nội bao nhiêu?'
        generate = Mock(return_value=grade('out_of_scope', question, reason='different_area'))
        with patch.object(web, '_lookup', AsyncMock()) as lookup:
            result = await self.research(question, generate, area='Lăng Tự Đức')
        self.assertEqual(result.status, 'out_of_scope')
        lookup.assert_not_awaited()

    async def test_uncertain_historical_scope_can_produce_a_grounded_answer_in_both_chats(self):
        question = 'Vua Tự Đức có mấy người con?'
        source = web.WebEvidence('WEB-family', 'Vua Tự Đức có ba người con nuôi.',
            'Gia đình vua Tự Đức', 'https://example.org/tu-duc', 'lang-tu-duc')
        for mode, strict in (('companion', 'false'), ('companion', 'true'),
                             ('tour', 'false'), ('tour', 'true')):
            with self.subTest(mode=mode, strict=strict), patch.dict(
                    os.environ, {'CHAT_REQUIRE_SOURCES': strict}), patch.dict(web._CACHE, {}, clear=True):
                repository = SimpleNamespace(search_evidence=AsyncMock(return_value=
                    SimpleNamespace(evidence=[], graph_context=[])))

                def infer(**kwargs):
                    if kwargs.get('web_grade_schema'):
                        return json.dumps({'grades': [{'source_id': source.id, 'coverage': 'sufficient'}]})
                    if kwargs.get('research_grade'):
                        return grade('out_of_scope', question, reason='uncertain')
                    return json.dumps({'answer_type': 'answered', 'answer': source.text,
                                       'source_ids': [source.id]})

                request = ChatRequest(message=question, active_area_id='lang-tu-duc')
                generate = Mock(side_effect=infer)
                with patch.object(web, '_lookup', AsyncMock(return_value=web.ResearchResult(
                        (source,), 'available'))) as lookup:
                    if mode == 'tour':
                        result = await answer_in_area(request, repository, generate, self.details)
                    else:
                        result = await answer_as_companion(request, generate, self.details,
                                                           repository=repository)
                lookup.assert_awaited_once()
                self.assertEqual(result['answer_type'], 'answered')
                self.assertEqual([item['passage_id'] for item in result['sources']], [source.id])

    async def test_answer_model_refusal_retries_web_instead_of_rejecting_local_history(self):
        question = 'Vua Tự Đức có mấy người con?'
        internal = SimpleNamespace(id='internal', text='Vua Tự Đức có gia đình.',
            active_area_id='lang-tu-duc', to_source=lambda: {'passage_id': 'internal'})
        source = web.WebEvidence('WEB-family', 'Vua Tự Đức có ba người con nuôi.',
            'Gia đình vua Tự Đức', 'https://example.org/tu-duc', 'lang-tu-duc')
        for mode in ('companion', 'tour'):
            for refuses_again in (False, True):
                with self.subTest(mode=mode, refuses_again=refuses_again), patch.dict(
                        os.environ, {'CHAT_REQUIRE_SOURCES': 'true'}), patch.dict(web._CACHE, {}, clear=True):
                    repository = SimpleNamespace(search_evidence=AsyncMock(return_value=
                        SimpleNamespace(evidence=[internal], graph_context=[])))

                    def infer(**kwargs):
                        if kwargs.get('web_grade_schema'):
                            items = json.loads(kwargs['context'])
                            return json.dumps({'grades': [{'source_id': item['source_id'],
                                'coverage': 'sufficient' if item['source_id'] == source.id else 'none'}
                                for item in items]})
                        if kwargs.get('research_grade'):
                            return grade('out_of_scope', question, reason='uncertain')
                        if refuses_again or source.id not in kwargs['context']:
                            return json.dumps({'answer_type': 'out_of_scope', 'answer': 'Câu này ngoài phạm vi.'})
                        return json.dumps({'answer_type': 'answered', 'answer': source.text})

                    request = ChatRequest(message=question, active_area_id='lang-tu-duc')
                    with patch.object(web, '_lookup', AsyncMock(return_value=web.ResearchResult(
                            (source,), 'available'))) as lookup:
                        if mode == 'tour':
                            result = await answer_in_area(request, repository, infer, self.details)
                        else:
                            result = await answer_as_companion(request, infer, self.details,
                                                               repository=repository)
                    lookup.assert_awaited_once()
                    self.assertEqual(result['answer_type'],
                                     'insufficient_evidence' if refuses_again else 'answered')
                    self.assertNotIn('ngoài phạm vi', result['answer'])
