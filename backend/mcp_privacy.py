"""Detect personal identifiers before a source is shortened for display."""

import re
from datetime import date

from .mcp_contract import ToolFailure, argument_field, iter_text

_SPLIT = re.compile(r"(?<!\d)(\d{6})\s{0,8}[-‐‑–—−－]\s{0,8}([1-8１-８]\d{6})(?!\d)")
_LABEL = r"주민\s*(?:등록\s*)?번호"
_LABELED = re.compile(
    rf"{_LABEL}[\s:：=]{{0,12}}(\d{{6}})(?:[\s\-‐‑–—−－]{{0,8}})([1-8１-８]\d{{6}})(?!\d)"
)


def _possible_birth(prefix, suffix):
    century = 2000 if int(suffix[0]) in (3, 4, 7, 8) else 1900
    try:
        date(century + int(prefix[:2]), int(prefix[2:4]), int(prefix[4:]))
    except ValueError:
        return False
    return True


def resident_id_findings(text):
    """Return source spans and confidence without retaining the identifier."""
    spans = {
        match.span(): _possible_birth(*match.groups())
        for match in _SPLIT.finditer(text)
    }
    for match in _LABELED.finditer(text):
        spans[match.start(1), match.end(2)] = True
    return [(start, end, spans[start, end]) for start, end in sorted(spans)]


def find_identifiers(text):
    return [(start, end) for start, end, _ in resident_id_findings(text)]


def mask_identifiers(text):
    pieces = []
    offset = 0
    for start, end in find_identifiers(text):
        pieces.extend((text[offset:start], "*" * (end - start)))
        offset = end
    return "".join([*pieces, text[offset:]]) if pieces else text


def reject_identifiers(text, field=""):
    if resident_id_findings(text):
        raise ToolFailure(
            "INVALID_ARGUMENT", field, "개인식별번호를 가린 원문을 보내 주세요."
        )


def check_input_privacy(name, arguments):
    for path, value in iter_text(arguments):
        if path == ("documentBase64",) or (
            name == "committee_review"
            and "application" in arguments
            and len(path) == 3
            and path[0] == "answers"
            and path[2] == "text"
        ):
            continue
        reject_identifiers(value, argument_field(path))
