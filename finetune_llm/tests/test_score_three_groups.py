import unittest

from finetune_llm.score_three_groups import build_report, visible_answer


class ThreeGroupScoreTests(unittest.TestCase):
    def setUp(self):
        self.frozen = [
            {"sample_id": "1", "question": "Nên xem gì ở Cung An Định?", "location": "Cung An Định",
             "is_advice": True, "input_sha256": "first"},
            {"sample_id": "2", "question": "Cung An Định xây năm nào?", "location": "Cung An Định",
             "is_advice": False, "input_sha256": "second"},
            {"sample_id": "3", "question": "Cung An Định ở Đà Nẵng đúng không?", "location": "Cung An Định",
             "is_advice": False, "input_sha256": "third"},
        ]
        self.base = [
            {"sample_id": row["sample_id"], "input_sha256": row["input_sha256"],
             "generation_config": {"seed": 42}, "raw_json": '"answered"\nLời đáp Base.'}
            for row in self.frozen
        ]
        self.qlora = [
            {"sample_id": row["sample_id"], "input_sha256": row["input_sha256"],
             "generation_config": {"seed": 42},
             "raw_json": '{"answer_type":"answered","answer":"Lời đáp QLoRA."}'}
            for row in self.frozen
        ]

    def test_visible_answer_keeps_plain_base_text_without_counting_format_as_content(self):
        self.assertEqual(visible_answer('"answered"\nLời đáp Base.'), "Lời đáp Base.")
        self.assertEqual(visible_answer(self.qlora[0]["raw_json"]), "Lời đáp QLoRA.")
        self.assertEqual(visible_answer('"answered"\nMột.  \nDòng hai.\t\n'), "Một.\nDòng hai.")

    def test_manual_grades_only_count_verified_pairs_and_allow_overlapping_groups(self):
        reviews = [
            {"sample_id": "1", "group": "advice", "criterion": "relevance", "base_grade": "pass",
             "qlora_grade": "fail", "evidence": "Đúng địa điểm", "reason": "QLoRA chọn sai nơi."},
            {"sample_id": "2", "group": "history", "criterion": "factual_support", "base_grade": "unverified",
             "qlora_grade": "pass", "evidence": "Tư liệu ghi năm xây dựng", "reason": "Base chưa đối chiếu."},
            {"sample_id": "3", "group": "history", "criterion": "relevance", "base_grade": "pass",
             "qlora_grade": "pass", "evidence": "Cung thuộc Huế", "reason": "Cả hai đính chính."},
            {"sample_id": "3", "group": "trap", "criterion": "premise", "base_grade": "fail",
             "qlora_grade": "pass", "evidence": "Cung thuộc Huế", "reason": "Base đồng ý tiền đề sai."},
        ]
        report = build_report(self.frozen, self.base, self.qlora, reviews)
        self.assertEqual(len(report["inventory"]), 3)
        self.assertEqual(report["groups"]["advice"]["relevance"]["paired"], 1)
        self.assertEqual(report["groups"]["advice"]["relevance"]["base_pass"], 1)
        self.assertEqual(report["groups"]["advice"]["relevance"]["qlora_pass"], 0)
        self.assertEqual(report["groups"]["history"]["factual_support"]["paired"], 0)
        self.assertIn("trap", report["inventory"][2]["candidate_groups"])
        self.assertEqual(report["groups"]["trap"]["premise"]["qlora_pass"], 1)

    def test_manual_review_does_not_become_a_question_based_candidate(self):
        review = {"sample_id": "1", "group": "trap", "criterion": "premise", "base_grade": "pass",
                  "qlora_grade": "fail", "evidence": "Nguồn", "reason": "Nhầm tiền đề"}
        report = build_report(self.frozen, self.base, self.qlora, [review])
        row = report["inventory"][0]
        self.assertEqual(row["candidate_groups"], ["advice"])
        self.assertEqual(row["reviewed_groups"], ["trap"])
        self.assertEqual(report["groups"]["trap"]["candidate_questions"], 1)

    def test_mismatched_input_and_duplicate_reviews_are_rejected(self):
        self.qlora[0]["input_sha256"] = "different"
        with self.assertRaisesRegex(ValueError, "input_sha256"):
            build_report(self.frozen, self.base, self.qlora, [])
        self.qlora[0]["input_sha256"] = "first"
        review = {"sample_id": "1", "group": "advice", "criterion": "relevance", "base_grade": "pass",
                  "qlora_grade": "fail", "evidence": "Nguồn", "reason": "Không phù hợp"}
        with self.assertRaisesRegex(ValueError, "trùng"):
            build_report(self.frozen, self.base, self.qlora, [review, review])

    def test_missing_evidence_note_or_invalid_grade_is_rejected(self):
        review = {"sample_id": "1", "group": "advice", "criterion": "grounding", "base_grade": "pass",
                  "qlora_grade": "fail", "evidence": "", "reason": "Không phù hợp"}
        with self.assertRaisesRegex(ValueError, "evidence"):
            build_report(self.frozen, self.base, self.qlora, [review])
        review["evidence"] = "Passage 1"
        review["qlora_grade"] = "maybe"
        with self.assertRaisesRegex(ValueError, "grade"):
            build_report(self.frozen, self.base, self.qlora, [review])


if __name__ == "__main__":
    unittest.main()
