"""Retrieval and web fallback must not depend on mandatory citations."""
import importlib
import json
import os
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from apps.backend.ai.answering.conversation import conversation_messages
from apps.backend.api.public.chat.schemas import ChatRequest
from apps.backend.services.companion_chat import CompanionChatError, answer_as_companion
from apps.backend.services.web_research import EvidenceAssessment, ResearchResult, WebEvidence, research_heritage


class ChatResearchTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': 'false'}))
        self.web = WebEvidence('WEB-test', 'Vua Tự Đức không có con ruột.', 'Vua Tự Đức',
                               'https://vi.wikipedia.org/wiki/Tự_Đức', '')
        self.repository = SimpleNamespace(search_evidence=AsyncMock(return_value=SimpleNamespace(evidence=[])))
        self.details = lambda: SimpleNamespace(truncated=False)
        from apps.backend.services.web_research import _CACHE
        self.enterContext(patch.dict(_CACHE, {}, clear=True))
        self.generate = Mock(return_value=json.dumps({'answer_type': 'answered',
            'answer': 'Vua Tự Đức không có con ruột.', 'source_ids': ['WEB-test']}))

    async def answer(self, request, **kwargs):
        return await answer_as_companion(request, self.generate, self.details,
                                          repository=self.repository, **kwargs)

    async def test_empty_rag_falls_back_to_web_with_sources_in_default_mode(self):
        stages = []
        with patch('apps.backend.services.companion_chat.research_heritage',
                   AsyncMock(return_value=ResearchResult((self.web,), 'available'))) as research:
            result = await self.answer(ChatRequest(message='Vua Tự Đức có con không?'), on_status=stages.append)
        self.repository.search_evidence.assert_awaited_once()
        research.assert_awaited_once()
        self.assertEqual(result['answer_type'], 'answered')
        self.assertEqual(result['sources'][0]['source_type'], 'web')
        self.assertIn('[Passage WEB-test]', self.generate.call_args.kwargs['context'])
        self.assertEqual(result['resolution_status'], 'resolved')

    async def test_followup_is_resolved_before_both_rag_and_web(self):
        question = 'ông có vợ không, ông có con chưa, ông chết khi nào?'
        resolved = 'Vua Tự Đức có vợ, con không và mất khi nào?'
        with patch('apps.backend.services.companion_chat.rewrite_followup',
                   return_value=SimpleNamespace(decision='resolved', standalone_question=resolved)), \
             patch('apps.backend.services.companion_chat.research_heritage',
                   AsyncMock(return_value=ResearchResult((self.web,), 'available'))) as research:
            await self.answer(ChatRequest(message=question, conversation_context=[
                {'role': 'user', 'content': 'Kể về vua Tự Đức'},
                {'role': 'assistant', 'content': 'Ông là vua triều Nguyễn.'}]))
        self.assertEqual(self.repository.search_evidence.call_args.args[0], resolved)
        self.assertEqual(research.call_args.args[0], resolved)
        self.assertEqual(self.generate.call_args.kwargs['question'], question)
        self.assertEqual(self.generate.call_args.kwargs['resolved_question'], resolved)

    async def test_partial_rag_reaches_web_only_after_an_insufficient_answer(self):
        evidence = SimpleNamespace(id='42', text='Vua Tự Đức có vợ.', to_source=lambda: {'passage_id': '42'})
        self.repository.search_evidence.return_value = SimpleNamespace(evidence=[evidence])
        self.generate.side_effect = [
            json.dumps({'answer_type': 'insufficient_evidence', 'answer': 'Thiếu phần con.', 'source_ids': []}),
            json.dumps({'answer_type': 'answered', 'answer': 'Vua Tự Đức không có con ruột.',
                        'source_ids': ['42', 'WEB-test']}),
        ]
        with patch('apps.backend.services.companion_chat.research_heritage',
                   AsyncMock(return_value=ResearchResult((self.web,), 'available'))) as research:
            await self.answer(ChatRequest(message='Vua Tự Đức có vợ và có con không?'))
        self.assertIn('có vợ', research.call_args.kwargs['context'])
        self.assertEqual(self.generate.call_count, 2)
        self.assertIn('[Passage WEB-test]', self.generate.call_args.kwargs['context'])

    async def test_web_unavailable_uses_uncited_model_knowledge(self):
        for status in ('disabled', 'unavailable', 'not_found'):
            with self.subTest(status=status), patch('apps.backend.services.companion_chat.research_heritage',
                    AsyncMock(return_value=ResearchResult(status=status))):
                result = await self.answer(ChatRequest(message='Tìm trên mạng vua Tự Đức mất khi nào?'))
            self.assertEqual(result['answer_type'], 'conversation')
            self.assertEqual(result['resolution_status'], 'unverified')
            self.assertEqual(result['sources'], [])
            self.assertNotIn('Bạn thử hỏi rõ hơn', result['answer'])
        self.assertEqual(self.generate.call_count, 3)

    async def test_social_turn_skips_rag_web_and_generation(self):
        with patch('apps.backend.services.companion_chat.research_heritage', AsyncMock()) as research:
            result = await self.answer(ChatRequest(message='Chào bạn'))
        self.repository.search_evidence.assert_not_awaited()
        research.assert_not_awaited()
        self.generate.assert_not_called()
        self.assertEqual(result['answer'], 'Mình là trợ lý AI HeritageGraph.')
        self.assertEqual(result['answer_type'], 'conversation')

    async def test_visitor_ops_prefer_internal_rag_before_web(self):
        ticket = SimpleNamespace(
            id='ticket-1', text='Vé lẻ Cung An Định: người lớn 50.000 đồng, trẻ em miễn phí.',
            active_area_id='cung-an-dinh',
            to_source=lambda: {'passage_id': 'ticket-1', 'active_area_id': 'cung-an-dinh'},
        )
        self.repository.search_evidence.return_value = SimpleNamespace(evidence=[ticket])
        self.generate.return_value = json.dumps({
            'answer_type': 'answered',
            'answer': 'Giá vé lẻ Cung An Định là 50.000 đồng cho người lớn và miễn phí cho trẻ em.',
            'source_ids': ['ticket-1'],
        })
        with patch('apps.backend.services.companion_chat.research_heritage', AsyncMock()) as research:
            result = await self.answer(ChatRequest(message='Giá vé ở đây bao nhiêu?', active_area_id='cung-an-dinh'))
        self.repository.search_evidence.assert_awaited_once()
        research.assert_not_awaited()
        self.assertEqual(result['answer_type'], 'answered')
        self.assertEqual([source['passage_id'] for source in result['sources']], ['ticket-1'])

    async def test_scoped_rag_filters_other_area_passages(self):
        self.repository.search_evidence.return_value = SimpleNamespace(evidence=[SimpleNamespace(
            id='other', text='Other area', active_area_id='lang-minh-mang')])
        with patch('apps.backend.services.companion_chat.research_heritage',
                   AsyncMock(return_value=ResearchResult(status='disabled'))) as research:
            await self.answer(ChatRequest(message='Vua Tự Đức có con không?', active_area_id='lang-tu-duc'))
        self.assertEqual(research.call_args.kwargs['context'], '')
        self.assertEqual(self.repository.search_evidence.call_args.kwargs['active_area_id'], 'lang-tu-duc')

    async def test_general_web_research_does_not_require_a_tour(self):
        def generate(**kwargs):
            if kwargs.get('web_grade_schema'):
                return json.dumps({'grades': [{'source_id': self.web.id, 'coverage': 'sufficient'}]})
            return json.dumps({'coverage': 'sufficient' if 'WEB-test' in kwargs['context'] else 'none',
                               'queries': ['Vua Tự Đức con ruột']})
        with patch.dict(os.environ, {'TAVILY_API_KEY': 'test-key', 'WEB_RESEARCH_ENABLED': 'true'}), \
             patch('apps.backend.services.web_research._lookup',
                   AsyncMock(return_value=ResearchResult((self.web,), 'available'))) as lookup:
            result = await research_heritage('Vua Tự Đức có con không?', '', (), area_id='', context='',
                focus='', generate=generate, generation_details=self.details)
        self.assertEqual(result.status, 'available')
        self.assertEqual(lookup.call_args.kwargs['names'], ())

    def test_default_prompt_can_cite_real_retrieved_evidence(self):
        messages = conversation_messages('[Passage WEB-test]\nVua Tự Đức không có con ruột.', 'Ông có con không?')
        self.assertNotIn('dùng answer_type=conversation và source_ids=[]', messages[0]['content'])
        self.assertIn('source_ids', messages[0]['content'])

    async def test_explicit_search_intent_survives_followup_rewrite(self):
        from apps.backend.ai.answering.conversation import FollowupResolution
        resolution = FollowupResolution(decision='resolved', standalone_question='Vua Tự Đức có con không?',
            context_refs=[{'source': 'turn_0', 'quote': 'Vua Tự Đức'}], clarification_question='')
        with patch('apps.backend.services.companion_chat.rewrite_followup', return_value=resolution), \
             patch('apps.backend.services.companion_chat.research_heritage',
                   AsyncMock(return_value=ResearchResult((self.web,), 'available'))) as research:
            await self.answer(ChatRequest(message='Tìm trên mạng thử', conversation_context=[
                {'role': 'user', 'content': 'Vua Tự Đức có con không?'}]))
        self.assertTrue(research.call_args.kwargs.get('force'))

    async def test_use_rag_false_still_allows_web(self):
        with patch('apps.backend.services.companion_chat.research_heritage',
                   AsyncMock(return_value=ResearchResult((self.web,), 'available'))):
            result = await self.answer(ChatRequest(message='Vua Tự Đức có con không?', use_rag=False))
        self.repository.search_evidence.assert_not_awaited()
        self.assertEqual(result['sources'][0]['source_type'], 'web')

    async def test_unretrieved_source_ids_are_not_published(self):
        self.generate.return_value = json.dumps({'answer_type': 'answered', 'answer': 'Khẳng định chưa xác minh.',
                                                 'source_ids': ['invented']})
        with patch('apps.backend.services.companion_chat.research_heritage',
                   AsyncMock(return_value=ResearchResult((self.web,), 'available'))) as research:
            result = await self.answer(ChatRequest(message='Vua Tự Đức có con không?'))
        self.assertEqual(result['answer_type'], 'insufficient_evidence')
        self.assertEqual(result['sources'], [])
        self.assertNotIn('Khẳng định chưa xác minh', result['answer'])
        self.assertEqual(self.generate.call_count, 1)
        research.assert_awaited_once()

    async def test_explicit_search_bypasses_sufficient_coverage(self):
        with patch.dict(os.environ, {'TAVILY_API_KEY': 'test-key', 'WEB_RESEARCH_ENABLED': 'true'}), \
             patch('apps.backend.services.web_research._lookup',
                   AsyncMock(return_value=ResearchResult((self.web,), 'available'))) as lookup:
            result = await research_heritage('Tìm trên web ngày mất của vua Tự Đức', '', (), area_id='',
                context='Có tư liệu.', focus='', generate=lambda **kw: json.dumps(
                    {'grades': [{'source_id': self.web.id, 'coverage': 'sufficient'}]}
                    if kw.get('web_grade_schema') else {'coverage': 'sufficient', 'queries': []}),
                generation_details=self.details)
        lookup.assert_awaited_once()
        self.assertEqual(result.status, 'available')

    async def test_explicit_search_runs_with_empty_evidence(self):
        with patch.dict(os.environ, {'TAVILY_API_KEY': 'test-key', 'WEB_RESEARCH_ENABLED': 'true'}), \
             patch('apps.backend.services.web_research._lookup',
                   AsyncMock(return_value=ResearchResult((self.web,), 'available'))) as lookup:
            result = await research_heritage('Tìm trên web vợ vua Tự Đức', '', (), area_id='', context='',
                focus='', generate=lambda **kw: 'invalid JSON', generation_details=self.details)
        lookup.assert_awaited_once()
        # Search still runs, but invalid grading cannot release unverified excerpts.
        self.assertEqual(result.status, 'not_found')

    async def test_standalone_lookup_extracts_sources_without_a_tour_name(self):
        import httpx
        from apps.backend.services.web_research import _lookup
        original = httpx.AsyncClient
        def respond(request):
            if request.url.path == '/search':
                return httpx.Response(200, json={'results': [{'url': self.web.url, 'title': self.web.title,
                                                              'content': self.web.text}]})
            return httpx.Response(200, json={'results': [{'url': self.web.url,
                'raw_content': self.web.text + ' Nhà vua nhận ba người cháu làm con nuôi.'}]})
        with patch('apps.backend.services.web_research.httpx.AsyncClient',
                   side_effect=lambda **kw: original(transport=httpx.MockTransport(respond), **kw)):
            result = await _lookup(['Tự Đức con ruột'], area_id='', names=(), focus='',
                domains=('vi.wikipedia.org',), api_key='test-key')
        self.assertEqual(result.status, 'available')
        self.assertEqual(result.evidence[0].url, self.web.url)

    async def test_both_default_api_adapters_search_with_and_without_tour_scope(self):
        from prometheus_client import REGISTRY
        for name in ('apps.backend.api.chat', 'apps.backend.api.public.chat.router'):
            with patch.object(REGISTRY, 'register'):
                api = importlib.import_module(name)
            for area in (None, 'lang-tu-duc'):
                with self.subTest(module=name, area=area), \
                     patch.object(api, 'validated_tour_context', AsyncMock(return_value=None)), \
                     patch.object(api, 'generate_response', self.generate), \
                     patch.object(api, 'get_generation_details', self.details), \
                     patch('apps.backend.services.companion_chat.research_heritage',
                           AsyncMock(return_value=ResearchResult((self.web,), 'available'))) as research:
                    response = await api._chat(ChatRequest(message='Vua Tự Đức có con không?', active_area_id=area),
                                               self.repository)
                research.assert_awaited_once()
                self.assertEqual(response.answer_type, 'answered')
                self.assertEqual(response.sources[0]['source_type'], 'web')

    async def test_both_strict_standalone_adapters_search_after_empty_rag(self):
        from prometheus_client import REGISTRY
        details = lambda: SimpleNamespace(truncated=False, model='mock', token_usage=None)
        for name in ('apps.backend.api.chat', 'apps.backend.api.public.chat.router'):
            with patch.object(REGISTRY, 'register'):
                api = importlib.import_module(name)
            self.repository.search_evidence.return_value = SimpleNamespace(
                query=api.RetrievalQuery('Vua Tự Đức có con không?'), evidence=[], graph_context=[])
            with self.subTest(module=name), patch.dict(os.environ, {'CHAT_REQUIRE_SOURCES': 'true'}), \
                 patch.object(api, 'generate_response', self.generate), \
                 patch.object(api, 'get_generation_details', details), \
                 patch.object(api, 'research_heritage',
                              AsyncMock(return_value=ResearchResult((self.web,), 'available'))) as research:
                response = await api._chat(ChatRequest(message='Vua Tự Đức có con không?'), self.repository)
            research.assert_awaited_once()
            self.assertEqual(response.answer_type, 'answered')
            self.assertEqual(response.sources[0]['source_type'], 'web')

    def test_rewrite_uses_assistant_subject_without_treating_it_as_evidence(self):
        from apps.backend.ai.answering.conversation import rewrite_followup, rewrite_messages
        history = [{'role': 'user', 'content': 'Vị vua này là ai?'},
                   {'role': 'assistant', 'content': 'Vua Tự Đức.'}]
        generate = Mock(return_value=json.dumps({'decision': 'resolved',
            'standalone_question': 'Vua Tự Đức có con không?',
            'context_refs': [{'source': 'turn_1', 'quote': 'Tự Đức'}], 'clarification_question': ''}))
        rewrite_followup('Ông có con không?', history, generate)
        self.assertEqual(generate.call_args.kwargs['dialogue'], history)
        prompt = rewrite_messages('Ông có con không?', ['Vị vua này là ai?'], dialogue=history)
        self.assertIn('Vua Tự Đức', prompt[-1]['content'])
        self.assertIn('không phải bằng chứng lịch sử', prompt[0]['content'])

    async def test_standalone_history_is_classified_without_changing_the_query(self):
        question = 'Lăng Khải Định xây năm nào?'
        with patch('apps.backend.services.companion_chat.rewrite_followup',
                   return_value=SimpleNamespace(decision='keep', standalone_question=question)), \
             patch('apps.backend.services.companion_chat.research_heritage',
                   AsyncMock(return_value=ResearchResult(status='not_found'))):
            await self.answer(ChatRequest(message=question, conversation_context=[
                {'role': 'user', 'content': 'Chùa Thiên Mụ xây năm nào?'}]))
        self.assertEqual(self.repository.search_evidence.call_args.args[0], question)


    async def test_empty_rag_searches_without_a_coverage_generation(self):
        with patch.dict(os.environ, {'TAVILY_API_KEY': 'test-key', 'WEB_RESEARCH_ENABLED': 'true'}), \
             patch('apps.backend.services.web_research._lookup',
                   AsyncMock(return_value=ResearchResult((self.web,), 'available'))) as lookup:
            result = await research_heritage('Vua Tự Đức có mấy người con nuôi?', '', (), area_id='', context='',
                focus='', generate=lambda **kw: 'invalid JSON', generation_details=self.details)
        # Empty standalone RAG skips planning, not the post-search evidence check.
        self.assertEqual(result.status, 'not_found')
        lookup.assert_awaited_once()


    def test_grounded_person_question_is_not_limited_to_places_and_artifacts(self):
        prompt = conversation_messages('[Passage WEB-wife]\nTư liệu về vợ vua Tự Đức.',
                                       'Vợ ông Tự Đức là ai?')[0]['content']
        self.assertNotIn('Passage chỉ dùng khi câu hỏi hỏi địa điểm hoặc cổ vật đang xem', prompt)
        self.assertIn('quan hệ gia đình', prompt)
