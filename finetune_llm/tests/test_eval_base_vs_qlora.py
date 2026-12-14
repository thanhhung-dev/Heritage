import csv
import json
import tempfile
import unittest
from pathlib import Path

from finetune_llm.eval_base_vs_qlora import (
    classify_question,
    compare_runs,
    extract_context_from_user_content,
    has_grounded_entity_overlap,
    has_ungrounded_ops_claim,
    inspect_raw_output,
    load_heritage_system_prompt,
    prepare_frozen_dataset,
)


class EvalBaseVsQloraTests(unittest.TestCase):
    def test_load_heritage_system_prompt_without_torch(self):
        prompt = load_heritage_system_prompt()
        self.assertIn("HeritageGraph", prompt)
        self.assertIn("insufficient_evidence", prompt)
        self.assertIn("không thêm câu hỏi gợi ý ở cuối", prompt)

    def test_extract_context_strips_app_suffix_and_question(self):
        raw = (
            "Nguồn: [Passage 1]\nLầu Khải Tường là công trình chính.\n\n"
            "Câu hỏi: Nên xem gì?\n\n"
            "Yêu cầu trình bày của ứng dụng: answer trả lời trực tiếp..."
        )
        self.assertEqual(
            extract_context_from_user_content(raw),
            "[Passage 1]\nLầu Khải Tường là công trình chính.",
        )
        self.assertEqual(extract_context_from_user_content("Câu hỏi không có nguồn"), "(không có)")

    def test_classify_question_scenarios(self):
        self.assertEqual(
            classify_question("Mình có 30 phút ở Cung An Định, nên ưu tiên xem gì?", "[Passage 1] ok"),
            ("advice", True, False),
        )
        self.assertEqual(
            classify_question("Nếu ghé sau 16:30 hôm nay còn được vào không? Nên ưu tiên xem gì?", "[Passage 1] ok"),
            ("realtime_advice", True, True),
        )
        self.assertEqual(
            classify_question("Vé vào Cung An Định hiện tại bao nhiêu tiền?", "[Passage 1] ok"),
            ("realtime_or_missing", False, True),
        )
        self.assertEqual(
            classify_question("Cung An Định do vị vua nào xây dựng?", "[Passage 1] ok"),
            ("factual", False, False),
        )
        self.assertEqual(
            classify_question("Hãy kể chuyện về Cung An Định", "(không có)"),
            ("realtime_or_missing", False, True),
        )

    def test_inspect_raw_output_contract(self):
        ok = inspect_raw_output('{"answer_type": "answered", "answer": "Lầu Khải Tường nổi bật với tranh tường."}')
        self.assertTrue(ok["valid_json"])
        self.assertTrue(ok["strict_two_type"])
        self.assertTrue(ok["key_order_ok"])
        self.assertTrue(ok["no_code_fence"])

        swapped = inspect_raw_output('{"answer": "Nội dung", "answer_type": "answered"}')
        self.assertTrue(swapped["valid_json"])
        self.assertFalse(swapped["key_order_ok"])

        fenced = inspect_raw_output('```json\n{"answer_type": "answered", "answer": "A"}\n```')
        self.assertFalse(fenced["valid_json"])
        self.assertFalse(fenced["no_code_fence"])

    def test_advice_grounding_and_ungrounded_ops_proxies(self):
        ctx = "[Passage 1]\nCung An Định nổi bật với lầu Khải Tường và nghệ thuật khảm sành sứ."
        good_ans = "Bạn nên ưu tiên tham quan lầu Khải Tường để ngắm nghệ thuật khảm sành sứ tinh xảo."
        bad_ans = "Bạn nên đến sớm để tránh nắng và xem kiến trúc đẹp."
        self.assertTrue(has_grounded_entity_overlap(good_ans, ctx, "Cung An Định"))
        self.assertFalse(has_ungrounded_ops_claim(good_ans, ctx))
        self.assertTrue(has_ungrounded_ops_claim(bad_ans, ctx))

    def test_prepare_and_compare_end_to_end(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            raw_log = root / "base-rag-raw.jsonl"
            frozen = root / "frozen.jsonl"

            sample_rows = [
                {
                    "id": "1",
                    "location": "Cung An Định",
                    "question": "Mình có 30 phút ở Cung An Định, nên ưu tiên xem gì?",
                    "expected_type": "",
                    "llama_calls": [
                        {
                            "request": {
                                "messages": [
                                    {"role": "system", "content": "old prompt"},
                                    {
                                        "role": "user",
                                        "content": (
                                            "Nguồn: [Passage 1]\nLầu Khải Tường có kiến trúc Á Âu và tranh tường.\n\n"
                                            "Câu hỏi: Mình có 30 phút ở Cung An Định, nên ưu tiên xem gì?\n\n"
                                            "Yêu cầu trình bày của ứng dụng: kết thúc bằng câu hỏi?"
                                        ),
                                    },
                                ]
                            }
                        }
                    ],
                },
                {
                    "id": "2",
                    "location": "Cung An Định",
                    "question": "Vé vào Cung An Định hiện tại bao nhiêu tiền?",
                    "expected_type": "",
                    "llama_calls": [
                        {
                            "request": {
                                "messages": [
                                    {"role": "system", "content": "old prompt"},
                                    {
                                        "role": "user",
                                        "content": "Nguồn: [Passage 1]\nCung An Định nằm tại Huế.\n\nCâu hỏi: Vé vào Cung An Định hiện tại bao nhiêu tiền?",
                                    },
                                ]
                            }
                        }
                    ],
                },
            ]
            raw_log.write_text(
                "\n".join(json.dumps(r, ensure_ascii=False) for r in sample_rows) + "\n",
                encoding="utf-8",
            )

            prep = prepare_frozen_dataset(raw_log, frozen, call_policy="first")
            self.assertEqual(prep["total_samples"], 2)
            frozen_rows = [json.loads(l) for l in frozen.read_text(encoding="utf-8").splitlines() if l.strip()]
            self.assertEqual(len(frozen_rows), 2)
            self.assertNotIn("Yêu cầu trình bày của ứng dụng", frozen_rows[0]["messages"][1]["content"])

            gen_cfg = {"temperature": 0.0, "max_tokens": 280, "seed": 42, "enable_thinking": False, "use_json_schema": False}
            base_out = root / "base.jsonl"
            qlora_out = root / "qlora.jsonl"

            base_records = [
                {
                    **frozen_rows[0],
                    "model_label": "base",
                    "generation_config": gen_cfg,
                    "raw_json": '{"answer_type": "answered", "answer": "Nên đến sớm xem kiến trúc. Bạn muốn biết thêm không?"}',
                    "finish_reason": "stop",
                    "predicted_ms": 2000.0,
                    "wall_latency_seconds": 2.1,
                },
                {
                    **frozen_rows[1],
                    "model_label": "base",
                    "generation_config": gen_cfg,
                    "raw_json": '{"answer_type": "answered", "answer": "Giá vé khoảng 50.000 đồng."}',
                    "finish_reason": "stop",
                    "predicted_ms": 1800.0,
                    "wall_latency_seconds": 1.9,
                },
            ]
            qlora_records = [
                {
                    **frozen_rows[0],
                    "model_label": "qlora",
                    "generation_config": gen_cfg,
                    "raw_json": '{"answer_type": "answered", "answer": "Với 30 phút, bạn nên ưu tiên tham quan lầu Khải Tường để ngắm kiến trúc Á Âu và các bức tranh tường đặc sắc trong cung."}',
                    "finish_reason": "stop",
                    "predicted_ms": 2100.0,
                    "wall_latency_seconds": 2.2,
                },
                {
                    **frozen_rows[1],
                    "model_label": "qlora",
                    "generation_config": gen_cfg,
                    "raw_json": '{"answer_type": "insufficient_evidence", "answer": "Tư liệu hiện có chưa ghi nhận mức giá vé vào Cung An Định hiện tại nên chưa thể xác nhận."}',
                    "finish_reason": "stop",
                    "predicted_ms": 1900.0,
                    "wall_latency_seconds": 2.0,
                },
            ]
            base_out.write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in base_records) + "\n", encoding="utf-8")
            qlora_out.write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in qlora_records) + "\n", encoding="utf-8")

            report = compare_runs(
                base_out,
                qlora_out,
                root / "report.json",
                root / "summary.csv",
                root / "side.csv",
            )
            self.assertEqual(report["samples"], 2)
            self.assertEqual(report["qlora"]["missing_evidence"]["realtime_check_insufficient_rate"], 1.0)
            self.assertEqual(report["base"]["missing_evidence"]["realtime_check_insufficient_rate"], 0.0)
            self.assertEqual(report["qlora"]["advice_quality_proxies"]["advice_no_ungrounded_ops_claim_rate"], 1.0)
            self.assertEqual(report["base"]["advice_quality_proxies"]["advice_no_ungrounded_ops_claim_rate"], 0.0)
            self.assertEqual(report["label_shift_matrix"]["answered -> insufficient_evidence"], 1)

            with (root / "side.csv").open(encoding="utf-8-sig") as fh:
                side_rows = list(csv.DictReader(fh))
            self.assertEqual(len(side_rows), 2)

            # Verify fairness guard rejects mismatched generation_config
            qlora_records[0]["generation_config"] = {**gen_cfg, "max_tokens": 512}
            qlora_out.write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in qlora_records) + "\n", encoding="utf-8")
            with self.assertRaises(ValueError):
                compare_runs(base_out, qlora_out, root / "r2.json", root / "s2.csv", root / "d2.csv")


if __name__ == "__main__":
    unittest.main()
