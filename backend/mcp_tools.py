"""Tool contracts and implementations for the CareerProof MCP server.

Every tool here is deterministic and input-only: no session, no local file paths,
no BYOK key. The Korean names and descriptions are what the Be My Agent builder
shows the agent, so they say when to use a tool and what it returns.
"""

import json
import re

from .fact_ledger import FactError, extract_document_facts, parse_resume_text
from .job_posting import JobPostingError, headings
from .job_posting import import_job_posting as import_posting
from .requirement_match import FACT_LIMIT, REQUIREMENT_LIMIT, match
from .rubric_review import ANSWER_LIMIT, CHAR_LIMIT, review
from .style_rules import LIMITS as STYLE_LIMITS
from .style_rules import count_text, score_text


class ToolError(Exception):
    """A caller-fixable problem, returned as an MCP tool error (not a crash)."""

    def __init__(self, message, code="invalid_arguments"):
        super().__init__(message)
        self.message = message
        self.code = code


def _object(properties, required=None):
    return {
        "type": "object",
        "properties": properties,
        "required": required or [],
        "additionalProperties": False,
    }


TEXT = {"type": "string", "minLength": 1, "maxLength": 100_000}
SHORT = {"type": "string", "minLength": 1, "maxLength": 2000}
ID = {"type": "string", "minLength": 1, "maxLength": 100}
FACT = _object(
    {
        "id": ID,
        "text": {"type": "string", "minLength": 1, "maxLength": 4000},
        "source": {"type": "string", "maxLength": 500},
        "verified": {"type": "boolean"},
        "section": {"type": "string", "maxLength": 40},
        "title": {"type": "string", "maxLength": 200},
        "period": {"type": "string", "maxLength": 120},
        "project": {"type": "string", "maxLength": 200},
        "category": {"type": "string", "maxLength": 60},
        "quantity": {"type": "string", "maxLength": 120},
        "technologies": {"type": "array", "maxItems": 30, "items": {"type": "string", "maxLength": 60}},
    },
    ["id", "text"],
)

