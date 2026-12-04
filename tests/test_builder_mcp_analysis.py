import unittest
from unittest.mock import patch

from backend.mcp_contract import ToolFailure, validate_input, validate_result
from backend.requirement_match import match_requirements
from backend.rubric_review import ROLES, committee_review
from backend.style_rules import style_check


def fact(text, fact_id="f1", verified=True):
    return {
        "id": fact_id,
        "text": text,
        "verified": verified,
        "source": "resume",
        "page": None,
        "section": "projects",
        "period": "",
        "technologies": [],
    }


def requirement(text, requirement_id="r7"):
    return {
        "id": requirement_id,
        "text": text,
        "category": "qualifications",
        "role": "엔지니어",
        "section": "자격요건",
    }


class MatchingTests(unittest.TestCase):
    def test_resume_without_candidates_requires_more_input(self):
        with self.assertRaises(ToolFailure) as failure:
            match_requirements(
                {
                    "resumeText": "경력",
                    "requirements": [requirement("Python")],
                }
            )
        self.assertEqual(failure.exception.code, "NO_FACTS")

    def test_verified_evidence_leads_when_unverified_match_is_stronger(self):
        facts = [
            fact("Python SQL Docker 시스템을 구현했습니다.", "candidate", False),
            fact("Python SQL을 사용해 구현했습니다.", "confirmed"),
        ]
        result = match_requirements(
            {
                "facts": facts,
                "requirements": [requirement("Python SQL Docker")],
            }
        )["requirements"][0]
        self.assertEqual(("r7", "met"), (result["requirementId"], result["status"]))
        self.assertEqual(
            ["confirmed", "candidate"], [e["factId"] for e in result["evidence"]]
        )
        for entry, original in zip(result["evidence"], reversed(facts), strict=True):
            self.assertIn(entry["quote"], original["text"])
            self.assertEqual(entry["verified"], original["verified"])

    def test_plans_negation_and_other_peoples_work_are_partial(self):
        for sentence in (
            "Python을 구현할 계획입니다.",
            "Python을 사용하지 않았습니다.",
            "동료가 Python을 구현했습니다.",
        ):
            with self.subTest(sentence=sentence):
                result = match_requirements(
                    {
                        "facts": [fact(sentence)],
                        "requirements": [requirement("Python")],
                    }
                )
                self.assertEqual("partial", result["requirements"][0]["status"])

    def test_degree_and_years_are_unknown_and_or_tie_keeps_first(self):
        result = match_requirements(
            {
                "facts": [
                    fact("Python을 개발했습니다.", "z"),
                    fact("Java를 개발했습니다.", "a"),
                ],
                "requirements": [
                    requirement("학사 학위", "r4"),
                    requirement("3년 이상", "r6"),
                    requirement("Python 또는 Java"),
                ],
            }
        )
        self.assertEqual(
            ["unknown", "unknown", "met"], [m["status"] for m in result["requirements"]]
        )
        self.assertEqual("z", result["requirements"][2]["evidence"][0]["factId"])

    def test_tool_matches_explicitly_extracted_facts(self):
        from backend.fact_ledger import extract_resume_evidence

        text = "프로젝트\n- Python으로 정산 시간을 측정했습니다."
        requirements = [requirement("Python")]
        facts = extract_resume_evidence({"text": text})["facts"]
        extracted = match_requirements({"facts": facts, "requirements": requirements})
        embedded = match_requirements(
            {"resumeText": text, "requirements": requirements}
        )
        self.assertEqual(extracted, embedded)
        self.assertEqual("partial", embedded["requirements"][0]["status"])
        validate_result("match_requirements", embedded)

    def test_verified_mention_alone_is_partial(self):
        result = match_requirements(
            {
                "facts": [fact("Python SQL Docker")],
                "requirements": [requirement("Python")],
            }
        )
        self.assertEqual("partial", result["requirements"][0]["status"])


