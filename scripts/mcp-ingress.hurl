GET {{base_url}}/ready
Host: {{ingress_host}}
HTTP 200
[Asserts]
jsonpath "$.pdfReady" == true

GET {{base_url}}/health
Host: {{ingress_host}}
HTTP 200
[Asserts]
jsonpath "$.status" == "ok"

POST {{base_url}}/mcp
Host: {{ingress_host}}
Content-Type: application/json
Accept: application/json, text/event-stream
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"CareerProof","version":"1"}}}
HTTP 200
[Asserts]
jsonpath "$.result.protocolVersion" == "2025-06-18"

POST {{base_url}}/mcp
Host: {{ingress_host}}
Content-Type: application/json
Accept: application/json, text/event-stream
MCP-Protocol-Version: 2025-06-18
{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}
HTTP 200
[Asserts]
jsonpath "$.result.tools" count == 7
