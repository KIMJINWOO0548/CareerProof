"""The card, patch and export paths must agree about the current resume."""

import unittest

from backend.mcp_contract import ToolFailure
from backend.mcp_tools import call_tool
from tests.test_builder_mcp_analysis import requirement
from tests.test_mcp_form_comparison import LATENCY, TRIALS, form_fixture

RETRACTION = "이 수치는 측정 오류로 철회했고 개인 성과에서 제외했습니다."
MEASUREMENT = "제가 결제 API의 평균 응답 시간을 500ms에서 400ms로 줄였습니다."


def source_inputs(*rows):
    resume = "프로젝트\n" + "\n".join("- " + row for row in rows)
    ledger = call_tool("extract_resume_evidence", {"text": resume})
    return {"resumeText": resume}, [dict(f, verified=True) for f in ledger["facts"]]


class CrosscheckedPublishingTests(unittest.TestCase):
    def test_retraction_outside_supplied_facts_does_not_disable_unrelated_patches(self):
        source, facts = source_inputs(LATENCY + " " + RETRACTION, TRIALS)
        facts = [f for f in facts if "철회" not in f["text"]]
        stale = LATENCY.replace("20%", "25%")
        trial = TRIALS.replace("12건", "13건")
        args = {"answerId": "a", "facts": facts, "sourceCheck": source}
        bad = call_tool("propose_verified_patches", {**args, "text": stale})
        good = call_tool("propose_verified_patches", {**args, "text": trial})
        self.assertEqual(bad["patches"], [])
        self.assertEqual([p["after"] for p in good["patches"]], ["12건"])
        result = call_tool(
            "match_requirements",
            {
                "sourceCheck": source,
                "facts": facts,
                "requirements": [requirement("결제 API 응답 시간")],
            },
        )
        latency_id = next(f["id"] for f in facts if "20%" in f["text"])
        self.assertEqual(result["sourceExcludedFactIds"], [latency_id])
        for card in result["cards"]:
            self.assertNotIn(latency_id, [ev["factId"] for ev in card["evidence"]])

    def test_patch_uses_calculation_only_when_source_agrees(self):
        draft = LATENCY.replace("20%", "25%")
        for rows, expected in (([MEASUREMENT], ["20%"]), ([MEASUREMENT, draft], [])):
            source, facts = source_inputs(*rows)
            patches = call_tool(
                "propose_verified_patches",
                {"answerId": "a", "facts": facts, "sourceCheck": source, "text": draft},
            )["patches"]
            self.assertEqual([p["after"] for p in patches], expected)
            if patches:
                patch = patches[0]
                self.assertEqual(draft[patch["start"] : patch["end"]], "25%")
                self.assertEqual(patch["citedFactIds"], [facts[0]["id"]])

    def test_requirement_card_never_promotes_a_retracted_measurement_pair(self):
        for suffix, excluded in (("", False), (" " + RETRACTION, True)):
            source, facts = source_inputs(MEASUREMENT + suffix, TRIALS)
            result = call_tool(
                "match_requirements",
                {
                    "sourceCheck": source,
                    "facts": facts,
                    "requirements": [requirement("결제 API 응답 시간 개선 경험")],
                },
            )
            measured = next(f["id"] for f in facts if "500ms" in f["text"])
            self.assertEqual(measured in result["sourceExcludedFactIds"], excluded)
            self.assertNotIn(
                next(f["id"] for f in facts if "12건" in f["text"]),
                result["sourceExcludedFactIds"],
            )

    def test_review_and_export_bind_the_exact_source_even_without_a_fact_resend(self):
        source, facts = source_inputs(LATENCY, TRIALS)
        args, _ = form_fixture()
        args["application"]["facts"] = facts
        review = call_tool("committee_review", {**args, "sourceCheck": source})
        pack = {
            "postingTitle": "시스템 검증",
            "companyName": args["organization"],
            "selectedRole": args["application"]["selectedRole"],
            "answers": args["answers"],
            "submission": review["submission"],
        }
        current = call_tool("export_submission_pack", {**pack, "sourceCheck": source})
        self.assertEqual(
            (current["reviewStatus"], current["finalVerdict"]), ("current", "READY")
        )
        for changed in (
            {},
            {"sourceCheck": {"resumeText": source["resumeText"] + "\n"}},
        ):
            result = call_tool("export_submission_pack", {**pack, **changed})
            self.assertEqual(
                (result["reviewStatus"], result["finalVerdict"]), ("stale", "NEEDS_FIX")
            )
            self.assertEqual(result["interviewDefensePack"], [])

    def test_checked_source_and_legacy_snapshot_must_agree(self):
        source, facts = source_inputs(LATENCY)
        with self.assertRaises(ToolFailure) as failure:
            call_tool(
                "style_check",
                {
                    "text": LATENCY,
                    "sourceCheck": source,
                    "facts": facts,
                    "resumeText": source["resumeText"] + "추가",
                },
            )
        self.assertEqual(failure.exception.field, "arguments.sourceCheck.resumeText")
