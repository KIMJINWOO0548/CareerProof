import base64
import io
import json
import unittest
import zipfile

from backend.mcp_tools import TOOLS, ToolError, call_tool, render

RESUME = """이름: 김진우
이메일: jinwoo@example.com
직무 소개: C++/C# 기반 장비 제어 소프트웨어 개발자

경력 요약
장비 제어 소프트웨어를 2년간 개발했고 테스트 자동화를 담당했습니다.

경력
케이씨텍 · 소프트웨어 엔지니어 (2024.01–2025.11)
- C++ 기반 레시피 관리 도구를 구현했습니다.
- 로그 분석 자동화로 장애 대응 시간을 30% 단축했습니다.

프로젝트
CareerProof · 개인 프로젝트 (2025.10–현재)
- FastAPI 기반 MCP 서버와 5개 도구를 설계했습니다.
- pytest 133개 테스트를 통과시켰습니다.

기술 스택
언어: C++, C#, Python
도구: Git, Linux
"""

POSTING = """2026년 신입 채용

회사: 케이씨텍
마감일: 2026.12.20

주요업무
- C++ 기반 장비 제어 소프트웨어 개발
- 레시피 관리 도구 유지보수

자격요건
- C++ 또는 C# 개발 경험 1년 이상
- Linux 환경 개발 경험

우대사항
- Python 자동화 경험
- Git 기반 협업 경험
"""

ANSWER = (
    "제가 맡은 장비 제어 서버에서 레시피 적용이 간헐적으로 실패하는 문제가 있었습니다. "
    "로그를 확인해 원인이 타임아웃과 캐시 불일치임을 찾았고, 재시도 대신 캐시 무효화 순서를 바꾸는 방법을 선택했습니다. "
    "이유는 재시도가 중복 적용을 만들 수 있었기 때문입니다. "
    "수정 후 3주간 테스트 145건을 통과했고 레시피 적용 실패율이 12%에서 1%로 감소했습니다. "
    "동료와 코드 리뷰를 했고 리뷰에서 나온 예외 처리 지적을 반영했습니다. "
    "이후 비슷한 캐시 문제에서 같은 점검 순서를 다시 사용했습니다."
)


class ToolSchemaTests(unittest.TestCase):
    def test_five_korean_tools_with_strict_schemas(self):
        self.assertEqual(
            [tool["name"] for tool in TOOLS],
            [
                "extract_resume_evidence",
                "import_job_posting",
                "match_requirements",
                "committee_review",
                "style_check",
            ],
        )
        for tool in TOOLS:
            with self.subTest(tool=tool["name"]):
                self.assertTrue(tool["description"].strip())
                self.assertRegex(tool["description"], "[가-힣]")
                self.assertEqual(tool["inputSchema"]["type"], "object")
                self.assertFalse(tool["inputSchema"]["additionalProperties"])


class ResumeEvidenceTests(unittest.TestCase):
    def test_sections_and_facts_are_extracted_with_sources(self):
        result = call_tool("extract_resume_evidence", {"text": RESUME})
        self.assertEqual(result["profile"]["name"], "김진우")
        facts = result["facts"]
        self.assertGreaterEqual(len(facts), 6)
        self.assertTrue(all(fact["verified"] is False for fact in facts))
        sections = {fact["section"] for fact in facts}
        self.assertEqual(sections, {"summary", "experience", "projects", "skills"})
        experience = [fact for fact in facts if fact["section"] == "experience"]
        self.assertTrue(any("레시피 관리 도구" in fact["text"] for fact in experience))
        self.assertTrue(all("케이씨텍" in fact["source"] for fact in experience))
        technologies = {tech.lower() for fact in facts for tech in fact["technologies"]}
        self.assertIn("c++", technologies)

    def test_ids_and_output_are_stable_across_calls(self):
        first = render(call_tool("extract_resume_evidence", {"text": RESUME}))
        second = render(call_tool("extract_resume_evidence", {"text": RESUME}))
        self.assertEqual(first, second)

    def test_docx_upload_is_read_without_extra_packages(self):
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as archive:
            archive.writestr(
                "word/document.xml",
                '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/'
                'wordprocessingml/2006/main"><w:body>'
                "<w:p><w:r><w:t>경력</w:t></w:r></w:p>"
                "<w:p><w:r><w:t>케이씨텍 · 개발자 (2024.01–2025.11)</w:t></w:r></w:p>"
                "<w:p><w:r><w:t>- C++ 기반 도구를 구현했습니다.</w:t></w:r></w:p>"
                "</w:body></w:document>",
            )
        payload = base64.b64encode(buffer.getvalue()).decode("ascii")
        result = call_tool(
            "extract_resume_evidence", {"filename": "이력서.docx", "documentBase64": payload}
        )
        self.assertTrue(any("C++ 기반 도구" in fact["text"] for fact in result["facts"]))

    def test_unsupported_document_type_is_a_tool_error(self):
        payload = base64.b64encode(b"not a document").decode("ascii")
        with self.assertRaises(ToolError) as caught:
            call_tool(
                "extract_resume_evidence", {"filename": "이력서.exe", "documentBase64": payload}
            )
        self.assertIn("PDF, Markdown, TXT, DOCX", caught.exception.message)

    def test_text_is_required_and_bounded(self):
        with self.assertRaises(ToolError):
            call_tool("extract_resume_evidence", {})
        with self.assertRaises(ToolError):
            call_tool("extract_resume_evidence", {"text": "x" * 100_001})
        with self.assertRaises(ToolError):
            call_tool("extract_resume_evidence", {"documentBase64": "AAAA"})


