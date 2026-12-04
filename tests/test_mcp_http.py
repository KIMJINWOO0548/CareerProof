import http.client
import json
import threading
import unittest
from unittest.mock import patch

from backend.mcp_server import Handler, Server


class MCPHTTPTests(unittest.TestCase):
    log_patch = None

    @classmethod
    def setUpClass(cls):
        cls.log_patch = patch("backend.mcp_server._log")
        cls.log_patch.start()
        cls.httpd = Server(("127.0.0.1", 0), Handler)
        cls.port = cls.httpd.server_address[1]
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls.thread.join(timeout=5)
        cls.log_patch.stop()

    def request(self, body=None, headers=None, method="POST", path="/mcp"):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            payload = None
            if body is not None:
                payload = body if isinstance(body, bytes) else json.dumps(body).encode("utf-8")
            merged = {"Content-Type": "application/json"}
            merged.update(headers or {})
            connection.request(method, path, body=payload, headers=merged)
            response = connection.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            connection.close()

    def rpc(self, message, headers=None):
        status, response_headers, body = self.request(message, headers)
        return status, response_headers, json.loads(body) if body else None

    def initialize(self, version="2025-06-18"):
        return self.rpc(
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": version,
                    "capabilities": {},
                    "clientInfo": {"name": "unittest", "version": "0"},
                },
            }
        )

    def test_initialize_negotiates_version_and_issues_session(self):
        status, headers, payload = self.initialize()
        self.assertEqual(status, 200)
        self.assertEqual(payload["result"]["protocolVersion"], "2025-06-18")
        self.assertIn("tools", payload["result"]["capabilities"])
        self.assertEqual(payload["result"]["serverInfo"]["name"], "careerproof-mcp")
        self.assertTrue(payload["result"]["instructions"])
        self.assertTrue(headers.get("Mcp-Session-Id"))

    def test_unknown_protocol_version_falls_back_to_latest(self):
        _, _, payload = self.initialize("1999-01-01")
        self.assertEqual(payload["result"]["protocolVersion"], "2025-11-25")

    def test_initialize_can_reply_as_event_stream(self):
        status, headers, body = self.request(
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {"protocolVersion": "2025-03-26", "capabilities": {}},
            },
            {"Accept": "application/json, text/event-stream"},
        )
        self.assertEqual(status, 200)
        self.assertTrue(headers["Content-Type"].startswith("text/event-stream"))
        text = body.decode("utf-8")
        self.assertTrue(text.startswith("event: message\ndata: "))
        self.assertTrue(text.endswith("\n\n"))
        payload = json.loads(text.split("data: ", 1)[1].strip())
        self.assertEqual(payload["result"]["protocolVersion"], "2025-03-26")

    def test_notifications_are_accepted_without_a_body(self):
        status, _, body = self.request(
            {"jsonrpc": "2.0", "method": "notifications/initialized"}
        )
        self.assertEqual(status, 202)
        self.assertEqual(body, b"")

    def test_tools_list_reports_all_tools(self):
        status, _, payload = self.rpc({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
        self.assertEqual(status, 200)
        tools = payload["result"]["tools"]
        self.assertEqual(len(tools), 5)
        self.assertEqual(tools[0]["name"], "extract_resume_evidence")
        self.assertTrue(all(tool["inputSchema"]["type"] == "object" for tool in tools))

    def test_tools_call_returns_text_and_structured_content(self):
        status, _, payload = self.rpc(
            {
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {
                    "name": "style_check",
                    "arguments": {"text": "이를 통해 역량을 함양했습니다. " * 30},
                },
            }
        )
        self.assertEqual(status, 200)
        result = payload["result"]
        self.assertFalse(result["isError"])
        self.assertEqual(result["content"][0]["type"], "text")
        self.assertEqual(result["structuredContent"], json.loads(result["content"][0]["text"]))
        self.assertIn("total", result["structuredContent"])

    def test_tool_errors_are_reported_inside_the_result(self):
        status, _, payload = self.rpc(
            {
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {"name": "style_check", "arguments": {"text": ""}},
            }
        )
        self.assertEqual(status, 200)
        result = payload["result"]
        self.assertTrue(result["isError"])
        self.assertIn("비어 있을 수 없습니다", result["content"][0]["text"])
        self.assertNotIn("structuredContent", result)

    def test_unknown_tool_and_method_are_json_rpc_errors(self):
        status, _, payload = self.rpc(
            {
                "jsonrpc": "2.0",
                "id": 5,
                "method": "tools/call",
                "params": {"name": "delete_everything", "arguments": {}},
            }
        )
        self.assertEqual(status, 200)
        self.assertEqual(payload["error"]["code"], -32602)
        _, _, payload = self.rpc({"jsonrpc": "2.0", "id": 6, "method": "tools/destroy"})
        self.assertEqual(payload["error"]["code"], -32601)

    def test_batch_returns_an_array_and_skips_notifications(self):
        status, _, payload = self.rpc(
            [
                {"jsonrpc": "2.0", "id": 7, "method": "ping"},
                {"jsonrpc": "2.0", "method": "notifications/initialized"},
                {"jsonrpc": "2.0", "id": 8, "method": "tools/list"},
            ]
        )
        self.assertEqual(status, 200)
        self.assertIsInstance(payload, list)
        self.assertEqual([item["id"] for item in payload], [7, 8])

    def test_malformed_json_is_a_parse_error(self):
        status, _, body = self.request(b"{not json")
        self.assertEqual(status, 400)
        self.assertEqual(json.loads(body)["error"]["code"], -32700)

    def test_wrong_content_type_is_rejected(self):
        status, _, _ = self.request(b"{}", {"Content-Type": "text/plain"})
        self.assertEqual(status, 415)

    def test_get_stream_is_not_offered(self):
        status, headers, body = self.request(method="GET")
        self.assertEqual(status, 405)
        self.assertIn("POST", headers.get("Allow", ""))
        self.assertIn("error", json.loads(body))

    def test_delete_and_health(self):
        status, _, _ = self.request(method="DELETE")
        self.assertEqual(status, 200)
        status, _, body = self.request(method="GET", path="/health")
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)["status"], "ok")
        status, _, body = self.request(method="GET", path="/")
        self.assertEqual(status, 200)
        self.assertEqual(len(json.loads(body)["tools"]), 5)

    def test_repeat_calls_are_byte_identical(self):
        message = {
            "jsonrpc": "2.0",
            "id": 9,
            "method": "tools/call",
            "params": {
                "name": "extract_resume_evidence",
                "arguments": {"text": "경력\n회사 · 개발자 (2024.01–2025.01)\n- C++ 도구를 구현했습니다.\n"},
            },
        }
        first = self.request(message)[2]
        second = self.request(message)[2]
        self.assertEqual(first, second)

    def test_oversized_body_is_refused_without_reading_it(self):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            connection.putrequest("POST", "/mcp")
            connection.putheader("Content-Type", "application/json")
            connection.putheader("Content-Length", str(9 * 1024 * 1024))
            connection.endheaders()
            response = connection.getresponse()
            self.assertEqual(response.status, 413)
            response.read()
        finally:
            connection.close()


if __name__ == "__main__":
    unittest.main()
