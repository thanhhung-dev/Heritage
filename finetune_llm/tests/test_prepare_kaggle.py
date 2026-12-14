import csv
import io
import json
import sys
import unittest
import zipfile
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from finetune_llm.prepare_kaggle import csv_bytes, main, prepare_split, read_rows, write_bundle, passage_texts


def row(question, passage, answer_type="answered"):
    return {
        "question": question,
        "context": f"Nguồn: [Passage 1]\n{passage}",
        "answer": json.dumps({"answer_type": answer_type, "answer": "Có căn cứ."}),
    }


class PrepareKaggleTests(unittest.TestCase):
    def test_keeps_all_rows_and_holds_out_whole_source_groups(self):
        train = [row("A", "Nguồn chung"), row("B", "Nguồn riêng B"), row("C", "Nguồn riêng C")]
        valid = [row("D", "Nguồn chung"), row("E", "Nguồn riêng E")]
        new_train, new_valid = prepare_split(train, valid)
        self.assertEqual((len(new_train), len(new_valid)), (3, 2))
        self.assertEqual({r["question"] for r in new_train + new_valid}, {"A", "B", "C", "D", "E"})
        self.assertEqual(
            {p for r in new_train for p in passage_texts(r["context"])}
            & {p for r in new_valid for p in passage_texts(r["context"])},
            set(),
        )
        self.assertEqual((new_train, new_valid), prepare_split(train, valid))

    def test_rejects_a_single_unsplittable_source_group(self):
        with self.assertRaisesRegex(ValueError, "24|tách|nhóm"):
            prepare_split([row("A", "Cùng nguồn")], [row("B", "Cùng nguồn")])

    def test_repository_csv_split_has_no_shared_passage(self):
        root = Path(__file__).resolve().parents[2]
        train = read_rows(root / "heritage-train-216.csv")
        valid = read_rows(root / "heritage-valid-24.csv")
        self.assertEqual((len(train), len(valid)), (216, 24))
        self.assertEqual(len({r["question"] for r in train + valid}), 240)
        self.assertEqual(
            {p for r in train for p in passage_texts(r["context"])}
            & {p for r in valid for p in passage_texts(r["context"])},
            set(),
        )

    def test_new_advice_examples_remain_in_train_without_validation_passages(self):
        root = Path(__file__).resolve().parents[2]
        original = read_rows(root / "heritage-train-216.csv")
        advice = read_rows(root / "heritage-advice-train.csv")
        valid = read_rows(root / "heritage-valid-24.csv")
        self.assertGreaterEqual(len(advice), 8)
        self.assertEqual(len({r["question"] for r in original + advice + valid}),
                         len(original + advice + valid))
        self.assertFalse(
            {p for r in advice for p in passage_texts(r["context"])}
            & {p for r in valid for p in passage_texts(r["context"])}
        )
        self.assertGreaterEqual(sum(json.loads(r["answer"])["answer_type"] == "insufficient_evidence"
                                    for r in advice), 2)
        train, new_valid = prepare_split(original + advice, valid)
        self.assertEqual(new_valid, valid)
        self.assertEqual(len(train), len(original) + len(advice))

    def test_undated_weekend_schedule_is_not_treated_as_current(self):
        root = Path(__file__).resolve().parents[2]
        train = read_rows(root / "heritage-train-216.csv")
        sample = next(r for r in train if r["question"].startswith("Tối cuối tuần ra khu vực Cầu Rồng"))
        answer = json.loads(sample["answer"])
        self.assertEqual(answer["answer_type"], "insufficient_evidence")
        self.assertIn("bài chòi", answer["answer"].lower())
        self.assertIn("chưa xác nhận", answer["answer"])

    def test_bridge_recognition_sample_drops_long_unrelated_passage(self):
        root = Path(__file__).resolve().parents[2]
        train = read_rows(root / "heritage-train-216.csv")
        sample = next(r for r in train if r["question"].startswith("Cầu ngói Thanh Toàn được công nhận"))
        self.assertIn("14 tháng 7 năm 1990", sample["context"])
        self.assertNotIn("Cổng Tam Quan", sample["context"])
        self.assertLess(len(sample["context"]), 1500)

    def test_cli_adds_advice_examples_to_training_not_validation(self):
        with TemporaryDirectory() as directory:
            base = Path(directory)
            for name, rows in (
                ("train.csv", [row("A", "Nguồn chung"), row("B", "Nguồn B")]),
                ("valid.csv", [row("C", "Nguồn C")]),
                ("advice.csv", [row("D", "Nguồn chung")]),
            ):
                (base / name).write_bytes(csv_bytes(rows))
            with patch.object(sys, "argv", ["prepare_kaggle.py", "--train", str(base / "train.csv"),
                                            "--valid", str(base / "valid.csv"), "--advice", str(base / "advice.csv"),
                                            "--output_dir", str(base / "output")]):
                main()
            with zipfile.ZipFile(base / "output" / "heritage-qwen3-4b-kaggle.zip") as bundle:
                train = list(csv.DictReader(io.StringIO(bundle.read("train.csv").decode("utf-8-sig"))))
                valid = list(csv.DictReader(io.StringIO(bundle.read("valid.csv").decode("utf-8-sig"))))
            self.assertEqual({r["question"] for r in train}, {"A", "B", "D"})
            self.assertEqual([r["question"] for r in valid], ["C"])

    def test_bundle_contains_unchanged_records_and_training_files(self):
        train = [row("A", "Nguồn A")]
        valid = [row("B", "Nguồn B", "insufficient_evidence")]
        with TemporaryDirectory() as directory:
            archive = write_bundle(train, valid, Path(directory))
            with zipfile.ZipFile(archive) as bundle:
                self.assertEqual(
                    set(bundle.namelist()),
                    {"train.csv", "valid.csv", "finetune.py", "requirements.txt", "KAGGLE.md"},
                )
                self.assertEqual(list(csv.DictReader(io.StringIO(bundle.read("train.csv").decode("utf-8-sig")))), train)
                self.assertEqual(list(csv.DictReader(io.StringIO(bundle.read("valid.csv").decode("utf-8-sig")))), valid)


if __name__ == "__main__":
    unittest.main()
