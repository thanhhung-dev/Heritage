"""Companion mode preserves normal chat without requiring retrieval/citations."""
import asyncio
import importlib
import json
import os
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from apps.backend.common.config import chat_requires_sources
from apps.backend.ai.answering.conversation import conversation_messages
from apps.backend.api.public.chat.schemas import ChatRequest, TourReplyContext
from apps.backend.services.companion_chat import CompanionChatError, answer_as_companion
from apps.backend.services.web_research import EvidenceAssessment, ResearchResult, WebEvidence


class CompanionPolicyTests(unittest.TestCase):
    def test_default_does_not_require_sources_and_strict_mode_is_explicit(self):
        self.assertFalse(chat_requires_sources({}))
        for value in ('false', '0', 'no', 'off'):
            self.assertFalse(chat_requires_sources({'CHAT_REQUIRE_SOURCES': value}))
        for value in ('true', '1', 'yes', 'on'):
            self.assertTrue(chat_requires_sources({'CHAT_REQUIRE_SOURCES': value}))
        self.assertTrue(chat_requires_sources({'CHAT_REQUIRE_SOURCES': 'typo'}))

    def test_companion_prompt_allows_general_chat_and_keeps_both_history_roles(self):
        history = [{'role': 'user', 'content': 'Tôi đang xem nhà bia.'},
                   {'role': 'assistant', 'content': 'Bạn muốn tìm hiểu gì?'}]
        with patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': 'false'}):
            messages = conversation_messages('', 'Gợi ý cách chụp ảnh nhé', dialogue=history,
                active_area_id='lang-tu-duc', viewing_context='{"scene_title":"Bi Đình"}')
        self.assertEqual(messages[1:3], history)
        self.assertIn('kiến thức', messages[0]['content'])
        self.assertIn('Bi Đình', messages[0]['content'])
        self.assertNotIn('Chủ đề không thuộc di sản này cũng là out_of_scope', messages[0]['content'])
        self.assertNotIn('Trả lời câu hỏi hiện tại từ Passage', messages[-1]['content'])
        self.assertIn('Gợi ý cách chụp ảnh nhé', messages[-1]['content'])
        self.assertNotIn('Nguồn: (không có)', messages[-1]['content'])
        self.assertNotIn('retrieval_status:', messages[-1]['content'])

    def test_both_base_prompts_allow_plain_chat_without_an_empty_source_template(self):
        for name in ('apps.backend.core.prompt', 'apps.backend.ai.answering.prompt'):
            module = importlib.import_module(name)
            with patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': 'false'}):
                messages = module.chat_messages('', 'Giải thích đơn giản nhé')
            self.assertEqual(messages[-1]['content'], 'Giải thích đơn giản nhé')
            self.assertIn('kiến thức', messages[0]['content'])
            with patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': 'true'}):
                strict = module.chat_messages('Tư liệu', 'Ai xây?')
            self.assertIn('Nguồn: Tư liệu', strict[-1]['content'])
            self.assertNotEqual(strict[0]['content'], messages[0]['content'])

    def test_strict_prompt_remains_available(self):
        with patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': 'true'}):
            messages = conversation_messages('[Passage 42] Tư liệu', 'Ai xây?',
                active_area_id='lang-tu-duc')
        self.assertIn('Chỉ kể điều Passage nói', messages[0]['content'])
        self.assertIn('active_area_id=lang-tu-duc', messages[0]['content'])


class CompanionServiceTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': 'false'}))

    async def test_history_and_heritage_questions_need_no_citations(self):
        for question in ('Nhà bia này do ai xây?', 'Giải thích vì sao trời xanh',
                         'Dịch câu này sang tiếng Anh', 'Kể chuyện cười ngắn đi'):
            with self.subTest(question=question):
                generate = Mock(return_value=json.dumps({
                    'answer_type': 'answered', 'answer': 'Câu trả lời từ kiến thức của model.',
                    'source_ids': ['invented-source'],
                }))
                result = await answer_as_companion(ChatRequest(message=question), generate,
                    lambda: SimpleNamespace(truncated=False))
                self.assertEqual(result['answer'], 'Câu trả lời từ kiến thức của model.')
                self.assertEqual(result['answer_type'], 'conversation')
                self.assertEqual(result['sources'], [])
                self.assertEqual(result['resolution_status'], 'unverified')
                self.assertEqual(result['follow_up_questions'], [])
                self.assertEqual(generate.call_count, 1)
                self.assertEqual(generate.call_args.kwargs['context'], '')

    async def test_clarified_question_keeps_the_models_useful_uncertainty(self):
        text = 'Mình chưa rõ quy định tại đây; bạn nên hỏi nhân viên trước khi chạm vào.'
        result = await answer_as_companion(ChatRequest(message='Có được chạm tay vào nhà bia không?'),
            lambda **kwargs: json.dumps({'answer_type': 'insufficient_evidence', 'answer': text, 'source_ids': []}),
            lambda: SimpleNamespace(truncated=False))
        self.assertEqual(result['answer'], text)
        self.assertNotIn('Bạn thử hỏi rõ hơn', result['answer'])

    async def test_followup_retains_dialogue_and_server_verified_scene_without_completing_a_story(self):
        request = ChatRequest(message='Nó do ai viết?', active_area_id='lang-tu-duc', heritage_id=10,
            tour_context={'scene_id': 100}, conversation_context=[
                {'role': 'user', 'content': 'Đây là gì?'},
                {'role': 'assistant', 'content': 'Ngữ cảnh đang chọn là nhà bia.'},
            ])
        snapshot = TourReplyContext(scene_id=100, scene_key='s0', scene_title='Bi Đình',
                                    mode='scene', story_id='not-verified')
        generate = Mock(return_value=json.dumps({'answer_type': 'conversation',
                                                'answer': 'Mình sẽ giải thích thêm.', 'source_ids': []}))
        stages = []
        result = await answer_as_companion(request, generate, lambda: SimpleNamespace(truncated=False),
            reply_context=snapshot, on_status=stages.append)
        self.assertEqual([m['role'] for m in generate.call_args.kwargs['dialogue']], ['user', 'assistant'])
        self.assertIn('Bi Đình', generate.call_args.kwargs['viewing_context'])
        self.assertEqual(result['active_area_id'], 'lang-tu-duc')
        self.assertEqual(result['reply_context']['scene_id'], 100)
        self.assertIsNone(result['reply_context']['story_id'])
        self.assertEqual(stages, ['synthesizing'])

    async def test_provider_and_invalid_output_errors_are_not_factual_abstentions(self):
        for output, truncated in [('not JSON', False),
                                  (json.dumps({'answer_type': 'conversation', 'answer': 'cut', 'source_ids': []}), True),
                                  (RuntimeError('private upstream value'), False)]:
            generate = Mock(side_effect=output) if isinstance(output, Exception) else Mock(return_value=output)
            with self.subTest(output=type(output).__name__), self.assertRaises(CompanionChatError) as caught:
                await answer_as_companion(ChatRequest(message='Xin chào'), generate,
                    lambda: SimpleNamespace(truncated=truncated))
            self.assertEqual(caught.exception.status, 503)
            self.assertNotIn('private', caught.exception.detail)

    async def test_requested_languages_and_code_are_preserved(self):
        for text in ('你好', '```python\nnumbers = [1, 2]\n```'):
            with self.subTest(text=text):
                result = await answer_as_companion(ChatRequest(message='Dịch hoặc viết mã theo yêu cầu'),
                    lambda **kwargs: json.dumps({'answer_type': 'conversation', 'answer': text, 'source_ids': []}),
                    lambda: SimpleNamespace(truncated=False))
                self.assertEqual(result['answer'], text)

    async def test_cancellation_is_not_converted_into_a_model_error(self):
        generate = Mock(side_effect=asyncio.CancelledError())
        with self.assertRaises(asyncio.CancelledError):
            await answer_as_companion(ChatRequest(message='Xin chào'), generate,
                                      lambda: SimpleNamespace(truncated=False))

    async def test_empty_message_is_rejected_before_generation(self):
        generate = Mock()
        with self.assertRaises(CompanionChatError) as caught:
            await answer_as_companion(ChatRequest(message='  '), generate,
                                      lambda: SimpleNamespace(truncated=False))
        self.assertEqual(caught.exception.status, 400)
        generate.assert_not_called()


class CompanionFollowUpTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.request = ChatRequest(message='Đây là cái gì?', active_area_id='lang-tu-duc',
            heritage_id=10, tour_context={'scene_id': 100, 'mode': 'standard', 'highlight_id': 5},
            recent_suggestions=['Ai viết văn bia tại Lăng Tự Đức?'])
        self.snapshot = TourReplyContext(scene_id=100, scene_key='s0', scene_title='Bi Đình',
            mode='standard', highlight_id=5, highlight_title='Nhà bia', passage_links={'42': {}})
        self.evidence = WebEvidence('42',
            'Bi Đình ở Lăng Tự Đức là nhà bia, lưu giữ văn bia Khiêm Cung Ký.',
            'Bi Đình', 'https://vi.wikipedia.org/wiki/Lang_Tu_Duc', 'lang-tu-duc')
        self.repository = SimpleNamespace(search_evidence=AsyncMock(return_value=SimpleNamespace(
            evidence=[self.evidence, WebEvidence('foreign', 'Tư liệu khu khác.', 'Khu khác',
                'https://vi.wikipedia.org/wiki/Other', 'lang-minh-mang')],
        )))
        self.details = lambda: SimpleNamespace(truncated=False)
        self.answer = 'Đây là Bi Đình ở Lăng Tự Đức.'
        self.question = 'Văn bia tại Lăng Tự Đức ghi lại những nội dung gì?'
        self.enterContext(patch('apps.backend.services.companion_chat.assess_evidence',
            AsyncMock(return_value=EvidenceAssessment('sufficient'))))

    async def test_grounded_tour_answer_offers_only_supported_new_same_area_questions(self):
        valid = {'question': self.question, 'topic': 'nội dung văn bia', 'source_ids': ['42'],
                 'relevance': 3, 'novelty': 3, 'answered': False, 'answerable': True}
        other = {**valid, 'question': 'Nhà bia tại Lăng Tự Đức dùng vật liệu gì?', 'topic': 'vật liệu'}
        for invalid, reason in (
            ({**other, 'source_ids': ['invented']}, 'unknown_source'),
            ({**other, 'source_ids': ['foreign']}, 'unknown_source'),
            ({**other, 'question': 'Văn bia ở Lăng Minh Mạng khác Lăng Tự Đức thế nào?'}, 'other_area'),
            ({**other, 'question': self.request.recent_suggestions[0]}, 'repeated_question'),
            ({**other, 'answered': True}, 'already_answered'),
            ({**other, 'answerable': False}, 'unanswerable'),
            ({**other, 'relevance': 1}, 'low_relevance'),
            ({**other, 'novelty': 1}, 'low_novelty'),
            ({**other, 'question': 'Nhà bia dùng vật liệu gì?'}, 'missing_area'),
            ({**other, 'question': 'Lăng Tự Đức https://private.test'}, 'unsafe_output'),
        ):
            def generate(**kwargs):
                if 'follow_up_schema' in kwargs:
                    return json.dumps({'intent': 'explore', 'candidates': [invalid, valid]})
                return json.dumps({'answer_type': 'answered', 'answer': self.answer,
                                   'source_ids': ['42'], 'follow_up_questions': ['Gợi ý chưa kiểm tra']})

            with self.subTest(invalid=invalid):
                with self.assertLogs('apps.backend.services', level='INFO') as logs:
                    result = await answer_as_companion(self.request, generate, self.details,
                        reply_context=self.snapshot, repository=self.repository)
                self.assertEqual(result['follow_up_questions'], [self.question])
                self.assertEqual(result['sources'], [self.evidence.to_source()])
                self.assertEqual(result['answer_type'], 'answered')
                self.assertIn(self.answer, result['answer'])
                diagnostic = '\n'.join(logs.output)
                self.assertIn(f'"{reason}": 1', diagnostic)
                self.assertIn('candidate_count=2 selected_count=1', diagnostic)
                self.assertIn('companion_follow_up_started', diagnostic)
                self.assertIn('companion_follow_up_completed selected_count=1', diagnostic)
                for private in (self.request.message, self.evidence.text, self.question, 'https://private.test'):
                    self.assertNotIn(private, diagnostic)

    async def test_optional_planner_failure_keeps_the_cited_answer(self):
        for failure in (TimeoutError(), RuntimeError('private provider error'), 'invalid JSON'):
            def generate(**kwargs):
                if 'follow_up_schema' in kwargs:
                    if isinstance(failure, Exception):
                        raise failure
                    return failure
                return json.dumps({'answer_type': 'answered', 'answer': self.answer, 'source_ids': ['42']})

            with self.subTest(failure=type(failure).__name__):
                result = await answer_as_companion(self.request, generate, self.details,
                    reply_context=self.snapshot, repository=self.repository)
                self.assertEqual(result['follow_up_questions'], [])
                self.assertEqual(result['sources'], [self.evidence.to_source()])
                self.assertIn(self.answer, result['answer'])

    async def test_no_remaining_budget_returns_the_answer_without_suggestions(self):
        def generate(**kwargs):
            if 'follow_up_schema' in kwargs:
                return json.dumps({'intent': 'explore', 'candidates': [{
                    'question': self.question, 'topic': 'văn bia', 'source_ids': ['42'],
                    'relevance': 3, 'novelty': 3, 'answered': False, 'answerable': True,
                }]})
            return json.dumps({'answer_type': 'answered', 'answer': self.answer, 'source_ids': ['42']})

        with patch('apps.backend.services.companion_chat.chat_timeout_seconds', return_value=1), \
                self.assertLogs('apps.backend.services', level='INFO') as logs:
            result = await answer_as_companion(self.request, generate, self.details,
                reply_context=self.snapshot, repository=self.repository)
        self.assertEqual(result['follow_up_questions'], [])
        self.assertEqual(result['sources'], [self.evidence.to_source()])
        self.assertIn(self.answer, result['answer'])
        self.assertIn('reason=budget_exhausted', '\n'.join(logs.output))

    async def test_missing_evidence_does_not_offer_model_invented_questions(self):
        self.repository.search_evidence.return_value.evidence = []
        with patch('apps.backend.services.companion_chat.research_heritage',
                   AsyncMock(return_value=ResearchResult())), \
                self.assertLogs('apps.backend.services', level='INFO') as logs:
            result = await answer_as_companion(self.request,
                lambda **kwargs: json.dumps({'answer_type': 'answered', 'answer': self.answer,
                    'source_ids': ['invented'], 'follow_up_questions': [self.question]}),
                self.details, reply_context=self.snapshot, repository=self.repository)
        self.assertEqual(result['answer_type'], 'insufficient_evidence')
        self.assertEqual(result['follow_up_questions'], [])
        self.assertEqual(result['sources'], [])
        self.assertIn('companion_follow_up_skipped reason=insufficient_evidence', '\n'.join(logs.output))

    async def test_invalid_answer_citation_is_still_rejected(self):
        with self.assertRaises(CompanionChatError) as caught:
            await answer_as_companion(self.request,
                lambda **kwargs: json.dumps({'answer_type': 'answered', 'answer': self.answer,
                    'source_ids': ['invented'], 'follow_up_questions': [self.question]}),
                self.details, reply_context=self.snapshot, repository=self.repository)
        self.assertEqual(caught.exception.status, 503)


