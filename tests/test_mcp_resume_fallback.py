import shutil
import unittest

from backend.fact_ledger import extract_resume_evidence
from tests.test_builder_mcp_inputs import attachment, pdf


class ResumeFallbackTests(unittest.TestCase):
    def test_unsectioned_resume_keeps_supported_bullets_and_freeform_sentences(self):
        text = (
            "- 이름: 이력서 예시\n"
            "- email: private@example.test\n"
            "* Go to work every day.\n"
            "1. (2020.01 ~ 2024.08)\n"
            "• Python으로 중복 업무를 자동화했습니다.\n"
            "· 처리 지연을 120ms 줄였습니다.\n"
            "▪ Python으로 중복 업무를 자동화했습니다.\n"
            "명확한 결과를 공유했습니다. 정산 검증 12건을 수행했습니다.\n"
            "2. 2020.01 ~ 2024.08 동안 현장 재고 관리를 맡았습니다."
        )
        result = extract_resume_evidence({"text": text})
        self.assertEqual(result, extract_resume_evidence({"text": text}))
        facts = result["facts"]
        self.assertEqual(
            [fact["text"] for fact in facts],
            [
                "Python으로 중복 업무를 자동화했습니다.",
                "처리 지연을 120ms 줄였습니다.",
                "정산 검증 12건을 수행했습니다.",
                "2020.01 ~ 2024.08 동안 현장 재고 관리를 맡았습니다.",
            ],
        )
        self.assertTrue(
            all(
                fact["section"] == "experience"
                and fact["page"] is None
                and not fact["verified"]
                and not fact["period"]
                for fact in facts
            )
        )
        self.assertEqual(
            result["entries"],
            [
                {
                    "section": "experience",
                    "title": "주요 경험(자동 분류)",
                    "period": "",
                    "factIds": [fact["id"] for fact in facts],
                }
            ],
        )
        self.assertEqual(
            result["warnings"].count(
                "섹션 제목이 없어 일반 경험 항목으로 자동 분류되었습니다."
            ),
            1,
        )
        self.assertNotIn("private@example.test", str(result))

    @unittest.skipUnless(
        shutil.which("pdfinfo") and shutil.which("pdftotext"), "Poppler unavailable"
    )
    def test_unsectioned_pdf_bullets_keep_document_pages(self):
        data = pdf(
            [
                "- Email: analyst120ms@example.test\n- Evaluated SQL queries.",
                "2 / 2\n* Verified settlement throughput at 40 ms.",
            ]
        )
        result = extract_resume_evidence(attachment("resume.pdf", data))
        self.assertEqual(
            [(fact["text"], fact["page"]) for fact in result["facts"]],
            [
                ("Evaluated SQL queries.", 1),
                ("Verified settlement throughput at 40 ms.", 2),
            ],
        )
        self.assertTrue(all(not fact["verified"] for fact in result["facts"]))
        self.assertNotIn("@example.test", str(result))
