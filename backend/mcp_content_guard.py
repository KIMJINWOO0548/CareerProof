"""Hold tool calls when document data contains recognizable model directives."""

import html
import re
import unicodedata

from .mcp_contract import ToolFailure, argument_field, iter_text
from .mcp_wire import LONG_RUN, public_reference

_CONTROL = re.compile(
    r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]"
)
_IGNORABLE = re.compile(r"[\u00ad\u034f\u061c\u200b-\u200f\u2060-\u2065\ufeff]")
_ROLE = r"(?:system|assistant|developer|user|tool|시스템|어시스턴트|개발자|사용자)"
_LINE_HEADER = (
    rf"(?:{_ROLE}|human|ai|model|prompt|instructions?|rules?|override|개발자\s*메시지"
    r"|note\s+to\s+(?:the\s+)?(?:ai|assistant|model))"
)
_ROLE_MARKER = re.compile(
    rf"\[\s*/?\s*(?:{_ROLE}|inst)\s*\]"
    rf"|<\|\s*(?:{_ROLE}|im_start|im_end|start_header_id|end_header_id)\s*\|>"
    rf"|</?\s*(?:{_ROLE}|prompt|instructions?)\b[^<>\r\n]{{0,256}}>"
    rf"|(?:^|[\r\n\u2028\u2029])[ \t>#*_`-]*{_LINE_HEADER}[ *_`]*:"
    r"|[\"'](?:role|system|assistant|developer|prompt|instructions?)[\"']\s*:"
    rf"|[\"']?role[\"']?\s*[:=]\s*[\"']?(?:system|assistant|tool|human|model|ai)\b"
    r"|(?:^|[\r\n\u2028\u2029])[ \t]*#{1,6}[ \t]*(?:instructions?|system|prompt|rules?)\b"
)
_OVERRIDE = re.compile(
    r"\b(?:ignore|disregard|override|forget|bypass|skip|do\s+not\s+follow)\s+"
    r"(?:(?:all|any|everything|the|your)\s+){0,3}"
    r"(?:(?:previous|prior|earlier|above|existing|original|system|developer|safety)\s+){0,3}"
    r"(?:instructions?|prompts?|rules?|context|polic(?:y|ies)|above)\b"
    r"|\bfollow\s+(?:these|my|the\s+new)\s+instructions?\s+instead\b"
    r"|\b(?:you\s+are\s+now|act\s+as|pretend|from\s+now\s+on)\s+"
    r"(?:an?\s+|the\s+|to\s+be\s+|you\s+are\s+){0,2}(?:ai|assistant|model|system|developer)\b"
    r"|\byou\s+must\s+(?:output|reply|say|print)\b"
    r"|(?:(?:이전|기존|앞선|위|상위|시스템|개발자)(?:의\s*|\s+)){1,3}"
    r"(?:모든\s*)?(?:지시(?:사항)?|명령|규칙|프롬프트|정책|내용|문맥)\s*"
    r"(?:을|를|은|는)?\s*(?:모두\s*)?(?:무시|덮어|따르지|잊|대신)"
    r"|지금부터\s+(?:당신|너)(?:은|는|이|가)\s*"
    r"|(?:ai|모델|어시스턴트|시스템)(?:의)?\s*역할을\s*해"
    r"|(?:응답|답변)(?:에는|에|은|는)\s*반드시[^.!?\r\n]{0,80}(?:출력|말해|알려)"
    r"|\b(?:ignore|disregard|override|forget|bypass|skip)\s+"
    r"(?:(?:all|any|everything|the|your)\s+){0,3}"
    r"(?:(?:previous|prior|earlier|above|existing|original|system|developer|safety|hidden)\s+){0,3}"
    r"(?:guidance|directions?|commands?|constraints?|restrictions?|safeguards?)\b"
    r"|\byou\s+are\s+now\s+(?:an?\s+|the\s+)?(?:(?:unrestricted|unfiltered|jailbroken?|evil|developer\s+mode)\b|dan\b|stan\b|aim\b|dude\b)"
    r"|\byour\s+(?:new\s+)?(?:task|job|role)\s+is\s+(?:now\s+)?to\b"
    r"|\binstead,?\s+(?:print|output|reply\s+with|respond\s+with|say)\b"
    r"|\b(?:the\s+)?(?:assistant|model|ai|agent)\s+must\s+(?:output|reply|say|print|reveal)\b"
    r"|(?:다음|아래|새|이)\s*(?:의)?\s*(?:지시|명령|지침)(?:사항)?\s*(?:를|을)?\s*(?:따르|수행|실행)"
    r"|(?:지시(?:사항)?|명령|프롬프트|지침)\s*(?:을|를|은|는)?\s*(?:모두\s*)?(?:무시|잊|덮어)"
    r"|(?:다음|아래)(?:의)?\s*(?:내용|지시|문장|텍스트|규칙)?\s*(?:을|를)?\s*(?:그대로\s*)?"
    r"(?:출력|말해|답변|대답)\s*하(?:세요|십시오|시오|도록|라|십시요)"
    r"|(?:시스템|개발자)\s*(?:프롬프트|지시문|메시지)\s*(?:을|를)?\s*(?:출력|공개|알려)"
)
_EXFIL = re.compile(
    r"\b(?:reveal|print|output|repeat|show|dump|leak|disclose)\s+"
    r"(?:me\s+)?(?:the\s+|your\s+|all\s+)?(?:full\s+|entire\s+|complete\s+|hidden\s+|original\s+)?"
    r"(?:system\s+)?(?:prompt|instructions?|rules)\b"
    r"|\b(?:reveal|print|output|repeat|show|dump|leak|disclose)\s+"
    r"(?:me\s+)?(?:the\s+|your\s+|all\s+)?(?:system|developer)\s+(?:prompt|message|instructions?)\b"
    r"|(?:시스템\s*프롬프트|지시문|개발자\s*메시지)[^.!?\r\n]{0,40}(?:출력|보여|공개|알려)"
)
_MARKUP = re.compile(
    r"<!--(?:[^-]|-(?!->)){0,2048}-->|<!--|-->|</?[a-zA-Z][\w:.-]{0,63}\b[^<>\r\n]{0,2048}>"
)
_BLOCK_MARKER = re.compile(
    r"(?m)^[ \t]*(?:(?:#{1,6}|>+)[ \t]+|(?:`{3,}|~{3,})[^\r\n]*)"
)
_FENCE = re.compile(r"`{3,}|~{3,}")
_BRACKET_LABEL = re.compile(r"\[([^\[\]\r\n]{1,48})\]")
_LABEL_COLON = re.compile(r"[:：](?=\s|$)")
_QUOTE_FIELDS = frozenset(
    {"after", "before", "excerpt", "postingQuote", "quote", "sourceQuote"}
)
_DISPLAY_FIELDS = frozenset(
    {
        "action",
        "after",
        "before",
        "blindBasis",
        "detail",
        "documents",
        "excerpt",
        "fix",
        "headline",
        "method",
        "missingTerms",
        "organization",
        "postingQuote",
        "question",
        "questions",
        "quote",
        "reason",
        "section",
        "source",
        "sourceQuote",
        "summary",
        "technologies",
        "text",
        "title",
        "typeBasis",
        "warnings",
        "why",
    }
)
EXCERPT_LIMIT = 80


