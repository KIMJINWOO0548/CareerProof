"""Exercise the builder pipeline through the FastMCP client."""

import argparse
import asyncio
import base64
import hashlib
import json
import re
from pathlib import Path

from fastmcp import Client

FIXTURES = Path(__file__).resolve().parents[1] / "tests/fixtures/mcp"
ANSWER = "제가 Python으로 정산 데이터를 비교하고 테스트 12건을 검증했습니다."
ADDITIVE_FIELDS = {
    "extract_resume_evidence": {"readReport"},
    "import_job_posting": {"questions", "submissionRules", "readReport"},
    "match_requirements": {"keywordCoverage", "unverifiedKeywords"},
    "style_check": {"lengthPlan"},
}
APPROVED_COPY = {
    "공고의 핵심 요건 하나를 골라 '요건 → 내가 한 일 → 확인한 결과' 순서의 한 문장으로 연결하세요.": "개선 방향은 핵심 요건 하나에 본인 역할과 확인된 결과를 한 문장으로 연결하는 것입니다.",
    "공고나 회사가 강조하는 가치 하나를 골라 확인된 행동과 연결하세요.": "개선 방향은 공고나 회사가 강조하는 가치와 확인된 행동을 연결하는 것입니다.",
    "공고의 담당업무·자격요건을 텍스트로 붙여넣거나 텍스트 PDF를 첨부해 주세요.": "공고의 담당업무·자격요건을 담은 원문 텍스트 또는 텍스트 PDF가 필요합니다.",
    "추출된 사실은 확인 전 후보입니다. 회사·기간·수치는 원문과 대조해 본인이 확인하세요.": "추출한 사실의 확인 상태는 원문 대조 전입니다.",
    "관련 프로젝트에서 직접 수행한 일과 결과를 확인해 근거로 추가하세요. 확인할 경험이 없으면 이 요건을 충족한다고 쓰지 마세요.": "이 요건에는 관련 프로젝트에서 직접 수행한 일과 결과의 추가 근거가 필요합니다.",
}


def canonical_json(value):
    return json.dumps(
        value,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
        allow_nan=False,
    )


async def checked_call(client, name, arguments):
    result = await client.call_tool_mcp(name, arguments)
    assert not result.is_error, (name, result.content)
    value = result.structured_content
    text = result.content[0].text
    assert value == json.loads(text) and text == canonical_json(value), name
    assert value["dataOrigin"] == "untrusted_external_text", name
    assert not re.search(r"[A-Za-z0-9/]{60,}", text), name
    return value, text


def approved_golden_copy(value, field=None):
    if isinstance(value, dict):
        return {key: approved_golden_copy(item, key) for key, item in value.items()}
    if isinstance(value, list):
        return [approved_golden_copy(item, field) for item in value]
    # Keep the original approved fixture. Only the public spelling of the
    # digest changes; the whole SHA-256 and every referenced ordinal must match.
    if isinstance(value, str) and field in {"id", "factId", "factIds", "draftDigest"}:
        return re.sub(
            r"^((?:f-)?[a-f0-9]{32})([a-f0-9]{32}(?:-[1-9][0-9]*)?)$", r"\1-\2", value
        )
    return APPROVED_COPY.get(value, value) if isinstance(value, str) else value


def fixture_a_stages(fixture):
    def answers(*texts):
        return [
            {"id": f"a{index}", "questionId": f"q{index}", "text": text}
            for index, text in enumerate(texts, 1)
        ]

    # The synthetic date is deliberately impossible.
    identifier = "991332" + "-" + "1" + "0" * 6
    q1, q2, q3 = fixture["answers"]
    wrong_company = "지원 회사: 현대퓨처넷"
    duplicate = fixture["duplicate"]
    long_draft = f"주민등록번호: {identifier}\n\n{q1}\n\n{duplicate}\n\n"
    long_draft += ("점검 절차를 비교했습니다. " * 100)[: 820 - len(long_draft)]
    fixed_q1 = q1.replace("13건", "12건")
    return identifier, [
        answers(
            long_draft, f"1998년 3월생입니다.\n\n{wrong_company}\n\n{q2}\n\n{duplicate}"
        ),
        answers(fixed_q1, f"{wrong_company}\n\n{q2}", q3),
        answers(fixed_q1, f"지원 회사: 한빛시스템\n\n{q2}", q3),
    ]


