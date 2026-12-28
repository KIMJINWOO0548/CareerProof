import json
import subprocess
import unittest
from unittest.mock import patch

from scripts import careerproof_mcp as bridge


class ProofContractsTest(unittest.TestCase):
    def test_review_requirement_cannot_cite_an_unselected_fact(self):
        text = "SQL로 보고서를 개발했습니다."
        args = {
            "question": "직무 경험을 설명하세요.",
            "limit": 500,
            "text": text,
            "posting": "자격요건\nSQL 개발 경험",
            "facts": [{"id": "a", "text": text, "verified": True}],
            "selectedIds": ["a"],
        }
        result = bridge.call("review_draft", args, 1)
        self.assertFalse(result["isError"])
        reply = result["structuredContent"]
        row = reply["requirements"][0]
        self.assertEqual(row["factIds"], ["a"])
        row["factIds"] = ["outside"]
        with patch("scripts.proof_tools.subprocess.run") as run:
            run.return_value.stdout = json.dumps(reply).encode()
            result = bridge.call("review_draft", args, 1)
        self.assertTrue(result["isError"])
        self.assertNotIn("structuredContent", result)

    def test_brief_cannot_add_an_unsupplied_link_or_verification_date(self):
        args = {
            "company": "가상기업",
            "role": "개발자",
            "posting": "자격요건",
            "source": "",
            "checkedOn": "",
            "facts": [],
            "selectedIds": [],
        }
        item = {
            "kind": "company",
            "text": "가상기업",
            "source": "",
            "checkedOn": "",
            "factIds": [],
        }
        for field in ({"source": "https://example.test/"}, {"checkedOn": "2025-01-02"}):
            with patch("scripts.proof_tools.subprocess.run") as run:
                run.return_value.stdout = json.dumps(
                    {"items": [{**item, **field}]}
                ).encode()
                result = bridge.call("company_brief", args, 1)
            self.assertTrue(result["isError"])
            self.assertNotIn("structuredContent", result)

    def test_attaching_a_selected_id_does_not_make_a_new_number_supported(self):
        args = {
            "question": "경험을 작성하세요.",
            "limit": 500,
            "facts": [{"id": "a", "text": "Python 개발", "verified": True}],
            "selectedIds": ["a"],
        }
        forged = {
            "text": "Python 개발로 비용을 99% 절감했습니다.",
            "sentences": [
                {"text": "Python 개발로 비용을 99% 절감했습니다.", "factIds": ["a"]}
            ],
            "warnings": [],
        }
        with patch("scripts.proof_tools.subprocess.run") as run:
            run.return_value.stdout = json.dumps(forged).encode()
            result = bridge.call("generate_draft", args, 1)
        self.assertTrue(result["isError"])
        self.assertNotIn("99%", str(result))

    def test_nonempty_draft_cannot_be_returned_without_sentence_links(self):
        args = {
            "question": "경험을 작성하세요.",
            "limit": 500,
            "facts": [{"id": "a", "text": "Python 개발", "verified": True}],
            "selectedIds": ["a"],
        }
        with patch("scripts.proof_tools.subprocess.run") as run:
            run.return_value.stdout = b'{"text":"secret","sentences":[],"warnings":[]}'
            result = bridge.call("generate_draft", args, 1)
        self.assertTrue(result["isError"])
        self.assertNotIn("secret", str(result))

    def test_only_selected_facts_reach_worker_and_unselected_response_is_rejected(self):
        args = {
            "question": "지원 동기를 작성하세요.",
            "limit": 500,
            "facts": [
                {"id": "a", "text": "Python 개발", "verified": True},
                {"id": "b", "text": "secret", "verified": True},
            ],
            "selectedIds": ["a"],
        }
        forged = {
            "text": "secret",
            "sentences": [{"text": "secret", "factIds": ["b"]}],
            "warnings": [],
        }
        with patch("scripts.proof_tools.subprocess.run") as run:
            run.return_value.stdout = json.dumps(forged).encode()
            result = bridge.call("generate_draft", args, 1)
        self.assertNotIn(b"secret", run.call_args.kwargs["input"])
        self.assertTrue(result["isError"])
        self.assertNotIn("secret", str(result))

    def test_node_22_12_uses_legacy_permission_flag_when_stable_flag_unknown(self):
        with patch("scripts.proof_tools.subprocess.run") as run:
            run.side_effect = [
                subprocess.CalledProcessError(9, ["node", "--permission"]),
                subprocess.CompletedProcess(
                    [], 0, stdout=b'{"questions":[],"requirements":[]}'
                ),
            ]
            result = bridge.call("parse_posting", {"text": "posting"}, 1)
        self.assertFalse(result["isError"])
        first, second = run.call_args_list
        self.assertIn("--permission", first.args[0])
        self.assertIn("--experimental-permission", second.args[0])
        self.assertEqual(first.args[0][2:], second.args[0][2:])

    def test_unexpected_properties_and_invalid_nested_types_fail_closed(self):
        bad_requirement = {"text": "secret", "level": "ignored"}
        bad_question = {"title": "secret", "limit": True}
        for output in (
            {"requirements": [], "questions": [], "trace": "secret"},
            {"requirements": [bad_requirement], "questions": []},
            {"requirements": [], "questions": [bad_question]},
        ):
            with patch("scripts.proof_tools.subprocess.run") as run:
                run.return_value.stdout = json.dumps(output).encode()
                result = bridge.call("parse_posting", {"text": "secret"}, 1)
                self.assertTrue(result["isError"])
                self.assertNotIn("structuredContent", result)
                self.assertNotIn("secret", str(result))

    def test_no_credentials_and_no_input_in_node_command_or_failure(self):
        with (
            patch.dict(
                "os.environ", {"NODE_OPTIONS": "secret", "CREDENTIAL": "secret"}
            ),
            patch("scripts.proof_tools.subprocess.run") as run,
        ):
            run.side_effect = subprocess.TimeoutExpired("secret", 12)
            result = bridge.call("parse_posting", {"text": "secret"}, 1)
        self.assertTrue(result["isError"])
        self.assertNotIn("secret", str(result))
        argv = run.call_args.args[0]
        options = run.call_args.kwargs
        self.assertNotIn("secret", str(argv))
        self.assertNotIn("secret", str(options["env"]))
        self.assertEqual(json.loads(options["input"])["args"], {"text": "secret"})
        self.assertIn("--permission", argv)
        self.assertNotIn("--allow-net", argv)
        self.assertGreater(options["timeout"], 0)
