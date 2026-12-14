"""Recognize visit advice and pure visitor-operations questions."""
from __future__ import annotations

import re

from apps.backend.services.tour_scope import normalized

_VISITOR_INFO = re.compile(
    r"\b(?:gia ve|ve tham quan|phi tham quan|gio mo cua|gio dong cua|"
    r"mo cua|dong cua|mo (?:luc )?may gio|may gio (?:thi )?mo|"
    r"dong (?:luc )?may gio|may gio (?:thi )?dong|"
    r"(?:mo|dong)(?: (?:cua|tu|den|luc|toi|vao)){0,3} may (?:gio|h)|"
    r"gui xe|bai do xe|mua ve|quy dinh tham quan)\b"
)
_HERITAGE_QUESTION = re.compile(
    r"\b(?:lich su|kien truc|nien dai|nam nao|ai xay|ai soan|ai viet|ai khac|"
    r"tac gia|nguon goc|vat lieu|chat lieu|y nghia|co tu|lam bang|bang gi|vi sao|tai sao|"
    r"xay (?:dung )?(?:tu |vao )?(?:nam |khi )|ai la|do ai)\b"
)
_ADVICE = re.compile(
    r"\b(?:tu van|nen (?:uu tien )?(?:xem|tham quan|di|bat dau|chon)|"
    r"uu tien (?:xem|tham quan)|"
    r"(?:goi y|tu van|sap xep|len) (?:cho (?:toi|minh) )?(?:mot )?(?:lich trinh|lo trinh)|"
    r"tham quan (?:the nao|sao) cho hop ly)\b"
)


def has_visitor_info(question: str) -> bool:
    """Include mixed questions so visitor facts cannot hide behind a history clause."""
    return bool(_VISITOR_INFO.search(normalized(question)))


def is_visitor_ops(question: str) -> bool:
    """Pure visitor information can abstain when no source is available."""
    norm = normalized(question)
    return has_visitor_info(question) and not _HERITAGE_QUESTION.search(norm)


def is_visit_advice(question: str) -> bool:
    """Visit recommendations need internal context and web research, including mixed questions."""
    return bool(_ADVICE.search(normalized(question)))