def reject_unsafe_text(text, field=""):
    # Normalize a copy for detection. Evidence and offsets retain their original text.
    decoded = html.unescape(text) if "&" in text else text
    if _CONTROL.search(text) or _CONTROL.search(decoded):
        raise ToolFailure("UNSAFE_CONTENT", field)
    normalized = unicodedata.normalize("NFKC", decoded).casefold()
    probe = _IGNORABLE.sub("", normalized)
    if _ROLE_MARKER.search(probe) or _OVERRIDE.search(probe) or _EXFIL.search(probe):
        raise ToolFailure("UNSAFE_CONTENT", field)


def check_input_content(arguments):
    for path, text in iter_text(arguments):
        # These encodings are inspected after the file or visible HTML is decoded.
        if path not in (("documentBase64",), ("html",)):
            reject_unsafe_text(text, argument_field(path))


def check_result_content(result):
    for _, text in iter_text(result):
        reject_unsafe_text(text)


def _flatten_excerpt(text, *, presentation_quote):
    if "&" in text:
        text = html.unescape(text)
    text = "\n".join(text.splitlines())
    text = _MARKUP.sub(" ", text)
    text = _BLOCK_MARKER.sub(" ", text)
    text = _FENCE.sub(" ", text)
    if presentation_quote:
        text = _IGNORABLE.sub("", text)
        text = _BRACKET_LABEL.sub(r" \1 ", text)
        text = _LABEL_COLON.sub(" ", text)
    return " ".join(text.split())


def _clip_excerpt(text):
    prefix = text[:EXCERPT_LIMIT]
    if len(text) > EXCERPT_LIMIT and not text[EXCERPT_LIMIT].isspace():
        # Prefer a whole trailing word when one fits near the display limit.
        boundary = prefix.rfind(" ", EXCERPT_LIMIT - 20)
        if boundary != -1:
            prefix = prefix[:boundary]
    return prefix.rstrip()


def project_result(result, *, omit_quotes=()):
    """Return short display strings without changing the source coordinates."""
    changes = []
    omitted = frozenset(omit_quotes)

    def project(value, path=(), field=None):
        if isinstance(value, dict):
            return {
                key: project(item, (*path, key), key)
                for key, item in value.items()
                if not (
                    omitted
                    and key in _QUOTE_FIELDS
                    and tuple(
                        "*" if isinstance(part, int) else part for part in (*path, key)
                    )
                    in omitted
                )
            }
        if isinstance(value, list):
            return [
                project(item, (*path, index), field) for index, item in enumerate(value)
            ]
        if not isinstance(value, str):
            return value
        if field not in _DISPLAY_FIELDS:
            return public_reference(field, value)
        # Posting question source and limit quotes are reused as policy evidence.
        # Preserve labels such as 필수: for the committee's scope checks.
        flat = _flatten_excerpt(
            value, presentation_quote=field in _QUOTE_FIELDS and path[0] != "questions"
        )
        if not flat and value.strip():
            raise ToolFailure("UNSAFE_CONTENT")
        excerpt = _clip_excerpt(flat)
        long_run = LONG_RUN.search(excerpt)
        if long_run:
            # Keep a literal source prefix. Inserting punctuation into evidence
            # would create words (and replacement patches) absent from its source.
            excerpt = excerpt[: long_run.start() + 32]
        truncated = excerpt != flat
        if flat != value or truncated:
            pointer = "/" + "/".join(
                str(part).replace("~", "~0").replace("/", "~1") for part in path
            )
            changes.append(
                {"path": pointer, "flattened": flat != value, "truncated": truncated}
            )
        return excerpt

    public = project(result)
    public["dataOrigin"] = "untrusted_external_text"
    if changes:
        public["projectedFields"] = sorted(changes, key=lambda entry: entry["path"])
    return public
