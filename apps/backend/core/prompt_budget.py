"""Fit evidence against a tokenizer-measured budget for the complete chat prompt."""
from __future__ import annotations

import re
from collections.abc import Callable
from types import SimpleNamespace

_HEADER = re.compile(r'^\[Passage ([^\]\n]+)\]\n', re.MULTILINE)


class PromptBudgetError(ValueError):
    """The prompt cannot fit without removing the question or its instructions."""


def fit_evidence_messages(
    messages: list[dict], context: str, question: str, *,
    max_prompt_tokens: int, count_tokens: Callable[[list[dict]], int],
    render_messages: Callable[[str], list[dict]] | None = None,
    relation_groups: tuple[tuple[str, ...], ...] = (),
) -> tuple[list[dict], str, int]:
    """Keep fixed messages intact; reselect verbatim evidence only when necessary."""
    if max_prompt_tokens <= 0:
        raise PromptBudgetError('No token budget remains for the prompt.')

    def measure(candidate: list[dict]) -> int:
        value = count_tokens(candidate)
        if type(value) is not int or value < 0:
            raise PromptBudgetError('Invalid prompt token count.')
        return value

    headers = list(_HEADER.finditer(context))
    present = {match.group(1) for match in headers}
    if any(not set(group) <= present for group in relation_groups):
        raise PromptBudgetError('A historical relation chain is missing a source.')
    measured = measure(messages)
    if measured <= max_prompt_tokens:
        return messages, context, measured
    if not context or not messages or context not in messages[-1].get('content', ''):
        raise PromptBudgetError('Question and instructions exceed the prompt token budget.')

    def replace_context(value: str) -> list[dict]:
        if render_messages is not None:
            return render_messages(value)
        if messages[-1]['content'].count(context) != 1:
            raise PromptBudgetError('Ambiguous evidence slot; a prompt renderer is required.')
        result = [dict(item) for item in messages]
        result[-1]['content'] = result[-1]['content'].replace(context, value, 1)
        return result

    # Keep source-conditioned system instructions active while measuring overhead.
    fixed_tokens = measure(replace_context('[Passage budget]\n.'))
    available = max_prompt_tokens - fixed_tokens
    if available <= 0:
        raise PromptBudgetError('Question and instructions exceed the prompt token budget.')
    if not headers or headers[0].start() != 0:
        raise PromptBudgetError('Oversized context has no safe passage boundaries.')
    passages = [SimpleNamespace(
        id=match.group(1),
        text=context[match.end():headers[i + 1].start() if i + 1 < len(headers) else len(context)].strip(),
        relation_group=next((group for group in relation_groups if match.group(1) in group), ()),
    ) for i, match in enumerate(headers)]
    # Lazy import avoids coupling service import initialization to the LLM adapter.
    from apps.backend.services.evidence_context import compact_evidence

    chars = len(context)
    evidence_tokens = max(1, measured - fixed_tokens)
    for _ in range(4):
        # Character counts guide selection only; the actual tokenizer gates every result.
        chars = min(chars - 1, int(chars * min(0.8, 0.85 * available / evidence_tokens)))
        if chars <= 0:
            break
        packed = compact_evidence(passages, question, budget=chars, residual_budget=1,
                                  expanded_budget=chars, id_fn=lambda item: str(item.id))
        if not packed.context:
            break
        candidate = replace_context(packed.context)
        measured = measure(candidate)
        if measured <= max_prompt_tokens:
            return candidate, packed.context, measured
        evidence_tokens = max(1, measured - fixed_tokens)
    raise PromptBudgetError('No cited excerpt fits the remaining prompt token budget.')
