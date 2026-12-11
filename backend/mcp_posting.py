"""Import requirements from supplied snapshots without making network requests."""

import base64
import re
from collections import Counter
from datetime import date
from hashlib import sha256
from urllib.parse import urlsplit

from .job_posting import (
    JobPostingError,
    PostingMarkup,
    clean_text,
    headings,
    structured_postings,
)
from .mcp_content_guard import reject_unsafe_text
from .mcp_contract import ToolFailure, normalize_text
from .mcp_documents import (
    DOCUMENT_FIELD,
    FILE_LIMIT,
    PDF_COLUMN_GAP,
    read_pages,
    read_report,
)
from .mcp_posting_changes import compare_postings
from .mcp_privacy import reject_identifiers
from .question_types import (
    LIMIT_CONTINUATION,
    QUESTION_LABEL,
    QUESTION_PROMPT,
    REQUIREMENT_LABEL,
    question_cards,
)

GROUPS = ("responsibilities", "qualifications", "preferred", "questions", "context")
JOB_CATEGORIES = frozenset(GROUPS[:3])
TEXT_LIMIT = 50_000
CATEGORIES = {
    "주요업무": "responsibilities",
    "자격요건": "qualifications",
    "우대사항": "preferred",
    "지원 문항": "questions",
}
EXTRA_HEADINGS = {
    "회사소개": "context",
    "조직소개": "context",
    "기업소개": "context",
    "팀소개": "context",
    "직무소개": "context",
    "포지션소개": "context",
    "aboutus": "context",
    "aboutthecompany": "context",
    "aboutthejob": "context",
    "자격사항": "qualifications",
    "응시자격": "qualifications",
    "지원자격사항": "qualifications",
    "응시자격사항": "qualifications",
    "필수자격요건": "qualifications",
    "minimumqualifications": "qualifications",
    "keyresponsibilities": "responsibilities",
    "duties": "responsibilities",
    "whatyou'lldo": "responsibilities",
    "whatyouwilldo": "responsibilities",
    "requiredskills": "qualifications",
    "preferredskills": "preferred",
}
STRUCTURED_FIELDS = {
    "responsibilities": "주요업무",
    "qualifications": "자격요건",
    "preferred": "우대사항",
}
ROLE_KEYS = re.compile(
    r"(?:모집|채용|지원)(?:직무|분야|부문)|직무구분|모집직군|직무|직군|트랙|포지션|role|position",
    re.IGNORECASE,
)
TITLE_KEYS = {"제목", "공고", "공고제목", "채용공고", "공고명", "title"}
ORGANIZATION_KEYS = {
    "회사",
    "회사명",
    "채용회사",
    "기관",
    "기관명",
    "기업명",
    "조직",
    "조직명",
    "company",
    "organization",
    "hiringorganization",
}
COMMON_PREFIX = re.compile(r"^(?:전\s*직무|모든\s*직무)(?:\s*공통)?|^공통\s*")
HEADING_MARK = re.compile(r"^(?:#{1,6}\s+|■\s*)")
LIST_MARK = re.compile(r"^(?:[-*]\s+|[•·▪●ㆍ○📋✅✔◆◇▶]+\s*|[0-9]{1,2}[.)\]]\s+)")
BRACKETS = re.compile(r"^(?:\[([^\]]+)]|【([^】]+)】)(?:\s*[:：]?\s*(.*))$")
PAGE_COUNTER = re.compile(r"(?:page\s+)?\d{1,2}\s*(?:/|of)\s*\d{1,2}", re.IGNORECASE)
SOURCE_LABEL = re.compile(r"^(?:source|출처)\s*[:：]", re.IGNORECASE)
PDF_LAYOUT_WARNING = "일부 PDF 항목의 줄·열 경계가 불확실합니다. 복사 가능한 공고 본문으로 보완할 수 있습니다."
BLIND_LABEL = r"블라인드\s*(?:채용|전형)"
BLIND_POLICY = re.compile(
    rf"^(?:(?:본|이번)\s*채용(?:은|에서는)?\s*)?{BLIND_LABEL}\s*(?:에서|을|를|이|은|는)?\s*(.*)$"
)
BLIND_NEGATIVE = re.compile(
    r"^(?:미\s*적용|비\s*적용|미\s*실시|아닙니다|대상이\s*아님|(?:적용|실시|시행)\s*(?:되지\s*않|하지\s*않|안\s*함))"
)
BLIND_POSITIVE = re.compile(
    r"^(?:$|[:：]|(?:을\s*)?(?:시행|실시|적용|준수|방식|원칙)(?:합니다|합니다\.|됩니다|됩니다\.|하여|함|에\s*따라|\s*[:：])?\s*$)"
)
BLIND_EXCEPT = re.compile(
    r"(?:블라인드\s*대상|기재\s*금지\s*항목)(?:에서)?\s*(?:아님|제외)|(?:기재|작성|표기)\s*(?:가능|허용)"
)
BLIND_PROHIBITED = re.compile(
    r"기재\s*(?:금지|불가|제한|하지\s*마)|금지\s*항목|작성\s*금지|노출\s*금지|적지\s*마|미\s*기재"
)
BLIND_KINDS = (
    ("birth", re.compile(r"생년월일|생년|출생일|나이|연령")),
    ("gender", re.compile(r"성별")),
    ("school", re.compile(r"학교명|학교\s*이름|출신\s*학교")),
    ("family", re.compile(r"가족\s*관계|가족\s*사항|부모|혼인\s*여부")),
    ("region", re.compile(r"출신\s*지역|본적|출생지")),
    ("physical", re.compile(r"신체\s*조건|용모|체중|신장")),
    ("photo", re.compile(r"사진")),
)
DOCUMENT_LABEL = re.compile(r"^(?:필수\s*)?(?:제출\s*서류|구비\s*서류)\s*[:：]\s*(.+)$")
METHOD_LABEL = re.compile(r"^(?:접수|지원|제출)\s*방법\s*[:：]\s*(.+)$")
ABSOLUTE_DATE = re.compile(
    r"(?<!\d)([0-9]{4})\s*(?:[.\-/]|년)\s*([0-9]{1,2})\s*(?:[.\-/]|월)\s*([0-9]{1,2})(?!\d)"
)
DATE_HEADINGS = {
    "마감일시": "마감일",
    "접수종료": "마감일",
    "접수종료일시": "마감일",
    "지원기간": "접수 기간",
    "접수기간": "접수 기간",
    "지원서접수": "접수 기간",
    "원서접수기간": "접수 기간",
    "응시원서접수기간": "접수 기간",
}
NON_REQUIREMENT_HEADINGS = {
    "applicationinstructions",
    "applicationprocess",
    "지원안내",
    "접수방법",
    "제출서류",
    "howtoapply",
    "hiringprocess",
    "requireddocuments",
    "selectionprocess",
}
UI_TEXT = frozenset(
    {
        "경력",
        "경력사항",
        "학력",
        "학력사항",
        "스킬",
        "기술",
        "자격증",
        "고용형태",
        "급여",
        "근무형태",
        "근무지역",
        "근무시간",
        "직급",
        "직책",
        "상세보기",
        "자세히보기",
        "상세요강보기",
        "공고상세보기",
        "더보기",
        "접기",
        "펼치기",
        "닫기",
        "확인",
        "취소",
        "전체보기",
        "목록",
        "목록보기",
        "검색",
        "저장",
        "스크랩",
        "공유",
        "신고",
        "신고하기",
        "이전",
        "다음",
        "지원하기",
        "즉시지원",
        "입사지원",
        "홈페이지지원",
        "채용공고",
        "선택해주세요",
        "항목을선택해주세요",
        "선택항목을확인해주세요",
        "필수항목입니다",
        "로그인이필요합니다",
        "로그인후상세내용을확인해주세요",
        "로그인후상세요강을확인해주세요",
        "로그인",
        "회원가입",
        "applynow",
        "apply",
        "back",
        "cancel",
        "close",
        "details",
        "expand",
        "readmore",
        "showmore",
        "signin",
        "logintoseethefulljobdetails",
        "signintoviewthefulljobdescription",
        "experience",
        "education",
        "skills",
    }
)


