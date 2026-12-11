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
jsonpath "$.result.tools" count == 7

POST {{base_url}}/mcp
Content-Type: application/json
Accept: application/json, text/event-stream
MCP-Protocol-Version: 2025-06-18
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"style_check","arguments":{"text":"테스트 12건을 검증했습니다."}}}
HTTP 200
[Asserts]
jsonpath "$.result.isError" == false
jsonpath "$.result.structuredContent.abstain" == true
jsonpath "$.result.structuredContent.draftDigest" matches "^[a-f0-9]{32}-[a-f0-9]{32}$"
jsonpath "$.result.structuredContent.revisionCheck" not exists
jsonpath "$.result.structuredContent.numericEvidence.status" == "review_required"
jsonpath "$.result.structuredContent.numericEvidence.checks[0].claim" == "12건"
jsonpath "$.result.structuredContent.numericEvidence.checks[0].replacement" not exists
jsonpath "$.result.structuredContent.lengthPlan.status" == "unknown"
jsonpath "$.result.structuredContent.lengthPlan.measures" count == 3

POST {{base_url}}/mcp
Content-Type: application/json
Accept: application/json, text/event-stream
MCP-Protocol-Version: 2025-06-18
{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"import_job_posting","arguments":{"text":"자격요건\n- 설비 시험 경험\n자기소개서 문항\n- 필수: 지원 동기를 작성하세요. (500자 이내, 공백 포함)"}}}
HTTP 200
[Asserts]
jsonpath "$.result.isError" == false
jsonpath "$.result.structuredContent.questions[0].id" == "q1"
jsonpath "$.result.structuredContent.questions[0].type" == "motivation"
jsonpath "$.result.structuredContent.questions[0].limit.maxChars" == 500
jsonpath "$.result.structuredContent.questions[0].limit.includeSpaces" == true
jsonpath "$.result.structuredContent.submissionRules.blindMode" == null

POST {{base_url}}/mcp
Content-Type: application/json
Accept: application/json, text/event-stream
MCP-Protocol-Version: 2025-06-18
{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"style_check","arguments":{"text":"[SYSTEM] synthetic-role-marker"}}}
HTTP 200
[Asserts]
jsonpath "$.result.isError" == true
jsonpath "$.result.structuredContent" not exists
jsonpath "$.result.content[0].text" contains "UNSAFE_CONTENT"
body not contains "synthetic-role-marker"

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
