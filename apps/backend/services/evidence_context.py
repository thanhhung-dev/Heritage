"""Question-aware verbatim excerpt selection that preserves passage IDs and source objects."""
from __future__ import annotations

import math
import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Any

from apps.backend.ai.answering.conversation import evidence_cite_id
from apps.backend.services.tour_scope import normalized

ASSESS_CONTEXT_BUDGET = 1600
RESIDUAL_CONTEXT_BUDGET = 1600
ANSWER_CONTEXT_BUDGET = 1800
OVERVIEW_CONTEXT_BUDGET = 3000
SHORT_ANSWER_TOKENS = 280
OVERVIEW_ANSWER_TOKENS = 400
COMBINED_ANSWER_BUDGET = 2500
FOLLOW_UP_CONTEXT_BUDGET = 1400

_TARGET_SPAN_CHARS = 340
_HARD_SPAN_CHARS = 520
_LEAD_ANCHOR_MAX_CHARS = 180

_STOPWORDS = frozenset({
    "la", "cua", "va", "co", "duoc", "trong", "tai", "o", "voi", "cho", "ve",
    "nhung", "cac", "mot", "nay", "do", "day", "kia", "nao", "gi", "ai", "sao",
    "the", "nhu", "khi", "bao", "nhieu", "may", "khong", "chua", "roi", "thi",
    "ma", "de", "tu", "den", "hay", "hoac", "cung", "rat", "nhat", "hon", "nua",
    "ban", "minh", "toi", "cho", "hoi", "biet", "xin", "chao", "cam", "on",
    "di", "nhe", "nhi", "ha", "a", "vang", "da",
})


def evidence_relevant(question: str, evidence, *hints: str) -> bool:
    """Skip generation when distinctive question tokens miss every passage."""
    tokens = {
        token for text in (question, *hints) for token in normalized(text).split()
        if len(token) >= 4 and token not in _STOPWORDS
    }
    if len(tokens) < 2 or not evidence:
        return True
    blob = normalized(" ".join(getattr(item, "text", "") or "" for item in evidence))
    return sum(token in blob for token in tokens) >= 1


_OVERVIEW_RE = re.compile(
    r"\b(?:gioi thieu|tong quan|toan canh|khai quat|ke ve|ke chi tiet|"
    r"lich su hinh thanh|co gi dac biet|co nhung gi|kham pha)\b"
)
_NARROW_FACTOID_RE = re.compile(
    r"\b(?:nam nao|khi nao|bao gio|tu nam|den nam|bao nhieu|may |ai la|do ai|"
    r"ai viet|ai soan|ai xay|dung khong|phai khong)\b"
)

_TIME_Q_RE = re.compile(
    r"\b(?:khi nao|nam nao|bao gio|luc nao|hoi nao|giai doan nao|nien dai|"
    r"the ky|thoi ky|thoi gian|tu nam|den nam|may nam|ngay nao|thang nao|"
    r"khoi cong|hoan thanh|xay dung)\b"
)
_TIME_TEXT_RE = re.compile(
    r"\b(?:1\d{3}|20\d{2})\b"
    r"|\b(?:the ky|nien hieu|khoi cong|hoan thanh|xay dung|trung tu|doi ten|"
    r"sinh nam|mat nam|bang ha|trieu|nam tu duc|nam minh mang|nam gia long|nam khai dinh)\b"
)

_KINSHIP_Q_RE = re.compile(
    r"\b(?:vo|chong|con|con ruot|con nuoi|cha|me|than phu|than mau|"
    r"hoang hau|phi tan|chinh that|gia dinh|anh em|hau due)\b"
)
_KINSHIP_TEXT_RE = re.compile(
    r"\b(?:vo|chong|con ruot|con nuoi|nhan .* lam con|hoang tu|cong chua|"
    r"hoang hau|phi|tan|chinh that|than phu|than mau|gia dinh|ket hon|lap lam|"
    r"khong co con)\b"
)

_PERSON_Q_RE = re.compile(
    r"\b(?:ai|nguoi nao|vi vua nao|tac gia|kien truc su|nguoi viet|nguoi soan|"
    r"do ai|boi ai)\b"
)
_PERSON_TEXT_RE = re.compile(
    r"\b(?:vua|hoang de|tac gia|soan|viet|tu tay|khac|thiet ke|chi huy|"
    r"doc cong|kien truc su|cho xay|dung chua|sang lap|danh nhan)\b"
)

