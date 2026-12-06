"""Citation aliases stay inside the LLM exchange, for both provider adapters."""
import importlib
import json
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, contextmanager
from threading import Barrier
from types import SimpleNamespace
from unittest.mock import Mock, patch

from apps.backend.integrations import llm as core_llm

# Both legacy and current observability modules define the same collectors.
with patch('prometheus_client.REGISTRY.register'):
    ai_llm = importlib.import_module('apps.backend.integrations.providers.llm')
PROVIDERS = (core_llm, ai_llm)


def outcome(source_ids):
    return json.dumps({'answer_type': 'answered', 'answer': 'Evidence-backed answer.',
                       'source_ids': source_ids, 'follow_up_questions': ['Another question?']})


class LLMCitationTests(unittest.TestCase):
    def cases(self):
        for provider in PROVIDERS:
            for backend in ('llama_server', 'llama_cpp'):
                for entrypoint in ('generate_response', 'generate_response_with_details'):
                    yield provider, backend, entrypoint

    @contextmanager
    def inference(self, provider, backend, reply, *, finish_reason='stop'):
        requests = []

        def completion(request):
            requests.append(request)
            answer = reply(request) if callable(reply) else reply
            return {'model': 'test-model', 'usage': {'total_tokens': 23}, 'choices': [
                {'message': {'content': answer}, 'finish_reason': finish_reason}]}

        def post(url, *, json, timeout):
            payload = completion(json)
            return SimpleNamespace(raise_for_status=lambda: None, json=lambda: payload)

        model = Mock(model_path='test-model', n_ctx=Mock(return_value=4096))
        model.create_chat_completion.side_effect = lambda **kwargs: completion(kwargs)
        with ExitStack() as stack:
            stack.enter_context(patch.object(provider, 'get_model', return_value=(model, None, backend)))
            stack.enter_context(patch.object(provider, '_count_prompt_tokens', return_value=1000))
            stack.enter_context(patch.object(provider, 'llama_http_post', side_effect=post))
            yield requests

    def generate(self, provider, entrypoint, context, **kwargs):
        result = getattr(provider, entrypoint)(
            question='Question mentions [Passage original] and https://example.org/question',
            context=context, **kwargs)
        return result if isinstance(result, str) else result.answer

    def test_short_headers_schema_and_long_original_url_restoration(self):
        url = 'https://example.org/heritage/' + 'long-path-' * 80 + '?language=vi&item=42'
        original = f'[Passage {url}]\nTitle: Heritage\nSource URL: {url}\nUnchanged evidence.'
        for provider, backend, entrypoint in self.cases():
            with self.subTest(provider=provider.__name__, backend=backend, entrypoint=entrypoint), \
                    self.inference(provider, backend, outcome(['1'])) as requests:
                answer = self.generate(provider, entrypoint, original, conversation=True)
                self.assertEqual(json.loads(answer), json.loads(outcome([url])))
                request = requests[0]
                body = request['messages'][-1]['content']
                self.assertIn(f'[Passage 1]\nTitle: Heritage\nSource URL: {url}\nUnchanged evidence.', body)
                self.assertNotIn(f'[Passage {url}]', body)
                self.assertIn('Question mentions [Passage original] and https://example.org/question', body)
                ids = request['response_format']['schema']['properties']['source_ids']
                self.assertEqual(ids['items']['enum'], ['1'])
                self.assertEqual(ids['maxItems'], 1)
                self.assertEqual(provider.get_generation_details().token_usage, 23)

    def test_duplicate_headers_share_alias_without_replacing_evidence_references(self):
        context = '[Passage 2]\nInline [Passage 2] stays.\n[Passage 1]\nSecond.\n[Passage 2]\nThird.'
        for provider, backend, entrypoint in self.cases():
            with self.subTest(provider=provider.__name__, backend=backend, entrypoint=entrypoint), \
                    self.inference(provider, backend, outcome(['1', '2'])) as requests:
                answer = self.generate(provider, entrypoint, context, conversation=True)
                self.assertEqual(json.loads(answer)['source_ids'], ['2', '1'])
                self.assertIn('[Passage 1]\nInline [Passage 2] stays.\n[Passage 2]\nSecond.\n[Passage 1]\nThird.',
                              requests[0]['messages'][-1]['content'])
                ids = requests[0]['response_format']['schema']['properties']['source_ids']
                self.assertEqual(ids['items']['enum'], ['1', '2'])
                self.assertEqual(ids['maxItems'], 2)

    def test_unknown_and_mixed_aliases_are_rejected_not_filtered(self):
        for provider, backend, entrypoint in self.cases():
            for citations in (['999'], ['1', '999'], ['1', 'PSG-original'], ['1', 1]):
                with self.subTest(provider=provider.__name__, backend=backend, entrypoint=entrypoint,
                                  citations=citations), self.inference(provider, backend, outcome(citations)):
                    with self.assertRaises(ValueError):
                        self.generate(provider, entrypoint, '[Passage PSG-original]\nEvidence.', conversation=True)

    def test_empty_context_cannot_accept_invented_alias(self):
        for provider, backend, entrypoint in self.cases():
            with self.subTest(provider=provider.__name__, backend=backend, entrypoint=entrypoint), \
                    self.inference(provider, backend, outcome(['1'])):
                with self.assertRaises(ValueError):
                    self.generate(provider, entrypoint, '', conversation=True)

    def test_empty_citations_do_not_introduce_a_new_citation_requirement(self):
        for provider, backend, entrypoint in self.cases():
            with self.subTest(provider=provider.__name__, backend=backend, entrypoint=entrypoint), \
                    self.inference(provider, backend, outcome([])):
                answer = self.generate(provider, entrypoint, '[Passage original]\nEvidence.', conversation=True)
                self.assertEqual(json.loads(answer)['source_ids'], [])

    def test_existing_source_label_normalization_is_preserved(self):
        for provider, backend, entrypoint in self.cases():
            with self.subTest(provider=provider.__name__, backend=backend, entrypoint=entrypoint), \
                    self.inference(provider, backend, outcome(['[Passage 1]', ' 1 '])):
                answer = self.generate(provider, entrypoint, '[Passage original]\nEvidence.', conversation=True)
                self.assertEqual(json.loads(answer)['source_ids'], ['original'])

    def test_sequential_requests_do_not_reuse_previous_aliases(self):
        for provider, backend, entrypoint in self.cases():
            with self.subTest(provider=provider.__name__, backend=backend, entrypoint=entrypoint), \
                    self.inference(provider, backend, outcome(['2'])):
                answer = self.generate(provider, entrypoint,
                                       '[Passage first]\nOne.\n[Passage second]\nTwo.', conversation=True)
                self.assertEqual(json.loads(answer)['source_ids'], ['second'])
                with self.assertRaises(ValueError):
                    self.generate(provider, entrypoint, '[Passage other]\nOnly one.', conversation=True)

    def test_concurrent_requests_restore_their_own_ids(self):
        for provider, backend, entrypoint in self.cases():
            barrier = Barrier(2)

            def reply(request):
                barrier.wait(timeout=5)
                return outcome(['1'])

            with self.subTest(provider=provider.__name__, backend=backend, entrypoint=entrypoint), \
                    self.inference(provider, backend, reply), ThreadPoolExecutor(max_workers=2) as pool:
                futures = [pool.submit(self.generate, provider, entrypoint,
                                       f'[Passage request-{index}]\nEvidence.', conversation=True)
                           for index in range(2)]
                for index, future in enumerate(futures):
                    self.assertEqual(json.loads(future.result(timeout=10))['source_ids'], [f'request-{index}'])

    def test_truncated_json_and_finish_details_are_preserved(self):
        for provider in PROVIDERS:
            for backend in ('llama_server', 'llama_cpp'):
                incomplete = '{"answer_type":"answered","answer":"cut'
                for raw, expected in ((incomplete, incomplete), (outcome(['1']), outcome(['original']))):
                    with self.subTest(provider=provider.__name__, backend=backend, raw=raw), \
                            self.inference(provider, backend, raw, finish_reason='length'):
                        result = provider.generate_response_with_details(
                            'Question', '[Passage original]\nEvidence.', conversation=True)
                        self.assertTrue(result.truncated)
                        self.assertEqual(result.finish_reason, 'length')
                        self.assertTrue(provider.get_generation_details().truncated)
                        self.assertEqual(result.answer, expected)

    def test_non_conversation_modes_keep_raw_context(self):
        context = '[Passage original]\nReference: https://example.org/source'
        raw = outcome(['original'])
        for provider, backend, entrypoint in self.cases():
            for mode in ({}, {'web_grade_schema': {'type': 'object'}}, {'rewrite': True}):
                with self.subTest(provider=provider.__name__, backend=backend, entrypoint=entrypoint, mode=mode), \
                        self.inference(provider, backend, raw) as requests:
                    self.assertEqual(self.generate(provider, entrypoint, context, **mode), raw)
                    if not mode.get('rewrite'):
                        self.assertIn(context, requests[0]['messages'][-1]['content'])

    def test_research_grade_aliases_headers_without_remapping_grader_output(self):
        for provider, backend, entrypoint in self.cases():
            with self.subTest(provider=provider.__name__, backend=backend, entrypoint=entrypoint), \
                    self.inference(provider, backend, '{"coverage":"sufficient","queries":[]}') as requests:
                answer = self.generate(provider, entrypoint, '[Passage original]\nEvidence.', research_grade=True)
                self.assertEqual(json.loads(answer), {'coverage': 'sufficient', 'queries': []})
                self.assertIn('[Passage 1]\nEvidence.', requests[0]['messages'][-1]['content'])
                self.assertNotIn('[Passage original]\nEvidence.', requests[0]['messages'][-1]['content'])


if __name__ == '__main__':
    unittest.main()
