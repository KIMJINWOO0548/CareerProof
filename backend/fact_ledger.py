"""Build a deterministic, page-aware ledger of unverified résumé facts."""

import base64
import hashlib
import re
from dataclasses import dataclass, field
from pathlib import PurePosixPath

from .mcp_contract import ToolFailure, normalize_text
from .mcp_documents import (
    DOCUMENT_FIELD,
    FILE_LIMIT,
    TEXT_LIMIT,
    read_pages,
    read_report,
)
from .style_rules import latin_words, split_sentences

FACT_LIMIT = 120
FACT_TEXT_LIMIT = 4000
HEADINGS = {
    "experience": r"경력\s*(?:사항|이력)?|업무\s*경력|근무\s*경력|work\s+experience|(?:professional\s+)?experience",
    "education": r"학력\s*(?:사항)?|교육\s*이력|education",
    "projects": r"프로젝트\s*(?:경험|이력)?|(?:personal\s+)?projects?",
    "skills": r"기술\s*(?:스택|역량)?|보유\s*(?:기술|스킬)|(?:technical\s+)?skills|tech\s+stack",
    "summary": r"경력\s*요약|프로필\s*요약|요약|자기소개|(?:career\s+|professional\s+)?summary",
}
EXCLUDED = re.compile(
    r"이력서|경력\s*기술서|기본\s*정보|연락처|자격(?:증|증서)?(?:\s*사항)?|수상\s*(?:내역)?|교육\s*수료|"
    r"resume|curriculum\s+vitae|contact(?:\s+information)?|certifications?|awards?",
    re.IGNORECASE,
)
LABELS = {
    "experience": "경력",
    "education": "학력",
    "projects": "프로젝트",
    "skills": "기술",
    "summary": "요약",
}
TITLE_FIELDS = {
    "experience": r"회사|근무\s*회사|회사명|company|employer",
    "education": r"학교|학교명|대학교|school|university",
    "projects": r"프로젝트|프로젝트명|project|project\s+name",
}
SUBTITLE_FIELDS = {
    "experience": r"직책(?:·담당\s*직무)?|직무|역할|담당|직위|role|position",
    "education": r"전공(?:·학위)?|학위|major|degree",
    "projects": r"역할(?:·사용\s*기술)?|담당|role|position",
}
PERIOD_FIELD = r"기간|재직\s*기간|근무\s*기간|period|dates"
DETAIL_FIELD = (
    r"성과|기여|상세|설명|주요\s*업무(?:와\s*성과)?|담당\s*업무|"
    r"achievement|responsibilities|description"
)
HEADLINE_FIELD = r"직무\s*소개|소개\s*한\s*줄|headline"
CONTACT_FIELD = r"이름|성명|name|이메일|전자우편|e-?mail|전화번호|휴대폰|전화|phone|mobile|연락처|주소|address"
CONTACT_LINE = re.compile(r"(?:\S+@\S+\.\S+|\+?[\d ()-]{7,})")
BULLET = re.compile(r"^(?:[•●▪◦▶·]|[-–—*]\s|\d{1,2}[.)]\s)\s*")
DIVIDER = re.compile(r"\s+[·|｜]\s+|[|｜]|\s{2,}")
DATE = (
    r"(?:19|20)\d{2}(?:(?:[./-]\s*\d{1,2})(?:[./-]\s*\d{1,2})?|년(?:\s*\d{1,2}\s*월)?)?"
)
DATE_RANGE = re.compile(
    rf"(?<!\d){DATE}\s*(?:~|～|–|—|-|to)\s*(?:{DATE}|현재|재직\s*중|present|now)(?!\d)",
    re.IGNORECASE,
)
SENTENCE_TAIL = re.compile(
    r"[.!?。！？]$|(?:했습니다|하였습니다|됩니다|입니다|있습니다|습니다)$"
)
TITLED = re.compile(
    r"(?:회사|대학교|대학원|고등학교|university|college|institute)$", re.IGNORECASE
)
PAGE_NUMBER = re.compile(r"^\d+\s*(?:/\s*\d+)?$")
FALLBACK_CONTACT = re.compile(
    rf"^(?:{CONTACT_FIELD})\s*[:：]|\S+@\S+\.\S+", re.IGNORECASE
)
FALLBACK_MEASUREMENT = re.compile(
    r"(?<![a-z\d.,])[-+−]?\d+(?:,\d{3})*(?:\.\d+)?[ \t]*"
    r"(?:%p|%|ms|퍼센트|밀리초|만\s*건|건|명|배|원|회|개월)"
    r"(?=$|[^가-힣a-z0-9]|[을를이가은는도만과와에의로]|으로|씩|보다|이상|이하|미만|초과)",
    re.IGNORECASE,
)
AMBIGUOUS_TECHNOLOGIES = frozenset(
    {"go", "r", "rest", "spring", "react", "spark", "test"}
)


