import assert from "node:assert/strict";
import test from "node:test";
import { careerOpsDuplicate, careerOpsKeys, normalizeCareerOpsTracker, parseCareerOpsTracker } from "../frontend/career-ops.js";

const table = "# | Company | Role | Status\n---|---|---|---\n";
const parse = parseCareerOpsTracker;
const tracker = { number: "007", date: "2026-09-15", status: "Applied", score: "4.2/5", url: "" };

test("Career-Ops tracker columns are named and only source fields survive", () => {
  const source = [
    "\uFEFF# Applications", "",
    "| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |",
    "|--:|:---|---|---|:--:|---|---|---|---|---|",
    "| 007 | 2026-09-15 | [가상](https://example.com) | 중개 | AI \\| ML | 4.2/5 | applied | ✅ | [932](reports/private.md) | 연락처 \\| 주소 |",
    "| 8 | 2026-09-16 | 가상 | — | [기획](https://jobs.example.com/8) | N/A | SKIP | ❌ | — | — |",
  ].join("\r\n");
  assert.deepEqual(parse(source), {
    rows: [
      { line: 5, company: "가상", role: "AI | ML", status: "submitted", tracker },
      { line: 6, company: "가상", role: "기획", status: "withdrawn", tracker: {
        number: "8", date: "2026-09-16", status: "SKIP", score: "", url: "https://jobs.example.com/8",
      } },
    ], skipped: [],
  });
});

test("Korean headers, reordered optional fields and separate tables", () => {
  const result = parse([
    "상태 | 직무 | 번호 | 회사명 | 공고 URL", "---|---|---|---|---",
    "ASSESSMENT | 기획 | 22 | 가상 | [공고](https://jobs.example.com/post?rec_idx=5&utm_source=web)",
    "", "Num | Empresa | Puesto | Status | Apply Link", "---|---|---|---|---",
    "23 | Test | Backend | Evaluated | <https://example.com/job/23>",
  ].join("\n"));
  assert.deepEqual(result.rows[0], { line: 3, company: "가상", role: "기획", status: "screening",
    tracker: { number: "22", date: "", status: "Assessment", score: "", url: "https://jobs.example.com/post?rec_idx=5" } });
  assert.equal(result.rows[1].tracker.url, "https://example.com/job/23");
  assert.deepEqual(result.skipped, []);
});

test("map all canonical states without guessing a submission date", () => {
  const states = {
    Evaluated: "planned", Speculative: "planned", Applied: "submitted", Responded: "screening",
    Assessment: "screening", Interview: "interview", Offer: "accepted", Hired: "accepted",
    Rejected: "rejected", Discarded: "withdrawn", SKIP: "withdrawn",
  };
  const { rows } = parse(table + Object.keys(states).map((status, i) => [i + 1, "가상", "기획", status].join("|")).join("\n"));
  assert.deepEqual(rows.map(row => [row.tracker.status, row.status]), Object.entries(states));
  assert.ok(rows.every(row => row.tracker.date === "" && !("submittedOn" in row)));
});

test("skip broken rows with source line and safe reasons, including ambiguous headers", () => {
  const result = parse(table + [
    "1|A|B|", "2|A|B|Pending", "3|A|B|**Applied**", "4|A|B|Applied (yesterday)",
    "5|A|B|extra|Applied", "6|<b>비공개</b>|B|Applied", "7|?|B|Applied", "8|A|C:\\비공개|Applied",
    "9| |B|Interview", "10|A|B|constructor", "11|A|B|Interview",
    "", "#|Company|Role|Status|Date|Score", "--|--|--|--|--|--",
    "12|A|B|Offer|2026-02-29|4.1/5", "13|A|B|Offer|2026-03-01|5.1/5",
    "", "#|Company|Role|Status|상태", "---|---|---|---|---", "14|A|B|Offer|Rejected",
  ].join("\n"));
  assert.deepEqual(result.rows.map(row => row.line), [13]);
  assert.deepEqual(result.skipped.map(s => s.line), [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 17, 18, 22]);
  assert.ok(result.skipped.every(s => s.reason));
  assert.doesNotMatch(JSON.stringify(result), /비공개|Pending/u);
});

test("ignore fenced/indented code, HTML and unrelated tables", () => {
  const fake = table + "1|예제|기획|Applied";
  const result = parse([
    "<!--", fake, "-->", "<div>", fake, "</div>", "<article>", fake, "</article>", "~~~~md", fake, "~~~~", "\x60\x60\x60md", fake, "\x60\x60\x60",
    fake.replace(/^/gmu, "    "), "", "Company|Location", "---|---", "A|서울", "", fake,
  ].join("\n"));
  assert.equal(result.rows.length, 1);
  assert.deepEqual(result.skipped, []);
});

