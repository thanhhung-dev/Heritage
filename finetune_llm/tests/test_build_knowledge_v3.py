import ast
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from finetune_llm.prepare_kaggle import csv_bytes, read_rows


ROOT = Path(__file__).resolve().parents[2]


def prompt_in(path: Path, name: str) -> str:
    tree = ast.parse(path.read_text(encoding="utf-8"))
    return next(ast.literal_eval(node.value) for node in tree.body
                if isinstance(node, ast.Assign)
                and any(isinstance(target, ast.Name) and target.id == name for target in node.targets))


class KnowledgeV3DatasetTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.source = self.root / "knowledge/curated/vi/site/history.md"
        self.source.parent.mkdir(parents=True)
        self.source.write_text("Năm 1902 lập phủ. Năm 1917 cải tạo cung. Năm 1922 trao cho Vĩnh Thụy.", encoding="utf-8")
        self.train = self._row("Cung hình thành ra sao?", "Nguồn cũ", "Đáp án cũ.")
        self.advice = self._row("Thăm cung thế nào?", "Gợi ý cũ", "Tư vấn cũ.")
        self.valid = self._row("Câu valid?", "Nguồn valid", "Đáp án valid.")
        for filename, row in (("heritage-train-v2.csv", self.train),
                              ("heritage-advice-v2.csv", self.advice),
                              ("heritage-valid-24.csv", self.valid)):
            (self.root / filename).write_bytes(csv_bytes([row]))
        self.frozen = self.root / "frozen.jsonl"
        self.frozen.write_text(json.dumps({"question": "Câu kiểm tra giữ riêng?"}) + "\n", encoding="utf-8")
        self.examples = self.root / "revisions.jsonl"

    @staticmethod
    def _row(question, passage, answer):
        return {"question": question, "context": f"Nguồn: [Passage 1]\n{passage}",
                "answer": json.dumps({"answer_type": "answered", "answer": answer}, ensure_ascii=False)}

    def _example(self, question="Cung hình thành ra sao?", text="Năm 1902 lập phủ."):
        return {"group": "history", "question": question,
                "passages": [{"path": "knowledge/curated/vi/site/history.md", "text": text}],
                "answer_type": "answered", "answer": "Năm 1902 lập phủ; đến 1917 mới cải tạo thành cung."}

    def _write(self, *examples):
        self.examples.write_text("\n".join(json.dumps(x, ensure_ascii=False) for x in examples) + "\n",
                                 encoding="utf-8")

    def test_revises_existing_answers_and_adds_new_examples_to_one_train_csv(self):
        self._write(self._example(), self._example("Vĩnh Thụy nhận cung năm nào?", "Năm 1922 trao cho Vĩnh Thụy."))
        from finetune_llm.build_knowledge_v3 import build_dataset

        build_dataset(self.root, self.examples, self.frozen)
        rows = read_rows(self.root / "heritage-train-v3.csv")
        self.assertEqual(len(rows), 3)
        self.assertEqual(rows[0]["question"], self.train["question"])
        self.assertIn("Năm 1902 lập phủ.", rows[0]["context"])
        self.assertEqual(rows[1], self.advice)
        self.assertEqual(rows[2]["question"], "Vĩnh Thụy nhận cung năm nào?")
        self.assertEqual(read_rows(self.root / "heritage-valid-24.csv"), [self.valid])
        self.assertEqual(read_rows(self.root / "heritage-train-v2.csv"), [self.train])

    def test_rejects_unsupported_excerpt_and_frozen_or_valid_question(self):
        from finetune_llm.build_knowledge_v3 import build_dataset

        for example in (self._example(text="Thông tin không có trong nguồn."),
                        self._example("Câu kiểm tra giữ riêng?"), self._example("Câu valid?")):
            with self.subTest(example=example["question"]):
                self._write(example)
                with self.assertRaises(ValueError):
                    build_dataset(self.root, self.examples, self.frozen)
                self.assertFalse((self.root / "heritage-train-v3.csv").exists())

    def test_rejects_duplicate_revisions(self):
        from finetune_llm.build_knowledge_v3 import build_dataset

        self._write(self._example(), self._example())
        with self.assertRaisesRegex(ValueError, "trùng trong bộ v3"):
            build_dataset(self.root, self.examples, self.frozen)
        self.assertFalse((self.root / "heritage-train-v3.csv").exists())

    def test_refuses_source_leakage_and_overwriting_output(self):
        from finetune_llm.build_knowledge_v3 import build_dataset

        self._write(self._example("Câu khác?", text="Nguồn valid"))
        self.source.write_text("Nguồn valid. Năm 1902 lập phủ.", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "valid"):
            build_dataset(self.root, self.examples, self.frozen)
        self._write(self._example())
        output = self.root / "heritage-train-v3.csv"
        output.write_bytes(b"previous data")
        with self.assertRaises(FileExistsError):
            build_dataset(self.root, self.examples, self.frozen)
        self.assertEqual(output.read_bytes(), b"previous data")


class V3TrainingContractTests(unittest.TestCase):
    def test_training_and_runtime_prompts_match_the_requested_answer_style(self):
        train = prompt_in(ROOT / "finetune_llm/finetune.py", "HERITAGE_SYSTEM")
        runtime = prompt_in(ROOT / "apps/backend/ai/answering/conversation.py", "GROUNDED_CONVERSATION_SYSTEM")
        self.assertEqual(train, runtime)
        for instruction in ("giải thích mạch lạc", "nhiều gợi ý", "ngân sách cả nhóm",
                            "tiền đề sai", "mốc thời gian", "giá tại thời điểm", "kiểm tra lại"):
            with self.subTest(instruction=instruction):
                self.assertIn(instruction, train.casefold())
        self.assertIn('"answer_type"', train)
        self.assertIn('"answer"', train)


if __name__ == "__main__":
    unittest.main()
