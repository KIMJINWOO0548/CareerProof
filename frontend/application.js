import { normalizeResumeProfile } from "./resume.js";

export const applicationStatuses = Object.freeze({
  planned: "검토 중",
  draft: "작성 중",
  submitted: "지원 완료",
  screening: "서류 전형",
  interview: "면접",
  accepted: "합격",
  rejected: "불합격",
  withdrawn: "지원 철회",
});

const snapshotsLimit = 30;
const dayMs = 24 * 60 * 60 * 1000;
const koreanDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
});

function civilDate(value) {
  if (value === "") return value;
  const valid = typeof value === "string" && /^[1-9]\d{3}-\d{2}-\d{2}$/u.test(value);
  const milliseconds = valid ? Date.parse(`${value}T00:00:00.000Z`) : NaN;
  if (!Number.isFinite(milliseconds) || new Date(milliseconds).toISOString().slice(0, 10) !== value) {
    throw new Error("마감일 또는 지원일 날짜를 확인해 주세요.");
  }
  return value;
}

export function deadlineInfo(deadline, now = new Date()) {
  if (!civilDate(deadline)) return { days: null, label: "미정" };
  const epoch = date => Date.parse(`${date}T00:00:00.000Z`);
  const days = (epoch(deadline) - epoch(koreanDate.format(now))) / dayMs;
  const label = days === 0 ? "D-Day" : `D${days > 0 ? "-" : "+"}${Math.abs(days)}`;
  return { days, label };
}

function record(value, fields, label) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !fields.includes(key))) {
    throw new Error(`${label} 형식을 확인해 주세요.`);
  }
}

function text(value, max, label) {
  if (typeof value !== "string" || !value.trim() || value.length > max) {
    throw new Error(`${label} 값을 확인해 주세요.`);
  }
  return value;
}

function freezeTree(value) {
  for (const item of Object.values(value)) {
    if (item && typeof item === "object") freezeTree(item);
  }
  return Object.freeze(value);
}

function savedResume(raw) {
  const profile = normalizeResumeProfile(raw ?? undefined);
  return Object.values(profile).some(value => value.length) ? profile : null;
}

function normalizeSnapshot(raw) {
  record(raw, ["capturedAt", "submittedOn", "company", "role", "resume", "answers"], "제출본");
  const { capturedAt, submittedOn, company, role, resume, answers } = raw;
  const timestamp = new Date(capturedAt);
  if (!Number.isFinite(timestamp.getTime()) || timestamp.toISOString() !== capturedAt) {
    throw new Error("제출본을 기록한 시각이 올바르지 않습니다.");
  }
  const profile = savedResume(resume);
  if (!Array.isArray(answers) || answers.length > 100 || (!profile && !answers.length)) {
    throw new Error("제출본 문서와 답변 목록을 확인해 주세요.");
  }
  return freezeTree({
    capturedAt, submittedOn: civilDate(submittedOn), company: text(company, 200, "지원 회사"), role: text(role, 200, "직무"),
    resume: profile,
    answers: answers.map(answer => {
      record(answer, ["title", "revisionId", "text"], "제출 답변");
      return {
        title: text(answer.title, 1000, "제출 문항 제목"),
        revisionId: text(answer.revisionId, 80, "제출 답변 식별자"),
        text: text(answer.text, 50000, "제출 답변"),
      };
    }),
  });
}

export function normalizeApplicationState(raw = {}) {
  record(raw, ["status", "deadline", "submittedOn", "snapshots"], "지원 현황");
  const { status = "planned", deadline = "", submittedOn = "", snapshots = [] } = raw;
  if (typeof status !== "string" || !Object.hasOwn(applicationStatuses, status)) {
    throw new Error("지원 상태를 확인해 주세요.");
  }
  if (!Array.isArray(snapshots) || snapshots.length > snapshotsLimit) {
    throw new Error(`제출본 기록은 프로젝트당 최대 ${snapshotsLimit}개까지 보관할 수 있습니다.`);
  }
  return { status, deadline: civilDate(deadline), submittedOn: civilDate(submittedOn), snapshots: Object.freeze(snapshots.map(normalizeSnapshot)) };
}

export function recordSubmission(workspace, application = workspace.application, now = new Date()) {
  const state = normalizeApplicationState(application);
  const resume = savedResume(workspace.resume);
  const answers = workspace.questions.flatMap(question => {
    const approved = question.revisions.find(revision => revision.id === question.approvedRevisionId);
    return approved?.text.trim() ? [{ title: question.title, revisionId: approved.id, text: approved.text }] : [];
  });
  if (!resume && !answers.length) throw new Error("저장한 이력서 정보나 확정한 답변을 먼저 준비해 주세요.");
  const snapshot = {
    capturedAt: now.toISOString(), submittedOn: state.submittedOn,
    company: workspace.company, role: workspace.role, resume, answers,
  };
  return normalizeApplicationState({ ...state, snapshots: [...state.snapshots, snapshot] });
}
