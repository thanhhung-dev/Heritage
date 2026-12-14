"""Open web retrieval keeps source verification and URL validation."""
import json
import os
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

import httpx

from apps.backend.services import web_research as web


class OpenWebPolicyTests(unittest.IsolatedAsyncioTestCase):
    async def test_default_and_empty_domain_settings_search_the_open_web(self):
        for setting in (None, ''):
            with self.subTest(setting=setting):
                env = {'TAVILY_API_KEY': 'test', 'WEB_RESEARCH_ENABLED': 'true'}
                if setting is not None:
                    env['WEB_RESEARCH_DOMAINS'] = setting
                with patch.dict(os.environ, env, clear=True), patch.dict(web._CACHE, {}, clear=True), \
                        patch.object(web, '_lookup', AsyncMock(return_value=web.ResearchResult(
                            status='not_found'))) as lookup:
                    await web.research_heritage('Giá vé Lăng Tự Đức?', '', (), area_id='', context='',
                        focus='', generate=Mock(return_value=json.dumps({'coverage': 'none', 'queries': []})),
                        generation_details=lambda: SimpleNamespace(truncated=False),
                        assessment=web.EvidenceAssessment('none'))
                lookup.assert_awaited_once()
                self.assertEqual(lookup.call_args.kwargs['domains'], ())

    async def test_new_public_domain_can_be_extracted_without_include_domains(self):
        url = 'https://tickets.example.org/hue'
        text = 'Giá vé tham quan Lăng Tự Đức được công bố tại quầy bán vé của di tích.'
        requests = []

        def respond(request):
            requests.append(request)
            row = ({'url': url, 'title': 'Vé tham quan', 'content': text}
                   if request.url.path == '/search' else {'url': url, 'raw_content': text})
            return httpx.Response(200, json={'results': [row]})

        original = httpx.AsyncClient
        with patch.object(web.httpx, 'AsyncClient', side_effect=lambda **kw: original(
                transport=httpx.MockTransport(respond), **kw)):
            result = await web._lookup(['Giá vé Lăng Tự Đức'], area_id='', names=(), focus='',
                domains=(), api_key='test')
        self.assertEqual(result.status, 'available')
        self.assertEqual(result.evidence[0].url, url)
        self.assertEqual(result.evidence[0].text, text)
        self.assertNotIn('include_domains', json.loads(requests[0].content))
        self.assertEqual(json.loads(requests[1].content)['urls'], [url])

    async def test_optional_domain_restriction_is_still_explicitly_supported(self):
        with patch.dict(os.environ, {'TAVILY_API_KEY': 'test', 'WEB_RESEARCH_ENABLED': 'true',
                                   'WEB_RESEARCH_DOMAINS': 'tickets.example.org'}, clear=True), \
                patch.dict(web._CACHE, {}, clear=True), \
                patch.object(web, '_lookup', AsyncMock(return_value=web.ResearchResult())) as lookup:
            await web.research_heritage('Giá vé?', '', (), area_id='', context='', focus='',
                generate=Mock(return_value=json.dumps({'coverage': 'none', 'queries': []})),
                generation_details=lambda: SimpleNamespace(truncated=False), assessment=web.EvidenceAssessment('none'))
        self.assertEqual(lookup.call_args.kwargs['domains'], ('tickets.example.org',))
        self.assertIsNone(web._allowed_url('https://other.example.org/page', ('tickets.example.org',)))

    async def test_open_web_still_grades_and_rejects_irrelevant_sources(self):
        source = web.WebEvidence('WEB-a', 'Thông tin của một địa điểm khác.', 'Vé',
                                 'https://tickets.example.org/hue', '')
        generate = Mock(side_effect=lambda **kw: json.dumps(
            {'grades': [{'source_id': 'WEB-a', 'coverage': 'none'}]}
            if kw.get('web_grade_schema') else {'coverage': 'none', 'queries': []}))
        with patch.dict(os.environ, {'TAVILY_API_KEY': 'test', 'WEB_RESEARCH_ENABLED': 'true'}, clear=True), \
                patch.dict(web._CACHE, {}, clear=True), \
                patch.object(web, '_lookup', AsyncMock(return_value=web.ResearchResult((source,), 'available'))):
            result = await web.research_heritage('Giá vé Lăng Tự Đức?', '', (), area_id='', context='',
                focus='', generate=generate, generation_details=lambda: SimpleNamespace(truncated=False),
                assessment=web.EvidenceAssessment('none'))
        self.assertEqual(generate.call_count, 3)  # Scope, source grading and a follow-up plan.
        self.assertEqual(result.evidence, ())


class PublicWebUrlTests(unittest.TestCase):
    def test_public_host_outside_the_old_six_domains_is_accepted(self):
        self.assertEqual(web._allowed_url('https://tickets.example.org/page#price', ()),
                         'https://tickets.example.org/page')

    def test_malformed_urls_credentials_and_private_hosts_are_rejected(self):
        for url in ('file:///etc/passwd', 'javascript:alert(1)', 'https:///missing-host',
                    'https://user:password@example.org', 'https://example.org:8080/a',
                    'https://localhost/a', 'https://service.local/a', 'https://service.internal/a',
                    'https://127.0.0.1/a', 'https://10.0.0.1/a', 'https://169.254.169.254/a',
                    'https://[::1]/a', 'https://[fc00::1]/a', 'https://127.1/a',
                    'https://127.0.0.01/a', 'https://0x7f.0.0.1/a', 'https://example..org/a',
                    'https://-bad.example.org/a', 'https://bad-.example.org/a'):
            with self.subTest(url=url):
                self.assertIsNone(web._allowed_url(url, ()))
