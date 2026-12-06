import unittest
from copy import deepcopy

from backend.mcp_contract import ToolFailure
from backend.rubric_review import committee_review


def question(question_id="q1", *, role="백엔드", required=True):
    prefix = {True: "필수: ", False: "선택: ", None: ""}[required]
    prompt = "직무 역량을 작성해 주세요."
    length = "500자 이내, 공백 포함"
    return {
        "id": question_id,
        "text": prompt,
        "scope": "role",
        "role": role,
        "required": required,
        "sources": [
            {
                "requirementId": f"r{question_id[1:]}",
                "quote": f"{prefix}{prompt} ({length})",
            }
        ],
        "limit": {
            "source": "posting",
            "quote": length,
            "status": "confirmed",
            "maxChars": 500,
            "includeSpaces": True,
        },
    }


def application_review(text="제가 서버를 구현했습니다.", *, questions=None):
    return {
        "organization": "한빛시스템",
        "answers": [{"id": "a1", "questionId": "q1", "text": text}],
        "application": {
            "selectedRole": "백엔드",
            "questionSetStatus": "confirmed",
            "questions": [question()] if questions is None else questions,
            "policy": {
                "blindMode": False,
                "blindKinds": [],
                "source": "user_confirmed",
                "quote": "블라인드 작성 규정 없음",
            },
        },
    }


def check(submission, code):
    return next(item for item in submission["checks"] if item["id"] == code)


