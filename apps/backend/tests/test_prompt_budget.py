"""Token budgeting preserves cited excerpts and reserves the whole prompt overhead."""
import importlib
import json
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from apps.backend.integrations import llm


def byte_tokens(messages):
    # A deterministic tokenizer double: Vietnamese and ASCII have different costs.
    return sum(len(item['content'].encode('utf-8')) + 8 for item in messages)


class PromptBudgetTests(unittest.TestCase):
    def setUp(self):
        self.module = importlib.import_module('apps.backend.ai.answering.prompt_budget')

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

    def test_repeated_context_inside_original_question_is_preserved(self):
        context = '[Passage a]\n' + 'Cảnh quan xanh mát.\n' * 20 + 'Giá vé 150.000 đồng.'
        original_question = f'Đoạn này nói gì: {context}'

        def render(source):
            return [{'role': 'user', 'content': f'Yêu cầu gốc: {original_question}\nNguồn: {source}'}]

        fitted, evidence, count = self.module.fit_evidence_messages(
            render(context), context, 'Giá vé?', max_prompt_tokens=1000,
            count_tokens=byte_tokens, render_messages=render)
        self.assertIn(f'Yêu cầu gốc: {original_question}', fitted[0]['content'])
        self.assertTrue(fitted[0]['content'].endswith(f'Nguồn: {evidence}'))
        self.assertLessEqual(count, 1000)

    def test_invalid_counts_budgets_and_unsafe_context_are_rejected(self):
        for limit, count in ((0, 20), (10, float('nan')), (10, -1), (10, True)):
            with self.subTest(limit=limit, count=count), self.assertRaises(self.module.PromptBudgetError):
                self.module.fit_evidence_messages([{'role': 'user', 'content': 'hi'}], '', 'hi',
                    max_prompt_tokens=limit, count_tokens=lambda _, value=count: value)
        for context in ('raw text ' * 100, '[Passage a]\n' + 'X ' * 200):
            messages = [{'role': 'user', 'content': context}]
            with self.subTest(context=context[:12]), self.assertRaises(self.module.PromptBudgetError):
                self.module.fit_evidence_messages(messages, context, 'Q', max_prompt_tokens=50,
                    count_tokens=lambda values: 10 if '[Passage budget]' in values[-1]['content'] else 500)

    def test_ambiguous_slot_without_renderer_is_rejected(self):
        context = '[Passage a]\nTư liệu.'
        with self.assertRaises(self.module.PromptBudgetError):
            self.module.fit_evidence_messages([{'role': 'user', 'content': context * 2}], context, 'Q',
                max_prompt_tokens=10, count_tokens=byte_tokens)


