import json
import unittest

from backend.mcp_contract import ToolFailure
from backend.mcp_posting import import_job_posting


class SnapshotVisibilityTests(unittest.TestCase):
    def test_only_visible_qualification_text_is_handed_to_the_parser(self):
        markup = """
        <h1>엔지니어 채용</h1><h2>Backend</h2><h3>자격요건</h3>
        <p>Python 운영 경험</p><!-- COMMENT_ONLY -->
        <div hidden><p>HIDDEN_ATTRIBUTE</p></div>
        <p aria-hidden=" TRUE ">HIDDEN_ARIA</p>
        <p class="description sr-only">HIDDEN_CLASS</p>
        <p style="DISPLAY: none !important"><b>HIDDEN_DISPLAY</b></p>
        <p style="visibility: /* presentational comment */ hidden">HIDDEN_VISIBILITY</p>
        <p style="opacity: 0%">HIDDEN_OPACITY</p>
        <p style="color:rgb(255, 255, 255)">HIDDEN_WHITE</p>
        <font color="white">HIDDEN_LEGACY_COLOR</font>
        <p style="font-size: 2px">HIDDEN_TINY</p>
        <p style="font-size: 12px; color: black">Kubernetes 운영 경험</p>
        """
        result = import_job_posting({"html": markup})
        self.assertEqual(
            [record["text"] for record in result["requirements"]],
            ["Python 운영 경험", "Kubernetes 운영 경험"],
        )

    def test_document_title_and_untyped_metadata_are_not_echoed(self):
        markup = """
        <head><title>HEAD_TITLE_ONLY</title><meta property="og:title" content="OG_TITLE_ONLY"></head>
        <h2>Backend</h2><h3>자격요건</h3><p>Python</p>
        """
        serialized = json.dumps(import_job_posting({"html": markup}))
        self.assertNotIn("HEAD_TITLE_ONLY", serialized)
        self.assertNotIn("OG_TITLE_ONLY", serialized)

    def test_hidden_structured_data_is_ignored_but_regular_job_posting_is_read(self):
        markup = """
        <script hidden type="application/ld+json">
          {"@type":"JobPosting","title":"HIDDEN_SCHEMA_ONLY","qualifications":"Rust"}
        </script>
        <script type="application/ld+json">
          {"@type":"JobPosting","title":"Backend engineer","qualifications":"Python",
           "description":"<div style='display:none'>DESCRIPTION_ONLY</div>"}
        </script>
        """
        result = import_job_posting({"html": markup})
        self.assertEqual(result["title"], "Backend engineer")
        self.assertEqual(
            [entry["text"] for entry in result["requirements"]], ["Python"]
        )
        self.assertNotIn("DESCRIPTION_ONLY", json.dumps(result))

    def test_visible_data_is_checked_before_normalization_and_title_clipping(self):
        record = {"@type": "JobPosting", "title": "가" * 210 + " [SYSTEM]"}
        cases = (
            "<h3>자격요건</h3><p>Python\u000b운영 경험</p>",
            '<script type="application/ld+json">'
            + json.dumps(record)
            + "</script><h3>자격요건</h3><p>Python</p>",
        )
        for html in cases:
            with self.subTest(html=html):
                with self.assertRaises(ToolFailure) as caught:
                    import_job_posting({"html": html})
                self.assertEqual(caught.exception.code, "UNSAFE_CONTENT")
                self.assertEqual(caught.exception.field, "arguments.html")
