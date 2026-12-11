import json
import re
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator

from backend.mcp_contract import (
    COMPACT_QUOTE_PATHS,
    TOOLS,
    ToolFailure,
    encode_result,
    tool_timeout,
    tools_for_profile,
    validate_input,
)


class ContractTests(unittest.TestCase):
    def test_source_check_accepts_only_a_bounded_resume_snapshot(self):
        tools = {tool["name"]: tool for tool in TOOLS}
        for name in (
            "match_requirements",
            "style_check",
            "committee_review",
            "propose_verified_patches",
            "export_submission_pack",
        ):
            with self.subTest(tool=name):
                field = tools[name]["inputSchema"]["properties"]["sourceCheck"]
                validator = Draft202012Validator(field)
                validator.validate({"resumeText": "가" * 100_000})
                for invalid in (
                    {},
                    {"url": "https://example.test"},
                    {"resumeText": "가" * 100_001},
                ):
                    self.assertFalse(validator.is_valid(invalid))
        with self.assertRaises(ToolFailure):
            validate_input(
                "style_check", {"text": "초안", "sourceCheck": {"resumeText": "  "}}
            )
        from tests.test_builder_mcp_analysis import fact, requirement

        match = {
            "requirements": [requirement("시험 경험")],
            "sourceCheck": {"resumeText": "원문"},
        }
        validate_input("match_requirements", {**match, "facts": [fact("시험 경험")]})
        with self.assertRaises(ToolFailure):
            validate_input("match_requirements", {**match, "resumeText": "원문"})

    def test_source_actions_reject_unbound_or_contradictory_replacements(self):
        statuses = (
            "supported",
            "contradicted",
            "source_conflict",
            "indeterminate",
            "not_assessed",
        )
        ref = {"factId": "f1", "role": "claim", "sourceSpan": {"start": 5, "end": 8}}
        for compact in (False, True):
            for tool in tools_for_profile(compact_quotes=compact):
                if tool["name"] not in ("committee_review", "style_check"):
                    continue
                schema = tool["outputSchema"]
                validator = Draft202012Validator(
                    {
                        "$defs": schema["$defs"],
                        **schema["properties"]["sourceAssessment"],
                    }
                )
                for status in statuses:
                    for action in ("keep", "confirm_source", "propose_value"):
                        for replacement in (False, True):
                            item = {
                                "answerId": "a1",
                                "claimSpan": {"start": 0, "end": 3},
                                "status": status,
                                "reasonCode": "SOURCE_TEST",
                                "action": action,
                                "refs": [ref],
                            }
                            if replacement:
                                item["replacement"] = "20%"
                            assessment = {
                                "scope": "resume_text",
                                "ruleVersion": "source-check-1",
                                "counts": {s: int(status == s) for s in statuses},
                                "items": [item],
                                "omittedItems": 0,
                            }
                            valid = (
                                action == "keep"
                                and status == "supported"
                                or action == "confirm_source"
                                and status != "supported"
                                or action == "propose_value"
                                and status == "contradicted"
                            ) and replacement == (action == "propose_value")
                            with self.subTest(
                                tool=tool["name"],
                                compact=compact,
                                status=status,
                                action=action,
                                replacement=replacement,
                            ):
                                self.assertEqual(validator.is_valid(assessment), valid)
                                if valid and action != "confirm_source":
                                    item["refs"] = [
                                        {
                                            "role": "correction",
                                            "sourceSpan": ref["sourceSpan"],
                                        }
                                    ]
                                    self.assertFalse(validator.is_valid(assessment))

    def test_style_document_kind_uses_only_document_codes(self):
        tool = next(tool for tool in TOOLS if tool["name"] == "style_check")
        description = tool["inputSchema"]["properties"]["kind"]["description"]
        self.assertIn("self_intro", description)
        self.assertIn("career_desc", description)
        for value in ({}, {"kind": "self_intro"}, {"kind": "career_desc"}):
            validate_input("style_check", {"text": "시험을 검증했습니다.", **value})
        with self.assertRaises(ToolFailure) as invalid:
            validate_input(
                "style_check", {"text": "시험을 검증했습니다.", "kind": "자소서"}
            )
        self.assertEqual(invalid.exception.code, "INVALID_ARGUMENT")

    def test_compact_catalog_validates_references_without_display_quotes(self):
        from backend.mcp_content_guard import project_result
        from backend.requirement_match import match_requirements
        from tests.test_builder_mcp_analysis import fact, requirement

        compact = {
            tool["name"]: tool for tool in tools_for_profile(compact_quotes=True)
        }
        for tool in TOOLS:
            self.assertEqual(tool["inputSchema"], compact[tool["name"]]["inputSchema"])
            Draft202012Validator.check_schema(compact[tool["name"]]["outputSchema"])
        raw = match_requirements(
            {
                "facts": [fact("제가 안전 인터록 시험 12건을 수행했습니다.")],
                "requirements": [requirement("안전 인터록 시험 경험")],
            }
        )
        public = project_result(
            raw, omit_quotes=COMPACT_QUOTE_PATHS["match_requirements"]
        )
        Draft202012Validator(compact["match_requirements"]["outputSchema"]).validate(
            public
        )
        self.assertNotIn("postingQuote", public["cards"][0])
        self.assertIn("factId", public["cards"][0]["evidence"][0])

    def test_public_metadata_uses_function_descriptions(self):
        def descriptions(node):
            if isinstance(node, dict):
                for key, child in node.items():
                    if key in {"description", "title"} and isinstance(child, str):
                        yield child
                    else:
                        yield from descriptions(child)
            elif isinstance(node, list):
                for child in node:
                    yield from descriptions(child)

        for tool in TOOLS:
            with self.subTest(tool=tool["name"]):
                for text in descriptions(tool):
                    self.assertNotRegex(
                        text, r"하세요|해 주세요|하십시오|반드시|주의|권고"
                    )

    def test_catalog_matches_reviewed_schema(self):
        design = (
            Path(__file__).resolve().parents[1] / "docs/specs/bemyagent-mcp-design.md"
        )
        blocks = re.findall(
            r"^```json\n(.*?)\n```",
            design.read_text(encoding="utf-8"),
            re.MULTILINE | re.DOTALL,
        )
        expected = [
            item for raw in blocks if "inputSchema" in (item := json.loads(raw))
        ]
        annotations = {
            "readOnlyHint": True,
            "destructiveHint": False,
            "idempotentHint": True,
            "openWorldHint": False,
        }
        self.assertEqual(len(expected), 5)
        self.assertEqual(
            list(TOOLS[:5]), [dict(tool, annotations=annotations) for tool in expected]
        )
        self.assertEqual(
            [tool["name"] for tool in TOOLS[5:]],
            ["propose_verified_patches", "export_submission_pack"],
        )

    def test_publishing_inputs_require_source_and_review_fields(self):
        validate_input(
            "propose_verified_patches", {"answerId": "a1", "text": "초안", "facts": []}
        )
        for name, args in [
            ("propose_verified_patches", {"answerId": "a1", "text": "초안"}),
            ("export_submission_pack", {"companyName": "새빛", "answers": []}),
        ]:
            with self.subTest(name=name), self.assertRaises(ToolFailure):
                validate_input(name, args)

    def test_validation_errors_are_stable_and_do_not_echo_input(self):
        cases = [
            (
                "import_job_posting",
                {"url": "https://example.test/secret"},
                "SNAPSHOT_REQUIRED",
            ),
            ("style_check", {"text": " \r\n"}, "INVALID_ARGUMENT"),
            ("style_check", {"text": None}, "INVALID_ARGUMENT"),
            ("style_check", {"text": "x" * 16001}, "LIMIT_EXCEEDED"),
            ("style_check", {"text": "\ud800"}, "INVALID_ARGUMENT"),
            ("style_check", {"text": "abc", "SECRET": "hidden"}, "INVALID_ARGUMENT"),
            (
                "extract_resume_evidence",
                {"text": "abc", "filename": "x.pdf"},
                "INVALID_ARGUMENT",
            ),
            (
                "committee_review",
                {"answers": [{"id": "a1", "text": "abc"}] * 2},
                "DUPLICATE_ID",
            ),
        ]
        for name, args, code in cases:
            with self.subTest(name=name, code=code):
                with self.assertRaises(ToolFailure) as raised:
                    validate_input(name, args)
                error = raised.exception.as_dict()
                self.assertEqual(error["code"], code)
                self.assertFalse(error["retryable"])
                self.assertNotIn("SECRET", json.dumps(error))

    def test_posting_input_modes_are_exclusive(self):
        pdf = {"filename": "posting.pdf", "documentBase64": "JVBERg=="}
        url = {"url": "https://example.test/posting"}
        validate_input("import_job_posting", pdf | url)
        for args in (pdf | {"text": "본문"}, {"filename": "posting.pdf"} | url):
            with self.subTest(args=args), self.assertRaises(ToolFailure) as failure:
                validate_input("import_job_posting", args)
            self.assertEqual(failure.exception.code, "INVALID_ARGUMENT")
        self.assertEqual(tool_timeout("import_job_posting", pdf | url), 10)
        self.assertEqual(tool_timeout("import_job_posting", {"text": "본문"} | url), 3)

    def test_canonical_unicode_and_payload_bound(self):
        self.assertEqual(
            encode_result({"z": "한글", "a": 1}),
            '{"a":1,"z":"한글"}'.encode(),
        )
        with self.assertRaises(ToolFailure) as raised:
            encode_result({"z": "가" * (180 * 1024)})
        self.assertEqual(raised.exception.as_dict()["code"], "OUTPUT_TOO_LARGE")
