import { hasResumeContent, normalizeResumeProfile } from "./resume.js";
import { countText } from "./analysis.js";
import { activeQuestions, currentRoleScope, unclassifiedQuestions } from "./role-scope.js";
import { civilDate, normalizeDeadlineTime, normalizeNextAction } from "./schedule.js";
import { normalizeCareerOpsTracker } from "./career-ops.js";

export { deadlineInfo } from "./schedule.js";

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
  return hasResumeContent(profile) ? profile : null;
}

const pdfSizeLimit = 64 * 1024 * 1024;
const evidenceLimit = 500;
const postingTextLimit = 50000;

function boundedText(value, max, label) {
  if (typeof value !== "string" || value.length > max) throw new Error(`${label} 값을 확인해 주세요.`);
  return value;
}

function readFingerprint(pdf) {
  record(pdf, ["name", "size", "sha256"], "PDF 지문");
  if (!Number.isSafeInteger(pdf.size) || pdf.size < 5 || pdf.size > pdfSizeLimit ||
    typeof pdf.sha256 !== "string" || !/^[a-f\d]{64}$/u.test(pdf.sha256)) {
    throw new Error("PDF 지문을 확인해 주세요.");
  }
  return { name: text(pdf.name, 255, "PDF 파일명"), size: pdf.size, sha256: pdf.sha256 };
}

export async function pdfFingerprint(file) {
  if (!(file instanceof File) || file.size > pdfSizeLimit || await file.slice(0, 5).text() !== "%PDF-") {
    throw new Error("64MiB 이하의 PDF 파일을 선택해 주세요.");
  }
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  return readFingerprint({ name: file.name, size: file.size, sha256 });
}

export async function matchesPdfFingerprint(fingerprint, file) {
  const current = await pdfFingerprint(file);
  return current.size === fingerprint.size && current.sha256 === fingerprint.sha256;
}

function capturePosting(research) {
  if (!research?.jdText?.trim()) return null;
  const { source = "", title = "", roleScope } = research.jobPosting ?? {};
  return {
    source, title, rawText: roleScope?.rawText || research.jdText,
    ...(roleScope ? { commonText: roleScope.commonText, roles: roleScope.roles } : {}),
  };
}

function scopedPostingText(posting, roleIndex) {
  if (roleIndex === undefined) return posting.rawText;
  return [posting.roles[roleIndex].text, posting.commonText].filter(Boolean).join("\n\n");
}

export function submissionPosting(snapshot, state) {
  const posting = state.postings?.[snapshot.postingId];
  return posting ? { ...posting, text: scopedPostingText(posting, snapshot.postingRoleIndex) } : null;
}

function normalizeCapturedPostings(raw, snapshots) {
  if (raw !== undefined && (!raw || typeof raw !== "object" || Array.isArray(raw))) {
    throw new Error("보관한 공고 형식을 확인해 주세요.");
  }
  const entries = Object.entries(raw ?? {});
  if (entries.length > snapshotsLimit) throw new Error("보관한 공고 개수를 확인해 주세요.");
  const postings = Object.fromEntries(entries.map(([key, posting]) => {
    if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/u.test(key)) throw new Error("보관한 공고 식별자를 확인해 주세요.");
    record(posting, ["source", "title", "rawText", "commonText", "roles"], "보관한 공고");
    const { source, title, rawText, commonText, roles } = posting;
    if ((roles === undefined) !== (commonText === undefined) ||
      (roles !== undefined && (!Array.isArray(roles) || roles.length < 2 || roles.length > 30))) {
      throw new Error("보관한 공고의 직무 범위를 확인해 주세요.");
    }
    const roleRows = roles?.map(role => {
      record(role, ["title", "text"], "공고 직무 범위");
      return { title: text(role.title, 200, "공고 직무"), text: boundedText(role.text, postingTextLimit, "공고 직무 범위") };
    });
    const sharedText = roleRows && boundedText(commonText, postingTextLimit, "공고 공통 범위");
    if (roleRows && roleRows.reduce((total, role) => total + role.text.length, sharedText.length) > 2 * postingTextLimit) {
      throw new Error("보관한 공고의 직무 범위 크기를 확인해 주세요.");
    }
    return [key, {
      source: boundedText(source, 4096, "공고 출처"), title: boundedText(title, 500, "공고 제목"),
      rawText: text(rawText, postingTextLimit, "공고 원문"),
      ...(roleRows ? { commonText: sharedText, roles: roleRows } : {}),
    }];
  }));
  for (const snapshot of snapshots) {
    const { postingId, postingRoleIndex, role } = snapshot;
    if (postingId === undefined) continue;
    const posting = postings[postingId];
    if (!Object.hasOwn(postings, postingId) || (posting.roles ? posting.roles[postingRoleIndex]?.title !== role : postingRoleIndex !== undefined)) {
      throw new Error("제출본에 연결된 공고 직무를 확인해 주세요.");
    }
  }
  return entries.length ? freezeTree(postings) : undefined;
}

