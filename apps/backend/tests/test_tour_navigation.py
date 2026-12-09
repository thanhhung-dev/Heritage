"""Scene recommendations remain optional, bounded and independent of evidence."""
import json
import unittest
from types import SimpleNamespace
from unittest.mock import Mock

from pydantic import ValidationError

from apps.backend.api.public.chat.schemas import (
    ChatRequest,
    NavigationScene,
    TourReplyContext,
)


class TourNavigationTests(unittest.IsolatedAsyncioTestCase):
    def generator(self, plan, *, placement="elsewhere", quote="", target_quote="Bia Khiêm Cung Ký"):
        def generate(**kwargs):
            if "placement" in kwargs["navigation_schema"]["properties"]:
                return json.dumps({"placement": placement, "current_quote": quote,
                                   "destination_quotes": [{"scene_id": item["scene_id"], "quote": target_quote}
                                                          for item in plan["destinations"]
                                                          if item["scene_id"] in {42, 58}]})
            return json.dumps(plan)
        return Mock(side_effect=generate)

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
            request, self.context(), self.generator(payload),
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

    async def test_current_scene_metadata_wins_when_planner_misclassifies_shared_topic(self):
        """A shared topic must not send the visitor away from an already matching scene."""
        request = self.request("Bia Khiêm Cung Ký là gì?")
        request.tour_context.scene_id = 506
        context = self.context().model_copy(update={
            "scene_id": 506,
            "scene_key": "s3",
            "scene_title": "Khiêm Cung Ký – Lời tự thuật của nhà vua",
            "navigation_scenes": [
                NavigationScene(
                    scene_id=506,
                    scene_key="s3",
                    scene_title="Khiêm Cung Ký – Lời tự thuật của nhà vua",
                    description="Khám phá tấm bia Khiêm Cung Ký và lời tự thuật của vua Tự Đức.",
                ),
                *self.context().navigation_scenes[1:],
            ],
        })
        planner_result = {
            "current_scene_matches": False,
            "decision": "suggest",
            "question": request.message,
            "destinations": [{"scene_id": 42, "match": "Bia Khiêm Cung Ký"}],
        }
        from apps.backend.services.tour_navigation import prepare_navigation
        effective, offer = await prepare_navigation(
            request, context, Mock(return_value=json.dumps(planner_result)),
            lambda: SimpleNamespace(truncated=False),
        )
        self.assertIs(effective, request)
        self.assertIsNone(offer)

    async def test_shared_subject_in_title_description_or_highlight_prevents_navigation(self):
        from apps.backend.services.tour_navigation import prepare_navigation

        for field in ("scene_title", "description", "highlights"):
            with self.subTest(field=field):
                context = self.context()
                current = context.navigation_scenes[0]
                setattr(current, field, ["Bia Khiêm Cung Ký: văn bia"] if field == "highlights"
                        else "Khiêm Cung Ký – Lời tự thuật của nhà vua")
                request = self.request("bia khiem cung ky la gi?")
                result = {
                    "question": request.message, "current_scene_matches": False,
                    "decision": "suggest",
                    "destinations": [{"scene_id": 42, "match": "Bia Khiêm Cung Ký"}],
                }
                effective, offer = await prepare_navigation(
                    request, context, Mock(return_value=json.dumps(result)),
                    lambda: SimpleNamespace(truncated=False),
                )
                self.assertIsNone(offer)
                self.assertIs(effective, request)

    async def test_shared_area_name_does_not_block_a_different_scene_subject(self):
        # Both scenes mention the area, but only the destination describes the bia.
        context = self.context()
        context.navigation_scenes[1].description = "Lăng Tự Đức: Bia Khiêm Cung Ký"
        from apps.backend.services.tour_navigation import prepare_navigation
        request = self.request("Bia Khiêm Cung Ký ở Lăng Tự Đức là gì?")
        result = {
            "question": request.message, "current_scene_matches": False, "decision": "suggest",
            "destinations": [{"scene_id": 42, "match": "Lăng Tự Đức: Bia Khiêm Cung Ký"}],
        }
        _, offer = await prepare_navigation(
            request, context, self.generator(result, target_quote="Lăng Tự Đức: Bia Khiêm Cung Ký"),
            lambda: SimpleNamespace(truncated=False),
        )
        self.assertEqual(offer["scene_navigation"]["destinations"][0]["scene_id"], 42)

    async def test_unasked_or_invalid_destination_quote_cannot_suppress_navigation(self):
        from apps.backend.services.tour_navigation import prepare_navigation
        for match in ("Khiêm Cung Ký", "Đây là nội dung bịa"):
            with self.subTest(match=match):
                context = self.context()
                context.navigation_scenes[0].description = "Khiêm Cung Ký"
                context.navigation_scenes[2].description = "Điện Hòa Khiêm"
                request = self.request("Điện Hòa Khiêm có gì?")
                result = {
                    "question": request.message, "current_scene_matches": False, "decision": "suggest",
                    "destinations": [{"scene_id": 42, "match": match},
                                     {"scene_id": 58, "match": "Điện Hòa Khiêm"}],
                }
                _, offer = await prepare_navigation(
                    request, context, self.generator(result, target_quote="Điện Hòa Khiêm"),
                    lambda: SimpleNamespace(truncated=False),
                )
                self.assertIn(58, [d["scene_id"] for d in offer["scene_navigation"]["destinations"]])

    async def test_visit_overview_and_comparison_questions_skip_navigation(self):
        from apps.backend.services.tour_navigation import prepare_navigation
        for question in (
            "tư vấn cho tôi, nhóm bạn 4 người lịch trình đi tới địa điểm này cho hợp lý nhất",
            "Nhóm tôi đi 4 người, lịch trình thế nào?",
            "Giới thiệu tổng quan Lăng Tự Đức",
            "Điện Hòa Khiêm khác Khiêm Cung Ký thế nào?",
            "So sánh Điện Hòa Khiêm và Khiêm Cung Ký",
            "Xin chào",
        ):
            with self.subTest(question=question):
                generate = Mock(side_effect=AssertionError("Broad questions should answer directly"))
                request = self.request(question)
                effective, offer = await prepare_navigation(request, self.context(), generate, lambda: None)
                self.assertIsNone(offer)
                self.assertIs(effective, request)
                generate.assert_not_called()

    async def test_reference_to_another_place_is_not_a_local_subject(self):
        from apps.backend.services.tour_navigation import prepare_navigation
        context = self.context()
        context.navigation_scenes[0].description = "Từ đây đi tiếp tới Khiêm Cung Ký."
        request = self.request()
        plan = {"question": request.message, "current_scene_matches": False, "decision": "suggest",
                "destinations": [{"scene_id": 42, "match": "Bia Khiêm Cung Ký"}]}
        generate = self.generator(plan, placement="elsewhere", quote=context.navigation_scenes[0].description)
        _, offer = await prepare_navigation(request, context, generate, lambda: SimpleNamespace(truncated=False))
        self.assertIsNotNone(offer)
        self.assertEqual(generate.call_count, 2)

    async def test_semantic_alias_can_stay_without_shared_words(self):
        from apps.backend.services.tour_navigation import prepare_navigation
        context = self.context()
        context.navigation_scenes[0].scene_title = "Khiêm Cung Ký – Lời tự thuật của nhà vua"
        request = self.request("Tấm bia tự thuật của vua là gì?")
        plan = {"question": request.message, "current_scene_matches": False, "decision": "suggest",
                "destinations": [{"scene_id": 42, "match": "Bia Khiêm Cung Ký"}]}
        generate = self.generator(plan, placement="here", quote=context.navigation_scenes[0].scene_title)
        _, offer = await prepare_navigation(request, context, generate, lambda: SimpleNamespace(truncated=False))
        self.assertIsNone(offer)
        self.assertEqual(generate.call_count, 2)

    async def test_uncertain_broken_or_ungrounded_verification_does_not_offer_navigation(self):
        from apps.backend.services.tour_navigation import prepare_navigation
        for placement, quote, target_quote in (
            ("uncertain", "", "Bia Khiêm Cung Ký"),
            ("elsewhere", "Không có câu này trong metadata", "Bia Khiêm Cung Ký"),
            ("elsewhere", "", "Nội dung tự bịa"),
        ):
            with self.subTest(placement=placement, quote=quote, target_quote=target_quote):
                request = self.request()
                plan = {"question": request.message, "current_scene_matches": False, "decision": "suggest",
                        "destinations": [{"scene_id": 42, "match": "Bia Khiêm Cung Ký"}]}
                generate = self.generator(plan, placement=placement, quote=quote, target_quote=target_quote)
                _, offer = await prepare_navigation(request, self.context(), generate,
                                                    lambda: SimpleNamespace(truncated=False))
                self.assertIsNone(offer)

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
