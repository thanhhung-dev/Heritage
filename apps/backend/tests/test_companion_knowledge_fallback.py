"""Companion chat remains helpful after retrieval without inventing citations."""
import json
import os
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from apps.backend.ai.answering.conversation import conversation_messages
from apps.backend.api.public.chat.schemas import (
    ChatRequest,
    ChatResponse,
    TourReplyContext,
)
from apps.backend.services.companion_chat import CompanionChatError, answer_as_companion
from apps.backend.services.web_research import ResearchResult


def output(text, kind='conversation', sources=()):
    return json.dumps({'answer_type': kind, 'answer': text, 'source_ids': list(sources)})


class CompanionKnowledgeFallbackTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': 'false'}))
        self.repository = SimpleNamespace(search_evidence=AsyncMock(
            return_value=SimpleNamespace(evidence=[])))
        self.details = lambda: SimpleNamespace(truncated=False)

    async def test_empty_search_generates_helpful_unverified_answer_for_each_web_status(self):
        for status in ('not_found', 'unavailable', 'disabled'):
            with self.subTest(status=status):
                generate = Mock(return_value=output('Lăng là nơi an táng, đồng thời tưởng niệm người đã mất.'))
                with patch('apps.backend.services.companion_chat.research_heritage',
                           AsyncMock(return_value=ResearchResult(status=status))) as web:
                    result = await answer_as_companion(ChatRequest(message='Lăng là gì?'), generate,
                        self.details, repository=self.repository)
                generate.assert_called_once()
                web.assert_awaited_once()
                self.assertEqual(generate.call_args.kwargs['retrieval_status'], 'knowledge_fallback')
                self.assertEqual(generate.call_args.kwargs['context'], '')
                self.assertEqual(result['answer'], 'Lăng là nơi an táng, đồng thời tưởng niệm người đã mất.')
                response = ChatResponse(**result)
                self.assertFalse(response.abstained)
                self.assertEqual(response.answer_type, 'conversation')
                self.assertEqual(response.resolution_status, 'unverified')
                self.assertEqual(response.sources, [])

    async def test_insufficient_grounded_answer_gets_one_fallback_after_web_not_found(self):
        self.repository.search_evidence.return_value.evidence = [SimpleNamespace(
            id='a', text='Lăng là công trình tưởng niệm.', to_source=lambda: {'passage_id': 'a'})]
        generate = Mock(side_effect=[
            output('Thiếu thông tin về kiến trúc.', 'insufficient_evidence'),
            output('Nhìn chung, kiến trúc lăng kết hợp công năng an táng và tưởng niệm.'),
        ])
        with patch('apps.backend.services.companion_chat.research_heritage',
                   AsyncMock(return_value=ResearchResult(status='not_found'))) as web:
            result = await answer_as_companion(ChatRequest(message='Kiến trúc lăng có công năng gì?'),
                generate, self.details, repository=self.repository)
        self.assertEqual(generate.call_count, 2)
        web.assert_awaited_once()
        self.assertEqual(generate.call_args.kwargs['context'], '')
        self.assertEqual(result['answer_type'], 'conversation')
        self.assertIn('Nhìn chung', result['answer'])

    async def test_fallback_never_publishes_model_invented_source_ids(self):
        generate = Mock(return_value=output('Lăng là một dạng công trình tưởng niệm.', 'answered', ['fake']))
        with patch('apps.backend.services.companion_chat.research_heritage',
                   AsyncMock(return_value=ResearchResult(status='not_found'))):
            result = await answer_as_companion(ChatRequest(message='Lăng là gì?'), generate,
                self.details, repository=self.repository)
        self.assertEqual(result['sources'], [])
        self.assertEqual(result['answer_type'], 'conversation')
        self.assertEqual(result['resolution_status'], 'unverified')

    async def test_ticket_question_keeps_verified_area_without_model_memory_fallback(self):
        snapshot = TourReplyContext(scene_id=1, scene_key='s0', scene_title='Bi Đình', mode='standard')
        text = 'Bạn muốn hỏi vé vào riêng Lăng Tự Đức hay vé kết hợp nhiều điểm?'
        generate = Mock(return_value=output(text, 'insufficient_evidence'))
        with patch('apps.backend.services.companion_chat.research_heritage',
                   AsyncMock(return_value=ResearchResult(status='not_found'))):
            result = await answer_as_companion(ChatRequest(message='Giá vé ở đây bao nhiêu?',
                active_area_id='lang-tu-duc'), generate, self.details,
                repository=self.repository, reply_context=snapshot)
        generate.assert_not_called()
        self.assertEqual(result['active_area_id'], 'lang-tu-duc')
        self.assertEqual(result['reply_context']['scene_id'], snapshot.scene_id)
        self.assertNotEqual(result['answer'], text)
        self.assertEqual(result['sources'], [])
        self.assertEqual(result['answer_type'], 'insufficient_evidence')

    async def test_fallback_generation_errors_are_technical_errors_without_retries(self):
        for generate, details in (
            (Mock(return_value='invalid JSON'), self.details),
            (Mock(return_value=output('Nội dung bị cắt')), lambda: SimpleNamespace(truncated=True)),
            (Mock(side_effect=RuntimeError('PRIVATE')), self.details),
        ):
            with self.subTest(generate=generate):
                with patch('apps.backend.services.companion_chat.research_heritage',
                        AsyncMock(return_value=ResearchResult(status='not_found'))), \
                        self.assertRaises(CompanionChatError) as error:
                    await answer_as_companion(ChatRequest(message='Lăng là gì?'), generate,
                        details, repository=self.repository)
                self.assertEqual(error.exception.status, 503)
                self.assertNotIn('PRIVATE', error.exception.detail)
                generate.assert_called_once()

    async def test_direct_strict_service_call_does_not_enable_model_only_fallback(self):
        generate = Mock(return_value=output('Nội dung không có nguồn.'))
        with patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': 'true'}), \
                patch('apps.backend.services.companion_chat.research_heritage',
                      AsyncMock(return_value=ResearchResult(status='not_found'))):
            result = await answer_as_companion(ChatRequest(message='Lăng là gì?'), generate,
                self.details, repository=self.repository)
        generate.assert_not_called()
        self.assertEqual(result['answer_type'], 'insufficient_evidence')
        self.assertEqual(result['sources'], [])


