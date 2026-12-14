"""Evidence-grounded opening questions for a tour scene or artifact."""
from __future__ import annotations

import logging
from collections.abc import Callable

from apps.backend.integrations.answer_cache import CachedSuggestions, RedisAnswerStore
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
    log.info("tour_opening_suggestions_started area_id=%s scene_id=%s highlight_id=%s",
             area.id, reply_context.scene_id, reply_context.highlight_id)
    fingerprint = _fingerprint(area.id, reply_context)
    if answer_cache is not None:
        cached = await answer_cache.load_suggestions(fingerprint)
        if cached is not None:
            log.info("tour_opening_suggestions_completed selected_count=%d reason=cache_hit", len(cached.questions))
            return list(cached.questions)

    focus = reply_context.highlight_title or reply_context.scene_title
    query = (
        f"Những câu chuyện lịch sử, nhân vật, sự kiện, ý nghĩa và chi tiết đáng chú ý "
        f"của {focus} tại {area.title}"
    )
    links = reply_context.passage_links if reply_context.highlight_id is not None else None
    try:
        log.info("tour_opening_suggestions_retrieval_started area_id=%s", area.id)
        retrieved = await repository.search_evidence(
            query, limit=4, active_area_id=area.id, passage_links=links,
        )
        evidence = [
            item for item in retrieved.evidence
            if getattr(item, "active_area_id", None) in {None, area.id}
        ]
        log.info("tour_opening_suggestions_evidence_ready retrieved_count=%d evidence_count=%d",
                 len(retrieved.evidence), len(evidence))
        if not evidence:
            log.info("tour_opening_suggestions_skipped reason=no_evidence")
            return []
        questions = await propose_follow_ups(
            question=(
                f"Người dùng vừa mở {focus} tại {area.title}. "
                "Chọn một câu hỏi khám phá cụ thể nhất có thể giải đáp từ các nguồn hiện có."
            ),
            answer="",
            area=area,
            focus=focus,
            dialogue=[],
            recent_suggestions=request.recent_suggestions,
            evidence=evidence,
            generate=generate,
            generation_details=generation_details,
            timeout=timeout,
            max_tokens=256,
            max_questions=1,
            opening=True,
        )
        if answer_cache is not None and questions:
            await answer_cache.save_suggestions(
                fingerprint, CachedSuggestions(version=1, questions=questions),
            )
        log.info("tour_opening_suggestions_completed selected_count=%d reason=generated", len(questions))
        return questions
    except Exception as error:
        # Suggestions are optional; a retrieval or model outage must not block chat.
        log.warning("Tour opening suggestion unavailable: %s", type(error).__name__)
        return []