async def application_review(url):
    fixture_path = FIXTURES.parent / "v2/fixture_a.json"
    fixture = json.loads(fixture_path.read_text(encoding="utf-8"))
    identifier, stages = fixture_a_stages(fixture)
    trace = []
    async with Client(url, timeout=30) as client:

        async def call(name, arguments):
            value, serialized = await checked_call(client, name, arguments)
            assert identifier not in serialized
            trace.append((name, serialized))
            return value

        resume = await call("extract_resume_evidence", {"text": fixture["resume"]})
        fact = next(item for item in resume["facts"] if "12건" in item["text"])
        facts = [dict(fact, verified=True)]
        job = await call("import_job_posting", {"text": fixture["posting"]})
        reqs = [
            item for item in job["requirements"] if item["category"] == "qualifications"
        ]
        matched = await call(
            "match_requirements",
            {"facts": facts, "requirements": reqs, "selectedRole": fixture["role"]},
        )
        assert matched["cards"][0]["evidence"][0]["factId"] == fact["id"]
        rules = job["submissionRules"]
        application = {
            "selectedRole": fixture["role"],
            "questionSetStatus": "confirmed",
            "questions": job["questions"],
            "facts": facts,
            "policy": {
                "source": "posting",
                "quote": rules["blindBasis"],
                "blindMode": rules["blindMode"],
                "blindKinds": rules["blindKinds"],
            },
        }
        for drafts, expected in zip(stages, fixture["expected"], strict=True):
            arguments = {
                "organization": job["organization"],
                "requirements": reqs,
                "answers": drafts,
                "application": application,
            }
            review = await call("committee_review", arguments)
            submission = review["submission"]
            assert {
                "verdict": submission["verdict"],
                **{key: submission["counts"][key] for key in ("blocking", "warnings")},
            } == expected
            style = await call(
                "style_check",
                {
                    "text": drafts[1 if expected["blocking"] else 0]["text"],
                    "facts": facts,
                    "limits": {"maxChars": 800},
                },
            )
            if not expected["blocking"]:
                assert style["numericEvidence"]["status"] == "matched"
        ready = await call("committee_review", arguments)
        assert ready == review
        proposed = await call(
            "propose_verified_patches",
            {
                "answerId": "a1",
                "text": fact["text"].replace("12건", "13건"),
                "facts": facts,
            },
        )
        assert any(
            patch["before"] == "13건"
            and patch["after"] == "12건"
            and fact["id"] in patch["citedFactIds"]
            and patch["unverifiedClaimsAdded"] == 0
            for patch in proposed["patches"]
        )
        pack = await call(
            "export_submission_pack",
            {
                "postingTitle": "합성 공고",
                "companyName": job["organization"],
                "selectedRole": fixture["role"],
                "answers": drafts,
                "facts": facts,
                "submission": ready["submission"],
                "defenseQuestions": ready.get("defenseQuestions", []),
            },
        )
        assert pack["finalVerdict"] == "READY" and "12건" in pack["markdownSummary"]
    return trace


async def assert_snapshot_required(client, url):
    result = await client.call_tool_mcp("import_job_posting", {"url": url})
    assert result.is_error is True and result.structured_content is None
    text = result.content[0].text
    assert json.loads(text)["code"] == "SNAPSHOT_REQUIRED"
    return text


async def pipeline(url, resume_arguments, posting):
    async with Client(url, timeout=30) as client:
        names = {tool.name for tool in await client.list_tools()}
        assert names == {
            "extract_resume_evidence",
            "import_job_posting",
            "match_requirements",
            "committee_review",
            "style_check",
            "propose_verified_patches",
            "export_submission_pack",
        }
        rendered = {}

        async def call(name, **arguments):
            value, rendered[name] = await checked_call(client, name, arguments)
            return value

        resume = await call("extract_resume_evidence", **resume_arguments)
        assert resume["facts"] and all(not item["verified"] for item in resume["facts"])
        if "filename" in resume_arguments:
            assert any(item["page"] == 2 for item in resume["facts"])
        else:
            assert all(item["page"] is None for item in resume["facts"])
        job = await call("import_job_posting", text=posting)
        requirements = [
            item
            for item in job["requirements"]
            if item["role"] == "소프트웨어 엔지니어"
            or item["section"] == "공통 응시자격"
        ]
        assert requirements and requirements[0]["id"] == "r7"
        match = await call(
            "match_requirements", facts=resume["facts"], requirements=requirements
        )
        assert [r["requirementId"] for r in match["requirements"]] == [
            r["id"] for r in requirements
        ]
        assert all(r["status"] != "met" for r in match["requirements"])
        assert match["coverage"]["evaluatedCount"] == len(requirements)
        assert {card["requirementId"] for card in match["cards"]} == {
            row["id"] for row in requirements
        }
        review = await call(
            "committee_review",
            answers=[{"id": "a1", "text": ANSWER}],
            requirements=requirements,
        )
        assert len(review["personas"]) == 5
        assert review["total"]["max"] == 100
        for persona in review["personas"]:
            for criterion in persona["criteria"]:
                if criterion["level"] != "L4":
                    assert criterion["answerId"] == "a1"
                    assert criterion["quote"] and criterion["quote"] in ANSWER
        style = await call("style_check", text=ANSWER, facts=resume["facts"][:40])
        assert style["abstain"] and style["total"] is None
        digest = hashlib.sha256(ANSWER.encode("utf-8")).hexdigest()
        assert style["draftDigest"] == f"{digest[:32]}-{digest[32:]}"
        rendered["error"] = await assert_snapshot_required(
            client, "https://example.test/jobs"
        )
        return rendered


