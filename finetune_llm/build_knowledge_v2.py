"""Build versioned Kaggle CSVs from reviewed, source-linked knowledge examples."""

import argparse
import json
from pathlib import Path

if __package__:
    from .prepare_kaggle import csv_bytes, prepare_split, read_rows
else:
    from prepare_kaggle import csv_bytes, prepare_split, read_rows


ROOT = Path(__file__).resolve().parents[1]
EXAMPLES = Path(__file__).with_name("knowledge_v2_examples.jsonl")
FROZEN = Path(__file__).with_name("evaluation") / "eval-365-frozen.jsonl"
OUTPUTS = ("heritage-train-v2.csv", "heritage-advice-v2.csv", "heritage-valid-v2.csv")


def build_dataset(root: Path, examples_path: Path, frozen_path: Path) -> None:
    train = read_rows(root / "heritage-train-216.csv")
    advice = read_rows(root / "heritage-advice-train.csv")
    valid = read_rows(root / "heritage-valid-24.csv")
    with frozen_path.open(encoding="utf-8-sig") as handle:
        frozen_questions = {json.loads(line)["question"].strip().casefold()
                            for line in handle if line.strip()}
    questions = {row["question"].strip().casefold() for row in train + advice + valid}
    reviewed_sources = (root / "knowledge/curated/vi").resolve()

    with examples_path.open(encoding="utf-8-sig") as handle:
        for number, line in enumerate(handle, 1):
            if not line.strip():
                continue
            example = json.loads(line)
            question = example["question"].strip()
            if not question or question.casefold() in questions | frozen_questions:
                raise ValueError(f"Mẫu {number}: câu hỏi trùng hoặc trống: {question}")
            questions.add(question.casefold())
            if example["group"] not in {"advice", "history", "trap"}:
                raise ValueError(f"Mẫu {number}: nhóm không hợp lệ")
            if example["answer_type"] not in {"answered", "insufficient_evidence"} or not example["answer"].strip():
                raise ValueError(f"Mẫu {number}: đáp án không hợp lệ")
            passages = example["passages"]
            if not passages:
                raise ValueError(f"Mẫu {number}: cần ít nhất một nguồn")
            blocks = []
            for index, passage in enumerate(passages, 1):
                source = (root / passage["path"]).resolve()
                if not source.is_relative_to(reviewed_sources) or not source.is_file():
                    raise ValueError(f"Mẫu {number}: đường dẫn nguồn không hợp lệ: {source}")
                excerpt = passage["text"].strip()
                if not excerpt or excerpt not in source.read_text(encoding="utf-8-sig"):
                    raise ValueError(f"Mẫu {number}: đoạn trích không có trong nguồn: {source}")
                blocks.append(f"[Passage {index}]\n{excerpt}")
            row = {
                "question": question,
                "context": "Nguồn: " + "\n\n".join(blocks),
                "answer": json.dumps({"answer_type": example["answer_type"], "answer": example["answer"].strip()},
                                     ensure_ascii=False, separators=(",", ":")),
            }
            (advice if example["group"] == "advice" else train).append(row)

    merged_train, merged_valid = prepare_split(train + advice, valid)
    if merged_train != train + advice or merged_valid != valid:
        raise ValueError("Nguồn hoặc mẫu mới trùng valid; cần xem lại cách chia train/valid")
    for name in OUTPUTS:
        if (root / name).exists():
            raise FileExistsError(f"Không ghi đè dataset v2 hiện có: {root / name}")
    for name, rows in zip(OUTPUTS, (train, advice, valid)):
        (root / name).write_bytes(csv_bytes(rows))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT)
    parser.add_argument("--examples", type=Path, default=EXAMPLES)
    parser.add_argument("--frozen", type=Path, default=FROZEN)
    args = parser.parse_args()
    build_dataset(args.root, args.examples, args.frozen)
    print("Đã tạo heritage-train-v2.csv, heritage-advice-v2.csv, heritage-valid-v2.csv")


if __name__ == "__main__":
    main()