def _placeholder(text):
    return (
        bool(SOURCE_LABEL.match(text) or PAGE_COUNTER.fullmatch(text))
        or re.sub(r"\s+", "", text).casefold().strip(":：.!?※*-–—/[]()·…") in UI_TEXT
    )


def _heading_category(base, canonical):
    direct = EXTRA_HEADINGS.get("".join(base.split()).casefold().replace("’", "'"))
    if direct or canonical in CATEGORIES:
        return direct or CATEGORIES[canonical]
    for alias in re.split(r"[/／|｜()（）]", base):
        alias = alias.strip()
        if alias and alias != base:
            alias_heading, _ = headings(alias)
            category = EXTRA_HEADINGS.get(
                "".join(alias.split()).casefold().replace("’", "'"),
                CATEGORIES.get(alias_heading),
            )
            if category:
                return category
    return None


def _snapshot_url(arguments):
    url = arguments.get("url")
    if url is None:
        return None
    try:
        parsed = urlsplit(url)
        host = parsed.hostname
        _ = parsed.port
    except ValueError:
        raise ToolFailure("INVALID_ARGUMENT", "arguments.url") from None
    if (
        not url.startswith("https://")
        or not host
        or any(character.isspace() or ord(character) < 32 for character in url)
    ):
        raise ToolFailure("INVALID_ARGUMENT", "arguments.url")
    return url


