import hashlib
import unittest

from backend.mcp_contract import ToolFailure
from backend.style_rules import style_check
from tests.test_builder_mcp_analysis import fact, requirement

SOURCE = "제가 안전 인터록 시험 12건을 수행했습니다."
ORIGINAL = SOURCE.replace("12건", "13건")


def digest(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def replacement(base, before, after, *, fact_ids=("f1",), requirement_ids=("r7",)):
    start = base.index(before)
    return {
        "start": start,
        "end": start + len(before),
        "before": before,
        "after": after,
        "factIds": list(fact_ids),
        "requirementIds": list(requirement_ids),
    }


def revision_args(base, candidate, edits, *, facts=None):
    return {
        "text": candidate,
        "facts": [fact(SOURCE)] if facts is None else facts,
        "revision": {
            "answerId": "a1",
            "baseText": base,
            "baseDigest": digest(base),
            "requirements": [requirement("안전 인터록 시험 경험")],
            "edits": edits,
        },
    }


class RevisionTests(unittest.TestCase):
    def test_digest_preserves_original_utf8_text(self):
        original = "🙂 첫 줄입니다.\r\nCafe\u0301 및 전각 １입니다."
        self.assertEqual(
            style_check({"text": original})["draftDigest"], digest(original)
        )
        self.assertNotIn("revisionCheck", style_check({"text": original}))

    def test_numeric_revision_verifies_exact_unicode_span(self):
        base = "🙂 초안입니다.\r\n" + ORIGINAL.replace("13건", "１３건")
        edit = replacement(base, "１３건", "12건")
        candidate = base.replace("１３건", "12건")
        result = style_check(revision_args(base, candidate, [edit]))
        self.assertEqual(result["draftDigest"], digest(candidate))
        check = result["revisionCheck"]
        self.assertEqual(
            {key: check[key] for key in ("answerId", "status", "edits")},
            {
                "answerId": "a1",
                "status": "checked",
                "edits": [
                    {
                        "start": edit["start"],
                        "end": edit["end"],
                        "status": "numeric_verified",
                        "code": None,
                        "factIds": ["f1"],
                        "requirementIds": ["r7"],
                    }
                ],
            },
        )
        self.assertEqual(check["evidenceRetention"]["status"], "not_evaluated")
        self.assertEqual(check["lostEvidence"], [])

    def test_a_stale_or_misrecomposed_draft_never_verifies_an_edit(self):
        edit = replacement(ORIGINAL, "13건", "12건")
        for field, value, code in (
            ("baseDigest", digest("이전 초안입니다."), "BASE_DIGEST_MISMATCH"),
            ("before", "14건", "BEFORE_MISMATCH"),
            ("text", SOURCE + " 그 밖의 작업도 수행했습니다.", "CANDIDATE_MISMATCH"),
        ):
            with self.subTest(field=field):
                arguments = revision_args(ORIGINAL, SOURCE, [dict(edit)])
                if field == "baseDigest":
                    arguments["revision"][field] = value
                elif field == "before":
                    arguments["revision"]["edits"][0][field] = value
                else:
                    arguments[field] = value
                check = style_check(arguments)["revisionCheck"]
                self.assertEqual(check["status"], "stale")
                self.assertEqual(check["edits"][0]["status"], "review_required")
                self.assertEqual(check["edits"][0]["code"], code)

    def test_a_larger_edit_cannot_inherit_numeric_proof(self):
        after = "12건을 수행하고 완벽하게 문제를 해결"
        edit = replacement(ORIGINAL, "13건을 수행", after)
        candidate = ORIGINAL.replace(edit["before"], after)
        check = style_check(revision_args(ORIGINAL, candidate, [edit]))["revisionCheck"]
        self.assertEqual(check["status"], "review_required")
        self.assertEqual(check["edits"][0]["code"], "CLAIM_REVIEW_REQUIRED")

    def test_conflicting_facts_are_considered_even_when_uncited(self):
        facts = [fact(SOURCE), fact(SOURCE.replace("12건", "11건"), "f2")]
        edit = replacement(ORIGINAL, "13건", "12건")
        check = style_check(revision_args(ORIGINAL, SOURCE, [edit], facts=facts))[
            "revisionCheck"
        ]
        self.assertEqual(check["status"], "review_required")
        self.assertEqual(check["edits"][0]["code"], "CLAIM_REVIEW_REQUIRED")

    def test_companion_scope_edit_invalidates_numeric_proof(self):
        edits = [
            replacement(ORIGINAL, "13건", "12건"),
            replacement(ORIGINAL, "안전 인터록", "화재 감지"),
        ]
        candidate = SOURCE.replace("안전 인터록", "화재 감지")
        check = style_check(revision_args(ORIGINAL, candidate, edits))["revisionCheck"]
        self.assertEqual(check["status"], "review_required")
        self.assertEqual(
            [(edit["start"], edit["status"]) for edit in check["edits"]],
            [(edit["start"], "review_required") for edit in reversed(edits)],
        )

    def test_period_conflict_keeps_replacement_under_review(self):
        prefix = "2025년 실적\n"
        base = prefix + ORIGINAL
        candidate = prefix + SOURCE
        dated = fact("2024년 실적\n" + SOURCE)
        edit = replacement(base, "13건", "12건")
        check = style_check(revision_args(base, candidate, [edit], facts=[dated]))[
            "revisionCheck"
        ]
        self.assertEqual(check["status"], "review_required")
        self.assertEqual(check["edits"][0]["code"], "CLAIM_REVIEW_REQUIRED")

    def test_exact_confirmed_fact_is_a_distinct_whole_sentence_quote(self):
        base = "검증을 맡았습니다."
        edit = replacement(base, base, SOURCE)
        check = style_check(revision_args(base, SOURCE, [edit]))["revisionCheck"]
        self.assertEqual(check["status"], "checked")
        self.assertEqual(check["edits"][0]["status"], "source_quote")

    def test_whole_source_quote_cannot_mask_a_conflicting_number(self):
        base = "검증을 맡았습니다."
        edit = replacement(base, base, SOURCE)
        facts = [fact(SOURCE), fact(SOURCE.replace("12건", "13건"), "f2")]
        result = style_check(revision_args(base, SOURCE, [edit], facts=facts))
        self.assertEqual(result["numericEvidence"]["status"], "review_required")
        check = result["revisionCheck"]
        self.assertEqual(check["status"], "review_required")
        self.assertEqual(check["edits"][0]["code"], "CLAIM_REVIEW_REQUIRED")

    def test_noop_edit_is_invalid_after_stale_checks(self):
        edit = replacement(SOURCE, SOURCE, SOURCE)
        arguments = revision_args(SOURCE, SOURCE, [edit])
        with self.assertRaises(ToolFailure) as raised:
            style_check(arguments)
        self.assertEqual(raised.exception.code, "INVALID_ARGUMENT")
        self.assertEqual(raised.exception.field, "arguments.revision.edits[0].after")

        arguments["revision"]["baseDigest"] = digest(ORIGINAL)
        check = style_check(arguments)["revisionCheck"]
        self.assertEqual(check["status"], "stale")
        self.assertEqual(check["edits"][0]["code"], "BASE_DIGEST_MISMATCH")

    def test_source_quote_embedded_in_another_sentence_needs_review(self):
        base = "동료가 기존 작업을 했습니다."
        edit = replacement(base, "기존 작업을 했습니다.", SOURCE)
        candidate = "동료가 " + SOURCE
        check = style_check(revision_args(base, candidate, [edit]))["revisionCheck"]
        self.assertEqual(check["status"], "review_required")
        self.assertEqual(check["edits"][0]["code"], "CLAIM_REVIEW_REQUIRED")

    def test_unconfirmed_or_unrelated_fact_does_not_support_a_numeric_edit(self):
        for facts, refs in (
            ([fact(SOURCE, verified=False)], ["f1"]),
            ([fact(SOURCE)], []),
            ([fact(SOURCE), fact("보고서를 전달했습니다.", "f2")], ["f2"]),
        ):
            with self.subTest(facts=facts, refs=refs):
                edit = replacement(ORIGINAL, "13건", "12건", fact_ids=refs)
                check = style_check(
                    revision_args(ORIGINAL, SOURCE, [edit], facts=facts)
                )["revisionCheck"]
                self.assertEqual(check["status"], "review_required")
                self.assertEqual(check["edits"][0]["status"], "review_required")

    def test_invalid_ranges_duplicate_and_dangling_ids_are_input_errors(self):
        edit = replacement(ORIGINAL, "13건", "12건")
        for edits in (
            [edit | {"end": len(ORIGINAL) + 1}],
            [edit | {"start": edit["end"] + 1}],
            [edit, edit | {"start": edit["start"] + 1}],
            [edit | {"factIds": ["f1", "f1"]}],
            [edit | {"factIds": ["missing"]}],
            [edit | {"requirementIds": ["missing"]}],
        ):
            with self.subTest(edits=edits), self.assertRaises(ToolFailure) as raised:
                style_check(revision_args(ORIGINAL, SOURCE, edits))
            self.assertEqual(raised.exception.code, "INVALID_ARGUMENT")

    def test_requirements_for_different_roles_are_input_errors(self):
        edit = replacement(ORIGINAL, "13건", "12건")
        arguments = revision_args(ORIGINAL, SOURCE, [edit])
        arguments["revision"]["requirements"].append(
            requirement("보안 운영 경험", "r9") | {"role": "보안 담당자"}
        )
        with self.assertRaises(ToolFailure) as raised:
            style_check(arguments)
        self.assertEqual(raised.exception.code, "INVALID_ARGUMENT")
