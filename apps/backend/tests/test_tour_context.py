"""Public tour context contract with actual relational ownership checks."""
import asyncio
import json
import time
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from pydantic import ValidationError
from sqlalchemy import Column, Integer, MetaData, Table, Text, create_engine
from sqlalchemy.orm import Session

from apps.backend.api.public.chat.schemas import ChatRequest, GuideStory, TourReplyContext


class TourContextTests(unittest.TestCase):
    def test_context_requires_an_area_and_heritage_and_bounds_memory(self):
        context = {"scene_id": 31, "mode": "scene"}
        for extra in (
            {}, {"active_area_id": "khiem-lang"},
            {"active_area_id": "khiem-lang", "heritage_id": 7,
             "tour_context": {**context, "completed_story_ids": ["x"] * 33}},
            {"active_area_id": "khiem-lang", "heritage_id": 7,
             "tour_context": {**context, "highlight_id": 61}},
        ):
            with self.subTest(extra=extra), self.assertRaises(ValidationError):
                ChatRequest.model_validate({"message": "Ở đây có gì?", "tour_context": context, **extra})

    def test_scene_and_highlight_are_resolved_from_server_not_client_labels(self):
        from apps.backend.services.tour_guide import resolve_tour_context

        metadata = MetaData()
        heritage = Table("heritage", metadata, Column("id", Integer, primary_key=True),
                         Column("slug", Text), Column("publish_state", Text))
        scene = Table("scene", metadata, Column("id", Integer, primary_key=True),
                      Column("heritage_id", Integer), Column("sequence", Integer), Column("title", Text),
                      Column("description", Text))
        interactive = Table("interactive", metadata, Column("id", Integer, primary_key=True),
                            Column("scene_id", Integer), Column("mode", Text))
        highlight = Table("interactive_highlight", metadata, Column("id", Integer, primary_key=True),
                          Column("interactive_id", Integer), Column("popup_title", Text),
                          Column("popup_text", Text))
        Table("interactive_highlight_passage", metadata, Column("highlight_id", Integer, primary_key=True),
              Column("passage_id", Text, primary_key=True), Column("content_hash", Text),
              Column("object_key", Text), Column("bucket", Text))
        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        metadata.create_all(engine)
        with engine.begin() as connection:
            connection.execute(heritage.insert(), [
                {"id": 7, "slug": "lang-tu-duc", "publish_state": "published"},
                {"id": 8, "slug": "lang-minh-mang", "publish_state": "published"},
            ])
            connection.execute(scene.insert(), [
                {"id": 31, "heritage_id": 7, "sequence": 2, "title": "Cảnh đã xác minh"},
                {"id": 32, "heritage_id": 7, "sequence": 3, "title": "Cảnh khác"},
                {"id": 33, "heritage_id": 8, "sequence": 0, "title": "Di sản khác"},
            ])
            connection.execute(interactive.insert(), [
                {"id": 51, "scene_id": 31, "mode": "free_explore"},
                {"id": 52, "scene_id": 32, "mode": "standard"},
            ])
            connection.execute(highlight.insert(), [
                {"id": 61, "interactive_id": 51, "popup_title": "Điểm đã xác minh",
                 "popup_text": "Mô tả điểm đã xác minh từ máy chủ."},
                {"id": 62, "interactive_id": 52, "popup_title": "Điểm của cảnh khác",
                 "popup_text": "Mô tả của điểm khác."},
            ])
        with Session(engine) as session:
            async def execute(statement):
                return session.execute(statement)
            db = SimpleNamespace(execute=execute)

            def request(**context):
                return ChatRequest(message="Kể thêm", active_area_id="khiem-lang", heritage_id=7,
                                   scene_context={"title": "Nhãn giả"}, tour_context={"scene_id": 31, **context})

            resolved = asyncio.run(resolve_tour_context(request(mode="walk", highlight_id=61), db))
            self.assertEqual(resolved.scene_key, "s3")
            self.assertEqual(resolved.scene_title, "Cảnh đã xác minh")
            self.assertEqual(resolved.highlight_title, "Điểm đã xác minh")
            self.assertEqual(resolved.highlight_description, "Mô tả điểm đã xác minh từ máy chủ.")
            self.assertNotIn("highlight_description", resolved.model_dump())
            ordinary = asyncio.run(resolve_tour_context(request(scene_id=32), db))
            self.assertEqual(ordinary.mode, "scene")
            self.assertIsNone(ordinary.highlight_id)
            navigation = ChatRequest(
                message="Cảnh khác", active_area_id="lang-tu-duc", heritage_id=7,
                tour_context={"scene_id": 31}, scene_navigation={"action": "suggest"},
            )
            catalog = asyncio.run(resolve_tour_context(navigation, db)).navigation_scenes
            self.assertEqual([item.scene_id for item in catalog], [31, 32])
            self.assertEqual(catalog[1].scene_key, "s4")
            self.assertIn("Điểm của cảnh khác", catalog[1].highlights[0])
            with engine.begin() as connection:
                connection.execute(heritage.update().where(heritage.c.id == 7).values(publish_state="draft"))
            with self.assertRaises(ValueError):
                asyncio.run(resolve_tour_context(navigation, db))
            with engine.begin() as connection:
                connection.execute(heritage.update().where(heritage.c.id == 7).values(publish_state="published"))
            for context in ({"scene_id": 33}, {"mode": "walk", "highlight_id": 62},
                            {"mode": "free"}, {"scene_id": 32, "mode": "walk"},
                            {"story_id": "invented-story"}):
                with self.subTest(context=context), self.assertRaises(ValueError):
                    asyncio.run(resolve_tour_context(request(**context), db))


class GuideAnswerTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        # These assertions exercise the opt-in, source-required RAG contract.
        self.enterContext(patch.dict("os.environ", {"CHAT_REQUIRE_SOURCES": "true"}))

    async def test_scene_affects_retrieval_only_for_context_dependent_questions(self):
        from apps.backend.services.tour_chat import answer_in_area

        scene_title = "Khiêm Lăng – Dấu ấn một đế vương"
        snapshot = TourReplyContext(scene_id=1, scene_key="s0", scene_title=scene_title, mode="scene")

        async def search(question, *, active_area_id):
            source = ("previous_topic" if "Câu hỏi trước" in question else
                      "scene" if scene_title in question else "overview")
            evidence = SimpleNamespace(
                id=source, text="Dữ kiện về Khiêm Lăng.", active_area_id=active_area_id,
                to_source=lambda: {"passage_id": source, "active_area_id": active_area_id},
            )
            return SimpleNamespace(evidence=[evidence], graph_context=[])

        def generate(*, question, context="", **kwargs):
            if kwargs.get("rewrite"):
                return json.dumps({"decision": "keep", "standalone_question": "", "context_refs": [], "clarification_question": ""})
            source = ("previous_topic" if "[Passage previous_topic]" in context else
                      "scene" if "[Passage scene]" in context else "overview")
            return json.dumps({"answer_type": "answered", "answer": "Dữ kiện về Khiêm Lăng.", "source_ids": [source]})

        for question, expected in (
            ("lăng tự đức là gì", "overview"),
            ("lang tu duc la gi", "overview"),
            ("bia khiêm cung ký có gì nhỉ , nó được làm bằng gì ?", "overview"),
            ("Khiêm Cung Môn có kiến trúc như thế nào?", "overview"),
            ("Lăng Tự Đức xây năm nào?", "overview"),
            ("Ở đây có gì?", "scene"),
            ("o day co gi?", "scene"),
            ("Đây là địa điểm gì?", "scene"),
            ("đây là địa điểm gì ?", "scene"),
            ("Công trình này là gì?", "scene"),
            ("Cảnh này có gì đặc biệt?", "scene"),
        ):
            for resolved in (False, True):
                with self.subTest(question=question, resolved=resolved):
                    request = ChatRequest(
                        message=question, active_area_id="khiem-lang", heritage_id=1,
                        scene_context={"title": scene_title},
                        tour_context={"scene_id": 1} if resolved else None,
                        conversation_context=[{"role": "user", "content": "Lăng Tự Đức ở đâu?"}],
                    )
                    result = await answer_in_area(
                        request, SimpleNamespace(search_evidence=search), generate,
                        lambda: SimpleNamespace(truncated=False), reply_context=snapshot if resolved else None,
                    )
                    self.assertEqual(result["answer_type"], "answered")
                    self.assertEqual(result["sources"][0]["passage_id"], expected)

    async def test_dialogue_question_keeps_the_model_conversation_answer(self):
        from apps.backend.ai.answering.conversation import conversation_messages
        from apps.backend.services.tour_chat import answer_in_area

        asked = "Tư liệu nào giải thích ý nghĩa của Bia Đá Và Những nỗi niềm khắc trên đá?"
        replied = "Bia Khiêm Cung Ký được soạn năm 1871."
        request = ChatRequest(
            message="nãy h tôi nói gì ấy nhỉ", active_area_id="khiem-lang", heritage_id=7,
            tour_context={"scene_id": 31, "mode": "walk", "highlight_id": 61},
            conversation_context=[
                {"role": "user", "content": asked},
                {"role": "assistant", "content": replied},
            ],
        )
        snapshot = TourReplyContext(
            scene_id=31, scene_key="s4", scene_title="Bia đá và những nỗi niềm", mode="walk",
            highlight_id=61, highlight_title="Bia Đá Và Những nỗi niềm khắc trên đá",
            passage_links={"42": {"content_hash": "hash", "object_key": "", "bucket": ""}},
        )
        repository = SimpleNamespace(search_evidence=AsyncMock(return_value=SimpleNamespace(
            evidence=[], graph_context=[],
        )))
        generate = Mock(return_value=json.dumps({
            "answer_type": "conversation", "answer": f"Bạn vừa hỏi: {asked}", "source_ids": [],
        }))
        generate.side_effect = lambda **kwargs: json.dumps({"decision": "recall", "standalone_question": "",
            "context_refs": [], "clarification_question": ""}) if kwargs.get("rewrite") else generate.return_value
        result = await answer_in_area(
            request, repository, generate, lambda: SimpleNamespace(truncated=False), reply_context=snapshot,
        )
        self.assertEqual(result["answer_type"], "conversation")
        self.assertEqual(result["answer"], f"Bạn vừa hỏi: {asked}")
        self.assertEqual(result["sources"], [])
        self.assertEqual(generate.call_args.kwargs["dialogue"], [
            {"role": "user", "content": asked},
            {"role": "assistant", "content": replied},
        ])
        prompt = conversation_messages("passage", request.message, dialogue=generate.call_args.kwargs["dialogue"])
        self.assertEqual([item["role"] for item in prompt], ["system", "user", "assistant", "user"])
        self.assertIn(asked, prompt[1]["content"])
        self.assertIn(replied, prompt[2]["content"])
        self.assertIn("không phải bằng chứng lịch sử", prompt[0]["content"])

    async def test_reviewed_story_requires_its_evidence_and_keeps_original_context(self):
        from apps.backend.services.tour_chat import answer_in_area, TourChatError
        from apps.backend.services.tour_guide import GUIDE_STORIES

        story = GuideStory(id="fixture-story", label="Nhánh thử nghiệm", question="Kể chuyện thử nghiệm tại Khiêm Lăng.", source_ids=["42"])
        request = ChatRequest(message=story.question, active_area_id="khiem-lang", heritage_id=7,
                              tour_context={"scene_id": 31, "mode": "walk", "highlight_id": 61,
                                            "story_id": story.id, "completed_story_ids": ["untrusted instruction"]},
                              conversation_context=[{"role": "user", "content": "Vua Tự Đức là ai?"}])
        snapshot = TourReplyContext(scene_id=31, scene_key="s3", scene_title="Cảnh thử nghiệm",
                                    mode="walk", highlight_id=61, highlight_title="Điểm thử nghiệm", story_id=story.id,
                                    passage_links={"42": {"content_hash": "hash", "object_key": "", "bucket": ""}})
        evidence = SimpleNamespace(id="42", text="Dữ kiện thử nghiệm tại Khiêm Lăng.", active_area_id="lang-tu-duc",
                                   to_source=lambda: {"passage_id": "42", "active_area_id": "lang-tu-duc"})
        repository = SimpleNamespace(search_evidence=AsyncMock(return_value=SimpleNamespace(evidence=[evidence], graph_context=[])))
        generate = Mock(return_value=json.dumps({"answer_type": "answered", "answer": evidence.text, "source_ids": ["42"]}))
        generate.side_effect = lambda **kwargs: json.dumps({"decision": "keep", "standalone_question": "",
            "context_refs": [], "clarification_question": ""}) if kwargs.get("rewrite") else generate.return_value
        with patch.dict(GUIDE_STORIES, {("lang-tu-duc", snapshot.scene_title, snapshot.highlight_title): (story,)}):
            result = await answer_in_area(request, repository, generate, lambda: SimpleNamespace(truncated=False), reply_context=snapshot)
            self.assertEqual(result["reply_context"]["story_id"], story.id)
            self.assertEqual(result["reply_context"]["highlight_id"], 61)
            self.assertEqual(result["sources"][0]["passage_id"], "42")
            self.assertGreaterEqual(len(result["follow_up_questions"]), 1)
            self.assertLessEqual(len(result["follow_up_questions"]), 3)
            self.assertIsNone(generate.call_args.kwargs["user_history"])
            self.assertIn("Điểm đang chọn: Điểm thử nghiệm", repository.search_evidence.call_args.args[0])
            self.assertEqual(generate.call_count, 2)
            self.assertTrue(generate.call_args.kwargs.get("conversation"))

            generate.reset_mock()
            evidence.id = "unrelated"
            missing = await answer_in_area(request, repository, generate, lambda: SimpleNamespace(truncated=False), reply_context=snapshot)
            self.assertEqual(missing["answer_type"], "insufficient_evidence")
            self.assertIsNone(missing["reply_context"]["story_id"])
            self.assertEqual(generate.call_count, 1)
            self.assertTrue(generate.call_args.kwargs.get("rewrite"))
            evidence.id = "42"
            generate.return_value = json.dumps({"answer_type": "answered", "answer": evidence.text, "source_ids": ["invented"]})
            invented = await answer_in_area(request, repository, generate, lambda: SimpleNamespace(truncated=False), reply_context=snapshot)
            self.assertEqual(invented["answer_type"], "insufficient_evidence")
            self.assertNotIn(evidence.text, invented["answer"])
            self.assertEqual(invented["sources"], [])
            self.assertIsNone(invented["reply_context"]["story_id"])

    async def test_followup_resolves_before_retrieval_without_replaying_history(self):
        from apps.backend.services.tour_chat import answer_in_area
        from apps.backend.ai.answering.conversation import conversation_json_schema, conversation_messages

        request = ChatRequest(message="Ông ấy làm gì ở đây?", active_area_id="khiem-lang", heritage_id=7,
                              tour_context={"scene_id": 31, "narration": "skipped"},
                              conversation_context=[{"role": "user", "content": "Vua Tự Đức là ai?"}])
        snapshot = TourReplyContext(scene_id=31, scene_key="s3", scene_title="Cảnh mới", mode="scene")
        evidence = SimpleNamespace(id="42", text="Dữ kiện về Khiêm Lăng.", active_area_id="lang-tu-duc",
                                   to_source=lambda: {"passage_id": "42", "active_area_id": "lang-tu-duc"})
        repository = SimpleNamespace(search_evidence=AsyncMock(return_value=SimpleNamespace(evidence=[evidence], graph_context=[])))
        generate = Mock(return_value=json.dumps({
            "answer_type": "answered", "answer": evidence.text, "source_ids": ["42"],
        }))
        resolved = "Vua Tự Đức làm gì ở Cảnh mới?"
        generate.side_effect = lambda **kwargs: json.dumps({"decision": "resolved", "standalone_question": resolved,
            "context_refs": [{"source": "turn_0", "quote": "Vua Tự Đức"},
                             {"source": "ui_scene_title", "quote": "Cảnh mới"}],
            "clarification_question": ""}) if kwargs.get("rewrite") else generate.return_value
        result = await answer_in_area(request, repository, generate, lambda: SimpleNamespace(truncated=False), reply_context=snapshot)
        self.assertEqual(result["answer_type"], "answered")
        self.assertEqual(
            repository.search_evidence.call_args.args[0],
            resolved,
        )
        self.assertEqual(generate.call_count, 2)
        self.assertEqual(generate.call_args.kwargs["question"], request.message)
        self.assertIsNone(generate.call_args.kwargs["user_history"])
        prompt = conversation_messages(
            "[Passage 42]\nDữ kiện", request.message, "available",
            active_area_id="khiem-lang", resolved_question=generate.call_args.kwargs["resolved_question"],
        )
        self.assertEqual([item["role"] for item in prompt], ["system", "user"])
        self.assertIn("Yêu cầu gốc: Ông ấy làm gì ở đây?", prompt[-1]["content"])
        self.assertIn("Câu hỏi: " + resolved, prompt[-1]["content"])
        self.assertNotIn("LỊCH SỬ CÂU HỎI", prompt[-1]["content"])
        self.assertEqual(
            set(conversation_json_schema()["required"]),
            {"answer_type", "answer"},
        )

    async def test_resolution_retrieval_and_answer_share_one_deadline(self):
        from apps.backend.services.tour_chat import TourChatError, answer_in_area

        request = ChatRequest(message="Nó làm bằng gì?", active_area_id="khiem-lang",
                              conversation_context=[{"role": "user", "content": "Tôi hỏi về nhà bia."}])
        evidence = SimpleNamespace(id="42", text="Dữ kiện có nguồn.", active_area_id="lang-tu-duc",
                                   to_source=lambda: {"passage_id": "42", "active_area_id": "lang-tu-duc"})

        async def search(*args, **kwargs):
            await asyncio.sleep(.04)
            return SimpleNamespace(evidence=[evidence], graph_context=[])

        def generate(**kwargs):
            time.sleep(.04)
            if kwargs.get("rewrite"):
                return json.dumps({"decision": "resolved", "standalone_question": "Nhà bia làm bằng gì?",
                    "context_refs": [{"source": "turn_0", "quote": "nhà bia"}], "clarification_question": ""})
            return json.dumps({"answer_type": "answered", "answer": evidence.text, "source_ids": ["42"]})

        for budget in (.05, 1):
            with self.subTest(budget=budget), patch("apps.backend.services.tour_chat.chat_timeout_seconds", return_value=budget):
                if budget == .05:
                    with self.assertRaises(TourChatError) as raised:
                        await answer_in_area(request, SimpleNamespace(search_evidence=search), generate,
                                             lambda: SimpleNamespace(truncated=False))
                    self.assertEqual(raised.exception.status, 504)
                else:
                    result = await answer_in_area(request, SimpleNamespace(search_evidence=search), generate,
                                                  lambda: SimpleNamespace(truncated=False))
                    self.assertEqual(result["sources"], [{"passage_id": "42", "active_area_id": "lang-tu-duc"}])


    async def test_selected_badge_keeps_partial_answers_grounded_and_deselection_returns_to_p1(self):
        from apps.backend.services.tour_chat import answer_in_area

        a = SimpleNamespace(id="a-source", text="Bia Khiêm Cung Ký do Tự Đức soạn nội dung.",
                            active_area_id="lang-tu-duc",
                            to_source=lambda: {"passage_id": "a-source", "active_area_id": "lang-tu-duc"})
        b = SimpleNamespace(id="b-source", text="Dữ kiện về một điểm khác.", active_area_id="lang-tu-duc",
                            to_source=lambda: {"passage_id": "b-source", "active_area_id": "lang-tu-duc"})
        repository = SimpleNamespace(search_evidence=AsyncMock(return_value=SimpleNamespace(
            evidence=[a, b], graph_context=[])))
        snapshot = TourReplyContext(scene_id=31, scene_key="s3", scene_title="Cảnh bia",
                                    mode="standard", highlight_id=61, highlight_title="Bia Khiêm Cung Ký",
                                    highlight_description="Mô tả đã xác minh từ điểm bia.",
                                    passage_links={"a-source": {"content_hash": "hash", "object_key": "", "bucket": ""}})
        request = ChatRequest(message="Ai khắc chữ trên bia?", active_area_id="lang-tu-duc", heritage_id=7,
                              tour_context={"scene_id": 31, "mode": "standard", "highlight_id": 61})
        generate = Mock(return_value=json.dumps({
            "answer_type": "answered", "source_ids": ["a-source"],
            "answer": "Chưa xác nhận ai khắc chữ; nguồn chỉ nói Tự Đức soạn nội dung."}))
        selected = await answer_in_area(request, repository, generate,
                                        lambda: SimpleNamespace(truncated=False), reply_context=snapshot)
        self.assertEqual([item["passage_id"] for item in selected["sources"]], ["a-source"])
        self.assertNotIn("b-source", generate.call_args.kwargs["context"])
        self.assertEqual(generate.call_args.kwargs["selected_point_title"], "Bia Khiêm Cung Ký")
        self.assertIn("selected_point_description", generate.call_args.kwargs["viewing_context"])
        self.assertIn("Mô tả đã xác minh từ điểm bia.", generate.call_args.kwargs["viewing_context"])
        self.assertEqual(repository.search_evidence.call_args.kwargs["passage_links"], snapshot.passage_links)

        repository.search_evidence.reset_mock()
        generate.return_value = json.dumps({"answer_type": "answered", "answer": b.text,
                                            "source_ids": ["b-source"]})
        deselected = await answer_in_area(request.model_copy(update={
            "tour_context": request.tour_context.model_copy(update={"highlight_id": None}),
        }), repository, generate, lambda: SimpleNamespace(truncated=False),
            reply_context=snapshot.model_copy(update={"highlight_id": None, "highlight_title": None,
                                               "passage_links": {}}))
        self.assertEqual([item["passage_id"] for item in deselected["sources"]], ["b-source"])
        self.assertEqual(repository.search_evidence.call_args.kwargs, {"active_area_id": "lang-tu-duc"})

    async def test_unlinked_marker_never_falls_back_even_for_a_plain_question(self):
        from apps.backend.services.tour_chat import answer_in_area

        repository = SimpleNamespace(search_evidence=AsyncMock())
        generate = Mock()
        request = ChatRequest(message="Ai soạn văn bia?", active_area_id="lang-tu-duc", heritage_id=7,
                              tour_context={"scene_id": 31, "mode": "standard", "highlight_id": 99})
        snapshot = TourReplyContext(scene_id=31, scene_key="s3", scene_title="Cảnh bia", mode="standard",
                                    highlight_id=99, highlight_title="Điểm chưa liên kết")
        locked = await answer_in_area(request, repository, generate,
                                      lambda: SimpleNamespace(truncated=False), reply_context=snapshot)
        self.assertEqual(locked["answer_type"], "insufficient_evidence")
        self.assertEqual(locked["sources"], [])
        self.assertEqual(locked["follow_up_questions"], [])
        repository.search_evidence.assert_not_awaited()
        generate.assert_not_called()



class TourAnswerCacheTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.enterContext(patch.dict("os.environ", {"CHAT_REQUIRE_SOURCES": "true"}))
        from apps.backend.integrations.answer_cache import RedisAnswerStore
        from apps.backend.services.web_research import ResearchResult
        from apps.backend.tests.test_answer_cache import RedisMemory

        self.redis = RedisMemory()
        self.cache = RedisAnswerStore(self.redis, revision="test-tour-v1")
        self.question = "Ai soạn nội dung bia Khiêm Cung Ký?"
        self.text = "Vua Tự Đức soạn nội dung bia Khiêm Cung Ký."
        self.source = {"passage_id": "p42", "doc": "Tư liệu thử nghiệm", "url": "https://example.org/bia",
                       "active_area_id": "lang-tu-duc", "score": 0.8}
        self.evidence = SimpleNamespace(id="p42", text=self.text, active_area_id="lang-tu-duc",
                                        to_source=lambda: dict(self.source))
        self.result = SimpleNamespace(evidence=[self.evidence], graph_context=[])
        self.repository = SimpleNamespace(search_evidence=AsyncMock(return_value=self.result))
        self.generate = Mock(side_effect=lambda **kwargs: json.dumps({"decision": "keep", "standalone_question": "",
            "context_refs": [], "clarification_question": ""}) if kwargs.get("rewrite") else json.dumps({
                "answer_type": "answered", "answer": self.text, "source_ids": ["p42"],
            }))
        self.details = SimpleNamespace(truncated=False)
        self.request = ChatRequest(message=self.question, heritage_id=7, active_area_id="lang-tu-duc",
                                   tour_context={"scene_id": 31, "mode": "standard", "highlight_id": 61})
        self.snapshot = TourReplyContext(scene_id=31, scene_key="s3", scene_title="Cảnh bia",
                                         mode="standard", highlight_id=61, highlight_title="Bia Khiêm Cung Ký",
                                         passage_links={"p42": {"content_hash": "approved-v1"}})
        self.enterContext(patch.dict("apps.backend.services.tour_guide.GUIDE_STORIES", {
            ("lang-tu-duc", "Cảnh bia", "Bia Khiêm Cung Ký"): (
                GuideStory(id="test-public", label="Tư liệu thử nghiệm", question=self.question, source_ids=["p42"]),
            ),
        }, clear=True))
        self.research = self.enterContext(patch("apps.backend.services.tour_chat.research_heritage",
                                               new=AsyncMock(return_value=ResearchResult())))

    async def ask(self, request=None, snapshot=None, **kwargs):
        from apps.backend.services.tour_chat import answer_in_area
        return await answer_in_area(request or self.request, self.repository, self.generate,
                                    lambda: self.details,
                                    reply_context=snapshot or self.snapshot,
                                    answer_cache=kwargs.pop("answer_cache", self.cache), **kwargs)

    async def test_hit_rebuilds_current_sources_and_skips_generation(self):
        first = await self.ask()
        self.assertEqual(first["answer"], self.text)
        self.assertTrue(self.redis.entries)
        self.source["score"] = 0.23
        self.generate.side_effect = AssertionError("Warm hit must not call the model")
        stages = []
        second = await self.ask(on_status=stages.append)
        self.assertEqual(second["answer_type"], "answered")
        self.assertEqual(second["answer"], self.text)
        self.assertEqual(second["sources"], [self.source])
        self.assertEqual(second["reply_context"]["highlight_id"], 61)
        self.assertEqual(second["follow_up_questions"], first["follow_up_questions"])
        self.assertNotIn("synthesizing", stages)

    async def test_pipeline_hit_does_not_extend_ttl_and_expiry_generates_fresh_answer(self):
        original = self.text
        self.assertEqual((await self.ask())["answer"], original)
        self.text = "Đáp án mới được tạo sau khi entry trước hết hạn."
        self.redis.now += 3599
        self.assertEqual((await self.ask())["answer"], original)
        self.redis.now += 1
        self.assertEqual((await self.ask())["answer"], self.text)
        self.assertEqual((await self.ask())["sources"], [self.source])
        # A new release must not use the still-live answer of the old revision.
        self.cache = type(self.cache)(self.redis, revision="test-tour-v2")
        self.text = "Đáp án của revision mới."
        self.assertEqual((await self.ask())["answer"], self.text)

    async def test_catalog_removal_and_missing_required_sources_cannot_reuse_or_save(self):
        from apps.backend.services.tour_guide import GUIDE_STORIES

        await self.ask()
        original_entries = dict(self.redis.entries)
        self.text = "Đáp án lượt hiện tại, không dùng lại entry cũ."
        with patch.dict(GUIDE_STORIES, {}, clear=True):
            self.assertEqual((await self.ask())["answer"], self.text)
        key = ("lang-tu-duc", "Cảnh bia", "Bia Khiêm Cung Ký")
        GUIDE_STORIES[key] = (GUIDE_STORIES[key][0].model_copy(update={"source_ids": ["p42", "p87"]}),)
        # Retrieval lacks one required source: answer normally, but never share it.
        self.assertEqual((await self.ask())["answer"], self.text)
        self.assertEqual(self.redis.entries, original_entries)
        self.snapshot.passage_links["p87"] = {"content_hash": "approved-other"}
        self.result.evidence.append(SimpleNamespace(
            id="p87", text="Tư liệu công khai thứ hai.", active_area_id="lang-tu-duc",
            to_source=lambda: {"passage_id": "p87", "doc": "Nguồn hai"},
        ))
        # Both sources exist, but an answer citing only one still cannot be cached.
        self.assertEqual((await self.ask())["answer"], self.text)
        self.assertEqual(self.redis.entries, original_entries)

    async def test_cache_io_obeys_the_existing_chat_deadline(self):
        from apps.backend.services.tour_chat import TourChatError

        async def blocked(*args, **kwargs):
            await asyncio.Event().wait()

        for operation in ("get", "set"):
            with self.subTest(operation=operation), patch.object(self.redis, operation, side_effect=blocked), \
                    patch("apps.backend.services.tour_chat.chat_timeout_seconds", return_value=0.03):
                self.generate.reset_mock()
                with self.assertRaises(TourChatError) as raised:
                    await asyncio.wait_for(self.ask(), timeout=1)
                self.assertEqual(raised.exception.status, 504)
                self.assertFalse(self.redis.entries)
                if operation == "get":
                    self.generate.assert_not_called()

    async def test_changed_content_mapping_or_snapshot_cannot_reuse_old_answer(self):
        await self.ask()
        old = self.text
        self.text = "Nguồn thử nghiệm hiện chưa xác nhận tác giả."
        variants = [
            (self.request.model_copy(update={"heritage_id": 8}), self.snapshot),
            (self.request, self.snapshot.model_copy(update={"scene_key": "s4"})),
            (self.request, self.snapshot.model_copy(update={"mode": "walk"})),
            (self.request, self.snapshot.model_copy(update={"passage_links": {"p42": {"content_hash": "v2"}}})),
            (self.request.model_copy(update={"tour_context": self.request.tour_context.model_copy(
                update={"narration": "completed"})}), self.snapshot),
        ]
        for request, snapshot in variants:
            with self.subTest(request=request, snapshot=snapshot):
                self.assertEqual((await self.ask(request, snapshot))["answer"], self.text)
        self.evidence.text = self.text
        self.assertEqual((await self.ask())["answer"], self.text)
        self.assertNotEqual(self.text, old)

    async def test_only_nfc_and_whitespace_normalization_matches_public_catalog(self):
        import unicodedata
        await self.ask()
        self.generate.side_effect = AssertionError("Equivalent public question should hit")
        equivalent = unicodedata.normalize("NFD", self.question.replace(" ", "  \n"))
        self.assertEqual((await self.ask(self.request.model_copy(update={"message": equivalent})))["answer"], self.text)
        self.generate.side_effect = lambda **_: json.dumps({
            "answer_type": "answered", "answer": "Chưa có tư liệu khác.", "source_ids": ["p42"],
        })
        for message in (self.question.lower(), self.question[:-1], "Ai soan noi dung bia Khiem Cung Ky?"):
            with self.subTest(message=message):
                self.assertEqual((await self.ask(self.request.model_copy(update={"message": message})))["answer"],
                                 "Chưa có tư liệu khác.")

    async def test_history_freeform_unverified_disabled_and_web_paths_bypass(self):
        from apps.backend.services.web_research import ResearchResult, WebEvidence
        await self.ask()
        self.text = "Nguồn hiện chưa xác nhận thêm chi tiết."
        before = self.redis.calls
        for request in (
            self.request.model_copy(update={"conversation_context": [
                SimpleNamespace(model_dump=lambda: {"role": "user", "content": "Câu hỏi trước"})]}),
            self.request.model_copy(update={"message": "Tôi là An, hãy trả lời riêng cho tôi"}),
        ):
            self.assertEqual((await self.ask(request))["answer"], self.text)
        self.assertEqual((await self.ask(answer_cache=None))["answer"], self.text)
        with patch("apps.backend.services.tour_chat.web_search_requested", return_value=True):
            for result in (ResearchResult(status="unavailable"), ResearchResult(status="not_found"),
                           ResearchResult((WebEvidence("w1", "Tư liệu web", "Web", "https://example.org", "lang-tu-duc"),),
                                          status="available")):
                self.research.reset_mock()
                self.research.return_value = result
                self.assertIn(self.text, (await self.ask())["answer"])
                self.research.assert_awaited_once()
        self.assertEqual(self.redis.calls, before)
        self.research.return_value = ResearchResult()
        from apps.backend.services.tour_chat import answer_in_area
        await answer_in_area(self.request, self.repository, self.generate, lambda: SimpleNamespace(truncated=False),
                             answer_cache=self.cache)
        self.assertEqual(self.redis.calls, before)

    async def test_bad_cached_citations_or_scope_fall_through_to_normal_answer(self):
        await self.ask()
        key = next(iter(self.redis.entries))
        for answer, ids in ((self.text, ["unknown"]), ("Xem https://example.org để biết thêm.", ["p42"]), ("[123456]", ["p42"])):
            with self.subTest(answer=answer, ids=ids):
                self.redis.entries[key] = (json.dumps({"version": 1, "answer": answer, "source_ids": ids}), self.redis.now + 100)
                self.assertEqual((await self.ask())["answer"], self.text)
                self.assertEqual((await self.ask())["answer_type"], "answered")

    async def test_rejected_and_truncated_answers_never_populate_cache(self):
        for payload in (
            {"answer_type": "answered", "answer": ""},
            {"answer_type": "insufficient_evidence", "answer": "Không biết.", "source_ids": []},
        ):
            self.generate.side_effect = None
            self.generate.return_value = json.dumps(payload)
            self.assertEqual((await self.ask())["answer_type"], "insufficient_evidence")
            self.assertFalse(self.redis.entries)
        self.details.truncated = True
        self.generate.return_value = json.dumps({"answer_type": "answered", "answer": self.text, "source_ids": ["p42"]})
        self.assertEqual((await self.ask())["answer_type"], "insufficient_evidence")
        self.assertFalse(self.redis.entries)

    async def test_graph_source_metadata_and_evidence_order_invalidate(self):
        self.snapshot.passage_links["p87"] = {"content_hash": "approved-other"}
        other = SimpleNamespace(id="p87", text="Tư liệu thử nghiệm thứ hai.", active_area_id="lang-tu-duc",
                                to_source=lambda: {"passage_id": "p87", "doc": "Nguồn hai"})
        self.result.evidence.append(other)
        await self.ask()
        self.text = "Đáp án mới từ cùng bộ nguồn thử nghiệm."
        self.result.evidence.reverse()
        self.assertEqual((await self.ask())["answer"], self.text)
        self.text = "Đáp án khi nguồn vừa đổi URL."
        self.source["url"] = "https://example.org/bia-v2"
        self.assertEqual((await self.ask())["answer"], self.text)
        self.text = "Đáp án khi có liên kết đồ thị đã xác minh."
        self.result.graph_context = [{"source_passage_ids": ["p42"], "relation": "Liên kết thử nghiệm"}]
        self.assertEqual((await self.ask())["answer"], self.text)

    async def test_redis_failure_falls_back_and_cancellation_does_not_generate(self):
        from redis.exceptions import ConnectionError
        self.redis.error = ConnectionError("private")
        self.assertEqual((await self.ask())["answer"], self.text)
        self.assertFalse(self.redis.entries)
        self.redis.error = None
        self.cache = type(self.cache)(self.redis, revision="test-tour-v1")
        waiting = asyncio.Event()

        async def blocked_get(_key):
            waiting.set()
            await asyncio.Event().wait()

        self.redis.get = blocked_get
        self.generate.reset_mock()
        task = asyncio.create_task(self.ask())
        await waiting.wait()
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task
        self.assertFalse(self.redis.entries)
        self.generate.assert_not_called()


