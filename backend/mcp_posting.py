"""Import requirements from supplied snapshots without making network requests."""

import re
from datetime import date
from urllib.parse import urlsplit

from .job_posting import (
    JobPostingError,
    PostingMarkup,
    clean_text,
    headings,
    structured_postings,
)
from .mcp_contract import ToolFailure, normalize_text

GROUPS = ("responsibilities", "qualifications", "preferred", "questions", "context")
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
    "접수방법",
    "제출서류",
    "howtoapply",
    "hiringprocess",
    "requireddocuments",
    "selectionprocess",
}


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


def _lines(text):
    separated = True
    for raw in text.split("\n"):
        row = raw.strip()
        if not row:
            separated = True
            continue
        heading = HEADING_MARK.match(row)
        listed = LIST_MARK.match(row)
        line = LIST_MARK.sub("", HEADING_MARK.sub("", row)).strip()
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
        category = EXTRA_HEADINGS.get(compact, CATEGORIES.get(canonical))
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
            "separated": separated,
        }
        separated = False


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


def _read_rows(rows, title="", *, description=False):
    title_found, organization, deadline = "", "", ""
    requirements = []
    section, role, category = (
        "소개" if description else "",
        "",
        "context" if description else None,
    )
    known_roles = set()
    for index, row in enumerate(rows):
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
            continue
        if ROLE_KEYS.fullmatch(row["compact"]):
            role, section, category = value, "", None
            if not value:
                section = "role_list"
            continue
        if section == "role_list" and row["listed"] and not row["category"]:
            known_roles.add(line)
            continue
        if row["category"]:
            if row["common"]:
                role = ""
            section, category = label, row["category"]
            line = LIST_MARK.sub("", value)
        elif canonical is not None:
            section, category = "", None
            continue
        else:
            next_row = rows[index + 1] if index + 1 < len(rows) else None
            if (
                not row["listed"]
                and not value
                and (row["heading"] or row["separated"] or line in known_roles)
                and next_row
                and next_row["category"] in GROUPS[:4]
                and not next_row["common"]
                and _role_name(line)
            ):
                role, section, category = line, "", None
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
        if category and line:
            requirements.append((role, section, category, line))
    return requirements, title_found, organization, deadline


def _markup(text):
    try:
        return PostingMarkup(text)
    except JobPostingError:
        raise ToolFailure("INVALID_ARGUMENT", "arguments.html") from None


def import_job_posting(arguments: dict) -> dict:
    if "text" not in arguments and "html" not in arguments and "url" in arguments:
        raise ToolFailure("SNAPSHOT_REQUIRED", "arguments.url")
    source_url = _snapshot_url(arguments)
    field = "text" if "text" in arguments else "html"
    raw = arguments[field]
    if len(raw) > (50_000 if field == "text" else 1_000_000) or (
        field == "html" and len(raw.encode("utf-8")) > 1024**2
    ):
        raise ToolFailure("LIMIT_EXCEEDED", f"arguments.{field}")
    text = normalize_text(raw)
    record = {}
    title = ""
    if field == "html":
        markup = _markup(text)
        structured = structured_postings(markup.schemas)
        if len(structured) > 1:
            raise ToolFailure("INVALID_ARGUMENT", f"arguments.{field}")
        record = next(iter(structured), {})
        title = (
            clean_text(record.get("title"))
            or clean_text(next(iter(markup.headings), ""))
            or clean_text(markup.meta.get("og:title"))
        )
        text = "\n".join(markup.role_lines())

    rows, row_title, organization, deadline = _read_rows(list(_lines(text)), title)
    company = record.get("hiringOrganization")
    organization = (
        clean_text(company.get("name") if isinstance(company, dict) else company)
        or organization
    )
    for key, value in record.items():
        if not isinstance(value, str):
            continue
        if key == "description":
            items, _, _, description_date = _read_rows(
                list(_lines("\n".join(_markup(normalize_text(value)).role_lines()))),
                description=not rows,
            )
            rows.extend(items)
            deadline = deadline or description_date
        elif key in STRUCTURED_FIELDS:
            section = STRUCTURED_FIELDS[key]
            rows.extend(
                ("", section, CATEGORIES[section], line)
                for line in _markup(normalize_text(value)).lines()
            )
    deadline = _absolute_date(record.get("validThrough")) or deadline

    groups = {name: [] for name in GROUPS}
    requirements = []
    seen = set()
    for role, section, category, value in rows:
        key = (role, section, value)
        if key in seen:
            continue
        seen.add(key)
        if (
            len(requirements) == 60
            or len(role) > 120
            or len(section) > 120
            or len(value) > 2000
        ):
            raise ToolFailure("LIMIT_EXCEEDED", f"arguments.{field}")
        item_id = f"r{len(requirements) + 1}"
        requirements.append(
            {
                "id": item_id,
                "text": value,
                "category": category,
                "role": role,
                "section": section,
            }
        )
        groups[category].append(item_id)
    if not requirements:
        raise ToolFailure("NO_REQUIREMENTS", f"arguments.{field}")
    return {
        "title": arguments.get("title", title or row_title)[:200],
        "organization": arguments.get("organization", organization)[:200],
        "deadline": deadline or None,
        "sourceUrl": source_url,
        "requirements": requirements,
        "groups": groups,
        "warnings": ([] if deadline else ["유효한 절대 마감일을 확인하지 못했습니다."]),
    }
