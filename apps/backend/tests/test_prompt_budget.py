"""Token budgeting preserves cited excerpts and reserves the whole prompt overhead."""
import importlib
import json
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from apps.backend.core import llm


def byte_tokens(messages):
    # A deterministic tokenizer double: Vietnamese and ASCII have different costs.
    return sum(len(item['content'].encode('utf-8')) + 8 for item in messages)


class PromptBudgetTests(unittest.TestCase):
    def setUp(self):
        self.module = importlib.import_module('apps.backend.core.prompt_budget')

    def test_small_prompt_is_preserved(self):
        context = '[Passage a]\nGiá vé 150.000 đồng.'
        messages = [{'role': 'system', 'content': 'Chỉ dùng nguồn.'},
                    {'role': 'user', 'content': f'Nguồn: {context}\nCâu hỏi: Giá vé?'}]
        fitted, evidence, count = self.module.fit_evidence_messages(
            messages, context, 'Giá vé?', max_prompt_tokens=1000, count_tokens=byte_tokens)
        self.assertEqual(fitted, messages)
        self.assertEqual(evidence, context)
        self.assertEqual(count, byte_tokens(messages))

    def test_long_evidence_is_selected_by_question_with_full_prompt_accounted(self):
        fact = 'Giá vé tham quan là 150.000 đồng mỗi người lớn.'
        context = '[Passage scene]\n' + 'Cảnh quan nhiều cây xanh.\n' * 200 + '\n[Passage ticket]\n' + fact
        history = {'role': 'assistant', 'content': 'Bạn đang xem Lăng Tự Đức.'}
        messages = [{'role': 'system', 'content': 'Chỉ dùng nguồn đã cite.'}, history,
                    {'role': 'user', 'content': f'Nguồn: {context}\nCâu hỏi: Giá vé bao nhiêu?'}]
        original = [dict(item) for item in messages]
        fitted, evidence, count = self.module.fit_evidence_messages(
            messages, context, 'Giá vé bao nhiêu?', max_prompt_tokens=700, count_tokens=byte_tokens)
        self.assertIn(fact, evidence)
        self.assertIn('[Passage ticket]', evidence)
        self.assertEqual(fitted[0], messages[0])
        self.assertEqual(fitted[1], history)
        self.assertTrue(fitted[-1]['content'].endswith('Câu hỏi: Giá vé bao nhiêu?'))
        self.assertLessEqual(count, 700)
        self.assertEqual(count, byte_tokens(fitted))
        self.assertEqual(messages, original)

    def test_unfit_fixed_prompt_is_rejected_without_truncating_question(self):
        messages = [{'role': 'user', 'content': 'Câu hỏi rất dài. ' * 200}]
        with self.assertRaises(self.module.PromptBudgetError):
            self.module.fit_evidence_messages(messages, '', 'Câu hỏi',
                max_prompt_tokens=100, count_tokens=byte_tokens)


class ProviderPromptBudgetTests(unittest.TestCase):
    def test_provider_reserves_output_and_only_allows_citations_in_fitted_context(self):
        context = '[Passage scenery]\n' + 'Cây xanh. ' * 700 + '\n[Passage ticket]\nGiá vé 150.000 đồng.'
        fitted = '[Passage ticket]\nGiá vé 150.000 đồng.'

        def fit(messages, source, question, **kwargs):
            self.assertLessEqual(kwargs['max_prompt_tokens'] + 280, 4096)
            copied = [dict(item) for item in messages]
            # Inputs use short aliases by this point.
            selected = fitted.replace('ticket', '2')
            copied[-1]['content'] = copied[-1]['content'].replace(source, selected)
            return copied, selected, 900

        reply = json.dumps({'answer_type': 'answered', 'answer': 'Giá vé 150.000 đồng.', 'source_ids': ['2']})
        with (patch.object(llm, 'get_model', return_value=(None, None, 'llama_server')),
              patch.object(llm, 'fit_evidence_messages', side_effect=fit),
              patch.object(llm, '_llama_server_generate', return_value=reply) as generate):
            result = llm.generate_response('Giá vé bao nhiêu?', context, max_tokens=280, conversation=True)
        self.assertEqual(json.loads(result)['source_ids'], ['ticket'])
        schema = generate.call_args.kwargs['response_format']['schema']
        self.assertEqual(schema['properties']['source_ids']['items']['enum'], ['2'])
        self.assertNotIn('Cây xanh.', generate.call_args.args[0][-1]['content'])

    def test_server_uses_its_chat_template_and_tokenizer(self):
        calls = []

        def post(url, *, json, timeout):
            calls.append((url, json))
            payload = {'prompt': 'Rendered prompt'} if url.endswith('/apply-template') else {'tokens': [10, 11, 12]}
            return SimpleNamespace(raise_for_status=lambda: None, json=lambda: payload)

        with patch.object(llm, 'llama_http_post', side_effect=post):
            count = llm._count_prompt_tokens([{'role': 'user', 'content': 'Chào'}], None, 'llama_server')
        self.assertEqual(count, 3)
        self.assertEqual(calls[0][1]['chat_template_kwargs'], {'enable_thinking': False})
        self.assertEqual(calls[1][1]['content'], 'Rendered prompt')
        self.assertTrue(calls[1][1]['parse_special'])

    def test_tokenizer_failure_never_sends_an_unbounded_completion(self):
        with (patch.object(llm, 'get_model', return_value=(None, None, 'llama_server')),
              patch.object(llm, '_count_prompt_tokens', side_effect=RuntimeError('tokenizer unavailable')),
              patch.object(llm, '_llama_server_generate') as generate,
              self.assertRaises(RuntimeError)):
            llm.generate_response('Giá vé?', '[Passage a]\nGiá vé 150.000 đồng.', conversation=True)
        generate.assert_not_called()


if __name__ == '__main__':
    unittest.main()
