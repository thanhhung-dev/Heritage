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
