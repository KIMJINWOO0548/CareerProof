import unittest
from unittest.mock import patch

from backend.mcp_content_guard import project_result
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
        validate_result("match_requirements", project_result(embedded))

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
        validate_result("committee_review", project_result(result))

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
        validate_result(name, project_result(committee_review({"answers": answers})))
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
        validate_result(name, project_result(style_check(arguments)))
        for update in (
            {"text": arguments["text"] + "한"},
            {"facts": [*arguments["facts"], fact("Java 개발", "f40")]},
        ):
            with self.assertRaises(ToolFailure) as failure:
                validate_input(name, arguments | update)
            self.assertEqual("LIMIT_EXCEEDED", failure.exception.code)


class NumericEvidenceTests(unittest.TestCase):
    SOURCE = "제가 안전 인터록 시험 12건을 수행했습니다."

    def check(self, text, *facts):
        result = style_check({"text": text, "facts": list(facts)})
        validate_result("style_check", project_result(result))
        return result["numericEvidence"]

    def test_verified_count_correction_survives_short_draft_abstention(self):
        source = fact(self.SOURCE, "f12") | {"page": 1}
        draft = self.SOURCE.replace("12건", "13건")
        result = style_check({"text": draft, "facts": [source]})
        validate_result("style_check", project_result(result))
        self.assertTrue(result["abstain"])
        self.assertEqual([], result["highlights"])
        numeric = result["numericEvidence"]
        self.assertEqual("mismatch", numeric["status"])
        self.assertEqual(
            [
                {
                    "claim": "13건",
                    "start": 13,
                    "end": 16,
                    "status": "mismatch",
                    "code": "NUMERIC_MISMATCH",
                    "replacement": "12건",
                    "evidence": [
                        {
                            "factId": "f12",
                            "quote": self.SOURCE,
                            "quantity": "12건",
                            "page": 1,
                        }
                    ],
                }
            ],
            numeric["checks"],
        )
        matched = self.check(self.SOURCE, source)
        self.assertEqual("matched", matched["status"])
        self.assertIsNone(matched["checks"][0]["code"])
        self.assertNotIn("replacement", matched["checks"][0])

    def test_unverified_and_contextually_different_facts_cannot_ground_claim(self):
        for changed in (
            fact(self.SOURCE, verified=False),
            fact(self.SOURCE.replace("안전 인터록", "화재 감지")),
            fact(self.SOURCE.replace("제가", "동료가")),
            fact(self.SOURCE.replace("제가", "선배가")),
            fact(self.SOURCE.replace("수행했습니다", "검토했습니다")),
            fact(self.SOURCE.replace("12건", "12명")),
            fact(self.SOURCE.replace("수행했습니다", "수행하지 않았습니다")),
        ):
            with self.subTest(text=changed["text"]):
                numeric = self.check(self.SOURCE, changed)
                self.assertEqual("review_required", numeric["status"])
                self.assertNotIn("replacement", numeric["checks"][0])
                self.assertEqual([], numeric["checks"][0]["evidence"])

    def test_conflicting_amounts_are_ambiguous_even_if_one_value_matches(self):
        numeric = self.check(
            self.SOURCE,
            fact(self.SOURCE, "z"),
            fact(self.SOURCE.replace("12건", "13건"), "a"),
        )
        check = numeric["checks"][0]
        self.assertEqual("review_required", numeric["status"])
        self.assertEqual("NUMERIC_SCOPE_AMBIGUOUS", check["code"])
        self.assertEqual(["a", "z"], [item["factId"] for item in check["evidence"]])
        self.assertNotIn("replacement", check)

    def test_conflict_within_one_fact_returns_both_quotes_in_source_order(self):
        other = self.SOURCE.replace("12건", "13건")
        numeric = self.check(
            self.SOURCE, fact(f"{other}\n{self.SOURCE}\n{other}", "f12")
        )
        check = numeric["checks"][0]
        self.assertEqual("review_required", check["status"])
        self.assertNotIn("replacement", check)
        self.assertEqual(
            [("f12", other), ("f12", self.SOURCE)],
            [(entry["factId"], entry["quote"]) for entry in check["evidence"]],
        )

    def test_one_sided_and_different_periods_cannot_ground_replacement(self):
        draft = self.SOURCE.replace("12건", "13건")
        dated_fact = fact(self.SOURCE) | {"period": "2024"}
        for source, text in (
            (dated_fact, f"2025년 실적입니다. {draft}"),
            (dated_fact, f"2025년 실적\n\n{draft}"),
            (fact(self.SOURCE), f"[2025년 실적]\n\n{draft}"),
            (dated_fact, draft),
            (fact(self.SOURCE), f"2025년 실적입니다. {draft}"),
            (dated_fact, draft.replace("제가", "제가 2024년까지")),
        ):
            with self.subTest(period=source["period"], draft=text):
                check = self.check(text, source)["checks"][0]
                self.assertEqual("review_required", check["status"])
                self.assertEqual("NUMERIC_SCOPE_AMBIGUOUS", check["code"])
                self.assertNotIn("replacement", check)

    def test_matching_period_grounds_replacement_from_metadata_or_quote(self):
        draft = self.SOURCE.replace("12건", "13건")
        for source in (
            fact(self.SOURCE) | {"period": "2024"},
            fact(self.SOURCE.replace("제가", "제가 2024년에")),
        ):
            for text in (
                f"2024년 실적입니다. {draft}",
                draft.replace("제가", "제가 2024년에"),
            ):
                with self.subTest(source=source, draft=text):
                    check = self.check(text, source)["checks"][0]
                    self.assertEqual("NUMERIC_MISMATCH", check["code"])
                    self.assertEqual("12건", check["replacement"])

    def test_unparsed_period_headings_prevent_count_replacement(self):
        draft = self.SOURCE.replace("12건", "13건")
        for heading in ("2025년 2분기 실적:", "2025년 실적 요약:"):
            with self.subTest(heading=heading):
                numeric = self.check(
                    f"{heading}\n{draft}\n\n{draft}", fact(self.SOURCE)
                )
                guarded, separate = numeric["checks"]
                self.assertEqual("review_required", guarded["status"])
                self.assertEqual("NUMERIC_SCOPE_AMBIGUOUS", guarded["code"])
                self.assertNotIn("replacement", guarded)
                self.assertEqual("12건", separate["replacement"])

    def test_same_scope_approximate_source_prevents_correction(self):
        numeric = self.check(
            self.SOURCE.replace("12건", "13건"),
            fact(self.SOURCE, "exact"),
            fact(self.SOURCE.replace("12건", "약 15건"), "approximate"),
        )
        self.assertEqual("review_required", numeric["status"])
        self.assertNotIn("replacement", numeric["checks"][0])

    def test_four_digit_count_range_is_not_treated_as_period(self):
        numeric = self.check(
            self.SOURCE.replace("12건", "13건"),
            fact(self.SOURCE, "exact"),
            fact(self.SOURCE.replace("12건", "2024~2025건"), "range"),
        )
        self.assertEqual("review_required", numeric["status"])
        self.assertNotIn("replacement", numeric["checks"][0])

    def test_missing_source_page_is_omitted(self):
        source = {
            key: value for key, value in fact(self.SOURCE).items() if key != "page"
        }
        check = self.check(self.SOURCE, source)["checks"][0]
        self.assertEqual("matched", check["status"])
        self.assertNotIn("page", check["evidence"][0])

    def test_nfkc_claim_uses_original_offsets_and_quote(self):
        source = "제가 안전 인터록 시험 １２건을 수행했습니다."
        draft = "🙂 ㎏ 준비 작업입니다.\r\n제가 안전 인터록 시험 ⑬　건을 수행했습니다."
        check = self.check(draft, fact(source))["checks"][0]
        self.assertEqual("mismatch", check["status"])
        self.assertEqual("⑬　건", check["claim"])
        self.assertEqual(check["claim"], draft[check["start"] : check["end"]])
        self.assertEqual(source, check["evidence"][0]["quote"])
        self.assertEqual("12건", check["replacement"])

    def test_multiple_claims_keep_source_order_and_mismatch_priority(self):
        draft = (
            self.SOURCE
            + "\r\n"
            + self.SOURCE.replace("12건", "13건")
            + "\n시험 12명 참여."
        )
        numeric = self.check(draft, fact(self.SOURCE))
        self.assertEqual("mismatch", numeric["status"])
        self.assertEqual(
            ["matched", "mismatch", "review_required"],
            [check["status"] for check in numeric["checks"]],
        )
        self.assertEqual(
            ["12건", "13건", "12명"], [check["claim"] for check in numeric["checks"]]
        )
        self.assertEqual(
            {"status": "no_claims", "checks": []}, self.check("검증을 수행했습니다.")
        )

    def test_alternative_and_approximate_amounts_cannot_produce_replacements(self):
        for quantity in ("약 13건", "12~13건", "12건 또는 13건", "최소 13건", "13.0건"):
            with self.subTest(quantity=quantity):
                draft = self.SOURCE.replace("12건", quantity)
                numeric = self.check(draft, fact(self.SOURCE))
                self.assertEqual("review_required", numeric["status"])
                self.assertTrue(numeric["checks"])
                self.assertTrue(
                    all("replacement" not in check for check in numeric["checks"])
                )

    def test_written_korean_count_and_limit_are_flagged_without_replacement(self):
        for amount, claim in (
            ("열세 건", "열세 건"),
            ("13건까지", "13건"),
            ("13건내외", "13건"),
        ):
            with self.subTest(amount=amount):
                draft = self.SOURCE.replace("12건", amount)
                numeric = self.check(draft, fact(self.SOURCE))
                self.assertEqual("review_required", numeric["status"])
                check = numeric["checks"][0]
                self.assertEqual("review_required", check["status"])
                self.assertEqual("NUMERIC_SCOPE_AMBIGUOUS", check["code"])
                self.assertEqual(claim, draft[check["start"] : check["end"]])
                self.assertNotIn("replacement", check)

    def test_too_many_distinct_conflicting_quotes_returns_output_limit_error(self):
        source = fact(
            "\n".join(self.SOURCE.replace("12건", f"{count}건") for count in range(41))
        )
        with self.assertRaises(ToolFailure) as failure:
            self.check(self.SOURCE, source)
        self.assertEqual("OUTPUT_TOO_LARGE", failure.exception.code)
