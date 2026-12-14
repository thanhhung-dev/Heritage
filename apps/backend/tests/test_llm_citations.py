"""Prompt references are tracked independently of the generated answer."""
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


def outcome():
    return json.dumps({'answer_type': 'answered', 'answer': 'Evidence-backed answer.'})


class LLMCitationTests(unittest.TestCase):
    def setUp(self):
        token = core_llm.generation_details.set(None)
        self.addCleanup(core_llm.generation_details.reset, token)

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

    def test_short_headers_keep_original_prompt_references(self):
        url = 'https://example.org/heritage/' + 'long-path-' * 80 + '?language=vi&item=42'
        original = f'[Passage {url}]\nTitle: Heritage\nSource URL: {url}\nUnchanged evidence.'
        for provider, backend, entrypoint in self.cases():
            with self.subTest(provider=provider.__name__, backend=backend, entrypoint=entrypoint), \
                    self.inference(provider, backend, outcome()) as requests:
                answer = self.generate(provider, entrypoint, original, conversation=True)
                self.assertEqual(answer, outcome())
                request = requests[0]
                body = request['messages'][-1]['content']
                self.assertIn(f'[Passage 1]\nTitle: Heritage\nSource URL: {url}\nUnchanged evidence.', body)
                self.assertNotIn(f'[Passage {url}]', body)
                self.assertIn('Question mentions [Passage original] and https://example.org/question', body)
                self.assertEqual(set(request["response_format"]["schema"]["properties"]), {"answer_type", "answer"})
                self.assertEqual(provider.get_generation_details().prompt_passage_ids, (url,))
                self.assertEqual(provider.get_generation_details().token_usage, 23)

    def test_duplicate_headers_share_alias_without_replacing_evidence_references(self):
        context = '[Passage 2]\nInline [Passage 2] stays.\n[Passage 1]\nSecond.\n[Passage 2]\nThird.'
        for provider, backend, entrypoint in self.cases():
            with self.subTest(provider=provider.__name__, backend=backend, entrypoint=entrypoint), \
                    self.inference(provider, backend, outcome()) as requests:
                answer = self.generate(provider, entrypoint, context, conversation=True)
                self.assertEqual(answer, outcome())
                self.assertIn('[Passage 1]\nInline [Passage 2] stays.\n[Passage 2]\nSecond.\n[Passage 1]\nThird.',
                              requests[0]['messages'][-1]['content'])
                self.assertEqual(set(provider.get_generation_details().prompt_passage_ids), {"1", "2"})

    def test_concurrent_requests_restore_their_own_ids(self):
        for provider, backend, entrypoint in self.cases():
            barrier = Barrier(2)

            def reply(request):
                barrier.wait(timeout=5)
                return outcome()

            with self.subTest(provider=provider.__name__, backend=backend, entrypoint=entrypoint), \
                    self.inference(provider, backend, reply), ThreadPoolExecutor(max_workers=2) as pool:
                def generate(index):
                    self.generate(provider, entrypoint, f"[Passage request-{index}]\nEvidence.", conversation=True)
                    return provider.get_generation_details().prompt_passage_ids

                self.assertEqual(list(pool.map(generate, range(2))), [("request-0",), ("request-1",)])

    def test_truncated_json_and_finish_details_are_preserved(self):
        for provider in PROVIDERS:
            for backend in ('llama_server', 'llama_cpp'):
                incomplete = '{"answer_type":"answered","answer":"cut'
                for raw, expected in ((incomplete, incomplete), (outcome(), outcome())):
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
        raw = outcome()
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
