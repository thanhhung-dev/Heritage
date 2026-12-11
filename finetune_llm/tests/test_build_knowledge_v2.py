import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from finetune_llm.prepare_kaggle import csv_bytes


class KnowledgeV2DatasetTests(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.source = self.root / "knowledge/curated/vi/site/history.md"
        self.source.parent.mkdir(parents=True)
        self.source.write_text("Năm 1902 lập phủ. Năm 1917 cải tạo cung.", encoding="utf-8")
        self._csv("heritage-train-216.csv", [self._row("Câu cũ", "Dữ kiện cũ")])
        self._csv("heritage-advice-train.csv", [self._row("Tư vấn cũ", "Điểm cũ")])
        self._csv("heritage-valid-24.csv", [self._row("Câu valid", "Nguồn valid")])
        self.frozen = self.root / "frozen.jsonl"
        self.frozen.write_text(json.dumps({"question": "Câu đánh giá giữ nguyên"}) + "\n", encoding="utf-8")
        self.examples = self.root / "examples.jsonl"

    @staticmethod
    def _row(question, passage):
        return {"question": question, "context": f"Nguồn: [Passage 1]\n{passage}",
                "answer": json.dumps({"answer_type": "answered", "answer": "Có căn cứ."})}

    def _csv(self, name, rows):
        (self.root / name).write_bytes(csv_bytes(rows))

    def _example(self, question="Cung hình thành ra sao?", group="history", excerpt="Năm 1902 lập phủ."):
        return {"question": question, "group": group,
                "passages": [{"path": "knowledge/curated/vi/site/history.md", "text": excerpt}],
                "answer_type": "answered", "answer": "Phủ được lập năm 1902; đến 1917 mới cải tạo thành cung."}

    def _write_examples(self, *examples):
        self.examples.write_text("\n".join(json.dumps(e, ensure_ascii=False) for e in examples) + "\n",
                                 encoding="utf-8")

    def test_builds_versioned_csv_with_source_grounded_answers_and_preserves_baseline(self):
        self._write_examples(self._example(), self._example("Gợi ý xem gì?", "advice", "Năm 1917 cải tạo cung."))
        from finetune_llm.build_knowledge_v2 import build_dataset

        build_dataset(self.root, self.examples, self.frozen)
        from finetune_llm.prepare_kaggle import read_rows
        train = read_rows(self.root / "heritage-train-v2.csv")
        advice = read_rows(self.root / "heritage-advice-v2.csv")
        valid = read_rows(self.root / "heritage-valid-v2.csv")
        self.assertEqual((len(train), len(advice), len(valid)), (2, 2, 1))
        self.assertIn("[Passage 1]\nNăm 1902 lập phủ.", train[-1]["context"])
        self.assertEqual(json.loads(train[-1]["answer"])["answer_type"], "answered")
        self.assertEqual(read_rows(self.root / "heritage-train-216.csv")[0]["question"], "Câu cũ")

    def test_rejects_claim_not_found_in_the_named_source_before_writing(self):
        self._write_examples(self._example(excerpt="Giá vé là 999.000 đồng."))
        from finetune_llm.build_knowledge_v2 import build_dataset

        with self.assertRaisesRegex(ValueError, "nguồn"):
            build_dataset(self.root, self.examples, self.frozen)
        self.assertFalse((self.root / "heritage-train-v2.csv").exists())

    def test_rejects_evaluation_question_and_existing_question(self):
        from finetune_llm.build_knowledge_v2 import build_dataset

        for question in ("Câu đánh giá giữ nguyên", "Câu cũ"):
            with self.subTest(question=question):
                self._write_examples(self._example(question=question))
                with self.assertRaisesRegex(ValueError, "trùng"):
                    build_dataset(self.root, self.examples, self.frozen)

    def test_rejects_source_shared_with_validation(self):
        self._csv("heritage-valid-24.csv", [self._row("Câu valid", "Năm 1902 lập phủ.")])
        self._write_examples(self._example())
        from finetune_llm.build_knowledge_v2 import build_dataset

        with self.assertRaisesRegex(ValueError, "valid"):
            build_dataset(self.root, self.examples, self.frozen)

    def test_does_not_overwrite_an_existing_versioned_dataset(self):
        self._write_examples(self._example())
        existing = self.root / "heritage-train-v2.csv"
        existing.write_bytes(b"previous training data")
        from finetune_llm.build_knowledge_v2 import build_dataset

        with self.assertRaises(FileExistsError):
            build_dataset(self.root, self.examples, self.frozen)
        self.assertEqual(existing.read_bytes(), b"previous training data")
        self.assertFalse((self.root / "heritage-advice-v2.csv").exists())


if __name__ == "__main__":
    unittest.main()