class SubmissionAuditTests(unittest.TestCase):
    def test_existing_score_and_rubric_survive_opt_in(self):
        arguments = application_review()
        baseline = deepcopy(arguments)
        del baseline["application"]
        del baseline["answers"][0]["questionId"]
        original = committee_review(baseline)
        actual = committee_review(arguments)
        self.assertEqual({key: actual[key] for key in original}, original)
        self.assertEqual(actual["submission"]["verdict"], "ready")
        self.assertEqual(actual["submission"]["coverage"]["targetQuestionIds"], ["q1"])
        self.assertEqual(actual["submission"]["coverage"]["checkedQuestionIds"], ["q1"])

    def test_limits_are_measured_in_confirmed_units(self):
        for size, expected in ((499, "ready"), (500, "ready"), (501, "blocked")):
            with self.subTest(size=size):
                actual = committee_review(application_review("가" * size))["submission"]
                self.assertEqual(actual["verdict"], expected)
        arguments = application_review("가 " * 499 + "가")
        arguments["application"]["questions"][0]["limit"].update(
            includeSpaces=False, source="user_confirmed", quote="500자 이내, 공백 제외"
        )
        self.assertEqual(committee_review(arguments)["submission"]["verdict"], "ready")

    def test_limits_include_lower_bounds_lines_and_byte_encoding(self):
        arguments = application_review("🙂")
        arguments["application"]["questions"][0]["limit"].update(
            minChars=2,
            minLines=2,
            maxBytes=100,
            byteEncoding="cp949",
            source="user_confirmed",
            quote="2자 이상 500자 이내, 공백 포함, 2줄 이상, CP949 100바이트 이내",
        )
        actual = committee_review(arguments)["submission"]
        self.assertEqual(actual["counts"]["blocking"], 3)
        findings = check(actual, "char_limit")["findings"]
        self.assertTrue(any("CP949" in item["detail"] for item in findings))
        self.assertTrue(all(item["questionId"] == "q1" for item in findings))

    def test_unconfirmed_space_policy_waits_without_blocking(self):
        arguments = application_review("가" * 501)
        arguments["application"]["questions"][0]["limit"]["includeSpaces"] = None
        actual = committee_review(arguments)["submission"]
        self.assertEqual(actual["counts"]["blocking"], 0)
        self.assertEqual(actual["verdict"], "needs_fix")
        self.assertEqual(check(actual, "char_limit")["status"], "unknown")

    def test_partial_scope_or_unconfirmed_blind_policy_never_ready(self):
        for key, value in (
            ("questionSetStatus", "partial"),
            (
                "policy",
                {"blindMode": None, "blindKinds": [], "source": None, "quote": None},
            ),
        ):
            with self.subTest(key=key):
                arguments = application_review()
                arguments["application"][key] = value
                self.assertEqual(
                    committee_review(arguments)["submission"]["verdict"], "needs_fix"
                )

    def test_missing_required_question_references_prompt_and_optional_question_can_be_omitted(
        self,
    ):
        arguments = application_review(
            questions=[question(), question("q2"), question("q3", required=False)]
        )
        actual = committee_review(arguments)["submission"]
        missing = check(actual, "missing_question")["findings"]
        self.assertEqual(actual["counts"]["blocking"], 1)
        self.assertEqual([item["questionId"] for item in missing], ["q2"])
        self.assertEqual(missing[0]["requirementIds"], ["r2"])
        self.assertEqual(
            missing[0]["sourceQuote"],
            "필수: 직무 역량을 작성해 주세요. (500자 이내, 공백 포함)",
        )

    def test_posting_required_status_requires_a_matching_explicit_label(self):
        question_two = question("q2", required=None)
        question_two.update(required=True, requiredSource="posting")
        arguments = application_review(questions=[question(), question_two])
        actual = committee_review(arguments)["submission"]
        self.assertEqual(actual["verdict"], "needs_fix")
        self.assertEqual(actual["counts"]["blocking"], 0)
        self.assertEqual(actual["coverage"]["requiredMapping"], "unknown")

        source = question_two["sources"][0]
        source["quote"] = "문항 2: [필수] " + source["quote"]
        actual = committee_review(arguments)["submission"]
        self.assertEqual(actual["verdict"], "blocked")
        self.assertEqual(actual["counts"]["blocking"], 1)

    def test_user_confirmed_required_status_can_fill_unlabeled_posting(self):
        question_two = question("q2", required=None)
        question_two.update(required=True, requiredSource="user_confirmed")
        actual = committee_review(
            application_review(questions=[question(), question_two])
        )["submission"]
        self.assertEqual(actual["verdict"], "blocked")
        self.assertEqual(actual["counts"]["blocking"], 1)

    def test_changed_posting_length_rule_without_confirmation_does_not_block(self):
        arguments = application_review("가" * 20)
        rule = arguments["application"]["questions"][0]["limit"]
        rule["maxChars"] = 5
        actual = committee_review(arguments)["submission"]
        self.assertEqual(actual["counts"]["blocking"], 0)
        self.assertEqual(actual["verdict"], "needs_fix")
        self.assertEqual(check(actual, "char_limit")["status"], "unknown")

    def test_unknown_duplicate_and_other_role_mapping_fail_with_named_error(self):
        cases = (
            application_review(questions=[question("q2")]),
            application_review(questions=[question(), question()]),
            application_review(questions=[question(role="프런트엔드")]),
            application_review(),
        )
        cases[-1]["answers"].append(
            {"id": "a2", "questionId": "q1", "text": "중복 답변입니다."}
        )
        for index, arguments in enumerate(cases):
            with self.subTest(index=index):
                with self.assertRaises(ToolFailure) as raised:
                    committee_review(arguments)
                self.assertEqual(raised.exception.code, "QUESTION_MISMATCH")
                self.assertFalse(raised.exception.retryable)

    def test_blind_warning_starts_at_original_coordinates(self):
        text = "여성 고객의 요구를 조사했습니다.\r\n저는 1998년 3월생입니다."
        arguments = application_review(text)
        arguments["application"]["policy"].update(
            blindMode=True, blindKinds=["birth", "gender"]
        )
        actual = committee_review(arguments)["submission"]
        findings = check(actual, "blind_info")["findings"]
        self.assertEqual(len(findings), 1)
        item = findings[0]
        self.assertEqual(item["quote"], "1998년 3월생")
        self.assertEqual(text[item["start"] : item["end"]], item["quote"])

    def test_organization_checks_addressee_instead_of_past_employer(self):
        original = "현대퓨처넷에서 프로젝트를 진행했습니다."
        self.assertEqual(
            committee_review(application_review(original))["submission"]["verdict"],
            "ready",
        )
        text = original + "\n지원 회사: 현대퓨처넷"
        output = committee_review(application_review(text))["submission"]
        findings = check(output, "organization")["findings"]
        self.assertEqual([item["quote"] for item in findings], ["현대퓨처넷"])
        self.assertEqual(output["verdict"], "needs_fix")
        self.assertEqual(
            committee_review(application_review("지원 회사: ㈜한빛시스템"))[
                "submission"
            ]["verdict"],
            "ready",
        )

    def test_role_person_and_team_recipient_phrases_do_not_warn_about_organization(
        self,
    ):
        for text in (
            "저는 백엔드로 지원합니다.",
            "저는 개발자로 지원합니다.",
            "저는 한빛시스템의 개발팀에 지원합니다.",
        ):
            with self.subTest(text=text):
                actual = committee_review(application_review(text))["submission"]
                self.assertEqual(check(actual, "organization")["status"], "pass")
                self.assertEqual(actual["verdict"], "ready")

    def test_recognizable_organization_in_recipient_context_can_warn(self):
        for text, name in (
            ("저는 미래은행에 지원합니다.", "미래은행"),
            ("저는 ㈜푸른길에 지원합니다.", "㈜푸른길"),
        ):
            with self.subTest(text=text):
                actual = committee_review(application_review(text))["submission"]
                findings = check(actual, "organization")["findings"]
                self.assertEqual([item["quote"] for item in findings], [name])

    def test_duplicate_warning_counts_one_pair_after_normalization(self):
        sentence = "매일 새벽 운영 지표를 기록하고 변경 전후 차이를 팀 채널에서 함께 살폈습니다."
        arguments = application_review(
            sentence + "\n" + sentence, questions=[question(), question("q2")]
        )
        other_text = sentence.replace("운영 지표", "운영  지표")
        arguments["answers"].append(
            {"id": "a2", "questionId": "q2", "text": other_text}
        )
        actual = committee_review(arguments)["submission"]
        findings = check(actual, "duplicate")["findings"]
        self.assertEqual(actual["counts"]["warnings"], 1)
        self.assertEqual(findings[0]["quote"], sentence)
        self.assertEqual(findings[0]["related"]["quote"], other_text)

    def test_numeric_warning_links_only_confirmed_facts(self):
        arguments = application_review("제가 안전 인터록 시험 13건을 수행했습니다.")
        arguments["application"]["facts"] = [
            {
                "id": "f1",
                "text": "제가 안전 인터록 시험 12건을 수행했습니다.",
                "verified": True,
            },
            {
                "id": "f2",
                "text": "제가 안전 인터록 시험 13건을 수행했습니다.",
                "verified": False,
            },
        ]
        actual = committee_review(arguments)["submission"]
        warning = check(actual, "numeric_evidence")["findings"][0]
        self.assertEqual(warning["factIds"], ["f1"])
        self.assertEqual(warning["quote"], "13건")
        arguments["answers"][0]["text"] = "제가 안전 인터록 시험 12건을 수행했습니다."
        self.assertEqual(committee_review(arguments)["submission"]["verdict"], "ready")

    def test_masked_identifiers_cannot_create_false_duplicate_findings(self):
        label = "프로젝트 문서의 필수 데이터인 주민등록번호: "
        first = label + "991332" + "-" + "1" + "0" * 6
        second = label + "991332" + "-" + "1" + "0" * 5 + "1"
        arguments = application_review(first, questions=[question(), question("q2")])
        arguments["answers"].append({"id": "a2", "questionId": "q2", "text": second})
        actual = committee_review(arguments)["submission"]
        self.assertEqual(actual["counts"]["blocking"], 2)
        self.assertEqual(check(actual, "duplicate")["findings"], [])

    def test_blind_excerpt_marks_masked_subspan_as_redacted(self):
        text = "학교명: 주민등록번호: " + "991332" + "-" + "1" + "0" * 6
        arguments = application_review(text)
        arguments["application"]["policy"].update(blindMode=True, blindKinds=["school"])
        actual = committee_review(arguments)["submission"]
        (finding,) = check(actual, "blind_info")["findings"]
        self.assertTrue(finding["redacted"])
        self.assertIn("*" * 14, finding["quote"])

    def test_defense_questions_require_actual_rule_or_numeric_reference(self):
        self.assertEqual(
            committee_review(application_review("책을 읽었습니다."))[
                "defenseQuestions"
            ],
            [],
        )
        text = "제가 API를 구현했습니다."
        questions = committee_review(application_review(text))["defenseQuestions"]
        self.assertTrue(questions)
        self.assertLessEqual(len(questions), 5)
        self.assertEqual(len(questions), len({item["question"] for item in questions}))
        for item in questions:
            self.assertEqual(item["answerId"], "a1")
            self.assertEqual(item["quote"], text[item["start"] : item["end"]])
            self.assertTrue(item.get("criterionId") or item.get("factIds"))

    def test_resident_identifier_is_fully_masked_and_raw_count_is_used(self):
        identifier = "９９１３３２" + "－" + "１" + "０" * 6
        text = "주민등록번호: " + identifier
        arguments = application_review(text)
        arguments["application"]["questions"][0]["limit"].update(
            maxBytes=40,
            byteEncoding="utf8",
            source="user_confirmed",
            quote="500자 이내, 공백 포함, UTF-8 40바이트 이내",
        )
        actual = committee_review(arguments)
        finding = check(actual["submission"], "resident_id")["findings"][0]
        self.assertEqual(actual["submission"]["verdict"], "blocked")
        self.assertEqual(actual["submission"]["counts"]["blocking"], 2)
        self.assertTrue(finding["redacted"])
        self.assertEqual(finding["quote"], "*" * len(identifier))
        self.assertEqual(text[finding["start"] : finding["end"]], identifier)
        self.assertNotIn(identifier, str(actual))


if __name__ == "__main__":
    unittest.main()
