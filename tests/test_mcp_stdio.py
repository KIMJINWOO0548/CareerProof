import json
import subprocess
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest.mock import patch

from backend.__main__ import LocalApp

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "careerproof_mcp.py"


def request(method, req_id=None, **params):
    message = {"jsonrpc": "2.0", "method": method, "params": params}
    if req_id is not None:
        message["id"] = req_id
    return json.dumps(message).encode() + b"\n"


def handshake(version="2025-11-25"):
    return request("initialize", 1, protocolVersion=version, capabilities={},
                   clientInfo={"name": "test", "version": "1"}) + request("notifications/initialized")


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.received.append((self.path, self.headers, data))
        code = data["code"]
        if code == "redirect":
            self.send_response(307)
            self.send_header("Location", f"http://127.0.0.1:{self.server.server_port}/other")
            self.end_headers()
            return
        self.send_response(404 if code == "invalid" else 200)
        self.end_headers()
        if code == "invalid":
            self.wfile.write(b"private-error-detail")
        elif code == "oversized":
            self.wfile.write(b"x" * (1024 * 1024 + 1))
        elif self.path == "/api/agent/read":
            self.wfile.write(json.dumps({"instructions": "Use the confirmed facts.",
                                         "context": {"facts": [{"id": "F1", "text": "확인한 사실"}]},
                                         "private": "omit"}).encode())
        else:
            self.wfile.write(b'{"status":"received"}')


class BridgeTest(unittest.TestCase):
    def run_bridge(self, wire):
        proc = subprocess.run(
            [sys.executable, str(SCRIPT), "--port", str(self.server.server_port)],
            input=wire, capture_output=True, timeout=30, check=False,
        )
        self.assertEqual(proc.stderr, b"")
        self.assertEqual(proc.returncode, 0)
        return [json.loads(line) for line in proc.stdout.splitlines()]


