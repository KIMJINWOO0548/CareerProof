"""Offline MCP operations on explicit inputs. No access to session or task state."""

import json
import os
import re
import shutil
import subprocess
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
MAX_BYTES = 1024 * 1024
RUNNER = """
import { runProofTool } from "./frontend/proof-tools.js";
let data = "";
for await (const chunk of process.stdin.setEncoding("utf8")) data += chunk;
const { name, args } = JSON.parse(data);
const result = JSON.stringify(await runProofTool(name, args));
if (Buffer.byteLength(result) > 1048576) process.exit(1);
process.stdout.write(result);
"""


def record(**fields):
    return {
        "type": "object",
        "properties": fields,
        "required": list(fields),
        "additionalProperties": False,
    }


def array(items, maximum, minimum=0):
    return {"type": "array", "items": items, "minItems": minimum, "maxItems": maximum}


def string(maximum=50000):
    return {"type": "string", "maxLength": maximum, "minLength": 1, "pattern": r"\S"}


def tool(name, description, inputs, outputs):
    return {
        "name": name,
        "description": description,
        "inputSchema": inputs,
        "outputSchema": outputs,
        "annotations": {"readOnlyHint": True, "openWorldHint": False},
    }


FACT_ID = {**string(100), "pattern": r"^[A-Za-z0-9_-]+$"}
SELECTED = {**array(FACT_ID, 500, 1), "uniqueItems": True}
FACT = record(id=FACT_ID, text=string(4000), verified={"type": "boolean"})
EVIDENCE = {"facts": array(FACT, 500), "selectedIds": {**SELECTED, "minItems": 0}}
DRAFT = {
    "question": string(1000),
    "limit": {"type": "integer", "minimum": 1, "maximum": 50000},
}
OPTIONAL_TEXT = {"type": "string", "maxLength": 50000}
SCORE = {"type": "integer", "minimum": 0, "maximum": 100}
OFFSET = {"type": "integer", "minimum": 0, "maximum": 100000}
INTERVIEW = {
    **EVIDENCE,
    "mode": {"type": "string", "enum": ["job", "followup", "behavioral", "english"]},
    "question": string(),
    "text": OPTIONAL_TEXT,
}

