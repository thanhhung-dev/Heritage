"""Visitor facts use internal evidence first; advice also requests web research."""
import json
import os
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from apps.backend.ai.answering.conversation import conversation_messages
from apps.backend.api.public.chat.schemas import ChatRequest
from apps.backend.services.companion_chat import answer_as_companion
from apps.backend.services.tour_chat import answer_in_area
from apps.backend.services.web_research import ResearchResult, WebEvidence


class ChatLatencyRoutingTests(unittest.IsolatedAsyncioTestCase):
    async def answer(self, mode, request, repository, generate, *, reply_context=None):
        details = lambda: SimpleNamespace(truncated=False)
        if mode == 'tour':
            return await answer_in_area(request, repository, generate, details, reply_context=reply_context)
        return await answer_as_companion(request, generate, details, repository=repository, reply_context=reply_context)

    async def test_advice_uses_rag_and_web_before_one_answer_in_both_policies(self):
        for mode in ('companion', 'tour'):
            for strict in ('false', 'true'):
                with self.subTest(mode=mode, strict=strict), patch.dict(
                        os.environ, {'CHAT_REQUIRE_SOURCES': strict}):
                    events = []
                    internal = SimpleNamespace(id='visit', active_area_id='lang-tu-duc',
                        text='Lăng Tự Đức có Bi Đình và điện Hòa Khiêm.',
                        to_source=lambda: {'passage_id': 'visit', 'source_type': 'internal'})

                    async def retrieve(*args, **kwargs):
                        events.append('rag')
                        return SimpleNamespace(evidence=[internal], graph_context=[])

                    web = WebEvidence('WEB-visit', 'Thông tin tham quan Lăng Tự Đức và Bi Đình.',
                        'Thông báo thử nghiệm', 'https://example.test/visit', 'lang-tu-duc')

                    async def research(*args, **kwargs):
                        events.append('web')
                        self.assertTrue(kwargs['force'])
                        return ResearchResult((web,), 'available')

                    def generate(**kwargs):
                        events.append('answer')
                        self.assertIn('[Passage visit]', kwargs['context'])
                        self.assertIn('[Passage WEB-visit]', kwargs['context'])
                        self.assertEqual(kwargs['retrieval_status'], 'available')
                        return json.dumps({'answer_type': 'answered',
                            'answer': 'Bạn có thể ưu tiên Bi Đình trong 45 phút. Bạn thích tìm hiểu điều gì?'})

                    repository = SimpleNamespace(search_evidence=AsyncMock(side_effect=retrieve))
                    generate_mock = Mock(side_effect=generate)
                    with (patch('apps.backend.services.companion_chat.research_heritage', AsyncMock(side_effect=research)),
                          patch('apps.backend.services.tour_chat.research_heritage', AsyncMock(side_effect=research))):
                        result = await self.answer(mode, ChatRequest(
                            message='Tôi có 45 phút tham quan, nên ưu tiên xem gì?',
                            active_area_id='lang-tu-duc'), repository, generate_mock)
                    repository.search_evidence.assert_awaited_once()
                    generate_mock.assert_called_once()
                    self.assertEqual(events, ['rag', 'web', 'answer'])
                    self.assertEqual(result['answer_type'], 'answered')
                    self.assertEqual({s['passage_id'] for s in result['sources']}, {'visit', 'WEB-visit'})

    async def test_ticket_price_uses_internal_evidence_without_web(self):
        for mode in ('companion', 'tour'):
            for strict in ('false', 'true'):
                with self.subTest(mode=mode, strict=strict), patch.dict(
                        os.environ, {'CHAT_REQUIRE_SOURCES': strict}):
                    ticket = SimpleNamespace(
                        id='ticket', active_area_id='cung-an-dinh',
                        text='Vé lẻ Cung An Định: người lớn 50.000 đồng.',
                        to_source=lambda: {'passage_id': 'ticket', 'source_type': 'internal'},
                    )
                    repository = SimpleNamespace(search_evidence=AsyncMock(return_value=
                        SimpleNamespace(evidence=[ticket], graph_context=[])))
                    def infer(**kwargs):
                        if kwargs.get('research_grade'):
                            return json.dumps({'coverage': 'sufficient', 'queries': [],
                                               'resolved_question': '', 'subject_names': []})
                        return json.dumps({'answer_type': 'answered',
                            'answer': 'Giá vé lẻ cho người lớn là 50.000 đồng.', 'source_ids': ['ticket']})
                    generate = Mock(side_effect=infer)
                    with (patch('apps.backend.services.companion_chat.research_heritage', AsyncMock()) as companion_web,
                          patch('apps.backend.services.tour_chat.research_heritage', AsyncMock()) as tour_web):
                        result = await self.answer(mode, ChatRequest(
                            message='Giá vé ở nơi đây của Cung An Định bao nhiêu?',
                            active_area_id='cung-an-dinh'), repository, generate)
                    repository.search_evidence.assert_awaited_once()
                    answer_calls = [call for call in generate.call_args_list if not call.kwargs.get('research_grade')]
                    self.assertEqual(len(answer_calls), 1)
                    self.assertEqual(generate.call_count, 2 if mode == 'companion' or strict == 'false' else 1)
                    companion_web.assert_not_awaited()
                    tour_web.assert_not_awaited()
                    self.assertEqual(result['answer_type'], 'answered')
                    self.assertEqual([source['passage_id'] for source in result['sources']], ['ticket'])

    async def test_current_information_falls_back_to_web_when_internal_rag_is_empty(self):
        for mode in ('companion', 'tour'):
            for strict in ('false', 'true'):
                with self.subTest(mode=mode, strict=strict), patch.dict(
                        os.environ, {'CHAT_REQUIRE_SOURCES': strict}):
                    events = []

                    async def retrieve(*args, **kwargs):
                        events.append('rag')
                        return SimpleNamespace(evidence=[], graph_context=[])

                    repository = SimpleNamespace(search_evidence=AsyncMock(side_effect=retrieve))
                    web = WebEvidence('WEB-hours', 'Lăng Tự Đức mở cửa đến 17 giờ hôm nay.',
                        'Thông báo thử nghiệm', 'https://example.test/hours', 'lang-tu-duc')

                    async def research(*args, **kwargs):
                        events.append('web')
                        return ResearchResult((web,), 'available')

                    def generate(**kwargs):
                        if kwargs.get('research_grade'):
                            return json.dumps({'coverage': 'sufficient', 'queries': [],
                                               'resolved_question': '', 'subject_names': []})
                        events.append('answer')
                        self.assertIn('[Passage WEB-hours]', kwargs['context'])
                        return json.dumps({'answer_type': 'answered',
                            'answer': 'Hôm nay mở cửa đến 17 giờ. Bạn định đến lúc nào?'})

                    with (patch('apps.backend.services.companion_chat.research_heritage', AsyncMock(side_effect=research)),
                          patch('apps.backend.services.tour_chat.research_heritage', AsyncMock(side_effect=research))):
                        result = await self.answer(mode, ChatRequest(
                            message='Hôm nay mở cửa đến mấy giờ?', active_area_id='lang-tu-duc'),
                            repository, generate)
                    repository.search_evidence.assert_awaited_once()
                    self.assertEqual(events, ['rag', 'web', 'answer'])
                    self.assertEqual(result['sources'][0]['source_type'], 'web')

    async def test_advice_still_retrieves_both_when_it_also_asks_for_hours(self):
        for mode in ('companion', 'tour'):
            with self.subTest(mode=mode), patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': 'true'}):
                internal = SimpleNamespace(id='visit', active_area_id='lang-tu-duc',
                    text='Lăng Tự Đức có Bi Đình.',
                    to_source=lambda: {'passage_id': 'visit', 'source_type': 'internal'})
                repository = SimpleNamespace(search_evidence=AsyncMock(return_value=
                    SimpleNamespace(evidence=[internal], graph_context=[])))
                web = WebEvidence('WEB-visit', 'Lăng Tự Đức mở cửa đến 17 giờ hôm nay.',
                    'Thông báo thử nghiệm', 'https://example.test/visit', 'lang-tu-duc')
                def infer(**kwargs):
                    if kwargs.get('research_grade'):
                        return json.dumps({'coverage': 'sufficient', 'queries': [],
                                           'resolved_question': '', 'subject_names': []})
                    return json.dumps({'answer_type': 'answered',
                        'answer': 'Bạn có thể ưu tiên Bi Đình. Hôm nay mở đến 17 giờ. Bạn định đến lúc nào?'})
                generate = Mock(side_effect=infer)
                with (patch('apps.backend.services.companion_chat.research_heritage',
                            AsyncMock(return_value=ResearchResult((web,), 'available'))) as companion_web,
                      patch('apps.backend.services.tour_chat.research_heritage',
                            AsyncMock(return_value=ResearchResult((web,), 'available'))) as tour_web):
                    await self.answer(mode, ChatRequest(
                        message='Nên xem gì và hôm nay mở cửa đến mấy giờ?', active_area_id='lang-tu-duc'),
                        repository, generate)
                repository.search_evidence.assert_awaited_once()
                self.assertEqual(companion_web.await_count + tour_web.await_count, 1)
                self.assertEqual(sum(not call.kwargs.get('research_grade')
                                     for call in generate.call_args_list), 1)

    async def test_unavailable_web_does_not_skip_rag_or_publish_web_sources(self):
        for mode in ('companion', 'tour'):
            with self.subTest(mode=mode), patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': 'true'}):
                internal = SimpleNamespace(id='visit', active_area_id='lang-tu-duc',
                    text='Lăng Tự Đức có Bi Đình.',
                    to_source=lambda: {'passage_id': 'visit', 'source_type': 'internal'})
                repository = SimpleNamespace(search_evidence=AsyncMock(return_value=
                    SimpleNamespace(evidence=[internal], graph_context=[])))
                generate = Mock(return_value=json.dumps({'answer_type': 'answered',
                    'answer': 'Bạn có thể ưu tiên Bi Đình. Bạn thích tìm hiểu điều gì?'}))
                with (patch('apps.backend.services.companion_chat.research_heritage',
                            AsyncMock(return_value=ResearchResult(status='unavailable'))) as companion_web,
                      patch('apps.backend.services.tour_chat.research_heritage',
                            AsyncMock(return_value=ResearchResult(status='unavailable'))) as tour_web):
                    result = await self.answer(mode, ChatRequest(
                        message='Tôi có 45 phút, nên xem gì?', active_area_id='lang-tu-duc'),
                        repository, generate)
                repository.search_evidence.assert_awaited_once()
                self.assertEqual(companion_web.await_count + tour_web.await_count, 1)
                self.assertEqual([s['passage_id'] for s in result['sources']], ['visit'])

    async def test_mixed_question_prefers_internal_rag_and_falls_back_to_web_when_insufficient(self):
        for mode in ('companion', 'tour'):
            with self.subTest(mode=mode), patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': 'true'}):
                events = []
                internal = SimpleNamespace(id='history', active_area_id='lang-tu-duc',
                    text='Lăng Tự Đức khởi công năm 1864.',
                    to_source=lambda: {'passage_id': 'history', 'source_type': 'internal'})

                async def retrieve(*args, **kwargs):
                    events.append('rag')
                    return SimpleNamespace(evidence=[internal], graph_context=[])

                web = WebEvidence('WEB-ticket', 'Thông báo giá vé tham quan Lăng Tự Đức.',
                    'Thông báo thử nghiệm', 'https://example.test/ticket', 'lang-tu-duc')

                async def research(*args, **kwargs):
                    events.append('web')
                    return ResearchResult((web,), 'available')

                def generate(**kwargs):
                    if kwargs.get('research_grade'):
                        return json.dumps({'coverage': 'sufficient' if 'WEB-ticket' in kwargs['context'] else 'partial',
                                           'queries': [], 'resolved_question': '', 'subject_names': []})
                    events.append('answer')
                    if 'WEB-ticket' not in kwargs.get('context', ''):
                        return json.dumps({'answer_type': 'insufficient_evidence',
                            'answer': 'Thiếu thông tin giá vé hiện tại.'})
                    return json.dumps({'answer_type': 'answered',
                        'answer': 'Lăng khởi công năm 1864; giá vé cần xem thông báo. Bạn đi vào ngày nào?'})

                repository = SimpleNamespace(search_evidence=AsyncMock(side_effect=retrieve))
                with (patch('apps.backend.services.companion_chat.research_heritage', AsyncMock(side_effect=research)),
                      patch('apps.backend.services.tour_chat.research_heritage', AsyncMock(side_effect=research))):
                    await self.answer(mode, ChatRequest(
                        message='Lăng Tự Đức có lịch sử thế nào và giá vé hôm nay bao nhiêu?',
                        active_area_id='lang-tu-duc'), repository, generate)
                self.assertEqual(events, ['rag', 'web', 'answer'] if mode == 'companion'
                                 else ['rag', 'answer', 'web', 'answer'])

    async def test_narrow_scene_rag_widens_to_area_before_tavily(self):
        from apps.backend.api.public.chat.schemas import TourReplyContext
        reply_ctx = TourReplyContext(
            scene_id=10, scene_key='s1', scene_title='Khải Tường Lâu', mode='scene',
        )
        for mode in ('companion', 'tour'):
            with self.subTest(mode=mode), patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': 'true'}):
                events = []
                scene_doc = SimpleNamespace(
                    id='scene-doc', active_area_id='cung-an-dinh',
                    text='Khải Tường Lâu là công trình chính gồm ba tầng.',
                    to_source=lambda: {
                        'passage_id': 'scene-doc',
                        'active_area_id': 'cung-an-dinh',
                        'source_type': 'internal',
                    },
                )
                area_doc = SimpleNamespace(
                    id='ticket-cung-an-dinh', active_area_id='cung-an-dinh',
                    text='Vé lẻ Cung An Định: người lớn 50.000 đồng, trẻ em miễn phí.',
                    to_source=lambda: {
                        'passage_id': 'ticket-cung-an-dinh',
                        'active_area_id': 'cung-an-dinh',
                        'source_type': 'internal',
                    },
                )

                async def retrieve(query, **kwargs):
                    if 'Khải Tường Lâu' in query:
                        events.append('rag_narrow')
                        return SimpleNamespace(evidence=[scene_doc], graph_context=[])
                    events.append('rag_area')
                    return SimpleNamespace(evidence=[area_doc], graph_context=[])

                async def research(*args, **kwargs):
                    events.append('web')
                    return ResearchResult(status='disabled')

                def generate(**kwargs):
                    if kwargs.get('research_grade'):
                        return json.dumps({'coverage': 'sufficient' if '50.000' in kwargs['context'] else 'none',
                                           'queries': [], 'resolved_question': '', 'subject_names': []})
                    events.append('answer')
                    if '50.000' not in kwargs.get('context', ''):
                        return json.dumps({
                            'answer_type': 'insufficient_evidence',
                            'answer': 'Tài liệu cảnh hiện tại không nêu giá vé.',
                        })
                    return json.dumps({
                        'answer_type': 'answered',
                        'answer': 'Giá vé lẻ Cung An Định là 50.000 đồng cho người lớn và miễn phí cho trẻ em.',
                    })

                repository = SimpleNamespace(search_evidence=AsyncMock(side_effect=retrieve))
                req = ChatRequest(
                    message='giá vé ở đây bao nhiêu ??',
                    active_area_id='cung-an-dinh',
                    heritage_id=1,
                    tour_context={'scene_id': 10, 'mode': 'scene'},
                )
                with (patch('apps.backend.services.companion_chat.research_heritage', AsyncMock(side_effect=research)),
                      patch('apps.backend.services.tour_chat.research_heritage', AsyncMock(side_effect=research))):
                    result = await self.answer(mode, req, repository, generate, reply_context=reply_ctx)
                self.assertEqual(events, ['rag_area', 'answer'] if mode == 'companion'
                                 else ['rag_narrow', 'answer', 'rag_area', 'answer'])
                self.assertEqual(result['answer_type'], 'answered')
                self.assertEqual([s['passage_id'] for s in result['sources']], ['ticket-cung-an-dinh'])

    async def test_selected_point_never_widens_to_unreviewed_area_passages(self):
        from apps.backend.api.public.chat.schemas import TourReplyContext
        reply_ctx = TourReplyContext(
            scene_id=10, scene_key='s1', scene_title='Khải Tường Lâu', mode='free',
            highlight_id=11, highlight_title='Khải Tường Lâu',
            passage_links={'linked-scene': {}},
        )
        linked = SimpleNamespace(
            id='linked-scene', active_area_id='cung-an-dinh',
            text='Khải Tường Lâu là công trình chính của cung.',
            to_source=lambda: {'passage_id': 'linked-scene', 'source_type': 'internal'},
        )
        ticket = SimpleNamespace(
            id='unlinked-ticket', active_area_id='cung-an-dinh',
            text='Vé lẻ Cung An Định: người lớn 50.000 đồng.',
            to_source=lambda: {'passage_id': 'unlinked-ticket', 'source_type': 'internal'},
        )
        for mode in ('companion', 'tour'):
            with self.subTest(mode=mode), patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': 'true'}):
                async def retrieve(*args, **kwargs):
                    if 'passage_links' in kwargs:
                        return SimpleNamespace(evidence=[linked], graph_context=[])
                    return SimpleNamespace(evidence=[ticket], graph_context=[])

                repository = SimpleNamespace(search_evidence=AsyncMock(side_effect=retrieve))
                generate = Mock(return_value=json.dumps({
                    'answer_type': 'insufficient_evidence', 'answer': 'Nguồn của điểm không có giá vé.',
                }))
                request = ChatRequest(
                    message='Giá vé ở đây bao nhiêu?', active_area_id='cung-an-dinh',
                    heritage_id=1, tour_context={'scene_id': 10, 'mode': 'free', 'highlight_id': 11},
                )
                with (patch('apps.backend.services.companion_chat.research_heritage',
                            AsyncMock(return_value=ResearchResult(status='disabled'))),
                      patch('apps.backend.services.tour_chat.research_heritage',
                            AsyncMock(return_value=ResearchResult(status='disabled')))):
                    result = await self.answer(mode, request, repository, generate, reply_context=reply_ctx)
                repository.search_evidence.assert_awaited_once()
                self.assertEqual(result['answer_type'], 'insufficient_evidence')
                self.assertEqual(result['sources'], [])

    async def test_missing_historical_fact_still_searches_after_insufficient_evidence(self):
        for mode in ('companion', 'tour'):
            with self.subTest(mode=mode), patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': 'true'}):
                events = []
                internal = SimpleNamespace(id='history', active_area_id='lang-tu-duc',
                    text='Lăng Tự Đức có bia Khiêm Cung Ký. Văn bia do vua Tự Đức soạn.',
                    to_source=lambda: {'passage_id': 'history', 'source_type': 'internal'})

                async def retrieve(*args, **kwargs):
                    events.append('rag')
                    return SimpleNamespace(evidence=[internal], graph_context=[])

                web = WebEvidence('WEB-carver', 'Nguồn thử nghiệm xác nhận người trực tiếp khắc bia.',
                    'Nguồn thử nghiệm', 'https://example.test/carver', 'lang-tu-duc')

                async def research(*args, **kwargs):
                    events.append('web')
                    return ResearchResult((web,), 'available')

                def generate(**kwargs):
                    events.append('answer')
                    if 'WEB-carver' not in kwargs['context']:
                        return json.dumps({'answer_type': 'insufficient_evidence',
                            'answer': 'Chưa xác nhận người khắc bia.'})
                    return json.dumps({'answer_type': 'answered',
                        'answer': 'Nguồn mới đề cập người khắc bia. Bạn muốn tìm hiểu cách khắc không?'})

                repository = SimpleNamespace(search_evidence=AsyncMock(side_effect=retrieve))
                with (patch('apps.backend.services.companion_chat.research_heritage', AsyncMock(side_effect=research)),
                      patch('apps.backend.services.tour_chat.research_heritage', AsyncMock(side_effect=research))):
                    result = await self.answer(mode, ChatRequest(
                        message='Ai trực tiếp khắc bia Khiêm Cung Ký ở Lăng Tự Đức?',
                        active_area_id='lang-tu-duc'), repository, generate)
                self.assertEqual(events, ['rag', 'answer', 'web', 'answer'])
                self.assertEqual(result['answer_type'], 'answered')

    def test_advice_with_evidence_uses_grounded_prompt_and_preserves_scope(self):
        with patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': 'true'}):
            messages = conversation_messages('[Passage visit]\nLăng Tự Đức có Bi Đình.',
                'Nên xem gì?', 'available', active_area_id='lang-tu-duc')
        system = messages[0]['content']
        self.assertIn('Phạm vi do máy chủ ấn định: Lăng Tự Đức', system)
        self.assertIn('NGUYÊN TẮC TRẢ LỜI', system)
        self.assertNotIn('lời khuyên chưa được xác minh bằng nguồn', system)


if __name__ == '__main__':
    unittest.main()
