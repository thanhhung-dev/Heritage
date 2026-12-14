"""Tour facts fail closed; current visitor facts need question-specific evidence."""
import json
import os
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, Mock, patch

from apps.backend.api.public.chat.schemas import ChatRequest, TourReplyContext
from apps.backend.services.companion_chat import answer_as_companion
from apps.backend.services.passages import PassageEvidence
from apps.backend.services.web_research import ResearchResult, WebEvidence


class CompanionEvidencePolicyTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {
            'CHAT_REQUIRE_SOURCES': 'false', 'WEB_RESEARCH_ENABLED': 'false',
        }))
        self.snapshot = TourReplyContext(scene_id=1, scene_key='s0', scene_title='Khiêm Lăng', mode='scene')
        self.details = lambda: SimpleNamespace(truncated=False)
        self.web = self.enterContext(patch('apps.backend.services.companion_chat.research_heritage',
                                         AsyncMock(return_value=ResearchResult())))

    def request(self, question, **kwargs):
        return ChatRequest(message=question, active_area_id='lang-tu-duc', **kwargs)

    async def answer(self, request, generate, items=(), *, details=None, repository=None):
        repository = repository or SimpleNamespace(search_evidence=AsyncMock(
            return_value=SimpleNamespace(evidence=list(items))))
        return await answer_as_companion(request, generate, details or self.details,
            repository=repository, reply_context=self.snapshot)

    async def test_new_question_never_replays_history_when_retrieval_is_empty_or_broken(self):
        history = [{'role': 'user', 'content': 'đây là cái gì ??'},
                   {'role': 'assistant', 'content': 'Bạn đang đứng trước một lăng mộ cổ.'}]
        for question in ('tổng quan về địa điểm này', 'tôi hỏi là tổng quan về địa điểm này'):
            for broken in (False, True):
                with self.subTest(question=question, broken=broken):
                    generate = Mock(side_effect=AssertionError('No model-memory answer is permitted'))
                    repository = SimpleNamespace(search_evidence=AsyncMock(
                        side_effect=RuntimeError('search unavailable') if broken else None,
                        return_value=SimpleNamespace(evidence=[])))
                    result = await self.answer(self.request(question, conversation_context=history),
                                               generate, repository=repository)
                    self.assertEqual(result['answer_type'], 'insufficient_evidence')
                    self.assertEqual(result['sources'], [])
                    self.assertNotIn(history[-1]['content'], result['answer'])
                    generate.assert_not_called()

    async def test_model_cannot_bypass_tour_sources_by_labelling_facts_conversation(self):
        item = PassageEvidence('overview', 'Lăng Tự Đức có Khiêm Cung và khu lăng mộ.',
                               active_area_id='lang-tu-duc')
        generate = Mock(return_value=json.dumps({
            'answer_type': 'conversation', 'answer': 'Lăng Tự Đức ở miền Bắc.',
        }))
        result = await self.answer(self.request('Tổng quan về địa điểm này'), generate, [item])
        self.assertEqual(result['answer_type'], 'insufficient_evidence')
        self.assertNotIn('miền Bắc', result['answer'])
        generate.assert_called_once()
        self.assertNotEqual(generate.call_args.kwargs['retrieval_status'], 'knowledge_fallback')

    async def test_sources_trimmed_out_of_prompt_cannot_ground_the_answer(self):
        item = PassageEvidence('overview', 'Lăng Tự Đức có Khiêm Cung.', active_area_id='lang-tu-duc')
        generate = Mock(return_value=json.dumps({'answer_type': 'answered', 'answer': 'Lăng có Khiêm Cung.'}))
        result = await self.answer(self.request('Tổng quan về địa điểm này'), generate, [item],
            details=lambda: SimpleNamespace(truncated=False, prompt_passage_ids=()))
        self.assertEqual(result['answer_type'], 'insufficient_evidence')
        self.assertEqual(result['sources'], [])
        generate.assert_called_once()

    async def test_grounded_new_overview_uses_current_request_without_old_assistant_answer(self):
        old = 'Bạn đang đứng trước một lăng mộ cổ.'
        item = PassageEvidence('overview', 'Khiêm Cung được xây năm 1864; quần thể có điện và khu mộ.',
                               active_area_id='lang-tu-duc')
        generate = Mock(return_value=json.dumps({
            'answer_type': 'answered', 'answer': 'Quần thể có khu điện và khu mộ.',
        }))
        result = await self.answer(self.request('tổng quan về địa điểm này', conversation_context=[
            {'role': 'user', 'content': 'đây là cái gì ??'}, {'role': 'assistant', 'content': old},
        ]), generate, [item])
        self.assertEqual(result['answer_type'], 'answered')
        self.assertEqual(generate.call_args.kwargs['question'], 'tổng quan về địa điểm này')
        self.assertEqual(generate.call_args.kwargs['dialogue'], [])
        self.assertNotIn(old, generate.call_args.kwargs['context'])
        self.assertEqual([source['passage_id'] for source in result['sources']], ['overview'])

    async def test_ticket_and_hours_queries_reject_repair_history_even_when_web_is_disabled(self):
        repair = PassageEvidence('repair', 'Khiêm Cung sửa đồ thờ năm 1896.', active_area_id='lang-tu-duc')
        for question in ('gia ve noi day', 'giá vé ở nơi đây', 'ở đây mở từ mấy h tới mấy h',
                         'Lăng xây năm nào và giá vé hôm nay bao nhiêu?'):
            with self.subTest(question=question):
                generate = Mock(return_value=json.dumps({
                    'coverage': 'none', 'queries': [question], 'resolved_question': question,
                    'subject_names': ['Lăng Tự Đức'],
                }))
                result = await self.answer(self.request(question), generate, [repair])
                self.assertEqual(result['answer_type'], 'insufficient_evidence')
                self.assertNotIn('1896', result['answer'])
                self.assertEqual(result['sources'], [])
                self.assertTrue(generate.call_args.kwargs['research_grade'])
                self.assertTrue(all(call.kwargs.get('research_grade') for call in generate.call_args_list))

    async def test_sufficient_ticket_evidence_does_not_require_a_web_request(self):
        ticket = PassageEvidence('ticket', 'Nguồn thử nghiệm: vé lẻ người lớn tại Lăng Tự Đức là 100 đồng.',
                                 active_area_id='lang-tu-duc')
        def generate(**kwargs):
            if kwargs.get('research_grade'):
                grade_request = json.loads(kwargs['question'])
                self.assertRegex(grade_request['as_of'], r'^\d{4}-\d{2}-\d{2}$')
                return json.dumps({'coverage': 'sufficient', 'queries': [],
                                   'resolved_question': 'Giá vé Lăng Tự Đức bao nhiêu?', 'subject_names': []})
            return json.dumps({'answer_type': 'answered', 'answer': 'Trong nguồn thử nghiệm, vé là 100 đồng.'})
        model = Mock(side_effect=generate)
        result = await self.answer(self.request('gia ve noi day'), model, [ticket])
        self.assertEqual(result['answer_type'], 'answered')
        self.assertEqual([source['passage_id'] for source in result['sources']], ['ticket'])
        self.assertEqual(model.call_count, 2)  # One source check, then one answer.
        self.web.assert_not_awaited()

    async def test_web_ticket_evidence_replaces_rejected_history_before_answering(self):
        repair = PassageEvidence('repair', 'Khiêm Cung sửa đồ thờ năm 1896.', active_area_id='lang-tu-duc')
        ticket = WebEvidence('WEB-ticket', 'Nguồn thử nghiệm: giá vé người lớn Lăng Tự Đức là 100 đồng.',
                             'Thông báo thử nghiệm', 'https://example.test/ticket', 'lang-tu-duc')
        self.web.return_value = ResearchResult((ticket,), 'available', internal_source_ids=())
        def generate(**kwargs):
            if kwargs.get('research_grade'):
                return json.dumps({'coverage': 'sufficient' if 'WEB-ticket' in kwargs['context'] else 'none',
                    'queries': [], 'resolved_question': 'Giá vé Lăng Tự Đức bao nhiêu?', 'subject_names': []})
            self.assertIn('[Passage WEB-ticket]', kwargs['context'])
            self.assertNotIn('[Passage repair]', kwargs['context'])
            return json.dumps({'answer_type': 'answered', 'answer': 'Trong nguồn thử nghiệm, vé là 100 đồng.'})
        result = await self.answer(self.request('giá vé ở nơi đây'), Mock(side_effect=generate), [repair])
        self.assertEqual(result['answer_type'], 'answered')
        self.assertEqual([source['passage_id'] for source in result['sources']], ['WEB-ticket'])
        self.assertIn('Nguồn web bổ sung', result['answer'])

    async def test_invalid_visitor_assessment_fails_closed(self):
        item = PassageEvidence('hours', 'Thông báo giờ mở cửa.', active_area_id='lang-tu-duc')
        model = Mock(return_value='not JSON')
        result = await self.answer(self.request('ở đây mở từ mấy h tới mấy h'), model, [item])
        self.assertEqual(result['answer_type'], 'insufficient_evidence')
        self.assertEqual(result['sources'], [])
        self.assertTrue(all(call.kwargs.get('research_grade') for call in model.call_args_list))

    async def test_ordinary_chat_and_explicit_code_requests_still_work_without_sources(self):
        model = Mock(return_value=json.dumps({'answer_type': 'conversation', 'answer': 'print(1)'}))
        result = await self.answer(self.request('Viết code Python in số 1'), model)
        self.assertEqual(result['answer'], 'print(1)')
        self.assertEqual(result['answer_type'], 'conversation')
        self.web.assert_not_awaited()

    async def test_social_turn_with_history_does_not_need_rewrite_or_retrieval(self):
        model = Mock(return_value=json.dumps({'answer_type': 'conversation', 'answer': 'Rất vui được giúp bạn.'}))
        repository = SimpleNamespace(search_evidence=AsyncMock(side_effect=AssertionError('No retrieval')))
        result = await self.answer(self.request('Cảm ơn', conversation_context=[
            {'role': 'user', 'content': 'Đây là gì?'}, {'role': 'assistant', 'content': 'Đó là nhà bia.'},
        ]), model, repository=repository)
        self.assertEqual(result['answer_type'], 'conversation')
        model.assert_called_once()
        self.assertFalse(model.call_args.kwargs.get('rewrite'))
        repository.search_evidence.assert_not_awaited()

    async def test_absent_repository_does_not_turn_scoped_facts_into_general_chat(self):
        model = Mock(side_effect=AssertionError('No unsupported generation'))
        result = await answer_as_companion(self.request('Tổng quan về địa điểm này'), model,
                                          self.details, reply_context=self.snapshot)
        self.assertEqual(result['answer_type'], 'insufficient_evidence')
        model.assert_not_called()


if __name__ == '__main__':
    unittest.main()