class JobPostingTests(unittest.TestCase):
    def test_plain_text_posting_is_split_into_requirement_ids(self):
        result = call_tool(
            "import_job_posting", {"text": POSTING, "organization": "케이씨텍"}
        )
        self.assertEqual(result["organization"], "케이씨텍")
        self.assertEqual(result["deadline"], "2026-12-20")
        self.assertEqual(result["title"], "2026년 신입 채용")
        identifiers = [row["id"] for row in result["requirements"]]
        self.assertEqual(identifiers, [f"r{index}" for index in range(1, len(identifiers) + 1)])
        categories = [row["category"] for row in result["requirements"]]
        self.assertIn("qualifications", categories)
        self.assertIn("preferred", categories)
        self.assertIn("C++ 또는 C# 개발 경험 1년 이상", [row["text"] for row in result["requirements"]])

    def test_multiple_roles_keep_their_labels(self):
        html = (
            "<main><h1>신입 공채</h1>"
            "<h2>AI/데이터</h2><h3>자격요건</h3><ul><li>Python 구현 경험</li></ul>"
            "<h2>영업지원</h2><h3>자격요건</h3><ul><li>고객 관리 경험</li></ul>"
            "<h2>공통 응시자격</h2><div>학사 이상</div></main>"
        )
        result = call_tool("import_job_posting", {"html": html})
        self.assertEqual(result["roles"], ["AI/데이터", "영업지원", "공통 응시자격"])
        texts = [row["text"] for row in result["requirements"]]
        self.assertNotIn("영업지원", texts)
        self.assertIn("학사 이상", texts)
        roles = {row["text"]: row.get("role") for row in result["requirements"]}
        self.assertEqual(roles["Python 구현 경험"], "AI/데이터")

    def test_unsupported_url_is_reported_without_network_access(self):
        with self.assertRaises(ToolError) as caught:
            call_tool("import_job_posting", {"url": "https://example.com/jobs/1"})
        self.assertIn("채용 사이트", caught.exception.message)

    def test_only_one_source_is_accepted(self):
        with self.assertRaises(ToolError):
            call_tool("import_job_posting", {"text": POSTING, "url": "https://www.wanted.co.kr/wd/1"})


class MatchTests(unittest.TestCase):
    def test_requirements_are_matched_with_quotes(self):
        facts = call_tool("extract_resume_evidence", {"text": RESUME})["facts"]
        result = call_tool(
            "match_requirements",
            {
                "facts": facts,
                "requirements": [
                    "C++ 또는 C# 개발 경험 1년 이상",
                    "Linux 환경 개발 경험",
                    "Python 자동화 경험",
                    "Kubernetes 운영 경험",
                ],
            },
        )
        statuses = {row["requirement"]: row["status"] for row in result["requirements"]}
        self.assertEqual(statuses["C++ 또는 C# 개발 경험 1년 이상"], "met")
        self.assertIn(statuses["Linux 환경 개발 경험"], {"met", "partial"})
        self.assertEqual(statuses["Kubernetes 운영 경험"], "missing")
        for row in result["requirements"]:
            for evidence in row["evidence"]:
                self.assertIn(evidence["quote"], [fact["text"] for fact in facts])
        self.assertEqual(result["coverage"]["scored"], 4)
        self.assertTrue(result["recommendations"])
        self.assertIn("확인(verified=true)된 사실이 없습니다", result["warnings"][0])

    def test_resume_text_can_replace_facts(self):
        result = call_tool(
            "match_requirements",
            {"resumeText": RESUME, "requirements": ["C++ 개발 경험"]},
        )
        self.assertEqual(result["coverage"]["met"], 1)

    def test_result_is_deterministic(self):
        facts = call_tool("extract_resume_evidence", {"text": RESUME})["facts"]
        arguments = {"facts": facts, "requirements": ["C++ 개발 경험", "Linux 경험"]}
        self.assertEqual(render(call_tool("match_requirements", arguments)),
                         render(call_tool("match_requirements", arguments)))


