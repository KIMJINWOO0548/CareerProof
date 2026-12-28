import assert from "node:assert/strict";
import test from "node:test";
import { buildOnboardingProject } from "../frontend/onboarding.js";
import { selectJobPostingRole, validateResearch } from "../frontend/research.js";
import { companyBrief, companyView } from "../frontend/studio-company.js";
import { backupWorkspace, restoreWorkspace } from "../frontend/workspace.js";

const fact = { id: "sql", verified: true, text: "SQL 조회 기능을 구현했습니다. 회귀 테스트 12건을 수행했습니다." };
const unused = { id: "cache", verified: true, text: "Redis 캐시 오류 83건을 분석했습니다." };
const input = {
  company: "검수상사", role: "개발자", checkedOn: "2026-12-24", source: "https://careers.example.org/42",
  posting: "사업 영역: 주문 관리\n주요업무\n- 주문 조회 서비스 유지보수\n자격요건\n- SQL 개발 경험\n우대사항\n- Redis 사용 경험",
  facts: [fact, unused], selectedIds: [fact.id],
};

test("URL metadata survives role changes and backups without becoming a requirement or an experience", () => {
  const job = {
    title: "신입 공채", organization: "가상정밀", business: "센서 제조", deadline: "",
    source: "https://www.wanted.co.kr/wd/123", checkedOn: "2026-11-12",
    text: "## 영업지원\n### 자격요건\n- 고객 관리 경험\n## AI/데이터\n### 자격요건\n- SQL 개발 경험",
  };
  const { workspace } = buildOnboardingProject("", { pages: [] }, job, 1);
  const { research } = restoreWorkspace(backupWorkspace(workspace));
  assert.equal(selectJobPostingRole(research.jobPosting, 0).business, job.business);
  assert.doesNotMatch(research.jdText, /센서 제조|고객 관리/u);
  const { items } = companyBrief({ ...input, company: job.organization, posting: research.jdText }, research);
  for (const [kind, text] of [["company", job.organization], ["business", job.business]]) {
    assert.deepEqual(items.find(item => item.kind === kind), {
      kind, text, source: job.source, checkedOn: job.checkedOn, factIds: [],
    });
  }
  assert.equal(items.find(item => item.kind === "covered").checkedOn, job.checkedOn);
  assert.throws(() => validateResearch({ ...research, jobPosting: { ...research.jobPosting, business: {} } }));
});

test("private contact information is masked and a different employer never inherits the business field", () => {
  const job = {
    title: input.role, organization: input.company, business: "센서 제조 team@example.org",
    source: "https://www.wanted.co.kr/wd/123", checkedOn: "2026-11-12",
    text: "자격요건\n- SQL 개발 경험", deadline: "",
  };
  const { workspace } = buildOnboardingProject("", { pages: [] }, job);
  const research = workspace.research;
  assert.equal(research.jobPosting.business, "센서 제조 [이메일]");
  const { items } = companyBrief({ ...input, company: "다른 회사", posting: job.text }, research);
  assert.equal(items.find(row => row.kind === "business").text, "미확인");
  assert.equal(items.find(row => row.kind === "company").source, "");
  assert.doesNotMatch(JSON.stringify(items), /team@example/u);
});

test("business labels do not suppress the following unheaded requirements or count as experience", () => {
  const posting = "사업 영역: Redis 개발\nSQL 개발 경험 필수";
  const { items } = companyBrief({ ...input, posting });
  assert.equal(items.find(row => row.kind === "business").text, "Redis 개발");
  assert.match(items.find(row => row.kind === "covered").text, /SQL/u);
  assert.ok(!items.some(row => row.kind === "gap"));
});

test("company brief links only selected work, keeps unmet requirements separate and invents no industry figures", () => {
  const { items } = companyBrief(input);
  const row = key => items.find(item => item.kind === key);
  assert.deepEqual(row("business"), {
    kind: "business", text: "주문 관리", source: input.source, checkedOn: input.checkedOn, factIds: [],
  });
  assert.equal(row("duty").text, "주문 조회 서비스 유지보수");
  assert.match(row("covered").text, /필수.*SQL/u);
  assert.deepEqual(row("covered").factIds, [fact.id]);
  assert.match(row("gap").text, /우대.*Redis/u);
  assert.deepEqual(row("gap").factIds, []);
  assert.deepEqual(row("example").factIds, [fact.id]);
  assert.ok(row("example").text.includes(fact.text));
  assert.doesNotMatch(JSON.stringify(items), /83건|cache/u);
  for (const key of ["revenue", "competitors"]) {
    assert.deepEqual(row(key), { kind: key, text: "미확인", source: "", checkedOn: "", factIds: [] });
  }
});

