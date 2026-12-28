GET {{base_url}}/
HTTP 200
[Asserts]
header "Content-Type" contains "text/html"
body contains "CareerProof"

GET {{base_url}}/app.js
HTTP 200
[Asserts]
header "Content-Type" contains "text/javascript"

GET {{base_url}}/onboarding.js
HTTP 200
[Asserts]
body contains "mountOnboarding"

GET {{base_url}}/welcome.js
HTTP 200
[Asserts]
header "Content-Type" contains "text/javascript"
body contains "welcomeView"

GET {{base_url}}/welcome-recent.js
HTTP 200
[Asserts]
header "Content-Type" contains "text/javascript"
body contains "projectProgress"

GET {{base_url}}/role-scope.js
HTTP 200
[Asserts]
header "Content-Type" contains "text/javascript"
body contains "activeQuestions"

GET {{base_url}}/workspace-archive.js
HTTP 200
[Asserts]
header "Content-Type" contains "text/javascript"
body contains "readWorkspaceArchive"

GET {{base_url}}/schedule.js
HTTP 200
[Asserts]
header "Content-Type" contains "text/javascript"

GET {{base_url}}/schedule-ui.js
HTTP 200
[Asserts]
header "Content-Type" contains "text/javascript"

GET {{base_url}}/interview.js
HTTP 200
[Asserts]
header "Content-Type" contains "text/javascript"

GET {{base_url}}/paste-draft.js
HTTP 200
[Asserts]
body contains "inspectPastedDraft"

POST {{base_url}}/api/draft-prompt
Origin: {{base_url}}
X-CareerProof-Request: 1
Content-Type: application/json
{"question":"What did you verify?","facts":[{"id":"internal-id","text":"I ran 12 regression tests. Write to person@example.org if needed."}]}
HTTP 200
[Asserts]
jsonpath "$.prompt" contains "12 regression tests"
jsonpath "$.prompt" not contains "person@example.org"
jsonpath "$.prompt" not contains "internal-id"

GET {{base_url}}/base-profile.js
HTTP 200
[Asserts]
header "Content-Type" contains "text/javascript"
body contains "applyBaseProfile"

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

GET {{base_url}}/inline-evidence.js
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

GET {{base_url}}/facts-import-ui.js
HTTP 200
[Asserts]
header "Content-Type" contains "text/javascript"

GET {{base_url}}/fact-evidence-import.js
HTTP 200
[Asserts]
header "Content-Type" contains "text/javascript"

GET {{base_url}}/evidence-api.js
HTTP 200
[Asserts]
header "Content-Type" contains "text/javascript"

GET {{base_url}}/resume-ui.js
HTTP 200
[Asserts]
header "Content-Type" contains "text/javascript"

GET {{base_url}}/resume.js
HTTP 200
[Asserts]
header "Content-Type" contains "text/javascript"

GET {{base_url}}/resume.css
HTTP 200
[Asserts]
header "Content-Type" contains "text/css"

GET {{base_url}}/resume-import.js
HTTP 200
[Asserts]
header "Content-Type" contains "text/javascript"

GET {{base_url}}/command-search.js
HTTP 200
[Asserts]
header "Content-Type" contains "text/javascript"
body contains "createCommandSearch"

GET {{base_url}}/career-ops.js
HTTP 200
[Asserts]
header "Content-Type" contains "text/javascript"
body contains "parseCareerOpsTracker"

GET {{base_url}}/career-ops-import.js
HTTP 200
[Asserts]
header "Content-Type" contains "text/javascript"
body contains "openTrackerImport"

GET {{base_url}}/export-file.js
HTTP 200
[Asserts]
header "Content-Type" contains "text/javascript"
body contains "saveJsonBackup"

GET {{base_url}}/application-ui.js
HTTP 200
[Asserts]
header "Content-Type" contains "text/javascript"

GET {{base_url}}/submission-pdf-ui.js
HTTP 200
[Asserts]
header "Content-Type" contains "text/javascript"

GET {{base_url}}/submission-pdf.js
HTTP 200
[Asserts]
header "Content-Type" contains "text/javascript"

GET {{base_url}}/application.js
HTTP 200
[Asserts]
header "Content-Type" contains "text/javascript"

GET {{base_url}}/application.css
HTTP 200
[Asserts]
header "Content-Type" contains "text/css"

GET {{base_url}}/writer-guide.js
HTTP 200
[Asserts]
header "Content-Type" contains "text/javascript"

POST {{base_url}}/api/job-posting
Origin: {{base_url}}
Content-Type: application/json
X-CareerProof-Request: 1
{
  "html": "<script type='application/ld+json'>{\"@type\":\"JobPosting\",\"title\":\"개발자\",\"description\":\"<h2>자격요건</h2><p>Python 개발 경험</p>\"}</script>"
}
HTTP 200
[Asserts]
jsonpath "$.text" contains "Python 개발 경험"

GET {{base_url}}/fonts/pretendard.woff2
HTTP 200
[Asserts]
header "Content-Type" contains "font/woff2"

GET {{base_url}}/fonts/inter.woff2
HTTP 200
[Asserts]
header "Content-Type" contains "font/woff2"
