import unittest

from backend.mcp_attribution import AttributionIndex
from backend.mcp_contract import ToolFailure, encode_result
from backend.mcp_tools import call_tool
from tests.test_mcp_form_comparison import form_fixture

SUPPORT = "저는 로그 분석을 지원했습니다."
MANAGER = "최종 배포 승인은 운영팀장이 맡았습니다."
SOLE = "제가 최종 배포를 단독으로 승인했습니다."


def source(*lines):
    text = "프로젝트\n" + "\n".join("- " + line for line in lines)
    facts = call_tool("extract_resume_evidence", {"text": text})["facts"]
    return {
        "sourceCheck": {"resumeText": text},
        "facts": [dict(f, verified=True) for f in facts],
        "attributionCheck": True,
    }


class AttributionTests(unittest.TestCase):
    def test_conflicting_actor_and_confirmed_support_link_to_original_offsets(self):
        args = source(SUPPORT, MANAGER)
        text = "🙂 개선 기록입니다.\r\n" + SOLE + " " + SUPPORT
        style = call_tool("style_check", {**args, "text": text})
        rows = style["attributionAssessment"]["items"]
        for row, expected in zip(rows, [SOLE, SUPPORT], strict=True):
            span = row["claimSpan"]
            self.assertEqual(text[span["start"] : span["end"]], expected)
            ref = row["refs"][0]
            span = ref["sourceSpan"]
            line = args["sourceCheck"]["resumeText"][span["start"] : span["end"]]
            self.assertEqual(line, MANAGER if expected == SOLE else SUPPORT)
            self.assertEqual(
                ref["factId"], next(f["id"] for f in args["facts"] if f["text"] == line)
            )
        self.assertEqual([r["status"] for r in rows], ["actor_conflict", "supported"])
        self.assertEqual(rows[0]["draftActor"], "self")
        self.assertEqual(rows[0]["refs"][0]["actor"], "operations_lead")
        self.assertEqual(style["attributionAssessment"]["status"], "review_required")
        legacy = call_tool("style_check", {"text": text, "facts": args["facts"]})
        self.assertEqual(
            (style["total"], style["axes"]), (legacy["total"], legacy["axes"])
        )
        self.assertNotIn("attributionAssessment", legacy)

    def test_scoped_or_uncertain_events_do_not_certify_a_role(self):
        for original, draft, expected in [
            (
                "결제 프로젝트에서 최종 배포 승인은 운영팀장이 맡았습니다.",
                "배송 프로젝트에서 " + SOLE,
                "manual_review",
            ),
            ("2024년에 " + MANAGER, "2025년에 " + SOLE, "manual_review"),
            (MANAGER, "최종 배포를 승인했습니다.", "manual_review"),
            (MANAGER, "제가 최종 배포를 공동으로 승인했습니다.", "manual_review"),
            (MANAGER, "제가 최종 배포를 승인할 예정입니다.", "manual_review"),
            ("제가 최종 배포를 승인했습니다.", SOLE, "evidence_needed"),
            (SUPPORT, SOLE, "evidence_needed"),
        ]:
            with self.subTest(draft=draft):
                row = call_tool("style_check", {**source(original), "text": draft})[
                    "attributionAssessment"
                ]["items"][0]
                self.assertEqual(row["status"], expected)

    def test_unconfirmed_and_competing_source_never_authorizes_approval(self):
        args = source(MANAGER, SOLE)
        args["facts"] = [f for f in args["facts"] if f["text"] == SOLE]
        assessed = call_tool("style_check", {**args, "text": SOLE})[
            "attributionAssessment"
        ]
        self.assertEqual(assessed["items"][0]["status"], "manual_review")
        args = source(MANAGER)
        args["facts"][0]["verified"] = False
        row = call_tool("style_check", {**args, "text": SOLE})["attributionAssessment"][
            "items"
        ][0]
        self.assertEqual((row["status"], row["refs"]), ("evidence_needed", []))
        with self.assertRaises(ToolFailure):
            call_tool("style_check", {"text": SOLE, "attributionCheck": True})

    def test_scope_preserves_both_named_project_and_period(self):
        args = source("결제 프로젝트 2024년", MANAGER)
        for heading, expected in [
            ("결제 프로젝트 2024년", "actor_conflict"),
            ("배송 프로젝트 2024년", "manual_review"),
            ("결제 프로젝트 2025년", "manual_review"),
        ]:
            with self.subTest(heading=heading):
                result = call_tool(
                    "style_check", {**args, "text": heading + "\n" + SOLE}
                )
                self.assertEqual(
                    result["attributionAssessment"]["items"][0]["status"], expected
                )
        args = source("결제 프로젝트 2024.01~2024.06", MANAGER)
        result = call_tool(
            "style_check", {**args, "text": "결제 프로젝트 2024.03~2024.06\n" + SOLE}
        )
        self.assertEqual(
            result["attributionAssessment"]["items"][0]["status"], "manual_review"
        )

    def test_log_support_does_not_authorize_leadership(self):
        result = call_tool(
            "style_check", {**source(SUPPORT), "text": "제가 로그 분석을 총괄했습니다."}
        )
        row = result["attributionAssessment"]["items"][0]
        self.assertEqual(
            (row["action"], row["status"]), ("log_analysis_lead", "evidence_needed")
        )

    def test_lexical_overlap_does_not_prove_a_different_responsibility(self):
        args = source(SUPPORT, MANAGER, "제가 배포를 승인했습니다.")
        bound = AttributionIndex(args["facts"], args["sourceCheck"]["resumeText"])
        support = next(f["id"] for f in args["facts"] if f["text"] == SUPPORT)
        approval = next(f["id"] for f in args["facts"] if f["text"].startswith("제가"))
        self.assertTrue(bound.allows_requirement(support, "로그 분석 지원 경험"))
        self.assertFalse(bound.allows_requirement(support, "로그 분석 주도 경험"))
        self.assertTrue(bound.allows_requirement(approval, "배포 승인 경험"))
        self.assertFalse(bound.allows_requirement(approval, "최종 배포 승인 경험"))
        self.assertFalse(bound.allows_requirement(approval, "배포 단독 승인 경험"))

    def test_committee_holds_export_without_changing_format_or_score(self):
        context = source(SUPPORT, MANAGER)
        args, _ = form_fixture()
        args["application"]["facts"] = context["facts"]
        args["answers"][0]["text"] = SOLE
        args["answers"][1]["text"] = SUPPORT
        legacy = call_tool("committee_review", args)
        args.update(sourceCheck=context["sourceCheck"], attributionCheck=True)
        result = call_tool("committee_review", args)
        self.assertEqual(result["total"], legacy["total"])
        self.assertEqual(result["submission"]["formatVerdict"], "ready")
        self.assertEqual(result["submission"]["verdict"], "needs_fix")
        self.assertEqual(
            result["submission"]["attributionReview"]["unresolvedCount"], 1
        )
        self.assertLessEqual(len(encode_result(result).decode()), 5500)
