import assert from "node:assert/strict";
import test from "node:test";
import * as workspaceApi from "../frontend/workspace.js";
import * as research from "../frontend/research.js";
import { scoreText } from "../frontend/analysis.js";
import { RemoteRun } from "../frontend/remote-runs.js";
import { githubFactCandidates } from "../frontend/fact-evidence-import.js";

const newWorkspace = company => workspaceApi.createWorkspace({ company, role: "백엔드 개발" });

test("bulk intake is atomic and incoming verification flags are ignored", () => {
  const workspace = newWorkspace("가상 A사");
  const inputs = [{ text: "회귀 시험을 진행했습니다.", source: "이력서.pdf · 1쪽", verified: true }];
  assert.throws(() => workspaceApi.addFacts(workspace, [...inputs, { text: "", source: "기록" }]), /사실/);
  assert.equal(workspace.facts.length, 0);
  assert.equal(workspaceApi.addFacts(workspace, inputs)[0].verified, false);
});

test("selective ledger copies preserve source and confirmation with independent identifiers", () => {
  const source = newWorkspace("가상 A사");
  const target = newWorkspace("가상 B사");
  const [verified, pending] = [
    workspaceApi.addFact(source, { text: "Kafka 소비 지연을 측정했습니다.", source: "측정 일지", technologies: ["Kafka"] }),
    workspaceApi.addFact(source, { text: "알림 규칙을 작성했습니다.", source: "초안" }),
  ];
  workspaceApi.confirmFact(source, verified.id);
  assert.throws(() => workspaceApi.copyFacts(target, source, [verified.id, "unknown"]), /찾을 수 없/);
  assert.equal(target.facts.length, 0);
  const [copy] = workspaceApi.copyFacts(target, source, [verified.id]);
  assert.deepEqual({ ...copy, id: verified.id }, verified);
  assert.notEqual(copy.id, verified.id);
  assert.deepEqual(workspaceApi.copyFacts(target, source, [verified.id, verified.id]), []);
  assert.equal(workspaceApi.copyFacts(target, source, [pending.id])[0].verified, false);
  workspaceApi.updateFact(target, copy.id, { text: "새 프로젝트에서 설명을 수정했습니다." });
  assert.equal(source.facts[0].text, "Kafka 소비 지연을 측정했습니다.");
  assert.equal(target.facts[0].verified, false);
});

test("recommendations prioritize confirmed distinct evidence most relevant to the question", () => {
  const workspace = newWorkspace("가상 A사");
  workspaceApi.setResearch(workspace, { ...research.emptyResearch(), jdText:
    "자격요건\n- PostgreSQL 쿼리 최적화 경험\n- Kafka 운영 경험\n우대사항\n- Docker 운영 경험" });
  const add = (text, verified) => {
    const fact = workspaceApi.addFact(workspace, { text, source: "실험 기록" });
    if (verified) workspaceApi.confirmFact(workspace, fact.id);
    return fact.id;
  };
  const postgres = add("PostgreSQL 쿼리를 최적화해 응답 지연을 줄였습니다.", true);
  const kafka = add("Kafka 소비자의 파티션과 지연 지표를 운영했습니다.", true);
  const pending = add("Kafka 장애를 복구하고 운영 절차를 정리했습니다.", false);
  const planned = add("Kafka를 운영할 계획을 세웠습니다.", true);
  const before = workspaceApi.backupWorkspace(workspace);
  const rows = research.recommendQuestionFacts(workspace, "Kafka 운영 경험을 기술하세요.");
  assert.equal(rows[0].factId, kafka);
  assert.ok(rows.some(row => row.factId === postgres));
  assert.ok(rows.every(row => ![pending, planned].includes(row.factId)));
  assert.equal(rows.length, new Set(rows.map(row => row.factId)).size);
  assert.equal(workspaceApi.backupWorkspace(workspace), before);
});

test("repository and path names containing action verbs stay observational even when confirmed", () => {
  const workspace = newWorkspace("가상 A사");
  const candidates = githubFactCandidates({
    url: "https://github.com/sample/implemented", sha: "a".repeat(40), language: "TypeScript",
    checks: [{ label: "README", status: "present", path: "docs/React implemented.md" }],
  });
  for (const fact of workspaceApi.addFacts(workspace, candidates)) workspaceApi.confirmFact(workspace, fact.id);
  const { requirements } = research.parseJobDescription("자격요건\n- React 경험\n- TypeScript 경험");
  for (const row of research.matchRequirements(workspace, requirements)) {
    assert.notEqual(row.status, "covered");
    assert.deepEqual(row.recommended, []);
  }
});

test("ending checks group common formal variants and stop at paragraph or bullet boundaries", () => {
  const score = body => scoreText(body).highlights.filter(issue => issue.rule === "repeated_ending");
  assert.equal(score("로그를 수집했습니다. 지연을 분석하였습니다. 연결을 검증했습니다.").length, 1);
  assert.deepEqual(score("로그를 수집했습니다. 지연을 분석했습니다.\n\n연결을 검증했습니다."), []);
  assert.deepEqual(score("- 수집했습니다.\n- 분석했습니다.\n- 검증했습니다."), []);
});

test("multiple through-object constructions in one sentence are flagged with Unicode-safe offsets", () => {
  const text = "🚀 회의를 통해 요구사항을 정리하고 검토를 통해 기준을 합의했습니다.";
  const issue = scoreText(text).highlights.find(item => item.rule === "nested_through");
  assert.equal([...text].slice(issue.start, issue.end).join(""), "회의를 통해 요구사항을 정리하고 검토를 통해");
  for (const single of ["리뷰를 통해 요구사항을 검증했습니다.", "회의를 통해 정리했습니다. 검토를 통해 확인했습니다."]) {
    assert.ok(!scoreText(single).highlights.some(item => item.rule === "nested_through"));
  }
});

test("resume data round-trips in the local backup and an invalid edit preserves the saved profile", () => {
  const workspace = newWorkspace("가상 A사");
  assert.equal(workspaceApi.restoreWorkspace(workspaceApi.backupWorkspace(workspace)).resume, undefined);
  const saved = workspaceApi.setResumeProfile(workspace, {
    name: "가상 지원자", experience: [{ company: "가상정밀", role: "개발", period: "2023.03–현재" }],
  });
  assert.deepEqual(workspaceApi.restoreWorkspace(workspaceApi.backupWorkspace(workspace)).resume, saved);
  assert.throws(() => workspaceApi.setResumeProfile(workspace, { experience: [{ company: 5 }] }), /회사/);
  assert.equal(workspace.resume, saved);
});

test("writing worker commands only carry the writing workspace and exclude resume contact data", async t => {
  const workspace = { ...newWorkspace("가상 A사"), resume: { email: "private@example.invalid" }, application: { archive: "local-only" } };
  const state = { events: [] };
  const fetch = t.mock.method(globalThis, "fetch", async (_url, options) => {
    const message = JSON.parse(options.body);
    assert.equal(message.workspace.company, workspace.company);
    assert.ok(!Object.hasOwn(message.workspace, "resume"));
    assert.ok(!Object.hasOwn(message.workspace, "application"));
    assert.ok(!options.body.includes("private@example.invalid"));
    return Response.json({ version: 2, state });
  });
  const run = new RemoteRun({ id: "test", version: 1, state }, () => {});
  await run.command("edit", { workspace });
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(workspace.resume.email, "private@example.invalid");
});