class CompanionKnowledgeFallbackPromptTests(unittest.TestCase):
    def test_fallback_prompt_allows_general_knowledge_and_requires_empty_citations(self):
        with patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': 'false'}):
            messages = conversation_messages('', 'Lăng là gì?', 'knowledge_fallback')
        system = messages[0]['content']
        self.assertIn('kiến thức tổng quát', system)
        self.assertNotIn("source_ids", system)
        self.assertIn('giá vé', system)
        self.assertIn('quan hệ lịch sử', system)
        self.assertIn('Không lặp lại câu báo thiếu nguồn', system)

    def test_strict_policy_cannot_be_overridden_by_fallback_status(self):
        with patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': 'true'}):
            messages = conversation_messages('', 'Lăng là gì?', 'knowledge_fallback',
                                             active_area_id='lang-tu-duc')
        self.assertIn('Chỉ trả answered khi Passage hỗ trợ', messages[0]['content'])
        self.assertNotIn('Không lặp lại câu báo thiếu nguồn', messages[0]['content'])

    def test_supplied_evidence_still_uses_grounded_prompt(self):
        with patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': 'false'}):
            messages = conversation_messages('[Passage a]\nTư liệu.', 'Lăng là gì?', 'knowledge_fallback')
        self.assertIn('NGUYÊN TẮC TRẢ LỜI', messages[0]['content'])
        self.assertNotIn('Không lặp lại câu báo thiếu nguồn', messages[0]['content'])
