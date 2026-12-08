import json
import csv
import random
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from finetune_llm import gen_data
from finetune_llm.evaluate_finetuned_model import build_report, judge_rows, load_results
from finetune_llm.finetune import HERITAGE_SYSTEM, TrainerClass, build_user_message, format_assistant_json
from finetune_llm.quality import audit_records, compare_results, digest, parse_answer, summarize, validate_messages
from finetune_llm.test_model import load_eval_samples, parse_bot_json, run_predictions


def messages(source='[Passage 1]\nTài liệu giả định A.', question='Có gì?',
             answer='Có chi tiết A. Bạn muốn tìm hiểu thêm điều gì?', kind='answered'):
    return [{'role': 'system', 'content': HERITAGE_SYSTEM},
            {'role': 'user', 'content': build_user_message(source, question)},
            {'role': 'assistant', 'content': format_assistant_json(kind, answer)}]


def result(kind='answered', expected='answered', **extra):
    return {'sample_id': 'a', 'input_sha256': 'a', 'scenario': 'grounded',
            'ground_truth': 'A', 'expected_type': expected, 'generation_config': {'max_tokens': 100},
            'raw_json': format_assistant_json(kind, 'A. Bạn muốn biết gì thêm?'), **extra}


class DatasetQualityTests(unittest.TestCase):
    def test_current_scoped_prompt_is_allowed(self):
        sample = messages()
        sample[0]['content'] += '\nPhạm vi tour A.'
        self.assertEqual(validate_messages(sample, HERITAGE_SYSTEM), [])

    def test_old_prompt_missing_followup_and_bad_roles_are_detected(self):
        sample = messages(answer='A.')
        sample[0]['content'] = 'Prompt cũ'
        sample[1]['role'] = 'assistant'
        issues = validate_messages(sample, HERITAGE_SYSTEM)
        self.assertEqual(len(issues), 3)

    def test_wrong_structure_does_not_crash(self):
        for sample in [None, [], [1, 2, 3], [{'role': 'system', 'content': 1}] * 3]:
            self.assertTrue(validate_messages(sample, HERITAGE_SYSTEM))

    def test_duplicate_and_cross_split_sources_are_reported_despite_different_ids(self):
        train = messages()
        valid = messages(source='[Passage OTHER]\n  TÀI LIỆU giả định A. ', question='Một câu khác?')
        report = audit_records([train, train], [valid], HERITAGE_SYSTEM)
        self.assertTrue(any('mẫu trùng' in error for error in report['errors']))
        self.assertEqual(report['shared_sources'], 1)

    def test_disjoint_sources_pass(self):
        report = audit_records([messages()], [messages('[Passage 2]\nNguồn hoàn toàn khác.')], HERITAGE_SYSTEM)
        self.assertEqual(report['errors'], [])

    def test_source_in_prior_user_turn_is_included_in_leakage_audit(self):
        train = messages(source='[Passage a]\nNguồn chung.')
        train.extend(messages(source='[Passage b]\nNguồn khác.')[1:])
        valid = messages(source='[Passage c]\nNguồn chung.', question='Hỏi lại?')
        self.assertEqual(audit_records([train], [valid], HERITAGE_SYSTEM)['shared_sources'], 1)

    def test_conflicting_answers_to_same_training_input_are_duplicates(self):
        first = messages()
        second = messages(answer='Câu khác. Bạn muốn xem thêm không?')
        report = audit_records([first, second], [messages('Nguồn khác.')], HERITAGE_SYSTEM)
        self.assertTrue(any('mẫu trùng' in error for error in report['errors']))

    def test_split_links_overlapping_sources_transitively(self):
        rows = [
            {'question': 'Q1', 'context': "['A', 'B']"},
            {'question': 'Q2', 'context': "['B', 'C']"},
            {'question': 'Q3', 'context': 'C'},
            {'question': 'Q4', 'context': 'D'},
            {'question': 'Q5', 'context': 'E', 'web_context': 'W'},
            {'question': 'Q6', 'context': 'F', 'web_context': 'W'},
        ]
        train, valid = gen_data.split_source_rows(rows, 0.4, 42)
        for split in (train, valid):
            questions = {r['question'] for r in split}
            self.assertTrue(not questions & {'Q1', 'Q2', 'Q3'} or {'Q1', 'Q2', 'Q3'} <= questions)
            self.assertTrue(not questions & {'Q5', 'Q6'} or {'Q5', 'Q6'} <= questions)
        self.assertEqual((train, valid), gen_data.split_source_rows(rows, 0.4, 42))

    def test_group_by_document_metadata_keeps_paraphrases_together(self):
        rows = [{'question': 'Q1', 'context': 'A', 'document_id': 'doc'},
                {'question': 'Q2', 'context': 'B', 'document_id': 'doc'},
                {'question': 'Q3', 'context': 'C', 'document_id': 'other'}]
        train, valid = gen_data.split_source_rows(rows, 0.3, 42)
        self.assertTrue(any(len(split) == 2 and {r['document_id'] for r in split} == {'doc'} for split in (train, valid)))

    def test_unsplittable_or_missing_group_is_rejected(self):
        with self.assertRaises(ValueError):
            gen_data.split_source_rows([{'question': 'Q', 'context': 'A'}], 0.1, 42)
        with self.assertRaises(ValueError):
            gen_data.split_source_rows([{'question': 'Q', 'context': 'A'}], 0.1, 42, 'heritage_id')

    def test_custom_group_keeps_default_document_identity_constraints(self):
        rows = [{'question': 'Q1', 'context': 'A', 'source_url': 'https://example.test/shared', 'heritage_id': 'one'},
                {'question': 'Q2', 'context': 'B', 'source_url': 'https://example.test/shared', 'heritage_id': 'two'},
                {'question': 'Q3', 'context': 'C', 'source_url': 'https://example.test/other', 'heritage_id': 'three'}]
        train, valid = gen_data.split_source_rows(rows, 0.3, 42, 'heritage_id')
        for split in (train, valid):
            questions = {row['question'] for row in split}
            self.assertTrue(not questions & {'Q1', 'Q2'} or {'Q1', 'Q2'} <= questions)

    def test_legacy_no_becomes_valid_internal_signal(self):
        trainer = TrainerClass('', '', '', '')
        sample = trainer.csv_row_to_messages({'question': 'Ai?', 'context': '', 'answer': 'no'})
        self.assertEqual(parse_answer(sample[-1]['content'])['answer_type'], 'insufficient_evidence')
        self.assertEqual(validate_messages(sample, HERITAGE_SYSTEM), [])

    def test_csv_does_not_silently_discard_legacy_extra_json_fields(self):
        trainer = TrainerClass('', '', '', '')
        with self.assertRaises(ValueError):
            trainer.csv_row_to_messages({'question': 'Q', 'context': 'A',
                'answer': json.dumps({'answer_type': 'answered', 'answer': 'A?', 'source_ids': ['1']})})

    def test_csv_json_answer_preserves_both_internal_and_web_context(self):
        trainer = TrainerClass('', '', '', '')
        sample = trainer.csv_row_to_messages({'question': 'Nên xem gì?', 'context': 'Nguồn nội bộ A.',
            'web_context': 'Nguồn web B.', 'answer': format_assistant_json('answered', 'A. Bạn thích gì?')})
        self.assertIn('Nguồn nội bộ A.', sample[1]['content'])
        self.assertIn('Nguồn web B.', sample[1]['content'])

    def test_invalid_explicit_csv_type_is_not_inferred_as_answered(self):
        trainer = TrainerClass('', '', '', '')
        with self.assertRaises(ValueError):
            trainer.csv_row_to_messages({'question': 'Q', 'context': 'A', 'answer': 'A?', 'answer_type': 'typo'})

    def test_audit_cli_needs_no_model_dependencies(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            for name, text in [('train', 'A'), ('valid', 'B')]:
                (root / f'{name}.jsonl').write_text(json.dumps({'messages': messages(text)}), encoding='utf-8')
            completed = subprocess.run([sys.executable, '-m', 'finetune_llm.finetune', '--validate_only',
                '--train_file', str(root / 'train.jsonl'), '--valid_file', str(root / 'valid.jsonl')],
                capture_output=True, text=True)
            self.assertEqual(completed.returncode, 0, completed.stderr)
            self.assertIn('not_run', completed.stdout)

    def test_convert_cli_splits_sources_before_augmentation_and_refuses_overwrite(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            source, train, valid = [root / name for name in ('source.csv', 'train.jsonl', 'valid.jsonl')]
            with source.open('w', encoding='utf-8', newline='') as handle:
                writer = csv.DictWriter(handle, fieldnames=['question', 'context', 'answer', 'document_id'])
                writer.writeheader()
                for index in range(4):
                    writer.writerow({'question': f'Câu hỏi giả định {index}?',
                        'context': f'Tài liệu giả định riêng số {index}, đủ dài để được chọn làm đoạn nguồn nhiễu.',
                        'answer': f'Đáp án giả định {index}. Bạn muốn xem thêm điều gì?', 'document_id': str(index)})
            command = [sys.executable, '-m', 'finetune_llm.gen_data', '--mode', 'convert',
                '--input_csv', str(source), '--output_file', str(train), '--valid_file', str(valid)]
            completed = subprocess.run(command, capture_output=True, text=True)
            self.assertEqual(completed.returncode, 0, completed.stderr)
            report = TrainerClass('', '', str(train), str(valid)).audit_files()
            self.assertEqual(report['errors'], [])
            prior = train.read_bytes(), valid.read_bytes()
            repeated = subprocess.run(command, capture_output=True, text=True)
            self.assertNotEqual(repeated.returncode, 0)
            self.assertEqual(prior, (train.read_bytes(), valid.read_bytes()))

    def test_tokenizer_masks_only_final_answer_and_drops_overlong_samples(self):
        class Tokenizer:
            def apply_chat_template(self, turns, **kwargs):
                ids = [1, 2] if kwargs['add_generation_prompt'] else [1, 2, 3, 4]
                return {'input_ids': ids, 'attention_mask': [1] * len(ids)}
        trainer = TrainerClass('', '', '', '', max_length=4)
        trainer.tokenizer = Tokenizer()
        self.assertEqual(trainer.tokenize_conversation(messages())['labels'], [-100, -100, 3, 4])
        trainer.max_length = 3
        self.assertIsNone(trainer.tokenize_conversation(messages()))


class GenerationTests(unittest.TestCase):
    def generate(self, scenario, response, web=None):
        with patch.object(gen_data, 'call_teacher', return_value=response) as teacher:
            sample = gen_data.generate_sample_with_teacher(None, 'teacher', 'Di tích giả định A có gì?',
                ['Di tích giả định A có sân và nhà trưng bày.'], [], scenario, random.Random(1), web_passages=web)
        return sample, teacher

    def test_advice_requires_actual_supplied_web_context(self):
        with self.assertRaisesRegex(ValueError, 'web_context'):
            self.generate('advice', {'answer_type': 'answered', 'answer': 'A?'})

    def test_advice_combines_sources_and_requests_grounded_recommendations(self):
        sample, teacher = self.generate('advice', {'answer_type': 'answered',
            'answer': 'Ưu tiên nhà trưng bày. Bạn thích xem gì?'}, ['Nguồn web giả định mô tả sân và nhà trưng bày.'])
        self.assertIn('Nguồn web giả định', sample[1]['content'])
        self.assertIn('Di tích giả định A có sân', sample[1]['content'])
        self.assertIn('không phải thời gian di chuyển đã xác minh', teacher.call_args.args[3])
        self.assertEqual(validate_messages(sample, HERITAGE_SYSTEM), [])

    def test_partial_preserves_insufficient_signal_instead_of_forcing_answered(self):
        sample, teacher = self.generate('partial', {'answer_type': 'insufficient_evidence',
            'answer': 'Có sân; chưa xác nhận giờ mở cửa. Bạn định đến khi nào?'})
        self.assertEqual(parse_answer(sample[-1]['content'])['answer_type'], 'insufficient_evidence')
        self.assertIn('backend tìm thêm', teacher.call_args.args[3])

    def test_multi_source_requires_two_distinct_passages(self):
        with self.assertRaises(ValueError):
            self.generate('multi_source', {'answer_type': 'answered', 'answer': 'A?'})

    def test_advice_is_not_selected_without_web(self):
        selected = {gen_data.choose_scenario(random.Random(i)) for i in range(200)}
        self.assertNotIn('advice', selected)
        self.assertIn('advice', {gen_data.choose_scenario(random.Random(i), has_web=True) for i in range(200)})


class EvaluationTests(unittest.TestCase):
    def test_raw_contract_does_not_strip_reasoning_or_markdown(self):
        raw = result()['raw_json']
        self.assertTrue(parse_bot_json(raw)[0])
        self.assertFalse(parse_bot_json('<think>thinking</think>' + raw)[0])
        self.assertFalse(parse_bot_json('```json\n' + raw + '\n```')[0])

    def test_metrics_use_explicit_denominators_and_invalid_json_counts_as_miss(self):
        rows = [result(kind='insufficient_evidence', expected='insufficient_evidence', latency_seconds=2),
                result(kind='insufficient_evidence', expected='answered', latency_seconds=4),
                result(expected='insufficient_evidence', raw_json='broken', finish_reason='length'),
                result(expected='', latency_seconds=float('nan'))]
        report = summarize(rows)
        self.assertEqual(report['json_rate'], 0.75)
        self.assertEqual(report['answer_type_accuracy'], 1 / 3)
        self.assertEqual(report['insufficient_evidence']['precision'], 0.5)
        self.assertEqual(report['insufficient_evidence']['recall'], 0.5)
        self.assertEqual(report['latency_mean_seconds'], 3)
        self.assertEqual(report['truncation_rate'], 1)
        self.assertEqual(report['latency_samples'], 2)

    def test_unmeasured_metrics_are_null_not_perfect_scores(self):
        metrics = summarize([result(expected='')])
        self.assertIsNone(metrics['answer_type_accuracy'])
        self.assertIsNone(metrics['insufficient_evidence']['recall'])
        self.assertIsNone(metrics['latency_mean_seconds'])

    def test_comparison_requires_exact_same_inputs_labels_and_generation_config(self):
        original = result()
        self.assertIn('delta_current_minus_baseline', compare_results([original], [original]))
        for changed in ({'sample_id': 'b'}, {'expected_type': 'conversation'},
                        {'input_sha256': 'b'}, {'generation_config': {'max_tokens': 200}},
                        {'generation_config': None}):
            with self.subTest(changed=changed), self.assertRaises(ValueError):
                compare_results([original], [{**original, **changed}])
        with self.assertRaises(ValueError):
            compare_results([original, original], [original])

    def test_csv_legacy_no_evaluation_has_correct_expected_type(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'test.csv'
            path.write_text('question,context,answer\nAi?,,no\n', encoding='utf-8')
            samples = load_eval_samples(path, 10, True)
            self.assertEqual(samples[0]['expected_type'], 'insufficient_evidence')

    def test_predictions_preserve_sources_ids_and_generation_metadata(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'test.jsonl'
            path.write_text(json.dumps({'scenario': 'advice', 'messages': messages()}), encoding='utf-8')
            samples = load_eval_samples(path, 10, True)
        rows = run_predictions(samples, lambda turns: (result()['raw_json'], 'stop', 12),
            model_path='base', generation_config={'max_tokens': 100})
        self.assertEqual(rows[0]['sample_id'], digest(samples[0]['messages']))
        self.assertEqual(rows[0]['generated_tokens'], 12)
        self.assertIn('Tài liệu giả định', rows[0]['context'])
        self.assertEqual(build_report(rows)['by_scenario']['advice']['samples'], 1)

    def test_result_loader_rejects_changed_inputs(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'result.jsonl'
            path.write_text(json.dumps(result(messages=[{'content': 'tampered'}])), encoding='utf-8')
            with self.assertRaises(ValueError):
                load_results(path)

    def test_judge_scores_are_separate_and_invalid_output_is_not_averaged(self):
        def response(content):
            return SimpleNamespace(choices=[SimpleNamespace(finish_reason='stop',
                message=SimpleNamespace(content=json.dumps(content)))])
        valid = {'scores': {key: 4 for key in ('groundedness', 'completeness', 'advice_quality', 'follow_up_relevance')},
                 'rationale': 'Nhận xét thử nghiệm.'}
        client = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=Mock(
            side_effect=[response(valid), response({'scores': {}})]))))
        report = judge_rows([result(context='A'), result(context='B')], client, 'judge')
        self.assertEqual(report['failed_samples'], 1)
        self.assertEqual(report['summary']['groundedness']['scored_samples'], 1)
        self.assertIsNone(report['summary']['advice_quality']['mean'])

    def test_judge_receives_dialogue_for_resolving_references(self):
        assessment = {'scores': dict.fromkeys(('groundedness', 'completeness', 'advice_quality', 'follow_up_relevance'), 4),
                      'rationale': 'Nhận xét.'}
        response = SimpleNamespace(choices=[SimpleNamespace(finish_reason='stop',
            message=SimpleNamespace(content=json.dumps(assessment)))])
        create = Mock(return_value=response)
        client = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create)))
        judge_rows([result(context='A', messages=[{'role': 'user', 'content': 'Ông A là ai?'}])], client, 'judge')
        payload = json.loads(create.call_args.kwargs['messages'][1]['content'])
        self.assertEqual(payload['dialogue'][0]['content'], 'Ông A là ai?')

    def test_offline_report_does_not_import_judge_dependencies(self):
        with tempfile.TemporaryDirectory() as folder:
            path, output = Path(folder) / 'results.jsonl', Path(folder) / 'report.json'
            path.write_text(json.dumps(result()), encoding='utf-8')
            completed = subprocess.run([sys.executable, '-m', 'finetune_llm.evaluate_finetuned_model',
                '--results', str(path), '--output', str(output)], capture_output=True, text=True)
            self.assertEqual(completed.returncode, 0, completed.stderr)
            self.assertEqual(json.loads(output.read_text())['model_judgment']['status'], 'not_run')


if __name__ == '__main__':
    unittest.main()