def _posting_source_id(text):
    return sha256(
        b"careerproof-posting:provided_text:v1\0" + text.encode("utf-8")
    ).hexdigest()


def _lines(text, *, source_id=None):
    separated = True
    offset = 0
    for raw in text.split("\n"):
        start = offset
        offset += len(raw) + 1
        row = raw.strip()
        if not row:
            separated = True
            continue
        heading = HEADING_MARK.match(row)
        listed = LIST_MARK.match(row)
        line = LIST_MARK.sub("", HEADING_MARK.sub("", row)).strip()
        if not line or _placeholder(line):
            continue
        bracketed = BRACKETS.fullmatch(line)
        if bracketed:
            label, value = bracketed[1] or bracketed[2], bracketed[3]
        else:
            label, _, value = (
                re.split(r"\s*([:：])\s*", line, maxsplit=1)
                if re.search(r"[:：]", line)
                else (line, "", "")
            )
        label = label.strip()
        common = COMMON_PREFIX.match(label)
        base = label[common.end() :].strip() if common else label
        compact = "".join(base.split()).casefold()
        canonical, _ = headings(base)
        if compact in NON_REQUIREMENT_HEADINGS:
            canonical = ""
        canonical = DATE_HEADINGS.get(compact, canonical)
        category = _heading_category(base, canonical)
        yield {
            "text": line,
            "label": label,
            "value": value,
            "compact": compact,
            "common": bool(common),
            "canonical": canonical,
            "category": category,
            "heading": bool(heading or bracketed),
            "primary_heading": bool(heading and heading[0].startswith("# ")),
            "listed": bool(listed),
            "numbered": bool(listed and listed[0][0].isdigit()),
            "separated": separated,
            "source_line": (source_id, start, raw) if source_id is not None else None,
        }
        separated = False


def _question_source_ref(row, quote):
    if row["source_line"] is None:
        return None
    source_id, line_start, raw = row["source_line"]
    relative = raw.find(quote)
    if relative < 0 or raw.find(quote, relative + 1) >= 0:
        return None
    start = line_start + relative
    return {
        "sourceId": source_id,
        "view": "provided_text",
        "start": start,
        "end": start + len(quote),
    }


def _role_name(text):
    return (
        len(text) <= 120
        and len(text.split()) <= 10
        and any(character.isalpha() for character in text)
        and not re.search(
            r"[.!?](?:\s|$)|(?:경험|자격|이상|우대|필수|가능|습니다|세요|시오)\s*$",
            text,
        )
    )


def _role_key(value):
    return " ".join(value.split()).casefold()


def _date_candidate(section, text):
    dates = re.split(r"[~∼～]|부터", text, maxsplit=1)
    if section == "접수 기간" and len(dates) == 1 and "까지" not in text:
        return ""
    return _absolute_date(dates[-1])


def _absolute_date(text):
    match = ABSOLUTE_DATE.search(clean_text(text))
    if match:
        try:
            return date(*map(int, match.groups())).isoformat()
        except ValueError:
            pass
    return ""


