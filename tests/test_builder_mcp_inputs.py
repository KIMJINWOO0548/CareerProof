import base64
import hashlib
import io
import shutil
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch


def attachment(filename, data):
    return {"filename": filename, "documentBase64": base64.b64encode(data).decode()}


def document_zip(members):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, body in members.items():
            archive.writestr(name, body)
    return buffer.getvalue()


def pdf(pages):
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        (
            f"<< /Type /Pages /Count {len(pages)} /Kids "
            f"[{' '.join(f'{4 + i * 2} 0 R' for i in range(len(pages)))}] >>"
        ).encode(),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    for index, page in enumerate(pages):
        objects.append(
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            f"/Resources << /Font << /F1 3 0 R >> >> /Contents {5 + index * 2} 0 R >>".encode()
        )
        commands = ["BT /F1 12 Tf 50 700 Td 20 TL"]
        commands.extend(f"({line}) Tj T*" for line in page.splitlines())
        stream = ("\n".join([*commands, "ET"]) + "\n").encode()
        objects.append(
            f"<< /Length {len(stream)} >>\nstream\n".encode() + stream + b"endstream"
        )
    raw = bytearray(b"%PDF-1.4\n")
    offsets = [b"0000000000 65535 f \n"]
    for i, body in enumerate(objects, 1):
        offsets.append(f"{len(raw):010d} 00000 n \n".encode())
        raw.extend(f"{i} 0 obj\n".encode() + body + b"\nendobj\n")
    start = len(raw)
    raw.extend(f"xref\n0 {len(offsets)}\n".encode() + b"".join(offsets))
    raw.extend(
        f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n".encode()
    )
    return bytes(raw)


class InputTests(unittest.TestCase):
    def assert_code(self, code, fn, *args):
        from backend.mcp_contract import ToolFailure

        with self.assertRaises(ToolFailure) as raised:
            fn(*args)
        self.assertEqual(raised.exception.code, code)


class EvidenceTests(InputTests):
    def test_normalized_text_identity_and_original_order(self):
        from backend.fact_ledger import extract_resume_evidence

        text = "이메일: private@example.test\n프로젝트\n- Python으로 개발했습니다. SQL로 검증했습니다.\n요약\n검증 자동화"
        decomposed = text.replace("요약", "요약").replace("\n", "\r\n")
        result = extract_resume_evidence({"text": decomposed})
        self.assertEqual(result, extract_resume_evidence({"text": text}))
        self.assertEqual(
            [f["section"] for f in result["facts"]], ["projects", "projects", "summary"]
        )
        self.assertEqual(
            result["facts"][0]["id"], f"f-{hashlib.sha256(text.encode()).hexdigest()}-1"
        )
        self.assertNotIn("private@example.test", str(result))
        self.assertTrue(
            all(not f["verified"] and f["page"] is None for f in result["facts"])
        )
        self.assertEqual(
            [i for entry in result["entries"] for i in entry["factIds"]],
            [f["id"] for f in result["facts"]],
        )

    def test_bom_and_strict_file_inputs(self):
        from backend.fact_ledger import extract_resume_evidence

        data = "기술\nPython".encode("utf-8-sig")
        result = extract_resume_evidence(attachment("resume.TXT", data))
        self.assertIsNone(result["facts"][0]["page"])
        self.assertIn(hashlib.sha256(data).hexdigest(), result["facts"][0]["id"])
        self.assert_code(
            "INVALID_FILE", extract_resume_evidence, attachment("C:resume.txt", data)
        )
        self.assert_code(
            "INVALID_FILE",
            extract_resume_evidence,
            {"filename": "valid.txt", "documentBase64": "b25=\n"},
        )
        self.assert_code(
            "INVALID_FILE",
            extract_resume_evidence,
            attachment("resume.txt", b"%PDF-1.7"),
        )
        self.assert_code(
            "INVALID_FILE",
            extract_resume_evidence,
            attachment("resume.pdf", b"not PDF"),
        )
        self.assert_code(
            "NO_TEXT", extract_resume_evidence, attachment("resume.txt", b" ")
        )
        self.assert_code(
            "LIMIT_EXCEEDED",
            extract_resume_evidence,
            attachment("resume.txt", b" " * (5 * 1024**2 + 1)),
        )

    def test_candidate_limit_is_an_error(self):
        from backend.fact_ledger import extract_resume_evidence

        text = "프로젝트\n" + "\n".join(
            f"- 데이터 처리 방식 {i}번을 적용했습니다." for i in range(120)
        )
        self.assertEqual(len(extract_resume_evidence({"text": text})["facts"]), 120)
        self.assert_code(
            "LIMIT_EXCEEDED",
            extract_resume_evidence,
            {"text": text + "\n- 새 후보를 추가했습니다."},
        )

    def test_xml_member_order_and_expansion_limit(self):
        from backend.mcp_documents import read_pages

        data = document_zip(
            {
                "Contents/section10.xml": b"<r><p><t>last</t></p></r>",
                "Contents/section2.xml": b"<r><p><t>first</t><t> item</t></p></r>",
            }
        )
        self.assertEqual(
            read_pages("resume.hwpx", data), [(None, "first item"), (None, "last")]
        )
        self.assert_code("INVALID_FILE", read_pages, "resume.docx", b"PK\x03\x04")
        self.assert_code(
            "LIMIT_EXCEEDED",
            read_pages,
            "resume.docx",
            document_zip(
                {
                    "word/document.xml": b"<r/>",
                    "oversized.bin": b" " * (20 * 1024**2 + 1),
                }
            ),
        )

    def test_hwpx_cell_text_belongs_to_its_own_paragraph(self):
        from backend.mcp_documents import read_pages

        data = document_zip(
            {
                "Contents/section0.xml": (
                    b"<section><p><t>outside</t><table><cell><p><t>inside</t></p></cell></table><t>after</t></p></section>"
                )
            }
        )
        self.assertEqual(
            read_pages("resume.hwpx", data), [(None, "outside\ninside\nafter")]
        )

    @unittest.skipUnless(
        shutil.which("pdfinfo") and shutil.which("pdftotext"), "Poppler unavailable"
    )
    def test_pdf_empty_page_and_repeated_evidence(self):
        from backend.fact_ledger import extract_resume_evidence
        from backend.mcp_documents import read_pages

        data = pdf(["Projects\nEvaluated SQL queries.", "", "Evaluated SQL queries."])
        self.assertEqual(read_pages("resume.pdf", data)[1], (2, ""))
        result = extract_resume_evidence(attachment("resume.pdf", data))
        self.assertEqual([f["page"] for f in result["facts"]], [1, 3])
        self.assertEqual(
            [f["section"] for f in result["facts"]], ["projects", "projects"]
        )
        self.assertTrue(any("2" in warning for warning in result["warnings"]))

    @unittest.skipUnless(
        shutil.which("pdfinfo") and shutil.which("pdftotext"), "Poppler unavailable"
    )
    def test_pdf_page_boundaries_and_no_text(self):
        from backend.mcp_documents import read_pages

        self.assertEqual(len(read_pages("resume.pdf", pdf(["aa"] * 30))), 30)
        self.assert_code("LIMIT_EXCEEDED", read_pages, "resume.pdf", pdf(["aa"] * 31))
        self.assert_code("NO_TEXT", read_pages, "resume.pdf", pdf([""]))
        self.assert_code("INVALID_FILE", read_pages, "resume.pdf", b"%PDF-1.7\nbroken")
        encrypted = (
            Path(__file__).with_name("fixtures") / "mcp" / "encrypted-resume.pdf"
        )
        self.assert_code(
            "ENCRYPTED_FILE", read_pages, "resume.pdf", encrypted.read_bytes()
        )


