import base64
import json
import unittest

from backend.mcp_contract import ToolFailure
from backend.mcp_privacy import mask_identifiers, resident_id_findings
from backend.mcp_tools import call_tool

# Impossible month/day by construction. Only the explicit label makes this blocking.
IDENTIFIER = "991332" + "-" + "1" + "0" * 6
LABELED = f"주민등록번호: {IDENTIFIER}"


class PrivacyTests(unittest.TestCase):
    def test_mask_spans_keep_source_coordinates(self):
        text = f"한글 {LABELED} 이후 본문"
        start = text.index(IDENTIFIER)
        end = start + len(IDENTIFIER)
        self.assertEqual(resident_id_findings(text), [(start, end, True)])
        self.assertEqual(mask_identifiers(text), text[:start] + "*" * 14 + text[end:])
        self.assertEqual(resident_id_findings(IDENTIFIER), [(0, 14, False)])

    def test_coordinate_detection_across_a_wrapped_line(self):
        wrapped = LABELED.replace("-", "-\n")
        ((start, end, strong),) = resident_id_findings(wrapped)
        self.assertTrue(strong)
        masked = mask_identifiers(wrapped)
        self.assertEqual(len(masked), len(wrapped))
        self.assertEqual(masked[start:end], "*" * (end - start))

    def test_safe_number_not_resembling_identifier_is_kept(self):
        text = "시험 12건, 기간 2026-12-06, 사업 등록 번호 123-45-67890"
        self.assertEqual(mask_identifiers(text), text)

    def test_tool_inputs_and_extracted_sources_fail_closed(self):
        evidence = {
            "id": "f1",
            "text": LABELED,
            "verified": True,
            "source": "synthetic",
            "section": "projects",
            "period": "",
            "technologies": [],
        }
        html = (
            f"<h2>자격요건</h2><p>개발 경험</p><p>{LABELED.replace('-', '&#45;')}</p>"
        )
        jobs = (
            ("extract_resume_evidence", {"text": LABELED}),
            (
                "extract_resume_evidence",
                {
                    "filename": "sample.txt",
                    "documentBase64": base64.b64encode(LABELED.encode()).decode(),
                },
            ),
            ("import_job_posting", {"html": html}),
            ("style_check", {"text": "초안입니다.", "facts": [evidence]}),
            ("committee_review", {"answers": [{"id": "a1", "text": LABELED}]}),
        )
        for name, arguments in jobs:
            with self.subTest(tool=name), self.assertRaises(ToolFailure) as raised:
                call_tool(name, arguments)
            error = raised.exception.as_dict()
            self.assertEqual(error["code"], "INVALID_ARGUMENT")
            self.assertFalse(error["retryable"])
            self.assertNotIn(IDENTIFIER, json.dumps(error))
