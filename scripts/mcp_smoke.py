"""Smoke-test a running CareerProof MCP server over Streamable HTTP.

Used by CI after building Dockerfile.mcp and usable by hand:

    python scripts/mcp_smoke.py --url http://127.0.0.1:8000/mcp

It performs the real client handshake (initialize, notifications/initialized,
tools/list, tools/call) and exits non-zero on the first mismatch.
"""

import argparse
import json
import sys
import urllib.error
import urllib.request

HEADERS = {
    "Content-Type": "application/json",
    "Accept": "application/json, text/event-stream",
    "MCP-Protocol-Version": "2025-06-18",
}


def post(url, payload, headers=None):
    data = json.dumps(payload).encode("utf-8")
    request = urllib.request.Request(url, data=data, headers={**HEADERS, **(headers or {})}, method="POST")
    with urllib.request.urlopen(request, timeout=15) as response:
        body = response.read()
        content_type = response.headers.get("Content-Type", "")
        session = response.headers.get("Mcp-Session-Id")
    if not body:
        return None, content_type, session
    text = body.decode("utf-8")
    if content_type.startswith("text/event-stream"):
        events = [line[6:] for line in text.splitlines() if line.startswith("data: ")]
        return json.loads(events[-1]) if events else None, content_type, session
    return json.loads(text), content_type, session


def call(url, name, arguments):
    reply, _, _ = post(
        url,
        {
            "jsonrpc": "2.0",
            "id": f"smoke-{name}",
            "method": "tools/call",
            "params": {"name": name, "arguments": arguments},
        },
    )
    return reply


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8000/mcp")
    options = parser.parse_args()
    url = options.url

    health = url.rsplit("/mcp", 1)[0] + "/health"
    with urllib.request.urlopen(health, timeout=10) as response:
        status = json.loads(response.read())
    assert status.get("status") == "ok", status
    print(f"health ok: {status}")

    reply, content_type, session = post(
        url,
        {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": "2025-06-18",
                "capabilities": {},
                "clientInfo": {"name": "careerproof-smoke", "version": "1"},
            },
        },
    )
    result = reply["result"]
    assert result["protocolVersion"] == "2025-06-18", result
    assert session, "initialize must issue Mcp-Session-Id"
    print(f"initialize ok ({content_type}, session {session[:8]}…)")

    post(url, {"jsonrpc": "2.0", "method": "notifications/initialized"}, {"Mcp-Session-Id": session})
    reply, _, _ = post(url, {"jsonrpc": "2.0", "id": 2, "method": "tools/list"}, {"Mcp-Session-Id": session})
    names = [tool["name"] for tool in reply["result"]["tools"]]
    expected = [
        "extract_resume_evidence",
        "import_job_posting",
        "match_requirements",
        "committee_review",
        "style_check",
    ]
    assert names == expected, names
    print(f"tools/list ok: {', '.join(names)}")

    resume = "경력\n회사 · 개발자 (2024.01–2025.01)\n- C++ 기반 도구를 구현했습니다.\n- 로그 분석으로 장애 시간을 30% 단축했습니다.\n"
    reply = call(url, "extract_resume_evidence", {"text": resume})
    payload = reply["result"]
    assert not payload["isError"], payload
    facts = payload["structuredContent"]["facts"]
    assert facts and facts[0]["verified"] is False, facts
    print(f"extract_resume_evidence ok: {len(facts)} facts")

    reply = call(url, "import_job_posting", {"text": "주요업무\n- C++ 개발\n\n자격요건\n- C++ 경험 1년 이상\n"})
    posting = reply["result"]["structuredContent"]
    assert posting["requirements"], posting
    print(f"import_job_posting ok: {len(posting['requirements'])} requirements")

    reply = call(
        url,
        "match_requirements",
        {"facts": facts, "requirements": [row["text"] for row in posting["requirements"]]},
    )
    matching = reply["result"]["structuredContent"]
    assert matching["coverage"]["scored"] >= 1, matching
    print(f"match_requirements ok: {matching['coverage']}")

    reply = call(
        url,
        "committee_review",
        {"answers": [{"title": "지원 동기", "text": "저는 장비 제어 소프트웨어를 개발했습니다. " * 12}]},
    )
    review = reply["result"]["structuredContent"]
    assert review["total"]["max"] == 100 and len(review["personas"]) == 5, review["total"]
    print(f"committee_review ok: {review['total']}")

    reply = call(url, "style_check", {"text": "이를 통해 역량을 함양했습니다. " * 30})
    style = reply["result"]["structuredContent"]
    assert style["total"] is not None, style
    print(f"style_check ok: total {style['total']}")

    first, _, _ = post(url, {"jsonrpc": "2.0", "id": 9, "method": "tools/call",
                             "params": {"name": "style_check", "arguments": {"text": "같은 문장입니다. " * 40}}})
    second, _, _ = post(url, {"jsonrpc": "2.0", "id": 9, "method": "tools/call",
                              "params": {"name": "style_check", "arguments": {"text": "같은 문장입니다. " * 40}}})
    assert first == second, "the same call must return the same bytes"
    print("determinism ok: identical bytes on repeat")
    print("MCP smoke test passed")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (AssertionError, KeyError, urllib.error.URLError) as error:
        print(f"MCP smoke test failed: {error!r}", file=sys.stderr)
        raise SystemExit(1)
