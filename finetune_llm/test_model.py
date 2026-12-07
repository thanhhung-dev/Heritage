"""Run a fixed test set through vLLM and preserve inputs for offline comparison."""
import argparse
import csv
import json
import time
from pathlib import Path

if __package__:
    from .finetune import HERITAGE_SYSTEM, TrainerClass, parse_raw_passages
    from .quality import digest, evaluation_report, has_follow_up, parse_answer, user_parts
else:
    from finetune import HERITAGE_SYSTEM, TrainerClass, parse_raw_passages
    from quality import digest, evaluation_report, has_follow_up, parse_answer, user_parts


def parse_bot_json(raw_text: str) -> tuple[bool, str, str]:
    # Do not strip reasoning/Markdown: the backend requires the raw output to be valid JSON.
    try:
        payload = parse_answer(raw_text)
        return True, payload['answer_type'], payload['answer'].strip()
    except (ValueError, TypeError):
        return False, '', raw_text


def format_csv_context_as_passages(raw_context: str) -> tuple[str, list[str]]:
    passages = parse_raw_passages(raw_context)
    ids = [str(i) for i in range(1, len(passages) + 1)]
    return '\n\n'.join(f'[Passage {pid}]\n{text}' for pid, text in zip(ids, passages)) or '(không có)', ids


def load_eval_samples(input_path: Path, max_samples: int, include_app_suffix: bool) -> list[dict]:
    if max_samples <= 0:
        raise ValueError('max_samples phải lớn hơn 0')
    if input_path.suffix.lower() == '.jsonl':
        with input_path.open(encoding='utf-8') as handle:
            records = [json.loads(line) for line in handle if line.strip()]
    elif input_path.suffix.lower() == '.csv':
        with input_path.open(encoding='utf-8-sig', newline='') as handle:
            reader = csv.DictReader(handle)
            if not {'question', 'context', 'answer'} <= set(reader.fieldnames or []):
                raise ValueError('CSV cần question, context, answer')
            helper = TrainerClass('', '', '', '', max_distractors=0, include_app_suffix=include_app_suffix)
            records = [{'scenario': row.get('scenario') or 'converted',
                        'messages': helper.csv_row_to_messages(row)} for row in reader]
    else:
        raise ValueError('Test file phải là .csv hoặc .jsonl')
    samples, seen = [], set()
    for record in records[:max_samples]:
        messages = record.get('messages') if isinstance(record, dict) else None
        if (not isinstance(messages, list) or len(messages) < 3
                or any(not isinstance(m, dict) or not isinstance(m.get('content'), str) for m in messages)
                or messages[-1].get('role') != 'assistant'):
            raise ValueError('Mẫu eval cần messages và assistant cuối cùng')
        reference = parse_answer(messages[-1]['content'])
        if messages[0].get('role') != 'system' or not messages[0]['content'].startswith(HERITAGE_SYSTEM):
            raise ValueError('Test set còn prompt cũ; cần review trước khi so sánh')
        inputs = messages[:-1]
        sample_id = digest(inputs)
        if sample_id in seen:
            raise ValueError('Test set có input trùng')
        seen.add(sample_id)
        context, question = user_parts(inputs)
        samples.append({'sample_id': sample_id, 'input_sha256': sample_id, 'messages': inputs,
            'question': question, 'context': context, 'ground_truth': reference['answer'],
            'expected_type': reference['answer_type'], 'scenario': record.get('scenario') or 'unclassified'})
    if not samples:
        raise ValueError('Test set rỗng')
    return samples


def run_predictions(samples: list[dict], predict, *, model_path: str, generation_config: dict) -> list[dict]:
    rows = []
    for sample in samples:
        started = time.perf_counter()
        raw, finish_reason, token_count = predict(sample['messages'])
        latency = time.perf_counter() - started
        valid, kind, answer = parse_bot_json(raw)
        rows.append({**sample, 'model_path': model_path, 'generation_config': generation_config,
            'raw_json': raw, 'bot_answer': answer, 'valid_json': valid, 'answer_type': kind,
            'has_follow_up': valid and has_follow_up(answer), 'latency_seconds': latency,
            'generated_tokens': token_count, 'finish_reason': finish_reason})
    return rows


def main():
    parser = argparse.ArgumentParser(description='Đánh giá base hoặc model đã merge trên cùng test set')
    parser.add_argument('--model_path', default='/kaggle/working/merge_model')
    parser.add_argument('--test_file', default='data/valid.jsonl')
    parser.add_argument('--output_csv', default='results.csv')
    parser.add_argument('--output_jsonl', default='results.jsonl')
    parser.add_argument('--report', default='results.report.json')
    parser.add_argument('--max_samples', type=int, default=1000)
    parser.add_argument('--max_model_len', type=int, default=2048)
    parser.add_argument('--max_tokens', type=int, default=768)
    parser.add_argument('--seed', type=int, default=42)
    parser.add_argument('--no_app_suffix', action='store_true')
    args = parser.parse_args()
    outputs = [Path(args.output_csv), Path(args.output_jsonl), Path(args.report)]
    if len({p.resolve() for p in outputs}) != 3 or any(p.resolve() == Path(args.test_file).resolve() for p in outputs):
        raise ValueError('Các output và test_file phải khác nhau')
    samples = load_eval_samples(Path(args.test_file), args.max_samples, not args.no_app_suffix)
    from vllm import LLM, SamplingParams

    llm = LLM(model=args.model_path, max_model_len=args.max_model_len, gpu_memory_utilization=0.85)
    tokenizer = llm.get_tokenizer()
    config = {'max_tokens': args.max_tokens, 'max_model_len': args.max_model_len,
              'seed': args.seed, 'temperature': 0.0, 'enable_thinking': False}
    sampling = SamplingParams(max_tokens=args.max_tokens, seed=args.seed, temperature=0.0)

    def predict(messages):
        prompt = tokenizer.apply_chat_template(messages, tokenize=False, add_generation_prompt=True, enable_thinking=False)
        tokenized = tokenizer(prompt, add_special_tokens=False)['input_ids']
        if len(tokenized) + args.max_tokens > args.max_model_len:
            raise ValueError('Prompt + ngân sách output vượt max_model_len; không cắt nguồn âm thầm')
        output = llm.generate([prompt], sampling_params=sampling, use_tqdm=False)[0].outputs[0]
        return output.text, output.finish_reason, len(output.token_ids)

    rows = run_predictions(samples, predict, model_path=args.model_path, generation_config=config)
    for path in outputs:
        path.parent.mkdir(parents=True, exist_ok=True)
    with outputs[1].open('w', encoding='utf-8') as handle:
        for row in rows:
            handle.write(json.dumps(row, ensure_ascii=False) + '\n')
    columns = ['sample_id', 'scenario', 'question', 'context', 'ground_truth', 'expected_type',
               'bot_answer', 'raw_json', 'valid_json', 'answer_type', 'latency_seconds', 'finish_reason']
    with outputs[0].open('w', encoding='utf-8-sig', newline='') as handle:
        writer = csv.DictWriter(handle, fieldnames=columns, extrasaction='ignore')
        writer.writeheader()
        writer.writerows(rows)
    report = evaluation_report(rows)
    report['model_path'] = args.model_path
    report['generation_config'] = config
    outputs[2].write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
