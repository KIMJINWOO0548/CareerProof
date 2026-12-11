import unittest

from backend.mcp_contract import COMPACT_QUOTES, ToolFailure, normalize_text
from backend.mcp_posting import import_job_posting
from backend.mcp_question_coverage import (
    assess_question_coverage,
    confirmed_unscoped_ids,
)
from backend.mcp_tools import call_tool

VIEW = "동료는 빠른 출시를 우선했습니다."
AGREEMENT = "우리는 고객 영향도를 기준으로 합의했습니다."
FAILURE = "검수 기록을 누락했습니다."
PREVENTION = "인계 전 확인표를 도입했습니다."
Q1 = "갈등 상황에서 상대방의 의견과 최종 합의 기준을 각각 설명해 주세요."
Q2 = "실패 경험과 재발 방지 절차를 설명해 주세요."


def posting(*prompts):
    return "\r\n".join(
        [
            "회사: 새빛기술",
            "모집분야: 시스템 검증",
            "자격요건",
            "- 시스템 검증 경험",
            "자기소개서 문항",
            *(f"- 필수: {q} (800자 이내)" for q in prompts),
        ]
    )


def assess(prompts, drafts, **options):
    text = posting(*prompts)
    questions = import_job_posting({"text": text})["questions"]
    answers = [
        {"id": f"a{i}", "questionId": f"q{i}", "text": draft}
        for i, draft in enumerate(drafts, 1)
    ]
    return assess_question_coverage(
        text, questions, answers, {"selectedRole": "시스템 검증", **options}
    )


