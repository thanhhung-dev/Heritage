"""Companion mode preserves normal chat without requiring retrieval/citations."""
import asyncio
import importlib
import json
import os
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from apps.backend.shared.common.config import chat_requires_sources
from apps.backend.ai.answering.conversation import conversation_messages
from apps.backend.api.public.chat.schemas import ChatRequest, TourReplyContext
from apps.backend.services.companion_chat import CompanionChatError, answer_as_companion
from apps.backend.services.web_research import EvidenceAssessment, ResearchResult, WebEvidence


class CompanionWebContextTests(unittest.IsolatedAsyncioTestCase):
    async def test_first_turn_and_skipped_rewrite_keep_area_in_web_query(self):
        snapshot = TourReplyContext(scene_id=100, scene_key='s0', scene_title='Bi Đình',
            mode='standard', highlight_id=5, highlight_title='Bia Khiêm Cung Ký')
        for history in ([], [{'role': 'user', 'content': 'Đây là gì?'},
                             {'role': 'assistant', 'content': 'Đây là nhà bia.'}]):
            with self.subTest(history=bool(history)):
                generate = Mock(return_value=json.dumps({'answer_type': 'insufficient_evidence',
                    'answer': 'Mình chưa xác nhận được giá vé hiện tại của Lăng Tự Đức. '
                              'Bạn nên kiểm tra bảng giá chính thức trước khi mua vé.', 'source_ids': []}))
                repository = SimpleNamespace(search_evidence=AsyncMock(
                    return_value=SimpleNamespace(evidence=[])))
                request = ChatRequest(message='Giá vé ở đây bao nhiêu tiền?',
                    active_area_id='lang-tu-duc', conversation_context=history)
                with patch('apps.backend.services.companion_chat.research_heritage',
                           AsyncMock(return_value=ResearchResult(status='not_found'))) as research:
                    result = await answer_as_companion(request, generate,
                        lambda: SimpleNamespace(truncated=False),
                        repository=repository, reply_context=snapshot)
                assessment = research.call_args.kwargs['assessment']
                self.assertIn('Lăng Tự Đức', assessment.queries[0])
                self.assertNotIn('Bia Khiêm Cung Ký', assessment.queries[0])
                self.assertEqual(assessment.resolved_question, assessment.queries[0])
                generate.assert_not_called()
                self.assertEqual(result['answer_type'], 'insufficient_evidence')

    async def test_client_scene_hint_is_not_used_as_verified_web_context(self):
        request = ChatRequest(message='Cảnh này có gì?', active_area_id='lang-tu-duc',
                              scene_context={'title': 'Cảnh chưa xác thực'})
        repository = SimpleNamespace(search_evidence=AsyncMock(
            return_value=SimpleNamespace(evidence=[])))
        with patch('apps.backend.services.companion_chat.research_heritage',
                   AsyncMock(return_value=ResearchResult(status='not_found'))) as research:
            await answer_as_companion(request, Mock(return_value=json.dumps({
                'answer_type': 'conversation', 'answer': 'Bạn đang xem cảnh nào?', 'source_ids': []})),
                                      lambda: SimpleNamespace(truncated=False),
                                      repository=repository)
        self.assertNotIn('Cảnh chưa xác thực', research.call_args.kwargs['assessment'].queries[0])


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
        for name in ('apps.backend.ai.answering.grounded_prompt', 'apps.backend.ai.answering.prompt'):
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
        generate = Mock(side_effect=[
            json.dumps({'decision': 'resolved', 'standalone_question': 'Nhà bia do ai viết?',
                        'context_refs': [{'source': 'turn_1', 'quote': 'nhà bia'}], 'clarification_question': ''}),
            json.dumps({'answer_type': 'conversation', 'answer': 'Mình sẽ giải thích thêm.', 'source_ids': []}),
        ])
        stages = []
        result = await answer_as_companion(request, generate, lambda: SimpleNamespace(truncated=False),
            reply_context=snapshot, on_status=stages.append)
        self.assertEqual([m['role'] for m in generate.call_args.kwargs['dialogue']], ['user', 'assistant'])
        self.assertIn('Bi Đình', generate.call_args.kwargs['viewing_context'])
        self.assertEqual(result['active_area_id'], 'lang-tu-duc')
        self.assertEqual(result['reply_context']['scene_id'], 100)
        self.assertIsNone(result['reply_context']['story_id'])
        self.assertEqual(stages, [])
        self.assertEqual(result['answer_type'], 'insufficient_evidence')
        generate.assert_called_once()  # Resolve the subject; never generate unsupported facts.

    async def test_provider_and_invalid_output_errors_are_not_factual_abstentions(self):
        for output, truncated in [('not JSON', False),
                                  (json.dumps({'answer_type': 'conversation', 'answer': 'cut', 'source_ids': []}), True),
                                  (RuntimeError('private upstream value'), False)]:
            generate = Mock(side_effect=output) if isinstance(output, Exception) else Mock(return_value=output)
            with self.subTest(output=type(output).__name__), self.assertRaises(CompanionChatError) as caught:
                await answer_as_companion(ChatRequest(message='Vua Tự Đức mất năm nào?'), generate,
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
            await answer_as_companion(ChatRequest(message='Vua Tự Đức mất năm nào?'), generate,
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

    async def test_object_followup_resolves_before_search_in_both_modes(self):
        from apps.backend.services.passages import PassageEvidence, PassageSearch, RetrievalQuery
        from apps.backend.services.tour_chat import answer_in_area

        request = ChatRequest(message='Nó được làm bằng chất liệu gì?', active_area_id='lang-tu-duc',
            conversation_context=[{'role': 'user', 'content': 'Hiện vật vừa nói tên gì?'},
                                  {'role': 'assistant', 'content': 'Đó là Bình sen.'}])
        item = PassageEvidence('material', 'Bình sen được làm bằng đồng.', active_area_id='lang-tu-duc')

        async def search(question, **kwargs):
            return PassageSearch(RetrievalQuery(question), [item] if 'Bình sen' in question else [])

        def generate(**kwargs):
            if kwargs.get('rewrite'):
                return json.dumps({'decision': 'resolved', 'standalone_question': 'Bình sen được làm bằng chất liệu gì?',
                    'context_refs': [{'source': 'turn_1', 'quote': 'Bình sen'}], 'clarification_question': ''})
            return json.dumps({'answer_type': 'answered', 'answer': 'Bình sen được làm bằng đồng.',
                               'source_ids': ['material']})

        for strict in (False, True):
            with self.subTest(strict=strict), patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': str(strict).lower(),
                                                                      'WEB_RESEARCH_ENABLED': 'false'}):
                result = await answer_in_area(request, SimpleNamespace(search_evidence=search), generate, self.details)
                self.assertEqual(result['answer_type'], 'answered')
                self.assertEqual(result['answer'], 'Bình sen được làm bằng đồng.')
                self.assertEqual(result['sources'], [item.to_source()])

    async def test_unambiguous_recall_does_not_require_a_regex_cue_or_evidence(self):
        from apps.backend.services.tour_chat import answer_in_area

        request = ChatRequest(message='Tóm tắt hai lượt trao đổi ngay trước tin này.', active_area_id='lang-tu-duc',
            conversation_context=[{'role': 'user', 'content': 'Hiện vật tên gì?'},
                                  {'role': 'assistant', 'content': 'Đó là Bình sen.'}])
        def generate(**kwargs):
            if kwargs.get('rewrite'):
                return json.dumps({'decision': 'recall', 'standalone_question': '',
                                   'context_refs': [], 'clarification_question': ''})
            text = kwargs['dialogue'][-1]['content'] if kwargs.get('dialogue') else 'Không nhớ.'
            return json.dumps({'answer_type': 'conversation', 'answer': text, 'source_ids': []})

        for strict in (False, True):
            with self.subTest(strict=strict), patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': str(strict).lower(),
                                                                      'WEB_RESEARCH_ENABLED': 'false'}):
                repository = SimpleNamespace(search_evidence=AsyncMock(side_effect=AssertionError('Recall has no source lookup')))
                result = await answer_in_area(request, repository, generate, self.details)
                self.assertEqual(result['answer'], 'Đó là Bình sen.')
                self.assertEqual(result['answer_type'], 'conversation')
                self.assertEqual(result['sources'], [])

    async def test_invalid_resolution_is_a_technical_error_not_a_missing_evidence_answer(self):
        request = ChatRequest(message='Ngôi chùa đó xây dựng năm nào?', conversation_context=[
            {'role': 'user', 'content': 'Hai ngôi chùa này có tên gì?'},
            {'role': 'assistant', 'content': 'Chùa Một Cột và Chùa Thiên Mụ.'}])
        outputs = ['not JSON', json.dumps({'decision': 'resolved', 'standalone_question': 'Một nơi xây năm nào?',
            'context_refs': [{'source': 'turn_99', 'quote': 'Một nơi'}], 'clarification_question': ''})]
        for output in outputs:
            with self.subTest(output=output), self.assertRaises(CompanionChatError) as caught:
                await answer_as_companion(request, lambda **kwargs: output, self.details,
                    repository=SimpleNamespace(search_evidence=AsyncMock(return_value=SimpleNamespace(evidence=[]))))
            self.assertEqual(caught.exception.status, 503)
            self.assertNotIn('turn_99', caught.exception.detail)

    async def test_scene_deictic_followup_uses_verified_scene_and_distinguishes_llm_http_errors(self):
        import httpx
        from apps.backend.services.passages import PassageEvidence

        scene_item = PassageEvidence('bi-dinh', 'Bi Đình tại Khiêm Lăng là nơi dựng bia đá.')
        seen_queries: list[str] = []

        async def search(query_text, **kwargs):
            seen_queries.append(query_text)
            return SimpleNamespace(evidence=[scene_item] if 'Bi Đình' in query_text else [])

        request = ChatRequest(
            message='đây là địa điểm gì ?', active_area_id='lang-tu-duc', heritage_id=10,
            tour_context={'scene_id': 100},
            conversation_context=[
                {'role': 'user', 'content': 'Vua Tự Đức trị vì bao lâu?'},
                {'role': 'assistant', 'content': 'Ông trị vì 36 năm.'},
            ],
        )
        snapshot = TourReplyContext(scene_id=100, scene_key='s0', scene_title='Bi Đình', mode='scene')

        def generate(**kwargs):
            if kwargs.get('rewrite'):
                raise AssertionError('Pure scene question with verified view must skip rewrite')
            return json.dumps({'answer_type': 'answered', 'answer': 'Đây là Bi Đình tại Khiêm Lăng.',
                               'source_ids': ['bi-dinh']})

        result = await answer_as_companion(
            request, generate, self.details, reply_context=snapshot,
            repository=SimpleNamespace(search_evidence=search),
        )
        self.assertEqual(result['answer_type'], 'answered')
        self.assertTrue(any('Cảnh đang xem: Bi Đình' in q for q in seen_queries))

        # Upstream llama.cpp HTTP failure reports model unavailability instead of context error.
        ambiguous = request.model_copy(update={'message': 'Ông ấy xây nơi này năm nào?'})
        with self.assertRaises(CompanionChatError) as llm_down:
            await answer_as_companion(
                ambiguous, Mock(side_effect=httpx.ConnectError('llama offline')), self.details,
                reply_context=snapshot, repository=SimpleNamespace(search_evidence=search),
            )
        self.assertEqual(llm_down.exception.status, 503)
        self.assertIn('Model trả lời hiện chưa sẵn sàng', llm_down.exception.detail)

    async def test_named_followup_inherits_attribute_before_retrieval_and_answering(self):
        from apps.backend.services.passages import PassageEvidence

        request = ChatRequest(message='Còn ông Minh Mạng?', conversation_context=[
            {'role': 'user', 'content': 'Vua Tự Đức mất năm nào?'},
            {'role': 'assistant', 'content': 'Vua Tự Đức mất năm 1883.'},
        ])
        evidence = PassageEvidence('death', 'Vua Minh Mạng mất năm 1841.')
        standalone = 'Vua Minh Mạng mất năm nào?'

        async def search(question, **kwargs):
            return SimpleNamespace(evidence=[evidence] if question == standalone else [])

        def generate(**kwargs):
            if kwargs.get('rewrite'):
                return json.dumps({'decision': 'resolved', 'standalone_question': standalone,
                    'context_refs': [{'source': 'turn_0', 'quote': 'mất năm nào'}], 'clarification_question': ''})
            if kwargs['question'] == request.message and kwargs.get('resolved_question') == standalone and '1841' in kwargs['context']:
                return json.dumps({'answer_type': 'answered',
                    'answer': 'Vua Minh Mạng mất năm 1841.', 'source_ids': ['death']})
            return json.dumps({'answer_type': 'insufficient_evidence',
                'answer': 'Chưa rõ bạn muốn hỏi điều gì.', 'source_ids': []})

        with patch('apps.backend.services.companion_chat.research_heritage',
                   AsyncMock(return_value=ResearchResult(status='disabled'))):
            result = await answer_as_companion(request, generate, self.details,
                repository=SimpleNamespace(search_evidence=search))
        self.assertEqual(result['answer_type'], 'answered')
        self.assertEqual(result['answer'], 'Vua Minh Mạng mất năm 1841.')
        self.assertEqual(result['sources'], [evidence.to_source()])

    async def test_unresolved_followup_asks_for_clarification_in_both_modes(self):
        from apps.backend.services.tour_chat import answer_in_area

        request = ChatRequest(message='Ông ấy mất năm nào?', active_area_id='lang-tu-duc',
            conversation_context=[
                {'role': 'user', 'content': 'Kể tên hai vua nhà Nguyễn.'},
                {'role': 'assistant', 'content': 'Có vua Tự Đức và vua Minh Mạng.'},
            ])
        for strict in (False, True):
            with self.subTest(strict=strict), patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': str(strict).lower()}):
                generate = Mock(return_value=json.dumps({'decision': 'clarify', 'standalone_question': '',
                    'context_refs': [], 'clarification_question': 'Bạn đang hỏi vua Tự Đức hay vua Minh Mạng?'}))
                repository = SimpleNamespace(search_evidence=AsyncMock())
                result = await answer_in_area(request, repository, generate, self.details)
                self.assertEqual(result['answer_type'], 'clarification')
                self.assertIn('?', result['answer'])
                self.assertEqual(result['sources'], [])
                repository.search_evidence.assert_not_awaited()

    async def test_complete_web_request_is_not_an_unresolved_reference(self):
        from apps.backend.services.passages import PassageEvidence
        from apps.backend.services.tour_chat import answer_in_area

        request = ChatRequest(message='Tìm trên mạng xem vua Tự Đức mất năm nào?', active_area_id='lang-tu-duc',
            conversation_context=[{'role': 'user', 'content': 'Ai viết Khiêm Cung Ký?'}])
        item = PassageEvidence('death', 'Vua Tự Đức mất năm 1883.', active_area_id='lang-tu-duc')
        repository = SimpleNamespace(search_evidence=AsyncMock(return_value=SimpleNamespace(evidence=[item], graph_context=[])))

        def generate(**kwargs):
            return json.dumps({'decision': 'keep', 'standalone_question': '', 'context_refs': [],
                               'clarification_question': ''}) if kwargs.get('rewrite') else json.dumps({
                'answer_type': 'answered', 'answer': 'Vua Tự Đức mất năm 1883.', 'source_ids': ['death']})

        for strict in (False, True):
            with (self.subTest(strict=strict), patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': str(strict).lower()}),
                  patch('apps.backend.services.companion_chat.research_heritage', AsyncMock(return_value=ResearchResult(status='disabled'))),
                  patch('apps.backend.services.tour_chat.research_heritage', AsyncMock(return_value=ResearchResult(status='disabled')))):
                result = await answer_in_area(request, repository, generate, self.details)
                self.assertEqual(result['answer_type'], 'answered')
                self.assertEqual(result['sources'], [item.to_source()])

    async def test_resolved_grounded_followup_uses_evidence_not_old_answer_in_both_modes(self):
        from apps.backend.services.passages import PassageEvidence
        from apps.backend.services.tour_chat import answer_in_area

        request = ChatRequest(message='Ông ấy mất năm nào?', active_area_id='lang-tu-duc',
            conversation_context=[
                {'role': 'user', 'content': 'Ai viết Khiêm Cung Ký?'},
                {'role': 'assistant', 'content': 'Vua Tự Đức viết Khiêm Cung Ký năm 1871.'},
            ])
        item = PassageEvidence('death', 'Vua Tự Đức mất năm 1883.', active_area_id='lang-tu-duc')
        repository = SimpleNamespace(search_evidence=AsyncMock(return_value=SimpleNamespace(evidence=[item], graph_context=[])))

        def generate(**kwargs):
            if kwargs.get('rewrite'):
                return json.dumps({'decision': 'resolved', 'standalone_question': 'Vua Tự Đức mất năm nào?',
                    'context_refs': [{'source': 'turn_1', 'quote': 'Tự Đức'}], 'clarification_question': ''})
            year = '1871' if kwargs.get('dialogue') or kwargs.get('user_history') else '1883'
            return json.dumps({'answer_type': 'answered', 'answer': f'Vua Tự Đức mất năm {year}.', 'source_ids': ['death']})

        for strict in (False, True):
            with self.subTest(strict=strict), patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': str(strict).lower()}):
                result = await answer_in_area(request, repository, generate, self.details)
                self.assertEqual(result['answer'], 'Vua Tự Đức mất năm 1883.')
                self.assertEqual(result['sources'], [item.to_source()])

    async def test_dialogue_recall_retains_history_in_both_modes(self):
        from apps.backend.services.tour_chat import answer_in_area

        previous = 'Vua Tự Đức soạn Khiêm Cung Ký.'
        request = ChatRequest(message='Bạn vừa nói gì về ông ấy?', active_area_id='lang-tu-duc',
            conversation_context=[
                {'role': 'user', 'content': 'Ai viết Khiêm Cung Ký?'},
                {'role': 'assistant', 'content': previous},
            ])
        repository = SimpleNamespace(search_evidence=AsyncMock(return_value=SimpleNamespace(evidence=[], graph_context=[])))

        def generate(**kwargs):
            if kwargs.get('rewrite'):
                return json.dumps({'decision': 'recall', 'standalone_question': '',
                                   'context_refs': [], 'clarification_question': ''})
            answer = kwargs['dialogue'][-1]['content'] if kwargs.get('dialogue') else 'Không nhớ.'
            return json.dumps({'answer_type': 'conversation', 'answer': answer, 'source_ids': []})

        for strict in (False, True):
            with self.subTest(strict=strict), patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': str(strict).lower()}):
                result = await answer_in_area(request, repository, generate, self.details)
                self.assertEqual(result['answer_type'], 'conversation')
                self.assertEqual(result['answer'], previous)
                self.assertEqual(result['sources'], [])

    async def test_ready_answer_does_not_start_another_inference_in_either_mode(self):
        from apps.backend.services.tour_chat import answer_in_area

        self.repository.search_evidence.return_value.graph_context = []
        for strict in (False, True):
            def generate(**kwargs):
                if kwargs.get('follow_up_schema'):
                    raise AssertionError('Optional suggestions must not delay the ready answer')
                return json.dumps({'answer_type': 'answered', 'answer': self.answer, 'source_ids': ['42']})

            model = Mock(side_effect=generate)
            with (self.subTest(strict=strict),
                  patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': str(strict).lower()}),
                  patch('apps.backend.services.tour_chat.research_heritage',
                        AsyncMock(return_value=ResearchResult(status='not_needed')))):
                result = await answer_in_area(self.request, self.repository, model, self.details,
                    reply_context=self.snapshot)
                self.assertEqual(result['sources'], [self.evidence.to_source()])
                self.assertEqual(result['follow_up_questions'], [])
                self.assertEqual(model.call_count, 1)

    async def test_missing_evidence_does_not_offer_model_invented_questions(self):
        self.repository.search_evidence.return_value.evidence = []
        with patch('apps.backend.services.companion_chat.research_heritage',
                   AsyncMock(return_value=ResearchResult())):
            result = await answer_as_companion(self.request,
                lambda **kwargs: json.dumps({'answer_type': 'answered', 'answer': self.answer,
                    'source_ids': ['invented'], 'follow_up_questions': [self.question]}),
                self.details, reply_context=self.snapshot, repository=self.repository)
        self.assertEqual(result['answer_type'], 'insufficient_evidence')
        self.assertEqual(result['resolution_status'], 'not_found')
        self.assertEqual(result['follow_up_questions'], [])
        self.assertEqual(result['sources'], [])

    async def test_answer_uses_prompt_sources_without_model_citations(self):
        result = await answer_as_companion(self.request,
            lambda **kwargs: json.dumps({'answer_type': 'answered', 'answer': self.answer,
                'source_ids': ['invented'], 'follow_up_questions': [self.question]}),
            self.details, reply_context=self.snapshot, repository=self.repository)
        self.assertEqual(result['answer_type'], 'answered')
        self.assertEqual([s['passage_id'] for s in result['sources']], ['42'])
        self.assertIn(self.answer, result['answer'])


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


class CompanionCacheTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        from apps.backend.services.passages import PassageEvidence
        from apps.backend.integrations.answer_cache import RedisAnswerStore
        from apps.backend.tests.test_answer_cache import RedisMemory

        self.enterContext(patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': 'false',
                                                'WEB_RESEARCH_ENABLED': 'false'}))
        self.question = 'Ai là người viết Khiêm Cung Ký?'
        self.item = PassageEvidence('author', 'Khiêm Cung Ký do vua Tự Đức soạn.',
                                   active_area_id='lang-tu-duc')
        self.repository = SimpleNamespace(search_evidence=AsyncMock(
            return_value=SimpleNamespace(evidence=[self.item])))
        self.details = lambda: SimpleNamespace(truncated=False)
        self.redis = RedisMemory()
        self.cache = RedisAnswerStore(self.redis, revision='test:adaptive1')
        self.snapshot = TourReplyContext(scene_id=100, scene_key='s0', scene_title='Bi Đình', mode='scene')
        from apps.backend.api.public.chat.schemas import GuideStory
        self.enterContext(patch.dict('apps.backend.services.tour_guide.GUIDE_STORIES', {
            ('lang-tu-duc', 'Bi Đình', None): (GuideStory(id='author-story', label='Tác giả',
                question=self.question, source_ids=['author']),),
        }))
        self.calls = []

        def generate(**kwargs):
            self.calls.append(kwargs)
            if kwargs.get('research_grade'):
                return json.dumps({'coverage': 'sufficient', 'queries': []})
            if kwargs.get('rewrite'):
                return json.dumps({'decision': 'keep', 'standalone_question': '',
                                   'context_refs': [], 'clarification_question': ''})
            return json.dumps({'answer_type': 'answered', 'answer': 'Tự Đức soạn Khiêm Cung Ký.',
                               'source_ids': ['author']})
        self.generate = Mock(side_effect=generate)

    async def answer(self, **changes):
        request = ChatRequest(**{'message': self.question, 'active_area_id': 'lang-tu-duc',
                                 'heritage_id': 10, 'tour_context': {'scene_id': 100}, **changes})
        return await answer_as_companion(request, self.generate, self.details,
            repository=self.repository, reply_context=self.snapshot, answer_cache=self.cache)

    async def test_public_story_cache_skips_retrieval_and_inference(self):
        first = await self.answer()
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(self.repository.search_evidence.await_count, 1)
        self.calls.clear()
        second = await self.answer(session_id='another-public-session')
        self.assertEqual(second["answer"], first["answer"])
        self.assertEqual(second["sources"], first["sources"])
        self.assertEqual(self.calls, [])
        self.assertEqual(self.repository.search_evidence.await_count, 1)
        self.snapshot = self.snapshot.model_copy(update={'scene_key': 's1'})
        await self.answer()
        self.assertTrue(self.calls)
        self.assertEqual(self.repository.search_evidence.await_count, 2)

    async def test_private_history_changed_context_and_web_requests_do_not_reuse_public_answer(self):
        await self.answer()
        for changes in ({'conversation_context': [{'role': 'user', 'content': 'Tôi muốn câu trả lời riêng.'}]},
                        {'scene_context': {'note': 'Nội dung khách gửi khác'}},
                        {'heritage_id': 11},
                        {'message': self.question + ' Tìm trên web.'}):
            self.calls.clear()
            await self.answer(**changes)
            self.assertTrue(self.calls)
        self.assertTrue(self.redis.entries)

    async def test_redis_outage_and_removed_story_do_not_block_normal_answer(self):
        await self.answer()
        self.redis.error = OSError('unavailable')
        self.calls.clear()
        result = await self.answer()
        self.assertEqual(result['answer_type'], 'answered')
        self.assertTrue(self.calls)
        self.redis.error = None
        with patch.dict('apps.backend.services.tour_guide.GUIDE_STORIES', {}, clear=True):
            self.calls.clear()
            result = await self.answer()
        self.assertEqual(result['answer_type'], 'answered')
        self.assertTrue(self.calls)

    async def test_cache_with_unknown_citation_is_not_released(self):
        await self.answer()
        key, (raw, expiry) = next(iter(self.redis.entries.items()))
        payload = json.loads(raw)
        payload.update(answer='Đáp án không có nguồn.', source_ids=['author', 'invented'])
        self.redis.entries[key] = (json.dumps(payload), expiry)
        self.calls.clear()
        result = await self.answer()
        self.assertEqual(result['answer'], 'Tự Đức soạn Khiêm Cung Ký.')
        self.assertTrue(self.calls)

    async def test_both_chat_adapters_return_the_public_cached_answer(self):
        expected = await self.answer()
        from prometheus_client import REGISTRY
        request = ChatRequest(message=self.question, active_area_id='lang-tu-duc',
                              heritage_id=10, tour_context={'scene_id': 100})
        for name in ('apps.backend.api.chat', 'apps.backend.api.public.chat.router'):
            with self.subTest(module=name), patch.object(REGISTRY, 'register'):
                api = importlib.import_module(name)
                with (patch.object(api, 'validated_tour_context', AsyncMock(return_value=self.snapshot)),
                      patch.object(api, 'generate_response', side_effect=AssertionError('Cache must avoid inference'))):
                    result = await api._chat(request, self.repository, answer_cache=self.cache)
                self.assertEqual(result.answer, expected['answer'])
                self.assertEqual(result.sources, expected['sources'])
