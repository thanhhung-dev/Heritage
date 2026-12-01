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


@pytest.mark.asyncio
async def test_suggest_tour_questions_uses_evidence_and_llm_output():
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

    result = await suggest_tour_questions(
        request=SimpleNamespace(recent_suggestions=[]),
        repository=repository,
        reply_context=reply_context,
        area_id="lang-tu-duc",
        generate=generate_sync,
        generation_details=lambda: Details(),
        answer_cache=None,
        timeout=1,
    )

    assert result == ["Bia mộ tại Lăng Tự Đức gắn với biến cố nào của triều Nguyễn?"]
    assert repository.calls[0][1]["passage_links"] == reply_context.passage_links


@pytest.mark.asyncio
async def test_suggest_tour_questions_skips_llm_without_evidence():
    repository = Repository([])
    reply_context = SimpleNamespace(
        scene_id=31, scene_title="Bia đá", mode="scene", highlight_id=None,
        highlight_title=None, passage_links={},
    )

    def fail(**kwargs):
        raise AssertionError("LLM must not run without evidence")

    result = await suggest_tour_questions(
        request=SimpleNamespace(recent_suggestions=[]),
        repository=repository,
        reply_context=reply_context,
        area_id="lang-tu-duc",
        generate=fail,
        generation_details=lambda: Details(),
        answer_cache=None,
        timeout=1,
    )

    assert result == []
