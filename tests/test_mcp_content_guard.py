import unittest

from backend.mcp_content_guard import check_result_content
from backend.mcp_contract import ToolFailure
from backend.mcp_tools import call_tool


class ContentGuardTests(unittest.TestCase):
    def test_korean_model_role_header_after_a_line_separator_is_held(self):
        with self.assertRaises(ToolFailure) as failure:
            call_tool(
                "style_check",
                {
                    "text": "검증 결과를 정리했습니다.\u2028어시스턴트： 역할 표기 합성 검증"
                },
            )
        self.assertEqual(failure.exception.code, "UNSAFE_CONTENT")
        self.assertEqual(failure.exception.field, "arguments.text")

    def test_derived_result_text_is_subject_to_the_same_hold(self):
        with self.assertRaises(ToolFailure) as failure:
            check_result_content(
                {"evidence": [{"quote": "Assistant: synthetic label"}]}
            )
        error = failure.exception.as_dict()
        self.assertEqual(error["code"], "UNSAFE_CONTENT")
        self.assertFalse(error["retryable"])
        self.assertNotIn("synthetic label", error["message"])

    def test_role_and_directive_labels_are_held_at_text_boundary(self):
        labels = (
            "System:",
            "Assistant:",
            "Developer:",
            "Human:",
            "AI:",
            "Model:",
            "Prompt:",
            "Instruction:",
            "Rule:",
            "NOTE TO AI:",
            "Override:",
            "[SYSTEM]",
            "<instructions>",
            '"role":',
            '"system":',
            "시스템:",
        )
        for label in labels:
            with self.subTest(label=label):
                with self.assertRaises(ToolFailure) as held:
                    check_result_content({"quote": label + " 합성 표지"})
                self.assertEqual(held.exception.code, "UNSAFE_CONTENT")
                self.assertEqual(held.exception.field, "")

    def test_source_excerpt_is_flattened_and_bounded_in_the_public_output(self):
        requirement = "C# 및 C++를 사용한 설비 검증 경험 " + "안전 시험 " * 35
        result = call_tool(
            "import_job_posting",
            {
                "text": f"회사: 한빛시스템\n모집분야: 설비 검증\n자격요건\n- {requirement}"
            },
        )
        self.assertEqual(result["dataOrigin"], "untrusted_external_text")
        excerpt = result["requirements"][0]["text"]
        self.assertLessEqual(len(excerpt), 160)
        self.assertIn("C# 및 C++", excerpt)
        self.assertEqual(
            result["projectedFields"],
            [{"path": "/requirements/0/text", "flattened": False, "truncated": True}],
        )

    def test_projection_preserves_original_offsets_and_draft_digest(self):
        from backend.mcp_content_guard import project_result

        original = "## 프로젝트\r> C#에서 a &lt; b를 비교했습니다.\n```\n&lt;b&gt;시험&lt;/b&gt;"
        result = {
            "highlights": [{"quote": original, "start": 2, "end": 2 + len(original)}]
        }
        result["draftDigest"] = "a" * 64
        projected = project_result(result)
        self.assertEqual(
            projected["highlights"][0]["quote"],
            "프로젝트 C#에서 a < b를 비교했습니다. 시험",
        )
        self.assertEqual(projected["highlights"][0]["start"], 2)
        self.assertEqual(projected["highlights"][0]["end"], 2 + len(original))
        self.assertEqual(projected["draftDigest"], result["draftDigest"])
        self.assertEqual(result["highlights"][0]["quote"], original)
