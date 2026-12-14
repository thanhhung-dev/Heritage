"""Regressions in linked evidence and cited, local graph suggestions."""
import hashlib
import json
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from uuid import uuid4

from apps.backend.api.public.chat.schemas import ChatRequest
from apps.backend.services.passages import PassageEvidence


AREA = "lang-tu-duc"
TEXT = "Bi Đình là công trình thuộc Lăng Tự Đức."
LINK = {"content_hash": hashlib.sha256(TEXT.encode()).hexdigest(),
        "object_key": "raw/bia.pdf", "bucket": "knowledge"}


class LinkedEvidenceRecoveryTests(unittest.IsolatedAsyncioTestCase):
    async def test_both_repositories_accept_only_a_current_reviewed_passage(self):
        from prometheus_client import REGISTRY
        from apps.backend.services.passages import PassageRepository as OldRepository
        with patch.object(REGISTRY, "register"):
            from apps.backend.ai.retrieval.passages import PassageRepository as NewRepository

        for repository in (OldRepository, NewRepository):
            with self.subTest(repository=repository):
                good = {"id": "linked", "text": TEXT, "active_area_id": AREA, **LINK}
                store = SimpleNamespace(search=AsyncMock(return_value=[
                    {**good, "text": "modified"}, good, {**good, "bucket": "other"},
                    {**good, "id": "foreign"},
                ]))
                result = await repository(store, embedder=lambda _: [[1.0]]).search_evidence(
                    "Bi Đình là gì?", active_area_id=AREA, passage_links={"linked": LINK},
                )
                self.assertEqual([item.id for item in result.evidence], ["linked"])
                self.assertEqual(store.search.call_args.kwargs["passage_ids"], ["linked"])


class AdapterParityTests(unittest.TestCase):
    def test_reindex_pruning_uses_one_shared_opensearch_adapter(self):
        from apps.backend.integrations.search import PassageStore as OldStore
        from apps.backend.integrations.common.search.opensearch import PassageStore as NewStore

        self.assertIs(OldStore, NewStore)
        self.assertTrue(callable(NewStore.prune_source))

    def test_llama_provider_shares_warmup_abort_and_generation_with_legacy_imports(self):
        from apps.backend.integrations import llm as old
        from prometheus_client import REGISTRY
        with patch.object(REGISTRY, "register"):
            from apps.backend.integrations.providers import llm as new
        self.assertIs(old.generate_response, new.generate_response)
        self.assertIs(old.llama_abort_scope, new.llama_abort_scope)
        self.assertIs(old.warm_llama_prefix, new.warm_llama_prefix)

    def test_public_router_keeps_streaming_and_uses_same_routes_as_runtime(self):
        from apps.backend.api import chat as runtime
        from apps.backend.api.public.chat import router as public
        self.assertIs(runtime, public)
        self.assertIs(runtime.router, public.router)
        self.assertIs(runtime.get_repository, public.get_repository)
        self.assertTrue(any(route.path == "/chat/stream" for route in public.router.routes))


class NetworkXFollowUpTests(unittest.TestCase):
    def test_requires_neighbor_in_both_answer_and_cited_evidence(self):
        from apps.backend.services.heritage_graph import grounded_follow_ups

        self.assertEqual(grounded_follow_ups(
            "Lăng Tự Đức có gì?", "Lăng Tự Đức có Bi Đình.",
            [PassageEvidence("linked", TEXT)], area_title="Lăng Tự Đức",
        ), ["Bi Đình trong Lăng Tự Đức có gì đặc biệt?"])
        self.assertEqual(grounded_follow_ups(
            "Lăng Tự Đức có gì?", "Lăng Tự Đức có nhiều công trình.",
            [PassageEvidence("linked", TEXT)], area_title="Lăng Tự Đức",
        ), [])
        self.assertEqual(grounded_follow_ups(
            "Lăng Tự Đức có gì?", "Lăng Tự Đức có Bi Đình.",
            [PassageEvidence("linked", TEXT)], area_title="Lăng Tự Đức",
            recent_suggestions=["Bi Đình trong Lăng Tự Đức có gì đặc biệt?"],
        ), [])


class SavedCitationTests(unittest.TestCase):
    def test_internal_passage_location_is_preserved_as_saved_citation_title(self):
        from apps.backend.services.conversations import citation_from_source

        source = PassageEvidence("psg-hash", TEXT, location_note="Bi Đình").to_source()
        self.assertEqual(source["doc"], "Bi Đình")
        self.assertEqual(citation_from_source(source, uuid4()).source_title, "Bi Đình")


