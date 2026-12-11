"""Exercise final form comparison through the public committee tool."""

import unicodedata
import unittest
from copy import deepcopy

from backend.mcp_contract import ToolFailure, encode_result
from backend.mcp_review_response import REVIEW_MAX_CHARS
from backend.mcp_tools import call_tool
from tests import test_mcp_http as http

LATENCY = "제가 결제 API의 평균 응답 시간을 20% 줄였습니다."
TRIALS = "제가 안전 인터록 시험 12건을 수행했습니다."
GENERIC = (
    "제가 결제 API의 운영 현황을 검토하면서 다음 회의에서 검토할 항목을 기록했습니다."
)
POSTING = """회사: 새빛기술
모집분야: 시스템 검증
자격요건
- 시스템 검증 경험
자기소개서 문항
- 필수: 성과를 설명하세요. (800자 이내, 공백 포함)
- 필수: 시험 경험을 설명하세요. (500자 이내, 공백 포함)
안내사항
블라인드 채용에서 학교명 기재 금지"""


def form_fixture(call=call_tool, posting_text=POSTING):
    resume = call(
        "extract_resume_evidence", {"text": f"프로젝트\n- {LATENCY}\n- {TRIALS}"}
    )
    posting = call("import_job_posting", {"text": posting_text})
    rules = posting["submissionRules"]
    arguments = {
        "organization": posting["organization"],
        "requirements": [
            item
            for item in posting["requirements"]
            if item["category"] == "qualifications"
        ],
        "answers": [
            {"id": "a1", "questionId": "q1", "text": LATENCY},
            {"id": "a2", "questionId": "q2", "text": TRIALS},
        ],
        "application": {
            "selectedRole": "시스템 검증",
            "questionSetStatus": "confirmed",
            "questions": posting["questions"],
            "postingText": posting_text,
            "facts": [dict(fact, verified=True) for fact in resume["facts"]],
            "policy": {
                "source": "posting",
                "quote": rules["blindBasis"],
                "blindMode": rules["blindMode"],
                "blindKinds": rules["blindKinds"],
            },
        },
    }
    latency_fact = next(fact for fact in resume["facts"] if "20%" in fact["text"])
    keep = [
        {
            "questionId": "q1",
            "answerId": "a1",
            "factId": latency_fact["id"],
            "start": LATENCY.index("20%"),
            "end": LATENCY.index("20%") + len("20%"),
        }
    ]
    return arguments, keep


def compare_arguments(arguments, keep, baseline, values):
    return {
        **arguments,
        "formCheck": {
            "mode": "compare",
            "keep": keep,
            **{
                key: baseline[key]
                for key in ("baseReviewedDigest", "selectionDigest", "ruleVersion")
            },
            "entries": [
                {"questionId": question_id, "value": value}
                for question_id, value in values.items()
            ],
        },
    }


class FormComparisonTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.arguments, cls.keep = form_fixture()

    def register(self, arguments=None, keep=None):
        return call_tool(
            "committee_review",
            {
                **(self.arguments if arguments is None else arguments),
                "formCheck": {
                    "mode": "baseline",
                    "keep": self.keep if keep is None else keep,
                },
            },
        )

    def compare(self, values, *, arguments=None, keep=None, registration=None):
        if registration is None:
            registration = self.register(arguments, keep)["formComparison"]
        return call_tool(
            "committee_review",
            compare_arguments(
                self.arguments if arguments is None else arguments,
                self.keep if keep is None else keep,
                registration,
                values,
            ),
        )

    def test_register_keeps_the_original_committee_contract_and_digest(self):
        regular = call_tool("committee_review", self.arguments)
        registered = self.register()
        baseline = registered["formComparison"]
        self.assertEqual(baseline["status"], "baseline")
        self.assertEqual(
            baseline["baseReviewedDigest"], regular["submission"]["reviewedDigest"]
        )
        self.assertEqual(
            registered["submission"]["reviewedDigest"], baseline["baseReviewedDigest"]
        )
        self.assertEqual(registered["total"], regular["total"])
        self.assertRegex(baseline["selectionDigest"], r"^[0-9a-f]{32}-[0-9a-f]{32}$")

    def test_restored_form_is_identical_and_repeatable(self):
        values = {"q1": LATENCY, "q2": TRIALS}
        first = self.compare(values)
        second = self.compare(dict(reversed(tuple(values.items()))))
        self.assertEqual(encode_result(first), encode_result(second))
        comparison = first["formComparison"]
        self.assertEqual(comparison["status"], "identical")
        self.assertEqual(
            comparison["counts"],
            {
                "target": 2,
                "provided": 2,
                "changed": 0,
                "identical": 2,
                "unconfirmedEvidence": 0,
            },
        )
        self.assertLessEqual(len(encode_result(first).decode()), REVIEW_MAX_CHARS)

    def test_longer_rewrite_cannot_hide_the_removed_selected_claim(self):
        self.assertGreater(len(GENERIC), len(LATENCY))
        result = self.compare({"q1": GENERIC, "q2": TRIALS})
        self.assertEqual(result["submission"]["formatVerdict"], "ready")
        self.assertEqual(result["submission"]["claimCoverage"]["matched"], 2)
        comparison = result["formComparison"]
        self.assertEqual(comparison["status"], "changed")
        self.assertEqual(comparison["counts"]["unconfirmedEvidence"], 1)
        item = next(row for row in comparison["items"] if row["questionId"] == "q1")
        (evidence,) = item["evidence"]
        self.assertEqual(evidence["status"], "review_required")
        self.assertEqual(evidence["factId"], self.keep[0]["factId"])
        self.assertEqual(
            LATENCY[
                evidence["baselineSpan"]["start"] : evidence["baselineSpan"]["end"]
            ],
            "20%",
        )
        self.assertNotIn(GENERIC, encode_result(result).decode())

    def test_older_percentage_points_at_the_exact_changed_scope(self):
        older = LATENCY.replace("20%", "35%")
        comparison = self.compare({"q1": older, "q2": TRIALS})["formComparison"]
        (evidence,) = comparison["items"][0]["evidence"]
        self.assertEqual(evidence["status"], "mismatch")
        self.assertEqual(evidence["replacement"], "20%")
        span = evidence["currentSpan"]
        self.assertEqual(older[span["start"] : span["end"]], "35%")

    def test_correct_number_in_another_question_does_not_preserve_q1_evidence(self):
        comparison = self.compare({"q1": GENERIC, "q2": TRIALS + "\n" + LATENCY})[
            "formComparison"
        ]
        item = next(row for row in comparison["items"] if row["questionId"] == "q1")
        self.assertEqual(item["evidence"][0]["status"], "review_required")
        self.assertEqual(comparison["counts"]["unconfirmedEvidence"], 1)

    def test_same_number_attributed_to_the_team_does_not_confirm_personal_evidence(
        self,
    ):
        pasted = LATENCY.replace("제가", "저희 팀이")
        comparison = self.compare({"q1": pasted, "q2": TRIALS})["formComparison"]
        (evidence,) = comparison["items"][0]["evidence"]
        self.assertEqual(evidence["status"], "review_required")
        self.assertNotIn("replacement", evidence)

    def test_explicit_empty_is_distinct_from_not_provided(self):
        comparison = self.compare({"q1": ""})["formComparison"]
        by_question = {row["questionId"]: row["status"] for row in comparison["items"]}
        self.assertEqual(by_question, {"q1": "empty", "q2": "not_provided"})
        self.assertEqual(comparison["status"], "partial")
        self.assertEqual(comparison["counts"]["provided"], 1)

    def test_detects_a_unique_whole_answer_swap(self):
        comparison = self.compare({"q1": TRIALS, "q2": LATENCY})["formComparison"]
        self.assertEqual(
            {
                (item["questionId"], item["status"], item["otherQuestionId"])
                for item in comparison["items"]
            },
            {("q1", "swapped", "q2"), ("q2", "swapped", "q1")},
        )
        self.assertEqual(comparison["counts"]["changed"], 2)

    def test_repeated_answer_does_not_establish_a_swap(self):
        arguments = deepcopy(self.arguments)
        arguments["answers"][1]["text"] = LATENCY
        comparison = self.compare({"q1": LATENCY, "q2": TRIALS}, arguments=arguments)[
            "formComparison"
        ]
        self.assertEqual(comparison["status"], "changed")
        self.assertNotIn("swapped", [item["status"] for item in comparison["items"]])

    def test_representation_only_change_is_not_raw_identity(self):
        arguments = deepcopy(self.arguments)
        arguments["answers"][0]["text"] += "\n기록을 남겼습니다."
        pasted = unicodedata.normalize(
            "NFD", arguments["answers"][0]["text"].replace("\n", "\r\n")
        )
        comparison = self.compare({"q1": pasted, "q2": TRIALS}, arguments=arguments)[
            "formComparison"
        ]
        self.assertEqual(comparison["status"], "changed")
        self.assertEqual(comparison["items"][0]["status"], "representation_changed")
        self.assertEqual(comparison["counts"]["identical"], 1)
        self.assertEqual(comparison["counts"]["unconfirmedEvidence"], 0)

    def test_line_endings_only_can_still_exceed_the_raw_byte_limit(self):
        arguments = deepcopy(self.arguments)
        raw = LATENCY + "\n기록을 남겼습니다."
        arguments["answers"][0]["text"] = raw
        limit = len(raw.encode("utf8"))
        arguments["application"]["questions"][0]["limit"] = {
            "status": "confirmed",
            "source": "user_confirmed",
            "quote": f"공백 포함 최대 {limit}바이트",
            "includeSpaces": True,
            "maxBytes": limit,
            "byteEncoding": "utf8",
        }
        comparison = self.compare(
            {"q1": raw.replace("\n", "\r\n"), "q2": TRIALS}, arguments=arguments
        )["formComparison"]
        item = comparison["items"][0]
        self.assertEqual(item["status"], "representation_changed")
        self.assertEqual(item["format"], {"baseline": "pass", "current": "blocked"})

    def test_truncated_tail_returns_an_original_span(self):
        cut = LATENCY.index("20%")
        comparison = self.compare({"q1": LATENCY[:cut], "q2": TRIALS})["formComparison"]
        item = comparison["items"][0]
        self.assertEqual(item["status"], "truncated")
        self.assertEqual(item["baselineSpan"], {"start": cut, "end": len(LATENCY)})
        self.assertEqual(item["evidence"][0]["status"], "review_required")

    def test_full_text_identity_and_baseline_format_block_are_independent(self):
        arguments = deepcopy(self.arguments)
        long_answer = LATENCY + "\n" + "검증 내용을 기록했습니다. " * 60
        arguments["answers"][0]["text"] = long_answer
        result = self.compare({"q1": long_answer, "q2": TRIALS}, arguments=arguments)
        self.assertEqual(result["submission"]["formatVerdict"], "blocked")
        self.assertEqual(result["formComparison"]["status"], "identical")

    def test_changed_form_has_separate_trusted_format_results(self):
        long_answer = LATENCY + "\n" + "검증 내용을 기록했습니다. " * 60
        result = self.compare({"q1": long_answer, "q2": TRIALS})
        self.assertEqual(result["submission"]["formatVerdict"], "ready")
        item = result["formComparison"]["items"][0]
        self.assertEqual(item["format"], {"baseline": "pass", "current": "blocked"})

    def test_withdrawn_and_corrected_claims_are_not_selected_evidence_loss(self):
        arguments = deepcopy(self.arguments)
        original = LATENCY.replace("20%", "35%")
        arguments["answers"][0]["text"] = original
        for pasted, expected in ((GENERIC, "withdrawn"), (LATENCY, "corrected")):
            with self.subTest(pasted=pasted):
                comparison = self.compare(
                    {"q1": pasted, "q2": TRIALS}, arguments=arguments, keep=[]
                )["formComparison"]
                self.assertEqual(comparison["counts"]["unconfirmedEvidence"], 0)
                (claim,) = comparison["items"][0]["claimChanges"]
                self.assertEqual(claim["status"], expected)
                span = claim["baselineSpan"]
                self.assertEqual(original[span["start"] : span["end"]], "35%")

    def test_stale_baseline_when_posting_fact_state_or_selection_changes(self):
        baseline = self.register()["formComparison"]
        for change in ("posting", "fact", "selection", "rules"):
            with self.subTest(change=change):
                arguments = deepcopy(self.arguments)
                keep = deepcopy(self.keep)
                registration = dict(baseline)
                if change == "posting":
                    arguments["application"]["postingText"] = POSTING.replace(
                        "800자", "900자"
                    )
                elif change == "fact":
                    arguments["application"]["facts"][0]["verified"] = False
                elif change == "selection":
                    keep.clear()
                else:
                    registration["ruleVersion"] = "old-rules"
                comparison = self.compare(
                    {"q1": LATENCY, "q2": TRIALS},
                    arguments=arguments,
                    keep=keep,
                    registration=registration,
                )["formComparison"]
                self.assertEqual(comparison["status"], "stale")
                self.assertEqual(comparison["counts"]["identical"], 0)

    def test_unknown_or_duplicate_question_is_a_domain_error(self):
        baseline = self.register()["formComparison"]
        for entries in (
            [{"questionId": "q9", "value": ""}],
            [{"questionId": "q1", "value": ""}, {"questionId": "q1", "value": LATENCY}],
        ):
            with self.subTest(entries=entries):
                arguments = compare_arguments(self.arguments, self.keep, baseline, {})
                arguments["formCheck"]["entries"] = entries
                with self.assertRaises(ToolFailure) as failed:
                    call_tool("committee_review", arguments)
                self.assertEqual(failed.exception.code, "QUESTION_MISMATCH")

    def test_missing_baseline_required_answer_cannot_report_full_identity(self):
        arguments = deepcopy(self.arguments)
        arguments["answers"].pop()
        result = self.compare({"q1": LATENCY, "q2": ""}, arguments=arguments)
        self.assertEqual(result["submission"]["formatVerdict"], "blocked")
        self.assertEqual(result["formComparison"]["status"], "partial")

    def test_incomplete_question_inventory_cannot_report_full_identity(self):
        arguments = deepcopy(self.arguments)
        arguments["application"]["questionSetStatus"] = "partial"
        result = self.compare({"q1": LATENCY, "q2": TRIALS}, arguments=arguments)
        self.assertEqual(result["formComparison"]["status"], "partial")
        self.assertEqual(result["formComparison"]["counts"]["identical"], 2)

    def test_detail_limits_keep_the_total_and_the_selected_evidence_issue(self):
        extra_questions = (
            "- 필수: 지원 동기를 설명하세요. (500자 이내, 공백 포함)\n"
            "- 필수: 협업 경험을 설명하세요. (500자 이내, 공백 포함)\n"
            "- 필수: 도전 경험을 설명하세요. (500자 이내, 공백 포함)\n"
        )
        arguments, keep = form_fixture(
            posting_text=POSTING.replace("안내사항", extra_questions + "안내사항")
        )
        for question_id, text in (
            ("q3", "품질 검증 실무를 배우고자 지원했습니다."),
            ("q4", "팀원과 문서 기록 절차를 협의했습니다."),
            ("q5", "재현하기 어려운 문제의 조건을 조사했습니다."),
        ):
            arguments["answers"].append(
                {
                    "id": question_id.replace("q", "a"),
                    "questionId": question_id,
                    "text": text,
                }
            )
        result = self.compare({"q1": GENERIC}, arguments=arguments, keep=keep)
        comparison = result["formComparison"]
        self.assertEqual(comparison["status"], "partial")
        self.assertEqual(comparison["counts"]["target"], 5)
        self.assertEqual(comparison["counts"]["unconfirmedEvidence"], 1)
        self.assertEqual(comparison["items"][0]["questionId"], "q1")
        self.assertEqual(len(comparison["items"]) + comparison["omittedItems"], 5)
        self.assertLessEqual(len(comparison["items"]), 3)
        self.assertLessEqual(len(encode_result(result).decode()), REVIEW_MAX_CHARS)

    def test_compact_result_keeps_first_action_with_multiple_long_evidence_ids(self):
        arguments = deepcopy(self.arguments)
        for index, (answer, fact) in enumerate(
            zip(arguments["answers"], arguments["application"]["facts"], strict=True)
        ):
            answer["id"] = f"a{index}-" + "a" * 62
            fact["id"] = f"f{index}-" + "f" * 62
        repeated = "\n".join([LATENCY] * 3)
        arguments["answers"][0]["text"] = repeated
        keep = []
        start = 0
        for _ in range(3):
            start = repeated.index("20%", start)
            keep.append(
                {
                    **self.keep[0],
                    "answerId": arguments["answers"][0]["id"],
                    "factId": arguments["application"]["facts"][0]["id"],
                    "start": start,
                    "end": start + 3,
                }
            )
            start += 3
        result = self.compare(
            {"q1": GENERIC, "q2": TRIALS}, arguments=arguments, keep=keep
        )
        comparison = result["formComparison"]
        self.assertEqual(comparison["status"], "changed")
        self.assertEqual(comparison["counts"]["unconfirmedEvidence"], 3)
        self.assertEqual(comparison["items"][0]["questionId"], "q1")
        self.assertTrue(comparison["items"][0]["evidence"])
        self.assertLessEqual(len(encode_result(result).decode()), REVIEW_MAX_CHARS)

    def test_posting_snapshot_pins_the_full_question_inventory(self):
        arguments = deepcopy(self.arguments)
        arguments["answers"].pop()
        arguments["application"]["questions"].pop()
        comparison = self.compare({"q1": LATENCY}, arguments=arguments)[
            "formComparison"
        ]
        self.assertEqual(comparison["status"], "partial")
        self.assertEqual(comparison["counts"]["target"], 2)
        self.assertEqual(comparison["items"][0]["questionId"], "q2")

    def test_registers_an_intentionally_empty_optional_answer(self):
        arguments, keep = form_fixture(
            posting_text=POSTING.replace("필수: 시험 경험", "선택: 시험 경험")
        )
        arguments["answers"].pop()
        registration = call_tool(
            "committee_review",
            {
                **arguments,
                "formCheck": {
                    "mode": "baseline",
                    "keep": keep,
                    "blankQuestionIds": ["q2"],
                },
            },
        )["formComparison"]
        query = compare_arguments(
            arguments, keep, registration, {"q1": LATENCY, "q2": ""}
        )
        query["formCheck"]["blankQuestionIds"] = ["q2"]
        result = call_tool("committee_review", query)["formComparison"]
        self.assertEqual(result["status"], "identical")
        self.assertEqual(result["counts"]["identical"], 2)
        del query["formCheck"]["blankQuestionIds"]
        self.assertEqual(
            call_tool("committee_review", query)["formComparison"]["status"], "stale"
        )

    def test_registration_rejects_unverified_or_unrelated_selections(self):
        arguments = deepcopy(self.arguments)
        arguments["application"]["facts"][0]["verified"] = False
        with self.assertRaises(ToolFailure):
            self.register(arguments=arguments)
        keep = [dict(self.keep[0], start=0)]
        with self.assertRaises(ToolFailure):
            self.register(keep=keep)


class FormComparisonHTTPTests(unittest.TestCase):
    setUpClass = classmethod(http.HTTPTests.setUpClass.__func__)
    stop = classmethod(http.HTTPTests.stop.__func__)
    post = http.HTTPTests.post
    call = http.HTTPTests.call
    success = http.HTTPTests.success

    def test_registration_then_rewrite_then_restored_over_http(self):
        arguments, keep = form_fixture(self.success)
        registration = self.success(
            "committee_review",
            {**arguments, "formCheck": {"mode": "baseline", "keep": keep}},
        )["formComparison"]
        for pasted, expected in ((GENERIC, "changed"), (LATENCY, "identical")):
            result = self.success(
                "committee_review",
                compare_arguments(
                    arguments, keep, registration, {"q1": pasted, "q2": TRIALS}
                ),
            )
            self.assertEqual(result["formComparison"]["status"], expected)
            self.assertLessEqual(len(encode_result(result).decode()), REVIEW_MAX_CHARS)
