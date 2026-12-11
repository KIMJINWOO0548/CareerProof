"""Exercise month-level eligibility using only confirmed, source-bound evidence."""

import unittest

from backend.mcp_contract import ToolFailure
from backend.mcp_tools import call_tool


def assessment(
    second="2022.07~2023.12",
    rule="백엔드 개발 관련 경력 36개월 이상",
    *,
    credential=None,
    policy="user_confirmed",
    extra="",
    choose=None,
    complete=True,
):
    resume = (
        "경력\n회사: 새봄\n기간: 2022.01~2023.06\n- 저는 결제 API를 개발했습니다.\n"
        f"회사: 한빛\n기간: {second}\n- 저는 결제 원장 대조를 구현했습니다."
    )
    if credential:
        resume += "\n- " + credential
    posting = f"회사: 새빛기술\n모집분야: 백엔드\n{extra}자격요건\n- {rule}\n우대사항\n- 백엔드 경력 5년 이상"
    facts = [
        dict(f, verified=True)
        for f in call_tool("extract_resume_evidence", {"text": resume})["facts"]
        if f["period"]
    ]
    requirements = call_tool("import_job_posting", {"text": posting})["requirements"]
    periods = [{"requirementId": "r1", "factId": f["id"]} for f in facts[:2]]
    options = {
        "postingText": posting,
        "periods": periods,
        "historyComplete": complete,
        "countingPolicy": policy,
    }
    args = {
        "selectedRole": "백엔드",
        "requirements": requirements,
        "facts": facts,
        "sourceCheck": {"resumeText": resume},
        "eligibility": options,
    }
    if choose:
        choose(args)
    result = call_tool("match_requirements", args)["eligibility"]
    return result, next(
        (row for row in result["rows"] if row["importance"] == "required"), None
    )


class EligibilityTests(unittest.TestCase):
    def test_union_and_preferred_scope(self):
        a, row = assessment()
        self.assertEqual(
            (
                row["countedMonths"],
                row["overlapMonths"],
                row["requiredMonths"],
                row["remainingMonths"],
                row["status"],
            ),
            (24, 12, 36, 12, "shortfall"),
        )
        b, row = assessment("2023.07~2024.12")
        self.assertEqual(
            (row["countedMonths"], row["overlapMonths"], row["status"], b["status"]),
            (36, 0, "met", "met"),
        )
        self.assertEqual(b["rows"][1]["importance"], "preferred")
        self.assertEqual(len(row["periodRefs"]), 2)
        self.assertEqual(a, assessment()[0])

    def test_credentials_logic_and_unsupported_conjunctions(self):
        rule = "백엔드 경력 3년 이상 또는 정보처리기사 자격 보유"
        _, row = assessment(
            rule=rule, credential="저는 정보처리기사 자격증을 취득했습니다."
        )
        self.assertEqual(
            (row["logic"], row["status"], len(row["credentialFactIds"])),
            ("any", "met", 1),
        )
        self.assertRegex(
            row["credentialFactIds"][0], r"^f-[0-9a-f]{32}-[0-9a-f]{32}-[0-9]+$"
        )
        for fact in (
            "정보처리기사 자격증을 준비했습니다.",
            "팀원이 정보처리기사 자격증을 취득했습니다.",
        ):
            _, row = assessment(rule=rule, credential=fact)
            self.assertEqual(
                (row["status"], row["credentialFactIds"]), ("needs_evidence", [])
            )
        _, row = assessment("2023.07~2024.12", rule.replace("또는", "및"))
        self.assertEqual((row["logic"], row["status"]), ("all", "needs_evidence"))
        for rule in [
            "백엔드 경력 3년 이상 또는 박사 학위",
            "백엔드 경력 3년 이상 및 외국어 능력 보유",
            "백엔드 경력 3년 이상(시간제 환산)",
        ]:
            with self.subTest(rule=rule):
                self.assertEqual(
                    assessment("2023.07~2024.12", rule)[1]["status"], "manual_review"
                )

    def test_policy_cutoff_and_supported_ranges(self):
        self.assertEqual(assessment(policy="posting")[1]["status"], "manual_review")
        extra = "경력 산정 방식: 양끝 월 포함, 겹치는 달 1회\n경력 산정 기준일: 2024.12.31\n"
        _, row = assessment("2023.07~현재", policy="posting", extra=extra)
        self.assertEqual(
            (row["countedMonths"], row["asOf"], row["policySource"]),
            (36, "2024-12-31", "posting"),
        )
        self.assertEqual(assessment("2023.07~현재")[1]["status"], "needs_evidence")
        _, row = assessment(
            choose=lambda a: a["eligibility"]["periods"][0].update(
                startMonth="2023-01", endMonth="2023-06"
            )
        )
        self.assertEqual((row["countedMonths"], row["overlapMonths"]), (18, 6))
        self.assertEqual(
            assessment(
                choose=lambda a: a["eligibility"]["periods"][0].update(
                    startMonth="2020-01"
                )
            )[1]["status"],
            "needs_evidence",
        )
        self.assertEqual(assessment(complete=False)[1]["status"], "needs_evidence")

    def test_stale_or_unverified_sources_do_not_certify(self):
        _, row = assessment(
            "2023.07~2024.12", choose=lambda a: a["facts"][0].update(verified=False)
        )
        self.assertEqual((row["countedMonths"], row["status"]), (18, "needs_evidence"))
        _, row = assessment(
            "2023.07~2024.12",
            choose=lambda a: a["requirements"][0].update(text="백엔드 경력 1년 이상"),
        )
        self.assertEqual(row["status"], "manual_review")
        with self.assertRaises(ToolFailure):
            assessment(choose=lambda a: a.pop("sourceCheck"))

    def test_ambiguous_policy_and_cutoff_never_yield_positive_months(self):
        for note in (
            "경력 산정 기준일: 2024.01.99",
            "경력 산정 기준일: 2024.12.31\n경력 산정 기준일: 미정",
            "경력 산정 기준일: 2024.12.31\n경력 산정 기준일: 2024.11.30",
            "경력 산정 방식: 시간제 환산 기준 적용",
        ):
            with self.subTest(note=note):
                _, row = assessment("2023.07~2024.12", extra=note + "\n")
                self.assertEqual(
                    (row["status"], row["countedMonths"]), ("manual_review", None)
                )

    def test_submitted_subset_does_not_silently_select_a_role_in_multirole_posting(
        self,
    ):
        def add_unselected_role(a):
            a.pop("selectedRole")
            a["eligibility"]["postingText"] += (
                "\n모집분야: 마케팅\n자격요건\n- 마케팅 전공"
            )

        result, row = assessment("2023.07~2024.12", choose=add_unselected_role)
        self.assertEqual(result, {"status": "manual_review", "rows": []})
        self.assertIsNone(row)
