"""The public builder MCP contract and deterministic validation."""

import json
import os
import unicodedata
from copy import deepcopy
from pathlib import Path

from jsonschema import Draft202012Validator

PAYLOAD_LIMIT = 512 * 1024
POSTING_PDF_DEADLINE = 10
DEADLINES = {
    "extract_resume_evidence": 10,
    "import_job_posting": 3,
    "match_requirements": 3,
    "committee_review": 5,
    "style_check": 3,
}
TOOLS = tuple(
    json.loads(
        Path(__file__).with_name("mcp_contracts.json").read_text(encoding="utf-8")
    )
)

# Only display fields with an independent evidence reference belong here.
# Posting question, policy and fact text are also inputs to later tools.
COMPACT_QUOTE_PATHS = {
    "match_requirements": (
        ("requirements", "*", "evidence", "*", "quote"),
        ("cards", "*", "postingQuote"),
        ("cards", "*", "evidence", "*", "quote"),
    ),
    "committee_review": (
        ("personas", "*", "criteria", "*", "quote"),
        ("submission", "checks", "*", "findings", "*", "quote"),
        ("submission", "checks", "*", "findings", "*", "sourceQuote"),
        ("submission", "checks", "*", "findings", "*", "related", "quote"),
        ("defenseQuestions", "*", "quote"),
    ),
    "style_check": (
        ("highlights", "*", "quote"),
        ("lengthPlan", "trimCandidates", "*", "quote"),
        ("numericEvidence", "checks", "*", "evidence", "*", "quote"),
        ("revisionCheck", "lostEvidence", "*", "quote"),
    ),
}


def _quote_parent(schema, path):
    def resolve(node):
        if "$ref" in node:
            return schema["$defs"][node["$ref"].removeprefix("#/$defs/")]
        return node

    parent = schema
    for part in path:
        parent = resolve(parent["items"] if part == "*" else parent["properties"][part])
    return parent


def _compact_output_schema(schema, paths):
    compact = deepcopy(schema)
    for *parents, field in paths:
        container = _quote_parent(compact, parents)
        del container["properties"][field]
        required = container.get("required", [])
        if field in required:
            required.remove(field)
    return compact


def tools_for_profile(*, compact_quotes=False):
    if not compact_quotes:
        return TOOLS
    return tuple(
        dict(
            tool,
            outputSchema=_compact_output_schema(
                tool["outputSchema"], COMPACT_QUOTE_PATHS[tool["name"]]
            ),
        )
        if tool["name"] in COMPACT_QUOTE_PATHS
        else tool
        for tool in TOOLS
    )


_QUOTE_SETTING = os.environ.get("CAREERPROOF_COMPACT_QUOTES", "0")
if _QUOTE_SETTING not in {"0", "1"}:
    raise RuntimeError("CAREERPROOF_COMPACT_QUOTES requires 0 or 1")
COMPACT_QUOTES = _QUOTE_SETTING == "1"
PUBLIC_TOOLS = tools_for_profile(compact_quotes=COMPACT_QUOTES)
_INPUT_VALIDATORS = {
    tool["name"]: Draft202012Validator(tool["inputSchema"]) for tool in TOOLS
}
_OUTPUT_VALIDATORS = {
    tool["name"]: Draft202012Validator(tool["outputSchema"]) for tool in PUBLIC_TOOLS
}
_MESSAGES = {
    "INVALID_ARGUMENT": "필드 형식 또는 필수 입력이 계약과 다릅니다.",
    "LIMIT_EXCEEDED": "처리 한도를 넘었습니다. 입력 분할이 필요합니다.",
    "DUPLICATE_ID": "한 목록에 같은 ID를 두 번 넣을 수 없습니다.",
    "INVALID_FILE": "첨부 파일의 형식과 내용이 일치하지 않거나 지원 범위를 벗어났습니다.",
    "ENCRYPTED_FILE": "암호가 없는 파일 또는 원문 텍스트가 필요합니다.",
    "NO_TEXT": "추출할 문자를 찾지 못했습니다. 원문 텍스트가 필요합니다.",
    "SNAPSHOT_REQUIRED": "공고의 담당업무·자격요건을 담은 원문 텍스트 또는 텍스트 PDF가 필요합니다.",
    "NO_REQUIREMENTS": "섹션 제목을 포함한 공고 원문이 필요합니다.",
    "NO_FACTS": "비교할 사실이 없습니다. 이력서 원문 또는 사실 후보가 필요합니다.",
    "QUESTION_MISMATCH": "초안의 답변 ID와 선택한 문항 ID가 연결되지 않았습니다.",
    "UNSAFE_CONTENT": "자료의 검토를 보류했습니다. 확인을 마친 본문이 필요합니다.",
    "OUTPUT_TOO_LARGE": "응답 한도를 넘었습니다. 입력 분할이 필요합니다.",
    "TIMEOUT": "처리 시간이 초과되었습니다.",
    "UNAVAILABLE": "도구를 사용할 수 없는 상태입니다.",
}
_UPPER_BOUNDS = frozenset({"maxLength", "maxItems", "maxProperties", "maximum"})
_BODY_FIELDS = frozenset(
    {"text", "resumeText", "html", "documentBase64", "postingText"}
)


