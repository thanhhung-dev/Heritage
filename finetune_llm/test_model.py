import argparse
import json
import re
from pathlib import Path

import pandas as pd
import tqdm

from finetune import HERITAGE_SYSTEM, VALID_ANSWER_TYPES, build_user_message, parse_raw_passages

_THINK_RE = re.compile(r"<think>.*?</think>", re.DOTALL | re.IGNORECASE)


def strip_think(text: str) -> str:
    return _THINK_RE.sub("", text or "").strip()


def parse_bot_json(raw_text: str) -> tuple[bool, str, str]:
    cleaned = strip_think(raw_text)
    try:
        payload = json.loads(cleaned)
        if not isinstance(payload, dict):
            return False, "", cleaned
        answer_type = str(payload.get("answer_type", ""))
        answer = payload.get("answer")
        answer = answer.strip() if isinstance(answer, str) else ""
        valid = (
            answer_type in VALID_ANSWER_TYPES
            and bool(answer)
            and set(payload) == {"answer_type", "answer"}
        )
        return valid, answer_type, answer or cleaned
    except json.JSONDecodeError:
        return False, "", cleaned


def format_csv_context_as_passages(raw_context: str) -> tuple[str, list[str]]:
    passages = parse_raw_passages(raw_context)
    if not passages:
        return "(không có)", []
    blocks = []
    ids = []
    for idx, p in enumerate(passages, start=1):
        pid = str(idx)
        ids.append(pid)
        blocks.append(f"[Passage {pid}]\n{p}")
    return "\n\n".join(blocks), ids


def load_eval_samples(input_path: Path, max_samples: int, include_app_suffix: bool) -> list[dict]:
    samples: list[dict] = []
    suffix = input_path.suffix.lower()

    if suffix == ".jsonl":
        with input_path.open("r", encoding="utf-8") as fh:
            for line in fh:
                if not line.strip():
                    continue
                row = json.loads(line)
                messages = row.get("messages", [])
                if len(messages) < 2 or messages[-1].get("role") != "assistant":
                    continue
                gt_valid, gt_type, gt_answer = parse_bot_json(messages[-1]["content"])
                user_text = messages[-2].get("content", "")
                samples.append({
                    "messages": messages[:-1],
                    "question": user_text,
                    "ground_truth": gt_answer if gt_valid else messages[-1]["content"],
                    "expected_type": gt_type,
                })
                if len(samples) >= max_samples:
                    break
        return samples

    df = pd.read_csv(input_path, keep_default_na=False)
    for _, row in df.head(max_samples).iterrows():
        question = str(row.get("question", "")).strip()
        source_str, gold_ids = format_csv_context_as_passages(row.get("context", ""))
        gt_raw = str(row.get("answer", "")).strip()
        gt_valid, gt_type, gt_answer = parse_bot_json(gt_raw)
        messages = [
            {"role": "system", "content": HERITAGE_SYSTEM},
            {"role": "user", "content": build_user_message(source_str, question, include_app_suffix=include_app_suffix)},
        ]
        samples.append({
            "messages": messages,
            "question": question,
            "ground_truth": gt_answer if gt_valid else gt_raw,
            "expected_type": gt_type or ("answered" if gold_ids else "conversation"),
        })
    return samples


def main():
    parser = argparse.ArgumentParser(description="Test model đã merge theo đúng contract JSON + [Passage <id>] của Backend")
    parser.add_argument("--model_path", type=str, default="/kaggle/working/merge_model")
    parser.add_argument("--test_file", type=str, default="data/valid.jsonl", help="Hỗ trợ .jsonl hoặc .csv")
    parser.add_argument("--output_csv", type=str, default="results.csv")
    parser.add_argument("--max_samples", type=int, default=1000)
    parser.add_argument("--max_model_len", type=int, default=2048)
    parser.add_argument("--max_tokens", type=int, default=768)
    parser.add_argument("--no_app_suffix", action="store_true")
    args = parser.parse_args()

    from vllm import LLM, SamplingParams

    llm = LLM(
        model=args.model_path,
        max_model_len=args.max_model_len,
        gpu_memory_utilization=0.85,
    )
    tokenizer = llm.get_tokenizer()
    sampling = SamplingParams(max_tokens=args.max_tokens, seed=42, temperature=0.0)

    samples = load_eval_samples(Path(args.test_file), args.max_samples, not args.no_app_suffix)
    rows_out: list[dict] = []
    json_ok_count = 0
    type_match_count = 0

    for sample in tqdm.tqdm(samples, desc="Evaluating"):
        prompt_text = tokenizer.apply_chat_template(
            sample["messages"],
            tokenize=False,
            add_generation_prompt=True,
            enable_thinking=False,
        )
        outputs = llm.generate([prompt_text], sampling_params=sampling, use_tqdm=False)
        raw_output = outputs[0].outputs[0].text

        valid_json, ans_type, spoken_answer = parse_bot_json(raw_output)
        if valid_json:
            json_ok_count += 1
        if valid_json and ans_type == sample["expected_type"]:
            type_match_count += 1

        rows_out.append({
            "question": sample["question"],
            "bot_answer": spoken_answer,
            "grouth_truth": sample["ground_truth"],
            "raw_json": raw_output,
            "valid_json": valid_json,
            "answer_type": ans_type,
        })

    results_df = pd.DataFrame(rows_out)
    results_df.to_csv(args.output_csv, index=False, encoding="utf-8-sig")

    total = max(1, len(rows_out))
    print(f"Đã lưu kết quả vào {args.output_csv} ({len(rows_out)} mẫu)")
    print(f"- Tỷ lệ JSON đúng contract: {json_ok_count}/{len(rows_out)} ({json_ok_count / total:.1%})")
    print(f"- Tỷ lệ đúng answer_type: {type_match_count}/{len(rows_out)} ({type_match_count / total:.1%})")


if __name__ == "__main__":
    main()
