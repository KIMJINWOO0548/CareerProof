"""Exercise the builder pipeline through the FastMCP client."""

import argparse
import asyncio
import base64
import hashlib
import json
from pathlib import Path

from fastmcp import Client

FIXTURES = Path(__file__).resolve().parents[1] / "tests/fixtures/mcp"
ANSWER = "제가 Python으로 정산 데이터를 비교하고 테스트 12건을 검증했습니다."
V2_ADDITIONS = {
    "import_job_posting": {"questions", "submissionRules"},
    "style_check": {"lengthPlan"},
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
    return value, text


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
        }
        rendered = {}

        async def call(name, **arguments):
            value, rendered[name] = await checked_call(client, name, arguments)
            return value

        resume = await call("extract_resume_evidence", **resume_arguments)
        assert resume["facts"] and all(not item["verified"] for item in resume["facts"])
        if "filename" in resume_arguments:
            assert any(item["page"] == 2 for item in resume["facts"])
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
        assert (
            style["draftDigest"] == hashlib.sha256(ANSWER.encode("utf-8")).hexdigest()
        )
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
        assert not fact["verified"] and "page" not in fact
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
    if args.compare_url:
        assert await pipeline(args.compare_url, resume, posting) == result
        assert await grounded_review(args.compare_url) == grounded
    if args.golden:
        expected = json.loads(args.golden.read_text(encoding="utf-8"))
        actual = {name: json.loads(value) for name, value in result.items()}
        for name, additions in V2_ADDITIONS.items():
            if additions.isdisjoint(expected.get(name, {})):
                for key in additions:
                    del actual[name][key]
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
    print(
        "CareerProof MCP pipeline, evidence cards, revision check, and replay passed."
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", default="http://127.0.0.1:8000/mcp")
    parser.add_argument("--compare-url")
    parser.add_argument("--text-resume", action="store_true")
    parser.add_argument("--golden", type=Path)
    parser.add_argument("--write-result", type=Path)
    asyncio.run(verify(parser.parse_args()))
