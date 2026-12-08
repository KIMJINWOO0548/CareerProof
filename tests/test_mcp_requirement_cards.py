import unittest

from backend.mcp_content_guard import project_result
from backend.mcp_contract import PAYLOAD_LIMIT, encode_result, validate_result
from backend.mcp_posting import import_job_posting
from backend.requirement_match import match_requirements
from tests.test_builder_mcp_analysis import fact, requirement


class RequirementCardTests(unittest.TestCase):
    def match(self, rows, facts=None, **options):
        return match_requirements(
            {
                "requirements": rows,
                "facts": facts or [fact("파이썬으로 배포를 자동화했습니다.")],
                **options,
            }
        )

    def test_cards_preserve_quotes_unicode_offsets_and_evidence_order(self):
        original = "  🙂 \r\n  제가 파이썬으로 배포를 자동화했습니다.  "
        confirmed = fact(original, "confirmed") | {"page": 2}
        candidate = fact("Python 프로젝트 후보입니다.", "candidate", False)
        row = requirement("Python 경험")
        result = self.match([row], [candidate, confirmed])
        (card,) = result["cards"]
        self.assertEqual(card["postingQuote"], row["text"])
        self.assertEqual(card["requirementId"], row["id"])
        self.assertEqual(card["status"], "met")
        self.assertEqual(card["question"], "")
        first, second = card["evidence"]
        self.assertEqual(first["factId"], confirmed["id"])
        self.assertEqual(first["quote"], original[first["start"] : first["end"]])
        self.assertIn("파이썬", first["quote"])
        self.assertIs(first["verified"], True)
        self.assertEqual(first["page"], 2)
        self.assertEqual(second["factId"], candidate["id"])
        self.assertIs(second["verified"], False)
        self.assertNotIn("page", second)
        validate_result("match_requirements", project_result(result))

    def test_prioritizes_actionable_cards_and_excludes_context_and_questions(self):
        rows = [
            requirement("Python 경험", "met"),
            requirement("Rust 경험", "preferred") | {"category": "preferred"},
            requirement("AWS 활용 경험", "work") | {"category": "responsibilities"},
            requirement("Java 경험", "first"),
            requirement("학사 학위", "second"),
            requirement("회사 설명", "context") | {"category": "context"},
            requirement("자신을 소개하세요", "question") | {"category": "questions"},
        ]
        result = self.match(rows)
        self.assertEqual(
            [card["requirementId"] for card in result["cards"]],
            ["first", "second", "work", "preferred", "met"],
        )
        self.assertIn("학력", result["cards"][1]["question"])
        self.assertEqual(
            result["coverage"],
            {
                "scope": "ready",
                "selectedRole": "엔지니어",
                "availableRoles": ["엔지니어"],
                "inputCount": 7,
                "eligibleCount": 5,
                "evaluatedCount": 5,
                "cardCount": 5,
            },
        )

    def test_multiple_roles_need_selection_and_exclude_implicit_common_requirements(
        self,
    ):
        rows = [
            requirement("Python 경험", "r1") | {"role": "Backend"},
            requirement("TypeScript 경험", "r2") | {"role": "Frontend"},
            requirement("팀 협업 경험", "r3")
            | {"role": "", "section": "공통 자격요건"},
            requirement("React 경험", "r4") | {"role": "", "section": "자격요건"},
        ]
        pending = self.match(rows)
        self.assertFalse(pending["requirements"] or pending["cards"])
        self.assertEqual(pending["coverage"]["scope"], "selection_required")
        self.assertEqual(pending["coverage"]["availableRoles"], ["Backend", "Frontend"])
        self.assertEqual(pending["coverage"]["evaluatedCount"], 0)
        validate_result("match_requirements", project_result(pending))
        ready = self.match(rows, selectedRole="  Ｆrontend  ")
        self.assertEqual(ready["coverage"]["selectedRole"], "Frontend")
        self.assertEqual(ready["coverage"]["evaluatedCount"], 2)
        self.assertEqual(
            [card["requirementId"] for card in ready["cards"]], ["r2", "r3"]
        )
        self.assertEqual(
            [row["requirementId"] for row in ready["requirements"]], ["r2", "r3"]
        )
        no_role = self.match(rows, selectedRole="Designer")
        self.assertFalse(no_role["cards"])
        self.assertEqual(no_role["coverage"]["scope"], "role_not_found")

    def test_imported_standalone_common_heading_is_retained_under_selected_role(self):
        posting = import_job_posting(
            {
                "text": (
                    "직무: Backend\n자격요건\n- Python 경험\n"
                    "직무: Frontend\n자격요건\n- React 경험\n"
                    "전 직무 공통\n자격요건\n- Linux 경험"
                )
            }
        )
        result = self.match(posting["requirements"], selectedRole="Frontend")
        self.assertEqual(
            [card["postingQuote"] for card in result["cards"]],
            ["React 경험", "Linux 경험"],
        )

    def test_explicit_and_requires_each_term_while_or_keeps_first_supported_option(
        self,
    ):
        rows = [
            requirement("Python, Docker 및 Kubernetes", "and_ko"),
            requirement("Python Docker and Kubernetes", "and_en"),
            requirement("Java 또는 Python", "or"),
        ]
        result = self.match(rows, [fact("Python Docker 시스템을 구현했습니다.")])
        self.assertEqual(
            [item["status"] for item in result["requirements"]],
            ["partial", "partial", "met"],
        )

    def test_metadata_alone_does_not_establish_a_performed_requirement(self):
        result = self.match(
            [requirement("Kubernetes 경험")],
            [fact("Python 서비스를 개발했습니다.") | {"technologies": ["Kubernetes"]}],
        )
        (card,) = result["cards"]
        self.assertNotEqual(card["status"], "met")
        self.assertTrue(card["question"])

    def test_terms_in_a_separate_sentence_do_not_establish_personal_performance(self):
        result = self.match(
            [requirement("Python, SQL 및 Docker")],
            [
                fact(
                    "Python과 SQL은 참고 자료에 있었습니다.\n제가 Docker 설정을 구현했습니다."
                )
            ],
        )
        (card,) = result["cards"]
        self.assertEqual(card["status"], "partial")
        self.assertTrue(card["question"])

    def test_many_requirements_report_all_evaluated_but_at_most_twelve_cards(self):
        rows = [requirement("Python 경험", f"r{index}") for index in range(60)]
        result = self.match(rows)
        self.assertEqual(result["coverage"]["evaluatedCount"], 60)
        self.assertEqual(result["coverage"]["cardCount"], 12)
        self.assertEqual(
            [card["requirementId"] for card in result["cards"]],
            [f"r{i}" for i in range(12)],
        )
        self.assertLessEqual(len(encode_result(result)), PAYLOAD_LIMIT)

    def test_large_response_budget_preserves_matches_and_reports_fewer_cards(self):
        facts = [
            fact("제가 Docker를 구축했습니다 " + "가" * 280, f"f{i}") for i in range(3)
        ]
        rows = [requirement("Docker " + "다" * 1550, f"r{i}") for i in range(60)]
        result = self.match(rows, facts)
        self.assertEqual(len(result["requirements"]), 60)
        self.assertGreater(len(result["cards"]), 0)
        self.assertLess(len(result["cards"]), 12)
        self.assertEqual(result["coverage"]["cardCount"], len(result["cards"]))
        self.assertLessEqual(len(encode_result(result)), PAYLOAD_LIMIT)
