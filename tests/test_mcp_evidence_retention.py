import unittest

from backend.style_rules import style_check
from tests.test_builder_mcp_analysis import fact
from tests.test_mcp_revisions import SOURCE, digest, replacement, revision_args

INTRO = "저는 이 프로젝트에서 아래와 같은 순서로 작업을 진행했습니다.\n"
ACTION = "제가 점검 보고서를 작성했습니다."


def compress(base, before, after="", *, facts=None, limits=None):
    edit = replacement(base, before, after, fact_ids=())
    arguments = revision_args(
        base, base[: edit["start"]] + after + base[edit["end"] :], [edit], facts=facts
    )
    if limits is not None:
        arguments["limits"] = limits
    return arguments


class EvidenceRetentionTests(unittest.TestCase):
    def test_retains_confirmed_numeric_and_action_when_trimming_unlinked_intro(self):
        arguments = compress(
            INTRO + SOURCE + "\n" + ACTION,
            INTRO,
            facts=[fact(SOURCE), fact(ACTION, "f2")],
        )
        result = style_check(arguments)
        check = result["revisionCheck"]
        self.assertEqual(check["status"], "review_required")
        self.assertEqual(check["evidenceRetention"]["status"], "retained")
        self.assertEqual(check["evidenceRetention"]["evaluatedCount"], 2)
        self.assertEqual(check["lostEvidence"], [])
        self.assertEqual(result["lengthPlan"]["revisionDelta"]["chars"], -len(INTRO))

    def test_returns_lost_numeric_source_span_in_original_unicode_coordinates(self):
        claim = "１２건"
        base = "🙂 작업 이력입니다.\r\n" + SOURCE.replace("12건", claim)
        check = style_check(compress(base, claim))["revisionCheck"]
        self.assertEqual(check["evidenceRetention"]["status"], "lost")
        (item,) = check["lostEvidence"]
        self.assertEqual((item["kind"], item["factId"]), ("numeric", "f1"))
        self.assertEqual(item["code"], "NUMERIC_EVIDENCE_LOST")
        self.assertEqual(base[item["baseStart"] : item["baseEnd"]], claim)
        self.assertEqual(item["quote"], claim)

    def test_retains_only_same_context_for_same_count(self):
        other = "제가 센서 교정 시험 12건을 수행했습니다."
        base = SOURCE + "\n" + other
        arguments = compress(
            base, SOURCE + "\n", facts=[fact(SOURCE), fact(other, "f2")]
        )
        check = style_check(arguments)["revisionCheck"]
        self.assertEqual(check["evidenceRetention"]["status"], "lost")
        self.assertEqual([item["factId"] for item in check["lostEvidence"]], ["f1"])

    def test_other_unit_or_explicit_period_cannot_keep_the_old_count(self):
        base = INTRO + "2024년 실적\n" + SOURCE
        dated_fact = fact("2024년 실적\n" + SOURCE)
        for before, after in (("12건", "12회"), ("2024년", "2025년")):
            with self.subTest(after=after):
                edits = [
                    replacement(base, item, value, fact_ids=())
                    for item, value in ((INTRO, ""), (before, after))
                ]
                candidate = base.removeprefix(INTRO).replace(before, after)
                check = style_check(
                    revision_args(base, candidate, edits, facts=[dated_fact])
                )["revisionCheck"]
                self.assertEqual(check["evidenceRetention"]["status"], "lost")
                self.assertEqual(
                    [item["quote"] for item in check["lostEvidence"]], ["12건"]
                )

    def test_lost_action_and_ambiguous_action_are_distinct(self):
        base = ACTION + "\n확인했습니다."
        for after, expected in (
            ("", "lost"),
            ("제가 점검 보고서를 썼습니다.", "review_required"),
        ):
            with self.subTest(after=after):
                check = style_check(
                    compress(base, ACTION, after, facts=[fact(ACTION)])
                )["revisionCheck"]
                self.assertEqual(check["evidenceRetention"]["status"], expected)
                if expected == "lost":
                    (item,) = check["lostEvidence"]
                    self.assertEqual(item["code"], "ACTION_EVIDENCE_LOST")
                    self.assertEqual(base[item["baseStart"] : item["baseEnd"]], ACTION)
                else:
                    self.assertEqual(check["lostEvidence"], [])
                    self.assertEqual(check["evidenceRetention"]["unresolvedCount"], 1)

    def test_incomplete_evaluation_never_confirms_full_retention(self):
        proof = "\n".join(
            f"제가 점검 보고서 {index}번을 작성했습니다." for index in range(41)
        )
        arguments = compress(INTRO + proof, INTRO, facts=[fact(proof)])
        check = style_check(arguments)["revisionCheck"]
        self.assertEqual(
            check["evidenceRetention"],
            {
                "status": "review_required",
                "evaluatedCount": 40,
                "unresolvedCount": 0,
                "truncated": True,
            },
        )
        self.assertEqual(check["lostEvidence"], [])

    def test_stale_unconfirmed_or_unencodable_comparison_reports_no_retention(self):
        for kind in ("stale", "unconfirmed", "unencodable"):
            with self.subTest(kind=kind):
                facts = [fact(SOURCE, verified=kind != "unconfirmed")]
                prefix = INTRO if kind != "unencodable" else "🙂 " + INTRO
                limits = (
                    {"maxBytes": 200, "byteEncoding": "cp949"}
                    if kind == "unencodable"
                    else None
                )
                arguments = compress(
                    prefix + SOURCE, prefix, facts=facts, limits=limits
                )
                if kind == "stale":
                    arguments["revision"]["baseDigest"] = digest(SOURCE)
                result = style_check(arguments)
                self.assertEqual(
                    result["revisionCheck"]["evidenceRetention"]["status"],
                    "not_evaluated",
                )
                self.assertEqual(result["revisionCheck"]["lostEvidence"], [])
                if kind == "unencodable":
                    delta = result["lengthPlan"]["revisionDelta"]
                    self.assertEqual(delta["primaryUnit"], "bytes")
                    self.assertEqual(delta["status"], "unknown")
                    self.assertIsNone(delta["bytes"])
                    self.assertLess(delta["chars"], 0)
