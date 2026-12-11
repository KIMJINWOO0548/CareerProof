"""Stateless MCP transport and per-request process supervision."""

import asyncio
import ctypes
import json
import logging
import os
import shutil
import signal
import sys
from contextlib import suppress

import uvicorn
from fastmcp import FastMCP
from fastmcp.server.dependencies import get_http_request
from fastmcp.tools.base import Tool, ToolResult
from starlette.datastructures import Headers, MutableHeaders
from starlette.middleware import Middleware
from starlette.responses import JSONResponse, Response

from backend.mcp_contract import (
    DEADLINES,
    PUBLIC_TOOLS,
    ToolFailure,
    encode_result,
    tool_timeout,
)
from backend.mcp_tools import verify_assets
from backend.mcp_wire import LONG_RUN

BODY_LIMIT = 8 * 1024 * 1024
RESPONSE_LIMIT = 2 * 1024 * 1024
READ_TIMEOUT = 15
WORKER = (sys.executable, "-m", "backend.mcp_worker")


def failure(code):
    return ToolFailure(code, retryable=code in ("TIMEOUT", "UNAVAILABLE")).as_dict()


def failed_response(request_id, code):
    text = encode_result(failure(code)).decode()
    result = {"isError": True, "content": [{"type": "text", "text": text}]}
    return JSONResponse({"jsonrpc": "2.0", "id": request_id, "result": result})


async def terminate(process):
    if os.name == "posix":
        with suppress(ProcessLookupError):
            os.killpg(process.pid, signal.SIGKILL)
    elif process.returncode is None:
        with suppress(ProcessLookupError):
            process.kill()
    # Drain buffered stdout so a cancelled communicate() cannot stall wait().
    if process.stdout is not None:
        await process.stdout.read()
    await process.wait()
    if sys.platform.startswith("linux"):
        # Orphaned grandchildren are adopted by the ASGI process (subreaper).
        while True:
            try:
                pid, _ = os.waitpid(-process.pid, os.WNOHANG)  # noqa: ASYNC222 -- nonblocking
            except ChildProcessError:
                break
            if not pid:
                await asyncio.sleep(0.005)


async def execute(name, arguments):
    data = json.dumps({"name": name, "arguments": arguments}).encode()
    spawn = asyncio.create_task(
        asyncio.create_subprocess_exec(
            *WORKER,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
            start_new_session=os.name == "posix",
        )
    )
    try:
        process = await asyncio.shield(spawn)
        output, _ = await process.communicate(data)
        if process.returncode:
            return False, failure("UNAVAILABLE")
        record = json.loads(output)
        if not record["ok"] and record["value"]["code"] in {
            "INTERNAL_ERROR",
            "OUTPUT_INVALID",
        }:
            logging.getLogger(__name__).error(
                "MCP %s failed: %s (%s)",
                name,
                record["value"]["code"],
                record.get("exceptionType", "contract"),
            )
        return record["ok"], record["value"]
    finally:
        process = await spawn
        cleanup = asyncio.create_task(terminate(process))
        try:
            await asyncio.shield(cleanup)
        except asyncio.CancelledError:
            await cleanup
            raise


class DomainTool(Tool):
    async def run(self, arguments):
        state = get_http_request().state
        state.worker = asyncio.create_task(execute(self.name, state.arguments))
        try:
            ok, value = await asyncio.shield(state.worker)
        except (ValueError, KeyError, OSError):
            ok, value = False, failure("UNAVAILABLE")
        return ToolResult(
            content=encode_result(value).decode(),
            structured_content=value if ok else None,
            is_error=not ok,
        )


def rpc_error(request_id, code, message):
    return JSONResponse(
        {
            "jsonrpc": "2.0",
            "id": request_id,
            "error": {"code": code, "message": message},
        }
    )


def classify(message):
    if (
        not isinstance(message, dict)
        or message.get("jsonrpc") != "2.0"
        or not isinstance(message.get("method"), str)
        or ("id" in message and type(message["id"]) not in (int, str))
    ):
        return None, rpc_error(None, -32600, "Invalid request")
    rid = message.get("id")
    if isinstance(rid, str):
        try:
            if (
                LONG_RUN.search(rid)
                or len(json.dumps(rid).encode()) >= RESPONSE_LIMIT - 512
            ):
                return None, rpc_error(None, -32600, "Invalid request ID")
            rid.encode("utf-8")
        except UnicodeError:
            return None, rpc_error(None, -32600, "Invalid request ID")
    method = message["method"]
    if method != "tools/call":
        return None, None
    params = message.get("params")
    if (
        rid is None
        or not isinstance(params, dict)
        or not isinstance(params.get("name"), str)
        or params["name"] not in DEADLINES
        or not isinstance(params.get("arguments", {}), dict)
    ):
        return None, rpc_error(rid, -32602, "Invalid tool call")
    return params["name"], None


def reject_non_json_number(value):
    raise ValueError("Invalid JSON number")


async def read_body(receive):
    body = bytearray()
    async with asyncio.timeout(READ_TIMEOUT):
        while True:
            event = await receive()
            if event["type"] == "http.disconnect":
                return None
            chunk = event.get("body", b"")
            if len(body) + len(chunk) > BODY_LIMIT:
                raise OverflowError
            body.extend(chunk)
            if not event.get("more_body", False):
                return body


async def disconnected(receive):
    while (await receive())["type"] != "http.disconnect":
        pass


