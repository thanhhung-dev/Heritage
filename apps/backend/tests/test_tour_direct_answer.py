"""Tour questions answer through evidence rather than a scene handoff."""
import unittest
from unittest.mock import AsyncMock, Mock, patch

from apps.backend.api.public.chat.schemas import ChatRequest, TourReplyContext
from apps.backend.services.tour_chat import _answer_in_area


class TourDirectAnswerTests(unittest.IsolatedAsyncioTestCase):
    async def test_other_scene_subject_answers_without_navigation_planning(self):
        request = ChatRequest(
            message="Cổ vật 2 có ý nghĩa gì?", active_area_id="lang-tu-duc", heritage_id=7,
            tour_context={"scene_id": 31}, scene_navigation={"action": "suggest"},
        )
        context = TourReplyContext(scene_id=31, scene_key="s1", scene_title="Cảnh 1", mode="scene")
        answer = {"answer": "Thông tin có nguồn về cổ vật 2.", "answer_type": "answered"}
        companion = AsyncMock(return_value=answer)
        generate = Mock(side_effect=AssertionError("Only the answerer may call generation"))

        with patch("apps.backend.services.tour_chat.chat_requires_sources", return_value=False), \
                patch("apps.backend.services.tour_chat.answer_as_companion", companion):
            result = await _answer_in_area(request, Mock(), generate, lambda: None, reply_context=context)

        self.assertIs(result, answer)
        generate.assert_not_called()
        companion.assert_awaited_once()
        self.assertIs(companion.call_args.args[0], request)
        self.assertIs(companion.call_args.kwargs["reply_context"], context)


if __name__ == "__main__":
    unittest.main()