TOOLS = [
    {
        "name": "extract_resume_evidence",
        "title": "이력서 사실 원장 추출",
        "description": (
            "이력서·경력기술서·포트폴리오 원문에서 확인 가능한 '사실 후보'를 구조화합니다. "
            "입력은 텍스트 또는 PDF/DOCX/HWPX/TXT 파일(base64, 5MiB 이하) 중 하나입니다. "
            "경력·학력·프로젝트·기술·요약 섹션을 나누고 문장 단위 사실(text), 출처(source), 기간을 돌려줍니다. "
            "모든 사실은 verified=false 후보이므로 지원자가 확인해야 합니다. "
            "지원 동기나 역량을 새로 만들어 내지 않고 원문에 있는 내용만 옮깁니다. "
            "공고와 비교하려면 이 결과의 facts를 match_requirements에 넘기세요."
        ),
        "inputSchema": _object(
            {
                "text": {**TEXT, "description": "이력서/포트폴리오 원문 텍스트(최대 100,000자). 파일 입력과 함께 쓰지 않습니다."},
                "documentBase64": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 7_000_000,
                    "description": "PDF·DOCX·HWPX·TXT 파일 내용의 base64(원본 5MiB 이하). filename이 필요합니다.",
                },
                "filename": {"type": "string", "minLength": 1, "maxLength": 255, "description": "파일 입력일 때 파일 이름과 확장자."},
                "allowTemporaryFile": {
                    "type": "boolean",
                    "description": "임시 파일 생성을 허용할지. 기본 false(허용하지 않으면 일부 PDF 추출기가 거부합니다).",
                },
            }
        ),
        "annotations": {"title": "이력서 사실 원장 추출", "readOnlyHint": True, "openWorldHint": False},
    },
    {
        "name": "import_job_posting",
        "title": "채용 공고 요건 가져오기",
        "description": (
            "채용 공고를 제목·회사·마감일·요건 목록으로 구조화합니다. "
            "url(사람인·원티드·잡코리아·현대·SK·카카오뱅크 공고 상세), html, text 중 하나를 받습니다. "
            "주요업무·자격요건·우대사항·지원문항을 나누어 요건 ID(r1, r2…)를 부여합니다. "
            "사이트가 접속을 막으면 text로 공고 원문을 붙여 넣으세요. "
            "결과의 requirements를 match_requirements나 committee_review에 그대로 넘길 수 있습니다."
        ),
        "inputSchema": _object(
            {
                "url": {"type": "string", "minLength": 1, "maxLength": 4096, "description": "지원하는 채용 사이트의 HTTPS 공고 상세 URL."},
                "html": {"type": "string", "minLength": 1, "maxLength": 1_000_000, "description": "공고 HTML 원문(최대 1MiB)."},
                "text": {"type": "string", "minLength": 1, "maxLength": 50_000, "description": "공고 원문 텍스트(최대 50,000자). 섹션 제목을 포함해야 요건이 나뉩니다."},
                "title": {"type": "string", "maxLength": 200, "description": "공고 제목을 직접 지정할 때."},
                "organization": {"type": "string", "maxLength": 200, "description": "회사명을 직접 지정할 때."},
            }
        ),
        "annotations": {"title": "채용 공고 요건 가져오기", "readOnlyHint": True, "openWorldHint": True},
    },
    {
        "name": "match_requirements",
        "title": "공고 요건과 근거 매칭",
        "description": (
            "사실 원장(또는 이력서 텍스트)과 공고 요건을 비교해 요건별 충족도(met/partial/missing/unknown), "
            "근거 문장, 부족한 용어를 표로 돌려줍니다. "
            "용어 일치 기반의 결정적 계산이며 문맥을 해석하지 않습니다. "
            "결과의 gaps와 recommendations로 어떤 경험을 보강해야 하는지 알 수 있고, "
            "없는 경험을 만들어 쓰지 않도록 '주장하지 말 것'을 함께 안내합니다."
        ),
        "inputSchema": _object(
            {
                "facts": {
                    "type": "array",
                    "maxItems": FACT_LIMIT,
                    "description": "extract_resume_evidence의 facts(또는 앱의 사실 원장).",
                    "items": FACT,
                },
                "resumeText": {**TEXT, "description": "facts 대신 이력서 원문을 넘길 때(내부에서 사실 후보를 추출)."},
                "requirements": {
                    "type": "array",
                    "minItems": 1,
                    "maxItems": REQUIREMENT_LIMIT,
                    "description": "공고 요건 문장 목록(각 2,000자 이하).",
                    "items": SHORT,
                },
            },
            ["requirements"],
        ),
        "annotations": {"title": "공고 요건과 근거 매칭", "readOnlyHint": True, "openWorldHint": False},
    },
    {
        "name": "committee_review",
        "title": "5인 관점 루브릭 사전 점검",
        "description": (
            "한국어 자기소개서 답변을 CareerProof의 5인 루브릭(실무 팀장·실무 팀원·인사 팀장·인사 담당자·임원, "
            "15개 기준 100점)으로 채점합니다. 인사·실무·임원 관점별 점수, 기준별 L1~L4, 근거 인용(quote)과 "
            "고칠 점(fix)을 돌려줍니다. "
            "LLM이 아니라 규칙 기반 결정적 엔진이므로 같은 답변은 항상 같은 점수가 나옵니다. "
            "합격 확률이 아니며, 점수를 올리려면 표현을 바꾸는 대신 확인된 사실(역할·수치·검증)을 보강해야 합니다. "
            "문항(title)과 공고 요건(requirements)을 함께 주면 정확도가 올라갑니다."
        ),
        "inputSchema": _object(
            {
                "answers": {
                    "type": "array",
                    "minItems": 1,
                    "maxItems": ANSWER_LIMIT,
                    "description": "채점할 답변 목록(최대 10개, 각 12,000자).",
                    "items": _object(
                        {
                            "id": {**ID, "description": "답변 ID(없으면 a1부터 부여)."},
                            "title": {"type": "string", "maxLength": 1000, "description": "문항 원문."},
                            "text": {"type": "string", "minLength": 1, "maxLength": CHAR_LIMIT, "description": "답변 본문."},
                        },
                        ["text"],
                    ),
                },
                "requirements": {
                    "type": "array",
                    "maxItems": 30,
                    "items": SHORT,
                    "description": "공고 요건 문장(직무 요건·회사 특화 기준에 사용).",
                },
                "organization": {"type": "string", "maxLength": 200, "description": "지원 회사명."},
                "formatRules": {
                    "type": "object",
                    "description": "문항의 형식 제한(예: {maxChars: 800, maxBytes: 2400, byteEncoding: 'utf8'}).",
                    "properties": {
                        "maxChars": {"type": "integer", "minimum": 1, "maximum": 100_000},
                        "maxBytes": {"type": "integer", "minimum": 1, "maximum": 300_000},
                        "maxLines": {"type": "integer", "minimum": 1, "maximum": 2_000},
                        "byteEncoding": {"type": "string", "enum": ["utf8", "cp949"]},
                        "includeSpaces": {"type": "boolean"},
                    },
                    "additionalProperties": False,
                },
            },
            ["answers"],
        ),
        "annotations": {"title": "5인 관점 루브릭 사전 점검", "readOnlyHint": True, "openWorldHint": False},
    },
    {
        "name": "style_check",
        "title": "한국어 AI 문체·지문 점검",
        "description": (
            "한국어 답변의 AI 같은 문체와 구체성 결핍을 100점 만점으로 진단합니다. "
            "축은 pattern(반복 접속·종결, 기호 남발), cliche(상투 표현), specificity_deficit(행동·역할·제약·결과 근거 부족)입니다. "
            "문제 구간의 위치(start/end)와 인용(quote), 고칠 점을 함께 돌려주고, "
            "facts(확인된 사실)를 주면 어떤 사실이 본문에서 실제로 뒷받침되는지도 표시합니다. "
            "글자·바이트(CP949 포함)·줄 수 한도도 함께 계산합니다. "
            "300자 미만은 표본 부족으로 점수를 내지 않고(abstain) 질문만 돌려줍니다. "
            "브라우저 작업대의 ko-rules-3 규칙을 서버용으로 옮긴 결정적 계산입니다."
        ),
        "inputSchema": _object(
            {
                "text": {"type": "string", "minLength": 1, "maxLength": 16_000, "description": "점검할 답변 본문(최대 16,000자)."},
                "kind": {
                    "type": "string",
                    "enum": ["self_intro", "career_desc"],
                    "description": "self_intro(자기소개서) 또는 career_desc(경력기술서). 기본 self_intro.",
                },
                "facts": {
                    "type": "array",
                    "maxItems": 40,
                    "items": FACT,
                    "description": "확인된 사실 목록. verified=true인 사실만 구체성 근거로 인정합니다.",
                },
                "limits": {
                    "type": "object",
                    "description": "문항의 분량 제한(예: {maxChars: 800, byteEncoding: 'cp949'}).",
                    "properties": {
                        "maxChars": {"type": "integer", "minimum": 1, "maximum": 100_000},
                        "maxBytes": {"type": "integer", "minimum": 1, "maximum": 300_000},
                        "maxLines": {"type": "integer", "minimum": 1, "maximum": 2_000},
                        "byteEncoding": {"type": "string", "enum": ["utf8", "cp949"]},
                        "includeSpaces": {"type": "boolean"},
                        "normalize": {"type": "string", "enum": ["NFC"]},
                    },
                    "additionalProperties": False,
                },
            },
            ["text"],
        ),
        "annotations": {"title": "한국어 AI 문체·지문 점검", "readOnlyHint": True, "openWorldHint": False},
    },
]
TOOL_NAMES = tuple(tool["name"] for tool in TOOLS)


