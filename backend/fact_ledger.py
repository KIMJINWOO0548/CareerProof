"""Turn resume or portfolio text into reviewable fact candidates (FactLedger).

A deterministic port of the browser importer (``frontend/resume-import.js``) with
the honesty rule kept intact: every fact is returned with ``verified: false`` and
a source label, because only the applicant can confirm the employer, period and
numbers behind a line. Nothing is inferred beyond the text that was supplied.

The output shape matches the app's workspace fact objects (``id``, ``text``,
``source``, ``verified``, ``period``, ``project``, ``technologies``), so a fact
list produced here can be used directly by ``match_requirements`` or pasted into
CareerProof.
"""

import hashlib
import re
import unicodedata

from .style_rules import latin_words, split_sentences

FACT_LIMIT = 120
TEXT_LIMIT = 100_000
FACT_TEXT_LIMIT = 4000

HEADINGS = (
    ("experience", re.compile(r"^(?:경력\s*(?:사항|이력)?|업무\s*경력|근무\s*경력|work\s+experience|(?:professional\s+)?experience)$", re.I)),
    ("education", re.compile(r"^(?:학력\s*(?:사항)?|교육\s*이력|education)$", re.I)),
    ("projects", re.compile(r"^(?:프로젝트\s*(?:경험|이력)?|(?:personal\s+)?projects?)$", re.I)),
    ("skills", re.compile(r"^(?:기술\s*(?:스택|역량)?|보유\s*(?:기술|스킬)|(?:technical\s+)?skills|tech\s+stack)$", re.I)),
    ("summary", re.compile(r"^(?:경력\s*요약|프로필\s*요약|요약|자기소개|(?:career\s+|professional\s+)?summary)$", re.I)),
)
EXCLUDED = re.compile(
    r"^(?:이력서|경력\s*기술서|기본\s*정보|연락처|자격(?:증|증서)?(?:\s*사항)?|수상\s*(?:내역)?|교육\s*수료|"
    r"resume|curriculum\s+vitae|certifications?|awards?)$",
    re.I,
)
BULLET = re.compile(r"^(?:[•●▪◦▶·]|[-–—*]\s|\d{1,2}[.)]\s)\s*")
DIVIDER = re.compile(r"\s+[·|｜]\s+|[|｜]|\s{2,}")
DATE = r"(?:19|20)\d{2}(?:(?:[./-]\s*\d{1,2})(?:[./-]\s*\d{1,2})?|년(?:\s*\d{1,2}\s*월)?)?"
DATE_RANGE = re.compile(
    rf"(?<!\d){DATE}\s*(?:~|～|–|—|-|to)\s*(?:{DATE}|현재|재직\s*중|present|now)(?!\d)", re.I
)
SENTENCE_TAIL = re.compile(r"[.!?。！？]$|(?:했습니다|하였습니다|됩니다|입니다|있습니다|습니다)$")
TITLED = re.compile(r"(?:회사|대학교|대학원|고등학교|university|college|institute)$", re.I)
POSITION = re.compile(r"개발자|엔지니어|연구원|디자이너|매니저|팀장|인턴|담당|(?:developer|engineer|designer|manager|intern)\b", re.I)
DEGREE = re.compile(r"전공|학과|(?:공|이|경영)학|학사|석사|박사|(?:degree|bachelor|master|ph\.d\.)\b", re.I)
BASIC_KEY = re.compile(r"^(이름|성명|name|이메일|전자우편|e-?mail|전화번호|휴대폰|전화|phone|mobile|직무\s*소개|소개\s*한\s*줄|headline)$", re.I)
PAGE_NUMBER = re.compile(r"^\d+\s*(?:/\s*\d+)?$")

FIELDS = {
    "experience": (re.compile(r"^(회사|근무\s*회사|회사명|company|employer)$", re.I), re.compile(r"^(직책(?:·담당\s*직무)?|직무|역할|담당|직위|role|position)$", re.I)),
    "education": (re.compile(r"^(학교|학교명|대학교|school|university)$", re.I), re.compile(r"^(전공(?:·학위)?|학위|major|degree)$", re.I)),
    "projects": (re.compile(r"^(프로젝트|프로젝트명|project|project\s+name)$", re.I), re.compile(r"^(역할(?:·사용\s*기술)?|역할|담당|role|position)$", re.I)),
}
PERIOD_LABEL = re.compile(r"^(기간|재직\s*기간|근무\s*기간|period|dates)$", re.I)
DETAILS_LABEL = re.compile(r"^(성과|기여|상세|설명|주요\s*업무(?:와\s*성과)?|담당\s*업무|achievement|responsibilities|description)$", re.I)
SECTION_LABEL = {"experience": "경력", "education": "학력", "projects": "프로젝트", "skills": "기술", "summary": "요약", "other": "기타"}
SKILL_HINT = re.compile(
    r"^(?:언어|프로그래밍\s*언어|프레임워크|도구|인프라|데이터베이스|클라우드|라이브러리|languages?|frameworks?|tools?|databases?|infrastructure|cloud)$",
    re.I,
)