class McpStdioTest(BridgeTest):
    def setUp(self):
        self.server = HTTPServer(("127.0.0.1", 0), Handler)
        self.server.received = []
        thread = threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True)
        thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(self.server.shutdown)

    def test_tools_round_trip(self):
        args = {"code": "test", "text": "검토용 초안", "factIds": ["F1"]}
        replies = self.run_bridge(handshake() + request("ping", 2) + request("tools/list", 3)
            + request("tools/call", 4, name="read_writing_task", arguments={"code": "test"})
            + request("tools/call", 5, name="submit_draft", arguments=args))
        self.assertEqual([r["id"] for r in replies], [1, 2, 3, 4, 5])
        self.assertEqual(replies[0]["result"]["capabilities"], {"tools": {}})
        self.assertEqual(replies[1]["result"], {})
        tools = replies[2]["result"]["tools"]
        self.assertEqual(
            [t["name"] for t in tools],
            [
                "read_writing_task",
                "check_draft",
                "submit_draft",
                "parse_posting",
                "generate_draft",
                "review_draft",
                "interview_questions",
                "evaluate_answer",
                "company_brief",
            ],
        )
        self.assertTrue(tools[1]["annotations"]["readOnlyHint"])
        self.assertEqual(tools[1]["inputSchema"], tools[2]["inputSchema"])
        task, receipt = [json.loads(r["result"]["content"][0]["text"]) for r in replies[3:]]
        self.assertEqual(set(task), {"context", "instructions"})
        self.assertEqual(task["context"]["facts"][0]["text"], "확인한 사실")
        self.assertEqual(receipt, {"status": "received"})
        calls = self.server.received
        self.assertEqual([(p, d) for p, _, d in calls], [
            ("/api/agent/read", {"code": "test"}),
            ("/api/agent/submit", {"code": "test", "draft": {"text": args["text"], "factIds": ["F1"]}})])
        for _, headers, _ in calls:
            host = f"127.0.0.1:{self.server.server_port}"
            self.assertEqual(headers["Host"], host)
            self.assertEqual(headers["Origin"], "http://" + host)
            self.assertEqual(headers["X-CareerProof-Request"], "1")
            self.assertIsNone(headers["Authorization"])

    def test_negotiation_and_errors(self):
        replies = self.run_bridge(request("tools/list", 0) + handshake("future") + request("unknown", 2)
            + request("tools/call", 3, name="unknown") + request("notifications/ignored")
            + request("tools/call", 4, name="submit_draft", arguments={"code": "test"}))
        self.assertEqual(replies[0]["error"]["code"], -32002)
        self.assertEqual(replies[1]["result"]["protocolVersion"], "2025-11-25")
        self.assertEqual([r["error"]["code"] for r in replies[2:4]], [-32601, -32602])
        self.assertTrue(replies[4]["result"]["isError"])
        self.assertEqual(self.server.received, [])
        self.assertEqual(self.run_bridge(handshake("2025-06-18"))[0]["result"]["protocolVersion"], "2025-06-18")

    def test_local_draft_is_confined_to_verified_selected_evidence(self):
        facts = [
            {
                "id": "one",
                "text": "Python으로 정산 업무를 자동화했습니다.",
                "verified": True,
            },
            {
                "id": "two",
                "text": "React를 개발해 지연을 89% 줄였습니다.",
                "verified": True,
            },
            {"id": "three", "text": "Redis를 운영했습니다.", "verified": False},
        ]
        inputs = {
            "question": "React로 99% 성과를 낸 경험을 설명해 주세요.",
            "limit": 500,
            "facts": facts,
            "selectedIds": ["one"],
        }
        wire = handshake()
        for i, changes in enumerate(
            [
                {},
                {"selectedIds": ["three"]},
                {"selectedIds": ["missing"]},
                {"selectedIds": ["one", "one"]},
                {"selectedIds": []},
                {"facts": [facts[0], facts[0]]},
                {"facts": [{**facts[0], "verified": 1}]},
                {"limit": True},
                {"limit": 50001},
                {"limit": 0},
            ],
            2,
        ):
            wire += request(
                "tools/call", i, name="generate_draft", arguments={**inputs, **changes}
            )
        _, accepted, *invalid = self.run_bridge(wire)
        reply = accepted["result"]
        self.assertFalse(reply["isError"])
        output = reply["structuredContent"]
        self.assertEqual(output, json.loads(reply["content"][0]["text"]))
        self.assertIn("Python", output["text"])
        self.assertNotRegex(str(output), "React|Redis|89|99")
        self.assertEqual(output["sentences"][0]["factIds"], ["one"])
        self.assertTrue(all(r["result"]["isError"] for r in invalid))
        self.assertEqual(self.server.received, [])

    def test_review_is_advisory_and_masks_contact_details(self):
        inputs = {
            "posting": "자격요건\nPython 개발 경험",
            "question": "기술을 적용한 경험을 작성하세요.",
            "limit": 500,
            "text": "Python을 활용해 지연을 93% 줄였습니다. 연락처는 010-1234-9876입니다.",
            "facts": [
                {
                    "id": "one",
                    "text": "Python으로 정산을 자동화했습니다.",
                    "verified": True,
                },
            ],
            "selectedIds": ["one"],
        }
        _, result = self.run_bridge(
            handshake()
            + request("tools/call", 2, name="review_draft", arguments=inputs)
        )
        reply = result["result"]
        self.assertFalse(reply["isError"])
        self.assertNotIn("1234-9876", str(reply))
        report = reply["structuredContent"]
        self.assertEqual(report, json.loads(reply["content"][0]["text"]))
        self.assertFalse(report["pass"])
        self.assertGreater(report["risk"], 0)
        self.assertTrue(report["issues"])
        self.assertEqual(len({card["persona"] for card in report["feedback"]}), 4)
        self.assertEqual(report["requirements"][0]["status"], "missing")
        self.assertEqual(report["requirements"][0]["factIds"], [])
        for key in ("score", "fit", "specificity", "writing", "risk"):
            self.assertIn(report[key], range(101))
        for finding in report["issues"] + report["feedback"]:
            self.assertLessEqual(finding["start"], finding["end"])
            self.assertNotIn("93%", finding.get("suggestion", ""))
        self.assertEqual(self.server.received, [])

    def test_review_without_requirements_returns_null_fit(self):
        inputs = {
            "question": "지원 동기",
            "limit": 500,
            "text": "지원합니다.",
            "posting": "",
            "facts": [],
            "selectedIds": [],
        }
        _, reply = self.run_bridge(
            handshake() + request("tools/call", 2, name="review_draft", arguments=inputs)
        )
        report = reply["result"]["structuredContent"]
        self.assertIsNone(report["fit"])
        self.assertEqual(report["requirements"], [])
        self.assertFalse(report["pass"])

    def test_interview_and_practice_share_only_selected_evidence(self):
        statement = "React로 주문 화면을 개발했습니다."
        shared = {
            "question": "React 개발 경험을 설명하세요.",
            "mode": "job",
            "text": statement,
            "facts": [
                {"id": "one", "text": statement, "verified": True},
                {
                    "id": "two",
                    "text": "Redis로 비용을 80% 줄였습니다.",
                    "verified": True,
                },
            ],
            "selectedIds": ["one"],
        }
        prompt = {**shared, "posting": "자격요건\nReact 개발 경험"}
        practice = {
            **shared,
            "answer": "리더로서 지연을 98% 개선했습니다. 연락처는 pilot@example.test입니다.",
        }
        _, cards, assessment, invalid = self.run_bridge(
            handshake()
            + request("tools/call", 2, name="interview_questions", arguments=prompt)
            + request("tools/call", 3, name="evaluate_answer", arguments=practice)
            + request(
                "tools/call",
                4,
                name="interview_questions",
                arguments={**prompt, "mode": "unknown"},
            )
        )
        self.assertTrue(invalid["result"]["isError"])
        self.assertNotRegex(str([cards, assessment]), "Redis|80%|pilot@example")
        questions = cards["result"]["structuredContent"]["questions"]
        self.assertTrue(questions)
        self.assertTrue(any("one" in q["factIds"] for q in questions))
        for q in questions:
            self.assertTrue(q["question"] and q["intent"] and q["outline"])
            self.assertLessEqual(len(q["example"]), 4)
        result = assessment["result"]["structuredContent"]
        for key in ("score", "grounding", "specificity", "length", "intent"):
            self.assertIn(result[key], range(101))
        self.assertLess(result["grounding"], 100)
        self.assertTrue(result["feedback"])
        self.assertTrue(result["followups"])
        self.assertEqual(self.server.received, [])

    def test_company_brief_cites_only_supplied_sources_and_selected_facts(self):
        inputs = {
            "company": "가상기업",
            "role": "웹 개발자",
            "posting": "주요 업무\nReact 개발\n자격요건\nReact 개발 경험\nLinux 운영 경험",
            "source": "https://www.wanted.co.kr/wd/123",
            "checkedOn": "2025-01-02",
            "facts": [
                {"id": "one", "text": "React로 화면을 개발했습니다.", "verified": True},
                {
                    "id": "two",
                    "text": "Linux 서버를 72대 운영했습니다.",
                    "verified": True,
                },
            ],
            "selectedIds": ["one"],
        }
        invalid = [
            {"checkedOn": "2025-02-30"},
            {"source": "javascript:alert(1)"},
            {"source": "https://secret@example.test/"},
            {"source": "file:///private.txt"},
        ]
        wire = handshake()
        for i, changes in enumerate([{}, *invalid], 2):
            wire += request(
                "tools/call", i, name="company_brief", arguments={**inputs, **changes}
            )
        _, result, *rejected = self.run_bridge(wire)
        self.assertTrue(all(r["result"]["isError"] for r in rejected))
        self.assertNotRegex(str(result), "72대|secret")
        items = result["result"]["structuredContent"]["items"]
        self.assertTrue(
            any(
                row["source"] == inputs["source"]
                and row["checkedOn"] == inputs["checkedOn"]
                for row in items
            )
        )
        self.assertTrue(any("Linux" in row["text"] for row in items))
        self.assertTrue(all(set(row["factIds"]) <= {"one"} for row in items))
        self.assertEqual(self.server.received, [])

    def test_local_posting_tool_is_structured_masked_and_offline(self):
        posting = (
            "자격요건\n- Python 개발 경험\n우대사항\n- C++ 개발 경험\n지원 문항\n"
            "1. 지원 동기를 설명하세요. (1,000자)\n"
            "2. pilot@example.test 팀에서의 역할을 기술하세요. (2000 bytes)"
        )
        _, listing, result = self.run_bridge(
            handshake()
            + request("tools/list", 2)
            + request(
                "tools/call", 3, name="parse_posting", arguments={"text": posting}
            )
        )
        tool = next(
            t for t in listing["result"]["tools"] if t["name"] == "parse_posting"
        )
        self.assertTrue(tool["annotations"]["readOnlyHint"])
        self.assertFalse(tool["annotations"]["openWorldHint"])
        self.assertEqual(tool["inputSchema"]["required"], ["text"])
        self.assertEqual(
            tool["outputSchema"]["required"], ["requirements", "questions"]
        )
        reply = result["result"]
        self.assertFalse(reply["isError"])
        self.assertNotIn("pilot@example.test", str(reply))
        parsed = reply["structuredContent"]
        self.assertEqual(parsed, json.loads(reply["content"][0]["text"]))
        self.assertEqual(
            parsed["requirements"],
            [
                {"text": "Python 개발 경험", "level": "required"},
                {"text": "C++ 개발 경험", "level": "preferred"},
            ],
        )
        self.assertEqual(
            parsed["questions"][0], {"title": "지원 동기를 설명하세요.", "limit": 1000}
        )
        self.assertIsNone(parsed["questions"][1]["limit"])
        self.assertEqual(self.server.received, [])

    def test_local_tool_rejects_unknown_fields_blank_and_oversized_inputs(self):
        wire = handshake()
        for i, args in enumerate(
            (
                {"text": "  "},
                {"text": "a" * 50001},
                {"text": 5},
                {"text": "secret", "path": "private"},
                {"url": "https://example.test"},
                {"text": "secret", "code": "test"},
            ),
            2,
        ):
            wire += request("tools/call", i, name="parse_posting", arguments=args)
        replies = self.run_bridge(wire + request("ping", 8))
        self.assertTrue(all(r["result"]["isError"] for r in replies[1:-1]))
        self.assertNotIn("secret", str(replies))
        self.assertEqual(replies[-1]["result"], {})
        self.assertEqual(self.server.received, [])

    def test_http_failure_and_framing_recovery(self):
        wire = handshake() + b'x' * (1024 * 1024 + 10) + b'\n{\n'
        for i, code in enumerate(("redirect", "invalid", "oversized")):
            wire += request("tools/call", i + 4, name="read_writing_task", arguments={"code": code})
        replies = self.run_bridge(wire + request("ping", 7))
        self.assertEqual([r["error"]["code"] for r in replies[1:3]], [-32600, -32700])
        self.assertTrue(all(r["result"]["isError"] for r in replies[3:6]))
        self.assertNotIn("private-error-detail", str(replies))
        self.assertEqual([p for p, _, _ in self.server.received], ["/api/agent/read"] * 3)
        self.assertEqual(replies[-1]["result"], {})