def validate(schema, value, path="arguments"):
    """Validate the JSON-Schema subset used above; returns a caller-facing message."""
    kind = schema.get("type")
    if "enum" in schema and value not in schema["enum"]:
        raise ToolError(f"{path} 값은 {schema['enum']} 중 하나여야 합니다.")
    if kind == "object":
        if not isinstance(value, dict):
            raise ToolError(f"{path}는 객체여야 합니다.")
        unknown = set(value) - set(schema.get("properties", {}))
        if unknown and schema.get("additionalProperties") is False:
            raise ToolError(f"{path}에 지원하지 않는 항목이 있습니다: {', '.join(sorted(unknown))}")
        for name in schema.get("required", []):
            if name not in value:
                raise ToolError(f"{path}.{name} 항목이 필요합니다.")
        for name, child in schema.get("properties", {}).items():
            if name in value and value[name] is not None:
                validate(child, value[name], f"{path}.{name}")
        return
    if kind == "array":
        if not isinstance(value, list):
            raise ToolError(f"{path}는 배열이어야 합니다.")
        if "minItems" in schema and len(value) < schema["minItems"]:
            raise ToolError(f"{path}에는 항목이 최소 {schema['minItems']}개 필요합니다.")
        if "maxItems" in schema and len(value) > schema["maxItems"]:
            raise ToolError(f"{path} 항목은 최대 {schema['maxItems']}개입니다.")
        for index, item in enumerate(value):
            validate(schema.get("items", {}), item, f"{path}[{index}]")
        return
    if kind == "string":
        if not isinstance(value, str):
            raise ToolError(f"{path}는 문자열이어야 합니다.")
        if len(value) < schema.get("minLength", 0):
            raise ToolError(f"{path}는 비어 있을 수 없습니다.")
        if len(value) > schema.get("maxLength", len(value)):
            raise ToolError(f"{path}는 {schema['maxLength']:,}자 이하여야 합니다.")
        return
    if kind == "boolean" and not isinstance(value, bool):
        raise ToolError(f"{path}는 true/false여야 합니다.")
    if kind == "integer":
        if isinstance(value, bool) or not isinstance(value, int):
            raise ToolError(f"{path}는 정수여야 합니다.")
        if "minimum" in schema and value < schema["minimum"]:
            raise ToolError(f"{path}는 {schema['minimum']} 이상이어야 합니다.")
        if "maximum" in schema and value > schema["maximum"]:
            raise ToolError(f"{path}는 {schema['maximum']} 이하여야 합니다.")