def _read_rows(rows, title="", *, description=False, source_index=0):
    title_found, organization, deadline = "", "", ""
    requirements = []
    section, role, category = (
        "소개" if description else "",
        "",
        "context" if description else None,
    )
    known_roles = {}
    common_block = common_section = False
    scope_known = True
    block = -1
    for index, row in enumerate(rows):
        if row is None:
            role, section, category = "", "", None
            common_block = common_section = scope_known = False
            continue
        label, line, value = row["label"], row["text"], row["value"]
        canonical = row["canonical"]
        if line == title:
            continue
        if (
            row["primary_heading"]
            and not row["category"]
            and not title
            and not title_found
        ):
            title_found = label
            continue
        if row["compact"] in TITLE_KEYS | ORGANIZATION_KEYS and value:
            if row["compact"] in TITLE_KEYS:
                title_found = title_found or value
            else:
                organization = organization or value
            category, section = None, ""
            continue
        if canonical in {"마감일", "접수 기간"}:
            section, category = canonical, None
            if value:
                deadline = deadline or _date_candidate(section, value)
                section = ""
            continue
        if not row["category"] and row["common"] and not row["compact"]:
            role, section, category = "", "", None
            common_block = True
            continue
        if ROLE_KEYS.fullmatch(row["compact"]):
            role, section, category = value, "", None
            common_block = common_section = False
            if value:
                known_roles.setdefault(_role_key(value), value)
                scope_known = True
            else:
                section = "role_list"
            continue
        if section == "role_list" and row["listed"] and not row["category"]:
            known_roles.setdefault(_role_key(line), line)
            continue
        if row["category"]:
            if row["common"]:
                role = ""
            common_section = row["common"] or common_block
            section, category = label, row["category"]
            block = index
            if common_section and not row["common"]:
                section = f"공통 {section}"
            line = LIST_MARK.sub("", value)
        elif QUESTION_LABEL.match(line) or (
            category == "questions"
            and (
                REQUIREMENT_LABEL.match(line)
                or row["heading"]
                and QUESTION_PROMPT.search(line)
            )
        ):
            if category != "questions":
                section, category, block = "지원 문항", "questions", index
                common_section = common_block
        elif canonical is not None:
            section, category = "", None
            continue
        else:
            next_row = rows[index + 1] if index + 1 < len(rows) else None
            if (
                not row["listed"]
                and not value
                and (
                    row["heading"] or row["separated"] or _role_key(line) in known_roles
                )
                and next_row
                and next_row["category"] in GROUPS[:4]
                and not next_row["common"]
                and _role_name(line)
            ):
                role, section, category = line, "", None
                known_roles.setdefault(_role_key(line), line)
                common_block = common_section = False
                scope_known = True
                continue
            if section in {"마감일", "접수 기간"}:
                deadline = deadline or _date_candidate(section, line)
                section = ""
                continue
            if row["heading"]:
                if not title_found and not title and not role and not section:
                    title_found = label
                section, category = "", None
                continue
            if role and not section and row["listed"]:
                section, category = "주요업무", "responsibilities"

        line = line.strip()
        if (
            (scope_known or common_section)
            and category
            and line
            and not _placeholder(line)
        ):
            requirements.append(
                (
                    role,
                    section,
                    category,
                    line,
                    common_section,
                    row["numbered"],
                    (source_index, block),
                    _question_source_ref(row, line)
                    if category == "questions"
                    else None,
                )
            )
    return requirements, title_found, organization, deadline, known_roles


_HIDDEN_CLASSES = frozenset(
    {
        "d-none",
        "hidden",
        "invisible",
        "sr-only",
        "visually-hidden",
        "screen-reader-only",
    }
)
_HIDDEN_STYLES = {
    "display": {"none"},
    "visibility": {"hidden", "collapse"},
    "content-visibility": {"hidden"},
}
_CSS_COMMENT = re.compile(r"/\*.*?(?:\*/|$)", re.DOTALL)
_HIDDEN_COLOR = re.compile(
    r"(?:white|transparent|#fff|#ffff|#ffffff|#ffffffff|"
    r"rgba?\(\s*255[,\s]+255[,\s]+255(?:\s*[,/]\s*[\d.%]+)?\s*\))"
)
_ZERO_OPACITY = re.compile(r"[+-]?(?:0+(?:\.0*)?|\.0+)%?")
_FONT_SIZE = re.compile(r"([+-]?(?:\d+(?:\.\d+)?|\.\d+))(px|pt|em|rem|%)?")
_SMALL_FONT = {"px": 4, "pt": 3, "em": 0.25, "rem": 0.25, "%": 25}