async def grounded_review(url):
    original = "제가 안전 인터록 시험 12건을 수행했습니다."
    posting_url = "https://example.test/jobs"
    rendered = []
    async with Client(url, timeout=30) as client:

        async def call(name, **arguments):
            value, text = await checked_call(client, name, arguments)
            rendered.append(text)
            return value

        resume = await call("extract_resume_evidence", text=f"프로젝트\n- {original}")
        (fact,) = (item for item in resume["facts"] if item["text"] == original)
        assert not fact["verified"] and fact["page"] is None
        facts = [dict(fact, verified=True)]

        rendered.append(await assert_snapshot_required(client, posting_url))
        posting = await call(
            "import_job_posting",
            url=posting_url,
            text="합성 검증 공고\n자격요건\n- 안전 인터록 시험 경험",
        )
        assert posting["sourceUrl"] == posting_url
        requirements = posting["requirements"]
        match = await call("match_requirements", facts=facts, requirements=requirements)
        (requirement,) = match["requirements"]
        assert requirement["status"] == "met"
        assert requirement["requirementId"] == requirements[0]["id"]
        assert requirement["evidence"][0]["factId"] == fact["id"]
        assert match["coverage"]["evaluatedCount"] == 1
        (card,) = match["cards"]
        assert card["requirementId"] == requirement["requirementId"]
        assert card["postingQuote"] == requirements[0]["text"]
        (citation,) = card["evidence"]
        assert citation["factId"] == fact["id"] and citation["verified"]
        assert fact["text"][citation["start"] : citation["end"]] == citation["quote"]

        async def review(text, **options):
            committee = await call(
                "committee_review",
                answers=[{"id": "a1", "text": text}],
                requirements=requirements,
            )
            assert len(committee["personas"]) == 5
            style = await call("style_check", text=text, facts=facts, **options)
            assert style["abstain"] and style["total"] is None
            return style

        before = original.replace("12건", "13건")
        baseline = await review(before)
        mismatch = baseline["numericEvidence"]
        assert mismatch["status"] == "mismatch"
        (finding,) = mismatch["checks"]
        assert finding["code"] == "NUMERIC_MISMATCH"
        expected_evidence = [
            {"factId": fact["id"], "quote": original, "quantity": "12건"}
        ]
        assert finding["evidence"] == expected_evidence
        start, end = finding["start"], finding["end"]
        assert before[start:end] == finding["claim"] == "13건"
        after = before[:start] + finding["replacement"] + before[end:]
        assert after == original

        checked = await review(
            after,
            revision={
                "answerId": "a1",
                "baseText": before,
                "baseDigest": baseline["draftDigest"],
                "requirements": requirements,
                "edits": [
                    {
                        "start": start,
                        "end": end,
                        "before": before[start:end],
                        "after": finding["replacement"],
                        "factIds": [fact["id"]],
                        "requirementIds": [card["requirementId"]],
                    }
                ],
            },
        )
        revision_result = checked["revisionCheck"]
        assert revision_result["answerId"] == "a1"
        assert revision_result["status"] == "checked"
        (verified_edit,) = revision_result["edits"]
        assert verified_edit["status"] == "numeric_verified"
        assert verified_edit["factIds"] == [fact["id"]]
        assert verified_edit["requirementIds"] == [card["requirementId"]]
        matched = checked["numericEvidence"]
        assert matched["status"] == "matched"
        (finding,) = matched["checks"]
        assert finding["code"] is None and "replacement" not in finding
        assert finding["evidence"] == expected_evidence
        return rendered


