import unittest
from copy import deepcopy

from backend.mcp_tools import call_tool
from tests.test_builder_mcp_analysis import fact
from tests.test_mcp_form_comparison import LATENCY, TRIALS, form_fixture


class PublishingTests(unittest.TestCase):
    def test_required_inputs_alone_preserve_only_bound_review_evidence(self):
        args, _ = form_fixture()
        args["answers"][0]["text"] = LATENCY.replace("20%", "25%")
        review = call_tool("committee_review", args)
        export = {
            "postingTitle": "시스템 검증",
            "companyName": args["organization"],
            "selectedRole": args["application"]["selectedRole"],
            "answers": args["answers"],
            "submission": review["submission"],
        }
        pack = call_tool("export_submission_pack", export)
        self.assertEqual(pack["reviewStatus"], "current")
        question = pack["interviewDefensePack"][0]
        self.assertEqual((question["answerId"], question["questionId"]), ("a1", "q1"))
        self.assertEqual(
            question["citedFactIds"], [args["application"]["facts"][0]["id"]]
        )
        self.assertIn("20%", question["question"])
        self.assertIn("이전 검토", " ".join(question["answerOutline"]))
        altered = deepcopy(export)
        altered["submission"]["claimCoverage"]["checks"][0]["evidence"][0]["factId"] = (
            "unrelated"
        )
        result = call_tool("export_submission_pack", altered)
        self.assertEqual(result["reviewStatus"], "stale")
        self.assertFalse(result["interviewDefensePack"])

    def test_style_length_and_blind_deletions_keep_verified_evidence(self):
        stock = "최선을 다하겠습니다."
        args = {
            "answerId": "a1",
            "facts": [fact(TRIALS)],
            "text": TRIALS + "\n" + stock,
        }
        for limit, reason in (
            ({}, "ai_tone"),
            ({"maxChars": len(TRIALS) + 1}, "char_limit"),
        ):
            (proposal,) = call_tool(
                "propose_verified_patches", {**args, "limit": limit}
            )["patches"]
            self.assertEqual(
                (proposal["reasonType"], proposal["before"], proposal["after"]),
                (reason, stock, ""),
            )
            self.assertEqual(proposal["citedFactIds"], ["f1"])
        school = "한솔대학교 졸업"
        result = call_tool(
            "propose_verified_patches",
            {
                **args,
                "text": school + "\n" + TRIALS,
                "findings": [
                    {"start": 0, "end": len(school), "quote": school, "answerId": "a1"}
                ],
            },
        )
        self.assertEqual(result["patches"][0]["reasonType"], "blind_risk")

    def test_patch_corrects_only_the_verified_quantity_at_its_original_span(self):
        draft = LATENCY.replace("20%", "25%")
        arguments = {"text": draft, "answerId": "a1", "facts": [fact(LATENCY)]}
        result = call_tool("propose_verified_patches", arguments)
        self.assertEqual(result, call_tool("propose_verified_patches", arguments))
        (patch,) = result["patches"]
        self.assertEqual(patch["before"], draft[patch["start"] : patch["end"]])
        self.assertEqual(
            draft[: patch["start"]] + patch["after"] + draft[patch["end"] :], LATENCY
        )
        self.assertEqual(patch["citedFactIds"], ["f1"])
        self.assertEqual(patch["unverifiedClaimsAdded"], 0)
        self.assertEqual(patch["charDelta"], 0)
        for facts in (
            [],
            [fact(LATENCY, verified=False)],
            [fact(LATENCY), fact("이 수치는 측정 오류로 철회했습니다.", "f2")],
        ):
            self.assertEqual(
                call_tool("propose_verified_patches", {**arguments, "facts": facts})[
                    "patches"
                ],
                [],
            )

    def test_missing_evidence_uses_an_exact_verified_sentence(self):
        draft = "근거 확인 중입니다."
        finding = {
            "answerId": "a1",
            "start": 0,
            "end": len(draft),
            "quote": draft,
            "reasonType": "missing_evidence",
            "factIds": ["f1"],
        }
        args = {
            "answerId": "a1",
            "text": draft,
            "facts": [fact(TRIALS)],
            "findings": [finding],
        }
        (patch,) = call_tool("propose_verified_patches", args)["patches"]
        self.assertEqual(patch["after"], TRIALS)
        for stale in ({"start": 1}, {"answerId": "other"}, {"factIds": ["f2"]}):
            self.assertFalse(
                call_tool(
                    "propose_verified_patches",
                    {**args, "findings": [{**finding, **stale}]},
                )["patches"]
            )

    def test_export_binds_the_review_to_the_actual_answers_and_company(self):
        args, _ = form_fixture()
        review = call_tool("committee_review", args)
        export = {
            "postingTitle": "시스템 검증",
            "companyName": args["organization"],
            "selectedRole": args["application"]["selectedRole"],
            "answers": deepcopy(args["answers"]),
            "submission": review["submission"],
            "facts": args["application"]["facts"],
            "defenseQuestions": review.get("defenseQuestions", []),
        }
        pack = call_tool("export_submission_pack", export)
        self.assertEqual(pack["finalVerdict"], "READY")
        row = pack["answerMetrics"][0]
        self.assertEqual(row["utf8Bytes"], len(LATENCY.encode()))
        self.assertEqual(row["remaining"]["chars"], 800 - len(LATENCY))
        self.assertIn(LATENCY, pack["markdownSummary"])
        self.assertIn("규격 READY · 수치 근거 대조 matched", pack["markdownSummary"])
        self.assertNotIn("applied", pack["patchSummary"])
        self.assertTrue(any(d["citedFactIds"] for d in pack["interviewDefensePack"]))
        revoked = {
            **export,
            "facts": [dict(f, verified=False) for f in export["facts"]],
        }
        self.assertEqual(
            call_tool("export_submission_pack", revoked)["finalVerdict"], "NEEDS_FIX"
        )
        changed = deepcopy(export)
        changed["answers"][0]["text"] = LATENCY.replace("20%", "25%")
        for stale in (changed, {**export, "companyName": "다른회사"}):
            result = call_tool("export_submission_pack", stale)
            self.assertEqual(result["reviewStatus"], "stale")
            self.assertNotEqual(result["finalVerdict"], "READY")
        export["answers"][0]["limits"] = {"maxChars": 900}
        self.assertEqual(
            call_tool("export_submission_pack", export)["reviewStatus"], "stale"
        )
        export["answers"][0]["limits"] = {"maxChars": 5}
        self.assertEqual(
            call_tool("export_submission_pack", export)["finalVerdict"], "BLOCKED"
        )

    def test_full_answer_and_grounded_defense_without_optional_questions(self):
        args, _ = form_fixture()
        draft = LATENCY.replace("20%", "25%")
        args["answers"][0]["text"] = draft + "\r\n" + "기록. " * 1550 + "마지막 원문."
        review = call_tool("committee_review", args)
        pack = call_tool(
            "export_submission_pack",
            {
                "postingTitle": "시스템 검증",
                "companyName": args["organization"],
                "selectedRole": args["application"]["selectedRole"],
                "answers": args["answers"],
                "facts": args["application"]["facts"],
                "submission": review["submission"],
            },
        )
        self.assertEqual(pack["finalVerdict"], "BLOCKED")
        self.assertIn("마지막 원문.", pack["markdownSummary"])
        self.assertEqual(
            pack["answerMetrics"][0]["utf8Bytes"],
            len(args["answers"][0]["text"].encode()),
        )
        question = pack["interviewDefensePack"][0]
        self.assertEqual((question["answerId"], question["questionId"]), ("a1", "q1"))
        self.assertIn("25%", question["question"])
        self.assertIn("20%", question["question"])
        self.assertNotIn("12건", question["question"])
        self.assertEqual(
            question["citedFactIds"], [args["application"]["facts"][0]["id"]]
        )
