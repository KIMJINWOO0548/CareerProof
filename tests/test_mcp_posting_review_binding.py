import copy
import unittest

from backend.mcp_contract import encode_result
from backend.mcp_review_response import REVIEW_MAX_CHARS
from backend.mcp_tools import call_tool
from tests.test_mcp_form_comparison import LATENCY, POSTING, TRIALS, form_fixture


class PostingReviewBindingTests(unittest.TestCase):
    def setUp(self):
        self.arguments, _ = form_fixture()
        self.title = "새빛기술 상반기 채용"
        self.arguments["postingContext"] = {"postingTitle": self.title}

    def export(self, review, context=True, **overrides):
        arguments = {
            "answers": self.arguments["answers"],
            "companyName": self.arguments["organization"],
            "postingTitle": self.title,
            "selectedRole": self.arguments["application"]["selectedRole"],
            "submission": review["submission"],
        }
        if context:
            arguments["postingContext"] = {"postingText": POSTING}
        return call_tool("export_submission_pack", {**arguments, **overrides})

    def test_current_changed_and_omitted_posting(self):
        review = call_tool("committee_review", self.arguments)
        for overrides, status, verdict in (
            ({}, "current", "READY"),
            ({"postingTitle": "새빛기술 하반기 채용"}, "changed", "NEEDS_FIX"),
            (
                {"postingContext": {"postingText": POSTING + "\n정정"}},
                "changed",
                "NEEDS_FIX",
            ),
            ({"context": False}, "unverified", "NEEDS_FIX"),
        ):
            with self.subTest(status=status, verdict=verdict):
                pack = self.export(review, **overrides)
                self.assertEqual(pack["postingContextStatus"], status)
                self.assertEqual(pack["finalVerdict"], verdict)

        stripped = copy.deepcopy(review)
        del stripped["submission"]["postingReview"]
        self.assertEqual(
            self.export(stripped, context=False)["finalVerdict"], "NEEDS_FIX"
        )

    def test_incomplete_inventory_cannot_produce_ready(self):
        self.arguments["answers"].pop()
        self.arguments["application"]["questions"].pop()
        review = call_tool("committee_review", self.arguments)
        self.assertEqual(
            review["submission"]["postingReview"]["inventoryStatus"], "unverified"
        )
        self.assertEqual(self.export(review)["finalVerdict"], "NEEDS_FIX")

    def test_changed_posted_limit_cannot_produce_ready(self):
        self.arguments["application"]["questions"][0]["limit"]["maxChars"] = 900
        review = call_tool("committee_review", self.arguments)
        self.assertEqual(self.export(review)["finalVerdict"], "NEEDS_FIX")

    def test_stale_context_preserves_existing_block(self):
        self.arguments["answers"].pop()
        review = call_tool("committee_review", self.arguments)
        self.assertEqual(self.export(review, context=False)["finalVerdict"], "BLOCKED")

    def test_revised_blind_policy_uses_current_posting_and_rejects_stale_basis(self):
        revised = POSTING.replace("학교명 기재 금지", "생년월일 기재 금지")
        posting = call_tool("import_job_posting", {"text": revised})
        self.arguments["application"].update(
            postingText=revised, questions=posting["questions"]
        )
        answer = self.arguments["answers"][0]
        answer["text"] = "저는 1998년 3월생입니다. " + LATENCY
        submission = call_tool("committee_review", self.arguments)["submission"]
        self.assertEqual(submission["verdict"], "needs_fix")
        check = next(c for c in submission["checks"] if c["id"] == "blind_info")
        self.assertEqual(check["status"], "warn")
        self.assertEqual(submission["coverage"]["blindPolicy"], "unknown")
        if check["findings"] and "sourceQuote" in check["findings"][0]:
            self.assertIn("생년월일", check["findings"][0]["sourceQuote"])

        answer["text"] = LATENCY
        self.assertEqual(
            call_tool("committee_review", self.arguments)["submission"]["verdict"],
            "needs_fix",
        )
        self.arguments["application"]["policy"].update(
            blindKinds=posting["submissionRules"]["blindKinds"],
            quote=posting["submissionRules"]["blindBasis"],
        )
        self.assertEqual(
            call_tool("committee_review", self.arguments)["submission"]["verdict"],
            "ready",
        )

    def test_confirmed_scope_reconnects_only_current_unscoped_question(self):
        posting = POSTING.replace("모집분야: 시스템 검증\n", "").replace(
            "성과를 설명하세요.", "갈등 당시 상대 의견과 합의 기준을 설명하세요."
        )
        args, _ = form_fixture(posting_text=posting)
        app = args["application"]
        question = app["questions"][0]
        self.assertEqual(question["scope"], "unscoped")
        # The user selected only q1 as applicable to this role.
        app["questions"] = [question]
        args["answers"] = [
            dict(
                args["answers"][0],
                text="동료는 빠른 출시를 제안했습니다. 비용을 기준으로 일정을 결정했습니다.",
            )
        ]
        args.update(
            postingContext={"postingTitle": self.title},
            reviewOptions={"questionCoverage": True},
        )
        self.assertEqual(
            call_tool("committee_review", args)["submission"]["verdict"], "needs_fix"
        )
        confirmation = {
            "postingDigest": question["sources"][0]["sourceRef"]["sourceId"],
            "selectedRole": app["selectedRole"],
            "questionIds": ["q1"],
        }
        args["reviewOptions"]["confirmedScope"] = confirmation
        review = call_tool("committee_review", args)
        self.assertEqual(review["submission"]["verdict"], "ready")
        self.assertEqual(review["questionCoverage"]["items"][0]["status"], "addressed")
        confirmation["postingDigest"] = "0" * 32 + "-" + "0" * 32
        self.assertEqual(
            call_tool("committee_review", args)["submission"]["verdict"], "needs_fix"
        )

    def test_legacy_review_cannot_certify_a_newly_supplied_posting(self):
        del self.arguments["postingContext"]
        review = call_tool("committee_review", self.arguments)
        self.assertEqual(self.export(review)["postingContextStatus"], "unverified")
        self.assertEqual(self.export(review)["finalVerdict"], "NEEDS_FIX")
        pack = self.export(review, context=False)
        self.assertEqual(pack["finalVerdict"], "READY")
        self.assertNotIn("postingContextStatus", pack)

    def test_private_detail_and_combined_coverage_form_source_budget(self):
        posting = POSTING.replace(
            "성과를 설명하세요.", "갈등 당시 상대 의견과 합의 기준을 설명하세요."
        )
        args, _ = form_fixture(posting_text=posting)
        private = "991332" + "-" + "1" + "0" * 6
        email = "contact" + "@example.test"
        args["answers"][0]["text"] = (
            f"동료는 주민등록번호 {private} 담당자의 의견에 따라 빠른 출시를 우선했습니다. "
            f"{email} 기록에 따라 고객 영향도를 기준으로 합의했습니다. {LATENCY}"
        )
        args.update(
            postingContext={"postingTitle": self.title},
            reviewOptions={"questionCoverage": True},
            formCheck={"mode": "baseline", "keep": []},
            sourceCheck={"resumeText": f"프로젝트\n- {LATENCY}\n- {TRIALS}"},
        )
        review = call_tool("committee_review", args)
        wire = encode_result(review).decode("utf-8")
        self.assertLessEqual(len(wire), REVIEW_MAX_CHARS)
        self.assertNotIn(private, wire)
        self.assertNotIn(email, wire)
        self.assertEqual(review["submission"]["verdict"], "blocked")
        self.assertIn("formComparison", review)
        self.assertIn("sourceAssessment", review)
        coverage = review["questionCoverage"]
        self.assertEqual(
            coverage["totalQuestions"],
            len(coverage["items"]) + coverage["omittedQuestions"],
        )
        for item in coverage["items"]:
            self.assertEqual(
                item["totalElements"], len(item["elements"]) + item["omittedElements"]
            )
