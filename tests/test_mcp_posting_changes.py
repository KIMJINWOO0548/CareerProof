"""Public regression for opt-in comparison of two posting snapshots."""

import unittest

from backend.mcp_contract import ToolFailure
from backend.mcp_tools import call_tool


def posting(*prompts, number="", role="시스템 검증"):
    return "\n".join(
        [
            "회사: 새빛기술",
            *([f"공고번호: {number}"] if number else []),
            f"모집분야: {role}",
            "자격요건",
            "- 시스템 검증 경험",
            "자기소개서 문항",
            *(f"{n}. 필수: {prompt}" for n, prompt in enumerate(prompts, 1)),
        ]
    )


PERFORMANCE = "성과를 설명하세요. (800자 이내, 공백 포함)"
TRIAL = "시험 경험을 설명하세요. (500자 이내, 공백 포함)"
CHALLENGE = "도전 경험을 설명하세요. (300자 이내, 공백 포함)"
OLD = posting(PERFORMANCE, TRIAL)
NEW = posting(CHALLENGE, PERFORMANCE.replace("800", "600"), TRIAL)
ANSWERS = [
    {"id": "a1", "questionId": "q1", "text": "가" * 690},
    {"id": "a2", "questionId": "q2", "text": "시험 단계를 설명합니다."},
]


def compare(old=OLD, new=NEW, **options):
    return call_tool(
        "import_job_posting",
        {"text": new, "comparison": {"previousText": old, **options}},
    )["postingChanges"]


def confirmation(preview, *pairs):
    return {
        "previousDigest": preview["previousDigest"],
        "currentDigest": preview["currentDigest"],
        "previewDigest": preview["previewDigest"],
        "pairs": [{"oldId": old, "newId": new} for old, new in pairs],
    }


