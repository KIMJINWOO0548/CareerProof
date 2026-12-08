import unittest

from backend.mcp_contract import PAYLOAD_LIMIT, encode_result
from backend.requirement_match import KEYWORDS, match_requirements
from tests.test_builder_mcp_analysis import fact, requirement


class KeywordCoverageTests(unittest.TestCase):
    def test_aliases_are_deduplicated_and_scope_uses_selected_and_common_rows(self):
        rows = [
            requirement("Kubernetes 경험", "r-preferred")
            | {"category": "preferred", "role": "Backend"},
            requirement("파이썬 또는 Python 경험", "r-required") | {"role": "Backend"},
            requirement("CI/CD 운영", "r-work")
            | {"category": "responsibilities", "role": "", "section": "공통 업무"},
            requirement("Rust 경험", "r-other") | {"role": "Embedded"},
            requirement("Java 경험", "r-question")
            | {"category": "questions", "role": "Backend"},
        ]
        result = match_requirements(
            {
                "requirements": rows,
                "selectedRole": "Backend",
                "facts": [
                    fact("제가 Python으로 서비스를 구현했습니다.", "f-python"),
                    fact("제가 쿠버네티스를 사용했습니다.", "f-k8s", False),
                    fact("제가 CI/CD를 운영했습니다.", "f-ci"),
                ],
            }
        )
        self.assertEqual(
            result["keywordCoverage"],
            {
                "status": "checked",
                "total": 3,
                "confirmed": 2,
                "ratio": 0.6667,
                "truncated": False,
                "items": [
                    {
                        "term": "python",
                        "requirementIds": ["r-required"],
                        "factIds": ["f-python"],
                    },
                    {
                        "term": "ci/cd",
                        "requirementIds": ["r-work"],
                        "factIds": ["f-ci"],
                    },
                    {
                        "term": "kubernetes",
                        "requirementIds": ["r-preferred"],
                        "factIds": [],
                    },
                ],
            },
        )
        self.assertEqual(
            result["unverifiedKeywords"],
            [
                {
                    "term": "kubernetes",
                    "requirementIds": ["r-preferred"],
                    "factIds": ["f-k8s"],
                    "status": "mentioned_unverified",
                }
            ],
        )

    def test_uses_confirmed_positive_actions_and_credentials_only(self):
        result = match_requirements(
            {
                "requirements": [requirement("Docker, Java, ISTQB, SQL, C# 경험")],
                "facts": [
                    fact("Docker 경험이 없습니다.", "negative"),
                    fact("동료가 Java를 사용했습니다.", "other"),
                    fact("제가 ISTQB 자격증을 취득했습니다.", "credential"),
                    fact("제가 데이터를 정리했습니다.", "tag")
                    | {"technologies": ["SQL"]},
                    fact("C# 교육 수강", "mention"),
                ],
            }
        )
        self.assertEqual(result["keywordCoverage"]["confirmed"], 1)
        self.assertEqual(result["keywordCoverage"]["ratio"], 0.2)
        self.assertEqual(
            [
                (item["term"], item["status"], item["factIds"])
                for item in result["unverifiedKeywords"]
            ],
            [
                ("c#", "mentioned_unverified", ["mention"]),
                ("docker", "absent", []),
                ("java", "absent", []),
                ("sql", "absent", []),
            ],
        )

    def test_missing_scope_and_missing_keywords_produce_no_ratio(self):
        for rows, status in (
            (
                [
                    requirement("Java", "r1"),
                    requirement("Python", "r2") | {"role": "백엔드"},
                ],
                "scope_pending",
            ),
            ([requirement("경험과 역량 필요")], "no_keywords"),
        ):
            with self.subTest(status=status):
                result = match_requirements(
                    {"requirements": rows, "facts": [fact("경험을 쌓았습니다.")]}
                )
                self.assertEqual(result["keywordCoverage"]["status"], status)
                self.assertEqual(result["keywordCoverage"]["total"], 0)
                self.assertIsNone(result["keywordCoverage"]["ratio"])
                self.assertEqual(result["unverifiedKeywords"], [])

    def test_alternative_requirement_score_and_keyword_ratio_are_separate(self):
        result = match_requirements(
            {
                "requirements": [requirement("Python 또는 Java를 사용한 경험")],
                "facts": [fact("제가 Python을 사용했습니다.")],
            }
        )
        self.assertEqual(result["requirements"][0]["status"], "met")
        self.assertEqual(result["keywordCoverage"]["ratio"], 0.5)

    def test_fact_references_are_ordered_bounded_and_aggregate_is_unchanged(self):
        result = match_requirements(
            {
                "requirements": [
                    requirement("Python", "first"),
                    requirement("파이썬", "last"),
                ],
                "facts": [
                    fact("제가 Python으로 개발했습니다.", item)
                    for item in ("f4", "f1", "f3", "f2")
                ],
            }
        )
        coverage = result["keywordCoverage"]
        self.assertEqual(coverage["ratio"], 1)
        self.assertTrue(coverage["truncated"])
        self.assertEqual(
            coverage["items"],
            [
                {
                    "term": "python",
                    "requirementIds": ["first", "last"],
                    "factIds": ["f1", "f2", "f3"],
                }
            ],
        )

    def test_requirement_references_are_ordered_and_bounded(self):
        result = match_requirements(
            {
                "requirements": [requirement("Python", f"r{i}") for i in range(8)],
                "facts": [fact("제가 Python으로 개발했습니다.")],
            }
        )
        coverage = result["keywordCoverage"]
        self.assertEqual(coverage["ratio"], 1)
        self.assertTrue(coverage["truncated"])
        self.assertEqual(
            coverage["items"][0]["requirementIds"],
            ["r0", "r1", "r2", "r3", "r4"],
        )

    def test_keyword_details_respect_byte_budget_without_dropping_legacy_matches(self):
        terms = " ".join(sorted(KEYWORDS))
        result = match_requirements(
            {
                "requirements": [
                    requirement(terms + " 가" * 500, "🙃" * 96 + str(index))
                    for index in range(60)
                ],
                "facts": [
                    fact(
                        "제가 " + terms + " 기술을 활용했습니다.",
                        "🙂" * 96 + str(index),
                        False,
                    )
                    for index in range(3)
                ],
            }
        )
        self.assertEqual(len(result["requirements"]), 60)
        self.assertEqual(result["keywordCoverage"]["confirmed"], 0)
        self.assertGreater(result["keywordCoverage"]["total"], 60)
        self.assertTrue(result["keywordCoverage"]["truncated"])
        self.assertLessEqual(len(encode_result(result)), PAYLOAD_LIMIT)