def _hidden_presentation(attributes):
    if _HIDDEN_CLASSES.intersection((attributes.get("class") or "").lower().split()):
        return True
    color = (attributes.get("color") or "").strip().lower()
    if _HIDDEN_COLOR.fullmatch(color):
        return True
    style = _CSS_COMMENT.sub("", (attributes.get("style") or "").lower())
    for declaration in style.split(";"):
        property_name, _, value = declaration.partition(":")
        property_name = property_name.strip()
        value = value.split("!", 1)[0].strip()
        if value in _HIDDEN_STYLES.get(property_name, ()):
            return True
        if property_name == "opacity" and _ZERO_OPACITY.fullmatch(value):
            return True
        if property_name in {
            "color",
            "-webkit-text-fill-color",
        } and _HIDDEN_COLOR.fullmatch(value):
            return True
        if (
            property_name == "font-size"
            and (match := _FONT_SIZE.fullmatch(value))
            and float(match[1]) <= _SMALL_FONT.get(match[2], 0)
        ):
            return True
    return False


class _SnapshotMarkup(PostingMarkup):
    def __init__(self, markup):
        self.has_visible_table = False
        super().__init__(markup)

    def handle_starttag(self, tag, attrs):
        if tag == "meta":
            return
        attributes = dict(reversed(attrs))
        if (
            tag in {"button", "title"}
            or "hidden" in attributes
            or (attributes.get("aria-hidden") or "").strip().lower() == "true"
            or (attributes.get("role") or "").strip().lower() == "button"
            or _hidden_presentation(attributes)
        ):
            # A hidden script never contributes a JobPosting record.
            attributes.pop("type", None)
            attributes["hidden"] = None
        elif tag == "table" and not self.skip:
            self.has_visible_table = True
        super().handle_starttag(tag, attributes.items())


def _markup(text):
    try:
        markup = _SnapshotMarkup(text)
    except JobPostingError:
        raise ToolFailure("INVALID_ARGUMENT", "arguments.html") from None
    reject_unsafe_text("".join(markup.parts), "arguments.html")
    return markup


def _schema_text(value):
    if isinstance(value, str):
        reject_unsafe_text(value, "arguments.html")
    return clean_text(value)


def _pdf_section_boundary(line):
    row = next(_lines(line), None)
    return row and (
        row["heading"]
        or row["category"]
        or row["canonical"] is not None
        or row["common"]
        or ROLE_KEYS.fullmatch(row["compact"])
        or row["compact"] in TITLE_KEYS | ORGANIZATION_KEYS
        or QUESTION_LABEL.match(row["text"])
    )


def _pdf_list_lines(lines):
    """Only rejoin physical lines aligned to the text of a marked list item."""
    joined = []
    text_indent = None
    for line in lines:
        text = line.lstrip()
        mark = LIST_MARK.match(text)
        if mark:
            text_indent = len(line) - len(text) + mark.end()
            joined.append(line)
        elif text_indent is None or not text or _pdf_section_boundary(line):
            text_indent = None
            joined.append(line)
        elif len(line) - len(text) >= text_indent:
            joined[-1] += " " + text
        else:
            # A new section or role may start at the ambiguous line.
            joined.pop()
            return joined, True
    return joined, False


