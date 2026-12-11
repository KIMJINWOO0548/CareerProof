"""Paired, synthetic source-reading cases. Spans always refer to the original input."""

import unicodedata
import unittest

from backend.fact_ledger import extract_resume_evidence
from backend.mcp_source_assessment import SourceIndex, assess_source, public_assessment

LATENCY = "제가 결제 API의 평균 응답 시간을 20% 줄였습니다."
TRIALS = "제가 안전 인터록 시험 12건을 수행했습니다."
MEASURED = "제가 결제 API의 평균 응답 시간을 500ms에서 400ms로 줄였습니다."
RETRACTED = "이 수치는 측정 오류로 철회했고 개인 성과에서 제외했습니다."


def fixture(*lines):
    source = "프로젝트\n" + "\n".join("- " + line for line in lines)
    ledger = extract_resume_evidence({"text": source})
    facts = [dict(fact, verified=True) for fact in ledger["facts"]]
    return source, facts


def item(text, source, facts):
    return assess_source([{"id": "a1", "text": text}], facts, source)[0]


class SourceAssessmentTests(unittest.TestCase):
    def test_withdrawal_and_reconfirmation_minimal_pairs(self):
        for claim, wrong in [(LATENCY, "25%"), (TRIALS, "13건")]:
            correct = "20%" if claim == LATENCY else "12건"
            for suffix, verdict, action in (
                (RETRACTED, "contradicted", "confirm_source"),
                (
                    "해당 측정값을 개인 성과에서 제외했습니다.",
                    "contradicted",
                    "confirm_source",
                ),
                (
                    "측정을 재실행해 같은 결과를 확인했습니다.",
                    "contradicted",
                    "propose_value",
                ),
                ("이 수치는 철회하지 않았습니다.", "contradicted", "propose_value"),
                (
                    "이 수치의 철회 여부를 검토 중입니다.",
                    "indeterminate",
                    "confirm_source",
                ),
                (
                    "‘이 수치는 철회되었습니다’라는 의견을 들었습니다.",
                    "indeterminate",
                    "confirm_source",
                ),
            ):
                with self.subTest(claim=claim, suffix=suffix):
                    source, facts = fixture(claim + " " + suffix)
                    row = item(claim.replace(correct, wrong), source, facts[:1])
                    self.assertEqual((row["status"], row["action"]), (verdict, action))
                    if action == "propose_value":
                        self.assertEqual(row["replacement"], correct)
                    else:
                        self.assertNotIn("replacement", row)
                        correction = next(
                            r for r in row["refs"] if r["role"] == "correction"
                        )
                        span = correction["sourceSpan"]
                        self.assertEqual(source[span["start"] : span["end"]], suffix)

    def test_other_bullets_and_duplicate_bindings(self):
        source, facts = fixture(LATENCY, TRIALS + " " + RETRACTED)
        self.assertEqual(item(LATENCY, source, facts)["action"], "keep")
        self.assertEqual(item(TRIALS, source, facts)["action"], "confirm_source")
        source, facts = fixture(LATENCY, LATENCY + " " + RETRACTED)
        row = item(LATENCY, source, facts)
        self.assertEqual(row["status"], "indeterminate")
        self.assertNotIn("replacement", row)
        self.assertNotIn(facts[0]["id"], SourceIndex(facts, source).bound_ids)

    def test_requirement_cards_can_exclude_only_disputed_measurement_ids(self):
        for line, excluded in ((MEASURED, False), (MEASURED + " " + RETRACTED, True)):
            source, facts = fixture(line, TRIALS)
            rejected = SourceIndex(facts, source).unsafe_measurement_ids
            self.assertEqual(facts[0]["id"] in rejected, excluded)
            self.assertNotIn(facts[-1]["id"], rejected)
        source, facts = fixture(MEASURED, LATENCY.replace("20%", "25%"), TRIALS)
        self.assertEqual(
            SourceIndex(facts, source).unsafe_measurement_ids,
            {f["id"] for f in facts[:2]},
        )

    def test_arithmetic_pairs_and_summary_conflict(self):
        draft = LATENCY.replace("20%", "25%")
        for end, status, action, computed in [
            ("400ms", "contradicted", "propose_value", "20"),
            ("375ms", "supported", "keep", "25"),
        ]:
            source, facts = fixture(MEASURED.replace("400ms", end))
            row = item(draft, source, facts)
            self.assertEqual((row["status"], row["action"]), (status, action))
            self.assertEqual(row["calculation"]["computedPercent"], computed)
            terms = [
                source[r["sourceSpan"]["start"] : r["sourceSpan"]["end"]]
                for r in row["refs"]
            ]
            self.assertEqual(terms, ["500ms", end])
        for summary, expected in [
            (draft, "source_conflict"),
            (LATENCY, "contradicted"),
        ]:
            source, facts = fixture(MEASURED, summary)
            row = item(draft, source, facts)
            self.assertEqual(row["status"], expected)
            if expected == "source_conflict":
                self.assertNotIn("replacement", row)
                self.assertEqual(
                    {r["role"] for r in row["refs"]}, {"claim", "measurement"}
                )
        source, facts = fixture(MEASURED)
        self.assertEqual(
            item(draft, source, [dict(facts[0], verified=False)])["action"],
            "confirm_source",
        )

    def test_inapplicable_arithmetic_does_not_propose(self):
        draft = LATENCY.replace("20%", "25%")
        for measured in (
            MEASURED.replace("500ms", "0ms"),
            MEASURED.replace("500ms", "600ms").replace("400ms", "500ms"),
            MEASURED.replace("500ms", "약 500ms"),
            MEASURED.replace("400ms", "p95 400ms"),
            MEASURED.replace("제가", "팀이"),
            MEASURED.replace("제가", "2024년에 제가"),
            MEASURED.replace("결제 API", "송금 API"),
            MEASURED.replace("평균", "p95"),
            MEASURED.replace("결제 API", "시험 환경의 결제 API"),
        ):
            with self.subTest(measured=measured):
                source, facts = fixture(measured)
                row = item(draft, source, facts)
                self.assertEqual(row["action"], "confirm_source")
                self.assertNotIn("replacement", row)
        source, facts = fixture(MEASURED)
        self.assertNotIn(
            "replacement",
            item(draft.replace("평균 응답 시간", "처리량"), source, facts),
        )

    def test_raw_positions_and_document_identity(self):
        source, facts = fixture(LATENCY + " " + RETRACTED)
        raw = unicodedata.normalize("NFD", source.replace("\n", "\r\n"))
        draft = unicodedata.normalize("NFD", LATENCY.replace("20%", "25%"))
        row = item(draft, raw, facts[:1])
        self.assertEqual(row["action"], "confirm_source")
        self.assertEqual(
            draft[row["claimSpan"]["start"] : row["claimSpan"]["end"]], "25%"
        )
        quotes = [
            unicodedata.normalize(
                "NFC", raw[r["sourceSpan"]["start"] : r["sourceSpan"]["end"]]
            )
            for r in row["refs"]
        ]
        self.assertEqual(quotes, [LATENCY, RETRACTED])
        fresh, _ = fixture(LATENCY)
        self.assertEqual(item(draft, fresh, facts[:1])["status"], "indeterminate")
        self.assertEqual(
            item(draft, source, [dict(facts[0], text="20%")])["status"], "indeterminate"
        )

    def test_source_outside_ledger_or_capacity_cannot_authorize_a_value(self):
        draft = LATENCY.replace("20%", "25%")
        source, facts = fixture(LATENCY)
        for extra in (["별도 기록 " + str(i) for i in range(121)], ["분석" * 2010]):
            raw = source + "\n" + "\n".join("- " + line for line in extra)
            row = item(draft, raw, facts)
            self.assertEqual(row["reasonCode"], "INCOMPLETE_LEDGER")
            self.assertNotIn("replacement", row)
        # An unselected competing number before the first recognized section
        # must still prevent a suggested replacement.
        raw = draft + "\n" + source
        facts = [
            dict(f, verified=True)
            for f in extract_resume_evidence({"text": raw})["facts"]
        ]
        self.assertEqual(item(draft, raw, facts)["action"], "confirm_source")

    def test_numerical_boundaries_and_arrow_form(self):
        draft = LATENCY.replace("20%", "25%")
        for pair in (
            "-500ms에서 400ms",
            "500ms에서 -400ms",
            "500~600ms에서 400ms",
            "0.00000001ms에서 0.000000001ms",
            "274877906944ms에서 0.000001ms",
        ):
            source, facts = fixture(MEASURED.replace("500ms에서 400ms", pair))
            self.assertNotIn("replacement", item(draft, source, facts), pair)
        source, facts = fixture("제가 결제 API의 평균 응답 시간: 500ms → 400ms")
        self.assertEqual(item(draft, source, facts)["replacement"], "20%")

    def test_alternate_measurement_spelling_cannot_hide_a_conflict(self):
        summary = LATENCY.replace("20%", "25%")
        draft = summary.replace("25%", "29%")
        for pair, status in (
            ("1,500ms에서 1,200ms", "source_conflict"),
            ("1,50ms에서 1,20ms", "indeterminate"),
            ("1.500.0ms에서 1.200.0ms", "indeterminate"),
            ("1,500에서 1,200ms", "indeterminate"),
            ("1,500ms에서 1,200", "indeterminate"),
            ("1,500µs에서 1,200µs", "indeterminate"),
            ("1.5e3ms에서 1.2e3ms", "indeterminate"),
        ):
            with self.subTest(pair=pair):
                source, facts = fixture(
                    MEASURED.replace("500ms에서 400ms", pair), summary
                )
                row = item(draft, source, facts)
                self.assertEqual(row["status"], status)
                self.assertNotIn("replacement", row)

    def test_bounded_view_keeps_counts_and_prioritizes_issues(self):
        source, facts = fixture(LATENCY, TRIALS + " " + RETRACTED)
        answers = [{"id": f"a{i}", "text": LATENCY} for i in range(5)]
        answers.append({"id": "a5", "questionId": "q2", "text": TRIALS})
        result = public_assessment(assess_source(answers, facts, source))
        self.assertEqual((len(result["items"]), result["omittedItems"]), (3, 3))
        self.assertEqual(result["counts"]["supported"], 5)
        self.assertEqual(result["items"][0]["questionId"], "q2")
