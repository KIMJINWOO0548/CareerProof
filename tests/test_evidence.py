import base64
import io
import json
import tempfile
import unittest
import zipfile
from importlib.util import find_spec
from pathlib import Path
from subprocess import CompletedProcess
from unittest.mock import patch
from uuid import uuid4

from backend.drafts import DraftError
from backend.evidence import (
    dart_company,
    extract_document,
    pdf_tool,
    repo_signals,
    requires_pdf_path,
)
from backend.history import History, HistoryError


def upload(name, contents):
    return {"filename": name, "contentBase64": base64.b64encode(contents).decode()}


def one_page_pdf():
    return sample_pdf("text")


def sample_pdf(*pages):
    def stream(data, settings=b""):
        return (
            b"<<"
            + settings
            + f"/Length {len(data)}>>\nstream\n".encode()
            + data
            + b"\nendstream"
        )

    references = " ".join(f"{5 + index * 2} 0 R" for index in range(len(pages)))
    objects = [
        b"<</Type/Catalog/Pages 2 0 R>>",
        f"<</Type/Pages/Kids[{references}]/Count {len(pages)}>>".encode(),
        b"<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
        stream(
            b"\x80",
            b"/Type/XObject/Subtype/Image/Width 1/Height 1/ColorSpace/DeviceGray/BitsPerComponent 8",
        ),
    ]
    contents = {
        "text": b"BT /F1 12 Tf 40 100 Td (Evidence: 12 test cases.) Tj ET",
        "scan": b"q 80 0 0 80 40 40 cm /Im0 Do Q",
        "blank": b"",
    }
    for index, page in enumerate(pages):
        resource = (
            b"/Font<</F1 3 0 R>>" if page == "text" else b"/XObject<</Im0 4 0 R>>"
        )
        objects.extend(
            [
                b"<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Resources<<"
                + resource
                + f">>/Contents {6 + index * 2} 0 R>>".encode(),
                stream(contents[page]),
            ]
        )
    pdf = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, obj in enumerate(objects, 1):
        offsets.append(len(pdf))
        pdf.extend(str(i).encode() + b" 0 obj\n" + obj + b"\nendobj\n")
    xref = len(pdf)
    size = len(objects) + 1
    pdf.extend(f"xref\n0 {size}\n0000000000 65535 f \n".encode())
    for n in offsets:
        pdf.extend(f"{n:010} 00000 n \n".encode())
    pdf.extend(
        f"trailer\n<</Size {size}/Root 1 0 R>>\nstartxref\n{xref}\n%%EOF".encode()
    )
    return bytes(pdf)


