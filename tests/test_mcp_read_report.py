import shutil
import unittest

from backend.fact_ledger import extract_resume_evidence
from backend.mcp_contract import ToolFailure
from backend.mcp_posting import import_job_posting
from tests.test_builder_mcp_inputs import attachment, document_zip, pdf


class ReadReportTests(unittest.TestCase):
    def test_text_reports_chars_and_replacement_ratio_without_pages(self):
        text = "경력\r\n쿼리 검증 업무 �"
        report = extract_resume_evidence({"text": text})["readReport"]
        self.assertEqual(report["sourceKind"], "text")
        self.assertEqual(report["extractedChars"], len(text.replace("\r\n", "\n")))
        self.assertIsNone(report["pageCount"])
        self.assertIsNone(report["parsedPageCount"])
        self.assertEqual(report["pages"], [])
        self.assertEqual(report["scan"], "not_evaluated")
        self.assertEqual(report["layout"]["columns"], "not_evaluated")
        nonblank = sum(not char.isspace() for char in text)
        self.assertAlmostEqual(report["replacementGlyphRatio"], 1 / nonblank, places=4)
        self.assertEqual(report["warnings"], [{"code": "REPLACEMENT_GLYPHS"}])

    def test_office_extraction_uses_no_guessed_page_count(self):
        docx = document_zip({"word/document.xml": b"<d><p><t>SQL</t></p></d>"})
        report = extract_resume_evidence(attachment("resume.docx", docx))["readReport"]
        self.assertEqual(report["sourceKind"], "docx")
        self.assertEqual(report["extractedChars"], 3)
        self.assertIsNone(report["pageCount"])
        self.assertEqual(report["pages"], [])

    def test_html_layout_only_reports_visible_table(self):
        table = "<table><tr><td>구분</td><td>세부 내용</td></tr></table>"
        posting = "<h2>자격 요건</h2><ul><li>SQL 쿼리 검증 경험</li></ul>"
        visible = import_job_posting({"html": table + posting})["readReport"]
        hidden = import_job_posting(
            {"html": "<div hidden>" + table + "</div>" + posting}
        )["readReport"]
        self.assertEqual(visible["layout"]["table"], "suspected")
        self.assertEqual(hidden["layout"]["table"], "not_detected")
        self.assertEqual(visible["sourceKind"], "html")
        self.assertEqual(visible["scan"], "not_evaluated")
        self.assertGreater(visible["extractedChars"], hidden["extractedChars"])

    @unittest.skipUnless(
        shutil.which("pdfinfo") and shutil.which("pdftotext"), "Poppler unavailable"
    )
    def test_pdf_tracks_blank_page_and_preserves_the_no_text_error(self):
        visible = "Projects\nEvaluated SQL queries and documented their runtime."
        report = extract_resume_evidence(attachment("resume.pdf", pdf([visible, ""])))[
            "readReport"
        ]
        self.assertEqual(report["pageCount"], 2)
        self.assertEqual(report["parsedPageCount"], 1)
        self.assertEqual(report["scan"], "suspected")
        self.assertEqual(
            [page["status"] for page in report["pages"]], ["read", "no_text"]
        )
        self.assertIsNone(report["pages"][1]["replacementGlyphRatio"])
        self.assertIn({"code": "NO_TEXT_LAYER", "page": 2}, report["warnings"])
        with self.assertRaises(ToolFailure) as error:
            extract_resume_evidence(attachment("resume.pdf", pdf([""])))
        self.assertEqual(error.exception.code, "NO_TEXT")

    @unittest.skipUnless(
        shutil.which("pdfinfo") and shutil.which("pdftotext"), "Poppler unavailable"
    )
    def test_pdf_posting_tracks_omitted_columns_separately_from_empty_page(self):
        clear = "Qualifications\n- SQL validation experience"
        columns = "Qualifications                        Preferred\n- Nginx                                - Python"
        result = import_job_posting(attachment("posting.pdf", pdf([clear, columns])))
        report = result["readReport"]
        self.assertEqual(report["pageCount"], 2)
        self.assertEqual(report["parsedPageCount"], 1)
        self.assertEqual(report["layout"]["columns"], "suspected")
        self.assertEqual(report["pages"][1]["status"], "layout_uncertain")
        self.assertGreater(report["pages"][1]["extractedChars"], 0)
        self.assertIn({"code": "EXTRACTION_PARTIAL", "page": 2}, report["warnings"])
        self.assertEqual(
            [item["text"] for item in result["requirements"]],
            ["SQL validation experience"],
        )

    @unittest.skipUnless(
        shutil.which("pdfinfo") and shutil.which("pdftotext"), "Poppler unavailable"
    )
    def test_pdf_report_suspects_a_table_from_repeated_aligned_rows(self):
        row = "Alpha                Cohort                Stage"
        document = pdf(["Projects\n" + "\n".join([row] * 3)])
        report = extract_resume_evidence(attachment("resume.pdf", document))[
            "readReport"
        ]
        self.assertEqual(
            report["layout"], {"columns": "suspected", "table": "suspected"}
        )
        self.assertEqual(report["parsedPageCount"], 1)
        self.assertEqual(report["pages"][0]["status"], "layout_uncertain")
        self.assertIn({"code": "LAYOUT_UNCERTAIN", "page": 1}, report["warnings"])