class PostingChangeTests(unittest.TestCase):
    def test_added_moved_shorter_and_user_selected_subset(self):
        result = compare(previousAnswers=ANSWERS)
        self.assertEqual(result["identity"], "confirmation_needed")
        self.assertEqual(result["answerLinks"], [])
        added, shorter, moved = result["items"]
        self.assertEqual((added["newId"], added["changes"]), ("q1", ["added"]))
        self.assertEqual(
            (moved["oldId"], moved["newId"], moved["changes"]), ("q2", "q3", ["moved"])
        )
        self.assertEqual((shorter["oldId"], shorter["newId"]), ("q1", "q2"))
        self.assertEqual(shorter["changes"], ["moved", "limit_changed"])
        self.assertEqual((shorter["oldMaxChars"], shorter["newMaxChars"]), (800, 600))
        self.assertEqual(shorter["excessChars"], 90)
        for key, text in (("oldRef", OLD), ("newRef", NEW)):
            ref = shorter[key]
            self.assertIn("성과를 설명하세요", text[ref["start"] : ref["end"]])
        selected = compare(
            previousAnswers=ANSWERS,
            samePostingConfirmed=True,
            confirmation=confirmation(result, ("q2", "q3")),
        )
        self.assertEqual(
            [(r["answerId"], r["newId"]) for r in selected["answerLinks"]],
            [("a2", "q3")],
        )
        self.assertEqual(
            selected["answerLinks"][0]["answerDigest"],
            call_tool("style_check", {"text": ANSWERS[1]["text"]})["draftDigest"],
        )

    def test_conflicting_release_role_and_stale_confirmations(self):
        preview = compare(previousAnswers=ANSWERS)
        confirmed = confirmation(preview, ("q1", "q2"))
        for old, new in (
            (
                posting(PERFORMANCE, number="2026-10"),
                posting(PERFORMANCE, number="2026-11"),
            ),
            (posting(PERFORMANCE, role="서버"), posting(PERFORMANCE, role="기획")),
        ):
            result = compare(old, new, samePostingConfirmed=True)
            self.assertEqual(result["identity"], "different")
            self.assertEqual(result["answerLinks"], [])
        with self.assertRaises(ToolFailure):
            compare(
                new=NEW + "\n ",
                samePostingConfirmed=True,
                previousAnswers=ANSWERS,
                confirmation=confirmed,
            )
        with self.assertRaises(ToolFailure):
            compare(previousAnswers=ANSWERS, confirmation=confirmed)
        same_number = compare(
            posting(PERFORMANCE, number="2026-10"),
            "채용공고 제2026-10호\n" + posting(CHALLENGE, PERFORMANCE),
        )
        self.assertEqual(same_number["identity"], "matched")
        with self.assertRaises(ToolFailure):
            compare(
                previousAnswers=[{**ANSWERS[0], "text": "수정한 초안"}, ANSWERS[1]],
                samePostingConfirmed=True,
                confirmation=confirmed,
            )

    def test_duplicates_rewording_and_removed_answers_are_not_implicitly_mapped(self):
        duplicate = "협업 갈등 상황에서 상대방 의견을 설명하세요."
        old = posting(duplicate, duplicate, TRIAL)
        new = posting(duplicate)
        result = compare(old, new, samePostingConfirmed=True)
        self.assertEqual(result["items"][0]["candidateOldIds"], ["q1", "q2"])
        self.assertEqual(result["answerLinks"], [])
        self.assertIn(
            "q3", [r["oldId"] for r in result["items"] if "removed" in r["changes"]]
        )
        revised = compare(
            posting(duplicate),
            posting(
                duplicate.replace("설명하세요", "설명하고 최종 합의 기준을 작성하세요")
            ),
        )
        self.assertEqual(revised["items"][0]["action"], "confirm_pair")
        self.assertEqual(revised["answerLinks"], [])
        self.assertEqual(
            [r["id"] for r in revised["currentQuestions"][0]["requestedElements"]],
            ["other_view", "agreement_basis"],
        )
        old_request = revised["previous"]["questions"][0]["requestedElements"][0]
        self.assertEqual(
            posting(duplicate)[old_request["start"] : old_request["end"]], "상대방 의견"
        )

    def test_multi_role_preview_needs_selected_role_before_confirmation(self):
        snapshot = (
            posting(TRIAL)
            + "\n모집분야: 소프트웨어 개발\n자격요건\n- 시스템 개발 경험\n자기소개서 문항\n1. 필수: "
            + TRIAL
        )
        answer = [ANSWERS[0]]
        preview = compare(snapshot, snapshot, previousAnswers=answer)
        self.assertEqual([r["oldId"] for r in preview["items"]], ["q1", "q2"])
        with self.assertRaises(ToolFailure):
            compare(
                snapshot,
                snapshot,
                previousAnswers=answer,
                confirmation=confirmation(preview, ("q1", "q1")),
            )
        opts = {"previousAnswers": answer, "selectedRole": "시스템 검증"}
        current = compare(snapshot, snapshot, **opts)
        accepted = compare(
            snapshot, snapshot, **opts, confirmation=confirmation(current, ("q1", "q1"))
        )
        self.assertEqual([r["oldId"] for r in accepted["answerLinks"]], ["q1"])

    def test_unscoped_questions_need_a_role_before_copy(self):
        snapshot = posting(TRIAL).replace("모집분야: 시스템 검증\n", "")
        answers = [ANSWERS[0]]
        preview = compare(snapshot, snapshot, previousAnswers=answers)
        with self.assertRaises(ToolFailure):
            compare(
                snapshot,
                snapshot,
                previousAnswers=answers,
                confirmation=confirmation(preview, ("q1", "q1")),
            )

    def test_legacy_call_and_document_only_input(self):
        self.assertNotIn(
            "postingChanges", call_tool("import_job_posting", {"text": NEW})
        )
        with self.assertRaises(ToolFailure):
            call_tool(
                "import_job_posting",
                {"html": "<p>자격요건</p>", "comparison": {"previousText": OLD}},
            )
