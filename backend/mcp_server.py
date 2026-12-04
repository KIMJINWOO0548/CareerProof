"""CareerProof MCP server: Streamable HTTP transport over one ``/mcp`` endpoint.

Runs with the Python standard library only (no MCP SDK, no API key) so the Be My
Agent builder can build the repository as-is. The server is stateless: it issues
an optional ``Mcp-Session-Id`` on ``initialize`` but never requires one, keeps no
per-client state and writes nothing to disk. Every tool result depends only on
the request body, which is what the contest's re-run consistency score measures.

Transport behaviour (MCP 2025-03-26 / 2025-06-18):
* ``POST /mcp``  one JSON-RPC message or a batch; replies as ``application/json``
  or ``text/event-stream`` depending on the client's ``Accept`` header.
* ``GET /mcp``   ``405`` - this server offers no server-initiated stream.
* ``DELETE /mcp`` ``200`` - session termination is a no-op.
* ``GET /health`` liveness for the platform.

Run with ``python -m backend.mcp_server`` (``HOST``/``PORT`` env, default 0.0.0.0:8000).
"""

import json
import os
import signal
import sys
import threading
import traceback
import uuid
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from socket import timeout as SocketTimeout

from .mcp_tools import TOOLS, ToolError, call_tool, render

SERVER_NAME = "careerproof-mcp"
SERVER_VERSION = "1.0.0"
PROTOCOL_VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
LATEST_PROTOCOL = PROTOCOL_VERSIONS[0]
MCP_PATH = "/mcp"
BODY_LIMIT = 8 * 1024 * 1024
OUTPUT_LIMIT = 400_000
SOCKET_TIMEOUT = 30
INSTRUCTIONS = (
    "CareerProof 도구 모음입니다. 지원 준비는 보통 이 순서로 진행합니다: "
    "1) extract_resume_evidence로 지원자의 이력서에서 사실 후보를 만들고, "
    "2) import_job_posting으로 공고 요건을 가져온 뒤, "
    "3) match_requirements로 요건별 근거와 부족한 점을 확인합니다. "
    "4) 답변 초안이 있으면 committee_review(5인 루브릭)와 style_check(한국어 AI 문체)로 점검합니다. "
    "모든 도구는 결정적이며 키가 필요 없습니다. 사실 원장에 없는 경험·수치를 만들어 쓰지 말고, "
    "점수는 합격 확률이 아니라 보완 지점으로만 설명하세요."
)
ERRORS = {
    -32700: "JSON-RPC 메시지를 해석할 수 없습니다.",
    -32600: "잘못된 JSON-RPC 요청입니다.",
    -32601: "지원하지 않는 메서드입니다.",
    -32602: "요청 인자가 올바르지 않습니다.",
    -32603: "서버 내부 오류가 발생했습니다.",
}


def _log(message):
    print(f"[careerproof-mcp] {message}", file=sys.stderr, flush=True)


def _error(request_id, code, message=None):
    return {
        "jsonrpc": "2.0",
        "id": request_id,
        "error": {"code": code, "message": message or ERRORS[code]},
    }


def _tool_result(payload, failed=False):
    text = render(payload)
    if len(text) > OUTPUT_LIMIT:
        text = text[:OUTPUT_LIMIT] + "\n…(출력이 길어 잘렸습니다. 입력을 나누어 주세요.)"
    result = {"content": [{"type": "text", "text": text}], "isError": failed}
    if not failed:
        result["structuredContent"] = payload
    return result


