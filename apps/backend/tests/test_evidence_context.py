"""Unit tests for question-aware context compaction, residual fallback and no_retrieval guardrails."""
from __future__ import annotations

import asyncio
import json
import os
import threading
import time
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

import httpx

from apps.backend.api.public.chat.schemas import ChatRequest
from apps.backend.services.companion_chat import answer_as_companion
from apps.backend.services.evidence_context import (
    ANSWER_CONTEXT_BUDGET,
    ASSESS_CONTEXT_BUDGET,
    FOLLOW_UP_CONTEXT_BUDGET,
    OVERVIEW_CONTEXT_BUDGET,
    answer_budget,
    compact_evidence,
    compact_follow_up_sources,
)
from apps.backend.services.web_research import EvidenceAssessment, ResearchResult, assess_evidence


def _passage(pid: str, text: str, *, area: str = "lang-tu-duc", url: str = "") -> SimpleNamespace:
    return SimpleNamespace(
        id=pid,
        text=text,
        source_url=url,
        active_area_id=area,
        to_source=lambda: {"passage_id": pid, "url": url, "active_area_id": area},
    )


class EvidenceCompactionTests(unittest.TestCase):
    def test_fact_in_later_passage_survives_raw_context_over_4800(self) -> None:
        first = _passage('scenery', '\n'.join(
            f'Cảnh quan khu vực {i} gồm hồ nước và hàng cây xanh ven đường.' for i in range(100)))
        second = _passage('ticket', 'Giá vé tham quan Lăng Tự Đức là 150.000 đồng mỗi người lớn.')
        pack = compact_evidence([first, second], 'Giá vé Lăng Tự Đức bao nhiêu?', budget=1600)
        self.assertIn('150.000 đồng', pack.context)
        self.assertIn('[Passage ticket]', pack.context)
        self.assertEqual([item.id for item in pack.evidence], ['scenery', 'ticket'])
        self.assertLessEqual(len(pack.context), 1600)

    def test_short_context_is_untouched_and_uncompacted(self) -> None:
        item = _passage("PSG-1", "Chùa Thiên Mụ được dựng năm 1601 bên bờ sông Hương.")
        pack = compact_evidence([item], "Chùa Thiên Mụ xây năm nào?", budget=ASSESS_CONTEXT_BUDGET)
        self.assertFalse(pack.compacted)
        self.assertEqual(pack.context, "[Passage PSG-1]\nChùa Thiên Mụ được dựng năm 1601 bên bờ sông Hương.")
        self.assertEqual(pack.residual_context, "")
        self.assertEqual(pack.evidence[0].to_source()["passage_id"], "PSG-1")

    def test_time_intent_keeps_date_span_without_direct_verb_overlap_and_preserves_lead_anchor(self) -> None:
        scenery_lines = "\n".join(
            f"Hạng mục cảnh quan số {i}: mặt hồ Lưu Khiêm, đảo Tịnh Khiêm và rừng thông xanh mát bao bọc quanh khu đồi."
            for i in range(1, 15)
        )
        scenery = (
            "Khiêm Lăng (Lăng Tự Đức) nằm trong một thung lũng hẹp thuộc làng Dương Xuân Thượng, Huế.\n"
            + scenery_lines
        )
        history = (
            "Công trình được khởi công vào tháng 12 năm 1864 dưới tên gọi Vạn Niên Cơ và cơ bản hoàn thành năm 1867. "
            "Sau biến cố tại công trường năm 1866, nhà vua đổi tên công trình thành Khiêm Cung."
        )
        filler_2 = "Điện Hòa Khiêm là nơi nhà vua làm việc hằng ngày khi còn tại vị, nay dùng làm nơi thờ tự.\n" + "\n".join(
            f"Gian trưng bày số {i}: các chi tiết chạm khắc gỗ và đồ sứ cung đình được bài trí trang nhã theo quy chuẩn."
            for i in range(1, 15)
        )
        p1 = _passage("PSG-101", f"{scenery}\n{history}")
        p2 = _passage("PSG-102", filler_2)

        pack = compact_evidence(
            [p1, p2],
            "Lăng Tự Đức được làm từ lúc nào tới lúc nào?",
            area_title="Lăng Tự Đức",
            budget=ASSESS_CONTEXT_BUDGET,
        )
        self.assertTrue(pack.compacted)
        self.assertLessEqual(len(pack.context), ASSESS_CONTEXT_BUDGET)
        self.assertIn("[Passage PSG-101]", pack.context)
        self.assertIn("Khiêm Lăng (Lăng Tự Đức)", pack.context)
        self.assertIn("1864", pack.context)
        self.assertIn("1867", pack.context)
        # Original passage text & source metadata must remain completely intact.
        self.assertEqual(p1.text, f"{scenery}\n{history}")

    def test_anaphora_span_pulls_preceding_sentence_for_subject_clarity(self) -> None:
        intro = "Khu vực Bi Đình nằm ngay sau nghi môn của Lăng Tự Đức.\n" + "\n".join(
            f" Khu sân chầu bậc {i} lát gạch Bát Tràng rộng rãi và thoáng đãng." for i in range(1, 17)
        )
        antecedent = "Tấm bia đá Thanh ở chính giữa khắc bài văn Khiêm Cung Ký nổi tiếng."
        anaphora = "Bài bia này do chính hoàng đế Tự Đức tự tay chấp bút năm 1871 với 4.935 chữ Hán."
        p = _passage("PSG-bia", f"{intro}\n{antecedent}\n{anaphora}")

        pack = compact_evidence([p], "Ai viết bài văn và có bao nhiêu chữ?", budget=ASSESS_CONTEXT_BUDGET)
        self.assertIn("4.935 chữ Hán", pack.context)
        self.assertIn("Khiêm Cung Ký", pack.context)
        self.assertLessEqual(len(pack.context), ASSESS_CONTEXT_BUDGET)

    def test_duplicate_chunk_overlap_is_deduplicated_across_passages(self) -> None:
        shared_overlap = (
            "Lăng được khởi công năm 1864 và hoàn thành năm 1867 với tổng cộng gần năm mươi công trình lớn nhỏ."
        )
        p1_body = "\n".join(f"Giới thiệu cảnh quan đồi thông khu số {i} rộng lớn tại kinh thành Huế." for i in range(1, 22))
        p2_body = "\n".join(f"Mô tả chi tiết khu tẩm điện và gác Minh Khiêm Đường hạng mục {i}." for i in range(1, 22))
        p1 = _passage("PSG-a", p1_body + "\n" + shared_overlap)
        p2 = _passage("PSG-b", shared_overlap + "\n" + p2_body)

        pack = compact_evidence([p1, p2], "Lăng khởi công năm nào?", budget=ASSESS_CONTEXT_BUDGET)
        self.assertEqual(pack.context.count(shared_overlap), 1)

    def test_required_story_source_ids_are_retained_in_compacted_context(self) -> None:
        p1 = _passage("PSG-top", ("Lăng khởi công năm 1864 và hoàn thành năm 1867. " * 35))
        p2 = _passage("PSG-story", "Tư liệu bắt buộc gắn với mạch truyện hướng dẫn viên tại điểm dừng.")

        pack = compact_evidence(
            [p1, p2],
            "Lăng khởi công năm nào?",
            budget=ASSESS_CONTEXT_BUDGET,
            id_fn=lambda item: str(item.id),
            required_ids={"PSG-story"},
        )
        self.assertIn("[Passage PSG-story]", pack.context)
        self.assertIn("[Passage PSG-top]", pack.context)
        self.assertLessEqual(len(pack.context), ASSESS_CONTEXT_BUDGET)

    def test_overview_questions_receive_larger_synthesis_budget(self) -> None:
        self.assertEqual(answer_budget("Giới thiệu tổng quan về Lăng Tự Đức"), OVERVIEW_CONTEXT_BUDGET)
        self.assertEqual(answer_budget("Lăng Tự Đức xây dựng năm nào?"), ANSWER_CONTEXT_BUDGET)

    def test_follow_up_sources_stay_bounded_while_preserving_all_ids(self) -> None:
        items = [_passage(f"PSG-{i}", f"Đoạn văn thứ {i}. " * 120) for i in range(4)]
        sources = compact_follow_up_sources(items, "Kiến trúc có gì đặc biệt?", "Có nhiều điện thờ.")
        self.assertEqual([s["id"] for s in sources], ["PSG-0", "PSG-1", "PSG-2", "PSG-3"])
        self.assertLessEqual(sum(len(s["text"]) for s in sources), FOLLOW_UP_CONTEXT_BUDGET + 100)


class ResidualFallbackAndNoRetrievalTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        self.enterContext(patch.dict(os.environ, {
            "CHAT_REQUIRE_SOURCES": "false",
            "WEB_RESEARCH_ENABLED": "true",
            "TAVILY_API_KEY": "test-key",
        }))
        self.details = lambda: SimpleNamespace(truncated=False)

    async def test_no_retrieval_is_overridden_on_real_and_mixed_questions(self) -> None:
        for question in (
            "Chào bạn, Lăng Tự Đức xây năm nào?",
            "Kể thêm về công trình này đi",
            "Còn chi tiết nào thú vị nữa không?",
            "Vua Tự Đức có mấy người con?",
        ):
            with self.subTest(question=question):
                grade = await assess_evidence(
                    question,
                    context="[Passage 1]\nTư liệu kiến trúc.",
                    area_title="Lăng Tự Đức",
                    generate=lambda **kw: json.dumps({
                        "coverage": "no_retrieval",
                        "queries": [],
                        "resolved_question": question,
                        "subject_names": [],
                    }),
                    generation_details=self.details,
                )
                self.assertEqual(grade.coverage, "none")
                self.assertTrue(grade.queries)

    async def test_pure_greeting_still_allows_no_retrieval_and_does_not_503_companion_chat(self) -> None:
        grade = await assess_evidence(
            "Chào bạn nhé",
            context="[Passage 1]\nTư liệu không liên quan.",
            generate=lambda **kw: json.dumps({"coverage": "no_retrieval", "queries": []}),
            generation_details=self.details,
        )
        self.assertEqual(grade.coverage, "no_retrieval")

        repo = SimpleNamespace(search_evidence=AsyncMock(return_value=SimpleNamespace(
            evidence=[_passage("42", "Tư liệu kiến trúc không liên quan.")],
        )))

        def generate(**kwargs):
            if kwargs.get("research_grade"):
                return json.dumps({"coverage": "no_retrieval", "queries": []})
            return json.dumps({"answer_type": "conversation", "answer": "Chào bạn! Mình có thể giúp gì?", "source_ids": []})

        result = await answer_as_companion(
            ChatRequest(message="Chào bạn nhé"), generate, self.details, repository=repo,
        )
        self.assertEqual(result["answer_type"], "conversation")
        self.assertEqual(result["sources"], [])

    async def test_residual_fallback_recovers_internal_answer_before_web_search(self) -> None:
        # Build >1600 chars of higher-scoring decoys so PSG-2 (~320 chars) genuinely spills into residual_context.
        decoy_lines = "\n".join(
            f"Giai đoạn thứ {i} năm {1860 + (i % 9)}: công trình xây dựng quy mô lớn được triển khai khẩn trương tại kinh thành."
            for i in range(1, 24)
        )
        decoy_1 = _passage("PSG-1", decoy_lines)
        target = _passage(
            "PSG-2",
            "Ghi chép biên niên sử bộ Công triều Nguyễn lưu giữ đầy đủ các đợt huy động thợ khéo khắp miền Trung "
            "để hoàn thiện hệ thống la thành, hồ nước, cầu đá và các nhà thủy tạ phụ cận. "
            "Mãi tới mùa thu năm 1873 toàn bộ các hạng mục phụ trợ cuối cùng tại khu vực mới chấm dứt hoàn toàn.",
        )
        repo = SimpleNamespace(search_evidence=AsyncMock(return_value=SimpleNamespace(evidence=[decoy_1, target])))
        calls: list[str] = []

        def generate(**kwargs):
            if kwargs.get("research_grade"):
                calls.append("grade_residual" if "1873" in kwargs["context"] else "grade_primary")
                cov = "sufficient" if "1873" in kwargs["context"] else "partial"
                return json.dumps({"coverage": cov, "queries": ["năm hoàn thành cuối cùng"]})
            calls.append("answer")
            self.assertIn("[Passage PSG-2]", kwargs["context"])
            self.assertIn("1873", kwargs["context"])
            return json.dumps({
                "answer_type": "answered",
                "answer": "Hạng mục phụ trợ chấm dứt hoàn toàn năm 1873.",
                "source_ids": ["PSG-2"],
            })

        with patch("apps.backend.services.companion_chat.research_heritage", AsyncMock()) as web_mock:
            result = await answer_as_companion(
                ChatRequest(message="Công trình xây dựng triển khai quy mô lớn đến năm nào?"),
                generate, self.details, repository=repo,
            )
        web_mock.assert_not_awaited()
        self.assertEqual(calls, ["answer"])
        self.assertEqual(result["answer_type"], "answered")
        self.assertEqual(result["sources"][0]["passage_id"], "PSG-2")

    async def test_unrelated_internal_answer_goes_to_web_without_a_coverage_grade(self) -> None:
        arch_1 = _passage("PSG-1", "\n".join(
            f"Kiến trúc gỗ lim chạm trổ tinh xảo tại điện Hòa Khiêm gian số {i}." for i in range(1, 30)
        ))
        arch_2 = _passage("PSG-2", "\n".join(
            f"Mặt hồ Lưu Khiêm trồng sen tạo vi khí hậu mát mẻ quanh khu vực {i}." for i in range(1, 30)
        ))
        repo = SimpleNamespace(search_evidence=AsyncMock(return_value=SimpleNamespace(evidence=[arch_1, arch_2])))

        def generate(**kwargs):
            self.assertNotIn("research_grade", kwargs)
            return json.dumps({"answer_type": "insufficient_evidence", "answer": "Chưa đủ.", "source_ids": []})

        with patch("apps.backend.services.companion_chat.research_heritage",
                   AsyncMock(return_value=ResearchResult(status="not_found"))) as web_mock:
            result = await answer_as_companion(
                ChatRequest(message="Vợ vua Tự Đức là ai?"),
                generate, self.details, repository=repo,
            )
        web_mock.assert_awaited_once()
        self.assertEqual(web_mock.call_args.kwargs["assessment"].coverage, "none")
        self.assertEqual(result["answer_type"], "insufficient_evidence")

    async def test_assess_evidence_timeout_aborts_in_flight_llama_http_client(self) -> None:
        from apps.backend.integrations import llm

        started = threading.Event()
        closed_observed = threading.Event()

        def blocking_post(client_self, url, **kwargs):
            started.set()
            deadline = time.monotonic() + 2.0
            while not client_self.is_closed and time.monotonic() < deadline:
                time.sleep(0.01)
            if client_self.is_closed:
                closed_observed.set()
            raise httpx.TransportError("aborted")

        orig_wait_for = asyncio.wait_for

        async def fast_timeout(coro, timeout):
            task = asyncio.ensure_future(coro)
            await asyncio.to_thread(started.wait, 2.0)
            return await orig_wait_for(task, timeout=0.02)

        with patch.dict(os.environ, {"INFERENCE_BACKEND": "llama_server"}), \
             patch.object(httpx.Client, "post", blocking_post), \
             patch("apps.backend.services.web_research.asyncio.wait_for", side_effect=fast_timeout):
            llm.get_model.cache_clear()
            result = await assess_evidence(
                "Lăng xây năm nào?",
                context="[Passage 1]\nTư liệu.",
                generate=llm.generate_response,
                generation_details=llm.get_generation_details,
            )
        self.assertEqual(result.coverage, "unknown")
        self.assertTrue(started.is_set())
        self.assertTrue(closed_observed.wait(0.5))