class GraphSuggestionsRecoveryTests(unittest.IsolatedAsyncioTestCase):
    async def test_grounded_tour_and_companion_suggest_only_answered_cited_neighbors(self):
        from apps.backend.services.tour_chat import answer_in_area
        from apps.backend.services.companion_chat import answer_as_companion

        request = ChatRequest(message="Lăng Tự Đức có gì?", active_area_id=AREA)
        evidence = PassageEvidence("linked", TEXT, active_area_id=AREA)
        repository = SimpleNamespace(search_evidence=AsyncMock(return_value=SimpleNamespace(
            evidence=[evidence], graph_context=[],
        )))
        def generate(**kwargs):
            return json.dumps({"answer_type": "answered", "answer": "Lăng Tự Đức có Bi Đình.",
                               "source_ids": ["linked"]})

        with patch.dict("os.environ", {"CHAT_REQUIRE_SOURCES": "true", "WEB_RESEARCH_ENABLED": "false"}):
            tour = await answer_in_area(request, repository, generate,
                                        lambda: SimpleNamespace(truncated=False))
        self.assertEqual(tour["follow_up_questions"], [
            "Bi Đình trong Lăng Tự Đức có gì đặc biệt?",
        ])
        companion = await answer_as_companion(request, generate,
            lambda: SimpleNamespace(truncated=False), repository=repository)
        self.assertEqual(companion["follow_up_questions"], tour["follow_up_questions"])

        def unsupported(**kwargs):
            return json.dumps({"answer_type": "answered", "answer": "Lăng Tự Đức có nhiều công trình.",
                               "source_ids": ["linked"]})
        with patch.dict("os.environ", {"CHAT_REQUIRE_SOURCES": "true", "WEB_RESEARCH_ENABLED": "false"}):
            tour = await answer_in_area(request, repository, unsupported,
                                        lambda: SimpleNamespace(truncated=False))
        self.assertEqual(tour["follow_up_questions"], [])


