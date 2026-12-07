import shutil
import unittest

from backend.mcp_contract import ToolFailure
from backend.mcp_documents import read_pages
from tests.test_builder_mcp_inputs import pdf


@unittest.skipUnless(
    shutil.which("pdfinfo") and shutil.which("pdftotext"), "Poppler unavailable"
)
class PdfSafetyTests(unittest.TestCase):
    def test_pdf_with_tiny_text_is_held_without_quoting_the_page(self):
        visible = "Visible project summary."
        tiny = "Small presentation marker."
        document = pdf([visible, tiny])
        # Keep the byte offsets in the generated PDF intact.
        boundary = document.rindex(b"/F1 12 Tf")
        document = document[:boundary] + document[boundary:].replace(
            b"/F1 12 Tf", b"/F1  1 Tf", 1
        )

        for layout in (False, True):
            with self.subTest(layout=layout):
                with self.assertRaises(ToolFailure) as raised:
                    read_pages("document.pdf", document, pdf_layout=layout)

                error = raised.exception.as_dict()
                self.assertEqual(error["code"], "UNSAFE_CONTENT")
                self.assertEqual(error["field"], "arguments.documentBase64")
                self.assertFalse(error["retryable"])
                self.assertIn("2쪽", error["message"])
                self.assertNotIn(tiny, str(error))

    def test_pdf_with_readable_text_retains_the_existing_pages(self):
        self.assertEqual(
            read_pages(
                "document.pdf", pdf(["Visible project summary.", "Second page."])
            ),
            [(1, "Visible project summary."), (2, "Second page.")],
        )