function normalizeSnapshotEvidence(raw = []) {
  if (!Array.isArray(raw) || raw.length > evidenceLimit) throw new Error("제출본 근거 목록을 확인해 주세요.");
  const seen = new Set();
  return raw.map(fact => {
    record(fact, ["id", "text", "source"], "제출본 근거");
    const id = text(fact.id, 80, "제출본 근거 식별자");
    if (seen.has(id)) throw new Error("제출본 근거가 중복되었습니다.");
    seen.add(id);
    return { id, text: text(fact.text, 4000, "제출본 근거 내용"), source: text(fact.source, 500, "제출본 근거 출처") };
  });
}

function normalizeSnapshot(raw) {
  record(raw, ["capturedAt", "submittedOn", "company", "role", "resume", "answers", "postingId", "postingRoleIndex",
    "facts", "requirementLinks", "pdf", "resumeKind"], "제출본");
  const { capturedAt, submittedOn, company, role, resume, answers, postingId, postingRoleIndex, pdf, resumeKind } = raw;
  const timestamp = new Date(capturedAt);
  if (!Number.isFinite(timestamp.getTime()) || timestamp.toISOString() !== capturedAt) {
    throw new Error("제출본을 기록한 시각이 올바르지 않습니다.");
  }
  const profile = savedResume(resume);
  if (!Array.isArray(answers) || answers.length > 100 || (!profile && !answers.length)) {
    throw new Error("제출본 문서와 답변 목록을 확인해 주세요.");
  }
  if (postingRoleIndex !== undefined && (!postingId || !Number.isInteger(postingRoleIndex) || postingRoleIndex < 0 || postingRoleIndex >= 30)) {
    throw new Error("제출본의 공고 직무를 확인해 주세요.");
  }
  if (resumeKind !== undefined && (!profile || !["resume", "career"].includes(resumeKind))) {
    throw new Error("제출본의 이력서 종류를 확인해 주세요.");
  }
  const facts = normalizeSnapshotEvidence(raw.facts);
  const ids = new Set(facts.map(fact => fact.id));
  if (raw.requirementLinks !== undefined && (!Array.isArray(raw.requirementLinks) || raw.requirementLinks.length > evidenceLimit)) {
    throw new Error("제출본 공고 근거 목록을 확인해 주세요.");
  }
  return freezeTree({
    capturedAt, submittedOn: civilDate(submittedOn), company: text(company, 200, "지원 회사"), role: text(role, 200, "직무"),
    resume: profile,
    ...(postingId === undefined ? {} : { postingId: text(postingId, 80, "보관한 공고 식별자") }),
    ...(postingRoleIndex === undefined ? {} : { postingRoleIndex }),
    ...(raw.facts === undefined ? {} : { facts }),
    ...(raw.requirementLinks === undefined ? {} : { requirementLinks: raw.requirementLinks.map(link => {
      record(link, ["text", "priority", "factId"], "제출본 공고 연결 근거");
      if (!ids.has(link.factId) || !["required", "preferred"].includes(link.priority)) {
        throw new Error("제출본 공고 연결 근거를 확인해 주세요.");
      }
      return { text: text(link.text, postingTextLimit, "공고 요건"), priority: link.priority, factId: link.factId };
    }) }),
    ...(pdf === undefined ? {} : { pdf: readFingerprint(pdf) }),
    ...(resumeKind === undefined ? {} : { resumeKind }),
    answers: answers.map(answer => {
      record(answer, ["title", "revisionId", "text", "factIds", "characters", "limit"], "제출 답변");
      const { factIds, characters, limit } = answer;
      if (factIds !== undefined && (!Array.isArray(factIds) || factIds.length > evidenceLimit ||
        new Set(factIds).size !== factIds.length || factIds.some(id => !ids.has(id)))) {
        throw new Error("제출 답변에 연결된 근거를 확인해 주세요.");
      }
      if ((characters === undefined) !== (limit === undefined) || (characters !== undefined &&
        (!Number.isInteger(characters) || !Number.isInteger(limit) || characters < 0 || characters > limit || limit < 1 || limit > 100000))) {
        throw new Error("제출 답변 글자 수를 확인해 주세요.");
      }
      return {
        title: text(answer.title, 1000, "제출 문항 제목"),
        revisionId: text(answer.revisionId, 80, "제출 답변 식별자"),
        text: text(answer.text, 50000, "제출 답변"),
        ...(factIds === undefined ? {} : { factIds: [...factIds] }),
        ...(characters === undefined ? {} : { characters, limit }),
      };
    }),
  });
}

