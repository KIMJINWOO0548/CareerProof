import assert from "node:assert/strict";
import test from "node:test";
import { exampleWorkspace, sampleTourWorkspace } from "../frontend/demo.js";
import { prepareInterview } from "../frontend/interview.js";
import { matchRequirements } from "../frontend/research.js";
import { resumeDocument } from "../frontend/resume.js";
import { backupWorkspace, restoreWorkspace } from "../frontend/workspace.js";

test("the guided sample has data for print, matching, writing, and archived interview prep", () => {
  const workspace = restoreWorkspace(backupWorkspace(sampleTourWorkspace()));
  assert.ok(resumeDocument(workspace.resume, "resume").name);
  assert.ok(matchRequirements(workspace).some(requirement => requirement.status === "covered"));
  assert.equal(workspace.application.status, "submitted");

  const [snapshot] = workspace.application.snapshots;
  assert.match(snapshot.answers[0].text, /12건/u);
  const { questions } = prepareInterview(snapshot, workspace);
  assert.equal(questions.length, 5);
  assert.ok(questions.some(question => question.evidence.some(fact => fact.text.includes("12건"))));
});

test("the editable sample and previous workbench fixture both use independent data", () => {
  const sample = sampleTourWorkspace();
  sample.resume.name = "변경한 예시";
  assert.notEqual(sampleTourWorkspace().resume.name, sample.resume.name);
  assert.equal(exampleWorkspace().application?.snapshots.length ?? 0, 0);
});
