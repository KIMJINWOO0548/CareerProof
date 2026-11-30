GET {{base_url}}/
HTTP 200
[Asserts]
header "Content-Type" contains "text/html"
body contains "CareerProof"

GET {{base_url}}/app.js
HTTP 200
[Asserts]
header "Content-Type" contains "text/javascript"

GET {{base_url}}/counting-presets.js
HTTP 200
[Asserts]
header "Content-Type" contains "text/javascript"
body contains "saramin-counter"
body contains "jobkorea-counter"

GET {{base_url}}/writer-review.js
HTTP 200
[Asserts]
header "Content-Type" contains "text/javascript"

GET {{base_url}}/facts-ui.js
HTTP 200
[Asserts]
header "Content-Type" contains "text/javascript"

GET {{base_url}}/facts.css
HTTP 200
[Asserts]
header "Content-Type" contains "text/css"

GET {{base_url}}/fonts/pretendard.woff2
HTTP 200
[Asserts]
header "Content-Type" contains "font/woff2"

GET {{base_url}}/fonts/inter.woff2
HTTP 200
[Asserts]
header "Content-Type" contains "font/woff2"
