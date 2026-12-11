import unittest
from copy import deepcopy

from backend.mcp_tools import call_tool
from tests.test_mcp_attribution import MANAGER, SOLE, SUPPORT, source
from tests.test_mcp_form_comparison import LATENCY, POSTING, form_fixture


def pack_arguments(application, review):
    return {
        "postingTitle": "시스템 검증",
        "companyName": application["organization"],
        "selectedRole": application["application"]["selectedRole"],
        "answers": application["answers"],
        "facts": application["application"]["facts"],
        "submission": review["submission"],
        "defenseQuestions": review["defenseQuestions"],
    }


class EnhancedExportTests(unittest.TestCase):
    def test_support_fact_matches_support_but_does_not_meet_leadership_requirement(
        self,
    ):
        posting = call_tool(
            "import_job_posting",
            {"text": "자격요건\n- 로그 분석 주도 경험\n- 로그 분석 지원 경험"},
        )
        result = call_tool(
            "match_requirements",
            {**source(SUPPORT, MANAGER), "requirements": posting["requirements"]},
        )
        leader, contributor = result["requirements"]
        self.assertEqual((leader["status"], leader["evidence"]), ("missing", []))
        self.assertEqual(contributor["status"], "met")

    def test_personal_credit_is_rechecked_in_cards_defense_and_export(self):
        args, _ = form_fixture()
        role = source(SUPPORT, MANAGER)
        facts = role["facts"]
        manager_id = next(f["id"] for f in facts if f["text"] == MANAGER)
        match = call_tool(
            "match_requirements", {**role, "requirements": args["requirements"]}
        )
        self.assertIn(manager_id, match["sourceExcludedFactIds"])
        for card in match["cards"]:
            self.assertNotIn(manager_id, [e["factId"] for e in card["evidence"]])
        args["application"]["facts"] = facts
        args["answers"][0]["text"] = SOLE
        args["answers"][1]["text"] = SUPPORT
        args.update(sourceCheck=role["sourceCheck"], attributionCheck=True)
        review = call_tool("committee_review", args)
        pack = call_tool(
            "export_submission_pack", {**pack_arguments(args, review), **role}
        )
        self.assertEqual(
            (pack["finalVerdict"], pack["attributionStatus"]),
            ("NEEDS_FIX", "review_required"),
        )
        self.assertTrue(
            any(manager_id in q["citedFactIds"] for q in pack["interviewDefensePack"])
        )
        args["answers"][0]["text"] = SUPPORT
        args["answers"][1]["text"] = "검토 자료를 정리했습니다."
        review = call_tool("committee_review", args)
        export = pack_arguments(args, review)
        checked = call_tool("export_submission_pack", {**export, **role})
        self.assertEqual(
            (checked["attributionStatus"], checked["reviewStatus"]),
            ("checked", "current"),
        )
        stale = call_tool("export_submission_pack", export)
        self.assertEqual(
            (stale["attributionStatus"], stale["finalVerdict"]),
            ("unverified", "NEEDS_FIX"),
        )
        self.assertEqual(stale["interviewDefensePack"], [])

    def test_accepted_count_requires_replay_of_exact_selection_and_final_copy(self):
        args, _ = form_fixture()
        facts = args["application"]["facts"]
        base = LATENCY.replace("20%", "25%")
        source_id = args["application"]["questions"][0]["sources"][0]["sourceRef"][
            "sourceId"
        ]
        patch = {"answerId": "a1", "questionId": "q1", "text": base, "facts": facts}
        options = {"mode": "candidates", "postingDigest": source_id}

        def select(mode):
            return call_tool(
                "propose_verified_patches",
                {**patch, "selection": {**options, "mode": mode}},
            )

        initial = select("candidates")
        options.update(
            {
                key: initial["selectionResult"][key]
                for key in ("baseDigest", "contextDigest")
            }
        )
        options["patchIds"] = [initial["patches"][0]["patchId"]]
        options["previewDigest"] = select("preview")["selectionResult"]["previewDigest"]
        copied = select("apply")["selectionResult"]
        args["answers"][0]["text"] = copied["copyText"]
        args["postingContext"] = {"postingTitle": "시스템 검증"}
        review = call_tool("committee_review", args)
        record = {
            "baseText": base,
            "receipt": copied["receipt"],
            "postingDigest": source_id,
        }
        export = {
            **pack_arguments(args, review),
            "postingContext": {"postingText": POSTING},
            "acceptedSelections": [record],
        }
        pack = call_tool("export_submission_pack", export)
        summary = pack["patchSummary"]
        self.assertEqual(
            (
                summary["candidateCount"],
                summary["acceptedCount"],
                summary["unverifiedAnswerIds"],
            ),
            (0, 1, []),
        )
        self.assertIn("수락 수정 1건", pack["markdownSummary"])
        changed = deepcopy(export)
        changed["acceptedSelections"][0]["baseText"] += " 수정"
        summary = call_tool("export_submission_pack", changed)["patchSummary"]
        self.assertEqual(
            (summary["acceptedCount"], summary["unverifiedAnswerIds"]), (0, ["a1"])
        )