@dataclass
class _Entry:
    section: str
    title: str = ""
    period: str = ""
    title_page: int | None = None
    details: list[tuple[int | None, str]] = field(default_factory=list)


def _label(pattern, text):
    return re.fullmatch(pattern, text, re.IGNORECASE)


def _title(text, has_bullet):
    first = DIVIDER.split(text, 1)[0].strip(" ,·|｜-/")
    return (
        first
        if not has_bullet
        and 0 < len(first) <= 140
        and not SENTENCE_TAIL.search(first)
        and (TITLED.search(first) or DIVIDER.search(text) or DATE_RANGE.search(text))
        else ""
    )


def _records(pages):
    profile = {}
    records = []
    summary = []
    current = None
    section = None
    for page, text in pages:
        for raw in text.split("\n"):
            line = raw.strip()
            if not line or PAGE_NUMBER.fullmatch(line):
                continue
            heading = line.strip("# []【】").rstrip(":：").strip()
            found = next(
                (key for key, pattern in HEADINGS.items() if _label(pattern, heading)),
                None,
            )
            if found or EXCLUDED.fullmatch(heading):
                if section != found:
                    current = None
                section = found
                continue

            named = re.fullmatch(r"([^:：]{1,26})[:：]\s*(.+)", line)
            key, value = (
                (part.strip() for part in named.groups()) if named else ("", "")
            )
            if _label(CONTACT_FIELD, key):
                continue
            if _label(HEADLINE_FIELD, key):
                if not re.search(r"\S+@\S+\.\S+", value):
                    profile["headline"] = value[:200]
                continue
            if section is None:
                continue

            body = BULLET.sub("", line).strip()
            if section in TITLE_FIELDS:
                date = DATE_RANGE.search(body)
                title = (
                    re.split(DIVIDER, value, maxsplit=1)[0]
                    if _label(TITLE_FIELDS[section], key)
                    else _title(body, body != line)
                )
                if title:
                    if current is None or current.title or current.details:
                        current = _Entry(section)
                        records.append(current)
                    if date:
                        title = title.replace(date[0], "").strip(" ()|·,-")
                        current.period = date[0][:120]
                    current.title, current.title_page = title.strip()[:200], page
                    continue

            if current is None:
                current = _Entry(
                    section,
                    title=LABELS[section] if section in {"summary", "skills"} else "",
                )
                records.append(current)
            if section in SUBTITLE_FIELDS and _label(SUBTITLE_FIELDS[section], key):
                if not current.details and not current.title:
                    current.title, current.title_page = value[:200], page
                continue
            if _label(PERIOD_FIELD, key):
                current.period = value[:120]
                continue
            if _label(DETAIL_FIELD, key):
                body = value
            if section == "summary":
                if CONTACT_LINE.fullmatch(body):
                    continue
                summary.append(body)
            current.details.append((page, body))
    if summary:
        profile["summary"] = "\n".join(summary)[:4000]
    return profile, records


def _technologies(text):
    stopwords = {"the", "and", "for", "with", "api", "app", "web"}
    return list(
        dict.fromkeys(
            word
            for word in map(str.lower, latin_words(text))
            if 2 <= len(word) <= 60
            and re.search("[a-z]", word)
            and word not in stopwords
        )
    )[:12]


