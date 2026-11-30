import assert from "node:assert/strict";
import test from "node:test";
import { questionGuide } from "../frontend/writer-guide.js";
import { fitStyleBaseline } from "../scripts/style-baseline.mjs";
import { recordSubmission } from "../frontend/application.js";
import { backupWorkspace, createWorkspace, restoreWorkspace, setApplicationState, setResumeProfile } from "../frontend/workspace.js";

test("the guide distinguishes the question intent and leaves the document untouched", () => {
  assert.equal(questionGuide("팀원과의 갈등을 조율하며 협업한 경험을 설명하세요.").label, "협업·갈등 조율");
  const problem = questionGuide("개발 중 오류의 원인을 찾고 검증한 과정을 설명하세요.");
  assert.deepEqual(problem.steps.map(step => step.title), ["상황·과제", "행동", "결과·검증"]);
  assert.equal(questionGuide("지원 동기와 입사 후 기여하고 싶은 일을 쓰세요.").label, "지원 동기·기여");
  assert.equal(questionGuide("자유롭게 자신을 소개하세요.").label, "경험 정리");
});

function examples(split, label, scores) {
  return scores.map((score, i) => ({ split, label, score, group: `${split}-${label}-${i}`, abstain: score === null,
    axes: { pattern: i, cliche: i * 2, specificity_deficit: 10 } }));
}

test("the operating threshold uses only tuning data and reports held-out errors including a 95% interval", () => {
  const tuning = [
    ...examples("calibration", "human", [10, 15, 19, 24, 30]),
    ...examples("calibration", "ai", [40, 48, 70, 72, 76]),
  ];
  const holdout = [
    ...examples("holdout", "human", [10, 25, 30, 48, 50, null]),
    ...examples("holdout", "ai", [10, 30, 40, 50, 60]),
  ];
  const report = fitStyleBaseline([...tuning, ...holdout], 0.05);
  assert.equal(report.threshold, 40);
  assert.equal(report.calibration.falsePositiveRate, 0);
  assert.equal(report.holdout.falsePositiveRate, 0.4);
  assert.equal(report.holdout.truePositiveRate, 0.6);
  assert.equal(report.holdout.abstained, 1);
  assert.deepEqual(report.holdout.scoreRanges.human.total, { min: 10, median: 30, max: 50 });
  assert.deepEqual(report.holdout.scoreRanges.ai.cliche, { min: 0, median: 4, max: 8 });
  assert.ok(report.holdout.falsePositiveInterval95[1] > 0.4);
  assert.equal(fitStyleBaseline([...tuning, ...holdout.map(row => ({ ...row, score: row.score === null ? null : 90 }))], 0.05).threshold, 40);
});

test("the evaluator withholds an operating threshold for small sets and rejects shared author or question groups", () => {
  const rows = [...examples("calibration", "human", [10]), ...examples("holdout", "human", [95])];
  assert.equal(fitStyleBaseline(rows, 0.05).threshold, null);
  assert.throws(() => fitStyleBaseline([rows[0], { ...rows[1], group: rows[0].group }], 0.05), /group/i);
});

test("AI-generated writing style controls use explicit proxy labels and rates", () => {
  const rows = ["calibration", "holdout"].flatMap(split => [
    ...examples(split, "concrete", [20, 30, 39, 45, 55]),
    ...examples(split, "template", [60, 70, 76, 80, 90]),
  ]);
  const report = fitStyleBaseline(rows, 0.05, { synthetic: true });
  assert.equal(report.threshold, 60);
  assert.equal(report.holdout.concreteFlagRate, 0);
  assert.equal(report.holdout.templateFlagRate, 1);
  assert.equal(report.holdout.concrete, 5);
  assert.ok(!Object.hasOwn(report.holdout, "falsePositiveRate"));
  assert.ok(!Object.hasOwn(report.holdout.scoreRanges, "human"));
});

test("submission snapshots survive backup and later resume edits and cannot be replaced in a project update", () => {
  const work = createWorkspace({ company: "가상 회사", role: "백엔드 개발" });
  setResumeProfile(work, { name: "제출 당시 이름", experience: [{ company: "이전 회사" }] });
  const state = recordSubmission(work, { status: "submitted", deadline: "2026-12-15", submittedOn: "2026-12-01" });
  setApplicationState(work, state);
  setResumeProfile(work, { name: "수정한 현재 이름" });
  const restored = restoreWorkspace(backupWorkspace(work));
  assert.equal(restored.application.snapshots[0].resume.name, "제출 당시 이름");
  assert.equal(restored.resume.name, "수정한 현재 이름");
  assert.throws(() => setApplicationState(restored, { status: "interview" }), /저장된 제출본/);
  setApplicationState(restored, { ...restored.application, status: "interview" });
  assert.equal(restored.application.status, "interview");
  assert.equal(restored.application.snapshots.length, 1);
});
