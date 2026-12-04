GET {{base_url}}/health
HTTP 200
[Asserts]
jsonpath "$.status" == "ok"

POST {{base_url}}/mcp
Content-Type: application/json
Accept: application/json, text/event-stream
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"CareerProof Hurl","version":"1"}}}
HTTP 200
[Asserts]
header "mcp-session-id" not exists
jsonpath "$.result.protocolVersion" == "2025-06-18"

POST {{base_url}}/mcp
Content-Type: application/json
Accept: application/json, text/event-stream
MCP-Protocol-Version: 2025-06-18
{"jsonrpc":"2.0","method":"notifications/initialized"}
HTTP 202

POST {{base_url}}/mcp
Content-Type: application/json
Accept: application/json, text/event-stream
MCP-Protocol-Version: 2025-06-18
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
HTTP 200
[Asserts]
jsonpath "$.result.tools" count == 5

POST {{base_url}}/mcp
Content-Type: application/json
Accept: application/json, text/event-stream
MCP-Protocol-Version: 2025-06-18
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"style_check","arguments":{"text":"테스트 12건을 검증했습니다."}}}
HTTP 200
[Asserts]
jsonpath "$.result.isError" == false
jsonpath "$.result.structuredContent.abstain" == true
jsonpath "$.result.structuredContent.draftDigest" matches "^[a-f0-9]{64}$"
jsonpath "$.result.structuredContent.revisionCheck" not exists
jsonpath "$.result.structuredContent.numericEvidence.status" == "review_required"
jsonpath "$.result.structuredContent.numericEvidence.checks[0].claim" == "12건"
jsonpath "$.result.structuredContent.numericEvidence.checks[0].replacement" not exists

GET {{base_url}}/mcp
Accept: text/event-stream
HTTP 405

POST {{base_url}}/mcp
Content-Type: application/json
Accept: application/json, text/event-stream
Origin: https://unexpected.example
{"jsonrpc":"2.0","id":4,"method":"tools/list"}
HTTP 403

POST {{base_url}}/mcp
Content-Type: application/json
Accept: application/json, text/event-stream
file, oversized.json;
HTTP 413
