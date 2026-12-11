"""Detect personal identifiers before a source is shortened for display."""

import re
import unicodedata
from datetime import date

from .mcp_contract import ToolFailure, argument_field, iter_text

_SPLIT = re.compile(r"(?<!\d)(\d{6})\s{0,8}[-‐‑–—−－]\s{0,8}([1-8１-８]\d{6})(?!\d)")
_DATE_NUMBER = re.compile(
    r"(?<![\dA-Za-z])(\d{6})[.．\s]{0,8}([1-8１-８]\d{6})(?![\dA-Za-z])"
)
_LABEL = r"주민\s*(?:등록\s*)?번호"
_LABELED = re.compile(
    rf"{_LABEL}[\s:：=]{{0,12}}(\d{{6}})(?:[.．\s\-‐‑–—−－]{{0,8}})([1-8１-８]\d{{6}})(?!\d)"
)
_CONTACT = re.compile(
    r"[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,63}"
    r"|(?<![A-Za-z\d])010[ -]?\d{4}[ -]?\d{4}(?![A-Za-z\d])"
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
    if not any(char.isdecimal() for char in text):
        return []
    positions = None
    clean = text
    if any(unicodedata.category(char) == "Cf" for char in text):
        positions = [
            i for i, char in enumerate(text) if unicodedata.category(char) != "Cf"
        ]
        clean = "".join(text[index] for index in positions)
    spans = {
        match.span(): _possible_birth(*match.groups())
        for match in _SPLIT.finditer(clean)
    }
    for match in _DATE_NUMBER.finditer(clean):
        if _possible_birth(*match.groups()):
            spans[match.span()] = True
    for match in _LABELED.finditer(clean):
        spans[match.start(1), match.end(2)] = True
    if positions is None:
        return [(start, end, spans[start, end]) for start, end in sorted(spans)]
    return [
        (positions[start], positions[end - 1] + 1, spans[start, end])
        for start, end in sorted(spans)
    ]


def find_identifiers(text):
    return [(start, end) for start, end, _ in resident_id_findings(text)]


def mask_identifiers(text):
    text_with_masked_contacts = _CONTACT.sub(lambda m: "*" * len(m[0]), text)
    pieces = []
    offset = 0
    for start, end in find_identifiers(text):
        pieces.extend((text_with_masked_contacts[offset:start], "*" * (end - start)))
        offset = end
    return (
        "".join([*pieces, text_with_masked_contacts[offset:]])
        if pieces
        else text_with_masked_contacts
    )


def reject_public_contact(text):
    if _CONTACT.search(text):
        raise ToolFailure(
            "INVALID_ARGUMENT", message="연락처를 가린 원문이 필요합니다."
        )


def reject_identifiers(text, field=""):
    if resident_id_findings(text):
        raise ToolFailure(
            "INVALID_ARGUMENT", field, "개인식별번호를 가린 원문이 필요합니다."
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
