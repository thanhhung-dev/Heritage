"""Context and evidence stay distinct throughout follow-up generation."""
import ast
from pathlib import Path
import unittest
from unittest.mock import patch

from apps.backend.ai.answering.conversation import (
    GROUNDED_CONVERSATION_SYSTEM,
    conversation_json_schema,
    conversation_messages,
)
from apps.backend.services.tour_scope import area_system_policy, resolve_area


class ChatContextRegressionTests(unittest.TestCase):
    def setUp(self):
        # These assertions exercise the opt-in, source-required RAG contract.
        self.enterContext(patch.dict("os.environ", {"CHAT_REQUIRE_SOURCES": "true"}))

    def test_each_evidence_id_remains_attached_to_its_text(self):
        context = "[Passage 42]\nBia Khiêm Cung Ký tại Bi Đình.\n\n[Passage 91]\nTư liệu thứ hai."
        prompt = conversation_messages(context, "Đây là bia Khiêm Cung Ký à?")
        self.assertEqual(set(conversation_json_schema()["properties"]), {"answer_type", "answer"})
        self.assertIn(context, prompt[-1]["content"])

    def test_followup_retains_both_roles_and_subject_beyond_old_summary_limit(self):
        history = [
            {"role": "user", "content": "Đây là cái gì?"},
            {"role": "assistant", "content": "Giới thiệu. " * 30 + "Đây là bia Khiêm Cung Ký."},
        ]
        for question in ("Chứ đây không là bia Khiêm Cung Ký à?", "Nó do ai soạn?", "Còn điện Hòa Khiêm thì sao?"):
            with self.subTest(question=question):
                prompt = conversation_messages("[Passage 42]\nTư liệu", question, dialogue=history)
                self.assertEqual(prompt[1:3], history)
                self.assertIn(question, prompt[-1]["content"])
                self.assertIn("không phải bằng chứng lịch sử", prompt[-1]["content"])

    def test_recall_preserves_dialogue_but_does_not_turn_it_into_evidence(self):
        history = [{"role": "user", "content": "Tôi vừa hỏi về bia."}]
        prompt = conversation_messages("", "Tôi vừa hỏi gì?", dialogue=history)
        self.assertEqual(prompt[1], history[0])
        self.assertIn("không dùng Passage", prompt[-1]["content"])

    def test_verified_view_context_is_separate_from_evidence(self):
        prompt = conversation_messages(
            "[Passage 42]\nBia Khiêm Cung Ký.", "Đây là gì?",
            viewing_context='{"scene_title": "Bi Đình", "highlight_title": "Bia Khiêm Cung Ký"}',
        )
        self.assertIn("Bi Đình", prompt[0]["content"])
        self.assertIn("không thay thế Passage", prompt[0]["content"])
        self.assertNotIn("scene_title", prompt[-1]["content"])

    def test_current_information_is_answerable_only_with_timely_evidence(self):
        prompt = conversation_messages("[Passage WEB-1]\nThông báo cập nhật cho ngày được hỏi.",
                                       "Hôm nay mở cửa lúc mấy giờ?")[0]["content"]
        self.assertIn("thông tin hiện hành", prompt)
        self.assertIn("phù hợp với thời điểm được hỏi", prompt)
        self.assertIn("nguồn bổ sung", prompt)
        self.assertNotIn("hỏi thông tin thời gian thực (giá vé", prompt)

    def test_tour_policy_keeps_partial_questions_eligible_for_web_research(self):
        policy = area_system_policy(resolve_area("lang-tu-duc"))
        self.assertIn("chỉ trả answered khi đủ căn cứ cho mọi ý", policy)
        self.assertIn("còn thiếu ý thì insufficient_evidence", policy)

    def test_grounded_prompt_matches_qlora_finetune_100_percent(self):
        finetune_path = Path(__file__).resolve().parents[3] / "finetune_llm" / "finetune.py"
        tree = ast.parse(finetune_path.read_text(encoding="utf-8"))
        heritage_system = next(
            ast.literal_eval(node.value)
            for node in tree.body
            if isinstance(node, ast.Assign)
            and any(isinstance(t, ast.Name) and t.id == "HERITAGE_SYSTEM" for t in node.targets)
        )
        self.assertEqual(GROUNDED_CONVERSATION_SYSTEM, heritage_system)
        context = "[Passage 1]\nLăng Tự Đức có Bi Đình."
        question = "Lăng Tự Đức có gì?"
        prompt = conversation_messages(context, question)
        self.assertEqual(
            prompt,
            [
                {"role": "system", "content": heritage_system},
                {"role": "user", "content": f"Nguồn: {context}\n\nCâu hỏi: {question}"},
            ],
        )
