"""Question-led web research regressions; no external services required."""
import json
import os
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from apps.backend.services import web_research as web


class ContextualSearchAssessmentTests(unittest.TestCase):
    def assessment(self, question, **context):
        result = web.search_assessment(question, **context)
        self.assertEqual(result.queries, (result.resolved_question,))
        return result.resolved_question

    def test_visitor_information_uses_area_even_with_selected_artifact(self):
        for question in ('Giá vé ở đây bao nhiêu tiền?', 'Ở đây mấy giờ mở cửa?',
                         'Gia ve o day bao nhieu?', 'Khu này mở cửa lúc nào?',
                         'Ở đây mở cửa lúc nào?', 'Ở đây có bán vé tham quan nhà bia không?',
                         'ở đây mở từ mấy h tới mấy h'):
            with self.subTest(question=question):
                query = self.assessment(question, area_title='Lăng Tự Đức',
                                        scene_title='Bi Đình', artifact_title='Bia Khiêm Cung Ký')
                self.assertIn('Lăng Tự Đức', query)
                self.assertNotIn('Bi Đình', query)
                self.assertNotIn('Bia Khiêm Cung Ký', query)

    def test_artifact_reference_uses_verified_highlight_and_parent(self):
        for question in ('Cổ vật này có từ năm nào?', 'Bia này do ai soạn?'):
            with self.subTest(question=question):
                query = self.assessment(question, area_title='Lăng Tự Đức',
                                        scene_title='Bi Đình', artifact_title='Bia Khiêm Cung Ký')
                self.assertIn('Bia Khiêm Cung Ký', query)
                self.assertIn('Lăng Tự Đức', query)
                self.assertNotIn('Bi Đình', query)

    def test_scene_reference_uses_scene_instead_of_selected_artifact(self):
        query = self.assessment('Cảnh này có gì đặc biệt?', area_title='Lăng Tự Đức',
                                scene_title='Bi Đình', artifact_title='Bia Khiêm Cung Ký')
        self.assertIn('Bi Đình', query)
        self.assertIn('Lăng Tự Đức', query)
        self.assertNotIn('Bia Khiêm Cung Ký', query)

    def test_explicit_subject_and_resolved_question_are_preserved(self):
        for question in ('Vua Minh Mạng có mấy người con?', 'Giá vé Đại Nội bao nhiêu?',
                         'Giá vé Đại Nội ở đây bao nhiêu?', 'Bia này ở Đại Nội do ai soạn?',
                         'Bia Khiêm Cung Ký ở Lăng Tự Đức do ai soạn?'):
            with self.subTest(question=question):
                self.assertEqual(self.assessment(question, area_title='Lăng Tự Đức',
                    scene_title='Bi Đình', artifact_title='Bia Khiêm Cung Ký'), question)

    def test_missing_artifact_does_not_substitute_a_scene_or_area(self):
        question = 'Cổ vật này có từ năm nào?'
        self.assertEqual(self.assessment(question, area_title='Lăng Tự Đức',
                                         scene_title='Bi Đình'), question)

    def test_missing_context_does_not_invent_a_place(self):
        self.assertEqual(self.assessment('Giá vé ở đây bao nhiêu?'), 'Giá vé ở đây bao nhiêu?')

    def test_generic_reference_uses_selected_artifact_or_scene(self):
        for context, title in (({'artifact_title': 'Bia Khiêm Cung Ký'}, 'Bia Khiêm Cung Ký'),
                               ({'scene_title': 'Bi Đình'}, 'Bi Đình')):
            with self.subTest(context=context):
                query = self.assessment('Đây là gì?', area_title='Lăng Tự Đức', **context)
                self.assertIn(title, query)
                self.assertIn('Lăng Tự Đức', query)

    def test_long_query_reserves_space_for_place_and_stays_bounded(self):
        query = self.assessment('Giá vé ở đây bao nhiêu? ' + 'Thông tin bổ sung. ' * 40,
                                area_title='Lăng Tự Đức', artifact_title='Bia Khiêm Cung Ký')
        self.assertIn('Lăng Tự Đức', query)
        self.assertLessEqual(len(query), 400)

    def test_missing_scene_does_not_substitute_selected_artifact(self):
        self.assertEqual(self.assessment('Cảnh này có gì?', area_title='Lăng Tự Đức',
            artifact_title='Bia Khiêm Cung Ký'), 'Cảnh này có gì?')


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

    async def test_web_search_and_source_grader_receive_the_same_verified_place(self):
        question = 'Giá vé ở đây bao nhiêu tiền?'
        assessment = web.search_assessment(question, area_title='Lăng Tự Đức',
                                           artifact_title='Bia Khiêm Cung Ký')
        source = web.WebEvidence('WEB-ticket', 'Thông tin vé tham quan Lăng Tự Đức.',
            'Vé tham quan', 'https://vi.wikipedia.org/wiki/Lang_Tu_Duc', 'lang-tu-duc')
        generate = Mock(side_effect=lambda **kw: json.dumps(
            {'grades': [{'source_id': source.id, 'coverage': 'sufficient'}]}
            if kw.get('web_grade_schema') else
            {'coverage': 'none', 'queries': [], 'resolved_question': question, 'subject_names': []}))
        with patch.object(web, '_lookup', AsyncMock(
                return_value=web.ResearchResult((source,), 'available'))) as lookup:
            result = await web.research_heritage(question, 'Lăng Tự Đức', (),
                area_id='lang-tu-duc', context='', focus='Bia Khiêm Cung Ký',
                generate=generate, generation_details=self.details, assessment=assessment)
        query = lookup.call_args.args[0][0]
        graded_question = json.loads(generate.call_args.kwargs['question'])['question']
        self.assertIn('Lăng Tự Đức', query)
        self.assertNotIn('Bia Khiêm Cung Ký', query)
        self.assertEqual(graded_question, query)
        self.assertEqual(result.evidence, (source,))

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
        self.assertEqual(generate.call_count, 2)  # Initial assessment and a plan after the empty lookup.
        lookup.assert_awaited_once()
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
                    return_value=web.ResearchResult((wrong,), 'available'))):
                result = await web.research_heritage('Tự Đức có mấy người con?', 'Lăng Tự Đức', (),
                    area_id='lang-tu-duc', context='', focus='', generate=lambda **kw: json.dumps(
                        {'grades': [{'source_id': wrong.id, 'coverage': coverage}]}
                        if kw.get('web_grade_schema') else {'coverage': 'none', 'queries': []}),
                    generation_details=self.details,
                    assessment=web.EvidenceAssessment('none', ('Tự Đức con cái',),
                        'Tự Đức có mấy người con?', ('Tự Đức',)))
                self.assertEqual(result.evidence, ())

    async def test_verified_web_excerpt_retains_its_source(self):
        source = web.WebEvidence('WEB-right', 'Tự Đức không có con ruột.', 'Tự Đức',
            'https://vi.wikipedia.org/wiki/Tu_Duc', 'lang-tu-duc')
        with patch.object(web, '_lookup', AsyncMock(
                return_value=web.ResearchResult((source,), 'available'))):
            result = await web.research_heritage('Tự Đức có con không?', 'Lăng Tự Đức', (),
                area_id='lang-tu-duc', context='', focus='', generate=lambda **kw: json.dumps(
                    {'grades': [{'source_id': source.id, 'coverage': 'sufficient'}]}
                    if kw.get('web_grade_schema') else {'coverage': 'none', 'queries': []}),
                generation_details=self.details, assessment=web.EvidenceAssessment('none'))
        self.assertEqual(result.evidence, (source,))


if __name__ == '__main__':
    unittest.main()
