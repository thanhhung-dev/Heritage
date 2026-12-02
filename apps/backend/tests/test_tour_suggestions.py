import asyncio
import json
import logging
from types import SimpleNamespace

import pytest

from apps.backend.services.tour_suggestions import suggest_tour_questions


class Evidence:
    def __init__(self, identifier, text):
        self.id = identifier
        self.text = text


class Repository:
    def __init__(self, evidence):
        self.evidence = evidence
        self.calls = []

    async def search_evidence(self, *args, **kwargs):
        self.calls.append((args, kwargs))
        return SimpleNamespace(evidence=self.evidence)


class Details:
    truncated = False


def test_suggest_tour_questions_uses_evidence_and_llm_output(caplog):
    caplog.set_level(logging.INFO)
    repository = Repository([Evidence("p1", "Bia mộ ghi lại một biến cố đặc biệt của triều Nguyễn.")])
    reply_context = SimpleNamespace(
        scene_id=31, scene_title="Bia đá", mode="walk", highlight_id=61,
        highlight_title="Bia mộ", passage_links={"p1": {"content_hash": "hash"}},
    )

    async def generate(**kwargs):
        raise AssertionError("not called")

    def generate_sync(**kwargs):
        assert "Bia mộ" in kwargs["question"]
        assert "Bia mộ ghi lại" in kwargs["question"]
        return '{"intent":"explore","candidates":[{"question":"Bia mộ tại Lăng Tự Đức gắn với biến cố nào của triều Nguyễn?","topic":"biến cố","source_ids":["p1"],"relevance":3,"novelty":3,"answered":false,"answerable":true}]}'

    result = asyncio.run(suggest_tour_questions(
        request=SimpleNamespace(recent_suggestions=[]),
        repository=repository,
        reply_context=reply_context,
        area_id="lang-tu-duc",
        generate=generate_sync,
        generation_details=lambda: Details(),
        answer_cache=None,
        timeout=1,
    ))

    assert result == ["Bia mộ tại Lăng Tự Đức gắn với biến cố nào của triều Nguyễn?"]
    assert repository.calls[0][1]["passage_links"] == reply_context.passage_links
    assert "tour_opening_suggestions_started" in caplog.text
    assert "tour_opening_suggestions_completed selected_count=1" in caplog.text
    assert repository.evidence[0].text not in caplog.text
    assert result[0] not in caplog.text


def test_suggest_tour_questions_skips_llm_without_evidence(caplog):
    caplog.set_level(logging.INFO)
    repository = Repository([])
    reply_context = SimpleNamespace(
        scene_id=31, scene_title="Bia đá", mode="scene", highlight_id=None,
        highlight_title=None, passage_links={},
    )

    def fail(**kwargs):
        raise AssertionError("LLM must not run without evidence")

    result = asyncio.run(suggest_tour_questions(
        request=SimpleNamespace(recent_suggestions=[]),
        repository=repository,
        reply_context=reply_context,
        area_id="lang-tu-duc",
        generate=fail,
        generation_details=lambda: Details(),
        answer_cache=None,
        timeout=1,
    ))

    assert result == []
    assert "tour_opening_suggestions_skipped reason=no_evidence" in caplog.text


@pytest.mark.parametrize("outcome,reason", [
    (TimeoutError(), "timeout"),
    (RuntimeError("private provider error"), "generation_error"),
    ("private invalid JSON", "invalid_output"),
    ("truncated", "truncated_output"),
    ("empty", "no_candidates"),
    ("close", "intent_close"),
    ("filtered", "filtered"),
])
def test_opening_suggestion_logs_explain_empty_results_without_private_content(caplog, outcome, reason):
    caplog.set_level(logging.INFO)

    def generate(**kwargs):
        if isinstance(outcome, Exception):
            raise outcome
        if outcome == "private invalid JSON":
            return outcome
        candidates = [{
            "question": "Lăng Tự Đức có gì đặc biệt?", "topic": "private topic", "source_ids": ["unknown"],
            "relevance": 3, "novelty": 3, "answered": False, "answerable": True,
        }] if outcome == "filtered" else []
        return json.dumps({"intent": "close" if outcome == "close" else "explore", "candidates": candidates})

    result = asyncio.run(suggest_tour_questions(
        request=SimpleNamespace(recent_suggestions=[]),
        repository=Repository([Evidence("p1", "private source text")]),
        reply_context=SimpleNamespace(scene_id=31, scene_title="private scene title", mode="scene",
                                      highlight_id=None, highlight_title=None, passage_links={}),
        area_id="lang-tu-duc", generate=generate,
        generation_details=lambda: SimpleNamespace(truncated=outcome == "truncated"),
        answer_cache=None, timeout=1,
    ))

    assert result == []
    assert f"reason={reason}" in caplog.text
    assert "private" not in caplog.text
    if outcome == "filtered":
        assert '"unknown_source": 1' in caplog.text
        assert "candidate_count=1 selected_count=0" in caplog.text
