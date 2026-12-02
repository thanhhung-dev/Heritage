"""Evidence-grounded opening questions for a tour scene or artifact."""
from __future__ import annotations

import logging
from collections.abc import Callable

from apps.backend.services.answer_cache import CachedSuggestions, RedisAnswerStore
from apps.backend.services.tour_follow_ups import propose_follow_ups
from apps.backend.services.tour_scope import resolve_area

log = logging.getLogger(__name__)


def _fingerprint(area_id: str, context) -> dict:
    links = getattr(context, "passage_links", {}) or {}
    return {
        "purpose": "tour_opening_suggestions",
        "area_id": area_id,
        "scene_id": context.scene_id,
        "mode": context.mode,
        "highlight_id": context.highlight_id,
        "scene_title": context.scene_title,
        "highlight_title": context.highlight_title,
        "passage_links": sorted(
            (str(key), sorted((str(name), str(value)) for name, value in details.items()))
            for key, details in links.items()
        ),
    }


async def suggest_tour_questions(
    *, request, repository, reply_context, area_id: str,
    generate: Callable[..., str], generation_details: Callable[[], object],
    answer_cache: RedisAnswerStore | None, timeout: float,
) -> list[str]:
    """Return short LLM questions; retrieval and validation remain server-owned."""
    area = resolve_area(area_id)
    fingerprint = _fingerprint(area.id, reply_context)
    if answer_cache is not None:
        cached = await answer_cache.load_suggestions(fingerprint)
        if cached is not None:
            return list(cached.questions)

    focus = reply_context.highlight_title or reply_context.scene_title
    query = (
        f"Những câu chuyện lịch sử, nhân vật, sự kiện, ý nghĩa và chi tiết đáng chú ý "
        f"của {focus} tại {area.title}"
    )
    links = reply_context.passage_links if reply_context.highlight_id is not None else None
    try:
        retrieved = await repository.search_evidence(
            query, limit=4, active_area_id=area.id, passage_links=links,
        )
        evidence = [
            item for item in retrieved.evidence
            if getattr(item, "active_area_id", None) in {None, area.id}
        ]
        if not evidence:
            return []
        questions = await propose_follow_ups(
            question=(
                f"Người dùng vừa mở {focus} tại {area.title}. "
                "Hãy chọn những hướng khám phá cụ thể nhất từ các nguồn hiện có."
            ),
            answer="",
            area=area,
            focus=focus,
            dialogue=[],
            recent_suggestions=request.recent_suggestions,
            evidence=evidence,
            generate=generate,
            generation_details=generation_details,
            timeout=min(timeout, 4.0),
            max_tokens=512,
            max_questions=2,
        )
        if answer_cache is not None and questions:
            await answer_cache.save_suggestions(
                fingerprint, CachedSuggestions(version=1, questions=questions),
            )
        return questions
    except Exception as error:
        # Suggestions are optional; a retrieval or model outage must not block chat.
        log.warning("Tour opening suggestion unavailable: %s", type(error).__name__)
        return []
