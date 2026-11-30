import test from "node:test";
import assert from "node:assert/strict";
import { exampleWorkspace } from "../frontend/demo.js";
import { matchRequirements } from "../frontend/research.js";
import {
  backupWorkspace, recordExternalReview, restoreWorkspace, setResearch, unsupportedNumericClaim,
} from "../frontend/workspace.js";

test("numeric feedback points to the original UTF-16 range after normalization", () => {
  const answer = "😀 회귀 테스트 １３건을 검증했습니다.";
  const facts = [{ text: "회귀 테스트 12건을 검증했습니다." }];
  const issue = unsupportedNumericClaim(answer, facts);
  assert.equal(issue.token, "13건");
  assert.equal(answer.slice(issue.start, issue.end), "１３건");
  assert.equal(unsupportedNumericClaim(answer.replace("１３", "１２"), facts), null);
});

test("AI detection and general scores retain distinct saved-revision types", () => {
  const workspace = exampleWorkspace();
  const question = workspace.questions[0];
  recordExternalReview(workspace, question.id, question.headRevisionId, { provider: "외부 평가", score: 49 });
  recordExternalReview(workspace, question.id, question.headRevisionId, { provider: "탐지 도구", score: 20, kind: "ai_detection" });
  const restored = restoreWorkspace(backupWorkspace(workspace));
  assert.deepEqual(restored.externalReviews.map(row => row.kind), [undefined, "ai_detection"]);
});

test("manual links round-trip without upgrading automatic coverage or following rewritten requirements", () => {
  const workspace = exampleWorkspace();
  const before = matchRequirements(workspace).find(row => row.text.includes("Linux"));
  assert.equal(before.status, "missing");
  const factId = workspace.facts[0].id;
  setResearch(workspace, { ...workspace.research, requirementLinks: [{ text: before.text, priority: before.priority, factId }] });
  const restored = restoreWorkspace(backupWorkspace(workspace));
  const linked = matchRequirements(restored).find(row => row.text === before.text);
  assert.equal(linked.status, "missing");
  assert.equal(linked.matches.find(match => match.manual).factId, factId);
  setResearch(restored, { ...restored.research, jdText: restored.research.jdText.replace("Linux", "Windows") });
  assert.deepEqual(restored.research.requirementLinks, []);
});