async def source_review(url):
    claim = "제가 결제 API의 평균 응답 시간을 25% 줄였습니다."
    recorded = claim.replace("25%", "20%")
    measured = "제가 결제 API의 평균 응답 시간을 500ms에서 400ms로 줄였습니다."
    scenarios = [
        (
            "withdrawal",
            [recorded + " 이 수치는 측정 오류로 철회했고 개인 성과에서 제외했습니다."],
            "confirm_source",
            None,
        ),
        ("recalculated", [measured], "propose_value", "20%"),
        ("matched", [measured.replace("400ms", "375ms")], "keep", None),
        ("conflict", [measured, claim], "confirm_source", None),
    ]
    observations = []
    async with Client(url, timeout=30) as client:
        for case, lines, action, replacement in scenarios:
            resume = "프로젝트\n" + "\n".join("- " + line for line in lines)
            ledger, _ = await checked_call(
                client, "extract_resume_evidence", {"text": resume}
            )
            inputs = {
                "text": claim,
                "sourceCheck": {"resumeText": resume},
                "facts": [
                    dict(f, verified=True)
                    for f in ledger["facts"]
                    if "철회" not in f["text"]
                ],
            }
            style, wire = await checked_call(client, "style_check", inputs)
            (item,) = style["sourceAssessment"]["items"]
            assert item["action"] == action, case
            assert item.get("replacement") == replacement, case
            span = item["claimSpan"]
            assert claim[span["start"] : span["end"]] == "25%", case
            patches, _ = await checked_call(
                client, "propose_verified_patches", {**inputs, "answerId": "a1"}
            )
            assert [p["after"] for p in patches["patches"]] == (
                [replacement] if replacement else []
            ), case
            observations.append(
                {
                    "case": case,
                    "status": item["status"],
                    "action": action,
                    "styleResponseSha256": hashlib.sha256(wire.encode()).hexdigest(),
                }
            )
    return observations


async def verify(args):
    posting = (FIXTURES / "posting.txt").read_text(encoding="utf-8")
    document = FIXTURES / "resume.pdf"
    if args.text_resume:
        resume = {
            "text": "프로젝트\n- 제가 Python으로 정산 시간과 테스트 12건을 검증했습니다."
        }
    else:
        resume = {
            "filename": document.name,
            "documentBase64": base64.b64encode(document.read_bytes()).decode("ascii"),
        }
    result = await pipeline(args.url, resume, posting)
    for _ in range(2):
        assert await pipeline(args.url, resume, posting) == result
    grounded = await grounded_review(args.url)
    assert await grounded_review(args.url) == grounded
    fixture_a = await application_review(args.url)
    replay = await application_review(args.url)
    assert replay == fixture_a
    source_cases = await source_review(args.url)
    if args.compare_url:
        assert await pipeline(args.compare_url, resume, posting) == result
        assert await grounded_review(args.compare_url) == grounded
        assert await application_review(args.compare_url) == fixture_a
        assert await source_review(args.compare_url) == source_cases
    if args.golden:
        expected = approved_golden_copy(
            json.loads(args.golden.read_text(encoding="utf-8"))
        )
        actual = {name: json.loads(value) for name, value in result.items()}
        for name, observed in actual.items():
            additions = ADDITIVE_FIELDS.get(name, set()) | {
                "dataOrigin",
                "projectedFields",
            }
            for key in additions - expected.get(name, {}).keys():
                observed.pop(key, None)
        assert canonical_json(actual) == canonical_json(expected)
    if args.write_result:
        args.write_result.write_text(
            json.dumps(
                {name: json.loads(value) for name, value in result.items()},
                ensure_ascii=False,
                sort_keys=True,
                indent=2,
            )
            + "\n",
            encoding="utf-8",
        )
    if args.evidence:
        # Only synthetic fixture verdicts and response fingerprints leave the runner.
        source_replay = await source_review(args.url)
        assert source_replay == source_cases
        source_cases = [
            {**case, "replaySha256": replayed["styleResponseSha256"]}
            for case, replayed in zip(source_cases, source_replay, strict=True)
        ]
        calls = []
        for (name, first), (_, second) in zip(fixture_a, replay, strict=True):
            row = {
                "tool": name,
                "firstSha256": hashlib.sha256(first.encode()).hexdigest(),
                "replaySha256": hashlib.sha256(second.encode()).hexdigest(),
            }
            if name == "committee_review":
                result = json.loads(first)["submission"]
                row.update(
                    verdict=result["verdict"],
                    blocking=result["counts"]["blocking"],
                    warnings=result["counts"]["warnings"],
                )
            calls.append(row)
        args.evidence.write_text(
            json.dumps(
                {"fixture": "A", "calls": calls, "sourceCases": source_cases}, indent=2
            )
            + "\n",
            encoding="utf-8",
        )
    print(
        "CareerProof MCP pipeline, evidence cards, revision check, and fixture A replay passed."
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", default="http://127.0.0.1:8000/mcp")
    parser.add_argument("--compare-url")
    parser.add_argument("--text-resume", action="store_true")
    parser.add_argument("--golden", type=Path)
    parser.add_argument("--write-result", type=Path)
    parser.add_argument(
        "--evidence", type=Path, help="Write synthetic fixture A replay evidence"
    )
    asyncio.run(verify(parser.parse_args()))