def _require_one(arguments, *names):
    present = [name for name in names if name in arguments and arguments[name] not in (None, "")]
    if not present:
        raise ToolError(f"{' 또는 '.join(names)} 중 하나를 입력하세요.")
    if len(present) > 1:
        raise ToolError(f"{' 또는 '.join(names)} 중 하나만 입력하세요.")


def _extract(arguments):
    _require_one(arguments, "text", "documentBase64")
    warnings = []
    name = arguments.get("filename", "")
    if "documentBase64" in arguments:
        if not name:
            raise ToolError("파일 입력에는 filename이 필요합니다.")
        if "text" in arguments:
            raise ToolError("text와 documentBase64 중 하나만 입력하세요.")
        text, warning = extract_document_facts(
            name, arguments["documentBase64"], arguments.get("allowTemporaryFile")
        )
        if warning:
            warnings.append(warning)
    else:
        text = arguments["text"]
    result = parse_resume_text(text)
    result["warnings"] = list(dict.fromkeys(warnings + result["warnings"]))
    result["nextSteps"] = [
        "사실마다 회사·기간·수치를 원문과 대조하고, 확인한 것만 verified=true로 표시하세요.",
        "공고와 비교하려면 facts와 requirements로 match_requirements를 호출하세요.",
        "문장을 쓸 때는 이 사실의 행동·수치만 사용하고 없는 성과를 더하지 마세요.",
    ]
    return result


SECTION_NAMES = {
    "주요업무": "responsibilities",
    "자격요건": "qualifications",
    "우대사항": "preferred",
    "지원 문항": "questions",
    "지원문항": "questions",
    "기업 정보": "context",
    "조직 소개": "context",
    "기술 스택": "context",
    "기타": "context",
}