class ReviewTests(unittest.TestCase):
    def test_deductions_preserve_answer_identity_and_original_quotes(self):
        raw = "가나다를 구현했습니다.\r\n🙂 성과를 정리했습니다."
        answers = [{"id": "original", "text": raw}, {"id": "copy", "text": raw}]
        result = committee_review(
            {"answers": answers, "requirements": [requirement("Python")]}
        )
        self.assertEqual(
            ["tech", "peer", "hr", "editor", "exec"],
            [p["id"] for p in result["personas"]],
        )
        criteria = [c for p in result["personas"] for c in p["criteria"]]
        self.assertEqual(15, len(criteria))
        self.assertEqual(100, sum(c["weight"] for c in criteria))
        for item in criteria:
            if item["level"] == "L4":
                self.assertIsNone(item["answerId"])
                self.assertEqual("", item["quote"])
            else:
                self.assertEqual("original", item["answerId"])
                self.assertTrue(item["quote"] and item["reason"] and item["fix"])
                self.assertIn(item["quote"], raw)

    def test_cp949_warning(self):
        result = committee_review(
            {
                "answers": [{"id": "a", "text": "경험을 정리했습니다 🙂"}],
                "formatRules": {"byteEncoding": "cp949"},
            }
        )
        self.assertTrue(any("CP949" in warning for warning in result["warnings"]))

    def test_all_l2_criteria_aggregate_to_40_points(self):
        l2_rules = {
            criterion["id"]: ("L2", [], "답변.", "보완할 근거", "근거 추가")
            for role in ROLES
            for criterion in role["criteria"]
        }
        with patch("backend.rubric_review._rules", return_value=l2_rules):
            result = committee_review({"answers": [{"id": "a", "text": "답변."}]})
        self.assertEqual({"value": 40, "max": 100}, result["total"])
        validate_result("committee_review", result)

    def test_limits_apply_to_each_answer(self):
        result = committee_review(
            {
                "answers": [
                    {"id": "a", "text": "답변의 근거입니다."},
                    {"id": "b", "text": "문항별 분량입니다."},
                ],
                "formatRules": {"maxChars": 15},
            }
        )
        criterion = next(
            c
            for p in result["personas"]
            for c in p["criteria"]
            if c["id"] == "editor_3"
        )
        self.assertEqual("L3", criterion["level"])

    def test_review_input_boundaries(self):
        name = "committee_review"
        answers = [
            {"id": str(i), "text": "한" * length}
            for i, length in enumerate((12000, 12000, 12000, 3994, 1, 1, 1, 1, 1, 1))
        ]
        validate_input(name, {"answers": answers})
        validate_result(name, committee_review({"answers": answers}))
        oversized = [
            [{"id": str(i), "text": "한"} for i in range(11)],
            [{"id": "a", "text": "한" * 12001}],
            [*answers[:-1], {"id": answers[-1]["id"], "text": "한한"}],
        ]
        for candidate in oversized:
            with self.assertRaises(ToolFailure) as failure:
                validate_input(name, {"answers": candidate})
            self.assertEqual("LIMIT_EXCEEDED", failure.exception.code)


class StyleTests(unittest.TestCase):
    def test_threshold_counts_graphemes_after_normalization_and_trimming(self):
        short = style_check({"text": " " + "가" * 299 + " "})
        target = style_check({"text": " " + "가" * 300 + " "})
        self.assertEqual(
            (True, None, None, []),
            (short["abstain"], short["total"], short["axes"], short["highlights"]),
        )
        self.assertFalse(target["abstain"])
        self.assertEqual(302, target["counts"]["chars"])

    def test_original_highlight_ranges_with_repeated_phrases_and_crlf(self):
        text = "🙂 가나다.\r\n" + "귀사의 발전에 기여하고 싶습니다.\r\n" * 20
        result = style_check({"text": text, "limits": {"byteEncoding": "cp949"}})
        self.assertEqual("unencodable", result["counts"]["status"])
        self.assertIsNone(result["counts"]["bytes"])
        self.assertTrue(result["highlights"])
        positions = []
        for h in result["highlights"]:
            self.assertEqual(text[h["start"] : h["end"]], h["quote"])
            positions.append((h["start"], h["end"], h["rule"]))
        self.assertEqual(sorted(set(positions)), positions)
        self.assertGreater(len({start for start, _, _ in positions}), 1)

    def test_only_verified_facts_contribute_to_specificity(self):
        sentence = "제가 직접 결제 시스템을 구현하고 처리 시간을 30% 줄였습니다."
        text = (sentence + " ") * 15
        baseline = style_check({"text": text})
        candidate = style_check(
            {"text": text, "facts": [fact(sentence, verified=False)]}
        )
        confirmed = style_check({"text": text, "facts": [fact(sentence)]})
        self.assertEqual(baseline["axes"], candidate["axes"])
        self.assertGreater(
            candidate["axes"]["specificity_deficit"],
            confirmed["axes"]["specificity_deficit"],
        )

    def test_style_input_boundaries(self):
        name = "style_check"
        arguments = {
            "text": "한" * 16000,
            "facts": [fact("Python 개발", f"f{i}") for i in range(40)],
        }
        validate_input(name, arguments)
        validate_result(name, style_check(arguments))
        for update in (
            {"text": arguments["text"] + "한"},
            {"facts": [*arguments["facts"], fact("Java 개발", "f40")]},
        ):
            with self.assertRaises(ToolFailure) as failure:
                validate_input(name, arguments | update)
            self.assertEqual("LIMIT_EXCEEDED", failure.exception.code)
