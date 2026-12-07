"""The public builder MCP contract and deterministic validation."""

import json
import unicodedata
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
_INPUT_VALIDATORS = {
    tool["name"]: Draft202012Validator(tool["inputSchema"]) for tool in TOOLS
}
_OUTPUT_VALIDATORS = {
    tool["name"]: Draft202012Validator(tool["outputSchema"]) for tool in TOOLS
}
_MESSAGES = {
    "INVALID_ARGUMENT": "필드 형식과 필수 입력을 확인해 주세요.",
    "LIMIT_EXCEEDED": "처리 한도를 넘었습니다. 입력을 나누어 주세요.",
    "DUPLICATE_ID": "한 목록에 같은 ID를 두 번 넣을 수 없습니다.",
    "INVALID_FILE": "첨부 파일의 형식과 내용을 확인해 주세요.",
    "ENCRYPTED_FILE": "암호가 없는 파일이나 원문 텍스트를 보내 주세요.",
    "NO_TEXT": "추출할 문자를 찾지 못했습니다. 원문 텍스트를 보내 주세요.",
    "SNAPSHOT_REQUIRED": "공고의 담당업무·자격요건을 텍스트로 붙여넣거나 텍스트 PDF를 첨부해 주세요.",
    "NO_REQUIREMENTS": "섹션 제목을 포함한 공고 원문을 보내 주세요.",
    "NO_FACTS": "비교할 사실이 없습니다. 이력서 원문 또는 사실 후보를 보완해 주세요.",
    "QUESTION_MISMATCH": "초안의 답변 ID와 선택한 문항 ID를 다시 연결해 주세요.",
    "UNSAFE_CONTENT": "입력 내용의 검토를 보류했습니다. 해당 입력을 확인하고 정리한 본문을 보내 주세요.",
    "OUTPUT_TOO_LARGE": "응답 한도를 넘었습니다. 입력을 나누어 주세요.",
    "TIMEOUT": "처리 시간이 초과되었습니다. 같은 입력으로 한 번 다시 시도해 주세요.",
    "UNAVAILABLE": "도구를 실행할 수 없습니다. 잠시 후 한 번 다시 시도해 주세요.",
}
_UPPER_BOUNDS = frozenset({"maxLength", "maxItems", "maxProperties", "maximum"})
_BODY_FIELDS = frozenset({"text", "resumeText", "html", "documentBase64"})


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
    if sum(len(answer["text"]) for answer in arguments.get("answers", ())) > 40_000:
        raise ToolFailure("LIMIT_EXCEEDED", "arguments.answers")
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
    if tuple(tool["name"] for tool in TOOLS) != tuple(DEADLINES):
        raise RuntimeError("빌더 도구 목록을 확인하세요.")
    for tool in TOOLS:
        for key in ("inputSchema", "outputSchema"):
            Draft202012Validator.check_schema(tool[key])