test("omit non-public, authenticated, personalized or local links without retaining sensitive text", () => {
  const urls = [
    "http://example.com", "https://owner:password@example.com/", "https://127.0.0.1/secret", "https://[::1]/",
    "https://localhost/jobs", "https://jobs.local/a", "https://192.168.1.2/jobs", "file:///notes/private.md",
    "[apply](javascript:alert(1))", "https://jobs.example.com/jobs?token=secret", "https://example.com/j?%61uth=secret",
    "https://example.com/j?candidateId=secret", "https://example.com/invite/secret", "https://example.com/a?email=user@example.com",
    "<a href='https://example.com/'>secret</a>", "https://example.com/jobs/%3Cscript%3E",
    "https://example.com/#access_token=secret", "https://example.com/oauth2/authorize/secret",
  ];
  const source = "#|Company|Role|Status|URL\n--|--|--|--|--\n";
  const result = parse(source + urls.map((url, i) => [i + 1, "A", "B", "Applied", url].join("|")).join("\n"));
  assert.equal(result.rows.length, urls.length);
  assert.ok(result.rows.every(row => row.tracker.url === ""));
  assert.doesNotMatch(JSON.stringify(result), /secret|password|private\.md/u);
  for (const url of urls) assert.throws(() => normalizeCareerOpsTracker({ ...tracker, url }));
});

test("tracker validation is strict when restoring a session", () => {
  assert.equal(normalizeCareerOpsTracker(undefined), undefined);
  assert.deepEqual(normalizeCareerOpsTracker(tracker), tracker);
  for (const value of [null, 0, [], {}, { ...tracker, status: "" }, { ...tracker, number: 1 }, { ...tracker, number: "-1" },
    { ...tracker, date: "2024-04-31" }, { ...tracker, score: "10.0/10" }, { ...tracker, notes: "개인 정보" },
    { ...tracker, url: null }, { ...tracker, status: "unknown" }]) {
    assert.throws(() => normalizeCareerOpsTracker(value));
  }
});

test("keys match the same company and role or public posting, preserving distinct job IDs", () => {
  const a = { company: "Ａcme  Labs", role: "Data Engineer", tracker: { url: "https://JOBS.example.com/post?jobId=1&gclid=X" } };
  const b = { company: "다른회사", role: "ML", url: "https://jobs.example.com/post?utm_medium=web&jobId=1" };
  assert.equal(careerOpsKeys(a).length, 2);
  assert.equal(careerOpsDuplicate(a, { company: " acme labs ", role: "DATA ENGINEER" }), true);
  assert.equal(careerOpsDuplicate(a, b), true);
  assert.equal(careerOpsDuplicate(a, { ...b, url: "https://jobs.example.com/post?jobId=2" }), false);
  assert.equal(careerOpsDuplicate(a, { company: a.company, role: "Data Scientist" }), false);
  assert.equal(careerOpsDuplicate({ ...a, tracker: { url: "https://localhost" } }, { ...b, url: "https://localhost" }), false);
  assert.equal(careerOpsDuplicate({ company: "a|b", role: "c" }, { company: "a", role: "b|c" }), false);
});

test("a broken separator row does not hide the next valid record", () => {
  const parsed = parse(table + "1|A|AI / ML|Applied\n-|-|-|-\n2|B|개발|Evaluated");
  assert.deepEqual(parsed.rows.map(item => item.tracker.number), ["1", "2"]);
  assert.deepEqual(parsed.skipped.map(item => item.line), [4]);
});

test("keep route IDs distinct and compare a saved posting's canonical source", () => {
  const a = { company: "가상", role: "기획", tracker: { url: "https://example.com/#/jobs/53" } };
  const b = { company: "다른회사", role: "개발", url: "https://example.com/#/jobs/54" };
  assert.equal(careerOpsDuplicate(a, b), false);
  const source = "https://example.com/jobs?gh_src=campaign&gh_jid=123&locale=ko";
  const stored = { company: "회사", role: "관리", research: { jobPosting: { source } } };
  assert.equal(careerOpsDuplicate(stored, { ...b, url: "https://example.com/jobs?locale=ko&gh_jid=123" }), true);
});

test("bound UTF-8 input size and data-row count, including skipped rows", () => {
  const rows = "1|가상|기획|Applied\n".repeat(2000);
  assert.equal(parse(table + rows).rows.length, 2000);
  assert.throws(() => parse(table + rows + "2|가상|기획|Unknown"), /2,?000/u);
  assert.throws(() => parse("가".repeat(700_000)), /2\s*MiB/u);
  assert.throws(() => parse(null));
});