class PortfolioTest(unittest.TestCase):
    def check_pdf_diagnostics(self):
        for kinds in (("text", "scan", "blank"), ("scan", "text"), ("scan",)):
            with self.subTest(kinds=kinds):
                result = extract_document(
                    {
                        **upload("mixed.pdf", sample_pdf(*kinds)),
                        "allowTemporaryFile": True,
                    }
                )
                self.assertEqual(
                    [row["page"] for row in result["pages"]],
                    [index for index, kind in enumerate(kinds, 1) if kind == "text"],
                )
                self.assertEqual(
                    result["pageDiagnostics"],
                    {
                        "pageCount": len(kinds),
                        "entries": [
                            {
                                "page": index,
                                "status": "text" if kind == "text" else "no_text",
                            }
                            for index, kind in enumerate(kinds, 1)
                        ],
                        "pageLimitReached": False,
                        "textLimitReached": False,
                    },
                )

    @unittest.skipUnless(pdf_tool(), "optional pdftotext unavailable")
    def test_poppler_page_diagnostics_distinguish_final_blank_from_separator(self):
        self.check_pdf_diagnostics()
        sample = upload("boundary.pdf", sample_pdf(*(["text"] * 31)))
        limit = extract_document({**sample, "allowTemporaryFile": True})[
            "pageDiagnostics"
        ]
        self.assertIsNone(limit["pageCount"])
        self.assertTrue(limit["pageLimitReached"])
        self.assertEqual(limit["entries"][-1], {"page": 30, "status": "text"})

    @unittest.skipUnless(find_spec("pypdf"), "pypdf fallback unavailable")
    def test_pypdf_page_diagnostics_distinguish_final_blank_from_separator(self):
        with patch("backend.evidence.pdf_tool", return_value=None):
            self.check_pdf_diagnostics()
            limit = extract_document(
                upload("boundary.pdf", sample_pdf(*(["text"] * 31)))
            )["pageDiagnostics"]
        self.assertEqual(limit["pageCount"], 31)
        self.assertTrue(limit["pageLimitReached"])
        self.assertEqual(len(limit["entries"]), 30)

    def test_pdf_text_limit_preserves_distinct_page_statuses(self):
        with (
            patch("backend.evidence.pdf_tool", return_value="fixture"),
            patch(
                "backend.evidence.native_pdf_preview",
                return_value=(b"A" * 100006 + b"\fB\f\f", 0, False),
            ),
        ):
            result = extract_document(upload("long.pdf", one_page_pdf()))
        self.assertEqual(len(result["pages"][0]["text"]), 100000)
        self.assertEqual(
            result["pageDiagnostics"],
            {
                "pageCount": 3,
                "entries": [
                    {"page": 1, "status": "partial"},
                    {"page": 2, "status": "text_limit"},
                    {"page": 3, "status": "no_text"},
                ],
                "pageLimitReached": False,
                "textLimitReached": True,
            },
        )

    def test_pdf_reader_cutoff_leaves_last_observed_page_partial(self):
        with (
            patch("backend.evidence.pdf_tool", return_value="fixture"),
            patch(
                "backend.evidence.native_pdf_preview",
                return_value=(b"first\fpart", 0, True),
            ),
        ):
            result = extract_document(upload("cutoff.pdf", one_page_pdf()))
        self.assertEqual(
            result["pageDiagnostics"],
            {
                "pageCount": None,
                "entries": [
                    {"page": 1, "status": "text"},
                    {"page": 2, "status": "partial"},
                ],
                "pageLimitReached": False,
                "textLimitReached": True,
            },
        )

    def test_bundled_poppler_works_without_path_and_takes_precedence(self):
        with tempfile.TemporaryDirectory() as tmp:
            package = Path(tmp)
            module = package / "app" / "backend" / "evidence.py"
            tool = package / "runtime" / "poppler" / "Library" / "bin" / "pdftotext.exe"
            tool.parent.mkdir(parents=True)
            tool.touch()
            with (
                patch("backend.evidence.__file__", str(module)),
                patch("backend.evidence.Path", type(package)),
                patch("backend.evidence.os.name", "nt"),
                patch("backend.evidence.shutil.which", return_value=None) as which,
            ):
                selected = pdf_tool()
                self.assertIsNotNone(selected)
                self.assertTrue(tool.samefile(selected))
                which.assert_not_called()
                with patch("backend.evidence.subprocess.run") as probe:
                    probe.side_effect = AssertionError("already checked by build-desktop.ps1")
                    self.assertFalse(requires_pdf_path(selected))
                    probe.assert_not_called()

    def test_poppler_and_xpdf_both_credit_glyph_and_cog(self):
        for tool, banner, requires_path in [
            ("poppler-fixture", b"pdftotext version 22.12.0\nThe Poppler Developers\nGlyph & Cog, LLC", False),
            ("xpdf-fixture", b"pdftotext version 4.06\nCopyright Glyph & Cog, LLC", True),
        ]:
            with patch("backend.evidence.subprocess.run", return_value=CompletedProcess([], 0, b"", banner)):
                self.assertEqual(requires_pdf_path(tool), requires_path)

    def test_korean_document_previews(self):
        line = "가상 장비에서 회귀 시험 12건을 수행했다."
        for ext, path in [("docx", "word/document.xml"), ("hwpx", "Contents/section0.xml")]:
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, "w") as archive:
                archive.writestr(path, "<root><p><t>" + line + "</t></p></root>")
            self.assertEqual(extract_document(upload("demo." + ext, buf.getvalue()))["pages"], [{"page": 1, "text": line}])
        self.assertEqual(extract_document(upload("demo.md", line.encode("utf-8-sig")))["pages"][0]["text"], line)
        with self.assertRaises(DraftError):
            extract_document(upload("demo.docx", b"invalid archive"))

    @unittest.skipUnless(pdf_tool(), "optional pdftotext unavailable")
    def test_real_pdf_text_extraction(self):
        sample = upload("demo.pdf", one_page_pdf())
        if requires_pdf_path(pdf_tool()):
            with self.assertRaises(DraftError) as consent:
                extract_document(sample)
            self.assertEqual(consent.exception.code, "temporary_file_required")
        doc = extract_document({**sample, "allowTemporaryFile": True})
        self.assertIn("12 test cases", doc["pages"][0]["text"])

    @unittest.skipUnless(find_spec("pypdf"), "pypdf fallback unavailable")
    def test_python_pdf_fallback_does_not_write_a_temporary_pdf(self):
        sample = upload("demo.pdf", one_page_pdf())
        with (
            patch("backend.evidence.pdf_tool", return_value=None),
            patch(
                "backend.evidence.tempfile.TemporaryDirectory",
                side_effect=AssertionError,
            ),
        ):
            doc = extract_document(sample)
        self.assertEqual(
            doc["pages"], [{"page": 1, "text": "Evidence: 12 test cases."}]
        )

    @unittest.skipUnless(find_spec("pypdf"), "pypdf fallback unavailable")
    def test_python_pdf_fallback_preserves_page_numbers_and_preview_limit(self):
        from pypdf import PdfReader, PdfWriter

        original = PdfReader(io.BytesIO(one_page_pdf()))
        output = io.BytesIO()
        writer = PdfWriter()
        writer.add_blank_page(width=200, height=200)
        for _ in range(31):
            writer.add_page(original.pages[0])
        writer.write(output)
        sample = upload("demo.pdf", output.getvalue())
        with (
            patch("backend.evidence.pdf_tool", return_value="unusable-pdftotext"),
            patch("backend.evidence.requires_pdf_path", side_effect=FileNotFoundError),
        ):
            pages = extract_document(sample)["pages"]
        self.assertEqual([page["page"] for page in pages], list(range(2, 31)))

    def test_repository_checks_link_to_observed_object(self):
        def fetch(host, path):
            self.assertEqual(host, "api.github.com")
            if "/git/trees/" in path:
                self.assertIn("e" * 40, path)
                return {"sha": "e" * 40, "tree": [{"type": "blob", "path": p} for p in ["README.md", "tests/a.py"]], "truncated": True}
            if "/commits/" in path:
                return {"sha": "f" * 40, "commit": {"tree": {"sha": "e" * 40}}}
            return {"default_branch": "main", "language": "Python"}
        obj = repo_signals({"url": "https://github.com/sample/fictional"}, fetch)
        self.assertEqual([i["status"] for i in obj["checks"]], ["present", "present", "unknown", "unknown"])
        self.assertTrue(obj["checks"][1]["url"].endswith("/" + "f" * 40 + "/tests/a.py"))
        with self.assertRaises(DraftError):
            repo_signals({"url": "https://example.com/no/repo"}, fetch)

    def test_dart_fields_have_a_source_and_no_api_key(self):
        result = dart_company({"corpCode": "12345678"}, "k" * 40, lambda _host, _url: {"status": "000", "corp_name": "가상사"})
        self.assertEqual(result["fields"], [{"label":"기업명", "text":"가상사"}])
        self.assertNotIn("k" * 40, json.dumps(result))


class WorkerRecoveryTest(unittest.TestCase):
    def test_restart_marks_loss_and_unsettled_paid_call_once_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "state.sqlite3"
            owner, run = "test-owner", str(uuid4())
            h = History(path)
            h.open_worker(owner, run, "anthropic")
            event = dict(seq=1, type="iteration_start", phase="running", reason="none", iteration=1, spentMicros=0)
            h.append(owner, run, [event])
            with self.assertRaises(HistoryError):
                h.append(owner, run, [event], client=True)
            with self.assertRaises(HistoryError):
                h.delete(owner, run, client=True)
            h.mark_dispatch(owner, run)
            h.close()
            for _ in range(2):
                h = History(path)
                records = h.replay(owner, run, h.ticket(owner, run), 1, False)
                self.assertEqual([r["reason"] for r in records], ["cost_unknown", "input_required"])
                h.close()
