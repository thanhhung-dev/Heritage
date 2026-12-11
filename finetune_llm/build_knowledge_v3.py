"""Combine v2 examples and source-reviewed revisions into one train CSV."""

import argparse
import json
from pathlib import Path

if __package__:
    from .prepare_kaggle import csv_bytes, prepare_split, read_rows
else:
    from prepare_kaggle import csv_bytes, prepare_split, read_rows


ROOT = Path(__file__).resolve().parents[1]
EXAMPLES = Path(__file__).with_name("knowledge_v3_examples.jsonl")
FROZEN = Path(__file__).with_name("evaluation") / "eval-365-frozen.jsonl"
OUTPUT = "heritage-train-v3.csv"


def build_dataset(root: Path, examples_path: Path, frozen_path: Path) -> None:
    train = read_rows(root / "heritage-train-v2.csv") + read_rows(root / "heritage-advice-v2.csv")
    valid = read_rows(root / "heritage-valid-24.csv")
    with frozen_path.open(encoding="utf-8-sig") as handle:
        frozen = {json.loads(line)["question"].strip().casefold() for line in handle if line.strip()}
    questions = {row["question"].strip().casefold(): index for index, row in enumerate(train)}
    valid_questions = {row["question"].strip().casefold() for row in valid}
    if any(question in frozen | valid_questions for question in questions):
        raise ValueError("Dữ liệu gốc chứa câu hỏi thuộc tập đánh giá hoặc valid")
    curated = (root / "knowledge/curated/vi").resolve()
    revised = set()

    with examples_path.open(encoding="utf-8-sig") as handle:
        for number, line in enumerate(handle, 1):
            if not line.strip():
                continue
            example = json.loads(line)
            question = example["question"].strip()
            key = question.casefold()
            if not question or key in frozen | valid_questions:
                raise ValueError(f"Mẫu {number}: câu hỏi trùng tập đánh giá, valid hoặc trống")
            if key in revised:
                raise ValueError(f"Mẫu {number}: câu hỏi trùng trong bộ v3")
            revised.add(key)
            if example["group"] not in {"history", "advice", "trap"}:
                raise ValueError(f"Mẫu {number}: nhóm không hợp lệ")
            if example["answer_type"] not in {"answered", "insufficient_evidence"} or not example["answer"].strip():
                raise ValueError(f"Mẫu {number}: đáp án không hợp lệ")
            blocks = []
            for index, passage in enumerate(example["passages"], 1):
                source = (root / passage["path"]).resolve()
                if not source.is_relative_to(curated) or not source.is_file():
                    raise ValueError(f"Mẫu {number}: nguồn không thuộc knowledge/curated/vi: {source}")
                excerpt = passage["text"].strip()
                if not excerpt or excerpt not in source.read_text(encoding="utf-8-sig"):
                    raise ValueError(f"Mẫu {number}: đoạn trích không có trong nguồn: {source}")
                blocks.append(f"[Passage {index}]\n{excerpt}")
            if not blocks:
                raise ValueError(f"Mẫu {number}: thiếu nguồn")
            row = {"question": question, "context": "Nguồn: " + "\n\n".join(blocks),
                   "answer": json.dumps({"answer_type": example["answer_type"], "answer": example["answer"].strip()},
                                        ensure_ascii=False, separators=(",", ":"))}
            if key in questions:
                train[questions[key]] = row
            else:
                questions[key] = len(train)
                train.append(row)

    new_train, new_valid = prepare_split(train, valid)
    if new_train != train or new_valid != valid:
        raise ValueError("Nguồn train trùng valid; cần chia lại theo passage")
    output = root / OUTPUT
    if output.exists():
        raise FileExistsError(f"Không ghi đè dataset v3 hiện có: {output}")
    output.write_bytes(csv_bytes(train))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT)
    parser.add_argument("--examples", type=Path, default=EXAMPLES)
    parser.add_argument("--frozen", type=Path, default=FROZEN)
    args = parser.parse_args()
    build_dataset(args.root, args.examples, args.frozen)
    print(f"Đã tạo {OUTPUT}")


if __name__ == "__main__":
    main()
