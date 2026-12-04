"""Exercise the builder pipeline through the FastMCP client."""

import argparse
import asyncio
import base64
import json
from pathlib import Path

from fastmcp import Client

FIXTURES = Path(__file__).resolve().parents[1] / "tests/fixtures/mcp"
ANSWER = "제가 Python으로 정산 데이터를 비교하고 테스트 12건을 검증했습니다."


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
            result = await client.call_tool_mcp(name, arguments)
            assert not result.is_error, (name, result.content)
            text = result.content[0].text
            assert result.structured_content == json.loads(text)
            rendered[name] = text
            return result.structured_content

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
        failed = await client.call_tool_mcp(
            "import_job_posting", {"url": "https://example.test/jobs"}
        )
        assert failed.is_error is True and failed.structured_content is None
        assert json.loads(failed.content[0].text)["code"] == "SNAPSHOT_REQUIRED"
        rendered["error"] = failed.content[0].text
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
    if args.compare_url:
        assert await pipeline(args.compare_url, resume, posting) == result
    if args.golden:
        expected = json.loads(args.golden.read_text(encoding="utf-8"))
        assert {
            name: json.dumps(
                value, ensure_ascii=False, sort_keys=True, separators=(",", ":")
            )
            for name, value in expected.items()
        } == result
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
    print("CareerProof MCP pipeline and replay passed.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", default="http://127.0.0.1:8000/mcp")
    parser.add_argument("--compare-url")
    parser.add_argument("--text-resume", action="store_true")
    parser.add_argument("--golden", type=Path)
    parser.add_argument("--write-result", type=Path)
    asyncio.run(verify(parser.parse_args()))