def _category(section):
    if section in SECTION_NAMES:
        return SECTION_NAMES[section]
    if re.search(r"자격|요건|응시", section):
        return "qualifications"
    if "우대" in section:
        return "preferred"
    if "업무" in section or "역할" in section:
        return "responsibilities"
    if "문항" in section or "질문" in section:
        return "questions"
    return "context"


def _posting_rows(text):
    """Split the posting's own markup (## role / ### section / - item) into rows."""
    rows = []
    role = ""
    section = ""
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line == "-":
            continue
        marker = ""
        if line.startswith("### "):
            marker, line = "section", line[4:].strip()
        elif line.startswith("## "):
            marker, line = "role", line[3:].strip()
        elif line.startswith("# "):
            continue
        if marker == "role":
            role = line[:120]
            section = ""
            continue
        key, content = headings(line)
        if key is not None:
            section = key
            line = content
        body = re.sub(r"^[-*•·▪●]+\s*", "", line).strip()
        # Lines before any heading are the posting title or company, not requirements.
        if body and (section or role):
            rows.append({"role": role, "section": section or role, "text": body[:2000]})
    return rows


def _posting(arguments):
    _require_one(arguments, "url", "html", "text")
    warnings = []
    try:
        if "url" in arguments and arguments["url"]:
            raw = import_posting({"url": arguments["url"]})
        elif "html" in arguments and arguments["html"]:
            raw = import_posting({"html": arguments["html"]})
        else:
            if "<" in arguments["text"]:
                warnings.append("'text'에 '<'가 있어 일부 구간이 HTML 태그로 해석될 수 있습니다. 필요하면 html로 보내세요.")
            raw = import_posting({"html": arguments["text"]})
    except JobPostingError as error:
        raise ToolError(error.message, error.code) from None
    rows = _posting_rows(raw.get("roleText") or raw["text"])
    requirements = []
    seen = set()
    for row in rows:
        key = (row["role"], row["section"], row["text"])
        if key in seen:
            continue
        seen.add(key)
        requirement = {
            "id": f"r{len(requirements) + 1}",
            "category": _category(row["section"]),
            "section": row["section"] or "본문",
            "text": row["text"],
        }
        if row["role"]:
            requirement["role"] = row["role"]
        requirements.append(requirement)
    if not any(row["category"] == "qualifications" for row in requirements):
        warnings.append("자격요건 섹션을 찾지 못했습니다. 공고 원문의 섹션 제목을 확인하세요.")
    if not requirements:
        warnings.append("요건 목록이 비었습니다. 공고 원문을 text로 붙여 넣으세요.")
    deadline = raw.get("deadline") or ""
    title = raw.get("title") or arguments.get("title", "")
    if not title and arguments.get("text"):
        first = next((line.strip() for line in arguments["text"].splitlines() if line.strip()), "")
        title = first[:200]
    return {
        "title": title,
        "organization": raw.get("organization") or arguments.get("organization", ""),
        "deadline": deadline,
        "requirements": requirements,
        "groups": {
            category: [row["text"] for row in requirements if row["category"] == category]
            for category in dict.fromkeys(row["category"] for row in requirements)
        },
        "roles": list(dict.fromkeys(row["role"] for row in requirements if row.get("role"))),
        "text": raw["text"],
        "roleText": raw.get("roleText", ""),
        "source": raw.get("source", ""),
        "warnings": warnings,
    }


def _match(arguments):
    _require_one(arguments, "facts", "resumeText")
    requirements = [text.strip() for text in arguments["requirements"] if text.strip()]
    if not requirements:
        raise ToolError("requirements에 요건 문장을 하나 이상 넣으세요.")
    warnings = []
    if "facts" in arguments and arguments["facts"]:
        facts = [
            {
                "id": fact["id"],
                "text": fact["text"],
                "verified": fact.get("verified") is True,
                "technologies": fact.get("technologies", []),
            }
            for fact in arguments["facts"]
        ]
    else:
        if not arguments.get("resumeText"):
            raise ToolError("facts 또는 resumeText 중 하나를 입력하세요.")
        parsed = parse_resume_text(arguments["resumeText"])
        facts = parsed["facts"]
        warnings.extend(parsed["warnings"])
    if not facts:
        raise ToolError("비교할 사실이 없습니다. 먼저 extract_resume_evidence로 사실을 추출하세요.")
    verified = [fact for fact in facts if fact["verified"]]
    if not verified:
        warnings.append("확인(verified=true)된 사실이 없습니다. 매칭 결과는 후보 기준입니다.")
    result = match(facts, requirements)
    result["factsUsed"] = len(facts)
    result["verifiedFacts"] = len(verified)
    result["warnings"] = warnings + list(result["notes"])
    return result


