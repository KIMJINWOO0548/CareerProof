import assert from "node:assert/strict";
import test from "node:test";
import { latestEdit, projectProgress } from "../frontend/welcome-recent.js";

const when = "2026-12-28T03:00:00.000Z";
const now = Date.parse(when) + 7_200_000;
const revision = { id: "r", createdAt: when, text: "가상 시험 12건", factIds: ["f"] };
const question = { id: "q", revisions: [revision], headRevisionId: "r", approvedRevisionId: null };
const review = { questionId: "q", revisionId: "r", createdAt: when };
const record = { workspace: { questions: [question] }, drafts: new Map(), page: "studio" };

test("실제 기록만으로 상대 시간을 표시하고 원문 정보는 노출하지 않는다", () => {
  assert.deepEqual(projectProgress(record, now), { label: "초안 작성 중", time: "2시간 전", dateTime: when });
  for (const [minutes, time] of [
    [0, "방금 전"],
    [59, "59분 전"],
    [60, "1시간 전"],
    [1440, "1일 전"],
  ]) {
    assert.equal(projectProgress(record, Date.parse(when) + minutes * 60_000).time, time);
  }
  const empty = { workspace: { questions: [], application: { deadline: "2027-02-01" } } };
  assert.equal(latestEdit(empty.workspace), 0);
  for (const item of [empty, record]) {
    const result = projectProgress(item, Date.parse(when) - 1);
    assert.equal(result.time, "수정 시각 미확인");
    assert.equal(result.dateTime, "");
  }
});

test("제출 스냅샷, 외부 평가, 일정 완료, 편집 저장 중 최신 기록을 사용한다", () => {
  const workspace = {
    questions: [question],
    application: { snapshots: [{ capturedAt: "2026-12-28T03:30:00.000Z" }] },
  };
  assert.equal(projectProgress({ workspace }, now).time, "1시간 전");
  workspace.externalReviews = [{ ...review, createdAt: "2026-12-28T04:45:00.000Z" }];
  assert.equal(projectProgress({ workspace }, now).time, "15분 전");
  workspace.application.completedActions = [{ completedAt: "2026-12-28T04:58:00.000Z" }];
  assert.equal(projectProgress({ workspace }, now).time, "2분 전");
  const lastEditedAt = "2026-12-28T04:59:00.000Z";
  assert.equal(latestEdit(workspace, lastEditedAt), Date.parse(lastEditedAt));
  assert.equal(projectProgress({ workspace, lastEditedAt }, now).time, "1분 전");
});

test("심사 화면 방문, AI 탐지율과 이전 버전 평가는 심사 완료가 아니다", () => {
  const workspace = { questions: [question], externalReviews: [] };
  for (const item of [[], [{ ...review, revisionId: "old" }], [{ ...review, kind: "ai_detection" }]]) {
    workspace.externalReviews = item;
    assert.equal(projectProgress({ workspace, page: "committee" }, now).label, "초안 작성 중");
  }
  workspace.externalReviews = [review];
  assert.equal(projectProgress({ workspace }, now).label, "심사 완료");
  workspace.questions.push({ ...question, id: "q2", headRevisionId: null, revisions: [] });
  assert.equal(projectProgress({ workspace }, now).label, "초안 작성 중");
  assert.equal(projectProgress({ ...record, studioStep: 4 }, now).label, "초안 작성 중");
  assert.equal(projectProgress({ ...record, studioReviewed: true }, now).label, "심사 완료");
});

test("현재 직무의 최신 확정본만 제출 전 확인으로 표시하고 저장 전 수정을 구분한다", () => {
  const workspace = {
    questions: [
      { ...question, approvedRevisionId: "r" },
      { ...question, id: "other", roleScope: { postingId: "other", roleIndex: 1 } },
    ],
  };
  const drafts = new Map([["q", { text: revision.text, factIds: revision.factIds }]]);
  assert.equal(projectProgress({ workspace, drafts }, now).label, "제출 전 확인");
  drafts.set("q", { text: "다른 초안", factIds: revision.factIds });
  assert.equal(projectProgress({ workspace, drafts }, now).label, "초안 작성 중");
  drafts.set("q", { text: revision.text, factIds: [] });
  assert.equal(projectProgress({ workspace, drafts }, now).label, "초안 작성 중");
  assert.equal(projectProgress({ workspace, resumeDraft: {} }, now).label, "초안 작성 중");
  const restored = [{ questionId: "q", text: "변경 내용", factIds: ["f"] }];
  assert.equal(projectProgress({ workspace, drafts: restored }, now).label, "초안 작성 중");
});