class DraftCheckTest(BridgeTest):
    def setUp(self):
        self.server = LocalApp(("127.0.0.1", 0), desktop_secret="b" * 64)
        thread = threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.02})
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.tasks = self.server.agent_tasks
        self.task = self.tasks.start("owner", {
            "question": "비공개회사에서 한 일",
            "charLimit": 6,
            "redactTerms": ["비공개회사"],
            "facts": [
                {"id": "a", "text": "pilot@example.test 에 알리고 12건 처리"},
                {"id": "b", "text": "처리율 12% 개선"},
            ],
        })
        self.code = {"code": self.task["code"]}
        self.mask = self.task["preview"]["question"].split("에서")[0]

    def invoke(self, *calls):
        wire = handshake()
        for i, (name, args) in enumerate(calls, 2):
            wire += request("tools/call", i, name=name, arguments={**self.code, **args})
        replies = self.run_bridge(wire)
        return [response["result"] for response in replies[1:]]

    def test_checks_use_only_selected_masked_facts_and_leave_submission_open(self):
        draft = {"text": self.mask + " 12% 개선", "factIds": ["a"]}
        first, read, bad, good = self.invoke(
            ("check_draft", draft),
            ("read_writing_task", {}),
            ("check_draft", draft),
            ("check_draft", {**draft, "factIds": ["b"]}),
        )
        self.assertTrue(first["isError"])
        self.assertFalse(read["isError"])
        result = bad["structuredContent"]
        self.assertEqual(result, json.loads(bad["content"][0]["text"]))
        self.assertEqual(result["status"], "checked")
        self.assertEqual((result["chars"], result["charLimit"], result["overBy"]), (8, 6, 2))
        self.assertTrue(result["hasMasks"])
        self.assertEqual(result["unsupportedNumber"], "12%")
        self.assertEqual({issue["code"] for issue in result["issues"]},
                         {"count_limit", "unsupported_number", "masked_text"})
        self.assertIsNone(good["structuredContent"]["unsupportedNumber"])
        for literal in ("비공개회사", "pilot@example.test", "CPMASK_", self.code["code"]):
            self.assertNotIn(literal, json.dumps([bad, good], ensure_ascii=False))
        self.assertEqual(self.tasks.handle("result", self.code, "owner"), {"status": "pending"})
        self.assertFalse(self.tasks.tasks[self.code["code"]].claimed)
        final = {"text": self.mask + " 12건", "factIds": ["a"]}
        submitted, late = self.invoke(("submit_draft", final), ("check_draft", draft))
        self.assertFalse(submitted["isError"])
        self.assertTrue(late["isError"])
        restored = self.tasks.handle("result", self.code, "owner")
        self.assertEqual(restored["text"], "비공개회사 12건")

    def test_check_does_not_compare_guesses_to_restored_values(self):
        def check(text, refs=("a",)):
            return "check_draft", {"text": text, "factIds": list(refs)}

        _, exact, guess, unknown_id, forged, duplicate, emoji = self.invoke(
            ("read_writing_task", {}),
            check("비공개회사"), check("마스킹가설"),
            check("12건", ["foreign"]), check("[CPMASK_other_1]"), check("12건", ["a", "a"]),
            check("👩‍💻 12건"),
        )
        self.assertEqual(exact, guess)
        self.assertEqual(exact["structuredContent"]["issues"], [])
        self.assertTrue(all(row["isError"] for row in (unknown_id, forged, duplicate)))
        self.assertEqual(emoji["structuredContent"]["chars"], 5)
        self.tasks.handle("cancel", self.code, "owner")
        self.assertTrue(self.invoke(check("12건"))[0]["isError"])

    def test_checker_timeout_reports_retry_and_preserves_pending_task(self):
        from backend.workers import COMMAND_WAIT

        original = subprocess.run
        limits = []

        def delayed_worker(command, **kwargs):
            if "--check-draft" in command:
                limits.append(kwargs["timeout"])
                raise subprocess.TimeoutExpired(command, kwargs["timeout"])
            return original(command, **kwargs)

        draft = {"text": "12건", "factIds": ["a"]}
        with patch("backend.workers.subprocess.run", side_effect=delayed_worker):
            _, reply = self.invoke(("read_writing_task", {}), ("check_draft", draft))
        self.assertEqual(limits, [COMMAND_WAIT])
        self.assertTrue(reply["isError"])
        self.assertIn("timed out", reply["content"][0]["text"])
        self.assertEqual(
            self.tasks.handle("result", self.code, "owner"), {"status": "pending"}
        )

    def test_check_cannot_publish_after_revocation_or_worker_failure(self):
        from backend.drafts import DraftError

        self.tasks.handle("read", self.code)
        payload = {**self.code, "draft": {"text": "12건", "factIds": ["a"]}}
        with patch.object(self.server.workers, "available", False):
            checked, = self.invoke(("check_draft", payload["draft"]))
            self.assertTrue(checked["isError"])
        self.assertEqual(self.tasks.handle("result", self.code, "owner"), {"status": "pending"})

        def revoke(*args, **kwargs):
            self.tasks.handle("cancel", self.code, "owner")
            return {}

        with patch.object(self.tasks, "checker", side_effect=revoke), self.assertRaises(DraftError) as error:
            self.tasks.handle("check", payload)
        self.assertEqual(error.exception.status, 404)


if __name__ == "__main__":
    unittest.main()