class Rpc:
    """JSON-RPC dispatcher. One instance serves every request; no state is kept."""

    def __init__(self):
        self.tool_names = {tool["name"] for tool in TOOLS}

    def message(self, payload):
        """Handle one JSON-RPC message. Returns a response dict or None."""
        if not isinstance(payload, dict) or payload.get("jsonrpc") != "2.0":
            return _error(None, -32600)
        method = payload.get("method")
        if not isinstance(method, str):
            return _error(payload.get("id"), -32600)
        notification = "id" not in payload
        request_id = payload.get("id")
        if notification:
            # notifications/initialized, notifications/cancelled and similar.
            return None
        if not isinstance(request_id, (str, int)) or isinstance(request_id, bool):
            return _error(None, -32600)
        params = payload.get("params", {})
        if params is None:
            params = {}
        if not isinstance(params, dict):
            return _error(request_id, -32602)

        if method == "initialize":
            version = params.get("protocolVersion")
            negotiated = version if version in PROTOCOL_VERSIONS else LATEST_PROTOCOL
            return self._ok(
                request_id,
                {
                    "protocolVersion": negotiated,
                    "capabilities": {"tools": {"listChanged": False}},
                    "serverInfo": {"name": SERVER_NAME, "title": "CareerProof", "version": SERVER_VERSION},
                    "instructions": INSTRUCTIONS,
                },
            )
        if method == "ping":
            return self._ok(request_id, {})
        if method == "tools/list":
            return self._ok(request_id, {"tools": TOOLS})
        if method == "tools/call":
            return self._call(request_id, params)
        if method == "prompts/list":
            return self._ok(request_id, {"prompts": []})
        if method == "resources/list":
            return self._ok(request_id, {"resources": []})
        if method == "resources/templates/list":
            return self._ok(request_id, {"resourceTemplates": []})
        if method == "logging/setLevel":
            return self._ok(request_id, {})
        return _error(request_id, -32601, f"지원하지 않는 메서드입니다: {method}")

    def _ok(self, request_id, result):
        return {"jsonrpc": "2.0", "id": request_id, "result": result}

    def _call(self, request_id, params):
        name = params.get("name")
        if not isinstance(name, str) or name not in self.tool_names:
            return _error(request_id, -32602, f"알 수 없는 도구입니다: {name}")
        arguments = params.get("arguments") or {}
        try:
            payload = call_tool(name, arguments)
        except ToolError as error:
            _log(f"tool {name} rejected: {error.code}")
            return self._ok(
                request_id,
                _tool_result(
                    {"error": error.message, "code": error.code, "tool": name}, failed=True
                ),
            )
        except Exception:  # noqa: BLE001 - keep the transport alive, never leak a stack to the client
            _log(f"tool {name} failed:\n{traceback.format_exc(limit=4)}")
            return self._ok(
                request_id,
                _tool_result(
                    {"error": "도구 실행 중 서버 오류가 발생했습니다. 입력 형식을 확인하세요.", "tool": name},
                    failed=True,
                ),
            )
        _log(f"tool {name} ok")
        return self._ok(request_id, _tool_result(payload))

    def body(self, payload):
        """Handle a parsed body (object or batch). Returns (responses, is_batch)."""
        if isinstance(payload, list):
            if not payload:
                return [_error(None, -32600)], True
            replies = [self.message(item) for item in payload]
            return [reply for reply in replies if reply is not None], True
        reply = self.message(payload)
        return ([reply] if reply else []), False