class CommitteeTests(unittest.TestCase):
    def test_five_personas_score_out_of_one_hundred(self):
        result = call_tool(
            "committee_review",
            {
                "answers": [{"title": "가장 어려웠던 기술 문제와 해결 과정", "text": ANSWER}],
                "requirements": ["C++ 개발 경험", "Linux 환경 개발 경험", "로그 분석"],
                "organization": "케이씨텍",
                "formatRules": {"maxChars": 800},
            },
        )
        self.assertEqual(result["engine"], "deterministic-rubric-1")
        self.assertEqual(result["total"]["max"], 100)
        self.assertEqual(len(result["personas"]), 5)
        self.assertEqual(sum(len(persona["criteria"]) for persona in result["personas"]), 15)
        self.assertEqual(result["levels"]["L1"] + result["levels"]["L2"]
                         + result["levels"]["L3"] + result["levels"]["L4"], 15)
        self.assertTrue(0 <= result["total"]["value"] <= 100)
        self.assertIn("합격 확률이 아닙니다", result["warnings"][0])
        for persona in result["personas"]:
            for deduction in persona["deductions"]:
                self.assertIn(deduction["quote"], ANSWER)
                self.assertTrue(deduction["fix"])

    def test_same_answer_gives_the_same_score(self):
        arguments = {"answers": [{"id": "a1", "text": ANSWER}]}
        first = call_tool("committee_review", arguments)
        second = call_tool("committee_review", arguments)
        self.assertEqual(render(first), render(second))

    def test_invalid_answers_are_rejected(self):
        with self.assertRaises(ToolError):
            call_tool("committee_review", {"answers": []})
        with self.assertRaises(ToolError):
            call_tool(
                "committee_review",
                {"answers": [{"id": "a1", "text": ANSWER}, {"id": "a1", "text": ANSWER}]},
            )


class StyleTests(unittest.TestCase):
    def test_cliche_and_repetition_are_flagged_with_offsets(self):
        text = (
            "이를 통해 역량을 함양했습니다. "
            "저는 로그를 정리했습니다. 저는 캐시를 도입했습니다. 저는 테스트를 작성했습니다."
        )
        result = call_tool("style_check", {"text": text})
        rules = {highlight["rule"] for highlight in result["highlights"]}
        self.assertIn("cliche_phrase", rules)
        self.assertIn("repeated_ending", rules)
        for highlight in result["highlights"]:
            self.assertEqual(text[highlight["start"]:highlight["end"]], highlight["quote"])

    def test_short_text_abstains_but_still_counts(self):
        result = call_tool("style_check", {"text": "짧은 답변입니다.", "limits": {"maxChars": 500}})
        self.assertTrue(result["abstain"])
        self.assertEqual(result["total"], 40)  # 구체성 4축만 감점, 패턴·상투는 채점하지 않음
        self.assertEqual(len(result["questions"]), 4)
        self.assertEqual(result["counts"]["chars"], 9)
        self.assertEqual(result["counts"]["status"], "ok")

    def test_cp949_limit_is_enforced(self):
        result = call_tool(
            "style_check",
            {"text": "가나다", "limits": {"maxBytes": 4, "byteEncoding": "cp949"}},
        )
        self.assertEqual(result["counts"]["status"], "over")
        self.assertIn("2바이트 초과했습니다.", result["counts"]["violations"])

    def test_verified_fact_support_is_reported(self):
        fact = {"id": "f1", "text": "주문 조회 p95를 120ms에서 85ms로 낮췄습니다", "verified": True}
        result = call_tool(
            "style_check",
            {"text": "제가 주문 조회 API의 p95 지연을 120ms에서 85ms로 낮췄습니다. " * 12, "facts": [fact]},
        )
        self.assertIn("f1", result["factIds"])


    def test_unverified_facts_are_reported_as_unassessed(self):
        fact = {"id": "f1", "text": "주문 조회 p95를 120ms에서 85ms로 낮췄습니다"}
        result = call_tool(
            "style_check",
            {"text": "제가 주문 조회 API의 p95 지연을 120ms에서 85ms로 낮췄습니다. " * 12, "facts": [fact]},
        )
        self.assertFalse(result["specificityAssessed"])
        self.assertTrue(any("verified=true인 사실이 없어" in warning for warning in result["warnings"]))


class ValidationTests(unittest.TestCase):
    def test_unknown_arguments_are_rejected(self):
        with self.assertRaises(ToolError):
            call_tool("style_check", {"text": "문장입니다.", "unknown": 1})

    def test_match_requires_facts_or_resume_text(self):
        with self.assertRaises(ToolError) as caught:
            call_tool("match_requirements", {"requirements": ["C++ 경험"], "facts": []})
        self.assertIn("facts 또는 resumeText", caught.exception.message)

    def test_wrong_types_are_rejected(self):
        with self.assertRaises(ToolError):
            call_tool("style_check", {"text": 123})
        with self.assertRaises(ToolError):
            call_tool("committee_review", {"answers": "not-a-list"})
        with self.assertRaises(ToolError):
            call_tool("style_check", {"text": "문장입니다.", "kind": "other"})


if __name__ == "__main__":
    unittest.main()
