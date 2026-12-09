"""Scene recommendations remain optional, bounded and independent of evidence."""
import json
import unittest
from types import SimpleNamespace
from unittest.mock import Mock

from pydantic import ValidationError

from apps.backend.api.public.chat.schemas import ChatRequest, TourReplyContext


class TourNavigationTests(unittest.IsolatedAsyncioTestCase):
    def request(self, message="Bia Khiêm Cung Ký có ý nghĩa gì?", **navigation):
        return ChatRequest(
            message=message, active_area_id="lang-tu-duc", heritage_id=7,
            tour_context={"scene_id": 31},
            scene_navigation={"action": "suggest", **navigation},
        )

    def context(self):
        return TourReplyContext(
            scene_id=31, scene_key="s0", scene_title="Tổng quan", mode="scene",
            navigation_scenes=[
                {"scene_id": 31, "scene_key": "s0", "scene_title": "Tổng quan", "description": "Lăng Tự Đức"},
                {"scene_id": 42, "scene_key": "s2", "scene_title": "Nhà bia", "description": "Bia Khiêm Cung Ký"},
                {"scene_id": 58, "scene_key": "s5", "scene_title": "Góc nhìn nhà bia", "description": "",
                 "highlights": ["Bia Khiêm Cung Ký: văn bia"]},
            ],
        )

    async def plan(self, request, result):
        from apps.backend.services.tour_navigation import prepare_navigation
        payload = {"current_scene_matches": False, **result}
        return await prepare_navigation(
            request, self.context(), Mock(return_value=json.dumps(payload)),
            lambda: SimpleNamespace(truncated=False),
        )

    async def test_returns_multiple_real_destinations_without_invented_or_current_scenes(self):
        request = self.request()
        effective, offer = await self.plan(request, {
            "decision": "suggest", "question": request.message,
            "destinations": [
                {"scene_id": 42, "match": "Bia Khiêm Cung Ký"},
                {"scene_id": 58, "match": "Bia Khiêm Cung Ký"},
                {"scene_id": 999, "match": "Bia Khiêm Cung Ký"},
            ],
        })
        self.assertEqual([item["scene_id"] for item in offer["scene_navigation"]["destinations"]], [42, 58])
        self.assertEqual(offer["scene_navigation"]["destinations"][0]["scene_key"], "s2")
        self.assertEqual(offer["reply_context"]["scene_id"], 31)
        self.assertNotIn("navigation_scenes", offer["reply_context"])
        self.assertEqual(offer["sources"], [])
        self.assertEqual(offer["answer_type"], "suggestion")

    async def test_general_questions_and_unsupported_matches_do_not_force_navigation(self):
        for decision, destinations in (
            ("answer", []),
            ("suggest", [{"scene_id": 42, "match": "Một sự kiện không có trong mô tả"}]),
            ("suggest", [{"scene_id": 31, "match": "Lăng Tự Đức"}]),
        ):
            request = self.request("Lăng Tự Đức xây năm nào?")
            effective, offer = await self.plan(request, {
                "decision": decision, "question": request.message, "destinations": destinations,
            })
            self.assertIsNone(offer)
            self.assertIs(effective, request)
        # When current_scene_matches is true, never offer another scene even if destinations is populated.
        current_req = self.request("Bia Khiêm Cung Ký có ý nghĩa gì?")
        effective, offer = await self.plan(current_req, {
            "current_scene_matches": True, "decision": "suggest", "question": current_req.message,
            "destinations": [{"scene_id": 42, "match": "Bia Khiêm Cung Ký"}],
        })
        self.assertIsNone(offer)
        self.assertIs(effective, current_req)

    async def test_refusal_answers_pending_question_but_new_question_replaces_it(self):
        original = "Bia Khiêm Cung Ký có ý nghĩa gì?"
        request = self.request("Không chuyển, cứ giải thích ở đây", action="reply", question=original)
        effective, offer = await self.plan(request, {
            "decision": "answer_here", "question": "Model không được thay câu đã giữ",
            "destinations": [],
        })
        self.assertIsNone(offer)
        self.assertEqual(effective.message, original)
        self.assertIsNone(effective.scene_navigation)
        self.assertEqual(effective.conversation_context, [])
        changed = self.request("Lăng Tự Đức ở đâu?", action="reply", question=original)
        effective, offer = await self.plan(changed, {
            "decision": "answer", "question": changed.message, "destinations": [],
        })
        self.assertIsNone(offer)
        self.assertEqual(effective.message, changed.message)

    async def test_arrival_and_explicit_here_bypass_planning_and_old_highlight_scope(self):
        from apps.backend.services.tour_navigation import prepare_navigation
        original = "Bia Khiêm Cung Ký có ý nghĩa gì?"
        for action in ("arrived", "answer_here"):
            request = self.request(original, action=action, question=original,
                                   **({"target_scene_id": 31} if action == "arrived" else {}))
            generate = Mock(side_effect=AssertionError("Continuation must not re-offer scenes"))
            effective, offer = await prepare_navigation(request, self.context(), generate, lambda: None)
            self.assertEqual(effective.message, original)
            self.assertIsNone(effective.scene_navigation)
            self.assertIsNone(offer)

    def test_continuation_requires_tour_identity_question_and_matching_arrival(self):
        for navigation in (
            {"action": "arrived", "question": "Câu cũ", "target_scene_id": 42},
            {"action": "arrived", "question": "Câu cũ"},
            {"action": "answer_here"},
            {"action": "reply", "question": ""},
        ):
            with self.subTest(navigation=navigation), self.assertRaises(ValidationError):
                self.request(**navigation)
        with self.assertRaises(ValidationError):
            ChatRequest(message="Câu hỏi", scene_navigation={"action": "suggest"})

    async def test_planner_failure_preserves_the_existing_answer_path(self):
        from apps.backend.services.tour_navigation import prepare_navigation
        request = self.request()
        for raw, truncated in (("not json", False), ("{}", False), ("{}", True)):
            effective, offer = await prepare_navigation(
                request, self.context(), Mock(return_value=raw), lambda: SimpleNamespace(truncated=truncated),
            )
            self.assertIs(effective, request)
            self.assertIsNone(offer)