TOOLS = [
    tool(
        "parse_posting",
        "Extract requirements and questions from supplied job posting text locally. "
        "No URL fetch. A null limit means the character limit is unknown.",
        record(text=string()),
        record(
            requirements=array(
                record(
                    text=string(),
                    level={
                        "type": "string",
                        "enum": ["required", "preferred", "unclassified"],
                    },
                ),
                10000,
            ),
            questions=array(
                record(
                    title=string(1000),
                    limit={"type": ["integer", "null"], "minimum": 1},
                ),
                10000,
            ),
        ),
    ),
    tool(
        "generate_draft",
        "Build an offline draft from selected, verified facts only. Supply opaque IDs, "
        "never personal identifiers. Returns sentence-level fact references and warnings.",
        record(**DRAFT, facts=array(FACT, 500, 1), selectedIds=SELECTED),
        record(
            text=OPTIONAL_TEXT,
            sentences=array(record(text=string(), factIds=SELECTED), 50000),
            warnings=array(string(), 500),
        ),
    ),
    tool(
        "review_draft",
        "Offline, advisory review with four perspectives. Higher risk means more "
        "unsupported claims. Offsets are UTF-16 positions in masked text. No edits applied.",
        record(**DRAFT, **EVIDENCE, text=OPTIONAL_TEXT, posting=OPTIONAL_TEXT),
        record(
            score=SCORE,
            **{"pass": {"type": "boolean"}},
            fit={**SCORE, "type": ["integer", "null"]},
            requirements=array(
                record(
                    text=string(),
                    level={"type": "string", "enum": ["required", "preferred"]},
                    scored={"type": "boolean"},
                    status={
                        "type": "string",
                        "enum": ["covered", "partial", "missing"],
                    },
                    factIds={**SELECTED, "minItems": 0},
                    reason=string(),
                ),
                10000,
            ),
            specificity=SCORE,
            writing=SCORE,
            risk=SCORE,
            issues=array(record(start=OFFSET, end=OFFSET, reason=string()), 50000),
            feedback=array(
                record(
                    persona=string(100),
                    comment=string(),
                    start=OFFSET,
                    end=OFFSET,
                    suggestion=OPTIONAL_TEXT,
                ),
                4,
                4,
            ),
        ),
    ),
    tool(
        "interview_questions",
        "Generate offline interview questions and examples from the supplied application, "
        "posting and selected evidence. English mode uses short practice sentences.",
        record(**INTERVIEW, posting=OPTIONAL_TEXT),
        record(
            questions=array(
                record(
                    question=string(),
                    intent=string(),
                    factIds=EVIDENCE["selectedIds"],
                    outline=array(string(), 10, 1),
                    example=array(string(), 4),
                ),
                500,
            )
        ),
    ),
    tool(
        "evaluate_answer",
        "Assess a supplied practice answer locally against the question and selected facts. "
        "Scores are heuristic. Returns feedback and follow-up questions.",
        record(**INTERVIEW, answer=string()),
        record(
            score=SCORE,
            grounding=SCORE,
            specificity=SCORE,
            length=SCORE,
            intent=SCORE,
            feedback=array(string(), 500),
            followups=array(string(), 500),
        ),
    ),
    tool(
        "company_brief",
        "Summarize supplied job text, requirements and evidence gaps locally. "
        "No browsing or independent verification. Supply the original HTTPS source "
        "and ISO check date or empty strings when unknown.",
        record(
            **EVIDENCE,
            company={"type": "string", "maxLength": 200},
            role={"type": "string", "maxLength": 200},
            posting=OPTIONAL_TEXT,
            source={
                "type": "string",
                "maxLength": 4096,
                "pattern": r"^(?:https://[^\s\\]+)?$",
            },
            checkedOn={
                "type": "string",
                "maxLength": 10,
                "pattern": r"^(?:[0-9]{4}-[0-9]{2}-[0-9]{2})?$",
            },
        ),
        record(
            items=array(
                record(
                    kind=string(100),
                    text=string(),
                    source={"type": "string", "maxLength": 4096},
                    checkedOn={"type": "string", "maxLength": 10},
                    factIds=EVIDENCE["selectedIds"],
                ),
                10000,
            )
        ),
    ),
]
BY_NAME = {item["name"]: item for item in TOOLS}


def valid(value, schema):
    """Check the closed subset of JSON Schema declared by these tools."""
    kind = schema["type"]
    if isinstance(kind, list):
        return any(valid(value, {**schema, "type": t}) for t in kind)
    if kind == "null":
        return value is None
    if kind == "boolean":
        return type(value) is bool
    if kind == "object":
        fields = schema["properties"]
        return (
            isinstance(value, dict)
            and value.keys() == fields.keys()
            and all(valid(value[k], field) for k, field in fields.items())
        )
    if kind == "array":
        return (
            isinstance(value, list)
            and schema["minItems"] <= len(value) <= schema["maxItems"]
            and all(valid(item, schema["items"]) for item in value)
            and (not schema.get("uniqueItems") or len(set(value)) == len(value))
        )
    if kind == "string":
        return (
            isinstance(value, str)
            and schema.get("minLength", 0)
            <= len(value)
            <= schema.get("maxLength", MAX_BYTES)
            and ("enum" not in schema or value in schema["enum"])
            and (
                "pattern" not in schema
                or re.search(schema["pattern"], value) is not None
            )
        )
    if kind == "integer":
        return (
            type(value) is int
            and value >= schema.get("minimum", 0)
            and value <= schema.get("maximum", 2**53 - 1)
        )
    return False