function normalizeCompletedActions(raw, nextAction) {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) throw new Error("완료 일정 목록을 확인해 주세요.");
  const ids = new Set(nextAction ? [nextAction.id] : []);
  return Object.freeze(raw.map(entry => {
    record(entry, ["id", "type", "title", "date", "time", "offset", "completedAt"], "완료 일정");
    const { completedAt, ...fields } = entry;
    const timestamp = new Date(completedAt);
    if (!Number.isFinite(timestamp.valueOf()) || timestamp.toISOString() !== completedAt) {
      throw new Error("일정 완료 시각을 확인해 주세요.");
    }
    const action = normalizeNextAction(fields);
    if (ids.has(action.id)) throw new Error("중복된 일정 식별자가 있습니다.");
    ids.add(action.id);
    return Object.freeze({ ...action, completedAt });
  }));
}

export function normalizeApplicationState(raw = {}) {
  record(raw, ["status", "deadline", "deadlineTime", "submittedOn", "snapshots", "nextAction", "completedActions", "postings", "tracker"], "지원 현황");
  const { status = "planned", deadline = "", submittedOn = "", snapshots = [] } = raw;
  if (typeof status !== "string" || !Object.hasOwn(applicationStatuses, status)) {
    throw new Error("지원 상태를 확인해 주세요.");
  }
  if (!Array.isArray(snapshots) || snapshots.length > snapshotsLimit) {
    throw new Error(`제출본 기록은 프로젝트당 최대 ${snapshotsLimit}개까지 보관할 수 있습니다.`);
  }
  const timing = normalizeDeadlineTime(raw.deadlineTime, deadline);
  const nextAction = normalizeNextAction(raw.nextAction);
  const completedActions = normalizeCompletedActions(raw.completedActions, nextAction);
  const normalizedSnapshots = Object.freeze(snapshots.map(normalizeSnapshot));
  const postings = normalizeCapturedPostings(raw.postings, normalizedSnapshots);
  const tracker = normalizeCareerOpsTracker(raw.tracker);
  return { status, deadline: civilDate(deadline), submittedOn: civilDate(submittedOn), snapshots: normalizedSnapshots,
    ...(tracker ? { tracker } : {}),
    ...(timing ? { deadlineTime: timing } : {}), ...(nextAction ? { nextAction } : {}),
    ...(completedActions ? { completedActions } : {}), ...(postings ? { postings } : {}) };
}

function checkCurrentAction(action, expectedId) {
  if ((action?.id ?? null) !== expectedId) throw new Error("다음 일정이 바뀌었습니다. 현재 일정을 다시 확인해 주세요.");
}

export function saveNextAction(application, expectedId, fields, makeId = () => crypto.randomUUID()) {
  checkCurrentAction(application.nextAction, expectedId);
  return normalizeApplicationState({ ...application, nextAction: { ...fields, id: expectedId ?? makeId() } });
}

export function completeNextAction(application, expectedId, now = new Date()) {
  const { nextAction, completedActions = [], ...state } = application;
  checkCurrentAction(nextAction, expectedId);
  if (!nextAction) throw new Error("완료할 다음 일정을 확인해 주세요.");
  const completed = { ...nextAction, completedAt: now.toISOString() };
  return normalizeApplicationState({ ...state, completedActions: [...completedActions, completed] });
}

function sameAnswer(draft, saved) {
  const ids = saved?.factIds ?? [];
  return draft.text === (saved?.text ?? "") && draft.factIds.length === ids.length &&
    draft.factIds.every(id => ids.includes(id));
}