class ProviderPromptBudgetTests(unittest.TestCase):
    def setUp(self):
        token = llm.generation_details.set(None)
        self.addCleanup(llm.generation_details.reset, token)

    def test_server_generation_measures_prompt_and_retains_prompt_references_end_to_end(self):
        calls = []
        fact = 'Giá vé tham quan là 150.000 đồng.'
        context = '[Passage scenery]\n' + 'Cảnh quan xanh mát.\n' * 500 + '\n[Passage ticket]\n' + fact
        reply = json.dumps({'answer_type': 'answered', 'answer': fact})

        def post(url, *, json: dict, timeout):
            calls.append((url, json))
            if url.endswith('/apply-template'):
                payload = {'prompt': '\n'.join(item['content'] for item in json['messages'])}
            elif url.endswith('/tokenize'):
                payload = {'tokens': list(json['content'].encode('utf-8'))}
            else:
                self.assertIn(fact, json['messages'][-1]['content'])
                self.assertLessEqual(byte_tokens(json['messages']) + json['max_tokens'] + 64, 8192)
                payload = {'choices': [{'message': {'content': reply}, 'finish_reason': 'stop'}]}
            return SimpleNamespace(raise_for_status=lambda: None, json=lambda: payload)

        with (patch.dict('os.environ', {'LLM_CONTEXT_TOKENS': '8192', 'LLM_PROMPT_SAFETY_TOKENS': '64'}),
              patch.object(llm, 'get_model', return_value=(None, None, 'llama_server')),
              patch.object(llm, 'llama_http_post', side_effect=post)):
            answer = llm.generate_response('Giá vé bao nhiêu?', context, max_tokens=280, conversation=True)
        self.assertEqual(answer, reply)
        self.assertIn('ticket', llm.get_generation_details().prompt_passage_ids)
        self.assertGreater(len(calls), 3)
        self.assertEqual(sum(url.endswith('/v1/chat/completions') for url, _ in calls), 1)

    def test_provider_reserves_output_and_retains_only_fitted_sources(self):
        context = '[Passage scenery]\n' + 'Cây xanh. ' * 700 + '\n[Passage ticket]\nGiá vé 150.000 đồng.'
        fitted = '[Passage ticket]\nGiá vé 150.000 đồng.'

        def fit(messages, source, question, **kwargs):
            self.assertLessEqual(kwargs['max_prompt_tokens'] + 280, 4096)
            copied = [dict(item) for item in messages]
            # Inputs use short aliases by this point.
            selected = fitted.replace('ticket', '2')
            copied[-1]['content'] = copied[-1]['content'].replace(source, selected)
            return copied, selected, 900

        reply = json.dumps({'answer_type': 'answered', 'answer': 'Giá vé 150.000 đồng.'})
        with (patch.object(llm, 'get_model', return_value=(None, None, 'llama_server')),
              patch.object(llm, 'fit_evidence_messages', side_effect=fit),
              patch.object(llm, '_llama_server_generate', return_value=reply) as generate):
            result = llm.generate_response('Giá vé bao nhiêu?', context, max_tokens=280, conversation=True)
        self.assertEqual(result, reply)
        self.assertEqual(llm.get_generation_details().prompt_passage_ids, ('ticket',))
        schema = generate.call_args.kwargs['response_format']['schema']
        self.assertEqual(set(schema['properties']), {'answer_type', 'answer'})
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

    def test_embedded_counter_uses_the_same_registered_formatter_as_generation(self):
        def formatter(*, messages):
            return SimpleNamespace(prompt='ACTUAL CHATML', added_special=False)

        # Official handlers close over the selected formatter under this name.
        chat_formatter = formatter

        def official_handler(**kwargs):
            return chat_formatter(messages=kwargs['messages'])

        module = SimpleNamespace(get_chat_completion_handler=Mock(return_value=official_handler))
        model = SimpleNamespace(chat_handler=None, _chat_handlers={}, chat_format='chatml',
                                metadata={'tokenizer.chat_template': 'DIFFERENT TEMPLATE'},
                                tokenize=Mock(return_value=[1, 2, 3, 4]))
        with patch.dict('sys.modules', {'llama_cpp.llama_chat_format': module}):
            self.assertEqual(llm._count_prompt_tokens([], model, 'llama_cpp'), 4)
        module.get_chat_completion_handler.assert_called_once_with('chatml')
        model.tokenize.assert_called_once_with(b'ACTUAL CHATML', add_bos=True, special=True)

    def test_embedded_model_context_size_caps_configured_budget(self):
        with patch.dict('os.environ', {'LLM_CONTEXT_TOKENS': '8192', 'LLM_PROMPT_SAFETY_TOKENS': '64'}):
            self.assertEqual(llm._prompt_token_limit(280, SimpleNamespace(n_ctx=lambda: 4096), 'llama_cpp'), 3752)

    def test_invalid_server_tokenization_responses_fail_closed(self):
        for payload in ({'prompt': ''}, {'tokens': ['not-an-id']}, {'tokens': []}):
            responses = [payload] if 'prompt' in payload else [{'prompt': 'rendered'}, payload]
            with (self.subTest(payload=payload),
                  patch.object(llm, 'llama_http_post', side_effect=[
                      SimpleNamespace(raise_for_status=lambda: None, json=lambda value=value: value)
                      for value in responses]), self.assertRaises(ValueError)):
                llm._count_prompt_tokens([], None, 'llama_server')

    def test_tokenization_deadline_and_invalid_config_stop_before_completion(self):
        with (patch.object(llm.time, 'monotonic', side_effect=[0.0, 10.0]),
              patch.object(llm, 'llama_http_post') as post, self.assertRaises(TimeoutError)):
            llm._count_prompt_tokens([], None, 'llama_server')
        post.assert_not_called()
        for config in ({'LLM_CONTEXT_TOKENS': '0'}, {'LLM_PROMPT_SAFETY_TOKENS': '-1'}):
            with self.subTest(config=config), patch.dict('os.environ', config), self.assertRaises(ValueError):
                llm._prompt_token_limit(280, None, 'llama_server')

    def test_custom_embedded_handler_without_formatter_is_rejected(self):
        model = SimpleNamespace(chat_handler=lambda **kwargs: None)
        with (patch.dict('sys.modules', {'llama_cpp.llama_chat_format': SimpleNamespace(
                get_chat_completion_handler=lambda _: None)}), self.assertRaises(ValueError)):
            llm._count_prompt_tokens([], model, 'llama_cpp')


if __name__ == '__main__':
    unittest.main()