def encode(responses, event_stream, is_batch=False):
    if event_stream:
        return "".join(
            f"event: message\ndata: {json.dumps(item, ensure_ascii=False, separators=(',', ':'))}\n\n"
            for item in responses
        ).encode("utf-8")
    if len(responses) == 1 and not is_batch:
        return json.dumps(responses[0], ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return json.dumps(responses, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def wants_event_stream(accept):
    if not accept:
        return False
    lowered = accept.lower()
    return "text/event-stream" in lowered


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = SERVER_NAME
    sys_version = SERVER_VERSION
    timeout = 65
    rpc = Rpc()

    def handle_error(self, request, client_address):
        # A public endpoint sees dropped connections; keep stderr free of tracebacks.
        _log(f"connection error from {client_address[0]}")

    def log_message(self, fmt, *args):  # keep default logging quiet and PII-free
        _log(f"{self.command} {self.path.split('?')[0]} {args[1] if len(args) > 1 else ''}".strip())

    def _common_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Expose-Headers", "Mcp-Session-Id, MCP-Protocol-Version")

    def _send(self, status, body=b"", content_type="application/json; charset=utf-8", extra=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self._common_headers()
        for name, value in (extra or {}).items():
            self.send_header(name, value)
        self.end_headers()
        if body:
            self.wfile.write(body)

    def _json(self, status, payload, extra=None):
        self._send(status, json.dumps(payload, ensure_ascii=False).encode("utf-8"), extra=extra)

    def do_OPTIONS(self):  # noqa: N802 - http.server naming
        self.send_response(HTTPStatus.NO_CONTENT)
        self.send_header("Allow", "POST, GET, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Methods", "POST, GET, DELETE, OPTIONS")
        self.send_header(
            "Access-Control-Allow-Headers",
            "Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID",
        )
        self.send_header("Access-Control-Max-Age", "86400")
        self.send_header("Content-Length", "0")
        self._common_headers()
        self.end_headers()

    def do_GET(self):  # noqa: N802
        path = self.path.split("?", 1)[0]
        if path in ("/health", "/healthz"):
            self._json(HTTPStatus.OK, {"status": "ok", "server": SERVER_NAME, "version": SERVER_VERSION})
            return
        if path == "/":
            self._json(
                HTTPStatus.OK,
                {
                    "server": SERVER_NAME,
                    "version": SERVER_VERSION,
                    "transport": "streamable-http",
                    "endpoint": MCP_PATH,
                    "tools": [tool["name"] for tool in TOOLS],
                },
            )
            return
        if path == MCP_PATH:
            self._send(
                HTTPStatus.METHOD_NOT_ALLOWED,
                json.dumps({"error": "이 서버는 GET 스트림을 제공하지 않습니다. POST /mcp 를 사용하세요."}, ensure_ascii=False).encode("utf-8"),
                extra={"Allow": "POST, DELETE"},
            )
            return
        self._json(HTTPStatus.NOT_FOUND, {"error": "not_found"})

    def do_DELETE(self):  # noqa: N802
        if self.path.split("?", 1)[0] == MCP_PATH:
            self._send(HTTPStatus.OK, b"", extra={})
            return
        self._json(HTTPStatus.NOT_FOUND, {"error": "not_found"})

    def do_POST(self):  # noqa: N802
        path = self.path.split("?", 1)[0]
        if path != MCP_PATH:
            self._json(HTTPStatus.NOT_FOUND, {"error": "not_found"})
            return
        content_type = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
        if content_type not in ("application/json", "application/json-rpc"):
            self.close_connection = True
            self._json(
                HTTPStatus.UNSUPPORTED_MEDIA_TYPE,
                {"error": "Content-Type은 application/json 이어야 합니다."},
            )
            return
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = -1
        if length < 0:
            self._json(HTTPStatus.BAD_REQUEST, {"error": "Content-Length를 확인하세요."})
            return
        if length > BODY_LIMIT:
            self.close_connection = True
            self._json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"error": "요청 본문이 8MiB를 넘습니다."})
            return
        self.connection.settimeout(SOCKET_TIMEOUT)
        try:
            raw = self.rfile.read(length) if length else b""
        except (OSError, SocketTimeout):
            self._json(HTTPStatus.REQUEST_TIMEOUT, {"error": "요청 본문을 읽지 못했습니다."})
            return
        try:
            payload = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, ValueError, RecursionError):
            self._json(
                HTTPStatus.BAD_REQUEST,
                _error(None, -32700),
            )
            return
        event_stream = wants_event_stream(self.headers.get("Accept"))
        extra = {}
        if isinstance(payload, dict) and payload.get("method") == "initialize":
            extra["Mcp-Session-Id"] = uuid.uuid4().hex
            requested = (payload.get("params") or {}).get("protocolVersion")
            if requested in PROTOCOL_VERSIONS:
                extra["MCP-Protocol-Version"] = requested
        responses, is_batch = self.rpc.body(payload)
        if not responses:
            self._send(HTTPStatus.ACCEPTED, b"", extra=extra)
            return
        body = encode(responses, event_stream, is_batch)
        content_type = "text/event-stream; charset=utf-8" if event_stream else "application/json; charset=utf-8"
        self._send(HTTPStatus.OK, body, content_type=content_type, extra=extra)


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def serve(host="0.0.0.0", port=8000):
    httpd = Server((host, port), Handler)
    _log(f"listening on http://{host}:{port}{MCP_PATH} ({len(TOOLS)} tools)")

    def stop(signum, _frame):
        _log(f"signal {signum}: shutting down")
        # shutdown() must run outside the thread that called serve_forever().
        threading.Thread(target=httpd.shutdown, daemon=True).start()

    for signal_name in ("SIGTERM", "SIGINT"):
        if hasattr(signal, signal_name):
            try:
                signal.signal(getattr(signal, signal_name), stop)
            except ValueError:
                pass
    try:
        httpd.serve_forever(poll_interval=0.5)
    finally:
        httpd.server_close()
    return 0


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    host = os.environ.get("HOST", "0.0.0.0")
    try:
        port = int(os.environ.get("PORT", "8000"))
    except ValueError:
        port = 8000
    for index, value in enumerate(argv):
        if value in ("--host", "-H") and index + 1 < len(argv):
            host = argv[index + 1]
        if value in ("--port", "-p") and index + 1 < len(argv):
            try:
                port = int(argv[index + 1])
            except ValueError:
                pass
    if not 0 < port < 65536:
        print("PORT는 1~65535 사이여야 합니다.", file=sys.stderr)
        return 2
    return serve(host, port)


if __name__ == "__main__":
    raise SystemExit(main())
