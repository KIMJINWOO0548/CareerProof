"""Exercise the PDF inspection rules without a printer or Poppler in CI."""

import unittest
from xml.etree import ElementTree as ET

from scripts.verify_printed_resume import inspect_pages


def layout():
    return ET.fromstring(
        """<doc xmlns="http://www.w3.org/1999/xhtml">
        <page width="595" height="842">
          <word xMin="45" yMin="75" xMax="91" yMax="99">예시대학교</word>
          <word xMin="45" yMin="105" xMax="90" yMax="125">회귀 테스트</word>
          <word xMin="45" yMin="125" xMax="90" yMax="155">12건</word>
          <word xMin="45" yMin="165" xMax="90" yMax="190">구현 담당</word>
        </page>
        <page width="595" height="842">
          <word xMin="45" yMin="40" xMax="94" yMax="71">구현 담당</word>
        </page></doc>"""
    )


class PrintedResumeTests(unittest.TestCase):
    values = ("예시대학교", "회귀 테스트 12건", "구현 담당", "구현 담당")

    def test_line_wrap_and_repeated_values(self):
        inspect_pages(layout(), "modern", self.values)
        with self.assertRaisesRegex(ValueError, "문구"):
            inspect_pages(layout(), "modern", (*self.values, "구현 담당"))

    def test_page_count_sheet_size_and_margin(self):
        for attribute, value in (("width", "612"), ("height", "792")):
            doc = layout()
            doc[1].set(attribute, value)
            with self.assertRaisesRegex(ValueError, "A4"):
                inspect_pages(doc, "modern", self.values)
        doc = layout()
        doc[1][0].set("xMin", "0")
        with self.assertRaisesRegex(ValueError, "여백"):
            inspect_pages(doc, "modern", self.values)
        doc.remove(doc[1])
        with self.assertRaisesRegex(ValueError, "2쪽"):
            inspect_pages(doc, "modern", self.values)

    def test_template_identity_and_printed_ui(self):
        with self.assertRaisesRegex(ValueError, "템플릿"):
            inspect_pages(layout(), "columns", self.values)
        doc = layout()
        doc[0][0].text = "예시대학교 http://127.0.0.1/"
        with self.assertRaisesRegex(ValueError, "머리글"):
            inspect_pages(doc, "modern", self.values)
