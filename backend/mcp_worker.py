"""Handle exactly one validated domain call over stdin/stdout."""

import json
import sys

from backend.mcp_contract import ToolFailure, encode_result
from backend.mcp_tools import call_tool


def main():
    try:
        request = json.load(sys.stdin.buffer)
        value = call_tool(request["name"], request["arguments"])
        payload = encode_result(value)
        output = b'{"ok":true,"value":' + payload + b"}"
    except ToolFailure as error:
        output = encode_result({"ok": False, "value": error.as_dict()})
    except Exception:  # noqa: BLE001 -- hide private input at the process boundary
        error = ToolFailure("UNAVAILABLE", retryable=True)
        output = encode_result({"ok": False, "value": error.as_dict()})
    sys.stdout.buffer.write(output)


if __name__ == "__main__":
    main()
