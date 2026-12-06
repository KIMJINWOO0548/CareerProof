import unittest

from backend.style_rules import count_text, style_check
from tests.test_builder_mcp_analysis import fact


class LengthPlanTests(unittest.TestCase):
    def test_unknown_limit_reports_measurements_even_when_style_abstains(self):
        result = style_check({"text": "초안이에요."})
        self.assertTrue(result["abstain"])
        self.assertIsNone(result["total"])
        plan = result["lengthPlan"]
        self.assertEqual(plan["status"], "unknown")
        self.assertTrue(plan["includeSpaces"])
        self.assertEqual(plan["byteEncoding"], "utf8")
        self.assertEqual(
            [row["unit"] for row in plan["measures"]], ["chars", "bytes", "lines"]
        )
        for row in plan["measures"]:
            self.assertEqual(row["value"], result["counts"][row["unit"]])
            for field in ("limit", "remaining", "overBy"):
                self.assertIsNone(row[field])

    def test_character_boundaries(self):
        for length, status, remaining, over in (
            (480, "near", 20, 0),
            (499, "near", 1, 0),
            (500, "full", 0, 0),
            (501, "over", 0, 1),
        ):
            with self.subTest(length=length):
                plan = style_check(
                    {"text": "가" * length, "limits": {"maxChars": 500}}
                )["lengthPlan"]
                self.assertEqual(plan["status"], status)
                self.assertEqual(
                    plan["measures"][0],
                    {
                        "unit": "chars",
                        "value": length,
                        "limit": 500,
                        "remaining": remaining,
                        "overBy": over,
                    },
                )

    def test_space_and_line_rules_match_existing_counter(self):
        limits = {"maxChars": 4, "maxBytes": 4, "maxLines": 1, "includeSpaces": False}
        result = style_check({"text": "가 나\r\n다", "limits": limits})
        plan = result["lengthPlan"]
        self.assertFalse(plan["includeSpaces"])
        self.assertEqual(plan["status"], "over")
        self.assertEqual(
            [
                (row["value"], row["remaining"], row["overBy"])
                for row in plan["measures"]
            ],
            [(4, 0, 0), (10, 0, 6), (2, 0, 1)],
        )

    def test_cp949_unencodable_keeps_byte_delta_unknown(self):
        limits = {"maxBytes": 400, "byteEncoding": "cp949"}
        plan = style_check(
            {"text": "담당 업무 🛠️\n최선을 다하겠습니다.", "limits": limits}
        )["lengthPlan"]
        self.assertEqual(plan["byteEncoding"], "cp949")
        self.assertEqual(plan["status"], "unencodable")
        self.assertEqual(
            plan["measures"][1],
            {
                "unit": "bytes",
                "value": None,
                "limit": 400,
                "remaining": None,
                "overBy": None,
            },
        )
        self.assertIsNone(plan["trimCandidates"][0]["saved"]["bytes"])

    def test_trim_candidates_use_original_spans_and_measured_savings(self):
        text = "🛠️ Cafe\u0301를 분석했습니다.\r\n  최선을 다하겠습니다.\r\n인터록 시험 12건을 수행했습니다."
        limits = {"maxChars": 35, "includeSpaces": False}
        plan = style_check({"text": text, "limits": limits})["lengthPlan"]
        self.assertEqual(len(plan["trimCandidates"]), 1)
        candidate = plan["trimCandidates"][0]
        start, end = candidate["start"], candidate["end"]
        self.assertEqual(candidate["quote"], text[start:end])
        self.assertEqual(candidate["quote"], "  최선을 다하겠습니다.\r\n")
        after = text[:start] + text[end:]
        self.assertIn("인터록 시험 12건", after)
        self.assertIn("Cafe\u0301를 분석", after)
        before_count, after_count = count_text(text, limits), count_text(after, limits)
        self.assertEqual(
            candidate["saved"],
            {
                key: before_count[key] - after_count[key]
                for key in ("chars", "bytes", "lines")
            },
        )
        self.assertEqual(candidate["saved"]["lines"], 1)

    def test_confirmed_fact_quote_spanning_sentences_is_not_a_candidate(self):
        body = (
            "업무 경험을 쌓았습니다. 최선을 다하겠습니다. 귀사의 발전에 기여하겠습니다."
        )
        source = fact("쌓았습니다. 최선을 다하겠습니다. 귀사의 발전에")
        self.assertEqual(
            style_check({"text": body, "facts": [source]})["lengthPlan"][
                "trimCandidates"
            ],
            [],
        )

    def test_candidates_are_bounded_position_ordered_and_can_be_ignored(self):
        body = (
            "경력 내용입니다. "
            + "최선을 다하겠습니다. " * 4
            + "제가 개발을 담당했습니다."
        )
        result = style_check({"text": body})
        candidates = result["lengthPlan"]["trimCandidates"]
        self.assertEqual(len(candidates), 3)
        self.assertEqual(
            [row["start"] for row in candidates],
            sorted(row["start"] for row in candidates),
        )
        self.assertEqual(result, style_check({"text": body}))
        self.assertEqual(
            style_check({"text": "최선을 다하겠습니다."})["lengthPlan"][
                "trimCandidates"
            ],
            [],
        )

    def test_consecutive_filler_lines_have_nonoverlapping_spans(self):
        body = (
            "경력 내용입니다.\r\n최선을 다하겠습니다.\r\n귀사의 발전에 기여하겠습니다."
        )
        first, second = style_check({"text": body})["lengthPlan"]["trimCandidates"]
        self.assertLessEqual(first["end"], second["start"])
        self.assertEqual(body[first["start"] : first["end"]], first["quote"])
        self.assertEqual(body[second["start"] : second["end"]], second["quote"])