class Transport:
    def __init__(self, app):
        self.app = app
        self.active = 0

    async def dispatch(self, scope, receive, body, name, rid, started):
        async def replay():
            nonlocal body
            if body is not None:
                chunk, body = body, None
                return {"type": "http.request", "body": bytes(chunk)}
            await asyncio.Future()

        events = []
        length = 0

        async def collect(event):
            nonlocal length
            length += len(event.get("body", b""))
            if length <= RESPONSE_LIMIT:
                events.append(event)

        if name is None:
            await self.app(scope, replay, collect)
        else:
            operation = asyncio.create_task(self.app(scope, replay, collect))
            watcher = asyncio.create_task(disconnected(receive))
            try:
                deadline = started + tool_timeout(name, scope["state"]["arguments"])
                await asyncio.wait(
                    (operation, watcher),
                    timeout=max(0, deadline - asyncio.get_running_loop().time()),
                    return_when=asyncio.FIRST_COMPLETED,
                )
                if watcher.done():
                    return [], None
                if not operation.done() or asyncio.get_running_loop().time() > deadline:
                    return [], failed_response(rid, "TIMEOUT")
                await operation
            finally:
                operation.cancel()
                watcher.cancel()
                await asyncio.gather(operation, watcher, return_exceptions=True)
                worker = scope.get("state", {}).get("worker")
                if worker:
                    if not worker.done():
                        worker.cancel()
                    await asyncio.gather(worker, return_exceptions=True)
        if length > RESPONSE_LIMIT:
            return [], failed_response(rid, "OUTPUT_TOO_LARGE")
        if name is None and length:
            wire = b"".join(event.get("body", b"") for event in events)
            try:
                error = json.loads(wire).get("error")
            except ValueError:
                error = None
            if error and error.get("code") == -32601:
                return [], rpc_error(rid, -32601, "Method not found")
        return events, None

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["path"] != "/mcp":
            return await self.app(scope, receive, send)
        response = await self.handle(scope, receive, send)
        if response is not None:
            await response(scope, receive, send)

    async def handle(self, scope, receive, send):
        if scope["method"] != "POST":
            return Response(status_code=405, headers={"Allow": "POST"})
        headers = Headers(scope=scope)
        if (
            headers.get("content-type", "").split(";")[0].strip().lower()
            != "application/json"
        ):
            return Response(status_code=415)
        try:
            if int(headers.get("content-length", "0")) > BODY_LIMIT:
                return Response(status_code=413)
            body = await read_body(receive)
        except ValueError:
            return Response(status_code=400)
        except OverflowError:
            return Response(status_code=413)
        except TimeoutError:
            return Response(status_code=408)
        if body is None:
            return None
        started = asyncio.get_running_loop().time()
        try:
            message = json.loads(
                body.decode("utf-8"), parse_constant=reject_non_json_number
            )
        except (ValueError, RecursionError):
            return rpc_error(None, -32700, "Parse error")
        name, rejection = classify(message)
        if rejection:
            return rejection
        if name and self.active >= 4:
            response = failed_response(message["id"], "UNAVAILABLE")
            response.status_code = 429
            response.headers["Retry-After"] = "1"
            return response
        if name:
            # Keep raw applicant data out of SDK parsers and diagnostic messages.
            # The worker validates the original arguments, including invalid Unicode.
            scope.setdefault("state", {})["arguments"] = message["params"].pop(
                "arguments", {}
            )
            body = json.dumps(message).encode()
            # SDK body limits apply to its rewritten envelope. The original
            # incoming wire body has already passed our independent 8 MiB cap.
            forwarded = MutableHeaders(scope=scope)
            forwarded["content-length"] = str(len(body))
            if "transfer-encoding" in forwarded:
                del forwarded["transfer-encoding"]
            self.active += 1
        try:
            events, rejection = await self.dispatch(
                scope, receive, body, name, message.get("id"), started
            )
            if rejection:
                return rejection
            for event in events:
                await send(event)
        finally:
            if name:
                self.active -= 1


def create_app():
    verify_assets()
    if os.environ.get("CAREERPROOF_MCP_HOST") in {"0.0.0.0", "::"} and not json.loads(
        os.environ.get("FASTMCP_HTTP_ALLOWED_HOSTS", "[]")
    ):
        logging.getLogger(__name__).warning(
            "Public bind with loopback-only Host protection. Configure FASTMCP_HTTP_ALLOWED_HOSTS for ingress."
        )
    if sys.platform.startswith("linux"):
        if ctypes.CDLL(None, use_errno=True).prctl(36, 1, 0, 0, 0) != 0:
            raise RuntimeError("Cannot supervise worker descendants")
    server = FastMCP("CareerProof", mask_error_details=True, dereference_schemas=False)
    for tool in PUBLIC_TOOLS:
        server.add_tool(
            DomainTool(
                name=tool["name"],
                description=tool["description"],
                parameters=tool["inputSchema"],
                output_schema=tool["outputSchema"],
                annotations=tool["annotations"],
            )
        )

    @server.custom_route("/health", methods=["GET"])
    async def health(request):
        return JSONResponse({"status": "ok"})

    @server.custom_route("/ready", methods=["GET"])
    async def ready(request):
        pdf_ready = all(shutil.which(binary) for binary in ("pdftotext", "pdfinfo"))
        return JSONResponse(
            {"pdfReady": pdf_ready}, status_code=200 if pdf_ready else 503
        )

    return server.http_app(
        path="/mcp",
        stateless_http=True,
        json_response=True,
        middleware=[Middleware(Transport)],
        host_origin_protection=True,
    )


if __name__ == "__main__":
    logging.getLogger("fastmcp").setLevel(logging.WARNING)
    logging.getLogger("mcp").setLevel(logging.WARNING)
    uvicorn.run(
        create_app(),
        host=os.environ.get("CAREERPROOF_MCP_HOST", "127.0.0.1"),
        port=8000,
        access_log=False,
    )
