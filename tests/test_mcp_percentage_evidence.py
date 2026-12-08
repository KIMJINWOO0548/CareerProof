import unittest

from backend.style_rules import numeric_evidence, percentage_evidence, style_check
from tests.test_builder_mcp_analysis import fact
from tests.test_mcp_revisions import replacement, revision_args


class PercentageEvidenceTests(unittest.TestCase):
    SOURCE = "제가 결제 API의 평균 응답 시간을 20% 줄였습니다."
    DRAFT = SOURCE.replace("20%", "25%")

    def test_detects_changed_percentage_and_cites_verified_source(self):
        source = fact(self.SOURCE, "f1") | {"page": 2}
        result = style_check({"text": self.DRAFT, "facts": [source]})
        self.assertTrue(result["abstain"])
        numeric = result["numericEvidence"]
        self.assertEqual("mismatch", numeric["status"])
        (check,) = numeric["checks"]
        self.assertEqual("25%", self.DRAFT[check["start"] : check["end"]])
        self.assertEqual("20%", check["replacement"])
        self.assertEqual(
            [{"factId": "f1", "quote": self.SOURCE, "quantity": "20%", "page": 2}],
            check["evidence"],
        )
        self.assertEqual(
            "matched", percentage_evidence(self.SOURCE, [source])["status"]
        )
        self.assertEqual(
            "no_claims",
            numeric_evidence(self.DRAFT, [source], include_percentages=False)["status"],
        )

    def test_percentage_points_and_unicode_span_keep_their_own_unit(self):
        source = "제가 결제 성공률을 20.0퍼센트 포인트 높였습니다."
        draft = "🙂 성과입니다.\r\n제가 결제 성공률을 ２５％ｐ 높였습니다."
        (check,) = percentage_evidence(draft, [fact(source)])["checks"]
        self.assertEqual("mismatch", check["status"])
        self.assertEqual("20%p", check["replacement"])
        self.assertEqual("２５％ｐ", draft[check["start"] : check["end"]])
        self.assertEqual(source, check["evidence"][0]["quote"])
        result = percentage_evidence(draft.replace("％ｐ", "％"), [fact(source)])
        self.assertEqual("review_required", result["status"])
        self.assertNotIn("replacement", result["checks"][0])

    def test_ambiguous_or_different_claims_do_not_support_a_replacement(self):
        for draft, facts in (
            (self.DRAFT, [fact(self.SOURCE, verified=False)]),
            (self.DRAFT.replace("응답 시간", "처리 비용"), [fact(self.SOURCE)]),
            (self.DRAFT.replace("제가", "팀이"), [fact(self.SOURCE)]),
            (self.DRAFT.replace("줄였습니다", "높였습니다"), [fact(self.SOURCE)]),
            (
                self.DRAFT.replace("줄였습니다", "줄이지 않았습니다"),
                [fact(self.SOURCE)],
            ),
            (self.DRAFT.replace("25%", "약 25%"), [fact(self.SOURCE)]),
            (self.DRAFT.replace("25%", "20~25%"), [fact(self.SOURCE)]),
            (self.DRAFT.replace("25%", "25% 이상"), [fact(self.SOURCE)]),
            (self.DRAFT.replace("제가", "제가 최근"), [fact(self.SOURCE)]),
            ("2025년 실적\n" + self.DRAFT, [fact(self.SOURCE) | {"period": "2024"}]),
            (self.DRAFT, [fact(self.SOURCE) | {"period": "2024"}]),
            (self.DRAFT, [fact(self.SOURCE), fact(self.DRAFT, "f2")]),
        ):
            with self.subTest(draft=draft, facts=facts):
                result = percentage_evidence(draft, facts)
                self.assertEqual("review_required", result["status"])
                self.assertNotIn("replacement", result["checks"][0])

    def test_ambiguous_verified_source_at_same_scope_blocks_auto_replacement(self):
        for quantity in ("약 30%", "30% 또는 35%", "30% 내외"):
            with self.subTest(quantity=quantity):
                facts = [
                    fact(self.SOURCE, "exact"),
                    fact(self.SOURCE.replace("20%", quantity), "ambiguous"),
                ]
                (check,) = percentage_evidence(self.DRAFT, facts)["checks"]
                self.assertEqual("review_required", check["status"])
                self.assertNotIn("replacement", check)

    def test_explicit_same_period_can_match_declared_fact_period(self):
        draft = f"2024년 실적\n{self.DRAFT}"
        source = fact(self.SOURCE) | {"period": "2024"}
        (check,) = percentage_evidence(draft, [source])["checks"]
        self.assertEqual("20%", check["replacement"])

    def test_count_and_percentage_preserve_source_order_and_revision_proof(self):
        count = "제가 안전 인터록 시험 12건을 수행했습니다."
        facts = [fact(self.SOURCE), fact(count, "f2")]
        base = self.DRAFT + "\n" + count
        candidate = self.SOURCE + "\n" + count
        edit = replacement(base, "25%", "20%")
        result = style_check(revision_args(base, candidate, [edit], facts=facts))
        self.assertEqual(
            "numeric_verified", result["revisionCheck"]["edits"][0]["status"]
        )
        self.assertEqual(
            ["20%", "12건"],
            [check["claim"] for check in result["numericEvidence"]["checks"]],
        )

    def test_compression_reports_removed_confirmed_percentage(self):
        edit = replacement(self.SOURCE, "20%", "", fact_ids=())
        candidate = self.SOURCE.replace("20%", "")
        result = style_check(
            revision_args(self.SOURCE, candidate, [edit], facts=[fact(self.SOURCE)])
        )
        check = result["revisionCheck"]
        self.assertEqual("lost", check["evidenceRetention"]["status"])
        (lost,) = check["lostEvidence"]
        self.assertEqual(
            ("numeric", "f1", "20%"), (lost["kind"], lost["factId"], lost["quote"])
        )
