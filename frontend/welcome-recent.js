import { activeQuestions } from "./role-scope.js";

// Older project sessions only timestamp individual saved changes.
export function latestEdit(workspace, lastEditedAt) {
  let latest = Date.parse(lastEditedAt) || 0;
  function include(value) {
    latest = Math.max(latest, Date.parse(value) || 0);
  }
  for (const question of workspace.questions) {
    for (const revision of question.revisions) include(revision.createdAt);
  }
  for (const review of workspace.externalReviews ?? []) include(review.createdAt);
  for (const snapshot of workspace.application?.snapshots ?? []) include(snapshot.capturedAt);
  for (const action of workspace.application?.completedActions ?? []) include(action.completedAt);
  return latest;
}

function stageLabel({ workspace, drafts, resumeDraft, studioReviewed }) {
  const questions = activeQuestions(workspace);
  const byQuestion = Array.isArray(drafts) ? new Map(drafts.map((draft) => [draft.questionId, draft])) : drafts;
  const matchesSaved =
    questions.length > 0 &&
    !resumeDraft &&
    questions.every((q) => {
      const saved = q.revisions.at(-1);
      if (!saved?.text.trim() || saved.id !== q.headRevisionId) return false;
      const draft = byQuestion?.get(q.id);
      return (
        !draft ||
        (draft.text === saved.text &&
          draft.factIds.length === saved.factIds.length &&
          draft.factIds.every((id) => saved.factIds.includes(id)))
      );
    });
  if (matchesSaved && questions.every((q) => q.approvedRevisionId === q.headRevisionId)) return "제출 전 확인";
  if (studioReviewed) return "심사 완료";
  if (matchesSaved && workspace.externalReviews?.length) {
    const reviewed = new Set(
      workspace.externalReviews.filter((row) => row.kind !== "ai_detection").map((row) => row.revisionId),
    );
    if (questions.every((q) => reviewed.has(q.headRevisionId))) return "심사 완료";
  }
  return "초안 작성 중";
}

function relativeTime(elapsed) {
  const minutes = Math.floor(elapsed / 60_000);
  if (!minutes) return "방금 전";
  if (minutes < 60) return `${minutes}분 전`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}시간 전`;
  return `${Math.floor(minutes / 1440)}일 전`;
}

export function projectProgress(record, now = Date.now()) {
  const edited = latestEdit(record.workspace, record.lastEditedAt);
  const known = edited > 0 && edited <= now;
  return {
    label: stageLabel(record),
    time: known ? relativeTime(now - edited) : "수정 시각 미확인",
    dateTime: known ? new Date(edited).toISOString() : "",
  };
}