class FactError(Exception):
    """A validated input problem the caller should show to the applicant."""

    def __init__(self, message, code="invalid_resume"):
        super().__init__(message)
        self.message = message
        self.code = code


def _clean(line):
    return line.replace("\u00a0", " ").strip()


def _clean_parens(text):
    text = re.sub(r"\(\s*\)", "", text)
    return re.sub(r"\s{2,}", " ", text).strip(" ,·|｜-/")


def _named(line):
    match = re.match(r"^([^:：]{1,26})[:：]\s*(.+)$", line)
    return (match.group(1).strip(), match.group(2).strip()) if match else None


def _identity(fact):
    payload = "\u0000".join(
        str(fact.get(key, "")) for key in ("section", "title", "period", "text")
    ).encode("utf-8")
    return "rf-" + hashlib.sha1(payload).hexdigest()[:10]


def _technologies(text):
    found = []
    for word in latin_words(text):
        lowered = word.lower()
        if lowered in {"the", "and", "for", "with", "api", "app", "web"}:
            continue
        if re.search(r"[a-z]", lowered) and len(lowered) >= 2 and lowered not in found:
            found.append(lowered)
    return found[:12]


def _looks_like_title(line, bullet):
    entry = DIVIDER.split(line, 1)[0].strip()
    return (
        not bullet
        and 0 < len(entry) <= 140
        and not SENTENCE_TAIL.search(entry)
        and (bool(DATE_RANGE.search(line)) or bool(TITLED.search(entry)) or bool(DIVIDER.search(line)))
    )


def _records(lines):
    profile = {}
    entries = []
    summary = []
    skill_lines = []
    section = None
    record = None
    skipped = 0

    def flush():
        nonlocal record
        if record and (record["title"] or record["details"]):
            entries.append(record)
        record = None

    for raw in lines:
        line = _clean(raw)
        if not line or PAGE_NUMBER.match(line):
            continue
        heading = line.rstrip(":：").strip()
        found = next((key for key, pattern in HEADINGS if pattern.match(heading)), None)
        if found or EXCLUDED.match(heading):
            if section != found:
                flush()
            section = found
            continue

        named = _named(line)
        if section is None:
            if named and BASIC_KEY.match(named[0]):
                key = named[0].lower()
                if re.match(r"^(이름|성명|name)$", key):
                    profile["name"] = named[1]
                elif re.match(r"^(이메일|전자우편|e-?mail)$", key):
                    profile["email"] = named[1]
                elif re.match(r"^(전화번호|휴대폰|전화|phone|mobile)$", key):
                    profile["phone"] = named[1]
                else:
                    profile["headline"] = named[1]
            continue
        if section == "summary":
            summary.append(BULLET.sub("", line))
            continue
        if section == "skills":
            skill_lines.append(named if named else ("", BULLET.sub("", line)))
            continue

        title_pattern, subtitle_pattern = FIELDS[section]
        if record is None:
            record = {"section": section, "title": "", "subtitle": "", "period": "", "details": []}
        if named and PERIOD_LABEL.match(named[0]):
            record["period"] = named[1] or record["period"]
            continue
        if named and title_pattern.match(named[0]):
            if record["title"] and (record["details"] or record["subtitle"]):
                flush()
                record = {"section": section, "title": "", "subtitle": "", "period": "", "details": []}
            record["title"] = _clean_parens(DIVIDER.split(named[1], 1)[0])[:160]
            date = DATE_RANGE.search(named[1])
            if date and not record["period"]:
                record["period"] = date.group(0)
            continue
        if named and subtitle_pattern.match(named[0]):
            record["subtitle"] = _clean_parens(named[1])[:140]
            continue
        if named and DETAILS_LABEL.match(named[0]):
            record["details"].append(named[1])
            continue

        bullet = bool(BULLET.match(line))
        body = BULLET.sub("", line).strip()
        date = DATE_RANGE.search(body)
        if date and (not record["title"] or _looks_like_title(body, bullet)):
            if record["title"]:
                flush()
                record = {"section": section, "title": "", "subtitle": "", "period": "", "details": []}
            without_date = _clean_parens(body[: date.start()] + body[date.end():])
            parts = [_clean_parens(part) for part in DIVIDER.split(without_date) if _clean_parens(part)]
            record["title"] = (parts[0] if parts else without_date)[:160]
            record["subtitle"] = " · ".join(parts[1:])[:140]
            record["period"] = date.group(0)
            continue
        if not record["title"] and _looks_like_title(body, bullet):
            parts = [_clean_parens(part) for part in DIVIDER.split(body) if _clean_parens(part)]
            record["title"] = (parts[0] if parts else body)[:160]
            record["subtitle"] = " · ".join(parts[1:])[:140]
            continue
        if not record["title"] and not bullet and (DEGREE if section == "education" else POSITION).search(body) and not SENTENCE_TAIL.search(body):
            record["subtitle"] = body[:140]
            continue
        if len(body) > 2000:
            skipped += 1
            continue
        record["details"].append(body)
    flush()
    return profile, entries, summary, skill_lines, skipped


