import json
import os
import subprocess
import sys
import unittest

from backend.committee import review_application
from backend.mcp_tools import call_tool
from backend.style_rules import score_text
from tests.test_builder_mcp_analysis import fact
from tests.test_mcp_form_comparison import (
    LATENCY,
    TRIALS,
    compare_arguments,
    form_fixture,
)


class UnitEvidenceTests(unittest.TestCase):
    def check(self, draft, *facts):
        return call_tool("style_check", {"text": draft, "facts": list(facts)})[
            "numericEvidence"
        ]["checks"]

    def test_changed_duration_latency_and_factor_return_verified_replacements(self):
        for sentence, original, changed in (
            ("제가 결제 API 인턴으로 6개월간 근무했습니다.", "6개월", "1년"),
            ("제가 결제 API의 평균 응답 시간을 300ms로 줄였습니다.", "300ms", "500ms"),
            ("제가 주문 배치의 처리량을 2배 늘렸습니다.", "2배", "3배"),
        ):
            with self.subTest(original=original):
                draft = "🙂\r\n" + sentence.replace(original, changed)
                (row,) = self.check(draft, fact(sentence))
                self.assertEqual("mismatch", row["status"])
                self.assertEqual(changed, draft[row["start"] : row["end"]])
                self.assertEqual(original, row["replacement"])
                self.assertEqual(["f1"], [e["factId"] for e in row["evidence"]])

    def test_withdrawn_source_is_not_a_correction_even_when_fact_is_verified(self):
        withdrawn = "이 수치는 측정 오류로 철회했고 개인 성과에서 제외했습니다."
        for note, expected in (
            (withdrawn, "review_required"),
            ("재측정해 같은 결과를 확인했습니다.", "mismatch"),
        ):
            result = call_tool(
                "extract_resume_evidence",
                {"text": "프로젝트\n- " + LATENCY + " " + note},
            )
            facts = [dict(f, verified=True) for f in reversed(result["facts"])]
            (check,) = self.check(LATENCY.replace("20%", "25%"), *facts)
            self.assertEqual(expected, check["status"])
            self.assertEqual(expected == "mismatch", "replacement" in check)

    def test_style_uses_the_workbench_tie_rounding(self):
        text = "\n".join(["이를 통해 수행했습니다."] * 3 + ["결과를 점검했습니다."] * 5)
        self.assertEqual(11.3, score_text(text)["axes"]["cliche"])

    def test_desktop_rule_mode_and_mcp_return_identical_scores_without_transport(self):
        draft = {
            "id": "a1",
            "title": "지원 동기",
            "text": "제가 결제 API를 구현했습니다.",
        }
        requirements = ["결제 API 실무 경험"]
        args = {
            "answers": [draft],
            "organization": "한빛",
            "requirements": requirements,
        }
        desktop = review_application(
            dict(args, mode="deterministic", scope="application", confirmed=True),
            send=lambda *args: self.fail("local rubric contacted a provider"),
        )
        from tests.test_builder_mcp_analysis import requirement

        mcp = call_tool(
            "committee_review", dict(args, requirements=[requirement(requirements[0])])
        )
        self.assertEqual(
            (mcp["engine"], mcp["total"]), (desktop["engine"], desktop["total"])
        )
        self.assertEqual(
            [p["score"] for p in mcp["personas"]],
            [p["score"] for p in desktop["personas"]],
        )

    def test_equivalent_units_and_calendar_year(self):
        source = "제가 결제 API 인턴으로 6개월 근무했습니다."
        (row,) = self.check(source.replace("6개월", "2년간"), fact(source))
        self.assertEqual("6개월", row.get("replacement"))
        for original, alternate in (
            ("제가 결제 API 인턴으로 1년간 근무했습니다.", "12개월"),
            ("제가 결제 API 응답 시간을 0.3초로 줄였습니다.", "300ms"),
        ):
            token = "1년" if "1년" in original else "0.3초"
            (row,) = self.check(original.replace(token, alternate), fact(original))
            self.assertEqual("matched", row["status"])
        self.assertFalse(self.check("2024년 3월에 입사했습니다."))

    def test_ambiguous_metric_and_unverified_quantities_are_pending(self):
        source = "제가 결제 API 응답 시간을 300ms로 줄였습니다."
        for draft, facts in (
            (source.replace("결제", "검색"), [fact(source)]),
            (source.replace("ms로", "ms만큼"), [fact(source)]),
            (source.replace("300ms", "약 500ms"), [fact(source)]),
            (source.replace("제가", "팀이"), [fact(source)]),
            (source, [fact(source, verified=False)]),
            ("제가 처리량을 3배 늘렸습니다.", []),
            ("팀원 5명이 참여했습니다.", []),
        ):
            with self.subTest(draft=draft):
                (row,) = self.check(draft, *facts)
                self.assertEqual("review_required", row["status"])
                self.assertNotIn("replacement", row)

    def test_committee_separates_duration_conflict_from_format(self):
        text = "제가 결제 API 인턴으로 1년간 근무했습니다."
        args, _ = form_fixture()
        args["answers"][0]["text"] = text
        args["application"]["facts"].append(fact(text.replace("1년", "6개월")))
        sub = call_tool("committee_review", args)["submission"]
        self.assertEqual("ready", sub["formatVerdict"])
        self.assertEqual("mismatch", sub["claimCoverage"]["status"])
        self.assertEqual("duration", sub["claimCoverage"]["checks"][0]["kind"])

    def test_disappeared_unselected_claim_cannot_hide_behind_another_scope(self):
        args, _ = form_fixture()
        base = call_tool(
            "committee_review", {**args, "formCheck": {"mode": "baseline", "keep": []}}
        )["formComparison"]
        values = {"q1": LATENCY.replace("결제", "검색"), "q2": TRIALS}
        result = call_tool(
            "committee_review", compare_arguments(args, [], base, values)
        )
        item = result["formComparison"]["items"][0]
        self.assertEqual(
            ["withdrawn"], [change["status"] for change in item["claimChanges"]]
        )
        self.assertEqual(0, result["formComparison"]["counts"]["unconfirmedEvidence"])

    def test_unanchored_fabricated_limit_cannot_override_attached_posting(self):
        args, _ = form_fixture()
        question = args["application"]["questions"][0]
        source = question["sources"][0]
        source.pop("sourceRef")
        source["quote"] = source["quote"].replace("800자", "900자")
        question["limit"]["quote"] = question["limit"]["quote"].replace(
            "800자", "900자"
        )
        question["limit"]["maxChars"] = 900
        sub = call_tool("committee_review", args)["submission"]
        self.assertNotEqual("ready", sub["formatVerdict"])
        self.assertNotIn("q1", sub["coverage"]["checkedQuestionIds"])

    def test_valid_source_reference_does_not_authorize_a_forged_limit(self):
        args, _ = form_fixture()
        limit = args["application"]["questions"][0]["limit"]
        limit["maxChars"] = 999
        limit["quote"] = limit["quote"].replace("800", "999")
        sub = call_tool("committee_review", args)["submission"]
        self.assertEqual("unknown", sub["coverage"]["formatPolicy"])
        self.assertNotIn("q1", sub["coverage"]["checkedQuestionIds"])

    def test_rule_scores_repeat_across_fresh_process_hash_seeds(self):
        program = """
import json
from backend.committee import review_application
from backend.mcp_tools import call_tool
from tests.test_mcp_form_comparison import form_fixture
args, _ = form_fixture()
desktop = review_application({
    'mode': 'deterministic', 'scope': 'application', 'confirmed': True,
    'answers': args['answers'], 'organization': args['organization'],
    'requirements': [r['text'] for r in args['requirements']],
})
committee = call_tool('committee_review', args)
style = call_tool('style_check', {'text': args['answers'][0]['text'] * 12,
                                 'facts': args['application']['facts']})
print(json.dumps([desktop['total'], committee['total'], style['total'], style['axes']], sort_keys=True))
"""
        runs = [
            json.loads(
                subprocess.check_output(
                    [sys.executable, "-c", program],
                    timeout=30,
                    env={**os.environ, "PYTHONHASHSEED": seed},
                )
            )
            for seed in ("1", "99")
        ]
        self.assertEqual(runs[0], runs[1])
        self.assertEqual(runs[0][0], runs[0][1])
