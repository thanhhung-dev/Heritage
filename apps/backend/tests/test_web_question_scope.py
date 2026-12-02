"""Question-led web research regressions; no external services required."""
import json
import os
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from apps.backend.services import web_research as web


class QuestionScopeTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {
            'TAVILY_API_KEY': 'test', 'WEB_RESEARCH_ENABLED': 'true',
            'WEB_RESEARCH_DOMAINS': 'vi.wikipedia.org',
        }))
        self.enterContext(patch.dict(web._CACHE, {}, clear=True))
        self.details = lambda: SimpleNamespace(truncated=False)

    async def research(self, question, grade, *, context='Tư liệu kiến trúc.', focus='Bi Đình'):
        generate = Mock(return_value=json.dumps(grade))
        with patch.object(web, '_lookup', AsyncMock(return_value=web.ResearchResult())) as lookup:
            await web.research_heritage(question, 'Lăng Tự Đức', ('Khiêm Lăng',),
                area_id='lang-tu-duc', context=context, focus=focus,
                generate=generate, generation_details=self.details)
        return generate, lookup

    async def test_person_query_is_not_prefixed_with_viewed_place_or_focus(self):
        _, lookup = await self.research('Vua Tự Đức có mấy người con?', {
            'coverage': 'none', 'queries': ['Vua Tự Đức con ruột con nuôi'],
            'subject_names': ['Tự Đức'], 'resolved_question': 'Vua Tự Đức có mấy người con?',
        })
        self.assertEqual(lookup.call_args.args[0], ['Vua Tự Đức con ruột con nuôi'])
        self.assertEqual(lookup.call_args.kwargs['names'], ('Tự Đức',))
        self.assertEqual(lookup.call_args.kwargs['focus'], '')

    async def test_empty_scoped_context_still_resolves_reference(self):
        generate, lookup = await self.research('Bia này ghi gì?', {
            'coverage': 'none', 'queries': ['Bi Đình Lăng Tự Đức nội dung văn bia'],
            'subject_names': ['Bi Đình', 'Khiêm Cung Ký'],
            'resolved_question': 'Văn bia ở Bi Đình Lăng Tự Đức ghi gì?',
        }, context='')
        generate.assert_called_once()
        self.assertEqual(lookup.call_args.args[0], ['Bi Đình Lăng Tự Đức nội dung văn bia'])

    async def test_no_retrieval_never_searches_even_when_forced(self):
        with patch.object(web, '_lookup', AsyncMock()) as lookup:
            result = await web.research_heritage('Xin chào', '', (), area_id='', context='Hội thoại',
                focus='', generate=lambda **kw: json.dumps({'coverage': 'no_retrieval', 'queries': []}),
                generation_details=self.details, force=True)
        lookup.assert_not_awaited()
        self.assertEqual(result.status, 'not_needed')

    async def test_biography_survives_unrelated_focus_and_late_answer(self):
        url = 'https://vi.wikipedia.org/wiki/Tu_Duc'
        text = 'Tự Đức là một vị vua.\n' + ('Thông tin về kiến trúc và cảnh quan.\n' * 100)
        text += 'Gia đình\nTự Đức không có con ruột và nhận ba người con nuôi.\n'
        async def post(endpoint, **kwargs):
            rows = ([{'url': url, 'title': 'Tự Đức', 'content': 'Tự Đức và gia đình'}]
                    if endpoint.endswith('/search') else [{'url': url, 'raw_content': text}])
            return SimpleNamespace(raise_for_status=lambda: None, json=lambda: {'results': rows})
        client = AsyncMock()
        client.__aenter__.return_value = client
        client.post.side_effect = post
        with patch.object(web.httpx, 'AsyncClient', return_value=client):
            result = await web._lookup(['Tự Đức con ruột con nuôi'], area_id='lang-tu-duc',
                names=('Tự Đức',), focus='', domains=('vi.wikipedia.org',), api_key='test')
        self.assertEqual(result.status, 'available')
        self.assertIn('nhận ba người con nuôi', result.evidence[0].text)
        self.assertLessEqual(len(result.evidence[0].text), 1100)

    async def test_wrong_subject_and_untrusted_urls_are_rejected(self):
        for url, text in [('https://vi.wikipedia.org/wiki/Other', 'Minh Mạng có nhiều con.'),
                          ('https://evil.example/wiki/Tu_Duc', 'Tự Đức không có con ruột.')]:
            with self.subTest(url=url):
                client = AsyncMock()
                client.__aenter__.return_value = client
                client.post.return_value = SimpleNamespace(raise_for_status=lambda: None,
                    json=lambda: {'results': [{'url': url, 'title': text, 'content': text}]})
                with patch.object(web.httpx, 'AsyncClient', return_value=client):
                    result = await web._lookup(['Tự Đức con ruột'], area_id='lang-tu-duc',
                        names=('Tự Đức',), focus='', domains=('vi.wikipedia.org',), api_key='test')
                self.assertEqual(result.status, 'not_found')

    async def test_planning_failure_does_not_inject_place_into_explicit_question(self):
        _, lookup = await self.research('Vua Minh Mạng có mấy người con?',
            {'coverage': 'none', 'queries': []})
        self.assertEqual(lookup.call_args.args[0], ['Vua Minh Mạng có mấy người con?'])

    async def test_query_resolution_is_not_specific_to_one_area(self):
        for area, subject in [('Chùa Thiên Mụ', 'Nguyễn Hoàng'), ('Lăng Minh Mạng', 'Minh Mạng')]:
            with self.subTest(area=area), patch.object(web, '_lookup', AsyncMock(
                    return_value=web.ResearchResult())) as lookup:
                await web.research_heritage(f'{subject} có mấy người con?', area, (),
                    area_id=area, context='', focus='Điểm tham quan',
                    generate=lambda **kw: json.dumps({'coverage': 'none',
                        'queries': [f'{subject} con cái'], 'subject_names': [subject],
                        'resolved_question': f'{subject} có mấy người con?'}),
                    generation_details=self.details)
                self.assertEqual(lookup.call_args.args[0], [f'{subject} con cái'])
                self.assertEqual(lookup.call_args.kwargs['names'], (subject,))

    async def test_forced_search_uses_resolved_question_when_queries_are_empty(self):
        with patch.object(web, '_lookup', AsyncMock(return_value=web.ResearchResult())) as lookup:
            await web.research_heritage('Bia này ghi gì?', 'Lăng Tự Đức', (),
                area_id='lang-tu-duc', context='Có tư liệu', focus='Bi Đình', force=True,
                generate=lambda **kw: json.dumps({'coverage': 'sufficient', 'queries': [],
                    'subject_names': ['Khiêm Cung Ký'], 'resolved_question': 'Khiêm Cung Ký ghi gì?'}),
                generation_details=self.details)
        self.assertEqual(lookup.call_args.args[0], ['Khiêm Cung Ký ghi gì?'])

    def test_answer_late_in_a_single_paragraph_is_kept(self):
        text = 'Tự Đức và cung điện. ' + 'Thông tin cảnh quan ' * 300
        text += ' Tự Đức không có con ruột, nhận ba người con nuôi.'
        excerpt = web._relevant_excerpt(text, ['Tự Đức con ruột con nuôi'])
        self.assertIn('nhận ba người con nuôi', excerpt)
        self.assertLessEqual(len(excerpt), 1100)

    async def test_empty_sources_cannot_be_graded_sufficient(self):
        result = await web.assess_evidence('Vua có con không?', context='', area_title='Một di sản',
            generate=lambda **kw: json.dumps({'coverage': 'sufficient', 'queries': [],
                'resolved_question': 'Vua có con không?', 'subject_names': []}),
            generation_details=self.details)
        self.assertEqual(result.coverage, 'none')

    async def test_web_excerpt_about_another_person_cannot_leave_shared_service(self):
        wrong = web.WebEvidence('WEB-wrong',
            'Tự Đức … Minh Mạng có nhiều người con.', 'Các vua Nguyễn',
            'https://vi.wikipedia.org/wiki/Nguyen', 'lang-tu-duc')
        for coverage in ('none', 'unknown', 'out_of_scope'):
            with self.subTest(coverage=coverage), patch.object(web, '_lookup', AsyncMock(
                    return_value=web.ResearchResult((wrong,), 'available'))), patch.object(
                    web, 'assess_evidence', AsyncMock(return_value=web.EvidenceAssessment(coverage))):
                result = await web.research_heritage('Tự Đức có mấy người con?', 'Lăng Tự Đức', (),
                    area_id='lang-tu-duc', context='', focus='', generate=Mock(),
                    generation_details=self.details,
                    assessment=web.EvidenceAssessment('none', ('Tự Đức con cái',),
                        'Tự Đức có mấy người con?', ('Tự Đức',)))
                self.assertEqual(result.evidence, ())

    async def test_verified_web_excerpt_retains_its_source(self):
        source = web.WebEvidence('WEB-right', 'Tự Đức không có con ruột.', 'Tự Đức',
            'https://vi.wikipedia.org/wiki/Tu_Duc', 'lang-tu-duc')
        with patch.object(web, '_lookup', AsyncMock(
                return_value=web.ResearchResult((source,), 'available'))), patch.object(
                web, 'assess_evidence', AsyncMock(return_value=web.EvidenceAssessment('sufficient'))):
            result = await web.research_heritage('Tự Đức có con không?', 'Lăng Tự Đức', (),
                area_id='lang-tu-duc', context='', focus='', generate=Mock(),
                generation_details=self.details, assessment=web.EvidenceAssessment('none'))
        self.assertEqual(result.evidence, (source,))


if __name__ == '__main__':
    unittest.main()
