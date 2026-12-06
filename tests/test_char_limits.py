import unittest

from backend.question_types import parse_limit


class CharacterLimitsTests(unittest.TestCase):
    def test_confirmed_maximum_and_range(self):
        for phrase, bounds in (
            ("최대 800자 (공백 포함)", {"maxChars": 800, "includeSpaces": True}),
            ("2,000자 이내, 공백 포함", {"maxChars": 2000, "includeSpaces": True}),
            (
                "500~1,000자 (공백 제외)",
                {"minChars": 500, "maxChars": 1000, "includeSpaces": False},
            ),
            ("500자 이상 (공백 포함)", {"minChars": 500, "includeSpaces": True}),
            (
                "최대 1,000바이트 (CP949, 공백 포함)",
                {"maxBytes": 1000, "byteEncoding": "cp949", "includeSpaces": True},
            ),
            ("10줄 이내", {"maxLines": 10}),
        ):
            with self.subTest(phrase=phrase):
                limit = parse_limit(f"경험을 설명하세요. ({phrase})")
                self.assertEqual(limit["status"], "confirmed")
                self.assertEqual(limit["source"], "posting")
                self.assertIn(limit["quote"], phrase)
                self.assertEqual({key: limit[key] for key in bounds}, bounds)

    def test_comparator_space_and_encoding_are_not_inferred(self):
        for phrase in (
            "(800자)",
            "800자 이내",
            "800자 내외 (공백 제외)",
            "최대 500 bytes (공백 포함)",
        ):
            with self.subTest(phrase=phrase):
                self.assertEqual(parse_limit(phrase)["status"], "unconfirmed")
        self.assertNotIn("maxChars", parse_limit("800자 내외"))
        self.assertIsNone(parse_limit("최대 800자")["includeSpaces"])

    def test_unspecified_vs_unrestricted_and_substantive_values(self):
        self.assertIsNone(
            parse_limit("500자 분량의 안내서를 읽고 지원 동기를 써 주세요.")
        )
        self.assertIsNone(parse_limit("지원 동기를 작성해 주세요."))
        self.assertEqual(parse_limit("글자 수 제한 없음")["status"], "unrestricted")
        self.assertEqual(
            parse_limit("설명하세요. (제한 없음)")["status"], "unrestricted"
        )
        self.assertEqual(
            parse_limit("1,000~500자 (공백 포함)")["status"], "unconfirmed"
        )
        self.assertEqual(
            parse_limit("500자 이내 / 600자 이내 (공백 포함)")["status"], "unconfirmed"
        )
        self.assertNotIn("maxChars", parse_limit("최대 999,999자 (공백 포함)"))

    def test_non_answer_values_cannot_become_hard_bounds(self):
        self.assertIsNone(parse_limit("평균 0.5자 이내 (공백 포함)"))
        self.assertIsNone(parse_limit("800자 이내의 예시를 검토해 주세요."))
        self.assertEqual(
            parse_limit("100자~500바이트 (UTF-8, 공백 포함)")["status"], "unconfirmed"
        )
