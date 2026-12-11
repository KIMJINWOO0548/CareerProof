"""Synthetic source-to-review cases for the CareerProof MCP contract."""

import hashlib
import shutil
import unittest

from backend.mcp_contract import ToolFailure, encode_result
from backend.mcp_tools import call_tool
from tests.test_builder_mcp_analysis import fact, requirement
from tests.test_builder_mcp_inputs import attachment, pdf

COUNT_SOURCE = "제가 안전 인터록 시험 12건을 수행했습니다."
COUNT_DRAFT = "제가 안전 인터록 시험 13건을 수행했습니다."
JOB_URL = "https://example.test/careers/verification"


def digest(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def revision(
    text,
    source_fact,
    job_requirement,
    *,
    before="13건",
    after="12건",
):
    start = text.index(before)
    end = start + len(before)
    return {
        "text": text[:start] + after + text[end:],
        "facts": [source_fact],
        "revision": {
            "answerId": "a1",
            "baseText": text,
            "baseDigest": digest(text),
            "requirements": [job_requirement],
            "edits": [
                {
                    "start": start,
                    "end": end,
                    "before": before,
                    "after": after,
                    "factIds": [source_fact["id"]],
                    "requirementIds": [job_requirement["id"]],
                }
            ],
        },
    }


class AdvancedRequirementCases(unittest.TestCase):
    def assert_evidence_row(self, card, source_fact):
        (evidence,) = card["evidence"]
        self.assertEqual(evidence["factId"], source_fact["id"])
        self.assertEqual(evidence["verified"], source_fact["verified"])
        self.assertEqual(
            source_fact["text"][evidence["start"] : evidence["end"]], evidence["quote"]
        )
        return evidence

    def test_korean_required_card_links_exact_confirmed_evidence(self):
        posting = call_tool(
            "import_job_posting",
            {"text": "직무: 설비 검증\n자격요건\n- 안전 인터록 시험 경험"},
        )
        source = fact("🧰 기록\r\n" + COUNT_SOURCE, "interlock") | {"page": 2}
        result = call_tool(
            "match_requirements",
            {"facts": [source], "requirements": posting["requirements"]},
        )
        (card,) = result["cards"]
        self.assertEqual(
            (card["requirementId"], card["postingQuote"], card["status"]),
            ("r1", "안전 인터록 시험 경험", "met"),
        )
        self.assertEqual(self.assert_evidence_row(card, source)["page"], 2)

    def test_english_posting_uses_korean_fact_alias(self):
        posting = call_tool(
            "import_job_posting",
            {"text": "Role: Developer\nMinimum Qualifications\n- Python"},
        )
        source = fact("제가 파이썬으로 서비스를 구현했습니다.")
        result = call_tool(
            "match_requirements",
            {"facts": [source], "requirements": posting["requirements"]},
        )
        (card,) = result["cards"]
        self.assertEqual(
            (card["role"], card["postingQuote"], card["status"]),
            ("Developer", "Python", "met"),
        )
        self.assertNotIn("page", self.assert_evidence_row(card, source))

    def test_bilingual_selection_keeps_only_role_and_explicit_common(self):
        posting = call_tool(
            "import_job_posting",
            {
                "html": (
                    "<h1>서비스 채용</h1><h2>Backend</h2>"
                    "<h3>자격요건 / Required Skills</h3><p>Python 개발</p>"
                    "<h2>Frontend</h2><h3>Required Skills</h3><p>React 개발</p>"
                    "<h2>전 직무 공통 자격요건</h2><p>학사 학위</p>"
                )
            },
        )
        result = call_tool(
            "match_requirements",
            {
                "facts": [fact("제가 Python과 React를 사용해 기능을 구현했습니다.")],
                "requirements": posting["requirements"],
                "selectedRole": "Backend",
            },
        )
        self.assertEqual(
            {card["postingQuote"] for card in result["cards"]},
            {"Python 개발", "학사 학위"},
        )
        self.assertNotIn("r2", {card["requirementId"] for card in result["cards"]})

    def test_bilingual_preferred_heading_keeps_category(self):
        posting = call_tool(
            "import_job_posting",
            {"text": "Role: Backend\nPreferred Skills (우대사항)\n- Docker"},
        )
        result = call_tool(
            "match_requirements",
            {
                "facts": [fact("제가 도커로 서비스를 운영했습니다.")],
                "requirements": posting["requirements"],
            },
        )
        (card,) = result["cards"]
        self.assertEqual(
            (card["category"], card["postingQuote"], card["status"]),
            ("preferred", "Docker", "met"),
        )

    def test_unverified_candidate_retains_status_and_exact_quote(self):
        source = fact("제가 Python을 사용해 서비스를 구현했습니다.", verified=False)
        result = call_tool(
            "match_requirements",
            {"facts": [source], "requirements": [requirement("Python")]},
        )
        (card,) = result["cards"]
        self.assertEqual(card["status"], "partial")
        self.assertFalse(self.assert_evidence_row(card, source)["verified"])
        self.assertTrue(card["question"])

    def test_url_fallback_retains_origin_and_exact_posting_quote(self):
        with self.assertRaises(ToolFailure) as missing:
            call_tool("import_job_posting", {"url": JOB_URL})
        self.assertEqual(missing.exception.code, "SNAPSHOT_REQUIRED")
        posting = call_tool(
            "import_job_posting",
            {
                "url": JOB_URL,
                "text": "Requirements\n- Python\n\n지원 안내\n- 링크에서 접수",
            },
        )
        self.assertEqual(posting["sourceUrl"], JOB_URL)
        result = call_tool(
            "match_requirements",
            {
                "facts": [fact("제가 Python을 개발했습니다.")],
                "requirements": posting["requirements"],
            },
        )
        self.assertEqual([card["postingQuote"] for card in result["cards"]], ["Python"])

    @unittest.skipUnless(
        shutil.which("pdfinfo") and shutil.which("pdftotext"), "Poppler unavailable"
    )
    def test_pdf_fallback_and_text_produce_equal_requirement_cards(self):
        posting = "Role: Backend\nRequired Skills\n- Python"
        inputs = [
            {"url": JOB_URL, "text": posting},
            {"url": JOB_URL, **attachment("job.pdf", pdf([posting]))},
        ]
        results = []
        for arguments in inputs:
            snapshot = call_tool("import_job_posting", arguments)
            result = call_tool(
                "match_requirements",
                {
                    "facts": [fact("제가 Python으로 분석 도구를 구현했습니다.")],
                    "requirements": snapshot["requirements"],
                },
            )
            self.assertTrue(result["cards"])
            results.append(encode_result(result))
        self.assertEqual(results[0], results[1])


class AdvancedRevisionCases(unittest.TestCase):
    def test_digest_is_for_exact_unmodified_text(self):
        original = "첫 줄 🙂\r\n두 번째 줄"
        result = call_tool("style_check", {"text": original})
        self.assertEqual(result["draftDigest"].replace("-", ""), digest(original))
        self.assertNotIn("revisionCheck", result)
        self.assertNotEqual(
            result["draftDigest"].replace("-", ""),
            digest(original.replace("\r\n", "\n")),
        )

    def test_count_revision_replays_full_candidate_canonically(self):
        source = fact(COUNT_SOURCE, "verified-count") | {"page": 2}
        arguments = revision(
            "🙂 첫 문장\r\n" + COUNT_DRAFT, source, requirement("시험")
        )
        responses = [call_tool("style_check", arguments) for _ in range(3)]
        result = responses[0]
        self.assertEqual(result["revisionCheck"]["status"], "checked")
        (edit,) = result["revisionCheck"]["edits"]
        self.assertEqual(edit["status"], "numeric_verified")
        self.assertEqual(edit["factIds"], ["verified-count"])
        self.assertEqual(
            arguments["revision"]["baseText"][edit["start"] : edit["end"]], "13건"
        )
        self.assertEqual(result["numericEvidence"]["status"], "matched")
        self.assertEqual(len({encode_result(item) for item in responses}), 1)

    def test_dated_source_cannot_anchor_undated_count_replacement(self):
        source = fact(COUNT_SOURCE) | {"period": "2025"}
        arguments = revision(COUNT_DRAFT, source, requirement("시험"))
        result = call_tool("style_check", arguments)
        self.assertEqual(result["revisionCheck"]["status"], "review_required")
        self.assertEqual(
            result["revisionCheck"]["edits"][0]["status"], "review_required"
        )

    def test_posting_only_skill_cannot_certify_an_after(self):
        source = fact("제가 Linux 운영을 담당했습니다.")
        before = "제가 기록을 정리했습니다."
        after = "제가 Kubernetes 운영을 담당했습니다."
        arguments = revision(
            before, source, requirement("Kubernetes"), before=before, after=after
        )
        result = call_tool("style_check", arguments)
        self.assertEqual(result["revisionCheck"]["status"], "review_required")

    def test_modified_after_text_cannot_reuse_verified_count_patch(self):
        arguments = revision(COUNT_DRAFT, fact(COUNT_SOURCE), requirement("시험"))
        arguments["text"] += " 그리고 Kubernetes 운영도 담당했습니다."
        result = call_tool("style_check", arguments)
        self.assertNotEqual(result["revisionCheck"]["status"], "checked")
        self.assertFalse(
            any(
                edit["status"] in {"numeric_verified", "source_quote"}
                for edit in result["revisionCheck"]["edits"]
            )
        )