test("company brief never asserts experience on incomplete, unselected or unverified evidence", () => {
  for (const override of [
    { selectedIds: [] },
    { facts: [{ ...fact, text: "SQL 개발을 준비 중입니다." }] },
    { facts: [{ ...fact, text: "SQL 조회 기능을 구현했습니다. 연락처 010-1234-5678" }] },
  ]) {
    const { items } = companyBrief({ ...input, ...override });
    assert.equal(items.filter(item => item.kind === "gap").length, 2);
    assert.ok(items.every(item => !item.factIds.length && item.kind !== "example"));
  }
  assert.throws(() => companyBrief({ ...input, facts: [{ ...fact, verified: false }] }), /확인/u);
});

test("a gap example quotes a different verified environment without claiming the requested one", () => {
  const text = "Windows 장비에서 통신 복구 절차를 설계했습니다.";
  const brief = companyBrief({ ...input, posting: "자격요건\n- Linux 운영 경험", facts: [{ ...fact, text }] });
  const example = brief.items.find(row => row.kind === "example");
  assert.ok(example?.text.endsWith(text));
  assert.deepEqual(example.factIds, [fact.id]);
  assert.doesNotMatch(example.text, /Linux/u);
  assert.ok(!brief.items.some(row => row.kind === "covered"));
});

test("official material retains its own origin, without inheriting a posting check date or another company's DART facts", () => {
  const research = {
    officialSources: [{ label: "공시", text: "매출액: 2025년 3억 원\n연락처: team@example.org", url: "https://example.org/public" }],
    dart: { url: "https://opendart.fss.or.kr/guide/", retrievedAt: "2026-11-01T19:00:00+00:00",
      fields: [{ label: "기업명", text: "검수상사" }, { label: "설립일", text: "20171202" }] },
  };
  const { items } = companyBrief(input, research);
  const sales = items.find(item => item.kind === "revenue");
  assert.equal(sales.text, "2025년 3억 원");
  assert.equal(sales.checkedOn, "");
  assert.equal(sales.source, research.officialSources[0].url);
  const established = items.find(item => item.text.includes("20171202"));
  assert.equal(established.checkedOn, "2026-11-01");
  assert.equal(established.source, research.dart.url);
  assert.doesNotMatch(JSON.stringify(items), /team@example/u);
  const other = companyBrief({ ...input, company: "다른상사" }, research);
  assert.doesNotMatch(JSON.stringify(other), /20171202/u);
});

test("sources reject insecure URLs, credentials, private data and impossible dates", () => {
  for (const source of ["javascript:alert(1)", "http://example.org", "https://u:p@example.org", "https://example.org/?email=x%40example.org"]) {
    const { items } = companyBrief({ ...input, source, checkedOn: "2026-02-30", company: "x@example.org", role: "010-1111-2222" });
    assert.ok(items.every(item => !item.source && !item.checkedOn));
    assert.doesNotMatch(JSON.stringify(items), /x@example.org|010-1111-2222/u);
  }
  const unknown = companyBrief({ ...input, checkedOn: "" });
  assert.ok(unknown.items.every(item => !item.checkedOn));
});

test("company view offers evidence selection and registration without inserting source markup", () => {
  const controls = new Map();
  const root = { querySelector(mark) { const button = {}; controls.set(mark, button); return button; } };
  const clicks = [];
  companyView({
    root, selected: new Set(), session: {}, escape: text => text.replaceAll("<", "&lt;"),
    workspace: { company: "<img>", role: "개발자", facts: [], research: { jdText: input.posting } },
    go: step => clicks.push(step), navigate: tab => clicks.push(tab),
  });
  assert.match(root.innerHTML, /proof-company/u);
  assert.doesNotMatch(root.innerHTML, /<img>/u);
  controls.get("[data-company-source]").onclick();
  controls.get("[data-company-next]").onclick();
  assert.deepEqual(clicks, ["research", 2]);
});