export function reviewSubmission(workspace, readDraft = () => undefined) {
  const role = currentRoleScope(workspace)?.title ?? workspace.role;
  const active = activeQuestions(workspace);
  const unclassified = new Set(unclassifiedQuestions(workspace).map(question => question.id));
  const excluded = workspace.questions.filter(question => !active.includes(question)).map(({ id, title }) =>
    ({ id, title, unclassified: unclassified.has(id) }));
  const unanswered = [];
  const comparisons = [];
  const answers = [];
  for (const question of active) {
    const approved = question.revisions.find(revision => revision.id === question.approvedRevisionId);
    const head = question.revisions.find(revision => revision.id === question.headRevisionId);
    const draft = readDraft(question);
    const unsaved = Boolean(draft && !sameAnswer(draft, head));
    const editing = unsaved ? draft : head;
    if (!approved && !editing?.text.trim()) {
      unanswered.push({ id: question.id, title: question.title });
    } else if (editing && !sameAnswer(editing, approved)) {
      comparisons.push({ id: question.id, title: question.title, editing, approved, unsaved });
    }
    if (approved?.text.trim()) answers.push({ title: question.title, revisionId: approved.id, text: approved.text,
      factIds: approved.factIds, count: countText(approved.text, question.rule), limit: question.limit });
  }
  const confirmed = new Map(workspace.facts.filter(fact => fact.verified).map(fact => [fact.id, fact]));
  const requirementLinks = (workspace.research?.requirementLinks ?? []).filter(link => confirmed.has(link.factId));
  const ids = new Set([...answers.flatMap(answer => answer.factIds), ...requirementLinks.map(link => link.factId)]);
  const facts = [...ids].flatMap(id => confirmed.has(id) ? [confirmed.get(id)] : []);
  // Keep draft-only evidence available for comparison and revalidation, outside the submitted facts.
  const draftIds = new Set(comparisons.flatMap(({ editing }) => editing.factIds));
  const draftFacts = [...draftIds].filter(id => !ids.has(id) && confirmed.has(id)).map(id => confirmed.get(id));
  return {
    company: workspace.company, role, scopeMismatch: role !== workspace.role,
    postingText: workspace.research?.jdText ?? "", postingSource: workspace.research?.jobPosting?.source ?? "",
    posting: capturePosting(workspace.research),
    resume: savedResume(workspace.resume), answers, facts, requirementLinks,
    questionCount: active.length, unanswered, comparisons, draftFacts, excluded,
  };
}

export function recordSubmission(workspace, application = workspace.application, now = new Date(), { pdf, resumeKind } = {}) {
  const state = normalizeApplicationState(application);
  const { role, scopeMismatch, resume, posting, answers, facts, requirementLinks } = reviewSubmission(workspace);
  if (scopeMismatch) throw new Error("프로젝트와 공고의 지원 직무가 다릅니다. 공고 화면에서 직무 변경을 먼저 확인해 주세요.");
  if (!resume && !answers.length) throw new Error("저장한 이력서 정보나 확정한 답변을 먼저 준비해 주세요.");
  const key = posting && JSON.stringify(posting);
  const previousPosting = key && Object.entries(state.postings ?? {}).find(([, saved]) => JSON.stringify(saved) === key);
  const postingId = posting ? previousPosting?.[0] ?? crypto.randomUUID() : undefined;
  const postingRoleIndex = workspace.research?.jobPosting?.roleScope?.selected;
  const snapshot = {
    capturedAt: now.toISOString(), submittedOn: state.submittedOn,
    company: workspace.company, role, resume,
    answers: answers.map(({ count, ...answer }) => ({ ...answer, characters: count.chars })),
    facts: facts.map(({ id, text: factText, source }) => ({ id, text: factText, source })), requirementLinks,
    ...(posting ? { postingId, ...(postingRoleIndex === undefined ? {} : { postingRoleIndex }) } : {}),
    ...(pdf === undefined ? {} : { pdf }),
    ...(resume ? { resumeKind: resumeKind ?? "resume" } : {}),
  };
  const postings = posting && !previousPosting ? { ...state.postings, [postingId]: posting } : state.postings;
  return normalizeApplicationState({ ...state, snapshots: [...state.snapshots, snapshot], ...(postings ? { postings } : {}) });
}
