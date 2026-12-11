import unittest
from copy import deepcopy

from backend.mcp_contract import ToolFailure
from backend.mcp_tools import call_tool
from tests.test_builder_mcp_analysis import fact
from tests.test_mcp_form_comparison import LATENCY, TRIALS


class PatchSelectionTests(unittest.TestCase):
    def setUp(self):
        self.base = {
            "answerId": "a1",
            "questionId": "q1",
            "text": "😀  \r\n"
            + LATENCY.replace("20%", "5%")
            + "\r\n"
            + TRIALS.replace("12건", "113건"),
            "facts": [fact(LATENCY), fact(TRIALS, "f2")],
        }

    def propose(self, sel, base=None):
        return call_tool(
            "propose_verified_patches", {**(base or self.base), "selection": sel}
        )

    def pick(self, *indices):
        listed = self.propose({"mode": "candidates"})
        context = listed["selectionResult"]
        return {
            "baseDigest": context["baseDigest"],
            "contextDigest": context["contextDigest"],
            "patchIds": [listed["patches"][i]["patchId"] for i in indices],
        }

    def test_selected_copy_exactly_preserves_unselected_text_and_original(self):
        selection = self.pick(0)
        preview = self.propose({"mode": "preview", **selection})["selectionResult"]
        self.assertEqual(preview["copyText"], self.base["text"].replace("5%", "20%"))
        self.assertNotIn("receipt", preview)
        accepted = self.propose(
            {"mode": "apply", **selection, "previewDigest": preview["previewDigest"]}
        )["selectionResult"]
        self.assertEqual(accepted["copyText"], preview["copyText"])
        self.assertEqual(accepted["receipt"]["patchIds"], selection["patchIds"])

    def test_batch_and_undo_use_exact_base_and_result_coordinates(self):
        selection = self.pick(1, 0)
        preview = self.propose({"mode": "preview", **selection})["selectionResult"]
        opts = {**selection, "previewDigest": preview["previewDigest"]}
        applied = self.propose({"mode": "apply", **opts})["selectionResult"]
        expected = "😀  \r\n" + LATENCY + "\r\n" + TRIALS
        self.assertEqual(applied["copyText"], expected)
        edits = applied["receipt"]["edits"]
        self.assertEqual(
            [expected[e["resultStart"] : e["resultEnd"]] for e in edits],
            ["20%", "12건"],
        )
        self.assertEqual(
            [self.base["text"][e["start"] : e["end"]] for e in edits], ["5%", "113건"]
        )
        undo = self.propose({"mode": "undo", **opts, "currentText": expected})[
            "selectionResult"
        ]
        self.assertEqual(
            (undo["status"], undo["copyText"]), ("undone", self.base["text"])
        )
        self.assertEqual(undo["resultDigest"], undo["baseDigest"])
        edited = self.propose({"mode": "undo", **opts, "currentText": expected + " "})[
            "selectionResult"
        ]
        self.assertEqual(edited["status"], "stale")
        self.assertNotIn("copyText", edited)

    def test_invalid_or_stale_selection_is_atomic(self):
        selection = self.pick(0, 1)
        bad = "p-" + "0" * 32
        for key, value, want in [
            ("patchIds", [selection["patchIds"][0], bad], "invalid"),
            ("baseDigest", "0" * 64, "stale"),
            ("contextDigest", "0" * 32, "stale"),
        ]:
            result = self.propose({"mode": "preview", **selection, key: value})[
                "selectionResult"
            ]
            self.assertEqual(result["status"], want)
            self.assertNotIn("copyText", result)
        for key, value in [
            ("questionId", "q2"),
            ("facts", list(self.base["facts"]) + [fact("자동화", "f3")]),
            ("limit", {"maxChars": 500}),
        ]:
            result = self.propose(
                {"mode": "preview", **selection}, {**self.base, key: value}
            )["selectionResult"]
            self.assertEqual(result["status"], "stale")
        result = self.propose(
            {"mode": "preview", **selection, "postingDigest": "0" * 64}
        )["selectionResult"]
        self.assertEqual(result["status"], "stale")
        with self.assertRaises(ToolFailure):
            self.propose({"mode": "apply", **selection})

    def test_receipt_replays_candidates_and_rejects_changed_evidence(self):
        from backend.mcp_patch_selection import verify_accepted_selection
        from backend.mcp_submission_pack import _verified_patches_for

        selection = self.pick(1)
        p = self.propose({"mode": "preview", **selection})["selectionResult"]
        a = self.propose(
            {"mode": "apply", **selection, "previewDigest": p["previewDigest"]}
        )["selectionResult"]
        args = {"receipt": a["receipt"]}

        def verify(accepted, draft):
            return verify_accepted_selection(
                accepted, self.base, draft, _verified_patches_for
            )

        self.assertTrue(verify(args, a["copyText"]))
        self.assertFalse(verify(args, self.base["text"]))
        altered = deepcopy(args)
        altered["receipt"]["edits"][0]["start"] += 1
        self.assertFalse(verify(altered, a["copyText"]))
        changed = {
            **self.base,
            "facts": [dict(f, verified=False) for f in self.base["facts"]],
        }
        self.assertFalse(
            verify_accepted_selection(
                args, changed, a["copyText"], _verified_patches_for
            )
        )
