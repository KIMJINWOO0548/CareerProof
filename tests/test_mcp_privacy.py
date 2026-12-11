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
    def test_unlabelled_date_number_variants_keep_original_spans(self):
        for sep in ("", " ", ".", "\u200b-"):
            with self.subTest(sep=sep):
                value = "000229" + sep + "3" + "0" * 6
                text = f"🙂 {value} 끝"
                self.assertEqual(
                    resident_id_findings(text), [(2, 2 + len(value), True)]
                )
                self.assertEqual(
                    mask_identifiers(text), "🙂 " + "*" * len(value) + " 끝"
                )
                with self.assertRaises(ToolFailure):
                    call_tool("style_check", {"text": text})
        self.assertFalse(resident_id_findings("991332" + "1" + "0" * 6))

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

    def test_contacts_in_an_experience_are_not_returned(self):
        for contact in ("nobody@example.test", "010 0000 0000"):
            text = f"제가 {contact}로 결과를 전달했습니다."
            with self.subTest(contact=contact):
                self.assertNotIn(contact, mask_identifiers(text))
                with self.assertRaises(ToolFailure):
                    call_tool(
                        "extract_resume_evidence", {"text": "프로젝트\n- " + text}
                    )

    def test_optional_source_binding_checks_original_content(self):
        resume = "프로젝트\n- 제가 안전 인터록 시험 12건을 수행했습니다."
        fact = call_tool("extract_resume_evidence", {"text": resume})["facts"][0]
        args = {
            "resumeText": resume,
            "text": fact["text"],
            "facts": [dict(fact, verified=True)],
        }
        self.assertEqual(
            call_tool("style_check", args)["numericEvidence"]["status"], "matched"
        )
        args["facts"][0]["text"] = fact["text"].replace("12건", "19건")
        with self.assertRaises(ToolFailure) as raised:
            call_tool("style_check", args)
        self.assertEqual(raised.exception.code, "INVALID_ARGUMENT")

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
