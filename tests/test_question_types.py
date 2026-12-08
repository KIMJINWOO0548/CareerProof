import unittest

from backend.mcp_contract import ToolFailure
from backend.mcp_posting import import_job_posting
from backend.question_types import classify_question


class QuestionTypesTests(unittest.TestCase):
    def test_primary_question_types(self):
        cases = (
            ("AI 활용 경험과 결과를 설명하세요.", "ai_digital"),
            ("실패를 극복한 경험을 설명해 주세요.", "challenge"),
            ("갈등을 조율하고 공동의 목표를 달성한 경험을 쓰세요.", "collaboration"),
            ("성격의 장단점과 보완 노력을 작성하세요.", "personality"),
            ("의사결정 과정의 선택 기준과 대안을 설명하세요.", "decision"),
            ("우리 회사에 지원한 이유와 관심 직무를 작성하세요.", "motivation"),
            ("입사 후 포부와 기여 목표를 작성하세요.", "aspiration"),
            ("경쟁 시장에서 사업 개선 방안을 제안하세요.", "business_understanding"),
            ("우리 회사에 적합하다고 생각하는 이유를 쓰세요.", "company_fit"),
            ("핵심가치에 부합하는 본인의 가치관을 기술하세요.", "values_fit"),
            ("직무 수행에 필요한 전문성과 관련 경험을 설명하세요.", "job_competency"),
            ("성장 과정과 영향을 받은 계기를 기술하세요.", "growth"),
            ("위에서 다루지 않은 내용을 자유롭게 적어 주세요.", "other"),
            ("팀", "other"),
        )
        for question, expected in cases:
            with self.subTest(question=question):
                classified = classify_question(question)
                self.assertEqual(classified["type"], expected)
                self.assertTrue(
                    all(phrase in question for phrase in classified["typeBasis"])
                )

    def test_basis_uses_exact_matches_and_prefers_larger_overlapping_terms(self):
        classified = classify_question(
            "Ai 활용과 생성형 AI를 판단에 적용한 결과를 설명하세요."
        )
        self.assertEqual(classified["type"], "ai_digital")
        self.assertEqual(classified["typeBasis"], ["Ai 활용", "생성형 AI"])
        self.assertEqual(classified["confidence"], "high")

    def test_tie_is_resolved_by_first_type_cue(self):
        collaboration = classify_question("조율 방식과 실패 경험을 설명하세요.")
        challenge = classify_question("실패 경험과 조율 방식을 설명하세요.")
        self.assertEqual(collaboration["type"], "collaboration")
        self.assertEqual(collaboration["secondaryTypes"], ["challenge"])
        self.assertEqual(challenge["type"], "challenge")

    def test_fixed_classification_holdout(self):
        cases = (
            ("챗GPT의 응답을 검사하고 수정한 과정을 기술하세요.", "ai_digital"),
            ("시행착오와 어려움을 해결한 계기를 작성하세요.", "challenge"),
            (
                "동료의 의견이 갈릴 때 협업으로 합의한 이야기를 들려주세요.",
                "collaboration",
            ),
            ("약점을 보완하기 위해 실제로 바꾼 행동을 적어 주세요.", "personality"),
            ("트레이드오프를 고려하여 내린 판단을 기술하세요.", "decision"),
            ("당사에 왜 지원했는지 설명해 주세요.", "motivation"),
            (
                "우리 산업의 이슈에 대응할 사업 개선 방안을 써 주세요.",
                "business_understanding",
            ),
            (
                "우리 인재상 중 본인의 가치관에 부합하는 항목을 적어 주세요.",
                "values_fit",
            ),
        )
        matches = sum(
            classify_question(text)["type"] == expected for text, expected in cases
        )
        self.assertGreaterEqual(matches, 7)

    def test_scope_sources_and_detached_limit(self):
        posting = import_job_posting(
            {
                "text": """회사: 가상 기업
모집분야: 개발
자격요건
- Python 개발 경험
자기소개서 문항
1. 필수: 직무 역량과 경험을 설명하세요.
   최대 800자 (공백 포함)
※ 아래 문항에 답변해 주세요.
모집분야: 설계
자격요건
- 설계 경험
지원 문항
- 선택: 프로젝트를 설명해 주세요.
공통 자기소개서 문항
- AI 활용 경험을 설명하세요. (500자 이내, 공백 제외)
"""
            }
        )
        questions = posting["questions"]
        self.assertEqual([q["id"] for q in questions], ["q1", "q2", "q3"])
        self.assertEqual([q["role"] for q in questions], ["개발", "설계", ""])
        self.assertEqual([q["scope"] for q in questions], ["role", "role", "common"])
        self.assertEqual([q["required"] for q in questions], [True, False, None])
        self.assertEqual(questions[0]["limit"]["maxChars"], 800)
        self.assertFalse(questions[2]["limit"]["includeSpaces"])
        self.assertIsNone(questions[1]["limit"])
        requirements = {item["id"]: item["text"] for item in posting["requirements"]}
        for question in questions:
            for source in question["sources"]:
                self.assertEqual(source["quote"], requirements[source["requirementId"]])
                self.assertIn(source["requirementId"], posting["groups"]["questions"])

    def test_unscoped_question_and_explicit_number_after_requirements(self):
        result = import_job_posting(
            {"text": "자격요건\n- 설계 경험\n문항 1: 지원동기를 설명하세요."}
        )
        self.assertEqual(result["requirements"][0]["text"], "설계 경험")
        self.assertEqual(result["questions"][0]["scope"], "unscoped")

    def test_shared_detached_length_is_applied_to_each_question(self):
        text = """자격요건
- 설계 경험
자기소개서 문항
1. [필수] 설계 경험을 써 주세요.
800자 이내 (공백 포함)
2. [선택] 지원 동기를 써 주세요.
800자 이내 (공백 포함)
"""
        result = import_job_posting({"text": text})
        self.assertEqual([q["required"] for q in result["questions"]], [True, False])
        self.assertEqual(
            [q["limit"]["maxChars"] for q in result["questions"]], [800, 800]
        )
        first, second = (q["sources"][-1] for q in result["questions"])
        for key in ("requirementId", "quote"):
            self.assertEqual(first[key], second[key])
        first_ref, second_ref = first["sourceRef"], second["sourceRef"]
        self.assertLess(first_ref["end"], second_ref["start"])
        for source, ref in ((first, first_ref), (second, second_ref)):
            self.assertEqual(text[ref["start"] : ref["end"]], source["quote"])
        self.assertEqual(len(result["groups"]["questions"]), 3)

    def test_missing_questions_and_questions_only_are_distinct(self):
        self.assertEqual(
            import_job_posting({"text": "자격요건\n- Python"})["questions"], []
        )
        with self.assertRaises(ToolFailure) as caught:
            import_job_posting({"text": "자기소개서 문항\n- 지원동기를 작성하세요."})
        self.assertEqual(caught.exception.code, "NO_REQUIREMENTS")

    def test_question_heading_keeps_the_question_block_in_html(self):
        result = import_job_posting(
            {
                "html": """
            <h1>합성 채용 공고</h1>
            <h2>자격요건</h2><p>파일 검색 경력</p>
            <h2>자기소개서 문항</h2>
            <h3>지원 동기를 서술하세요. (800자 이내, 공백 포함)</h3>
            <h3>갈등을 조율한 경험을 서술하세요. (500자 이내, 공백 포함)</h3>
        """
            }
        )
        self.assertEqual(
            [card["type"] for card in result["questions"]],
            ["motivation", "collaboration"],
        )

    def test_submission_rules_are_grounded_in_posting(self):
        result = import_job_posting(
            {
                "text": """자격요건
- 설계 경험
블라인드 채용: 생년월일, 성별, 학교명 기재 금지
제출서류: 입사지원서, 자기소개서
지원방법: 채용 홈페이지 접수
"""
            }
        )
        self.assertEqual(
            result["submissionRules"],
            {
                "blindMode": True,
                "blindBasis": "블라인드 채용: 생년월일, 성별, 학교명 기재 금지",
                "blindKinds": ["birth", "gender", "school"],
                "documents": ["입사지원서", "자기소개서"],
                "method": "채용 홈페이지 접수",
            },
        )

    def test_unknown_or_conflicting_blind_policy_stays_unconfirmed(self):
        for policy in ("", "블라인드 채용을 시행합니다.\n블라인드 채용 미적용"):
            with self.subTest(policy=policy):
                rules = import_job_posting({"text": "자격요건\n- Python\n" + policy})[
                    "submissionRules"
                ]
                self.assertIsNone(rules["blindMode"])
                self.assertIsNone(rules["blindBasis"])
                self.assertEqual(rules["blindKinds"], [])

    def test_blind_policy_for_notice_and_explicit_school_exception(self):
        result = import_job_posting(
            {
                "text": """자격요건
- 설계 경험
안내사항
블라인드 채용에서 생년월일과 학교명 기재 금지
학교명은 블라인드 대상에서 제외
"""
            }
        )
        self.assertTrue(result["submissionRules"]["blindMode"])
        self.assertEqual(result["submissionRules"]["blindKinds"], ["birth"])