class TourChatCompactionTests(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls) -> None:
        try:
            import redis  # noqa: F401
        except ModuleNotFoundError:
            import sys
            import types

            r = types.ModuleType("redis")
            ra = types.ModuleType("redis.asyncio")
            rar = types.ModuleType("redis.asyncio.retry")
            rb = types.ModuleType("redis.backoff")
            re_mod = types.ModuleType("redis.exceptions")
            ra.Redis = object
            rar.Retry = lambda *a, **k: None
            rb.NoBackoff = lambda *a, **k: None
            re_mod.RedisError = Exception
            re_mod.ConnectionError = Exception
            sys.modules.update({
                "redis": r, "redis.asyncio": ra, "redis.asyncio.retry": rar,
                "redis.backoff": rb, "redis.exceptions": re_mod,
            })

    def setUp(self) -> None:
        self.enterContext(patch.dict(os.environ, {
            "CHAT_REQUIRE_SOURCES": "true",
            "WEB_RESEARCH_ENABLED": "false",
        }))
        self.details = lambda: SimpleNamespace(truncated=False)

    async def test_tour_chat_compacts_long_passages_and_preserves_full_source_metadata(self) -> None:
        from apps.backend.services.tour_chat import answer_in_area

        long_scenery = "\n".join(
            f"Cảnh quan đồi thông khu vực thứ {i} quanh hồ Lưu Khiêm trong khuôn viên lăng."
            for i in range(1, 32)
        )
        fact = "Khiêm Lăng được khởi công năm 1864 và cơ bản hoàn thành năm 1867."
        p = _passage("PSG-42", f"{long_scenery}\n{fact}", area="lang-tu-duc", url="https://hueworldheritage.org.vn/tu-duc")
        repo = SimpleNamespace(search_evidence=AsyncMock(return_value=SimpleNamespace(evidence=[p], graph_context=[])))
        seen_contexts: list[str] = []

        def generate(**kwargs):
            if "follow_up_schema" in kwargs:
                return json.dumps({"intent": "close", "candidates": []})
            seen_contexts.append(kwargs["context"])
            return json.dumps({
                "answer_type": "answered",
                "answer": "Khiêm Lăng khởi công năm 1864 và hoàn thành năm 1867.",
                "source_ids": ["PSG-42"],
            })

        result = await answer_in_area(
            ChatRequest(message="Lăng Tự Đức khởi công năm nào?", active_area_id="lang-tu-duc"),
            repo, generate, self.details,
        )
        self.assertEqual(len(seen_contexts), 1)
        self.assertLessEqual(len(seen_contexts[0]), ANSWER_CONTEXT_BUDGET + 200)
        self.assertIn("1864", seen_contexts[0])
        self.assertEqual(result["answer_type"], "answered")
        self.assertEqual(result["sources"], [p.to_source()])

    async def test_tour_chat_retries_expanded_context_once_when_compacted_context_abstains(self) -> None:
        from apps.backend.services.tour_chat import answer_in_area

        high_overlap = "\n".join(
            f"Hạng mục kiến trúc số {i} trong quần thể Lăng Tự Đức sử dụng gỗ lim và đá Thanh."
            for i in range(1, 28)
        )
        tail_detail = "Riêng nền điện dùng gạch Bát Tràng tráng men đặc chế."
        p1 = _passage("PSG-1", high_overlap, area="lang-tu-duc")
        p2 = _passage("PSG-2", tail_detail, area="lang-tu-duc")
        repo = SimpleNamespace(search_evidence=AsyncMock(return_value=SimpleNamespace(evidence=[p1, p2], graph_context=[])))
        synth_contexts: list[str] = []

        def generate(**kwargs):
            if "follow_up_schema" in kwargs:
                return json.dumps({"intent": "close", "candidates": []})
            synth_contexts.append(kwargs["context"])
            if "Bát Tràng" not in kwargs["context"]:
                return json.dumps({"answer_type": "insufficient_evidence", "answer": "Chưa rõ gạch lát nền.", "source_ids": []})
            return json.dumps({
                "answer_type": "answered",
                "answer": "Nền điện tại Lăng Tự Đức dùng gạch Bát Tràng tráng men đặc chế.",
                "source_ids": ["PSG-2"],
            })

        result = await answer_in_area(
            ChatRequest(message="Kiến trúc Lăng Tự Đức dùng gỗ lim, đá Thanh và vật liệu lát nền gì?", active_area_id="lang-tu-duc"),
            repo, generate, self.details,
        )
        self.assertGreaterEqual(len(synth_contexts), 1)
        self.assertLessEqual(len(synth_contexts), 2)
        self.assertEqual(result["answer_type"], "answered")
        self.assertEqual(result["sources"][0]["passage_id"], "PSG-2")


if __name__ == "__main__":
    unittest.main()