class CompanionAdapterTests(unittest.IsolatedAsyncioTestCase):
    async def test_both_routers_skip_retrieval_in_default_mode_for_scoped_and_standalone_chat(self):
        from prometheus_client import REGISTRY
        for name in ('apps.backend.api.chat', 'apps.backend.api.public.chat.router'):
            for area in (None, 'lang-tu-duc'):
                with self.subTest(module=name, area=area), patch.object(REGISTRY, 'register'):
                    api = importlib.import_module(name)
                    repository = SimpleNamespace(search_evidence=AsyncMock(side_effect=AssertionError('No retrieval')))
                    with patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': 'false'}), \
                         patch.object(api, 'validated_tour_context', AsyncMock(return_value=None)), \
                         patch.object(api, 'generate_response', return_value=json.dumps({
                             'answer_type': 'conversation', 'answer': 'Mình có thể giúp bạn.', 'source_ids': [],
                         })), patch.object(api, 'get_generation_details', return_value=SimpleNamespace(truncated=False)):
                        response = await api._chat(ChatRequest(message='Nói chuyện khác một chút nhé', active_area_id=area), repository)
                    self.assertEqual(response.answer_type, 'conversation')
                    self.assertEqual(response.sources, [])
                    repository.search_evidence.assert_not_awaited()