class QuestionCoverageTests(unittest.TestCase):
    def test_unscoped_style_requires_current_role_and_confirmed_source_selection(self):
        text = posting(Q1, Q2).replace("모집분야: 시스템 검증\r\n", "")
        data = call_tool("import_job_posting", {"text": text})
        qs = data["questions"]
        self.assertEqual([q["scope"] for q in qs], ["unscoped", "unscoped"])
        role = "시스템 검증"
        digest = qs[0]["sources"][0]["sourceRef"]["sourceId"]
        scope = {
            "postingDigest": digest,
            "selectedRole": role,
            "questionIds": ["q1", "q2"],
        }
        options = {
            "questionCoverage": True,
            "postingText": text,
            "focusQuestionId": "q1",
            "answerId": "a1",
            "selectedRole": role,
        }
        a1, a2 = FAILURE + " " + PREVENTION, VIEW + " " + AGREEMENT
        answers = [
            {"id": "a1", "questionId": "q1", "text": a1},
            {"id": "a2", "questionId": "q2", "text": a2},
        ]
        self.assertIsNone(confirmed_unscoped_ids(text, qs, role, None))
        self.assertEqual(
            confirmed_unscoped_ids(text, qs, role, {**scope, "questionIds": []}), set()
        )
        canonical = import_job_posting({"text": text})["questions"]
        checked = assess_question_coverage(
            text, canonical, answers, {**options, "confirmedScope": scope}
        )
        self.assertEqual(checked["totalSwaps"], 1)
        detail = call_tool(
            "style_check",
            {"text": a1, "reviewOptions": {**options, "confirmedScope": scope}},
        )["questionCoverage"]
        self.assertEqual(
            detail["items"][0]["reviewKey"], checked["items"][0]["reviewKey"]
        )
        for changed in [
            options,
            {**options, "confirmedScope": {**scope, "questionIds": ["q2"]}},
            {**options, "postingText": text + "\n정정", "confirmedScope": scope},
            {**options, "selectedRole": "플랫폼", "confirmedScope": scope},
        ]:
            with self.subTest(changed=changed), self.assertRaises(ToolFailure):
                call_tool("style_check", {"text": a1, "reviewOptions": changed})
        canonical[0]["sources"][0]["sourceRef"]["start"] += 1
        self.assertIsNone(confirmed_unscoped_ids(text, canonical, role, scope))

    def test_supported_explicit_requests_have_two_recoverable_spans(self):
        a1 = VIEW + " " + AGREEMENT
        result = assess([Q1, Q2], [a1, FAILURE + " " + PREVENTION])
        self.assertEqual((result["status"], result["swapCandidates"]), ("checked", []))
        item = result["items"][0]
        self.assertEqual(
            [e["id"] for e in item["elements"]], ["other_view", "agreement_basis"]
        )
        for e in item["elements"]:
            p, a = e["request"], e["answer"]
            if COMPACT_QUOTES:
                self.assertNotIn("quote", p)
                self.assertNotIn("quote", a)
            else:
                self.assertEqual(
                    normalize_text(posting(Q1, Q2))[p["start"] : p["end"]], p["quote"]
                )
                self.assertEqual(a1[a["start"] : a["end"]], a["quote"])

    def test_swaps_require_unique_reciprocal_complete_matches(self):
        good, bad = VIEW + " " + AGREEMENT, FAILURE + " " + PREVENTION
        result = assess([Q1, Q2], [bad, good])
        self.assertEqual(result["swapCandidates"][0]["questionIds"], ["q1", "q2"])
        self.assertEqual(
            result["swapCandidates"][0]["lengthsAfter"], [len(good), len(bad)]
        )
        self.assertEqual(assess([Q1, Q2], [FAILURE, good])["swapCandidates"], [])
        self.assertEqual(assess([Q1, Q2, Q2], [bad, good, good])["swapCandidates"], [])

    def test_future_copy_and_negated_actions_have_no_evidence(self):
        for draft in [
            Q1,
            "동료는 출시를 제안할 예정입니다. 합의 기준을 세우겠습니다.",
            "동료는 빠른 출시를 제안하지 않았습니다. 비용 기준을 정하지 않았습니다.",
        ]:
            with self.subTest(draft=draft):
                r = assess([Q1], [draft])
                self.assertTrue(
                    all(e["answer"] is None for e in r["items"][0]["elements"])
                )

    def test_unknown_extra_request_and_repeated_request_stay_manual(self):
        draft = "동료는 빠른 출시를 제안했습니다. " + AGREEMENT
        for prompt in [
            "상대방의 의견과 최종 합의 기준을 적고, 검증 자료의 위치도 작성해 주세요.",
            "상대방의 의견과 합의 기준과 검증 자료의 위치를 각각 설명해 주세요.",
            "상대방의 의견과 다른 부서의 상대방의 의견과 합의 기준을 설명해 주세요.",
        ]:
            with self.subTest(prompt=prompt):
                checked = assess([prompt], [draft])
                row = checked["items"][0]
                self.assertEqual(
                    (checked["status"], row["status"]), ("review_required", "ambiguous")
                )
                self.assertTrue(
                    all(e["status"] == "addressed" for e in row["elements"])
                )
                manual = {
                    "questionId": "q1",
                    "reviewKey": row["reviewKey"],
                    "decision": "confirmed",
                }
                result = assess([prompt], [draft], confirmations=[manual])
                self.assertEqual(result["status"], "checked")
                self.assertEqual(result["items"][0]["manualStatus"], "confirmed")

    def test_declined_proposal_is_not_the_korean_word_for_proposed(self):
        for sentence, state in [
            ("동료는 빠른 출시를 제안했습니다.", "addressed"),
            ("동료는 빠른 출시 제안을 안 했습니다.", "needs_input"),
        ]:
            with self.subTest(sentence=sentence):
                result = assess([Q1], [sentence])
                self.assertEqual(result["items"][0]["elements"][0]["status"], state)

    def test_swaps_require_unique_destination_even_with_blank_third_answer(self):
        a1 = FAILURE + " " + PREVENTION
        a2 = VIEW + " " + AGREEMENT
        self.assertEqual(assess([Q1, Q2, Q2], [a1, a2])["swapCandidates"], [])

    def test_swapped_length_uses_destination_space_policy(self):
        a1 = FAILURE + " " + PREVENTION
        a2 = VIEW + " " + AGREEMENT
        q1 = Q1 + " (공백 제외)"
        result = assess([q1, Q2], [a1, a2])
        self.assertEqual(
            result["swapCandidates"][0]["lengthsAfter"],
            [len(a2.replace(" ", "")), len(a1)],
        )

    def test_manual_span_cannot_echo_part_of_contact(self):
        draft = VIEW + " 검토자 contact@example.com 의견을 수용했습니다."
        base = assess([Q1], [draft])
        start = draft.index("검토자")
        end = draft.index("@")
        confirmation = {
            "questionId": "q1",
            "reviewKey": base["items"][0]["reviewKey"],
            "decision": "confirmed",
            "elementId": "agreement_basis",
            "start": start,
            "end": end,
        }
        current = assess([Q1], [draft], confirmations=[confirmation])
        span = current["items"][0]["elements"][1]["answer"]
        if COMPACT_QUOTES:
            self.assertNotIn("quote", span)
        else:
            self.assertNotIn("contact", span["quote"])
            self.assertTrue(span["quote"].startswith("검토자 "))

    def test_confirmation_requires_current_snapshot_and_nonempty_answer_span(self):
        draft = VIEW + " " + "결론은 안전성 우선이었습니다."
        result = assess([Q1], [draft])
        key = result["items"][0]["reviewKey"]
        c = {
            "questionId": "q1",
            "reviewKey": key,
            "elementId": "agreement_basis",
            "decision": "confirmed",
            "start": len(VIEW) + 1,
            "end": len(draft),
        }
        confirmed = assess([Q1], [draft], confirmations=[c])
        self.assertEqual(confirmed["status"], "checked")
        self.assertEqual(
            confirmed["items"][0]["elements"][1]["manualStatus"], "confirmed"
        )
        self.assertEqual(
            assess([Q1], [draft + " 수정"], confirmations=[c])["status"],
            "review_required",
        )
        self.assertEqual(
            assess([Q1], [draft], confirmations=[{**c, "decision": "missing"}])[
                "status"
            ],
            "review_required",
        )
        with self.assertRaises(ToolFailure):
            assess([Q1], [draft], confirmations=[{**c, "end": len(draft) + 1}])

    def test_focused_style_query_reaches_omitted_element_without_changing_score(self):
        prompt = (
            "상대의 의견과 합의 기준, 실패 경험과 재발 방지 절차를 각각 설명해 주세요."
        )
        draft = f"{VIEW} {AGREEMENT} {FAILURE} {PREVENTION}"
        summary = assess([prompt], [draft])
        self.assertEqual(summary["items"][0]["omittedElements"], 1)
        opts = {
            "questionCoverage": True,
            "postingText": posting(prompt),
            "answerId": "a1",
            "focusQuestionId": "q1",
            "selectedRole": "시스템 검증",
            "focusElementIds": ["recurrence_prevention"],
        }
        full = call_tool("style_check", {"text": draft, "reviewOptions": opts})
        item = full["questionCoverage"]["items"][0]
        self.assertEqual(item["reviewKey"], summary["items"][0]["reviewKey"])
        self.assertEqual([e["id"] for e in item["elements"]], ["recurrence_prevention"])
        self.assertEqual(
            full["total"], call_tool("style_check", {"text": draft})["total"]
        )
        with self.assertRaises(ToolFailure):
            call_tool(
                "style_check",
                {"text": draft, "reviewOptions": {**opts, "selectedRole": "회계"}},
            )
