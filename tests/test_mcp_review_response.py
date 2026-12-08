import json
import unittest
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch

from backend.fact_ledger import extract_resume_evidence
from backend.mcp_content_guard import project_result
from backend.mcp_contract import ToolFailure, encode_result, validate_result
from backend.mcp_posting import import_job_posting
from backend.mcp_review_response import REVIEW_MAX_CHARS, fit_review_response
from backend.rubric_review import committee_review
from scripts.mcp_smoke import fixture_a_stages


class CommitteeResponseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        path = Path(__file__).parent / "fixtures/v2/fixture_a.json"
        fixture = json.loads(path.read_text(encoding="utf-8"))
        _, stages = fixture_a_stages(fixture)
        facts = extract_resume_evidence({"text": fixture["resume"]})["facts"]
        fact = next(item for item in facts if "12건" in item["text"])
        posting = import_job_posting({"text": fixture["posting"]})
        rules = posting["submissionRules"]
        application = {
            "selectedRole": fixture["role"],
            "questionSetStatus": "confirmed",
            "questions": posting["questions"],
            "facts": [dict(fact, verified=True)],
            "policy": {
                "source": "posting",
                "quote": rules["blindBasis"],
                "blindMode": rules["blindMode"],
                "blindKinds": rules["blindKinds"],
            },
        }
        requirements = [
            row
            for row in posting["requirements"]
            if row["category"] == "qualifications"
        ]
        cls.expected = fixture["expected"]
        cls.responses = [
            project_result(
                committee_review(
                    {
                        "answers": drafts,
                        "application": application,
                        "organization": posting["organization"],
                        "requirements": requirements,
                    }
                )
            )
            for drafts in stages
        ]

    def assert_keeps_decisions(self, actual, original):
        self.assertEqual(actual["total"], original["total"])
        for field in ("verdict", "counts", "coverage", "reviewedDigest"):
            self.assertEqual(actual["submission"][field], original["submission"][field])
        for before, after in zip(original["personas"], actual["personas"], strict=True):
            self.assertEqual(
                (before["id"], before["score"]), (after["id"], after["score"])
            )
            for old, new in zip(before["criteria"], after["criteria"], strict=True):
                for field in ("id", "level", "weight", "points", "answerId"):
                    self.assertEqual(old[field], new[field])
        for before, after in zip(
            original["submission"]["checks"],
            actual["submission"]["checks"],
            strict=True,
        ):
            self.assertEqual(
                (before["id"], before["status"]), (after["id"], after["status"])
            )
            self.assertEqual(
                len(before["findings"]) + before["omittedFindings"],
                len(after["findings"]) + after["omittedFindings"],
            )

    def test_fixture_a_keeps_all_three_verdicts_and_meets_unicode_limit(self):
        for response, expected in zip(self.responses, self.expected, strict=True):
            with self.subTest(verdict=expected["verdict"]):
                result = fit_review_response(response)
                validate_result("committee_review", result)
                self.assertLessEqual(
                    len(encode_result(result).decode()), REVIEW_MAX_CHARS
                )
                self.assertEqual(
                    encode_result(result), encode_result(fit_review_response(response))
                )
                self.assert_keeps_decisions(result, response)
                self.assertEqual(result["submission"]["verdict"], expected["verdict"])
                self.assertEqual(
                    result["submission"]["counts"]["blocking"], expected["blocking"]
                )
                self.assertEqual(
                    result["submission"]["counts"]["warnings"], expected["warnings"]
                )

    def test_compaction_prioritizes_blocking_rows_and_preserves_valid_projection_paths(
        self,
    ):
        response = deepcopy(self.responses[0])
        changes = list(response.get("projectedFields", []))
        for index, check in enumerate(response["submission"]["checks"]):
            item = check["findings"][0]
            if item["severity"] != "warning":
                continue
            check["findings"] = [dict(item, quote="시험 근거 " * 10) for _ in range(10)]
            changes.extend(
                {
                    "path": f"/submission/checks/{index}/findings/{row}/quote",
                    "flattened": False,
                    "truncated": True,
                }
                for row in range(10)
            )
        response["projectedFields"] = changes
        response["submission"]["counts"]["warnings"] = 40
        untouched = deepcopy(response)
        result = fit_review_response(response)
        self.assertEqual(response, untouched)
        validate_result("committee_review", result)
        self.assertLessEqual(len(encode_result(result).decode()), REVIEW_MAX_CHARS)
        self.assert_keeps_decisions(result, response)
        for check in result["submission"]["checks"]:
            if check["status"] == "fail":
                self.assertEqual(check["findings"][0]["severity"], "blocking")
        self.assertTrue(
            any(check["omittedFindings"] for check in result["submission"]["checks"])
        )
        for item in result.get("projectedFields", []):
            value = result
            for part in item["path"].split("/")[1:]:
                value = value[int(part) if isinstance(value, list) else part]
            self.assertIsInstance(value, str)
            self.assertTrue(value)

    def test_invariants_that_cannot_fit_raise_the_standard_error(self):
        with (
            patch("backend.mcp_review_response.REVIEW_MAX_CHARS", 500),
            self.assertRaises(ToolFailure) as caught,
        ):
            fit_review_response(self.responses[0])
        self.assertEqual(caught.exception.code, "OUTPUT_TOO_LARGE")