class PostingTests(InputTests):
    def test_role_order_common_section_and_verbatim_operators(self):
        from backend.mcp_posting import import_job_posting

        text = (
            "회사: 가상회사\n마감일: 다음 주 금요일\n"
            "모집분야: 플랫폼\n자격요건\n- C++ < C++20\n- C++ < C++20\n"
            "모집분야: 데이터\n자격요건\n- C++ < C++20\n"
            "지원 문항\n- 지원 동기를 작성하세요.\n"
            "공통 응시자격\n- 학사 이상"
        )
        result = import_job_posting({"text": text})
        self.assertIsNone(result["deadline"])
        self.assertTrue(result["warnings"])
        self.assertEqual(result["organization"], "가상회사")
        self.assertEqual(
            [
                (r["id"], r["role"], r["section"], r["text"])
                for r in result["requirements"]
            ],
            [
                ("r1", "플랫폼", "자격요건", "C++ < C++20"),
                ("r2", "데이터", "자격요건", "C++ < C++20"),
                ("r3", "데이터", "지원 문항", "지원 동기를 작성하세요."),
                ("r4", "", "공통 응시자격", "학사 이상"),
            ],
        )
        self.assertEqual(result["groups"]["qualifications"], ["r1", "r2", "r4"])

    def test_html_is_independent_of_source_url(self):
        from backend.mcp_posting import import_job_posting

        html = (
            '<h1>채용</h1><script type="application/ld+json">'
            '{"@type":"JobPosting","validThrough":"2028-02-29","hiringOrganization":{"name":"가상회사"}}'
            "</script><h2>플랫폼</h2><h3>자격요건</h3><ul><li>Python</li></ul>"
        )
        with patch(
            "socket.create_connection", side_effect=AssertionError("Network use")
        ):
            first = import_job_posting(
                {"html": html, "url": "https://www.skcareers.com/example"}
            )
            second = import_job_posting(
                {"html": html, "url": "https://example.test/job"}
            )
        self.assertEqual(first | {"sourceUrl": second["sourceUrl"]}, second)
        self.assertEqual(
            (first["title"], first["organization"], first["deadline"]),
            ("채용", "가상회사", "2028-02-29"),
        )
        self.assertEqual(first["requirements"][0]["role"], "플랫폼")
        self.assert_code(
            "SNAPSHOT_REQUIRED", import_job_posting, {"url": "https://example.test/job"}
        )

    def test_html_byte_limit_and_requirement_limit(self):
        from backend.mcp_posting import import_job_posting

        pre, post = "<h2>자격요건</h2><p>Python</p><!--", "-->"
        remaining = 1024**2 - len((pre + post).encode())
        markup = pre + "가" * (remaining // 3) + "x" * (remaining % 3) + post
        self.assertEqual(len(import_job_posting({"html": markup})["requirements"]), 1)
        self.assert_code("LIMIT_EXCEEDED", import_job_posting, {"html": markup + " "})
        text = "자격요건\n" + "\n".join(f"- 요건 {n}항" for n in range(60))
        self.assertEqual(len(import_job_posting({"text": text})["requirements"]), 60)
        self.assert_code(
            "LIMIT_EXCEEDED", import_job_posting, {"text": text + "\n- 추가 요건"}
        )
        self.assert_code(
            "NO_REQUIREMENTS", import_job_posting, {"text": "회사: 가상회사"}
        )

    def test_text_heading_and_decimal_are_preserved(self):
        from backend.mcp_posting import import_job_posting

        result = import_job_posting({"text": "# 공개 채용\n자격요건\n3.5년 경력"})
        self.assertEqual(result["title"], "공개 채용")
        self.assertEqual(result["requirements"][0]["role"], "")
        self.assertEqual(result["requirements"][0]["text"], "3.5년 경력")
