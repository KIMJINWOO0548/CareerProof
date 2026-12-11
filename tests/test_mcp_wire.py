import re
import unittest
from hashlib import sha256

from backend.mcp_contract import encode_result
from backend.mcp_tools import call_tool
from backend.mcp_wire import canonical_references, public_reference
from tests.test_mcp_form_comparison import (
    LATENCY,
    TRIALS,
    compare_arguments,
    form_fixture,
)


class WireRepresentationTests(unittest.TestCase):
    def test_all_registered_tool_results_have_bounded_alphanumeric_runs(self):
        from backend.mcp_contract import PUBLIC_TOOLS

        results = {}

        def checked(name, arguments):
            result = call_tool(name, arguments)
            results[name] = result
            return result

        def inspect(value):
            if isinstance(value, str):
                self.assertNotRegex(value, r"[A-Za-z0-9/]{60,}")
            elif isinstance(value, dict):
                for key, child in value.items():
                    inspect(key)
                    inspect(child)
            elif isinstance(value, list):
                for item in value:
                    inspect(item)

        arguments, _ = form_fixture(checked)
        facts = arguments["application"]["facts"]
        checked(
            "match_requirements",
            {"facts": facts, "requirements": arguments["requirements"]},
        )
        reviewed = checked("committee_review", arguments)
        draft = LATENCY.replace("20%", "25%")
        checked("style_check", {"text": draft, "facts": facts})
        checked(
            "propose_verified_patches",
            {"answerId": "a1", "text": draft, "facts": facts},
        )
        checked(
            "export_submission_pack",
            {
                "postingTitle": "시스템 검증",
                "companyName": arguments["organization"],
                "selectedRole": arguments["application"]["selectedRole"],
                "answers": arguments["answers"],
                "submission": reviewed["submission"],
                "defenseQuestions": reviewed.get("defenseQuestions", []),
                "facts": facts,
            },
        )
        self.assertEqual(set(results), {item["name"] for item in PUBLIC_TOOLS})
        for name, result in results.items():
            with self.subTest(name=name):
                inspect(result)

    def test_digest_keeps_all_bits_and_source_text_keeps_original_coordinates(self):
        original = "검증 결과 " + "A" * 100
        result = call_tool("style_check", {"text": original})
        digest = sha256(original.encode()).hexdigest()
        self.assertEqual(result["draftDigest"], digest[:32] + "-" + digest[32:])
        self.assertNotRegex(encode_result(result).decode(), r"[A-Za-z0-9/]{60,}")

    def test_previous_and_segmented_form_references_can_be_mixed(self):
        arguments, keep = form_fixture()
        registration = call_tool(
            "committee_review",
            {**arguments, "formCheck": {"mode": "baseline", "keep": keep}},
        )["formComparison"]
        comparison = compare_arguments(
            arguments, keep, registration, {"q1": LATENCY, "q2": TRIALS}
        )
        # Older clients cached the same full digest in a single 64-hex run.
        comparison["formCheck"]["selectionDigest"] = registration[
            "selectionDigest"
        ].replace("-", "")
        fact = comparison["application"]["facts"][0]
        fact["id"] = re.sub(r"([0-9a-f]{32})-([0-9a-f]{32})", r"\1\2", fact["id"])
        result = call_tool("committee_review", comparison)
        self.assertEqual(result["formComparison"]["status"], "identical")
        self.assertNotRegex(encode_result(result).decode(), r"[A-Za-z0-9/]{60,}")

    def test_displayed_opaque_text_marks_projection_and_keeps_references(self):
        original = "Python 개발 " + "A/" * 60
        result = call_tool(
            "extract_resume_evidence", {"text": "프로젝트\n- " + original}
        )
        fact = result["facts"][0]
        self.assertRegex(fact["id"], r"^f-[a-f0-9]{32}-[a-f0-9]{32}-1$")
        self.assertIn(
            "/facts/0/text", [item["path"] for item in result["projectedFields"]]
        )
        self.assertNotRegex(encode_result(result).decode(), r"[A-Za-z0-9/]{60,}")

    def test_external_ids_keep_legacy_identity_without_punctuation_collisions(self):
        for size in (60, 65, 98, 99, 100):
            original = "Z" * size
            wire = public_reference("answerId", original)
            self.assertNotRegex(wire, r"[A-Za-z0-9/]{60,}")
            self.assertGreater(len(wire), 100)
            self.assertEqual(canonical_references(wire, "answerId"), original)
        for original in ("ref.65.short", "a" * 32 + "-" + "a" * 32, "X" * 65 + "~"):
            self.assertEqual(
                canonical_references(
                    public_reference("answerId", original), "answerId"
                ),
                original,
            )