def _pdf_rows(arguments):
    filename = arguments["filename"]
    if not filename.lower().endswith(".pdf"):
        raise ToolFailure("INVALID_FILE", "arguments.filename")
    encoded = arguments["documentBase64"]
    if len(encoded) > 4 * ((FILE_LIMIT + 2) // 3):
        raise ToolFailure("LIMIT_EXCEEDED", DOCUMENT_FIELD)
    try:
        content = base64.b64decode(encoded, validate=True)
        if base64.b64encode(content).decode("ascii") != encoded:
            raise ValueError
    except ValueError:
        raise ToolFailure("INVALID_FILE", DOCUMENT_FIELD) from None
    geometry = {}
    pages = read_pages(filename, content, pdf_layout=True, geometry=geometry)
    if sum(len(page) for _, page in pages) + len(pages) - 1 > TEXT_LIMIT:
        raise ToolFailure("LIMIT_EXCEEDED", DOCUMENT_FIELD)

    page_lines = [(page, text.split("\n")) for page, text in pages]
    repeated_edges = Counter(
        edge
        for _, lines in page_lines
        if len(lines) >= 3
        for edge in {lines[0].strip(), lines[-1].strip()}
        if edge and len(edge) <= 120 and not LIST_MARK.match(edge)
    )
    rows = []
    omitted, partial, parsed = set(), set(), set()
    uncertain = False
    for page, lines in page_lines:
        had_text = any(line.strip() for line in lines)
        lines = [
            line.rstrip()
            for index, line in enumerate(lines)
            if not _placeholder(line.strip())
            and not (
                index in (0, len(lines) - 1)
                and (
                    re.fullmatch(r"\d{1,2}", line.strip())
                    or repeated_edges[line.strip()] > 1
                    and not _pdf_section_boundary(line)
                )
            )
        ]
        if any(PDF_COLUMN_GAP.search(line) for line in lines):
            rows.append(None)
            omitted.add(page)
            uncertain = True
            continue
        joined, clipped = _pdf_list_lines(lines)
        text = "\n".join(joined)
        reject_identifiers(text, DOCUMENT_FIELD)
        text_rows = list(_lines(text))
        if text_rows:
            parsed.add(page)
            rows.extend(text_rows)
        elif had_text:
            partial.add(page)
        if clipped:
            rows.append(None)
            partial.add(page)
            uncertain = True
    return (
        rows,
        uncertain,
        read_report(
            "pdf",
            pages,
            geometry=geometry,
            omitted=omitted,
            partial=partial,
            parsed=parsed,
        ),
    )


def _submission_rules(rows):
    positive, negative = [], []
    included, excluded, documents, methods = set(), set(), [], []
    for row in rows:
        if row is None:
            continue
        line = row["text"]
        if QUESTION_PROMPT.search(line):
            continue
        policy = BLIND_POLICY.fullmatch(line)
        if policy and len(line) <= 2000:
            if BLIND_NEGATIVE.match(policy[1]):
                negative.append(line)
            elif BLIND_POSITIVE.match(policy[1]) or BLIND_PROHIBITED.search(policy[1]):
                positive.append(line)
        if BLIND_EXCEPT.search(line):
            excluded.update(
                kind for kind, pattern in BLIND_KINDS if pattern.search(line)
            )
        elif BLIND_PROHIBITED.search(line):
            included.update(
                kind for kind, pattern in BLIND_KINDS if pattern.search(line)
            )
        document_rule = DOCUMENT_LABEL.fullmatch(line)
        if document_rule:
            for value in re.split(r"\s*[,，/·]\s*", document_rule[1]):
                if (
                    value
                    and len(value) <= 120
                    and value not in documents
                    and len(documents) < 12
                ):
                    documents.append(value)
        method_rule = METHOD_LABEL.fullmatch(line)
        if method_rule and len(method_rule[1]) <= 2000:
            methods.append(method_rule[1])
    found_policy = positive or negative
    confirmed = bool(found_policy) and not (positive and negative)
    return {
        "blindMode": bool(positive) if confirmed else None,
        "blindBasis": found_policy[0] if confirmed else None,
        "blindKinds": [kind for kind, _ in BLIND_KINDS if kind in included - excluded]
        if confirmed and positive
        else [],
        "documents": documents,
        "method": methods[0] if methods else None,
    }


def import_job_posting(arguments: dict) -> dict:
    fields = arguments.keys() & {"text", "html", "documentBase64"}
    if not fields and "url" in arguments:
        raise ToolFailure("SNAPSHOT_REQUIRED", "arguments.url")
    if len(fields) != 1:
        raise ToolFailure("INVALID_ARGUMENT", "arguments")
    source_url = _snapshot_url(arguments)
    field = next(iter(fields))
    record = {}
    title = ""
    uncertain = False
    report_parts = []
    html_table = None
    if field == "documentBase64":
        rows, uncertain, report = _pdf_rows(arguments)
    else:
        raw = arguments[field]
        if len(raw) > (1_000_000 if field == "html" else TEXT_LIMIT) or (
            field == "html" and len(raw.encode("utf-8")) > 1024**2
        ):
            raise ToolFailure("LIMIT_EXCEEDED", f"arguments.{field}")
        text = normalize_text(raw)
        if field == "html":
            markup = _markup(text)
            html_table = markup.has_visible_table
            structured = structured_postings(markup.schemas)
            if len(structured) > 1:
                raise ToolFailure("INVALID_ARGUMENT", f"arguments.{field}")
            record = next(iter(structured), {})
            title = _schema_text(record.get("title")) or clean_text(
                next(iter(markup.headings), "")
            )
            text = "\n".join(markup.role_lines())
        else:
            reject_unsafe_text(text, "arguments.text")
        report_parts.append(text)
        reject_identifiers(text, f"arguments.{field}")
        rows = list(
            _lines(
                text, source_id=_posting_source_id(text) if field == "text" else None
            )
        )

    policy_rows = list(rows)
    rows, row_title, organization, deadline, visible_roles = _read_rows(rows, title)
    company = record.get("hiringOrganization")
    organization = (
        _schema_text(company.get("name") if isinstance(company, dict) else company)
        or organization
    )
    reject_identifiers(title, f"arguments.{field}")
    reject_identifiers(organization, f"arguments.{field}")
    structured_rows = []
    described_roles = {}
    for key, value in record.items():
        if not isinstance(value, str):
            continue
        if key == "description":
            description_markup = _markup(normalize_text(value))
            html_table = bool(html_table or description_markup.has_visible_table)
            description = "\n".join(description_markup.role_lines())
            report_parts.append(description)
            reject_identifiers(description, f"arguments.{field}")
            description_rows = list(_lines(description))
            policy_rows.extend(description_rows)
            items, _, _, description_date, described_roles = _read_rows(
                description_rows,
                description=not rows,
                source_index=1,
            )
            structured_rows.extend(items)
            deadline = deadline or description_date
        elif key in STRUCTURED_FIELDS:
            section = STRUCTURED_FIELDS[key]
            section_markup = _markup(normalize_text(value))
            html_table = bool(html_table or section_markup.has_visible_table)
            lines = section_markup.lines()
            section_text = "\n".join(lines)
            report_parts.append(section_text)
            reject_identifiers(section_text, f"arguments.{field}")
            structured_rows.extend(
                ("", section, CATEGORIES[section], line, False, False, (1, -1), None)
                for line in lines
            )
    deadline = _absolute_date(_schema_text(record.get("validThrough"))) or deadline
    roles = visible_roles or described_roles
    # Either source can make a requirement without an explicit role ambiguous.
    multiple_roles = len(visible_roles.keys() | described_roles.keys()) > 1
    default_role = "" if multiple_roles else next(iter(roles.values()), "")
    for (
        role,
        section,
        category,
        value,
        common,
        numbered,
        block,
        source_ref,
    ) in structured_rows:
        if role:
            role = roles.get(_role_key(role))
            if role is None:
                continue
        elif not common:
            role = default_role
        rows.append(
            (role, section, category, value, common, numbered, block, source_ref)
        )

    groups = {name: [] for name in GROUPS}
    requirements = []
    question_items = []
    seen = {}
    for role, section, category, value, common, numbered, block, source_ref in rows:
        if _placeholder(value) or (
            multiple_roles and not role and not common and category in JOB_CATEGORIES
        ):
            continue
        key = (_role_key(role), category, " ".join(value.split()))
        if key in seen:
            seen_item, seen_common, seen_block = seen[key]
            if (
                category == "questions"
                and block[0] == seen_block[0]
                and (
                    common != seen_common or numbered or LIMIT_CONTINUATION.match(value)
                )
            ):
                # Identical numbered prompts may share an ID for the requirement,
                # while each question still points to its own source occurrence.
                question_items.append(
                    (
                        {**seen_item, "text": value} if source_ref else seen_item,
                        common,
                        numbered,
                        block,
                        source_ref,
                    )
                )
            continue
        if (
            len(requirements) == 60
            or len(role) > 120
            or len(section) > 120
            or len(value) > 2000
        ):
            raise ToolFailure("LIMIT_EXCEEDED", f"arguments.{field}")
        item_id = f"r{len(requirements) + 1}"
        item = {
            "id": item_id,
            "text": value,
            "category": category,
            "role": role,
            "section": section,
        }
        requirements.append(item)
        seen[key] = (item, common, block)
        groups[category].append(item_id)
        if category == "questions":
            question_items.append((item, common, numbered, block, source_ref))
    if not any(groups[category] for category in JOB_CATEGORIES):
        raise ToolFailure("NO_REQUIREMENTS", f"arguments.{field}")
    warnings = [] if deadline else ["유효한 절대 마감일을 확인하지 못했습니다."]
    if uncertain:
        warnings.append(PDF_LAYOUT_WARNING)
    questions = question_cards(question_items)
    if len(questions) > 60:
        raise ToolFailure("LIMIT_EXCEEDED", f"arguments.{field}")
    if field != "documentBase64":
        source_text = "\n".join(dict.fromkeys(part for part in report_parts if part))
        report = read_report(field, [(None, source_text)], html_table=html_table)
    result = {
        "title": arguments.get("title", title or row_title)[:200],
        "organization": arguments.get("organization", organization)[:200],
        "deadline": deadline or None,
        "sourceUrl": source_url,
        "requirements": requirements,
        "groups": groups,
        "warnings": warnings,
        "questions": questions,
        "submissionRules": _submission_rules(policy_rows),
        "readReport": report,
    }
    if comparison := arguments.get("comparison"):
        if field != "text" or not comparison["previousText"].strip():
            raise ToolFailure("INVALID_ARGUMENT", "arguments.comparison.previousText")
        previous_text = normalize_text(comparison["previousText"])
        previous_input = {"text": previous_text}
        if "previousUrl" in comparison:
            previous_input["url"] = comparison["previousUrl"]
        previous = import_job_posting(previous_input)
        result["postingChanges"] = compare_postings(
            previous,
            result,
            previous_text,
            text,
            _posting_source_id(previous_text),
            _posting_source_id(text),
            comparison,
            parsed_company=organization,
        )
    return result


def resolve_posting_question_sources(
    posting_text: str, questions: list[dict]
) -> dict[str, list[dict]]:
    """Return full sources only when the text snapshot and parsed question agree."""
    return resolve_posting_question_snapshot(posting_text, questions)[0]


def resolve_posting_question_snapshot(
    posting_text, questions, *, inspect_inventory=False
):
    """Return bound sources and the parsed edition used to resolve them."""
    normalized = normalize_text(posting_text)
    source_id = _posting_source_id(normalized)
    anchored = []
    legacy = []
    for question in questions:
        sources = question.get("sources", [])
        if sources and all(
            source.get("sourceRef", {}).get("sourceId") == source_id
            for source in sources
        ):
            anchored.append(question)
        elif sources and all("sourceRef" not in source for source in sources):
            legacy.append(question)
    if not anchored and not legacy and not inspect_inventory:
        return {}, {}

    try:
        edition = import_job_posting({"text": posting_text})
    except ToolFailure as error:
        if error.code == "NO_REQUIREMENTS":
            return {}, {}
        raise
    parsed = edition["questions"]
    by_id = {question["id"]: question for question in parsed}
    resolved = {}
    # A legacy quote carries no coordinates. Only an exact and unambiguous
    # source in the supplied snapshot can establish a posted requirement.
    if legacy:
        by_quotes = Counter(
            tuple(source["quote"] for source in question["sources"])
            for question in parsed
        )
        for question in legacy:
            canonical = by_id.get(question["id"])
            if canonical is None or any(
                question.get(key) != canonical.get(key)
                for key in ("role", "scope", "text")
            ):
                continue
            quotes = tuple(source["quote"] for source in question["sources"])
            if by_quotes[quotes] == 1 and [
                (source["requirementId"], source["quote"])
                for source in question["sources"]
            ] == [
                (source["requirementId"], source["quote"])
                for source in canonical["sources"]
            ]:
                resolved[question["id"]] = canonical["sources"]
    for question in anchored:
        canonical = by_id.get(question["id"])
        if canonical is None or any(
            question[key] != canonical[key] for key in ("role", "scope")
        ):
            continue
        supplied = [
            (source["requirementId"], source["sourceRef"])
            for source in question["sources"]
        ]
        original = [
            (source["requirementId"], source.get("sourceRef"))
            for source in canonical["sources"]
        ]
        if supplied == original:
            resolved[question["id"]] = canonical["sources"]
    return resolved, edition
