"""Re-split reviewed CSV samples by passage and bundle the standalone Kaggle trainer."""

import argparse
import csv
import io
import json
import re
import unicodedata
import zipfile
from pathlib import Path


FIELDS = ("question", "context", "answer")
PASSAGE = re.compile(r"^\[Passage [^\]\n]+\]\s*", re.MULTILINE)


def normalize(value: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", value.replace("\u00ad", "")).split()).casefold()


def passage_texts(context: str) -> list[str]:
    context = re.sub(r"^\s*Nguồn:\s*", "", context)
    return [normalize(part) for part in PASSAGE.split(context) if part.strip()]


def read_rows(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        if tuple(reader.fieldnames or ()) != FIELDS:
            raise ValueError(f"{path}: cần đúng các cột {FIELDS}")
        rows = list(reader)
    if not rows:
        raise ValueError(f"{path}: dữ liệu rỗng")
    for index, row in enumerate(rows, 2):
        if not all(row[field] and row[field].strip() for field in FIELDS):
            raise ValueError(f"{path}:{index}: thiếu câu hỏi, nguồn hoặc đáp án")
        try:
            answer = json.loads(row["answer"])
        except json.JSONDecodeError as exc:
            raise ValueError(f"{path}:{index}: answer không phải JSON") from exc
        if (not isinstance(answer, dict) or set(answer) != {"answer_type", "answer"}
                or answer["answer_type"] not in {"answered", "insufficient_evidence"}
                or not isinstance(answer["answer"], str) or not answer["answer"].strip()):
            raise ValueError(f"{path}:{index}: answer sai contract của trainer")
    return rows


def prepare_split(train: list[dict[str, str]], valid: list[dict[str, str]]) -> tuple[list[dict[str, str]], list[dict[str, str]]]:
    rows = train + valid
    parent = list(range(len(rows)))

    def root(index: int) -> int:
        while parent[index] != index:
            parent[index] = parent[parent[index]]
            index = parent[index]
        return index

    owners: dict[str, int] = {}
    for index, row in enumerate(rows):
        for passage in passage_texts(row["context"]):
            if passage in owners:
                parent[root(index)] = root(owners[passage])
            else:
                owners[passage] = index

    groups: dict[int, list[int]] = {}
    for index in range(len(rows)):
        groups.setdefault(root(index), []).append(index)

    target_size = len(valid)
    target_answered = sum(json.loads(row["answer"])["answer_type"] == "answered" for row in valid)
    # (size, answered) -> (original validation rows retained, selected group roots)
    choices: dict[tuple[int, int], tuple[int, tuple[int, ...]]] = {(0, 0): (0, ())}
    for group_root, indices in sorted(groups.items(), key=lambda pair: pair[1][0]):
        group_size = len(indices)
        group_answered = sum(json.loads(rows[i]["answer"])["answer_type"] == "answered" for i in indices)
        retained = sum(i >= len(train) for i in indices)
        for (size, answered), (kept, selected) in list(choices.items()):
            key = (size + group_size, answered + group_answered)
            if key[0] > target_size:
                continue
            candidate = (kept + retained, selected + (group_root,))
            if key not in choices or candidate[0] > choices[key][0]:
                choices[key] = candidate

    options = [(key, value) for key, value in choices.items() if key[0] == target_size]
    if not options:
        raise ValueError(f"Không thể tách nhóm nguồn để giữ đúng {target_size} mẫu valid")
    _, (_, selected) = max(options, key=lambda option: (option[1][0], -abs(option[0][1] - target_answered)))
    selected = set(selected)
    new_valid = [row for i, row in enumerate(rows) if root(i) in selected]
    new_train = [row for i, row in enumerate(rows) if root(i) not in selected]
    return new_train, new_valid


def csv_bytes(rows: list[dict[str, str]]) -> bytes:
    stream = io.StringIO(newline="")
    writer = csv.DictWriter(stream, fieldnames=FIELDS, lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    return ("\ufeff" + stream.getvalue()).encode("utf-8")


def write_bundle(train: list[dict[str, str]], valid: list[dict[str, str]], directory: Path) -> Path:
    directory.mkdir(parents=True, exist_ok=True)
    archive = directory / "heritage-qwen3-4b-kaggle.zip"
    source = Path(__file__).parent
    with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED) as bundle:
        bundle.writestr("train.csv", csv_bytes(train))
        bundle.writestr("valid.csv", csv_bytes(valid))
        bundle.write(source / "finetune.py", "finetune.py")
        bundle.write(source / "requirements.txt", "requirements.txt")
        bundle.write(source / "KAGGLE.md", "KAGGLE.md")
    return archive


def main() -> None:
    parser = argparse.ArgumentParser(description="Đóng gói bộ QLoRA Kaggle không trùng passage giữa train/valid")
    parser.add_argument("--train", type=Path, default=Path("heritage-train-v3.csv"))
    parser.add_argument("--valid", type=Path, default=Path("heritage-valid-24.csv"))
    parser.add_argument("--advice", type=Path, help="Chỉ dùng khi train chưa gộp mẫu tư vấn")
    parser.add_argument("--output_dir", type=Path, required=True)
    args = parser.parse_args()
    train = read_rows(args.train) + (read_rows(args.advice) if args.advice else [])
    valid = read_rows(args.valid)
    new_train, new_valid = prepare_split(train, valid)
    archive = write_bundle(new_train, new_valid, args.output_dir)
    print(f"{len(new_train)} train, {len(new_valid)} valid; Kaggle bundle: {archive}")


if __name__ == "__main__":
    main()
