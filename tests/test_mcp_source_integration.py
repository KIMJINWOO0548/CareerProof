"""Source-checked decisions across revisions, committee review and pasted fields."""

import json
import unittest
from pathlib import Path

from backend.mcp_contract import ToolFailure, encode_result
from backend.mcp_tools import call_tool
from tests.test_builder_mcp_analysis import requirement
from tests.test_mcp_advanced_cases import revision
from tests.test_mcp_evidence_retention import INTRO, compress
from tests.test_mcp_form_comparison import (
    LATENCY,
    TRIALS,
    compare_arguments,
    form_fixture,
)

WITHDRAWAL = "이 수치는 측정 오류로 철회했고 개인 성과에서 제외했습니다."
MEASURED = "제가 결제 API의 평균 응답 시간을 500ms에서 400ms로 줄였습니다."


def application(line):
    args, _ = form_fixture()
    resume = f"프로젝트\n- {line}\n- {TRIALS}"
    ledger = call_tool("extract_resume_evidence", {"text": resume})
    # Omitting the correction from the confirmed ledger must never erase it
    # from the underlying line the tool actually checks.
    args["application"]["facts"] = [
        dict(f, verified=True) for f in ledger["facts"] if "철회" not in f["text"]
    ]
    args["sourceCheck"] = {"resumeText": resume}
    return args


class SourceIntegrationTests(unittest.TestCase):
    def test_twelve_paired_controls_through_style_and_patch_tools(self):
        cases = json.loads(
            (Path(__file__).parent / "fixtures/v2/source_pairs.json").read_text(
                encoding="utf-8"
            )
        )
        self.assertEqual(len({case["id"] for case in cases}), 12)
        for case in cases:
            for group in ("risk", "control"):
                with self.subTest(case=case["id"], group=group):
                    lines = case[group]
                    resume = "프로젝트\n" + "\n".join("- " + line for line in lines)
                    ledger_lines = (
                        case.get("riskLedger", lines) if group == "risk" else lines
                    )
                    source = "프로젝트\n" + "\n".join(
                        "- " + line for line in ledger_lines
                    )
                    ledger = call_tool("extract_resume_evidence", {"text": source})
                    confirmed = not (group == "risk" and case.get("riskUnconfirmed"))
                    facts = [
                        dict(f, verified=bool(confirmed))
                        for f in ledger["facts"]
                        if not (
                            group == "risk"
                            and case.get("omitContaining", "\0") in f["text"]
                        )
                    ]
                    args = {
                        "text": case["draft"],
                        "facts": facts,
                        "sourceCheck": {"resumeText": resume},
                    }
                    result = call_tool("style_check", args)
                    patches = call_tool(
                        "propose_verified_patches", {"answerId": "a1", **args}
                    )["patches"]
                    replacements = [
                        c["replacement"]
                        for c in result["numericEvidence"]["checks"]
                        if "replacement" in c
                    ]
                    expected = [] if group == "risk" else [case["after"]]
                    self.assertEqual(replacements, expected)
                    self.assertEqual([p["after"] for p in patches], expected)
                    for patch in patches:
                        self.assertEqual(
                            args["text"][patch["start"] : patch["end"]], patch["before"]
                        )
                        self.assertTrue(patch["citedFactIds"])

    def test_retraction_preserves_format_and_copy_but_disallows_q1_keep(self):
        args = application(LATENCY + " " + WITHDRAWAL)
        # Only the first decimal claim is withdrawn; the next bullet remains usable.
        form = {"mode": "baseline", "keep": []}
        review = call_tool("committee_review", {**args, "formCheck": form})
        submission = review["submission"]
        self.assertEqual(submission["formatVerdict"], "ready")
        self.assertEqual(submission["verdict"], "needs_fix")
        self.assertEqual(submission["claimCoverage"]["pending"], 1)
        self.assertEqual(submission["claimCoverage"]["matched"], 1)
        self.assertLessEqual(len(encode_result(review).decode()), 5_500)
        items = review["sourceAssessment"]["items"]
        self.assertTrue(
            any(
                i["questionId"] == "q1" and i["action"] == "confirm_source"
                for i in items
            )
        )
        copied = compare_arguments(
            args, [], review["formComparison"], {"q1": LATENCY, "q2": TRIALS}
        )
        current = call_tool("committee_review", copied)
        self.assertEqual(current["formComparison"]["counts"]["identical"], 2)
        self.assertEqual(current["submission"]["claimCoverage"]["pending"], 1)
        fid = next(f["id"] for f in args["application"]["facts"] if "20%" in f["text"])
        start = LATENCY.index("20%")
        keep = [
            {
                "questionId": "q1",
                "answerId": "a1",
                "factId": fid,
                "start": start,
                "end": start + 3,
            }
        ]
        with self.assertRaises(ToolFailure):
            call_tool("committee_review", {**args, "formCheck": {**form, "keep": keep}})

    def test_changed_source_invalidates_previous_form_registration(self):
        args = application(LATENCY)
        initial = call_tool(
            "committee_review", {**args, "formCheck": {"mode": "baseline", "keep": []}}
        )
        changed = application(LATENCY + " " + WITHDRAWAL)
        req = compare_arguments(
            changed, [], initial["formComparison"], {"q1": LATENCY, "q2": TRIALS}
        )
        current = call_tool("committee_review", req)
        self.assertEqual(current["formComparison"]["status"], "stale")

    def test_retraction_cannot_validate_a_numeric_revision(self):
        args = application(LATENCY + " " + WITHDRAWAL)
        fact = next(f for f in args["application"]["facts"] if "20%" in f["text"])
        edited = revision(
            LATENCY.replace("20%", "25%"),
            fact,
            requirement("시험"),
            before="25%",
            after="20%",
        )
        result = call_tool(
            "style_check", {**edited, "sourceCheck": args["sourceCheck"]}
        )
        self.assertEqual(result["numericEvidence"]["status"], "review_required")
        self.assertEqual(result["revisionCheck"]["status"], "review_required")
        self.assertNotIn("replacement", result["numericEvidence"]["checks"][0])

    def test_compression_cannot_count_retracted_claim_as_retained_action(self):
        args = application(LATENCY + " " + WITHDRAWAL)
        edited = compress(
            INTRO + LATENCY + "\n" + TRIALS, INTRO, facts=args["application"]["facts"]
        )
        output = call_tool(
            "style_check", {**edited, "sourceCheck": args["sourceCheck"]}
        )
        retention = output["revisionCheck"]["evidenceRetention"]
        self.assertEqual(retention["status"], "review_required")
        self.assertEqual(
            (retention["evaluatedCount"], retention["unresolvedCount"]), (2, 1)
        )

    def test_exact_measurement_calculation_can_validate_a_numeric_revision(self):
        args = application(MEASURED)
        measured = next(f for f in args["application"]["facts"] if "500ms" in f["text"])
        draft = LATENCY.replace("20%", "25%")
        edited = revision(
            draft, measured, requirement("지연시간"), before="25%", after="20%"
        )
        result = call_tool(
            "style_check", {**edited, "sourceCheck": args["sourceCheck"]}
        )
        self.assertEqual(result["numericEvidence"]["status"], "matched")
        self.assertEqual(
            result["revisionCheck"]["edits"][0]["status"], "numeric_verified"
        )
        args["answers"][0]["text"] = draft
        review = call_tool("committee_review", args)
        self.assertEqual(review["submission"]["formatVerdict"], "ready")
        self.assertEqual(review["submission"]["claimCoverage"]["mismatches"], 1)
        self.assertEqual(review["submission"]["verdict"], "needs_fix")