def _sentences(text):
    parts = split_sentences(text)
    return [part["text"] for part in parts] or ([text.strip()] if text.strip() else [])


def _facts(profile, entries, summary, skill_lines):
    facts = []

    def push(section, title, period, text, project=""):
        text = text.strip()
        if not text:
            return
        if len(text) > FACT_TEXT_LIMIT:
            text = text[:FACT_TEXT_LIMIT]
        label = SECTION_LABEL.get(section, SECTION_LABEL["other"])
        source = f"이력서 · {label}"
        if title and title != label:
            source += f" · {title}"
        if period:
            source += f" ({period})"
        fact = {
            "id": "",
            "text": text,
            "source": source,
            "verified": False,
            "section": section,
            "title": title,
            "period": period,
            "technologies": _technologies(text),
        }
        if project:
            fact["project"] = project
        fact["id"] = _identity(fact)
        facts.append(fact)

    if profile.get("summary"):
        for sentence in _sentences(profile["summary"]):
            push("summary", "요약", "", sentence)
    for line in summary:
        for sentence in _sentences(line):
            push("summary", "요약", "", sentence)
    for entry in entries:
        for detail in entry["details"]:
            for sentence in _sentences(detail):
                push(
                    entry["section"],
                    entry["title"] or entry["subtitle"],
                    entry["period"],
                    sentence,
                    project=entry["title"] if entry["section"] == "projects" else "",
                )
        if not entry["details"] and entry["title"]:
            detail = " ".join(part for part in (entry["title"], entry["subtitle"]) if part)
            if detail:
                push(entry["section"], entry["title"], entry["period"], _clean_parens(detail))
    for name, value in skill_lines:
        text = f"{name}: {value}" if name else value
        push("skills", name or "보유 기술", "", text)
    seen = set()
    unique = []
    for fact in facts:
        if fact["id"] in seen:
            continue
        seen.add(fact["id"])
        unique.append(fact)
    return unique[:FACT_LIMIT]


def parse_resume_text(text):
    """Parse resume text into profile, entries and fact candidates."""
    if not isinstance(text, str) or not text.strip():
        raise FactError("이력서나 포트폴리오 원문 텍스트를 입력하세요.")
    if len(text) > TEXT_LIMIT:
        raise FactError(f"텍스트는 {TEXT_LIMIT:,}자까지 처리합니다. 분량을 나누어 주세요.", "resume_too_long")
    normalized = unicodedata.normalize("NFC", text.replace("\r\n", "\n").replace("\r", "\n"))
    profile, entries, summary, skill_lines, skipped = _records(normalized.split("\n"))
    facts = _facts(profile, entries, summary, skill_lines)
    warnings = []
    if not facts:
        warnings.append(
            "사실 후보를 만들지 못했습니다. '경력', '프로젝트', '기술' 같은 섹션 제목과 항목별 내용을 포함해 주세요."
        )
    if not entries and not summary:
        warnings.append("경력·학력·프로젝트·기술 섹션을 찾지 못했습니다. 문장 단위로만 사실을 만들었습니다.")
    if skipped:
        warnings.append(f"너무 긴 줄 {skipped}개는 사실 후보에서 제외했습니다.")
    warnings.append("추출된 사실은 확인 전 후보입니다(verified=false). 회사·기간·수치는 원문과 대조해 본인이 확인하세요.")
    sections = {}
    for fact in facts:
        sections[fact["section"]] = sections.get(fact["section"], 0) + 1
    return {
        "profile": {key: profile[key] for key in ("name", "email", "phone", "headline") if profile.get(key)}
        | ({"summary": "\n".join(summary)} if summary else {}),
        "entries": [
            {
                "section": entry["section"],
                "title": entry["title"],
                "subtitle": entry["subtitle"],
                "period": entry["period"],
                "details": entry["details"],
            }
            for entry in entries
        ],
        "facts": facts,
        "warnings": list(dict.fromkeys(warnings)),
        "stats": {
            "characters": len(normalized),
            "entries": len(entries),
            "facts": len(facts),
            "sections": sections,
        },
    }


def extract_document_facts(filename, content_base64, allow_temporary=False):
    """Extract text from a PDF/DOCX/HWPX/TXT payload before fact extraction."""
    from .drafts import DraftError
    from .evidence import extract_document

    try:
        document = extract_document(
            {
                "filename": filename,
                "contentBase64": content_base64,
                "allowTemporaryFile": allow_temporary is True,
            }
        )
    except DraftError as error:
        raise FactError(str(error), error.code or "invalid_document") from None
    return "\n".join(page["text"] for page in document["pages"]), document.get("warning", "")
