import assert from "node:assert/strict";
import test from "node:test";
import { recordSubmission } from "../frontend/application.js";
import { prepareInterview } from "../frontend/interview.js";
import { addFact, addQuestion, approveRevision, confirmFact, createWorkspace, saveRevision, updateFact } from "../frontend/workspace.js";

const claim = "장비 제어 모듈의 중복 요청을 차단하고 회귀 테스트 12건으로 검증했습니다.";
const note = "장비 제어 모듈의 회귀 테스트 12건을 실행해 중복 요청이 차단되는지 검증했습니다.";

test("interview prep uses submitted documents and verified immutable evidence across later edits", () => {
  const workspace = createWorkspace({ company: "다람솔", role: "백엔드 개발" });
  workspace.resume = { name: "가상 지원자", skills: [{ name: "백엔드", details: "PostgreSQL, Redis" }] };
  const fact = addFact(workspace, { text: note, source: "당시 회귀 테스트 기록" });
  confirmFact(workspace, fact.id);
  const question = addQuestion(workspace, { title: "문제 해결 경험", limit: 500 });
  const approved = saveRevision(workspace, question.id, { text: claim, factIds: [fact.id], baseRevisionId: null });
  approveRevision(workspace, question.id, approved.id);
  const snapshot = recordSubmission(workspace, { status: "submitted" }).snapshots[0];

  const newFact = updateFact(workspace, fact.id, { text: "회귀 테스트 45건을 수행했습니다.", source: "현재 회귀 테스트 기록" });
  confirmFact(workspace, newFact.id);
  const current = saveRevision(workspace, question.id, { text: newFact.text, factIds: [newFact.id], baseRevisionId: approved.id });
  approveRevision(workspace, question.id, current.id);
  workspace.resume.skills[0].details = "Kafka";

  const result = prepareInterview(snapshot, workspace);
  assert.equal(result.missingRevisionCount, 0);
  assert.equal(result.questions.length, 5);
  assert.equal(new Set(result.questions.map(item => item.kind)).size, 5);
  const metric = result.questions.find(item => item.kind === "metric");
  assert.match(metric.question, /12건/u);
  assert.ok(metric.excerpt.includes("12건"));
  assert.deepEqual(metric.evidence, [{ text: note, source: "당시 회귀 테스트 기록" }]);
  const role = result.questions.find(item => item.kind === "role");
  assert.deepEqual(role.evidence, []);
  assert.match(role.check, /역할/u);
  assert.match(JSON.stringify(result), /PostgreSQL/u);
  assert.doesNotMatch(JSON.stringify(result), /45건|현재 회귀 테스트 기록|Kafka/u);
});

test("a snapshot-only or mismatched revision never links current evidence", () => {
  const workspace = createWorkspace({ company: "다람솔", role: "백엔드 개발" });
  const fact = addFact(workspace, { text: note, source: "현재 근거" });
  confirmFact(workspace, fact.id);
  const question = addQuestion(workspace, { title: "문제 해결 경험", limit: 500 });
  const revision = saveRevision(workspace, question.id, { text: note, factIds: [fact.id], baseRevisionId: null });
  const snapshot = { answers: [{ title: question.title, revisionId: revision.id, text: claim }], resume: null };
  const result = prepareInterview(snapshot, workspace);
  assert.equal(result.missingRevisionCount, 1);
  assert.deepEqual(result.questions[0].evidence, []);
  assert.match(result.questions[0].check, /확인/u);
  assert.doesNotMatch(JSON.stringify(result), /현재 근거/u);
});

test("only submitted résumé fields that can be discussed become question sources", () => {
  const personalOnly = { resume: { name: "가상 지원자", email: "fixture@example.com", phone: "010-0000-0000" }, answers: [] };
  assert.deepEqual(prepareInterview(personalOnly, { facts: [], questions: [] }).questions, []);
  const snapshot = { resume: { ...personalOnly.resume, experience: [{ company: "별하", role: "개발", period: "2024.03", details: "중복 메시지 처리 방식 설계" }] }, answers: [] };
  const { questions } = prepareInterview(snapshot, { facts: [], questions: [] });
  assert.ok(questions.length > 0);
  assert.ok(questions.every(item => item.excerpt.includes("중복 메시지") && !item.evidence.length));
  assert.doesNotMatch(JSON.stringify(questions), /개인정보|2024\.03|fixture@example\.com|010-0000-0000/u);
});