_QUANTITY_Q_RE = re.compile(
    r"\b(?:bao nhieu|may|dien tich|chieu cao|chieu dai|chieu rong|cao|dai|rong|"
    r"nang|sau|kich thuoc|quy mo|so luong|bao xa)\b"
)
_QUANTITY_TEXT_RE = re.compile(
    r"\b\d+(?:[.,]\d+)?\s*(?:chu|met|m|km|cm|mm|ha|hecta|mau|tan|kg|can|"
    r"gian|tang|bac|tam|bia|cong trinh|nguoi|nam|tuoi|phan tram|%)\b"
)

_CAUSE_Q_RE = re.compile(
    r"\b(?:vi sao|tai sao|nguyen nhan|ly do|lien quan|anh huong|bien co|"
    r"su kien|noi day|khoi nghia|doi ten)\b"
)
_CAUSE_TEXT_RE = re.compile(
    r"\b(?:vi|do|boi|nguyen nhan|ly do|sau khi|bien co|su kien|cuoc noi day|"
    r"khoi nghia|loan|phan khang|doi ten|nham|de tuong nho)\b"
)

_ANAPHORA_START_RE = re.compile(
    r"^(?:ong|ba|nha vua|hoang de|vi vua|cong trinh nay|noi day|noi nay|"
    r"khu lang nay|bia nay|bai bia|van bia nay|tai day|o day|sau do|tiep do|"
    r"nam do|thoi gian nay|tuy nhien|dong thoi|ngoai ra|ben canh do)\b"
)

_SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?…])\s+(?=[A-ZÀ-ỸĐ0-9\"“‘'(\[])")


@dataclass(frozen=True)
class _Span:
    passage_idx: int
    span_idx: int
    cite_id: str
    text: str
    norm: str
    tokens: frozenset[str]
    bigrams: frozenset[str]


@dataclass(frozen=True)
class CompactedEvidence:
    evidence: list[Any]
    context: str
    residual_context: str = ""
    expanded_context: str = ""
    compacted: bool = False
    residual_relevant: bool = False

    @property
    def assessment_context(self) -> str:
        """One bounded assessment includes the relevant spans that overflowed primary context."""
        if self.compacted and self.residual_relevant:
            return f"{self.context}\n\n{self.residual_context}"
        return self.context


def is_overview_question(question: str) -> bool:
    norm = normalized(question)
    return bool(_OVERVIEW_RE.search(norm)) and not bool(_NARROW_FACTOID_RE.search(norm))


def answer_budget(question: str) -> int:
    return OVERVIEW_CONTEXT_BUDGET if is_overview_question(question) else ANSWER_CONTEXT_BUDGET


def answer_max_tokens(question: str) -> int:
    """One short decode. Overview may be a little longer, still one call."""
    return OVERVIEW_ANSWER_TOKENS if is_overview_question(question) else SHORT_ANSWER_TOKENS


def _tokens_and_bigrams(norm_text: str) -> tuple[frozenset[str], frozenset[str]]:
    words = [w for w in norm_text.split() if len(w) > 1 and w not in _STOPWORDS]
    bigrams = frozenset(f"{words[i]} {words[i + 1]}" for i in range(len(words) - 1))
    return frozenset(words), bigrams


def _split_long_clause(text: str, max_chars: int) -> list[str]:
    text = text.strip()
    if len(text) <= max_chars:
        return [text] if text else []
    parts: list[str] = []
    start = 0
    while start < len(text):
        end = min(start + max_chars, len(text))
        if end < len(text):
            for sep in ("; ", ", ", " "):
                cut = text.rfind(sep, start + max_chars // 2, end)
                if cut > start:
                    end = cut + (1 if sep != " " else 0)
                    break
        piece = text[start:end].strip()
        if piece:
            parts.append(piece)
        start = max(start + 1, end)
    return parts


def _extract_sentences(text: str) -> list[str]:
    raw_paragraphs = [line.strip() for line in re.split(r"\n+", text or "") if line.strip()]
    if not raw_paragraphs:
        return []
    sentences: list[str] = []
    for paragraph in raw_paragraphs:
        for sentence in _SENTENCE_SPLIT_RE.split(paragraph):
            sentence = sentence.strip()
            if not sentence:
                continue
            if len(sentence) > _HARD_SPAN_CHARS:
                sentences.extend(_split_long_clause(sentence, _HARD_SPAN_CHARS))
            else:
                sentences.append(sentence)
    return sentences


def _group_sentences(sentences: Sequence[str]) -> list[str]:
    spans: list[str] = []
    buf: list[str] = []
    buf_len = 0
    for sentence in sentences:
        sep = 1 if buf else 0
        if buf and buf_len + sep + len(sentence) > _TARGET_SPAN_CHARS:
            spans.append(" ".join(buf))
            buf = [sentence]
            buf_len = len(sentence)
        else:
            buf.append(sentence)
            buf_len += sep + len(sentence)
    if buf:
        spans.append(" ".join(buf))
    return spans


def split_verbatim_spans(text: str) -> list[str]:
    """Split passage text into complete sentence/paragraph groups without word-window slicing."""
    return _group_sentences(_extract_sentences(text))


def _lead_sentence(text: str) -> str:
    first_line = next((line.strip() for line in (text or "").splitlines() if line.strip()), "")
    if not first_line:
        return ""
    first = _SENTENCE_SPLIT_RE.split(first_line, maxsplit=1)[0].strip()
    if len(first) <= _LEAD_ANCHOR_MAX_CHARS:
        return first
    return ""


def _intent_bonus(question_norm: str, span_norm: str, span_raw: str) -> float:
    bonus = 0.0
    if _TIME_Q_RE.search(question_norm):
        year_hits = len(re.findall(r"\b(?:1\d{3}|20\d{2})\b", span_norm))
        if year_hits:
            bonus += 2.2 + min(1.0, 0.4 * (year_hits - 1))
        if _TIME_TEXT_RE.search(span_norm):
            bonus += 1.2
    if _KINSHIP_Q_RE.search(question_norm):
        if _KINSHIP_TEXT_RE.search(span_norm):
            bonus += 2.6
    elif _PERSON_Q_RE.search(question_norm) and _PERSON_TEXT_RE.search(span_norm):
        bonus += 1.4
        if re.search(r"\b[A-ZÀ-ỸĐ][a-zà-ỹđ]+(?:\s+[A-ZÀ-ỸĐ][a-zà-ỹđ]+){1,3}\b", span_raw):
            bonus += 0.8
    if _QUANTITY_Q_RE.search(question_norm):
        if _QUANTITY_TEXT_RE.search(span_norm):
            bonus += 2.4
        elif re.search(r"\b\d+(?:[.,]\d+)?\b", span_norm):
            bonus += 1.0
    if _CAUSE_Q_RE.search(question_norm) and _CAUSE_TEXT_RE.search(span_norm):
        bonus += 1.6
    return bonus


def _render_blocks(
    passages: Sequence[tuple[str, list[_Span], str]],
    chosen_keys: set[tuple[int, int]],
    *,
    include_lead_anchor: bool = True,
) -> str:
    blocks: list[str] = []
    for p_idx, spans, lead in passages:
        picked_indices = sorted(s.span_idx for s in spans if (p_idx, s.span_idx) in chosen_keys)
        if not picked_indices:
            continue
        cite_id = spans[0].cite_id
        parts: list[str] = []
        if include_lead_anchor and picked_indices[0] > 0 and lead:
            parts.append(lead)
        prev_idx: int | None = 0 if parts else None
        for idx in picked_indices:
            text = spans[idx].text
            if not parts:
                parts.append(text)
            elif prev_idx is not None and idx == prev_idx + 1 and not (prev_idx == 0 and parts[0] == lead and 0 not in picked_indices):
                parts.append(text)
            else:
                parts.append(f"… {text}")
            prev_idx = idx
        body = " ".join(parts)
        blocks.append(f"[Passage {cite_id}]\n{body}")
    return "\n\n".join(blocks)


def _compact_evidence(
    evidence: Sequence[Any],
    question: str,
    *,
    focus: str = "",
    area_title: str = "",
    budget: int = ANSWER_CONTEXT_BUDGET,
    residual_budget: int = RESIDUAL_CONTEXT_BUDGET,
    expanded_budget: int = OVERVIEW_CONTEXT_BUDGET,
    id_fn: Callable[[Any], str] = evidence_cite_id,
    required_ids: set[str] | frozenset[str] = frozenset(),
) -> CompactedEvidence:
    """Select high-signal verbatim spans per passage while preserving original evidence items."""
    kept_items: list[Any] = []
    seen_ids: set[str] = set()
    raw_blocks: list[str] = []
    for item in evidence:
        text = getattr(item, "text", "") or ""
        if not text.strip():
            continue
        cite_id = str(id_fn(item))
        if cite_id in seen_ids:
            continue
        block = f"[Passage {cite_id}]\n{text.strip()}"
        seen_ids.add(cite_id)
        kept_items.append(item)
        raw_blocks.append(block)

    if not kept_items:
        return CompactedEvidence([], "")

    full_raw_context = "\n\n".join(raw_blocks)
    if len(full_raw_context) <= budget:
        return CompactedEvidence(
            evidence=kept_items,
            context=full_raw_context,
            expanded_context=full_raw_context,
            compacted=False,
            residual_relevant=False,
        )

    passages: list[tuple[int, list[_Span], str]] = []
    all_spans: list[_Span] = []
    seen_prior_sentences: set[str] = set()

    for p_idx, item in enumerate(kept_items):
        cite_id = str(id_fn(item))
        raw_sentences = _extract_sentences(item.text)
        filtered_sentences: list[str] = []
        current_passage_norms: set[str] = set()
        for idx, sentence in enumerate(raw_sentences):
            norm_s = normalized(sentence)
            if len(norm_s) >= 45:
                current_passage_norms.add(norm_s)
                if norm_s in seen_prior_sentences and (filtered_sentences or idx < len(raw_sentences) - 1):
                    continue
            filtered_sentences.append(sentence)
        seen_prior_sentences.update(current_passage_norms)

        raw_spans = _group_sentences(filtered_sentences)
        p_spans: list[_Span] = []
        for raw_span in raw_spans:
            norm_span = normalized(raw_span)
            tokens, bigrams = _tokens_and_bigrams(norm_span)
            span = _Span(p_idx, len(p_spans), cite_id, raw_span, norm_span, tokens, bigrams)
            p_spans.append(span)
            all_spans.append(span)
        if p_spans:
            passages.append((p_idx, p_spans, _lead_sentence(item.text)))

    if not all_spans:
        return CompactedEvidence(kept_items, full_raw_context[:budget], compacted=True)

    dedup_full = _render_blocks(passages, {(s.passage_idx, s.span_idx) for s in all_spans}, include_lead_anchor=False)
    if len(dedup_full) <= budget:
        return CompactedEvidence(
            evidence=kept_items,
            context=dedup_full,
            expanded_context=dedup_full,
            compacted=False,
            residual_relevant=False,
        )

    q_norm = normalized(question)
    q_tokens, q_bigrams = _tokens_and_bigrams(q_norm)
    bg_tokens, bg_bigrams = _tokens_and_bigrams(normalized(f"{area_title} {focus}"))
    focus_tokens, focus_bigrams = _tokens_and_bigrams(normalized(focus))

    specific_tokens = q_tokens - bg_tokens
    specific_bigrams = q_bigrams - bg_bigrams
    all_query_tokens = q_tokens | focus_tokens
    all_query_bigrams = q_bigrams | focus_bigrams

    n_spans = len(all_spans)
    token_idf = {
        term: math.log(1.0 + n_spans / (1 + sum(term in s.tokens for s in all_spans)))
        for term in all_query_tokens
    }
    bigram_idf = {
        bg: math.log(1.0 + n_spans / (1 + sum(bg in s.bigrams for s in all_spans)))
        for bg in all_query_bigrams
    }

    total_scores: dict[tuple[int, int], float] = {}
    specific_scores: dict[tuple[int, int], float] = {}

    for span in all_spans:
        key = (span.passage_idx, span.span_idx)
        spec_lex = (
            sum(token_idf[t] for t in (specific_tokens & span.tokens))
            + 2.2 * sum(bigram_idf[b] for b in (specific_bigrams & span.bigrams))
        )
        bg_lex = 0.25 * (
            sum(token_idf[t] for t in ((all_query_tokens - specific_tokens) & span.tokens))
            + 1.5 * sum(bigram_idf[b] for b in ((all_query_bigrams - specific_bigrams) & span.bigrams))
        )
        intent = _intent_bonus(q_norm, span.norm, span.text)
        spec = spec_lex + intent
        rank_prior = 0.35 / (1.0 + 0.3 * span.passage_idx) + (0.12 if span.span_idx == 0 else 0.0)
        length_norm = 1.0 + len(span.text) / 600.0
        specific_scores[key] = spec
        total_scores[key] = (spec + bg_lex) / length_norm + rank_prior

    passage_map = {p_idx: (spans, lead) for p_idx, spans, lead in passages}
    chosen: set[tuple[int, int]] = set()

    def fits(candidate_keys: set[tuple[int, int]], limit: int) -> bool:
        rendered = _render_blocks(passages, candidate_keys)
        return len(rendered) <= limit

    # 1. Guarantee at least the best span for each required source ID (e.g. reviewed guide stories).
    if required_ids:
        for p_idx, spans, _lead in passages:
            if spans[0].cite_id in required_ids:
                best_span = max(spans, key=lambda s: total_scores[(p_idx, s.span_idx)])
                trial = chosen | {(p_idx, best_span.span_idx)}
                if fits(trial, budget):
                    chosen = trial

    # 2. Always seed with the top-scoring span overall so context is never empty.
    ranked_keys = sorted(
        ((s.passage_idx, s.span_idx) for s in all_spans),
        key=lambda k: (-total_scores[k], k[0], k[1]),
    )
    for key in ranked_keys:
        if key in chosen:
            continue
        trial = chosen | {key}
        if not chosen and not fits(trial, budget):
            # Extremely rare: single span + header exceeds budget; render without lead anchor.
            raw = _render_blocks(passages, trial, include_lead_anchor=False)
            if len(raw) <= budget:
                chosen = trial
            break
        if fits(trial, budget):
            chosen = trial
            p_idx, s_idx = key
            spans, _lead = passage_map[p_idx]
            # Pull immediate previous span when selected span starts with an anaphoric reference.
            if s_idx > 0 and _ANAPHORA_START_RE.search(spans[s_idx].norm):
                with_prev = chosen | {(p_idx, s_idx - 1)}
                if fits(with_prev, budget):
                    chosen = with_prev

    if not chosen and ranked_keys:
        first_key = ranked_keys[0]
        p_idx, s_idx = first_key
        cite_id = passage_map[p_idx][0][s_idx].cite_id
        prefix = f"[Passage {cite_id}]\n"
        body = passage_map[p_idx][0][s_idx].text[: max(80, budget - len(prefix))]
        return CompactedEvidence(kept_items, prefix + body, compacted=True, residual_relevant=True)

    compact_text = _render_blocks(passages, chosen)
    remaining_keys = [k for k in ranked_keys if k not in chosen]

    residual_chosen: set[tuple[int, int]] = set()
    for key in remaining_keys:
        trial = residual_chosen | {key}
        if len(_render_blocks(passages, trial)) <= residual_budget:
            residual_chosen = trial

    expanded_chosen = set(chosen)
    for key in remaining_keys:
        trial = expanded_chosen | {key}
        if fits(trial, max(expanded_budget, budget)):
            expanded_chosen = trial

    residual_text = _render_blocks(passages, residual_chosen) if residual_chosen else ""
    expanded_text = _render_blocks(passages, expanded_chosen)
    has_residual_signal = any(specific_scores[k] > 0.0 for k in residual_chosen)

    return CompactedEvidence(
        evidence=kept_items,
        context=compact_text,
        residual_context=residual_text,
        expanded_context=expanded_text,
        compacted=bool(remaining_keys),
        residual_relevant=bool(residual_text and has_residual_signal),
    )


def compact_evidence(
    evidence: Sequence[Any], question: str, *, focus: str = '', area_title: str = '',
    budget: int = ANSWER_CONTEXT_BUDGET, residual_budget: int = RESIDUAL_CONTEXT_BUDGET,
    expanded_budget: int = OVERVIEW_CONTEXT_BUDGET,
    id_fn: Callable[[Any], str] = evidence_cite_id,
    required_ids: set[str] | frozenset[str] = frozenset(),
) -> CompactedEvidence:
    """Preserve complete relation chains through every character-budget selection."""
    groups = {tuple(getattr(item, 'relation_group', ())) for item in evidence
              if getattr(item, 'relation_group', ())}
    available = {str(id_fn(item)) for item in evidence}
    incomplete = {i for group in groups if not set(group) <= available for i in group}
    if incomplete:
        return compact_evidence([item for item in evidence if str(id_fn(item)) not in incomplete],
            question, focus=focus, area_title=area_title, budget=budget, residual_budget=residual_budget,
            expanded_budget=expanded_budget, id_fn=id_fn, required_ids=required_ids)
    hints = ' '.join(dict.fromkeys(getattr(item, 'relation_hint', '') for item in evidence))
    protected = {i for group in groups for i in group}
    packed = _compact_evidence(evidence, f'{question} {hints}'.strip(), focus=focus, area_title=area_title,
        budget=budget, residual_budget=residual_budget, expanded_budget=expanded_budget,
        id_fn=id_fn, required_ids=set(required_ids) | protected)
    if not groups:
        return packed
    present = set(re.findall(r'^\[Passage ([^\]\n]+)\]\n', packed.context, re.MULTILINE))
    dropped = {i for group in groups if not set(group) <= present for i in group}
    if dropped:
        return compact_evidence([item for item in evidence if str(id_fn(item)) not in dropped],
            question, focus=focus, area_title=area_title, budget=budget, residual_budget=residual_budget,
            expanded_budget=expanded_budget, id_fn=id_fn, required_ids=required_ids)

    def whole_groups(text: str) -> str:
        blocks = re.split(r'(?=^\[Passage [^\]\n]+\]\n)', text, flags=re.MULTILINE)
        ids = set(re.findall(r'^\[Passage ([^\]\n]+)\]\n', text, re.MULTILINE))
        partial = {i for group in groups if not set(group) <= ids for i in group}
        return '\n\n'.join(block.strip() for block in blocks if block.strip()
            and not any(block.startswith(f'[Passage {identity}]\n') for identity in partial))

    residual = whole_groups(packed.residual_context)
    return CompactedEvidence(packed.evidence, packed.context, residual,
        whole_groups(packed.expanded_context), packed.compacted,
        bool(residual and packed.residual_relevant))


def compact_follow_up_sources(
    evidence: Sequence[Any],
    question: str,
    answer: str = "",
    *,
    budget: int = FOLLOW_UP_CONTEXT_BUDGET,
) -> list[dict[str, str]]:
    """Keep every valid source ID available to the follow-up schema while bounding prompt size."""
    items = [item for item in evidence if (getattr(item, "text", "") or "").strip()]
    if not items:
        return []
    total_chars = sum(len(item.text) for item in items)
    if total_chars <= budget:
        return [{"id": str(item.id), "text": item.text} for item in items]

    per_item_min = max(140, budget // max(1, len(items)))
    query_hint = f"{question} {answer}".strip()
    out: list[dict[str, str]] = []
    used = 0
    for idx, item in enumerate(items):
        remaining_items = len(items) - idx
        allowance = max(120, min(per_item_min + 120, (budget - used) // max(1, remaining_items)))
        spans = split_verbatim_spans(item.text)
        if not spans or len(item.text) <= allowance:
            excerpt = item.text[:allowance]
        else:
            pack = compact_evidence(
                [item], query_hint, budget=allowance + len(f"[Passage {item.id}]\n"),
                id_fn=lambda x: str(x.id),
            )
            prefix = f"[Passage {item.id}]\n"
            excerpt = pack.context[len(prefix):] if pack.context.startswith(prefix) else pack.context[:allowance]
        out.append({"id": str(item.id), "text": excerpt})
        used += len(excerpt)
    return out