def run_node(payload, permission):
    bundled = ROOT.parent / "runtime" / "node" / "node.exe"
    node = bundled if ROOT.name == "app" and bundled.is_file() else shutil.which("node")
    if not node:
        raise FileNotFoundError("Node.js is unavailable")
    return subprocess.run(
        [
            node,
            permission,
            "--allow-fs-read=./frontend",
            "--allow-fs-read=./package.json",
            "--max-old-space-size=192",
            "--input-type=module",
            "--eval",
            RUNNER,
        ],
        cwd=ROOT,
        env={k: os.environ[k] for k in ("SystemRoot", "WINDIR") if k in os.environ},
        input=payload,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        timeout=12,
        check=True,
    )


def validate_draft(reply, args):
    # The offline generator only copies complete, verified entries. A valid ID
    # alone must not authorize a new claim or omission of a qualifying sentence.
    facts = {f["id"]: f["text"].strip().strip("\ufeff").strip() for f in args["facts"]}
    cited = {}
    text = reply["text"]
    whitespace = re.compile(r"[\s\ufeff]*")
    cursor = 0
    for sentence in reply["sentences"]:
        for ref in sentence["factIds"]:
            if ref not in facts or sentence["text"] not in facts[ref]:
                raise ValueError("Unexpected evidence reference")
            cited[ref] = facts[ref]
        cursor = whitespace.match(text, cursor).end()
        if not text.startswith(sentence["text"], cursor):
            raise ValueError("Missing sentence attribution")
        cursor += len(sentence["text"])
    if whitespace.match(text, cursor).end() != len(text) or text != "\n".join(
        cited.values()
    ):
        raise ValueError("Unattributed draft text")


def execute(name, args):
    contract = BY_NAME[name]
    if not valid(args, contract["inputSchema"]):
        raise ValueError("Invalid arguments")
    if name == "company_brief":
        if args["checkedOn"]:
            date.fromisoformat(args["checkedOn"])
        if args["source"]:
            url = urlsplit(args["source"])
            if (
                not url.hostname
                or url.username is not None
                or url.port not in (None, 443)
            ):
                raise ValueError("Invalid source URL")
    if "selectedIds" in args:
        facts = {fact["id"]: fact for fact in args["facts"]}
        ids = args["selectedIds"]
        if len(facts) != len(args["facts"]) or not all(
            ref in facts and facts[ref]["verified"] for ref in ids
        ):
            raise ValueError("Invalid evidence selection")
        args = {**args, "facts": [facts[ref] for ref in ids]}
    payload = json.dumps({"name": name, "args": args}, ensure_ascii=False).encode()
    if len(payload) > MAX_BYTES:
        raise ValueError("Request too large")
    try:
        result = run_node(payload, "--permission")
    except subprocess.CalledProcessError as error:
        # Node 22.12 still needs the original flag. Exit 9 means an invalid CLI option.
        if error.returncode != 9:
            raise
        result = run_node(payload, "--experimental-permission")
    if len(result.stdout) > MAX_BYTES:
        raise ValueError("Reply too large")
    reply = json.loads(result.stdout.decode("utf-8"))
    if not valid(reply, contract["outputSchema"]):
        raise ValueError("Reply does not match contract")
    if name == "generate_draft":
        validate_draft(reply, args)
    elif name in ("interview_questions", "company_brief", "review_draft"):
        selected = set(args["selectedIds"])
        field = {
            "interview_questions": "questions",
            "company_brief": "items",
            "review_draft": "requirements",
        }[name]
        rows = reply[field]
        if any(not selected.issuperset(row["factIds"]) for row in rows):
            raise ValueError("Unexpected evidence reference")
        if name == "company_brief" and any(
            row[key] not in ("", args[key])
            for row in rows
            for key in ("source", "checkedOn")
        ):
            raise ValueError("Unexpected citation")
    return reply