class FollowupRewriteTests(unittest.TestCase):
    def test_keep_preserves_original_and_empty_history_needs_no_inference(self):
        from apps.backend.ai.answering.conversation import rewrite_followup

        question = 'Chùa Một Cột xây năm nào?'
        history = [{'role': 'user', 'content': 'Ai viết Truyện Kiều?'}]
        generate = Mock(return_value=json.dumps({'decision': 'keep', 'standalone_question': 'Một câu bị đổi ý',
            'context_refs': [], 'clarification_question': ''}))
        self.assertEqual(rewrite_followup(question, history, generate).standalone_question, question)
        self.assertEqual(rewrite_followup(question, [], Mock(side_effect=AssertionError('No extra inference'))).standalone_question, question)
        non_area_q = 'Trống đồng Đông Sơn có niên đại khi nào?'
        unchanged = Mock(return_value=json.dumps({
            'decision': 'resolved', 'standalone_question': non_area_q,
            'context_refs': [{'source': 'turn_0', 'quote': 'Truyện Kiều'}], 'clarification_question': '',
        }))
        unchanged_res = rewrite_followup(non_area_q, history, unchanged)
        self.assertEqual(unchanged_res.decision, 'keep')
        self.assertEqual(unchanged_res.standalone_question, non_area_q)

        standalone_area_q = 'Lịch sử của Khiêm Lăng – Bí ẩn nơi an nghỉ cuối cùng trong Lăng Tự Đức có gì đáng chú ý?'
        skipped = rewrite_followup(standalone_area_q, history, Mock(side_effect=AssertionError('No rewrite for standalone area question')))
        self.assertEqual(skipped.decision, 'keep')
        self.assertEqual(skipped.standalone_question, standalone_area_q)

        punct_history = [{'role': 'user', 'content': 'Kể về Khiêm Lăng – Bí ẩn nơi an nghỉ'}]
        punct_res = rewrite_followup('Nơi đó có gì?', punct_history, Mock(return_value=json.dumps({
            'decision': 'resolved', 'standalone_question': 'Khiêm Lăng có gì?',
            'context_refs': [{'source': 'turn_0', 'quote': 'Khiem Lang - Bi an'}], 'clarification_question': '',
        })))
        self.assertEqual(punct_res.decision, 'resolved')
        self.assertEqual(punct_res.standalone_question, 'Khiêm Lăng có gì?')

    def test_resolution_rejects_invented_references_and_truncated_results(self):
        from apps.backend.ai.answering.conversation import rewrite_followup

        history = [{'role': 'user', 'content': 'Đây là gì?'}, {'role': 'assistant', 'content': 'Đó là Bình sen.'}]
        for source, quote in [('turn_8', 'Bình sen'), ('turn_1', 'Một tên tự bịa'),
                              ('ui_highlight_title', 'Tên khách gửi')]:
            with self.subTest(source=source, quote=quote), self.assertRaises(ValueError):
                rewrite_followup('Nó bằng gì?', history, Mock(return_value=json.dumps({
                    'decision': 'resolved', 'standalone_question': 'Bình sen bằng gì?',
                    'context_refs': [{'source': source, 'quote': quote}], 'clarification_question': '',
                })), viewing={'client_scene_hint': {'highlight_title': 'Tên khách gửi'}})
        valid = json.dumps({'decision': 'resolved', 'standalone_question': 'Bình sen bằng gì?',
            'context_refs': [{'source': 'turn_1', 'quote': 'Bình sen'}], 'clarification_question': ''})
        with self.assertRaises(ValueError):
            rewrite_followup('Nó bằng gì?', history, Mock(return_value=valid),
                             generation_details=lambda: SimpleNamespace(truncated=True))
        self.assertEqual(rewrite_followup('Nó bằng gì?', history, Mock(return_value=valid)).standalone_question,
                         'Bình sen bằng gì?')

    def test_prior_users_exclude_assistant_answers(self):
        from apps.backend.ai.answering.conversation import (
            prior_user_questions, rewrite_followup, rewrite_messages,
        )

        history = [
            {"role": "user", "content": "mộ được làm bằng gì"},
            {"role": "assistant", "content": "Mộ bằng gạch và đá."},
        ]
        self.assertEqual(prior_user_questions(history), ["mộ được làm bằng gì"])
        prompt = rewrite_messages("bia á?", ["mộ được làm bằng gì"])[-1]["content"]
        self.assertIn("mộ được làm bằng gì", prompt)
        self.assertIn("Câu hỏi cuối: bia á?", prompt)
        self.assertNotIn("gạch", prompt)
        prompt = rewrite_messages("bia á?", prior_user_questions(history), dialogue=history)[-1]["content"]
        self.assertEqual(prompt.count("mộ được làm bằng gì"), 1)
        self.assertIn("Mộ bằng gạch và đá.", prompt)
        self.assertTrue(prompt.endswith("Câu hỏi cuối: bia á?"))
        self.assertEqual(
            rewrite_followup("bia á?", history, lambda **kwargs: json.dumps({
                'decision': 'resolved', 'standalone_question': 'Bia được làm bằng gì?',
                'context_refs': [{'source': 'turn_0', 'quote': 'được làm bằng gì'}], 'clarification_question': '',
            })).standalone_question,
            "Bia được làm bằng gì?",
        )
        with self.assertRaises(RuntimeError):
            rewrite_followup("bia á?", history, Mock(side_effect=RuntimeError()))

    def test_direct_scene_deixis_skips_rewrite_when_view_is_verified_and_normalizes_ui_refs(self):
        from apps.backend.ai.answering.conversation import rewrite_followup, rewrite_messages

        history = [{"role": "user", "content": "Vua Tự Đức là ai?"},
                   {"role": "assistant", "content": "Nhà bia lưu giữ văn bia Khiêm Cung Ký."}]
        verified_view = {"area_title": "Lăng Tự Đức", "scene_title": "Bi Đình"}
        no_call = Mock(side_effect=AssertionError("Direct scene question must not call rewrite LLM"))
        for question in ("đây là địa điểm gì ?", "Đây là cái gì?", "Ở đây có gì?", "Công trình này là gì?"):
            with self.subTest(question=question):
                res = rewrite_followup(question, history, no_call, viewing=verified_view)
                self.assertEqual(res.decision, "keep")
                self.assertEqual(res.standalone_question, question)

        # Without server-verified view, "đây" must still use rewrite_followup.
        clarify = Mock(return_value=json.dumps({
            "decision": "clarify", "standalone_question": "",
            "context_refs": [], "clarification_question": "Bạn đang hỏi địa điểm nào?",
        }))
        self.assertEqual(rewrite_followup("đây là địa điểm gì ?", history, clarify, viewing={}).decision, "clarify")

        # Case-insensitive quote and bare verified UI key alias succeed while unverified keys still fail.
        prompt = rewrite_messages("Ông ấy làm gì ở đây?", [], dialogue=history,
                                  viewing_context=json.dumps(verified_view, ensure_ascii=False))
        self.assertIn("ui_scene_title: Bi Đình", prompt[-1]["content"])
        resolved = rewrite_followup(
            "Ông ấy làm gì ở đây?", history,
            Mock(return_value=json.dumps({
                "decision": "resolved",
                "standalone_question": "Vua Tự Đức làm gì tại Bi Đình và nhà bia?",
                "context_refs": [
                    {"source": "turn_1", "quote": "nhà bia"},
                    {"source": "scene_title", "quote": "bi đình"},
                ],
                "clarification_question": "",
            })),
            viewing=verified_view,
        )
        self.assertEqual([r.source for r in resolved.context_refs], ["turn_1", "ui_scene_title"])