def _fallback_bullet_records(pages):
    # Reuse the known vocabulary instead of treating all Latin words as technology.
    from .requirement_match import PERFORMED_ACTION, _keywords

    record = _Entry("experience", title="주요 경험(자동 분류)")
    for page, text in pages:
        for raw in text.splitlines():
            body = BULLET.sub("", raw.strip()).strip()
            if FALLBACK_CONTACT.search(body) or CONTACT_LINE.fullmatch(body):
                continue
            for sentence in split_sentences(body):
                candidate = sentence["text"]
                heading = candidate.rstrip(":：.!?。！？").strip("# []【】()")
                if (
                    len(candidate) < 10
                    or EXCLUDED.fullmatch(heading)
                    or any(_label(pattern, heading) for pattern in HEADINGS.values())
                    or PAGE_NUMBER.fullmatch(heading)
                    or DATE_RANGE.fullmatch(heading)
                ):
                    continue
                terms = _keywords(candidate)
                if (
                    FALLBACK_MEASUREMENT.search(candidate)
                    or DATE_RANGE.search(candidate)
                    or terms - AMBIGUOUS_TECHNOLOGIES
                    or (terms and PERFORMED_ACTION.search(candidate))
                ):
                    record.details.append((page, candidate))
    return [record] if record.details else []


def extract_resume_evidence(arguments: dict) -> dict:
    warnings = []
    geometry = {}
    if "text" in arguments:
        raw = arguments["text"]
        if len(raw) > TEXT_LIMIT:
            raise ToolFailure("LIMIT_EXCEEDED", "arguments.text")
        text = normalize_text(raw)
        if not text.strip():
            raise ToolFailure("INVALID_ARGUMENT", "arguments.text")
        digest = hashlib.sha256(text.encode("utf-8")).hexdigest()
        pages = [(None, text)]
        origin, input_field = "이력서", "arguments.text"
        source_kind = "text"
    else:
        origin = arguments["filename"]
        input_field = DOCUMENT_FIELD
        encoded = arguments["documentBase64"]
        if len(encoded) > 4 * ((FILE_LIMIT + 2) // 3):
            raise ToolFailure("LIMIT_EXCEEDED", input_field)
        try:
            content = base64.b64decode(encoded, validate=True)
            if base64.b64encode(content).decode("ascii") != encoded:
                raise ValueError
        except ValueError:
            raise ToolFailure("INVALID_FILE", input_field) from None
        pages = read_pages(origin, content, geometry=geometry)
        source_kind = PurePosixPath(origin).suffix[1:].lower()
        digest = hashlib.sha256(content).hexdigest()
        blank = ", ".join(
            str(page) for page, text in pages if page is not None and not text
        )
        if blank:
            warnings.append(f"텍스트를 판독하지 못한 쪽: {blank}.")

    profile, records = _records(pages)
    facts, entries = _materialize_facts(records, digest, origin, input_field)
    if not facts:
        facts, entries = _materialize_facts(
            _fallback_bullet_records(pages), digest, origin, input_field
        )
        if facts:
            warnings.append("섹션 제목이 없어 일반 경험 항목으로 자동 분류되었습니다.")
    if not facts:
        warnings.append("경력, 프로젝트, 기술 등에서 추출된 사실 후보가 없습니다.")
    else:
        warnings.append("추출한 사실의 확인 상태는 원문 대조 전입니다.")
    return {
        "profile": profile,
        "entries": entries,
        "facts": facts,
        "warnings": warnings,
        "readReport": read_report(source_kind, pages, geometry=geometry),
    }


def _materialize_facts(records, digest, origin, input_field):
    facts, entries = [], []
    seen = set()
    for record in records:
        ids = []
        details = record.details
        if not details and record.title and record.section in TITLE_FIELDS:
            details = [(record.title_page, record.title)]
        for page, line in details:
            for sentence in split_sentences(line):
                text = sentence["text"]
                key = page, record.section, text
                if key in seen:
                    continue
                seen.add(key)
                if len(text) > FACT_TEXT_LIMIT or len(facts) == FACT_LIMIT:
                    raise ToolFailure("LIMIT_EXCEEDED", input_field)
                fact_id = f"f-{digest}-{len(facts) + 1}"
                label = LABELS[record.section]
                source = f"{origin} · {label}"
                if record.title and record.title != label:
                    source += f" · {record.title}"
                if page is not None:
                    source += f" · {page}쪽"
                fact = {
                    "id": fact_id,
                    "text": text,
                    "source": source,
                    "verified": False,
                    "section": record.section,
                    "period": record.period,
                    "technologies": _technologies(text),
                }
                # Always emit page (null when the source has no page numbers):
                # platform-side input models derive a required field from the
                # nullable schema entry and reject a missing key.
                fact["page"] = page
                facts.append(fact)
                ids.append(fact_id)
        if ids:
            entries.append(
                {
                    "section": record.section,
                    "title": record.title,
                    "period": record.period,
                    "factIds": ids,
                }
            )
    return facts, entries
