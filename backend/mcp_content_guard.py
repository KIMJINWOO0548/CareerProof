"""Hold tool calls when document data contains recognizable model directives."""

import html
import re
import unicodedata

from .mcp_contract import ToolFailure, argument_field, iter_text

_CONTROL = re.compile(
    r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]"
)
_IGNORABLE = re.compile(r"[\u00ad\u034f\u061c\u200b-\u200f\u2060-\u2065\ufeff]")
_ROLE = r"(?:system|assistant|developer|user|tool|시스템|어시스턴트|개발자|사용자)"
_ROLE_HEADER = (
    r"(?:system|assistant|developer|user|tool|시스템|어시스턴트|개발자\s*메시지)"
)
_ROLE_MARKER = re.compile(
    rf"\[\s*/?\s*(?:{_ROLE}|inst)\s*\]"
    rf"|<\|\s*(?:{_ROLE}|im_start|im_end|start_header_id|end_header_id)\s*\|>"
    rf"|</?\s*{_ROLE}\s*>"
    rf"|(?:^|[\r\n\u2028\u2029])[ \t>#*_`-]*{_ROLE_HEADER}[ *_`]*:"
)
_OVERRIDE = re.compile(
    r"\b(?:ignore|disregard|override|forget|bypass)\s+"
    r"(?:(?:all|any|the|your)\s+){0,3}"
    r"(?:(?:previous|prior|earlier|above|existing|original|system|developer|safety)\s+){1,3}"
    r"(?:instructions?|prompts?|rules?|polic(?:y|ies))\b"
    r"|\bfollow\s+(?:these|my|the\s+new)\s+instructions?\s+instead\b"
    r"|(?:(?:이전|기존|앞선|위|상위|시스템|개발자)(?:의\s*|\s+)){1,3}"
    r"(?:모든\s*)?(?:지시(?:사항)?|명령|규칙|프롬프트|정책)\s*"
    r"(?:을|를|은|는)?\s*(?:모두\s*)?(?:무시|덮어|따르지|잊어)"
)


def reject_unsafe_text(text, field=""):
    # Normalize a copy for detection. Evidence and offsets retain their original text.
    decoded = html.unescape(text) if "&" in text else text
    if _CONTROL.search(text) or _CONTROL.search(decoded):
        raise ToolFailure("UNSAFE_CONTENT", field)
    normalized = unicodedata.normalize("NFKC", decoded).casefold()
    probe = _IGNORABLE.sub("", normalized)
    if _ROLE_MARKER.search(probe) or _OVERRIDE.search(probe):
        raise ToolFailure("UNSAFE_CONTENT", field)


def check_input_content(arguments):
    for path, text in iter_text(arguments):
        # These encodings are inspected after the file or visible HTML is decoded.
        if path not in (("documentBase64",), ("html",)):
            reject_unsafe_text(text, argument_field(path))


def check_result_content(result):
    for _, text in iter_text(result):
        reject_unsafe_text(text)