class ToolFailure(Exception):
    def __init__(self, code, field="", message="", retryable=False):
        super().__init__(code)
        self.code = code
        self.field = field
        self.message = message or _MESSAGES[code]
        self.retryable = retryable

    def as_dict(self):
        return {
            "code": self.code,
            "field": self.field,
            "message": self.message,
            "retryable": self.retryable,
        }


def normalize_text(text):
    return unicodedata.normalize("NFC", text.replace("\r\n", "\n").replace("\r", "\n"))


def tool_timeout(name, arguments):
    if name == "import_job_posting" and "documentBase64" in arguments:
        return POSTING_PDF_DEADLINE
    return DEADLINES[name]


def argument_field(path):
    return "arguments" + "".join(
        f"[{part}]" if isinstance(part, int) else f".{part}" for part in path
    )


def iter_text(value, path=()):
    if isinstance(value, str):
        yield path, value
    elif isinstance(value, list):
        for index, item in enumerate(value):
            yield from iter_text(item, (*path, index))
    elif isinstance(value, dict):
        for key in sorted(value):
            yield from iter_text(value[key], (*path, key))


def _check_text(arguments):
    for path, value in iter_text(arguments):
        if path and path[-1] in _BODY_FIELDS and not value.strip():
            raise ToolFailure("INVALID_ARGUMENT", argument_field(path))
        try:
            value.encode("utf-8")
        except UnicodeError:
            raise ToolFailure("INVALID_ARGUMENT", argument_field(path)) from None


def validate_input(name, arguments):
    if (
        name == "import_job_posting"
        and isinstance(arguments, dict)
        and "url" in arguments
        and not arguments.keys() & {"html", "text", "documentBase64", "filename"}
    ):
        raise ToolFailure("SNAPSHOT_REQUIRED", "arguments.url")
    error = next(_INPUT_VALIDATORS[name].iter_errors(arguments), None)
    if error:
        # Validation exception text can contain the original input.
        code = (
            "LIMIT_EXCEEDED" if error.validator in _UPPER_BOUNDS else "INVALID_ARGUMENT"
        )
        raise ToolFailure(code, argument_field(error.absolute_path))
    _check_text(arguments)
    answer_chars = sum(len(answer["text"]) for answer in arguments.get("answers", ()))
    if answer_chars > 40_000:
        raise ToolFailure("LIMIT_EXCEEDED", "arguments.answers")
    form_entries = arguments.get("formCheck", {}).get("entries", ())
    if answer_chars + sum(len(entry["value"]) for entry in form_entries) > 40_000:
        raise ToolFailure("LIMIT_EXCEEDED", "arguments.formCheck.entries")
    id_lists = [
        ((key,), arguments.get(key, ())) for key in ("facts", "requirements", "answers")
    ]
    if "application" in arguments:
        id_lists.append(
            (("application", "facts"), arguments["application"].get("facts", ()))
        )
    for path, items in id_lists:
        ids = set()
        for index, item in enumerate(items):
            identity = item["id"]
            if identity in ids:
                raise ToolFailure("DUPLICATE_ID", argument_field((*path, index, "id")))
            if not identity.strip():
                raise ToolFailure(
                    "INVALID_ARGUMENT", argument_field((*path, index, "id"))
                )
            ids.add(identity)


def validate_result(name, value):
    error = next(_OUTPUT_VALIDATORS[name].iter_errors(value), None)
    if error:
        if error.validator in _UPPER_BOUNDS:
            raise ToolFailure("LIMIT_EXCEEDED")
        raise ToolFailure("UNAVAILABLE", retryable=True)


def encode_result(value):
    payload = json.dumps(
        value,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
        allow_nan=False,
    ).encode("utf-8")
    if len(payload) > PAYLOAD_LIMIT:
        raise ToolFailure("OUTPUT_TOO_LARGE")
    return payload


def verify_contract():
    if tuple(tool["name"] for tool in PUBLIC_TOOLS) != tuple(DEADLINES):
        raise RuntimeError("빌더 도구 목록을 확인하세요.")
    for tool in PUBLIC_TOOLS:
        for key in ("inputSchema", "outputSchema"):
            Draft202012Validator.check_schema(tool[key])