def _review(arguments):
    answers = []
    seen = set()
    for index, answer in enumerate(arguments["answers"], 1):
        answer_id = answer.get("id") or f"a{index}"
        if answer_id in seen:
            raise ToolError(f"답변 ID '{answer_id}'가 중복됩니다.")
        seen.add(answer_id)
        if len(answer["text"]) > CHAR_LIMIT:
            raise ToolError(f"{answer_id} 답변은 {CHAR_LIMIT:,}자 이하여야 합니다.")
        answers.append(
            {"id": answer_id, "title": answer.get("title", ""), "text": answer["text"]}
        )
    if sum(len(answer["text"]) for answer in answers) > 40_000:
        raise ToolError("답변 합계는 40,000자 이하여야 합니다.")
    format_rules = arguments.get("formatRules") or None
    return review(
        answers,
        [text for text in arguments.get("requirements", []) if text.strip()],
        arguments.get("organization", ""),
        format_rules,
    )


def _style(arguments):
    kind = arguments.get("kind", "self_intro")
    facts = [
        {"id": fact["id"], "text": fact["text"], "verified": fact.get("verified") is True}
        for fact in arguments.get("facts", [])
    ]
    limits = arguments.get("limits") or {}
    result = score_text(arguments["text"], kind, facts)
    counts = count_text(arguments["text"], limits or {"normalize": "NFC"})
    result["counts"] = counts
    result["limits"] = limits
    result["specificityAssessed"] = bool(facts) and any(fact["verified"] for fact in facts)
    result["warnings"] = list(STYLE_LIMITS)
    if not facts:
        result["warnings"].append(
            "facts를 주지 않으면 확인된 사실과 대조하지 못해 구체성 축 40점이 그대로 남습니다. "
            "추출한 사실을 verified=true로 넘기면 이 축을 실제로 계산합니다."
        )
    elif not result["specificityAssessed"]:
        result["warnings"].append(
            "verified=true인 사실이 없어 구체성 축을 대조하지 못했습니다. 확인한 사실만 verified=true로 넘기세요."
        )
    result["nextSteps"] = [
        "highlights의 quote를 원문에서 확인하고, 상투 표현은 확인된 행동·수치로 바꾸세요.",
        "specificity_deficit이 남아 있으면 questions의 질문에 답할 사실을 보강하세요.",
    ]
    return result


HANDLERS = {
    "extract_resume_evidence": _extract,
    "import_job_posting": _posting,
    "match_requirements": _match,
    "committee_review": _review,
    "style_check": _style,
}


def tool_schema(name):
    for tool in TOOLS:
        if tool["name"] == name:
            return tool
    raise ToolError(f"알 수 없는 도구입니다: {name}", "unknown_tool")


def call_tool(name, arguments):
    """Run one tool. Returns the structured result or raises ToolError."""
    schema = tool_schema(name)["inputSchema"]
    if arguments is None:
        arguments = {}
    if not isinstance(arguments, dict):
        raise ToolError("arguments는 객체여야 합니다.")
    validate(schema, arguments)
    try:
        return HANDLERS[name](arguments)
    except FactError as error:
        raise ToolError(error.message, error.code) from None
    except ToolError:
        raise
    except (ValueError, TypeError, KeyError, RecursionError) as error:
        raise ToolError(f"입력 처리 중 오류가 발생했습니다: {error}") from None


def render(result):
    return json.dumps(result, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
