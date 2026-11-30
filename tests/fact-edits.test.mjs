import assert from "node:assert/strict";
import test from "node:test";
import { addFact, addQuestion, approveRevision, backupWorkspace, confirmFact, createWorkspace, restoreWorkspace, saveRevision, updateFact } from "../frontend/workspace.js";

test("editing evidence linked to a saved answer leaves its approved snapshot valid", () => {
  const workspace = createWorkspace({ company: "가상정밀", role: "제어" });
  const fact = addFact(workspace, { text: "회귀 테스트 12건을 실행했습니다.", source: "시험일지", quantity: "12건" });
  confirmFact(workspace, fact.id);
  const question = addQuestion(workspace, { title: "검증 과정을 소개하세요.", limit: 200 });
  const revision = saveRevision(workspace, question.id, { text: fact.text, factIds: [fact.id], baseRevisionId: null });
  approveRevision(workspace, question.id, revision.id);

  const classified = updateFact(workspace, fact.id, { category: "테스트", technologies: ["Python", "Python"], project: "장비 제어" });
  assert.equal(classified.id, fact.id);
  assert.equal(classified.verified, true);
  assert.deepEqual(classified.technologies, ["Python"]);

  const edited = updateFact(workspace, fact.id, { text: "회귀 테스트 14건을 실행했습니다.", quantity: "14건" });
  assert.notEqual(edited.id, fact.id);
  assert.equal(edited.verified, false);
  assert.equal(edited.project, "장비 제어");
  assert.equal(workspace.facts[0].quantity, "12건");
  assert.deepEqual(restoreWorkspace(backupWorkspace(workspace)), workspace);
});

test("editing unlinked confirmed evidence keeps its identifier and requires confirmation again", () => {
  const workspace = createWorkspace({ company: "가상정밀", role: "제어" });
  const fact = addFact(workspace, { text: "장비 재접속 처리를 수정했습니다.", source: "회고" });
  confirmFact(workspace, fact.id);
  const edited = updateFact(workspace, fact.id, { source: "시험일지", period: "2024.03" });
  assert.equal(edited.id, fact.id);
  assert.equal(edited.verified, false);
  assert.equal(workspace.facts.length, 1);
  assert.equal(restoreWorkspace(backupWorkspace(workspace)).facts[0].period, "2024.03");
});
