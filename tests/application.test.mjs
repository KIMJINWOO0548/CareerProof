import assert from "node:assert/strict";
import test from "node:test";
import * as applications from "../frontend/application.js";
import { createWorkspaceArchive, readWorkspaceArchive } from "../frontend/workspace-archive.js";
import { addFact, addQuestion, approveRevision, confirmFact, createWorkspace, saveRevision, setApplicationState } from "../frontend/workspace.js";

test("D-Day uses Korean civil dates around UTC midnight and leap days", () => {
  const beforeMidnight = new Date("2026-11-29T14:59:59.900Z");
  const afterMidnight = new Date("2026-11-29T15:00:00Z");
  assert.deepEqual(applications.deadlineInfo("2026-11-30", beforeMidnight), { days: 1, label: "D-1" });
  assert.deepEqual(applications.deadlineInfo("2026-11-30", afterMidnight), { days: 0, label: "D-Day" });
  assert.deepEqual(applications.deadlineInfo("2024-02-28", new Date("2024-02-29T15:00:00Z")), { days: -2, label: "D+2" });
  assert.deepEqual(applications.deadlineInfo("", afterMidnight), { days: null, label: "미정" });
});

test("old projects get an empty planned state and malformed dates or statuses fail restore", () => {
  assert.deepEqual(applications.normalizeApplicationState(), { status: "planned", deadline: "", submittedOn: "", snapshots: [] });
  assert.throws(() => applications.normalizeApplicationState({ status: "submitted", deadline: "2026-11-31" }), /날짜/u);
  assert.throws(() => applications.normalizeApplicationState({ submittedOn: "2026-11-29T23:00:00Z" }), /날짜/u);
  assert.throws(() => applications.normalizeApplicationState({ status: "queued" }), /상태/u);
});

test("submitted resume and answers stay unchanged when the project and later revisions change", () => {
  const workspace = createWorkspace({ company: "다람솔", role: "백엔드 개발" });
  workspace.resume = { name: "홍길동", experience: [{ company: "별하", role: "개발", details: "처음 제출한 경력" }] };
  const evidence = addFact(workspace, { text: "배포를 자동화했습니다.", source: "개인 작업 기록" });
  confirmFact(workspace, evidence.id);
  const first = addQuestion(workspace, { title: "직무 경험", limit: 400 });
  const draft = addQuestion(workspace, { title: "미완료 문항", limit: 400 });
  const version = saveRevision(workspace, first.id, { text: "제출한 답변", factIds: [evidence.id], baseRevisionId: null });
  approveRevision(workspace, first.id, version.id);
  saveRevision(workspace, draft.id, { text: "미확정 초안", factIds: [], baseRevisionId: null });
  const now = new Date("2026-11-30T04:00:00Z");
  const firstState = applications.recordSubmission(workspace, { status: "submitted", deadline: "2026-11-30" }, now);

  assert.equal(firstState.snapshots[0].capturedAt, "2026-11-30T04:00:00.000Z");
  assert.equal(firstState.snapshots[0].resume.experience[0].details, "처음 제출한 경력");
  assert.deepEqual(firstState.snapshots[0].answers.map(({ title, text }) => ({ title, text })), [{ title: "직무 경험", text: "제출한 답변" }]);

  workspace.resume.experience[0].details = "면접 준비용 경력";
  const secondVersion = saveRevision(workspace, first.id, { text: "새로운 답변", factIds: [evidence.id], baseRevisionId: version.id });
  approveRevision(workspace, first.id, secondVersion.id);
  const nextState = applications.recordSubmission(workspace, { ...firstState, status: "interview" }, new Date("2026-12-03T01:00:00Z"));
  assert.equal(firstState.snapshots.length, 1);
  assert.equal(nextState.snapshots.at(-1).resume.experience[0].details, "면접 준비용 경력");
  assert.equal(nextState.snapshots.at(-1).answers[0].text, "새로운 답변");
  assert.equal(nextState.snapshots[0].resume.experience[0].details, "처음 제출한 경력");
  assert.equal(nextState.snapshots[0].answers[0].text, "제출한 답변");
  assert.throws(() => {
    nextState.snapshots[0].answers[0].text = "변조";
  }, TypeError);

  const restored = applications.normalizeApplicationState(JSON.parse(JSON.stringify(nextState)));
  assert.deepEqual(restored, nextState);
});

test("a project with no saved submission documents cannot create an empty archived record", () => {
  const workspace = createWorkspace({ company: "다람솔", role: "백엔드 개발" });
  const question = addQuestion(workspace, { title: "지원 동기", limit: 400 });
  saveRevision(workspace, question.id, { text: "미확정 초안", factIds: [], baseRevisionId: null });
  assert.throws(() => applications.recordSubmission(workspace, {}), /이력서 정보나 확정한 답변/u);
  assert.equal(workspace.application, undefined);
  const emptySnapshot = {
    capturedAt: "2026-11-30T04:00:00.000Z", submittedOn: "",
    company: "다람솔", role: "백엔드 개발", resume: { name: "" }, answers: [],
  };
  assert.throws(() => applications.normalizeApplicationState({ snapshots: [emptySnapshot] }), /문서와 답변/u);
});

test("completed and active schedules survive workspace archiving without rewriting legacy schedules", () => {
  const workspace = createWorkspace({ company: "가상 회사", role: "백엔드 개발" });
  const original = { id: "legacy-interview", type: "interview", title: "면접", date: "2026-08-05", time: "", offset: "" };
  setApplicationState(workspace, { nextAction: original });
  const project = { workspace, drafts: [], activeId: null, page: "applications" };
  const legacy = readWorkspaceArchive(createWorkspaceArchive([project]));
  assert.equal(legacy.version, 1);
  assert.deepEqual(legacy.projects[0].workspace.application.nextAction, original);

  const completed = applications.completeNextAction(workspace.application, original.id, new Date("2026-08-06T03:00:00Z"));
  setApplicationState(workspace, applications.saveNextAction(completed, null,
    { type: "assignment", title: "과제", date: "2026-08-09", time: "", offset: "" }, () => "assignment-1"));
  const restored = readWorkspaceArchive(createWorkspaceArchive([project]));
  assert.equal(restored.version, 2);
  assert.equal(restored.projects[0].workspace.version, 2);
  assert.deepEqual(restored.projects[0].workspace.application, workspace.application);
});