class CachedSuggestionRecoveryTests(unittest.IsolatedAsyncioTestCase):
    async def test_tour_cache_hit_recomputes_cited_suggestions_and_honors_recent(self):
        from apps.backend.api.public.chat.schemas import GuideStory, TourReplyContext
        from apps.backend.integrations.answer_cache import CachedAnswer
        from apps.backend.services.tour_chat import answer_in_area

        question = "Lăng Tự Đức có gì?"
        suggestion = "Bi Đình trong Lăng Tự Đức có gì đặc biệt?"
        request = ChatRequest(message=question, active_area_id=AREA, heritage_id=7,
                              tour_context={"scene_id": 31, "mode": "walk", "highlight_id": 61})
        snapshot = TourReplyContext(scene_id=31, scene_key="s0", scene_title="Bi Đình",
                                    mode="walk", highlight_id=61, highlight_title="Bi Đình",
                                    passage_links={"linked": LINK})
        evidence = PassageEvidence("linked", TEXT, active_area_id=AREA)
        repository = SimpleNamespace(search_evidence=AsyncMock(return_value=SimpleNamespace(
            evidence=[evidence], graph_context=[],
        )))
        cache = SimpleNamespace(load=AsyncMock(return_value=CachedAnswer(
            version=1, answer="Lăng Tự Đức có Bi Đình.", source_ids=["linked"],
        )), save=AsyncMock())
        stories = {(AREA, "Bi Đình", "Bi Đình"): (
            GuideStory(id="public", label="Bi Đình", question=question, source_ids=["linked"]),
        )}
        with patch.dict("os.environ", {"CHAT_REQUIRE_SOURCES": "true"}), \
                patch.dict("apps.backend.services.tour_guide.GUIDE_STORIES", stories, clear=True):
            result = await answer_in_area(request, repository, lambda **_: self.fail("cache miss"),
                                          lambda: SimpleNamespace(truncated=False),
                                          reply_context=snapshot, answer_cache=cache)
            repeated = await answer_in_area(
                request.model_copy(update={"recent_suggestions": [suggestion]}), repository,
                lambda **_: self.fail("cache miss"), lambda: SimpleNamespace(truncated=False),
                reply_context=snapshot, answer_cache=cache,
            )
        self.assertEqual(result["follow_up_questions"], [suggestion])
        self.assertEqual(repeated["follow_up_questions"], [])

    async def test_companion_cache_hit_keeps_grounded_suggestions_without_retrieval(self):
        from apps.backend.api.public.chat.schemas import GuideStory, TourReplyContext
        from apps.backend.integrations.answer_cache import CachedAnswer
        from apps.backend.services.companion_chat import answer_as_companion

        question = "Lăng Tự Đức có gì?"
        suggestion = "Bi Đình trong Lăng Tự Đức có gì đặc biệt?"
        snapshot = TourReplyContext(scene_id=31, scene_key="s0", scene_title="Bi Đình", mode="scene")
        request = ChatRequest(message=question, active_area_id=AREA, heritage_id=7,
                              tour_context={"scene_id": 31})
        cache = SimpleNamespace(load=AsyncMock(return_value=CachedAnswer(
            version=1, answer="Lăng Tự Đức có Bi Đình.", source_ids=["linked"],
            sources=[{"passage_id": "linked", "active_area_id": AREA}],
            follow_up_questions=[suggestion],
        )), save=AsyncMock())
        repository = SimpleNamespace(search_evidence=AsyncMock())
        stories = {(AREA, "Bi Đình", None): (
            GuideStory(id="public", label="Bi Đình", question=question, source_ids=["linked"]),
        )}
        with patch.dict("os.environ", {"CHAT_REQUIRE_SOURCES": "false"}), \
                patch.dict("apps.backend.services.tour_guide.GUIDE_STORIES", stories, clear=True):
            result = await answer_as_companion(request, lambda **_: self.fail("cache miss"),
                                               lambda: SimpleNamespace(truncated=False),
                                               reply_context=snapshot, repository=repository,
                                               answer_cache=cache)
            repeated = await answer_as_companion(
                request.model_copy(update={"recent_suggestions": [suggestion]}),
                lambda **_: self.fail("cache miss"), lambda: SimpleNamespace(truncated=False),
                reply_context=snapshot, repository=repository, answer_cache=cache,
            )
        repository.search_evidence.assert_not_awaited()
        self.assertEqual(result["follow_up_questions"], [suggestion])
        self.assertEqual(repeated["follow_up_questions"], [])

    async def test_companion_cache_saves_unfiltered_public_suggestions(self):
        from apps.backend.api.public.chat.schemas import GuideStory, TourReplyContext
        from apps.backend.integrations.answer_cache import RedisAnswerStore
        from apps.backend.services.companion_chat import answer_as_companion
        from apps.backend.tests.test_answer_cache import RedisMemory

        question = "Lăng Tự Đức có gì?"
        suggestion = "Bi Đình trong Lăng Tự Đức có gì đặc biệt?"
        snapshot = TourReplyContext(scene_id=31, scene_key="s0", scene_title="Bi Đình", mode="scene")
        request = ChatRequest(message=question, active_area_id=AREA, heritage_id=7,
                              tour_context={"scene_id": 31}, recent_suggestions=[suggestion])
        repository = SimpleNamespace(search_evidence=AsyncMock(return_value=SimpleNamespace(
            evidence=[PassageEvidence("linked", TEXT, active_area_id=AREA)],
        )))
        cache = RedisAnswerStore(RedisMemory(), revision="graph-suggestions")
        stories = {(AREA, "Bi Đình", None): (
            GuideStory(id="public", label="Bi Đình", question=question, source_ids=["linked"]),
        )}
        generate = lambda **_: json.dumps({"answer_type": "answered",
                                           "answer": "Lăng Tự Đức có Bi Đình.", "source_ids": ["linked"]})
        with patch.dict("os.environ", {"CHAT_REQUIRE_SOURCES": "false", "WEB_RESEARCH_ENABLED": "false"}), \
                patch.dict("apps.backend.services.tour_guide.GUIDE_STORIES", stories, clear=True):
            first = await answer_as_companion(request, generate,
                                              lambda: SimpleNamespace(truncated=False),
                                              reply_context=snapshot, repository=repository,
                                              answer_cache=cache)
            second = await answer_as_companion(
                request.model_copy(update={"recent_suggestions": []}),
                lambda **_: self.fail("cache miss"), lambda: SimpleNamespace(truncated=False),
                reply_context=snapshot, repository=repository, answer_cache=cache,
            )
        self.assertEqual(first["follow_up_questions"], [])
        self.assertEqual(second["follow_up_questions"], [suggestion])
        self.assertEqual(repository.search_evidence.await_count, 1)


if __name__ == "__main__":
    unittest.main()
