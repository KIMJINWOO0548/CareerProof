import { countText } from "./analysis.js";
import { mountCalibration } from "./calibration.js";
import { applyCountingPreset, countingPresets } from "./counting-presets.js";
import { matchRequirements, recommendQuestionFacts, requirementLabel } from "./research.js";
import { mountResearch } from "./research-ui.js";
import { mountFacts } from "./facts-ui.js";
import { mountResume } from "./resume-ui.js";
import { hasResumeContent, resumeDigest, resumeEditFields, resumeTemplates } from "./resume.js";
import { buildSubmissionReview, exportAnswerDetails, mountApplications } from "./application-ui.js";
import { openTrackerImport, prepareTrackerImport } from "./career-ops-import.js";
import { questionGuide } from "./writer-guide.js";
import { highlightAnswer, mountWriterReview } from "./writer-review.js";
import { mountWriterProposal } from "./writer-proposal.js";
import { mountWriterContext } from "./writer-context.js";
import { mountProjectTree } from "./project-tree.js";
import { createCommandSearch } from "./command-search.js";
import { sampleTourWorkspace } from "./demo.js";
import { mountCommittee } from "./committee-ui.js";
import { createLoop } from "./loop.js";
import { createRunJournal, ensureSession, flushRunJournals } from "./journal.js";
import { mountStyleTools } from "./style-tools.js";
import { openAgentDraft } from "./agent-ui.js";
import { archiveDigest, download, saveJsonBackup, saveProjectArchive } from "./export-file.js";
import { RemoteRun, listRemoteRuns, openRemoteRun, startRemoteRun, deleteRemoteRun } from "./remote-runs.js";
import { applyBaseProfile, baseProfileFromWorkspace, normalizeBaseProfile } from "./base-profile.js";
import { mountOnboarding } from "./onboarding.js";
import { welcomeView } from "./welcome.js";
import { mountStudio, studioSession } from "./studio.js";
import { maskPrivate } from "./proof-privacy.js";
import { answerOutput, mountChecklist } from "./studio-checklist.js";
import { mountOllamaDiscovery, mountPasteDraft, pasteDraftMarkup } from "./paste-draft.js";
import { currentRoleScope } from "./role-scope.js";
import { createWorkspaceArchive, desktopSessionFormat, prepareArchivedProjectClose, prepareWorkspaceArchiveRestore, readWorkspaceArchive,
  restoreSessionProject, workspaceArchiveLimit, workspaceProjectLimit, workspaceSessionVersion } from "./workspace-archive.js";
import {
  createWorkspace, copyFacts, importResume, addQuestion, setResearch, setResumeProfile, setApplicationState,
  saveRevision, approveRevision, backupWorkspace, restoreWorkspace, activeQuestions, unclassifiedQuestions,
  planRoleChange, applyRoleChange, prepareRoleChange, createRoleWorkspace, classifyRoleQuestion,
} from "./workspace.js";

const stage = document.querySelector("#stage");
const sampleTour = document.querySelector("#sample-tour");
const applicationSteps = document.querySelector("#application-steps");
const dialog = document.querySelector("#review");
const status = document.querySelector("#status");
const notice = document.querySelector("#shell-notice");
const restoreFile = document.querySelector("#restore-file");
const restoreArchiveFile = document.querySelector("#restore-workspace-archive-file");
const topbarActions = document.querySelector("#topbar-actions");
const questionSelect = document.querySelector("#question-select");
const projectSwitcher = document.querySelector("#project-switcher");
const tree = document.querySelector("#project-tree");
const commandPalette = document.querySelector("#command-palette");
const projects = [];
const sampleSteps = [
  { page: "resume", label: "A4 템플릿", hint: "‘깔끔한 2단형’이나 ‘한국형 표형’을 골라 A4 미리보기를 비교해 보세요." },
  { page: "research", label: "공고 매칭", hint: "C++ 장비 제어 요건에 연결된 시험일지 문장을 확인하세요." },
  { page: "writer", label: "초안 검토", hint: "복붙 모드에서 답변의 시험 횟수를 시험일지와 대조해 보세요." },
  { page: "applications", label: "면접 질문", hint: "제출한 이력서와 답변에서 나온 후속 질문을 살펴보세요." },
];
let sampleProject = null;
let drafts = new Map();
let loops = new Map();
const recentWriter = new WeakMap();
const titles = { studio: "지원서 작성", writer: "문항 작성", facts: "사실 원장", research: "공고 매칭", committee: "심사 위원회", resume: "이력서 · 경력기술서", applications: "지원 현황", export: "확정본 내보내기" };
let committeeView;
let disposeResume;
let writerReview;
let writerProposal;
let linkingRequirement = null;
let researchSelection = null;
const kinds = { self_intro: "자기소개서", career_desc: "경력기술서", portfolio: "포트폴리오 설명", resume_form: "이력서 양식" };
const narrativeKind = kind => kind === "self_intro" || kind === "career_desc";
const cloudModels = {anthropic: "claude-haiku-4-5-20251001", openai: "gpt-4.1-mini-2025-04-14", gemini: "gemini-2.5-flash-lite"};
const isCloud = provider => Object.hasOwn(cloudModels, provider);
let workspace = null;
let currentPage = "writer";
let activeId = null;
let request = null;
let modelName = "";
let needsBackup = false;
let openingWorker = false;
const desktopMode = window.careerProofDesktop === true;
const browserBaseProfileKey = "careerproof-base-profile-v1";
const desktopEndpoint = "/api/desktop/workspaces";
let desktopStarting = desktopMode;
let desktopReady = false;
let desktopPaused = false;
let desktopEraseRunning = false;
let desktopVersion = 0;
let savedDesktopVersion = 0;
let desktopTimer;
let desktopWrite;
let desktopChange;
let desktopError = "";
let lastDesktopTitle = null;
let baseProfile = desktopMode ? null : readBrowserBaseProfile();
let unreadableDesktopProfile = null;

function publishDesktopTitle(workspaceReady = false) {
  const host = desktopMode && window.chrome?.webview;
  if (!host || workspaceReady !== (lastDesktopTitle === null)) return;
  const company = (workspace?.company ?? "").trim().replace(/\s+/g, " ");
  const title = Array.from(company).slice(0, 80).join("");
  if (title === lastDesktopTitle) return;
  lastDesktopTitle = title;
  const type = workspaceReady ? "careerproof-workspace-ready" : "careerproof-window-title";
  host.postMessage(workspaceReady && !title ? { type } : { type, title });
}

function warnBeforeUnload(event) {
  event.preventDefault();
  event.returnValue = "";
}

function refreshUnloadGuard() {
  const unsaved = desktopMode ? desktopVersion !== savedDesktopVersion : projects.some(item => item.unsaved);
  if (unsaved || request ||
      [...loops.values()].some(run => !run.remote && ["running","pausing"].includes(run.controller.state.phase))) {
    window.addEventListener("beforeunload", warnBeforeUnload);
  } else {
    window.removeEventListener("beforeunload", warnBeforeUnload);
  }
}

function trackChanges(workspaceChanged = needsBackup, sessionChanged = true) {
  needsBackup = workspaceChanged;
  const project = projects.find(item => item.workspace === workspace);
  if (project) {
    project.unsaved = needsBackup || Boolean(project.resumeDraft) || workspace.questions.some(modified);
    if (sessionChanged) {
      project.lastEditedAt = new Date().toISOString();
      if (currentPage !== "resume") project.studioReviewed = false;
    }
  }
  updateProgress();
  if (sessionChanged) scheduleDesktopSave();
  refreshUnloadGuard();
}

function scheduleDesktopSave() {
  if (!desktopMode || desktopStarting) return;
  desktopVersion += 1;
  if (!desktopReady || desktopPaused) return;
  window.clearTimeout(desktopTimer);
  desktopTimer = window.setTimeout(() => void flushDesktopSession(), 400);
}

function captureProject(project) {
  const selected = project.workspace === workspace;
  const verifiedIds = new Set(project.workspace.facts.filter(fact => fact.verified).map(fact => fact.id));
  const savedDrafts = [];
  for (const question of project.workspace.questions) {
    const draft = project.drafts.get(question.id);
    if (!draft || draft.baseRevisionId !== question.headRevisionId) continue;
    const revision = revisionOf(question);
    const recordedIds = revision?.factIds ?? [];
    const factIds = draft.factIds.filter(id => verifiedIds.has(id));
    if (draft.text !== (revision?.text ?? "") || factIds.length !== recordedIds.length ||
        factIds.some(id => !recordedIds.includes(id))) {
      savedDrafts.push({ questionId: question.id, text: draft.text, factIds, baseRevisionId: draft.baseRevisionId });
    }
  }
  return {
    workspace: JSON.parse(backupWorkspace(project.workspace)), drafts: savedDrafts,
    activeId: selected ? activeId : project.activeId, page: selected ? currentPage : project.page,
    ...(project.resumeDraft ? { resumeDraft: { ...project.resumeDraft } } : {}),
  };
}

function captureDesktopSession() {
  const profile = baseProfile ?? unreadableDesktopProfile;
  const records = projects.map(project => ({
    ...captureProject(project),
    ...(project.studioStep && { studioStep: project.studioStep }),
    ...(project.studioReviewed && { studioReviewed: true }),
    ...(project.lastEditedAt && { lastEditedAt: project.lastEditedAt }),
  }));
  return {
    format: desktopSessionFormat,
    version: workspaceSessionVersion(records),
    projects: records,
    selected: projects.length ? projects.findIndex(project => project.workspace === workspace) : null,
    ...(profile ? { baseProfile: profile } : {}),
  };
}

function restoreDesktopSession(session) {
  const invalidSession = () => { throw new Error("로컬 작업 공간 형식을 확인하세요."); };
  if (!session || session.format !== desktopSessionFormat || ![1, 2].includes(session.version) ||
      !Array.isArray(session.projects) || session.projects.length > workspaceProjectLimit) invalidSession();
  const { selected } = session;
  if (session.projects.length ? !Number.isInteger(selected) || selected < 0 || selected >= session.projects.length : selected !== null) {
    invalidSession();
  }
  const restored = session.projects.map(record => restoredProject(restoreSessionProject(record, session.version)));
  try { baseProfile = normalizeBaseProfile(session.baseProfile); }
  catch { unreadableDesktopProfile = session.baseProfile; }
  projects.push(...restored);
  if (selected !== null) activateProject(restored[selected]);
}

function restoredProject({ workspace: restoredWorkspace, drafts: savedDrafts, activeId: selected, page, resumeDraft,
  studioStep, studioReviewed, lastEditedAt }) {
  const draftMap = new Map(savedDrafts.map(({ questionId, ...draft }) => [questionId, { ...draft, proposal: null }]));
  if (studioStep) studioSession(restoredWorkspace, activeQuestions(restoredWorkspace)).step = studioStep;
  return { workspace: restoredWorkspace, drafts: draftMap, loops: new Map(), needsBackup: false, resumeDraft,
    studioStep, studioReviewed, lastEditedAt,
    unsaved: Boolean(resumeDraft || savedDrafts.length),
    activeId: activeSelection(restoredWorkspace, selected), page, researchSelection: null };
}

async function loadDesktopSession() {
  try {
    const response = await fetch(desktopEndpoint, { cache: "no-store" });
    if (!response.ok) throw new Error("Desktop session read failed");
    const session = await response.json();
    if (session !== null) restoreDesktopSession(session);
    desktopReady = true;
  } catch {
    desktopError = "로컬 프로젝트를 불러오지 못해 자동 저장을 중지했습니다. 편집본은 저장 버튼을 누른 뒤 작업 JSON으로 내보낼 수 있습니다.";
    tell(desktopError, "error");
  } finally {
    desktopStarting = false;
  }
}

async function saveDesktopPayload(session) {
  const response = await fetch(desktopEndpoint, { method: "POST", cache: "no-store",
    headers: { "Content-Type": "application/json", "X-CareerProof-Request": "1" },
    body: JSON.stringify(session) });
  if (response.status === 413) {
    throw new Error("로컬 프로젝트의 전체 저장 한도는 32MiB입니다. 편집본을 작업 JSON으로 내보내세요.");
  }
  if (!response.ok || (await response.json()).saved !== true) {
    throw new Error("로컬 저장에 실패했습니다. 다시 저장하거나 작업 파일을 내보내세요.");
  }
}

async function writeDesktopSession() {
  try {
    while (!desktopPaused && desktopVersion !== savedDesktopVersion) {
      await waitForResumeDrafts();
      if (desktopPaused) break;
      const version = desktopVersion;
      await saveDesktopPayload(captureDesktopSession());
      savedDesktopVersion = version;
    }
    if (desktopError && status.textContent === desktopError) tell();
    desktopError = "";
  } catch (error) {
    desktopError = error instanceof Error && error.message.startsWith("로컬") ? error.message :
      "로컬 저장에 실패했습니다. 다시 저장하거나 작업 파일을 내보내세요.";
    tell(desktopError, "error");
  } finally {
    refreshUnloadGuard();
    updateVersionState();
  }
  return desktopVersion === savedDesktopVersion;
}

async function flushDesktopSession() {
  if (!desktopMode || desktopVersion === savedDesktopVersion) return true;
  if (!desktopReady || desktopPaused) {
    if (desktopError) tell(desktopError, "error");
    return false;
  }
  window.clearTimeout(desktopTimer);
  desktopWrite ??= writeDesktopSession().finally(() => { desktopWrite = null; });
  return desktopWrite;
}

function applyDesktopSave(prepare) {
  if (!desktopReady || desktopPaused) return Promise.reject(new Error("앱의 로컬 저장을 사용할 수 없습니다."));
  desktopPaused = true;
  window.clearTimeout(desktopTimer);
  async function save() {
    await desktopWrite;
    await waitForResumeDrafts();
    const { session, publish } = prepare();
    session.version = workspaceSessionVersion(session.projects);
    const version = desktopVersion;
    await saveDesktopPayload(session);
    savedDesktopVersion = version;
    desktopError = "";
    publish();
  }
  desktopChange = save().finally(() => {
    desktopChange = null;
    desktopPaused = false;
    if (desktopVersion !== savedDesktopVersion) desktopTimer = window.setTimeout(() => void flushDesktopSession(), 400);
    refreshUnloadGuard();
    updateVersionState();
  });
  return desktopChange;
}

async function waitForResumeDrafts(records = projects) {
  while (records.some(record => record.resumeDraftDigest)) {
    await Promise.all(records.map(record => record.resumeDraftDigest));
  }
}

function changeResumeDraft(record, fields) {
  const saved = resumeEditFields(record.workspace.resume);
  if (!record.savingResume && JSON.stringify(saved) === JSON.stringify(fields)) {
    record.resumeDraft = undefined;
  } else {
    record.resumeDraft = { baseResumeSha256: record.resumeDraft?.baseResumeSha256, fields };
    if (!record.resumeDraft.baseResumeSha256 && !record.resumeDraftDigest) {
      record.resumeDraftDigest = resumeDigest(record.workspace.resume).then(digest => {
        if (record.resumeDraft && !record.resumeDraft.baseResumeSha256) record.resumeDraft.baseResumeSha256 = digest;
      }).finally(() => { record.resumeDraftDigest = null; });
      record.resumeDraftDigest.catch(report);
    }
  }
  if (record.workspace === workspace) trackChanges();
  return Boolean(record.resumeDraft);
}

async function saveProjectResume(record, profile, { acceptChangedBase = false } = {}) {
  if (record.savingResume) throw new Error("이력서 저장이 진행 중입니다.");
  const target = record.workspace;
  const original = target.resume;
  const submitted = record.resumeDraft;
  record.savingResume = true;
  try {
    await record.resumeDraftDigest;
    const [oldDigest, newDigest] = await Promise.all([resumeDigest(original), resumeDigest(profile)]);
    if (submitted && submitted.baseResumeSha256 !== oldDigest && !acceptChangedBase) {
      throw new Error("저장본이 바뀌었습니다. 편집본과 저장본을 먼저 비교해 주세요.");
    }
    const staged = { ...target };
    setResumeProfile(staged, profile);
    function remainingDraft() {
      const current = record.resumeDraft;
      if (current && current !== submitted && JSON.stringify(resumeEditFields(profile)) !== JSON.stringify(current.fields)) {
        return { ...current, baseResumeSha256: newDigest };
      }
    }
    const editedAt = new Date().toISOString();
    function publish() {
      target.resume = staged.resume;
      record.lastEditedAt = editedAt;
      record.resumeDraft = remainingDraft();
      if (workspace === target) trackChanges(true, false);
      else {
        record.needsBackup = record.unsaved = true;
        refreshUnloadGuard();
      }
    }
    if (target.resume !== original || !projects.includes(record)) throw new Error("저장할 이력서가 바뀌었습니다. 다시 확인해 주세요.");
    if (desktopMode) {
      await applyDesktopSave(() => {
        if (target.resume !== original || !projects.includes(record)) throw new Error("저장할 이력서가 바뀌었습니다. 다시 확인해 주세요.");
        const session = captureDesktopSession();
        const candidate = session.projects[projects.indexOf(record)];
        candidate.lastEditedAt = editedAt;
        setResumeProfile(candidate.workspace, profile);
        const draft = remainingDraft();
        if (draft) candidate.resumeDraft = draft;
        else delete candidate.resumeDraft;
        session.version = workspaceSessionVersion(session.projects);
        return { session, publish };
      });
    } else publish();
    return Boolean(record.resumeDraft);
  } finally {
    record.savingResume = false;
  }
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function tell(message = "", level = "info") {
  status.dataset.level = level;
  status.textContent = message;
  notice.hidden = !message;
}

function report(error) {
  tell(error instanceof Error ? error.message : "요청을 처리하지 못했습니다.", "error");
}

document.querySelector("#status-dismiss").onclick = () => tell();

function button(label, action, variant = "secondary", disabled = false) {
  return `<button type="button" class="btn ${variant}" data-action="${action}" ${disabled ? "disabled" : ""}>${esc(label)}</button>`;
}

function field(label, name, attributes = "") {
  return `<label class="field"><span>${esc(label)}</span><input name="${name}" ${attributes}></label>`;
}

function activeQuestion() {
  return workspace && activeQuestions(workspace).find(question => question.id === activeId);
}

function activeSelection(target, selectedId) {
  const questions = activeQuestions(target);
  return questions.some(question => question.id === selectedId) ? selectedId : questions[0]?.id ?? null;
}

function submissionQuestions() {
  const selectedRole = currentRoleScope(workspace)?.title ?? workspace.role;
  return selectedRole === workspace.role ? activeQuestions(workspace) : [];
}

function revisionOf(question, id = question.headRevisionId) {
  return question.revisions.find(revision => revision.id === id);
}

function revisionLabel(question, id) {
  const index = question.revisions.findIndex(revision => revision.id === id);
  return index < 0 ? "없음" : `v${index + 1}`;
}

function draftOf(question) {
  if (!drafts.has(question.id)) {
    const revision = revisionOf(question);
    drafts.set(question.id, {
      text: revision?.text ?? "", factIds: [...(revision?.factIds ?? [])],
      baseRevisionId: question.headRevisionId, proposal: null,
    });
  }
  return drafts.get(question.id);
}

function modified(question) {
  const draft = draftOf(question);
  const revision = revisionOf(question);
  const savedIds = revision?.factIds ?? [];
  return draft.text !== (revision?.text ?? "") || draft.factIds.length !== savedIds.length
    || draft.factIds.some(id => !savedIds.includes(id));
}

function openDialog(title, html, bind) {
  dialog.innerHTML = `
    <div class="dialog-head"><h2 id="review-title">${esc(title)}</h2>
      <button type="button" class="icon-btn" data-close aria-label="닫기">×</button></div>
    ${html}`;
  dialog.querySelector("[data-close]").onclick = () => dialog.close();
  bind?.(dialog);
  mountQuestionSettings(dialog.querySelector("#question-form"));
  dialog.showModal();
}

function goto(page, moveFocus = true) {
  currentPage = page;
  if (page !== "facts") linkingRequirement = null;
  tell();
  render();
  scheduleDesktopSave();
  refreshUnloadGuard();
  stage.scrollTop = 0;
  if (moveFocus) {
    const title = document.querySelector("#page-title");
    (title.offsetParent ? title : questionSelect).focus();
  }
}

function stopModelWork() {
  request?.controller.abort();
  request = null;
  for (const run of loops.values()) {
    if (run.remote) { run.controller.dispose(); continue; }
    run.key = "";
    if (["running", "pausing", "paused"].includes(run.controller.state.phase)) run.controller.cancel();
  }
}

window.addEventListener("pagehide", stopModelWork);
window.addEventListener("pageshow", event => {
  if (event.persisted) for (const run of loops.values()) {
    if (run.remote) { run.controller.disposed = false; run.controller.watch(); }
  }
});

function setWorkspace(next, needsFirstBackup = false, page = activeQuestions(next).length ? "writer" : "facts") {
  activateProject({ workspace: next, drafts: new Map(), loops: new Map(),
    ...(needsFirstBackup && { lastEditedAt: new Date().toISOString() }),
    needsBackup: needsFirstBackup, activeId: activeSelection(next),
    page, researchSelection: null });
}

function activateProject(next, documentId) {
  if (documentId && activeSelection(next.workspace, documentId) !== documentId) {
    throw new Error("이 문항이 속한 직무를 먼저 선택하세요.");
  }
  if (next.workspace === workspace) {
    if (documentId) {
      activeId = documentId;
      goto("writer");
    }
    return;
  }
  if (desktopMode && projects.length >= workspaceProjectLimit && !projects.includes(next)) {
    throw new Error(`데스크톱에서는 지원 프로젝트를 최대 ${workspaceProjectLimit}개까지 열 수 있습니다.`);
  }
  const localWork = [...loops.values()].some(run =>
    run.controller.busy || (!run.remote && ["idle", "running", "pausing"].includes(run.controller.state.phase)));
  if (request || openingWorker || localWork || committeeView?.isBusy()) {
    throw new Error("진행 중인 작성이나 심사를 마친 다음 지원 프로젝트를 전환하세요.");
  }
  const previous = projects.find(item => item.workspace === workspace);
  if (previous) {
    Object.assign(previous, { needsBackup, activeId, page: currentPage, researchSelection });
    for (const run of loops.values()) if (run.remote) run.controller.dispose();
  }
  if (!projects.includes(next)) projects.push(next);
  linkingRequirement = null;
  ({ workspace, drafts, loops, needsBackup, activeId, researchSelection } = next);
  if (documentId) activeId = documentId;
  for (const run of loops.values()) {
    if (run.remote) { run.controller.disposed = false; run.controller.watch(); }
  }
  trackChanges(needsBackup, false);
  goto(documentId ? "writer" : next.page);
}

function updateProgress() {
  const progress = document.querySelector("#workspace-progress");
  const questions = workspace ? activeQuestions(workspace) : [];
  const approved = questions.filter(question => question.approvedRevisionId).length;
  progress.hidden = !workspace;
  progress.querySelector("#approval-count").textContent = `${approved} / ${questions.length}`;
  progress.querySelector("#approval-progress").value = questions.length ? approved / questions.length : 0;
}

function renderChrome() {
  const step = currentPage === "resume" ? "facts" : currentPage === "writer" ? "committee" : currentPage;
  applicationSteps.hidden = stage.dataset.page === "welcome" || ["applications", "studio"].includes(currentPage);
  for (const control of applicationSteps.querySelectorAll("[data-step]")) {
    if (!applicationSteps.hidden && control.dataset.step === step) control.setAttribute("aria-current", "step");
    else control.removeAttribute("aria-current");
    control.disabled = control.dataset.step === currentPage;
  }
  const title = document.querySelector("#page-title");
  const writing = workspace && currentPage === "writer";
  const question = writing && activeQuestion();
  title.textContent = question ? `${kinds[question.kind]} · ${activeQuestions(workspace).indexOf(question) + 1}번` :
    workspace ? titles[currentPage] : "새 지원 프로젝트";
  const breadcrumb = document.querySelector("#breadcrumb-project");
  breadcrumb.hidden = !workspace || currentPage === "applications";
  breadcrumb.textContent = workspace?.company ?? "";
  document.querySelector("#project-company").textContent = workspace?.company ?? "지원 프로젝트";
  const role = document.querySelector("#project-role");
  role.textContent = workspace?.role ?? "";
  role.hidden = !workspace;
  document.querySelector("#project-list").innerHTML = projects.map((item, index) =>
    `<button type="button" class="workspace-option" data-project="${index}" ${item.workspace === workspace ? 'aria-current="true"' : ""}>
      <strong>${esc(item.workspace.company)}</strong><span>${esc(item.workspace.role)}</span>
    </button>`).join("");

  questionSelect.hidden = !question;
  questionSelect.innerHTML = question ? activeQuestions(workspace).map((item, index) =>
    `<option value="${esc(item.id)}"${item === question ? " selected" : ""}>${index + 1}. ${esc(item.title)}</option>`).join("") : "";
  topbarActions.innerHTML = workspace ? [
    writing && button("문항 추가", "add-question", "ghost"),
    question && button("편집본 저장", "save", "secondary", true),
    question && button("확정 검토", "approve", "primary", true),
    ["resume", "facts"].includes(currentPage) && button("내 기본 프로필", "base-profile", "ghost"),
    currentPage !== "export" && button("내보내기", "to-export", "ghost"),
  ].filter(Boolean).join("") : "";
  mountProjectTree(tree, { projects, workspace, activeId, page: currentPage,
    onOpen: openProjectDocument, onCreate: () => handleAction("new-project").catch(showError), onArchive: openProjectArchive });
  renderSampleTour();
  updateProgress();
}

function renderSampleTour() {
  sampleTour.hidden = !sampleProject || workspace !== sampleProject;
  if (sampleTour.hidden) return;
  const current = sampleSteps.findIndex(step => step.page === currentPage);
  const next = sampleSteps[current + 1];
  sampleTour.innerHTML = `<div class="sample-tour-buttons">
      ${sampleSteps.map(step => `<button type="button" class="btn ghost" data-sample-page="${step.page}"
        ${step.page === currentPage ? 'aria-current="step"' : ""}>${step.label}</button>`).join("")}
    </div><div class="sample-tour-actions">
      ${next ? `<button type="button" class="btn secondary" data-sample-page="${next.page}">다음 · ${next.label}</button>` : ""}
      <button type="button" class="btn ghost" data-sample-stop>${next ? "안내 닫기" : "둘러보기 마치기"}</button>
    </div>
    ${current >= 0 ? `<p class="metadata">${sampleSteps[current].hint}</p>` : ""}`;
}

function showSampleStep(page) {
  if (workspace !== sampleProject || !sampleSteps.some(step => step.page === page)) return;
  goto(page, page !== "applications");
  if (page === "writer") openPasteDraft(activeQuestion(), true);
  if (page === "applications") stage.querySelector(".application-interview:not([hidden]) h4")?.scrollIntoView({ block: "nearest" });
}

sampleTour.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.hasAttribute("data-sample-stop")) {
    sampleProject = null;
    renderSampleTour();
    document.querySelector("#page-title").focus();
  } else showSampleStep(button.dataset.samplePage);
});

function openProjectDocument(index, questionId) {
  try {
    activateProject(projects[index], questionId);
    if (!questionId) goto("writer");
  }
  catch (error) { showError(error); }
}

let disposeStudio;
function render() {
  disposeStudio?.();
  disposeStudio = undefined;
  committeeView?.dispose();
  disposeResume?.();
  disposeResume = undefined;
  committeeView = null;
  writerReview = null;
  writerProposal = null;
  // Keep the restored project and its last page intact until the user resumes it.
  const showStart = !workspace || desktopStarting;
  stage.dataset.page = showStart ? "welcome" : currentPage;
  renderChrome();
  document.querySelectorAll("[data-nav]").forEach(link => {
    link.disabled = !workspace;
    if (workspace && link.dataset.nav === currentPage) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  if (showStart) {
    stage.innerHTML = welcomeView({ projects, workspace, desktopMode, desktopError, manualForm: createProjectForm(), escape: esc });
    mountProjectOnboarding(stage.querySelector("#one-click-onboarding"));
  } else if (currentPage === "studio") {
    const record = projects.find(item => item.workspace === workspace);
    disposeStudio = mountStudio(stage, {
      workspace, questions: activeQuestions(workspace), draftOf, escape: esc, notify: tell,
      reviewed: record.studioReviewed,
      onStage(step, reviewed) {
        if (record.studioStep === step && Boolean(record.studioReviewed) === reviewed) return;
        record.studioStep = step;
        record.studioReviewed = reviewed;
        scheduleDesktopSave();
        refreshUnloadGuard();
      },
      changed: () => trackChanges(true), navigate: goto, busy: generating, openDialog,
      edit: q => { activeId = q.id; goto("writer"); },
    });
  } else if (currentPage === "writer") {
    stage.innerHTML = writerPage();
    mountQuestionSettings(stage.querySelector("#question-form"));
    if (activeQuestion()) {
      const question = activeQuestion();
      const draft = draftOf(question);
      mountStyleTools(stage.querySelector(".writer-tools"), workspace, question, () => {
        trackChanges(true);
        writerReview?.update();
      });
      stage.querySelector("#answer").value = draft.text;
      writerReview = mountWriterReview(stage, workspace, question, draft, () => writerProposal?.showEditor());
      writerProposal = mountWriterProposal(stage, { draft, question,
        onCompare: comparing => setWritingAction(question, comparing),
        onAccept: () => handleAction("apply-offer").catch(showError),
        onReject: () => handleAction("dismiss-offer").catch(showError),
      });
      mountWriterContext(stage, { workspace, question, onNavigate: goto,
        onQuote: quote => editFromCommittee({ ...quote, questionId: question.id }) });
      mountWriterTabs();
      updateEditor();
    }
  } else if (currentPage === "facts") {
    mountFacts(stage, { workspace,
      onChanged: message => { trackChanges(true); if (message) tell(message); },
      onCopyFacts: factSourceProjects().length ? openFactCopy : undefined,
      linkLabel: linkingRequirement ? "요건에 이 사실 연결" : undefined,
      onLinkFact: linkingRequirement ? fact => {
        try { changeRequirementLink(linkingRequirement, fact.id, true); }
        catch (error) { showError(error); }
      } : undefined,
    });
  } else if (currentPage === "research") {
    mountResearch(stage, { workspace, onChanged: () => trackChanges(true),
      onApplyPosting: reviewRoleChange,
      onQuestion: q => {
        activeId = q.id;
        updateProgress();
        scheduleDesktopSave();
        refreshUnloadGuard();
      },
      selectedRequirementId: researchSelection,
      onLinkRequirement: row => { linkingRequirement = row; goto("facts"); tell(row.text + " · 연결할 확인된 사실을 선택하세요."); },
      onUnlinkRequirement: (row, factId) => changeRequirementLink(row, factId, false),
    });
  } else if (currentPage === "resume") {
    const record = projects.find(item => item.workspace === workspace);
    disposeResume = mountResume(stage, workspace.resume, {
      draft: record.resumeDraft,
      onDraftChange: fields => changeResumeDraft(record, fields),
      onSave: (profile, options) => saveProjectResume(record, profile, options),
    });
  } else if (currentPage === "applications") {
    mountApplications(stage, { projects: projects.map(record => record.workspace), selectedWorkspace: workspace, onSave: saveApplication,
      onReview: openSubmissionReview,
      previewInterview: workspace === sampleProject,
      onOpen: target => {
        const record = projects.find(item => item.workspace === target);
        if (!record) return;
        try {
          const questionId = activeSelection(target, target === workspace ? activeId : record.activeId);
          activateProject(record, questionId);
          if (!questionId) goto("facts");
        } catch (error) { report(error); }
      },
    });
  } else if (currentPage === "committee") {
    const reviewedProject = workspace;
    committeeView = mountCommittee(stage, { workspace, writerModel: recentWriter.get(workspace) ?? "",
      onChanged: () => { if (workspace === reviewedProject) trackChanges(true); }, onEdit: editFromCommittee });
  }
  else {
    stage.innerHTML = exportPage();
    const checks = stage.querySelector("[data-preflight]");
    mountChecklist(checks, {
      workspace, draftOf, escape: esc, navigate: goto,
      edit(q, start, end) {
        const session = studioSession(workspace, activeQuestions(workspace));
        session.step = 3;
        session.target = { questionId: q.id, start, end };
        goto("studio");
      },
    });
    checks.querySelector("[data-proof-marks]").onchange = () => {
      const answers = submissionQuestions().filter(q => q.approvedRevisionId);
      stage.querySelectorAll(".plain-output").forEach((p, index) => {
        const q = answers[index];
        p.innerHTML = submissionOutput(revisionOf(q, q.approvedRevisionId)).html;
      });
    };
  }
  publishDesktopTitle();
}

async function saveApplication(target, application) {
  const record = projects.find(item => item.workspace === target);
  if (!record) throw new Error("지원 프로젝트를 찾을 수 없습니다.");
  const staged = { ...target };
  setApplicationState(staged, application);
  const editedAt = new Date().toISOString();
  function publish() {
    record.lastEditedAt = editedAt;
    target.application = staged.application;
    target.version = staged.version;
    if (target === workspace) trackChanges(true, false);
    else {
      record.needsBackup = true;
      record.unsaved = true;
    }
    refreshUnloadGuard();
  }
  if (desktopMode) {
    await applyDesktopSave(() => {
      const session = captureDesktopSession();
      const candidate = session.projects[projects.indexOf(record)];
      candidate.lastEditedAt = editedAt;
      setApplicationState(candidate.workspace, staged.application);
      return { session, publish };
    });
  } else publish();
}

function openSubmissionReview(target = workspace, application, onRecorded) {
  if (dialog.open || !target) return;
  const record = projects.find(item => item.workspace === target);
  if (!record) throw new Error("지원 프로젝트를 찾을 수 없습니다.");
  const { html, bind } = buildSubmissionReview(target, {
    application, readDraft: question => record.drafts.get(question.id), onSave: next => saveApplication(target, next),
    readResumeDraft: () => record.resumeDraft,
    onCheckRequirement: id => {
      if (workspace !== target) activateProject(record);
      if (dialog.open) dialog.close();
      researchSelection = id;
      goto("research", false);
      stage.querySelector('.matrix-requirement[aria-pressed="true"]')?.focus();
    },
    onEditResume: () => {
      if (workspace !== target) activateProject(record);
      if (dialog.open) dialog.close();
      goto("resume");
    },
    onRecorded: () => {
      if (dialog.open) dialog.close();
      if (onRecorded) onRecorded();
      else render();
      tell("제출 당시 자료를 기록했습니다.");
    },
  });
  openDialog("제출 전 확인", html, bind);
}

function mountProjectOnboarding(container) {
  mountOnboarding(container, { onCreate: (next, page) => {
    setWorkspace(next, true, page === "resume" ? page : "studio");
    if (dialog.open) dialog.close();
    tell(page === "resume" ? "지원 프로젝트를 만들고 선택한 이력서 항목을 채웠습니다." :
      "공고를 가져왔습니다. 초안에 쓸 경험을 확인하고 선택하세요.");
  } });
}

function createProjectForm() {
  const sources = factSourceProjects(true);
  return `<form id="create-form" class="form-flow">
    ${field("회사명", "company", 'required maxlength="120" placeholder="지원할 회사 이름" autocomplete="off"')}
    ${field("지원 직무", "role", 'required maxlength="120" placeholder="예: 장비 제어 소프트웨어 개발" autocomplete="off"')}
    <div data-base-profile-choice ${baseProfile ? "" : "hidden"}>${baseProfileChoice()}</div>
    ${sources.length ? `<label class="field"><span>다른 프로젝트의 확인된 사실 복사</span><select name="factSource">
      <option value="">복사할 프로젝트 없음</option>${factSourceOptions(sources, true)}</select></label>` : ""}
    <div class="cta-row"><button class="btn primary" type="submit">프로젝트 만들기</button></div>
  </form>`;
}

function baseProfileSummary(profile) {
  return [profile.resume && "이력서", profile.facts.length && `확인한 사실 ${profile.facts.length}건`]
    .filter(Boolean).join(" · ");
}

function baseProfileChoice() {
  if (!baseProfile) return "";
  return `<label class="check-row"><input type="checkbox" name="useBaseProfile" aria-describedby="base-profile-summary">
      내 기본 프로필 불러오기</label>
    <p class="metadata" id="base-profile-summary">${baseProfileSummary(baseProfile)}</p>`;
}

function refreshBaseProfileChoice() {
  const choice = (dialog.open ? dialog : stage).querySelector("[data-base-profile-choice]") ??
    stage.querySelector("[data-base-profile-choice]");
  if (!choice) return;
  const wasChecked = choice.querySelector("input")?.checked;
  choice.hidden = !baseProfile;
  choice.innerHTML = baseProfileChoice();
  if (baseProfile && wasChecked) choice.querySelector("input").checked = true;
}

function readBrowserBaseProfile() {
  try { return normalizeBaseProfile(JSON.parse(localStorage.getItem(browserBaseProfileKey))); }
  catch { return null; }
}

if (!desktopMode) window.addEventListener("storage", event => {
  if (event.storageArea !== localStorage || (event.key !== null && event.key !== browserBaseProfileKey)) return;
  baseProfile = readBrowserBaseProfile();
  refreshBaseProfileChoice();
});

async function storeBaseProfile(profile) {
  if (desktopMode) {
    if (!desktopReady || desktopPaused) throw new Error("앱의 로컬 프로필 저장을 사용할 수 없습니다.");
    const previous = baseProfile;
    const unreadable = unreadableDesktopProfile;
    baseProfile = profile;
    unreadableDesktopProfile = null;
    scheduleDesktopSave();
    refreshUnloadGuard();
    if (!await flushDesktopSession()) {
      baseProfile = previous;
      unreadableDesktopProfile = unreadable;
      scheduleDesktopSave();
      throw new Error(desktopError || "내 기본 프로필을 저장하지 못했습니다.");
    }
  } else {
    try {
      if (profile) localStorage.setItem(browserBaseProfileKey, JSON.stringify(profile));
      else localStorage.removeItem(browserBaseProfileKey);
    } catch {
      throw new Error("브라우저의 사이트 저장소를 사용할 수 없습니다.");
    }
    baseProfile = profile;
  }
  refreshBaseProfileChoice();
}

function openBaseProfile() {
  const profile = workspace && baseProfileFromWorkspace(workspace);
  const location = desktopMode ? "이 기기" : "이 브라우저";
  const isSaved = baseProfile || unreadableDesktopProfile;
  openDialog("내 기본 프로필", `<div class="form-flow">
    <p>저장된 이력서와 확인한 사실을 ${location}의 기본 프로필에 담아 새 프로젝트로 복사할 수 있습니다.</p>
    <p class="metadata">${baseProfile ? `저장됨 · ${baseProfileSummary(baseProfile)}` :
      isSaved ? "저장한 기본 프로필을 읽을 수 없습니다. 교체하거나 삭제하세요." : "저장된 기본 프로필이 없습니다."}</p>
    <p class="metadata">${profile ? `현재 프로젝트 · ${baseProfileSummary(profile)}` : "이력서나 확인한 사실이 있는 프로젝트를 먼저 여세요."}</p>
    <div class="cta-row">
      ${button(isSaved ? "현재 프로젝트로 교체" : "현재 프로젝트에서 저장", "save-base-profile", "primary", !profile)}
      ${isSaved ? button("기본 프로필 삭제", "remove-base-profile", "ghost") : ""}
    </div>
  </div>`, modal => {
    const controls = [...modal.querySelectorAll("button")].filter(control => !control.disabled);
    const closeDuringSave = event => event.preventDefault();
    const update = async (next, message) => {
      for (const control of controls) control.disabled = true;
      modal.addEventListener("cancel", closeDuringSave);
      try {
        await storeBaseProfile(next);
        dialog.close();
        tell(message);
      } catch (error) {
        showError(error);
      } finally {
        modal.removeEventListener("cancel", closeDuringSave);
        for (const control of controls) control.disabled = false;
      }
    };
    modal.querySelector('[data-action="save-base-profile"]').onclick = () =>
      update(profile, "내 기본 프로필을 저장했습니다.");
    const remove = modal.querySelector('[data-action="remove-base-profile"]');
    if (remove) remove.onclick = () => {
      if (window.confirm("저장한 기본 프로필을 삭제할까요?")) void update(null, "내 기본 프로필을 삭제했습니다.");
    };
  });
}

function backupStatus(status, saved) {
  if (status === "cancelled") return "파일 저장을 취소했습니다.";
  if (status === "verify") return "다운로드를 요청했습니다. 내려받은 파일을 확인해 주세요.";
  return saved;
}

async function saveBackupInDialog(modal, prepare) {
  const controls = modal.querySelectorAll("button:enabled, input:enabled");
  const status = modal.querySelector("[data-archive-status]");
  const error = modal.querySelector("[data-archive-error]");
  const preventClose = event => event.preventDefault();
  const focused = document.activeElement;
  for (const control of controls) control.disabled = true;
  modal.addEventListener("cancel", preventClose);
  modal.setAttribute("aria-busy", "true");
  status.textContent = "저장할 파일을 준비하고 있습니다.";
  error.textContent = "";
  try {
    const { name, text, message } = await prepare();
    const outcome = await saveJsonBackup(name, text);
    status.textContent = backupStatus(outcome, message);
  } catch (failure) {
    status.textContent = "";
    error.textContent = failure.message;
  } finally {
    modal.removeEventListener("cancel", preventClose);
    modal.removeAttribute("aria-busy");
    for (const control of controls) control.disabled = false;
    focused?.focus({ preventScroll: true });
  }
}

function importTracker() {
  if (desktopMode && !desktopReady) throw new Error("로컬 저장을 다시 사용할 수 있을 때 지원 기록을 가져오세요.");
  openTrackerImport(openDialog, projects.map(record => record.workspace), baseProfile, async (rows, profile) => {
    function prepare() {
      if (generating() || committeeView?.isBusy()) {
        throw new Error("진행 중인 작성이나 심사를 마친 뒤 가져오세요.");
      }
      if (profile && profile !== baseProfile) throw new Error("내 기본 프로필이 바뀌었습니다. 가져오기 화면을 다시 열어 주세요.");
      const { session, added } = prepareTrackerImport(captureDesktopSession(), rows, profile);
      const imported = added.map(restoredProject);
      return { session, publish() {
        projects.push(...imported);
        dialog.close();
        activateProject(imported[0]);
        if (!desktopMode) {
          for (const project of imported) project.needsBackup = project.unsaved = true;
          trackChanges(true, false);
        }
        tell(`Career-Ops에서 지원 기록 ${imported.length}개를 가져왔습니다. 실제 지원일과 전형 상태를 확인하세요.`);
      } };
    }
    if (desktopMode) await applyDesktopSave(prepare);
    else {
      await waitForResumeDrafts();
      prepare().publish();
    }
  });
}

function openWorkspaceBackup() {
  const available = projects.map(record => record.workspace);
  const profile = baseProfile;
  openDialog("작업 공간 백업", `<div class="form-flow">
    <p>선택한 프로젝트의 공고, 원장, 저장한 리비전, 저장 전 답변과 제출 기록을 JSON 한 파일에 담습니다. 파일에는 이력서와 연락처가 들어갈 수 있습니다.</p>
    ${available.length ? `<fieldset class="archive-project-options"><legend>백업할 프로젝트</legend>
      ${available.map((item, index) => `<label><input type="checkbox" name="archive-project" value="${index}" aria-labelledby="archive-project-name-${index}" aria-describedby="archive-project-count-${index}" checked>
        <span id="archive-project-name-${index}">${esc(item.company)} · ${esc(item.role)}</span><small id="archive-project-count-${index}" class="metadata">${item === workspace ? "현재 프로젝트 · " : ""}문항 ${item.questions.length}개 · 제출 기록 ${item.application?.snapshots.length ?? 0}개</small></label>`).join("")}</fieldset>` : ""}
    ${profile ? '<label><input type="checkbox" name="archive-base-profile"> 내 기본 프로필도 포함</label>' : ""}
    <div class="cta-row"><button class="btn primary" type="button" data-archive-download${available.length || profile ? "" : " disabled"}>백업 JSON 다운로드</button>
      <button class="btn secondary" type="button" data-archive-open>백업 JSON 복원</button></div>
    <p data-archive-status role="status"></p><p data-archive-error role="alert"></p>
    </div>`, modal => {
    modal.querySelector("[data-archive-download]").onclick = () => saveBackupInDialog(modal, async () => {
      const selected = new Set([...modal.querySelectorAll('[name="archive-project"]:checked')].map(control => available[Number(control.value)]));
      const records = projects.filter(record => selected.has(record.workspace));
      if (records.length !== selected.size) throw new Error("프로젝트 목록이 바뀌었습니다. 백업 화면을 다시 열어 주세요.");
      await waitForResumeDrafts(records);
      const included = modal.querySelector('[name="archive-base-profile"]:checked') ? profile : undefined;
      const text = createWorkspaceArchive(records.map(captureProject), included);
      return { name: "CareerProof-작업-공간.json", text, message: `프로젝트 ${records.length}개${included ? "와 기본 프로필" : ""}를 백업했습니다.` };
    });
    modal.querySelector("[data-archive-open]").onclick = () => {
      modal.close();
      restoreArchiveFile.click();
    };
  });
}

function prepareCloseProject(record, archive) {
  const index = projects.indexOf(record);
  if (index < 0 || generating() || committeeView?.isBusy() || record.savingResume) {
    throw new Error("진행 중인 작업을 마친 뒤 프로젝트를 보관하고 닫으세요.");
  }
  const session = prepareArchivedProjectClose(captureDesktopSession(), index, archive);
  const next = projects.filter(project => project !== record)[session.selected];
  return { session, publish() {
    const wasCurrent = workspace === record.workspace;
    if (wasCurrent && next) activateProject(next);
    projects.splice(index, 1);
    if (sampleProject === record.workspace) sampleProject = null;
    if (wasCurrent && !next) {
      stopModelWork();
      workspace = sampleProject = null;
      activeId = researchSelection = linkingRequirement = null;
      needsBackup = false;
      drafts = new Map();
      loops = new Map();
      currentPage = "writer";
    }
    render();
    publishDesktopTitle();
    refreshUnloadGuard();
  } };
}

function openProjectArchive(record) {
  if (dialog.open) return;
  openDialog("프로젝트 보관하고 닫기", `<div class="form-flow">
    <p><strong>${esc(record.workspace.company)} · ${esc(record.workspace.role)}</strong></p>
    <p>편집 중인 내용과 제출 기록을 파일에 담습니다. 저장을 확인하면 열린 목록에서 닫을 수 있습니다.</p>
    <div class="cta-row"><button type="button" class="btn primary" data-project-archive-save>보관 파일 저장</button>
      <button type="button" class="btn secondary" data-project-archive-retry hidden>다시 닫기</button></div>
    <label class="field" data-project-archive-check hidden><span>저장한 보관 파일 확인</span>
      <input type="file" accept=".json,application/json"></label>
    <p data-archive-status role="status"></p><p data-archive-error role="alert"></p>
    </div>`, modal => {
    const save = modal.querySelector("[data-project-archive-save]");
    const retry = modal.querySelector("[data-project-archive-retry]");
    const check = modal.querySelector("[data-project-archive-check]");
    const file = check.querySelector("input");
    const close = modal.querySelector("[data-close]");
    const status = modal.querySelector("[data-archive-status]");
    const error = modal.querySelector("[data-archive-error]");
    const preventClose = event => event.preventDefault();
    let archive, sha256, verified = false;

    async function closeProject() {
      if (desktopMode) await applyDesktopSave(() => prepareCloseProject(record, archive));
      else {
        await waitForResumeDrafts();
        prepareCloseProject(record, archive).publish();
      }
      modal.close();
      tell("프로젝트를 보관하고 닫았습니다. 작업 공간 복원에서 다시 열 수 있습니다.");
    }

    async function busy(work) {
      save.disabled = retry.disabled = close.disabled = file.disabled = true;
      modal.addEventListener("cancel", preventClose);
      error.textContent = "";
      try { await work(); }
      catch (failure) { error.textContent = failure.message; }
      finally {
        modal.removeEventListener("cancel", preventClose);
        save.disabled = retry.disabled = close.disabled = file.disabled = false;
        retry.hidden = !verified;
      }
    }

    save.onclick = () => void busy(async () => {
      verified = false;
      check.hidden = true;
      file.value = "";
      status.textContent = "";
      await waitForResumeDrafts();
      const text = createWorkspaceArchive([captureProject(record)]);
      archive = readWorkspaceArchive(text);
      prepareCloseProject(record, archive);
      sha256 = await archiveDigest(new TextEncoder().encode(text));
      const result = await saveProjectArchive("CareerProof-보관-프로젝트.json", text);
      if (result.status === "cancelled") {
        status.textContent = "저장을 취소했습니다.";
      } else if (result.status === "verify") {
        check.hidden = false;
        file.focus();
      } else {
        if (result.status !== "saved" || result.sha256 !== sha256) {
          throw new Error("보관 파일 쓰기를 확인하지 못했습니다.");
        }
        verified = true;
        await closeProject();
      }
    });

    file.onchange = () => {
      const chosen = file.files[0];
      if (!chosen) return;
      void busy(async () => {
        if (chosen.size > workspaceArchiveLimit || await archiveDigest(await chosen.arrayBuffer()) !== sha256) {
          file.value = "";
          throw new Error("방금 내려받은 보관 파일을 선택하세요.");
        }
        verified = true;
        await closeProject();
      });
    };
    retry.onclick = () => { if (verified) void busy(closeProject); };
  });
}

function reviewWorkspaceArchive(archive) {
  const preview = prepareWorkspaceArchiveRestore(captureDesktopSession(), archive, false);
  const countDrafts = archive.projects.reduce((count, record) => count + record.drafts.length, 0);
  const knownProfile = baseProfile || unreadableDesktopProfile;
  openDialog("작업 공간 복원 확인", `<div class="form-flow">
    <p>프로젝트 ${archive.projects.length}개 · 저장 전 답변 ${countDrafts}개 · 동일 프로젝트 ${preview.duplicates.length}개</p>
    <p>추가할 프로젝트 ${preview.added.length}개를 확인하세요. 이력서, 연락처, 확인 사실, 답변, 제출 기록 등 백업 파일의 작업 내용을 읽었습니다.</p>
    ${preview.added.length ? `<ul class="list-reset">${preview.added.map(({ workspace: item }) => `<li>${esc(item.company)} · ${esc(item.role)}</li>`).join("")}</ul>` : ""}
    ${archive.baseProfile ? `<label><input type="checkbox" name="restore-base-profile"> ${knownProfile ? "현재 기본 프로필을 백업의 기본 프로필로 바꾸기" : "백업의 기본 프로필도 복원하기"}</label>` : ""}
    <p data-restore-archive-error role="alert"></p>
    <button class="btn primary" type="button" data-archive-apply${preview.added.length || archive.baseProfile ? "" : " disabled"}>작업 공간 복원</button>
    </div>`, modal => {
    const apply = modal.querySelector("[data-archive-apply]");
    const close = modal.querySelector("[data-close]");
    const profileChoice = modal.querySelector('[name="restore-base-profile"]');
    const preventClose = event => event.preventDefault();
    apply.onclick = async () => {
      const useProfile = Boolean(profileChoice?.checked);
      const error = modal.querySelector("[data-restore-archive-error]");
      if (!useProfile && !preview.added.length) {
        error.textContent = "복원할 새 프로젝트가 없습니다. 기본 프로필을 복원하려면 선택하세요.";
        return;
      }
      apply.disabled = close.disabled = true;
      modal.setAttribute("aria-busy", "true");
      if (profileChoice) profileChoice.disabled = true;
      error.textContent = "";
      modal.addEventListener("cancel", preventClose);
      function prepare() {
        if (generating() || committeeView?.isBusy()) {
          throw new Error("진행 중인 작성이나 심사를 마친 뒤 복원하세요.");
        }
        const { session, added, duplicates } = prepareWorkspaceArchiveRestore(captureDesktopSession(), archive, useProfile);
        const restored = added.map(restoredProject);
        return { session, publish() {
          if (useProfile && desktopMode) {
            baseProfile = session.baseProfile;
            unreadableDesktopProfile = null;
          }
          projects.push(...restored);
          modal.close();
          if (!workspace && restored.length) activateProject(restored[0]);
          else render();
          tell(`프로젝트 ${restored.length}개를 복원했습니다.${duplicates.length ? ` 동일 프로젝트 ${duplicates.length}개는 건너뛰었습니다.` : ""}${useProfile ? " 기본 프로필을 복원했습니다." : ""}`);
        } };
      }
      try {
        if (desktopMode) await applyDesktopSave(prepare);
        else {
          await waitForResumeDrafts();
          const { session, publish } = prepare();
          if (useProfile) await storeBaseProfile(session.baseProfile);
          publish();
        }
      } catch (failure) {
        error.textContent = failure.message;
      } finally {
        modal.removeEventListener("cancel", preventClose);
        modal.removeAttribute("aria-busy");
        apply.disabled = close.disabled = false;
        if (profileChoice) profileChoice.disabled = false;
      }
    };
  });
}

function factSourceProjects(verifiedOnly = false) {
  return projects.map(({ workspace: source }, index) => ({ source, index }))
    .filter(({ source }) => (verifiedOnly || source !== workspace) && source.facts.some(fact => !verifiedOnly || fact.verified));
}

function factSourceOptions(sources, verifiedOnly = false) {
  return sources.map(({ source, index }) => {
    const count = verifiedOnly ? source.facts.filter(fact => fact.verified).length : source.facts.length;
    return `<option value="${index}">${esc(source.company)} · ${esc(source.role)} (${count}건)</option>`;
  }).join("");
}

function openFactCopy() {
  const destination = workspace;
  const sources = factSourceProjects();
  if (!sources.length) return;
  openDialog("다른 프로젝트에서 사실 복사", `<form class="form-flow">
    <label class="field"><span>원본 프로젝트</span><select name="source" autofocus>${factSourceOptions(sources)}</select></label>
    <p class="metadata">선택한 사실과 확인 상태를 복사합니다. 이후 변경 사항은 각 프로젝트에 따로 저장됩니다.</p>
    <fieldset class="form-flow"><legend>복사할 사실</legend><ul class="list-reset fact-copy-options"></ul></fieldset>
    <div class="cta-row"><button type="submit" class="btn primary">선택한 사실 복사</button>
      <button type="button" class="btn secondary" data-clear-copy>선택 해제</button></div>
  </form>`, modal => {
    const form = modal.querySelector("form");
    const submit = form.querySelector('button[type="submit"]');
    const choose = () => projects[Number(form.elements.source.value)].workspace;
    const update = () => { submit.disabled = !form.querySelector('input:checked'); };
    function showFacts() {
      form.querySelector("ul").innerHTML = choose().facts.toSorted((a, b) => Number(b.verified) - Number(a.verified)).map(fact => `
        <li><label class="fact-choice"><input type="checkbox" name="fact" value="${esc(fact.id)}" ${fact.verified ? "checked" : ""}>
          <span><strong>${esc(fact.text)}</strong><small>${fact.verified ? "확인됨" : "검토 필요"} · ${esc(fact.source)}</small></span></label></li>`).join("");
      update();
    }
    form.elements.source.addEventListener("change", showFacts);
    form.addEventListener("change", update);
    form.querySelector("[data-clear-copy]").addEventListener("click", () => {
      for (const checkbox of form.querySelectorAll("input:checked")) checkbox.checked = false;
      update();
    });
    form.addEventListener("submit", event => {
      event.preventDefault();
      try {
        const selected = new FormData(form).getAll("fact");
        const added = copyFacts(destination, choose(), selected);
        modal.close();
        if (added.length) trackChanges(true);
        goto("facts");
        tell(added.length === selected.length ? `사실 ${added.length}건을 복사했습니다.` :
          `사실 ${added.length}건을 복사했습니다. 이미 있는 사실 ${selected.length - added.length}건은 건너뛰었습니다.`);
      } catch (error) { showError(error); }
    });
    showFacts();
  });
}

function changeRequirementLink(row, factId, enabled) {
  const research = workspace.research;
  const links = (research.requirementLinks ?? []).filter(link =>
    !(link.text === row.text && link.priority === row.priority && link.factId === factId));
  if (enabled) {
    if (!workspace.facts.some(fact => fact.id === factId && fact.verified)) throw new Error("원문을 대조한 뒤 사실을 확인해 주세요.");
    links.push({ text: row.text, priority: row.priority, factId });
  }
  setResearch(workspace, { ...research, requirementLinks: links });
  trackChanges(true);
  researchSelection = row.id;
  goto("research");
  tell(enabled ? "선택한 사실을 요건에 연결했습니다." : "수동 연결을 해제했습니다.");
}

function roleQuestionSummary(title, questions) {
  if (!questions.length) return "";
  return `<section><h3>${esc(title)} ${questions.length}개</h3>
    <ul>${questions.map(question => `<li>${esc(question.title)}</li>`).join("")}</ul></section>`;
}

async function reviewRoleChange(posting) {
  if (dialog.open) return false;
  const project = workspace;
  const plan = planRoleChange(project, posting);
  const refresh = plan.kind === "same-posting-update";
  function updateScreen(editedAt = new Date().toISOString()) {
    const record = projects.find(item => item.workspace === project);
    record.lastEditedAt = editedAt;
    delete record.studioStep;
    delete record.studioReviewed;
    activeId = activeSelection(project, activeId);
    linkingRequirement = researchSelection = null;
    trackChanges(true, false);
    goto("research", false);
  }
  async function apply() {
    if (workspace !== project || generating()) {
      throw new Error("작성 중인 작업을 마치고 공고 화면에서 다시 시도하세요.");
    }
    if (plan.requiresSeparateProject) {
      setWorkspace(createRoleWorkspace(project, plan), true, "research");
      return;
    }
    if (desktopMode && refresh) {
      await applyDesktopSave(() => {
        const staged = prepareRoleChange(project, plan);
        const session = captureDesktopSession();
        const record = session.projects[projects.findIndex(item => item.workspace === project)];
        record.workspace = JSON.parse(backupWorkspace(staged.workspace));
        record.lastEditedAt = new Date().toISOString();
        delete record.studioStep;
        delete record.studioReviewed;
        record.activeId = activeSelection(staged.workspace, activeId);
        record.page = "research";
        return { session, publish() { staged.publish(); updateScreen(record.lastEditedAt); } };
      });
    } else {
      applyRoleChange(project, plan);
      updateScreen();
    }
  }
  if (!plan.requiresReview) {
    await apply();
    tell("공고를 저장하고 요구사항을 갱신했습니다.");
    return true;
  }
  const formatDeadline = ({ deadline, deadlineTime }) => deadline ?
    [deadline, deadlineTime?.time, deadlineTime?.offset ? `UTC${deadlineTime.offset}` : deadlineTime ? "시간대 미확인" : ""].filter(Boolean).join(" ") : "미정";
  const requirementSummary = (label, rows) => roleQuestionSummary(label, rows.map(row => ({
    title: `${row.scope === "common" ? "공통 · " : ""}${requirementLabel(row)} · ${row.text}`,
  })));
  return new Promise(resolve => {
    let applied = false;
    openDialog(refresh ? "같은 공고 갱신 확인" : "직무 변경 영향 확인", `<div class="form-flow">
      <p><strong>${esc(plan.currentRole)}</strong> → <strong>${esc(plan.nextRole)}</strong></p>
      ${refresh ? `${roleQuestionSummary("이어서 쓰는 문항", plan.retainedQuestions)}
        ${roleQuestionSummary("새 문항", plan.addedQuestions)}
        ${roleQuestionSummary("확인할 변경 문항", plan.changedQuestions)}
        ${roleQuestionSummary("보관할 문항", plan.removedQuestions)}
        ${requirementSummary("추가 요건", plan.requirementChanges.added)}
        ${requirementSummary("빠진 요건", plan.requirementChanges.removed)}
        ${plan.deadlineChange ? `<p>공고 마감 ${esc(formatDeadline(plan.deadlineChange.before))} → ${esc(formatDeadline(plan.deadlineChange.after))}. 지원 현황에서 가져온 마감을 적용할 수 있습니다.</p>` : ""}` : `
      ${plan.requiresSeparateProject ? '<p>이 프로젝트의 제출 기록은 그대로 두고, 저장한 이력서와 확인한 사실로 새 프로젝트를 만듭니다.</p>' : ""}
      ${roleQuestionSummary(plan.requiresSeparateProject ? "새 프로젝트의 직무 문항" : "변경 후 직무 문항", plan.nextQuestions)}
      ${roleQuestionSummary(plan.requiresSeparateProject ? "새 프로젝트의 공통 문항" : "계속 쓰는 공통 문항", plan.commonQuestions)}
      ${roleQuestionSummary(plan.requiresSeparateProject ? "이전 프로젝트에 남는 문항" : "이전 직무에 보관할 문항", plan.previousQuestions)}
      ${roleQuestionSummary("분류 확인이 필요한 문항", plan.unclassifiedQuestions)}
      ${plan.unclassifiedQuestions.length && !plan.requiresSeparateProject ? '<p class="metadata">기존 문항은 문항 작성 화면에서 직무를 지정할 수 있습니다.</p>' : ""}`}
      <p data-role-change-error role="alert"></p>
      <div class="cta-row"><button type="button" class="btn primary" id="role-change-confirm">${refresh ? "공고 갱신 적용" : plan.requiresSeparateProject ? "새 직무로 프로젝트 만들기" : "직무 변경 적용"}</button>
        <button type="button" class="btn secondary" id="role-change-cancel">취소</button></div>
    </div>`, modal => {
      modal.addEventListener("close", () => resolve(applied), { once: true });
      const cancel = modal.querySelector("#role-change-cancel");
      const close = modal.querySelector("[data-close]");
      const error = modal.querySelector("[data-role-change-error]");
      const preventClose = event => event.preventDefault();
      cancel.onclick = () => modal.close();
      const confirm = modal.querySelector("#role-change-confirm");
      confirm.onclick = async () => {
        confirm.disabled = cancel.disabled = close.disabled = true;
        error.textContent = "";
        modal.addEventListener("cancel", preventClose);
        try {
          await apply();
          applied = true;
          modal.close();
          tell(refresh ? "같은 공고를 갱신했습니다." : plan.requiresSeparateProject ? "선택한 직무의 새 프로젝트를 만들었습니다." : "직무와 현재 문항을 변경했습니다.");
          document.querySelector("#page-title").focus();
        } catch (failure) {
          error.textContent = failure.message;
        } finally {
          modal.removeEventListener("cancel", preventClose);
          confirm.disabled = cancel.disabled = close.disabled = false;
        }
      };
    });
  });
}

function roleClassificationNotice() {
  const count = unclassifiedQuestions(workspace).length;
  return count ? `<div class="cta-row scope-classification">${button(`문항 범위 지정 · ${count}개`, "classify-role-questions")}</div>` : "";
}

function openRoleQuestionClassification() {
  const project = workspace;
  const pending = unclassifiedQuestions(project);
  if (!pending.length) return;
  const selectedRole = currentRoleScope(project)?.title ?? project.role;
  openDialog("기존 문항 범위 지정", `<p>문항의 원래 공고를 확인해 ${esc(selectedRole)} 또는 공통 문항으로 지정하세요.</p>
    <ul class="list-reset">${pending.map(question => {
      const revision = revisionOf(question);
      return `<li><h3>${esc(question.title)}</h3>
        ${revision ? `<details class="action-details"><summary>저장한 답변 보기</summary><p class="review-body">${esc(revision.text)}</p></details>` : ""}
        <div class="cta-row"><button type="button" class="btn secondary" data-role-classification="role" data-classify-question="${esc(question.id)}">현재 직무 문항</button>
          <button type="button" class="btn secondary" data-role-classification="common" data-classify-question="${esc(question.id)}">공통 문항</button></div></li>`;
    }).join("")}</ul>`, modal => {
    modal.querySelectorAll("[data-classify-question]").forEach(control => {
      control.onclick = () => {
        if (workspace !== project || generating()) return;
        try {
          classifyRoleQuestion(project, control.dataset.classifyQuestion, control.dataset.roleClassification);
          activeId = activeSelection(project, activeId);
          trackChanges(true);
          modal.close();
          render();
          tell("문항 범위를 지정했습니다.");
          document.querySelector("#page-title").focus();
        } catch (error) { showError(error); }
      };
    });
  });
}

function editFromCommittee({questionId, revisionId, start, end, quote}) {
  const question = activeQuestions(workspace).find(item => item.id === questionId);
  if (!question) {
    tell("이 문항이 속한 직무를 먼저 선택하세요.");
    return;
  }
  const source = revisionOf(question, revisionId);
  if (!source || !quote) return;
  const points = [...source.text];
  if (points.slice(start, end).join("") !== quote) return;
  const text = draftOf(question).text;
  const originalOffset = points.slice(0, start).join("").length;
  const position = source.text === text ? originalOffset : text.indexOf(quote);
  activeId = questionId;
  goto("writer", false);
  writerProposal?.showEditor();
  const editor = stage.querySelector("#answer");
  if (position < 0 || (source.text !== text && text.indexOf(quote, position + 1) >= 0)) {
    editor.focus();
    tell("검토한 인용문의 위치가 현재 편집본에서 달라졌습니다. 본문에서 직접 확인하세요.");
    return;
  }
  highlightAnswer(editor, position, position + quote.length);
}

function questionForm() {
  return `<form id="question-form" class="form-flow">
    ${field("문항 제목", "title", 'required maxlength="250" placeholder="공고의 문항을 입력하세요."')}
    <div class="field-grid"><label class="field"><span>문서 종류</span><select name="kind">
      ${Object.entries(kinds).map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}
    </select></label>${field("최대 글자 수", "limit", 'required type="number" min="1" max="100000" value="1000"')}</div>
    <details class="action-details"><summary>글자 수 프리셋 · 바이트와 줄 설정</summary><div class="form-flow">
      <label class="field"><span>글자 수 계산 프리셋</span><select name="countingPreset" aria-describedby="preset-info">
        <option value="">직접 설정</option>${countingPresets.filter(preset => preset.kind !== "guide").map(preset =>
          `<option value="${esc(preset.id)}">${esc(preset.label)}</option>`).join("")}
      </select></label>
      <p class="metadata" id="preset-info" aria-live="polite">문항 최대 분량은 실제 공고에서 확인하세요.</p>
      <details class="action-details"><summary>지원 폼 확인</summary><ul>${countingPresets.filter(preset => preset.kind === "guide").map(preset =>
        `<li><a href="${esc(preset.sourceUrl)}" target="_blank" rel="noreferrer">${esc(preset.label)}</a><p class="metadata">${esc(preset.scope)}</p></li>`).join("")}</ul></details>
      <div class="field-grid">${field("최대 바이트 (선택)", "maxBytes", 'type="number" min="1" max="1000000"')}${field("최대 줄 수 (선택)", "maxLines", 'type="number" min="1" max="100000"')}</div>
      <div class="field-grid">
        <label class="field"><span>바이트 인코딩</span><select name="encoding"><option value="utf-8">UTF-8</option><option value="cp949">CP949</option></select></label>
        <label class="field"><span>문자 단위</span><select name="unit"><option value="grapheme">표시 문자</option><option value="utf16">UTF-16</option></select></label>
        <label class="field"><span>줄바꿈</span><select name="newline"><option value="count_1">1자</option><option value="count_2">2자</option><option value="strip">문자 수에서 제외</option></select></label>
        <label class="field"><span>이모지</span><select name="emoji"><option value="count_1">1자</option><option value="count_2">2자</option><option value="native">선택한 문자 단위로 계산</option><option value="forbid">금지</option></select></label>
        <label class="field"><span>한글 정규화</span><select name="normalization"><option value="none">원문 그대로</option><option value="NFC">결합형을 완성형으로 계산</option></select></label>
      </div>
      <label class="check-row"><input type="checkbox" name="spaces" checked>공백 포함</label>
    </div></details><div class="cta-row"><button class="btn primary" type="submit">문항 추가</button></div>
  </form>`;
}

function mountQuestionSettings(form) {
  if (!form) return;
  const {countingPreset, spaces, unit, newline, emoji, encoding, normalization} = form.elements;
  const details = form.querySelector("#preset-info");
  function clearPreset() {
    countingPreset.value = "";
    details.textContent = "문항 최대 분량은 실제 공고에서 확인하세요.";
  }
  const refreshCalibration = mountCalibration(form, {onApply: clearPreset});
  for (const field of [spaces, unit, newline, emoji, normalization]) {
    field.addEventListener("change", clearPreset);
  }
  normalization.addEventListener("change", refreshCalibration);
  countingPreset.addEventListener("change", () => {
    const preset = countingPresets.find(item => item.id === countingPreset.value);
    if (!preset) {
      clearPreset();
      return;
    }
    const rule = applyCountingPreset({includeSpaces: spaces.checked, charUnit: unit.value, newline: newline.value,
      emojiPolicy: emoji.value, byteEncoding: encoding.value, normalize: normalization.value}, preset.id);
    spaces.checked = rule.includeSpaces;
    unit.value = rule.charUnit;
    newline.value = rule.newline;
    emoji.value = rule.emojiPolicy;
    encoding.value = rule.byteEncoding;
    normalization.value = rule.normalize;
    refreshCalibration();
    details.textContent = preset.scope + (preset.verifiedOn ? ` · 확인 ${preset.verifiedOn}` : "");
    if (preset.sourceUrl) {
      const link = document.createElement("a");
      link.href = preset.sourceUrl;
      link.target = "_blank";
      link.rel = "noreferrer";
      link.textContent = "출처";
      details.append(" · ", link);
    }
  });
}

function evidenceRecommendations(requirementRows) {
  const rows = requirementRows.filter(row => row.recommended.length);
  if (!rows.length) return "";
  return `<details class="action-details"><summary>공고 요건에서 근거 찾기</summary>
    <ul class="list-reset form-flow">${rows.map((row, rowIndex) => `<li>
      <details class="action-details"><summary>${esc(row.text)}</summary>
      <ul class="list-reset form-flow">${row.recommended.map((match, index) => `<li>
        <blockquote>${esc(match.span.quote)}</blockquote><p class="metadata" id="evidence-source-${rowIndex}-${index}">${esc(match.source)}</p>
        <button class="btn ghost" type="button" data-recommended-fact="${esc(match.factId)}"
          aria-describedby="evidence-source-${rowIndex}-${index}" aria-pressed="false">근거 연결</button>
      </li>`).join("")}</ul></details></li>`).join("")}</ul></details>`;
}

function recommendedFacts(rows) {
  if (!rows.length) return "";
  return `<section class="writer-recommendations" aria-labelledby="recommendations-title"><h3 id="recommendations-title">추천 근거</h3>
    <ul class="list-reset">${rows.map((row, index) => `<li><div class="recommended-copy">
      <p id="recommended-quote-${index}" title="${esc(row.span.quote)}">${esc(row.span.quote)}</p>
      <small title="${esc(row.source)}">${requirementLabel(row)} · ${esc(row.requirement)} · ${esc(row.source)}</small>
    </div><button class="btn ghost" type="button" data-recommended-fact="${esc(row.factId)}"
      aria-describedby="recommended-quote-${index}" aria-pressed="false">근거 연결</button></li>`).join("")}</ul></section>`;
}

function writingGuide(question) {
  if (!narrativeKind(question.kind)) return "";
  const { label, focus, steps } = questionGuide(question.title);
  return `<details class="action-details writer-structure"><summary>문항 구성 가이드 <span>${esc(label)}</span></summary>
    <p>${esc(focus)}</p><ol>${steps.map(step => `<li><strong>${esc(step.title)}</strong><p>${esc(step.text)}</p></li>`).join("")}</ol></details>`;
}

function writerPage() {
  const q = activeQuestion();
  if (!q) return `<div class="grid-main"><section class="panel"><h2>첫 문항 추가</h2>${roleClassificationNotice()}${questionForm()}</section>
    <aside class="project-summary"><h2>${esc(workspace.company)}</h2><p class="muted">${esc(workspace.role)}</p>
      <p class="project-count"><strong>${workspace.facts.filter(f => f.verified).length}</strong>건의 확인된 사실</p>
      ${button("사실 원장 열기", "to-facts")}</aside></div>`;
  const draft = draftOf(q);
  const requirementRows = workspace.research?.jdText.trim() ? matchRequirements(workspace) : [];
  const choices = workspace.facts.filter(fact => fact.verified).map(fact => `<li><label class="fact-choice">
    <input type="checkbox" data-fact="${esc(fact.id)}" ${draft.factIds.includes(fact.id) ? "checked" : ""}>
    <span><strong>${esc(fact.text)}</strong><small>${esc(fact.source)}</small></span>
    </label></li>`).join("");
  const number = String(activeQuestions(workspace).indexOf(q) + 1).padStart(2, "0");
  return `<div class="writer-workspace">
      <section class="writer-editor">
        <header class="writer-question">
          <div class="writer-toolbar">
            <span class="page-number" aria-hidden="true">${number}</span>
            <button type="button" data-open-evidence class="writer-tool" aria-controls="writer-pane-facts">
              <svg viewBox="0 0 24 24" class="study-icon" aria-hidden="true"><path d="m9 15 6-6m-4-3 2-2a5 5 0 0 1 7 7l-3 3m-4 4-2 2a5 5 0 0 1-7-7l3-3"/></svg>
              근거 <span id="linked-fact-count">${draft.factIds.length}</span>건
            </button>
            <button type="button" class="writer-tool" data-action="paste-draft" ${generating() ? "disabled" : ""}>
              <svg viewBox="0 0 24 24" class="study-icon" aria-hidden="true"><path d="M8 4H5v17h14V4h-3M9 11h6m-6 4h4"/><rect x="8" y="2" width="8" height="5" rx="1"/></svg>복붙 모드
            </button>
            <button type="button" class="writer-tool" data-focus-writing aria-pressed="false" aria-label="집중 모드" title="집중 모드 전환">
              <svg viewBox="0 0 24 24" class="study-icon" aria-hidden="true"><path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/></svg><span>집중 모드</span>
            </button>
          </div>
          <h2 class="writer-title"><span class="visually-hidden">문항 ${number}. </span>${esc(q.title)}</h2>
          ${roleClassificationNotice()}
        </header>
        <div id="writer-proposal" hidden></div>
        <div class="writer-document">
          <div class="editor-mirror" aria-hidden="true"></div>
          <textarea id="answer" aria-label="내 답변" aria-describedby="counter" maxlength="50000" rows="12" placeholder="확인한 사실을 바탕으로 답변을 작성하세요."></textarea>
          <div class="writer-evidence-note" id="writer-evidence-note" hidden>
            <span role="status" data-evidence-reason></span>
            <button type="button" data-evidence-close aria-label="근거 안내 닫기">닫기</button>
          </div>
        </div>
        <div class="writer-status"><div id="counter" class="counter-box"></div>
          <button type="button" class="writer-evidence-next" data-evidence-next aria-controls="writer-evidence-note" aria-expanded="false" hidden>
            <svg class="study-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 2 21h20L12 3Zm0 6v5m0 3v1"/></svg>
            <span></span>
          </button>
          <span id="writer-evidence-hint" class="visually-hidden"></span>
          <span class="metadata" id="version-state"></span>
        </div>
      </section>
      <aside class="writer-inspector" aria-label="문항 검토 도구">
        <div class="writer-inspector-tabs" role="tablist" aria-label="문항 보기">
          <button type="button" id="writer-tab-review" role="tab" aria-selected="true" aria-controls="writer-pane-review">문장 검토</button>
          <button type="button" id="writer-tab-research" role="tab" aria-selected="false" tabindex="-1" aria-controls="writer-pane-research">공고 매칭</button>
          <button type="button" id="writer-tab-committee" role="tab" aria-selected="false" tabindex="-1" aria-controls="writer-pane-committee">심사 위원</button>
        </div>
        <section class="writer-inspector-pane" id="writer-pane-review" role="tabpanel" aria-labelledby="writer-tab-review">
          <div class="writer-findings-head"><h2 id="writer-inspector-title" tabindex="-1">검토할 표현</h2><span data-issue-count></span></div>
          <ol class="writer-findings"></ol>
          <div class="writer-metrics"></div>
          ${writingGuide(q)}
          ${recommendedFacts(recommendQuestionFacts(workspace, q.title, requirementRows))}
          <details class="action-details writer-questions"><summary>근거 보강 질문</summary><ul></ul></details>
          <details id="writer-pane-facts" class="writer-accessory action-details">
            <summary>연결 근거 관리</summary>
            ${evidenceRecommendations(requirementRows)}
            ${choices ? `<ul class="list-reset">${choices}</ul>` : '<p class="empty-message">원장에서 사실을 확인하면 선택할 수 있습니다.</p>'}
            <div class="actions">${button("사실 원장 열기", "to-facts", "ghost")}</div>
          </details>
          <details class="writer-accessory action-details writer-tools" id="writer-pane-tools">
            <summary>작성 도구와 이력</summary>
            ${modelPanel(q, draft)}${historyPanel(q)}
          </details>
        </section>
        <section class="writer-inspector-pane" id="writer-pane-research" role="tabpanel" aria-labelledby="writer-tab-research" hidden></section>
        <section class="writer-inspector-pane" id="writer-pane-committee" role="tabpanel" aria-labelledby="writer-tab-committee" hidden></section>
      </aside>
    </div>`;
}

function mountWriterTabs() {
  const tablist = stage.querySelector(".writer-inspector-tabs");
  const tabs = [...tablist.querySelectorAll("[role=tab]")];
  const draft = draftOf(activeQuestion());
  function select(tab, focus = false) {
    for (const item of tabs) {
      item.setAttribute("aria-selected", String(item === tab));
      item.tabIndex = item === tab ? 0 : -1;
      document.getElementById(item.getAttribute("aria-controls")).hidden = item !== tab;
    }
    draft.inspectorTab = tab.id;
    if (focus) tab.focus();
  }
  for (const tab of tabs) tab.addEventListener("click", () => select(tab));
  const editor = stage.querySelector("#answer");
  const container = stage.querySelector(".writer-workspace");
  const focusButton = container.querySelector("[data-focus-writing]");
  function setFocusMode(active) {
    container.classList.toggle("is-focused", active);
    focusButton.setAttribute("aria-pressed", String(active));
    focusButton.querySelector("span").textContent = active ? "집중 해제" : "집중 모드";
    focusButton.title = active ? "집중 모드 해제 (Esc)" : "집중 모드 전환";
  }
  focusButton.addEventListener("click", () => {
    setFocusMode(!container.classList.contains("is-focused"));
    if (!editor.closest("[hidden]")) editor.focus({ preventScroll: true });
  });
  container.addEventListener("keydown", event => {
    if (event.key === "Escape" && !event.isComposing && container.classList.contains("is-focused")) {
      setFocusMode(false);
    }
  });
  container.querySelector("[data-open-evidence]").addEventListener("click", () => {
    setFocusMode(false);
    select(tabs[0]);
    const facts = stage.querySelector("#writer-pane-facts");
    facts.open = true;
    facts.querySelector("summary").focus({ preventScroll: true });
    facts.scrollIntoView({ block: "nearest" });
  });
  tablist.addEventListener("keydown", event => {
    const index = tabs.indexOf(event.target);
    if (index < 0) return;
    const next = { ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length,
      Home: 0, End: tabs.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    select(tabs[next], true);
  });
  select(tabs.find(tab => tab.id === draft.inspectorTab) ?? tabs[0]);
}

function historyPanel(q) {
  if (!q.revisions.length) return "";
  return `<details class="panel action-details"><summary>편집 이력 · ${q.revisions.length}개 버전</summary>
    <ul class="list-reset">${q.revisions.slice().reverse().map(revision => `<li>
      <div class="row-between"><span class="revision-tag">${revisionLabel(q, revision.id)}</span>
        <button type="button" class="btn ghost" data-history="${esc(revision.id)}">내용 보기</button></div>
      <p class="metadata">${esc(new Date(revision.createdAt).toLocaleString("ko-KR"))} · 근거 ${revision.factIds.length}건
      ${revision.id === q.approvedRevisionId ? ' · 확정본' : ''}</p></li>`).join("")}</ul></details>`;
}

function locked(q) {
  const run = loops.get(q.id);
  return Boolean(run?.controller.busy || ["idle", "running", "pausing"].includes(run?.controller.state.phase));
}

function generating() {
  return openingWorker || Boolean(request) || [...loops.values()].some(run => run.controller.busy || ["idle","running","pausing"].includes(run.controller.state.phase));
}

const phaseLabel = { idle: "시작 전", running: "작성 중", pausing: "일시 정지 대기", paused: "일시 정지", completed: "완료", cancelled: "취소" };
const reasonLabel = {
  user: "편집할 수 있습니다.", user_stop: "사용자가 반복을 마쳤습니다.", cancelled: "사용자가 실행을 취소했습니다.",
  target_reached: "추천본이 설정한 문체 목표에 도달했습니다.", max_iter: "최대 작성 횟수에 도달했습니다.",
  stagnated: "연속된 제안에서 개선을 확인하지 못했습니다.", needs_user_input: "경험을 보강하거나 본문을 고친 뒤 재개하세요.",
  budget_limit: "남은 예산으로 추가 작성이 어렵습니다.", cost_unknown: "호출 비용을 확인할 수 없어 추가 작성을 멈췄습니다. 제공자 사용 내역을 확인하세요.",
  output_limit: "출력 토큰 한도에서 초안이 잘렸습니다. 문항 분량과 남은 예산을 확인해 주세요.",
  key_required: "모델 접근 권한과 API 키를 확인하세요.", provider_error: "모델에 연결하지 못했거나 유효한 응답을 받지 못했습니다.",
  invalid_request: "보낼 원문이나 모델 설정을 확인하고 새 실행을 시작하세요.",
  input_required: "워커가 중단되었습니다. 현재 원고를 보관하고 새 실행을 시작하세요.",
};
const gateLabel = {
  length: "문자·바이트·줄 제한을 초과했습니다.", evidence: "답변에 쓴 수치·단위 또는 영문 이름을 연결한 사실과 대조해 주세요.",
  preservation: "선택한 사실의 참조 또는 본문에서 확인할 수 있는 근거 표현이 빠졌습니다.", no_improvement: "현재 추천본보다 개선된 점을 찾지 못했습니다.",
  invalid_candidate: "답변 본문이나 근거의 형식을 확인할 수 없습니다.",
};

function loopPanel(q, draft) {
  const run = loops.get(q.id);
  if (!run) return "";
  const state = run.controller.state;
  const { phase, reason, best } = state;
  const running = ["idle", "running", "pausing"].includes(phase);
  const paused = phase === "paused";
  const resumable = paused && !["budget_limit", "cost_unknown", "invalid_request", "input_required"].includes(reason);
  const summary = reasonLabel[reason] || (phase === "pausing" ? "현재 요청이 끝나면 편집할 수 있습니다." : "");
  const decision = state.events.findLast(event => ["best_updated", "gate_rejected"].includes(event.type));
  const unavailable = run.remote && (run.controller.busy || run.controller.conflict || run.controller.missing);
  const canUse = best && !running && !unavailable;
  const cost = isCloud(run.provider)
    ? ` · 확인된 사용액 $${esc(state.spentUsd)} / $${esc(run.budgetUsd)}${state.usagePending || state.usageUnknown ? " · 미정산 호출 있음" : ""}` : "";
  return `<div class="loop-result" data-phase="${esc(phase)}" data-iteration="${state.iteration}">
    <div class="row-between"><h3>${run.remote ? "서버 반복 작성" : "반복 작성"}</h3><span class="badge" role="status" tabindex="-1">${phaseLabel[phase]} · ${state.iteration} / ${state.maxIterations}회</span></div>
    <p class="metadata">${esc(run.model)}${cost}${run.target !== null ? ` · 목표 ${run.target}점 이하` : ""}</p>
    ${decision?.type === "gate_rejected" ? `<p class="metadata">${decision.iteration ? decision.iteration + "회차" : "시작 본문"} 보류 · ${gateLabel[decision.reason] ?? "근거를 다시 검토하세요."}</p>` : ""}
    ${summary ? `<p class="description">${summary}</p>` : ""}
    ${run.remote && run.controller.missing ? `<p class="note">서버에서 작업 원본을 찾을 수 없습니다. 이 탭의 원고를 사본으로 보관할 수 있습니다.</p>${button("사본으로 계속 편집","remote-detach")}` :
      run.remote && run.controller.conflict ? `<p class="note" role="status">다른 탭에서 실행을 변경했습니다. 현재 편집 내용은 이 탭에 있습니다.</p><div class="cta-row">${button("서버 버전 확인","remote-reopen")}${button("사본으로 계속 편집","remote-detach","ghost")}</div>` :
      run.remote && run.controller.disconnected ? '<p class="note">서버 연결을 다시 확인하고 있습니다. 화면에는 마지막 확인 상태가 표시됩니다.</p>' : ""}
    ${paused && state.questions.length ? `<h4>보강할 근거</h4><ul>${state.questions.map(item => `<li>${esc(item)}</li>`).join("")}</ul>${button("사실 원장 열기","to-facts","ghost")}` : ""}
    <div class="cta-row">
      ${phase === "running" ? button("일시 정지","loop-pause","secondary",unavailable) : ""}
      ${resumable ? button("수정본으로 재개","loop-resume","secondary",generating() || unavailable) : ""}
      ${running || paused ? button("여기서 마치기","loop-stop","secondary",unavailable) + button("실행 취소","loop-cancel","ghost",unavailable) : ""}
    </div>
    ${running && isCloud(run.provider) ? '<p class="metadata">종료·취소해도 이미 전송한 호출은 과금될 수 있습니다.</p>' : ""}
    ${canUse ? `<details class="action-details"><summary>추천본 비교 · ${best.score.total ?? "—"} / 100점${best.score.abstain ? " · 참고용" : ""}</summary>
      <div class="diff-grid"><div class="diff before"><strong>현재 편집본</strong><p>${esc(draft.text || "빈 답변")}</p></div>
      <div class="diff after"><strong>검증을 통과한 추천본</strong><p>${esc(best.text)}</p></div></div>
      <p class="metadata">연결한 근거 ${best.factIds.length}건 · 미보정 문체 진단이며 합격 예측이 아닙니다.</p>
      ${button("추천본을 편집기에 반영","loop-apply","secondary")}</details>` : ""}
  </div>`;
}

function modelPanel(q, draft) {
  const offer = draft.proposal;
  const busy = request?.questionId === q.id;
  const live = ["running", "pausing", "paused"].includes(loops.get(q.id)?.controller.state.phase);
  const activeElsewhere = activeQuestions(workspace).find(item => item.id !== q.id && (locked(item) || request?.questionId === item.id));
  const repeatButton = narrativeKind(q.kind) ? button("반복 작성 설정", "loop-settings", "secondary", generating()) : "";
  const controls = busy ? button("응답 수신 중단", "cancel-request") : !live
    ? button("작성 설정", "model", "secondary", generating()) + repeatButton + button("내 Codex·Claude 연결", "personal-agent", "secondary", generating()) : "";
  return `<section class="panel model-offer"><div class="section-line"><h2>모델 초안 제안</h2>
    <div class="cta-row">${controls}</div></div>
    ${activeElsewhere ? `<p class="metadata">다른 문항에서 모델을 사용하고 있습니다.
      <button type="button" class="btn ghost" data-question="${esc(activeElsewhere.id)}">${esc(activeElsewhere.title)} 열기</button></p>` : ""}
    ${loopPanel(q, draft)}
    ${busy ? '<p role="status">모델의 응답을 기다리고 있습니다. 수신을 중단한 뒤에도 서버 처리가 계속되고 클라우드 호출 비용이 발생할 수 있습니다.</p>' : ''}
    ${offer && !live ? `<div class="diff-grid"><div class="diff before"><strong>현재 편집본</strong><p>${esc(draft.text || "빈 답변")}</p></div>
      <div class="diff after"><strong>도착한 제안</strong><p>${esc(offer.text)}</p></div></div>
      <p class="metadata">${esc(offer.context)} · 근거 ${offer.factIds.length}건</p>
      <div class="cta-row">${button("편집기에 반영", "apply-offer", "secondary")}${button("제안 닫기", "dismiss-offer", "ghost")}</div>`
      : !loops.has(q.id) ? '<p class="description">이 문항에 연결한 사실로 초안을 받아 편집본과 비교하세요.</p>' : ""}
  </section>`;
}

function updateEditor() {
  const q = activeQuestion();
  const draft = draftOf(q);
  const counts = countText(draft.text, q.rule);
  const statusLabel = { ok: "제한 이내", near: "제한 임박", full: "한도에 맞음", over: "제한 초과" };
  const bytes = counts.bytes === null ? "인코딩 불가" : counts.bytes.toLocaleString("ko-KR");
  const otherLimits = [
    q.rule.maxBytes && `${bytes} / ${q.rule.maxBytes}바이트 (${esc(q.rule.byteEncoding || "utf-8")})`,
    q.rule.maxLines && `${counts.lines} / ${q.rule.maxLines}줄`,
  ].filter(Boolean);
  stage.querySelector("#counter").innerHTML = `<progress class="writer-length" aria-label="답변 글자 수" max="${q.limit}" value="${counts.chars}"></progress>
    <strong class="count-line" data-level="${esc(counts.status)}">${counts.chars} / ${q.limit}자</strong>
    <span>${counts.status === "ok" ? (q.rule.includeSpaces === false ? "공백 제외" : "공백 포함") : statusLabel[counts.status]}</span>
    ${otherLimits.map(limit => `<span>${limit}</span>`).join("")}
    ${counts.violations.map(message => `<span class="visually-hidden">${esc(message)}</span>`).join("")}`;
  updateVersionState();
  stage.querySelector("#linked-fact-count").textContent = String(draft.factIds.length);
  setEditorLocks(q);
  writerReview?.update();
  writerProposal?.update();
}

function updateVersionState() {
  const state = stage.querySelector("#version-state");
  const q = activeQuestion();
  if (!state || !q) return;
  const version = q.headRevisionId ? revisionLabel(q, q.headRevisionId) : "";
  const localSaved = desktopMode && !desktopError && desktopVersion === savedDesktopVersion;
  const saved = modified(q) ? (localSaved ? "자동 저장됨" : "저장 전") : version ? `${version} 저장됨` : "첫 편집";
  state.textContent = q.approvedRevisionId ? `${saved} · 확정본 ${revisionLabel(q, q.approvedRevisionId)}` : saved;
}

function setEditorLocks(q) {
  const lock = locked(q);
  stage.querySelector("#answer").readOnly = lock;
  stage.querySelector('[data-action="paste-draft"]').disabled = generating();
  stage.querySelectorAll("[data-fact]").forEach(input => { input.disabled = lock; });
  const selected = new Set(draftOf(q).factIds);
  for (const recommendation of stage.querySelectorAll("[data-recommended-fact]")) {
    recommendation.disabled = lock;
    const linked = selected.has(recommendation.dataset.recommendedFact);
    recommendation.setAttribute("aria-pressed", String(linked));
    recommendation.textContent = linked ? "연결 해제" : "근거 연결";
  }
  const controller = loops.get(q.id)?.controller;
  const stale = controller?.conflict || controller?.missing;
  const dirty = modified(q);
  topbarActions.querySelector('[data-action="approve"]').disabled = lock || stale || dirty || !q.headRevisionId;
  const save = topbarActions.querySelector('[data-action="save"]');
  save.disabled = lock || stale || !dirty;
  save.textContent = !dirty && q.headRevisionId ? "저장됨" : "편집본 저장";
  setWritingAction(q, stage.querySelector("#writer-proposal").classList.contains("is-comparing"));
}

function setWritingAction(question, comparing) {
  const save = topbarActions.querySelector('[data-action="save"]');
  const approve = topbarActions.querySelector('[data-action="approve"]');
  const paste = stage.querySelector('[data-action="paste-draft"]');
  const next = comparing ? null : !save.disabled ? save : question.headRevisionId ? approve : paste;
  save.className = save === next ? "btn primary" : "btn secondary";
  approve.className = approve === next ? "btn primary" : "btn secondary";
  paste.className = paste === next ? "writer-tool btn primary" : "writer-tool";
}

function submissionOutput(revision) {
  const marks = Boolean(stage.querySelector("[data-proof-marks]")?.checked);
  return answerOutput(revision.text, workspace.facts.filter(f => revision.factIds.includes(f.id)), marks);
}

function exportPage() {
  const current = activeQuestions(workspace);
  const approved = submissionQuestions().filter(q => q.approvedRevisionId);
  const selectedRole = currentRoleScope(workspace)?.title ?? workspace.role;
  const dirty = workspace.questions.filter(modified).length;
  const savedOtherQuestions = workspace.questions.length - current.length - unclassifiedQuestions(workspace).length;
  const scoped = workspace.roleHistory || workspace.research?.jobPosting?.roleScope;
  const resume = hasResumeContent(workspace.resume) ? workspace.resume : null;
  const canReview = approved.length > 0 || Boolean(resume);
  const linked = new Set(approved.flatMap(q => revisionOf(q, q.approvedRevisionId).factIds));
  const factCount = workspace.facts.filter(fact => fact.verified && linked.has(fact.id)).length;
  return `<div class="grid-main">
    <header class="export-overview export-scope-controls">
      <div><h2>${esc(maskPrivate(workspace.company))} · ${esc(maskPrivate(workspace.role))}</h2>
        <p>${current.length ? `확정 답변 ${approved.length} / ${current.length}개` : "등록한 문항 없음"} · 연결 근거 ${factCount}개 · ${resume ? "저장한 이력서 있음" : "저장한 이력서 없음"}</p>
      </div>
      ${button("제출 전 확인", "submission-review", canReview ? "primary" : "secondary")}
    </header>
    <div data-preflight class="export-scope-controls"></div>
    <section class="panel printable"><div class="print-context">${esc(maskPrivate(workspace.company))} · ${esc(maskPrivate(workspace.role))}</div>
    <div class="section-line"><h2>제출할 답변</h2>${approved.length ? button("확정본 인쇄 · PDF 저장", "print") : ""}</div>
    ${scoped ? `<div class="export-scope-controls">
      ${savedOtherQuestions ? `<p class="metadata">현재 제출 범위 밖에 보관된 문항 ${savedOtherQuestions}개</p>` : ""}
      ${roleClassificationNotice()}</div>` : ""}
    ${approved.length ? `<ul class="list-reset">${approved.map(q => {
      const revision = revisionOf(q, q.approvedRevisionId);
      return `<li><div class="row-between"><h3>${esc(maskPrivate(q.title))}</h3>
      <span class="revision-tag">확정본 ${revisionLabel(q, q.approvedRevisionId)}</span></div>
      <p class="plain-output">${esc(maskPrivate(revision.text))}</p>
      ${exportAnswerDetails(q, { ...revision, text: maskPrivate(revision.text) }, workspace.facts
        .filter(f => revision.factIds.includes(f.id)).map(f => ({ ...f, text: maskPrivate(f.text), source: maskPrivate(f.source) })))}
      <div class="cta-row"><button type="button" class="btn secondary" data-copy-answer="${esc(q.id)}"
        aria-label="답변 복사 · ${esc(maskPrivate(q.title))}">답변 복사</button>
      <button type="button" class="btn secondary" data-txt="${esc(q.id)}">답변 TXT 다운로드</button></div></li>`;
    }).join("")}</ul>`
       : selectedRole !== workspace.role ? `<p class="empty-message">공고의 지원 직무를 확인하면 확정한 답변을 내보낼 수 있습니다.</p>${button("공고 직무 확인", "to-role-source", canReview ? "secondary" : "primary")}` :
       `<p class="empty-message">${resume ? "이력서만 제출할 수 있습니다. 답변도 함께 보관하려면 문항 작성에서 답변을 확정하세요." :
         "문항 작성에서 답변을 저장하고 확정하면 여기서 근거를 확인하고 답변을 복사할 수 있습니다."}</p>${button("문항 작성으로", "to-writer", canReview ? "secondary" : "primary")}`}
      </section>
      <aside class="rail"><section class="panel"><h2>이력서 · 경력기술서</h2>
      <p class="description">${resume ? `${resumeTemplates[resume.template ?? "modern"]} · 경력 ${resume.experience.length}개 · 프로젝트 ${resume.projects.length}개` :
        "경력·학력·프로젝트·기술 스택을 A4 제출 문서로 구성합니다."}</p>
      ${button("이력서 · 경력기술서 열기", "to-resume", "secondary")}</section>
      <section class="panel"><h2>현재 프로젝트 JSON</h2>
      <p class="description">${desktopMode ? "" : "이 탭을 닫으면 작업 내용이 사라집니다. "}사실 원장, 문항, 저장한 편집 이력과 확정본이 파일에 포함됩니다.</p>
      ${dirty ? `<p class="note">저장 전인 문항 ${dirty}개가 있습니다. 편집본을 저장하면 작업 파일을 받을 수 있습니다.</p>` : ""}
      <div class="cta-row">${button("작업 JSON 다운로드","backup","secondary",Boolean(dirty))}${button("작업 JSON 복원","restore")}</div>
    </section></aside></div>`;
}

function showError(error) {
  if (!dialog.open) return report(error);
  let note = dialog.querySelector("[data-dialog-error]");
  if (!note) {
    note = document.createElement("p");
    note.className = "status-message";
    note.dataset.level = "error";
    note.dataset.dialogError = "";
    note.setAttribute("role", "alert");
    dialog.append(note);
  }
  note.textContent = error.message;
  note.scrollIntoView({block: "nearest"});
}

async function copyApprovedAnswer(questionId) {
  const question = submissionQuestions().find(item => item.id === questionId);
  const revision = question?.approvedRevisionId && revisionOf(question, question.approvedRevisionId);
  if (!revision) throw new Error("확정본을 찾을 수 없습니다.");
  try {
    await navigator.clipboard.writeText(submissionOutput(revision).text);
    tell("확정 답변을 클립보드에 복사했습니다.");
  } catch {
    openDialog("확정 답변 복사", `<p>선택된 본문을 복사하세요. Windows는 Ctrl+C, macOS는 ⌘C를 누르세요.</p>
      <textarea rows="10" class="manual-answer-copy" aria-label="확정 답변" readonly autofocus></textarea>`, modal => {
      modal.querySelector("textarea").value = submissionOutput(revision).text;
    });
    dialog.querySelector("textarea").select();
  }
}

function selectedFacts(q) {
  return workspace.facts.filter(f => f.verified && draftOf(q).factIds.includes(f.id));
}

function evidenceList(facts) {
  if (!facts.length) return '<p class="muted">연결된 사실이 없습니다.</p>';
  return `<dl class="evidence-preview">${facts.map(f => `<dt>${esc(f.id)}</dt><dd>${esc(f.text)}${f.source ?
    `<p class="metadata">출처 · ${esc(f.source)}</p>` : ""}</dd>`).join("")}</dl>`;
}

function generationCharLimit(question) {
  const inferred = question.inferredCharLimit ?? (question.limit === 50000);
  return inferred ? undefined : question.limit;
}

function previewRevision(q, revision) {
  if (!revision) return;
  const alreadyApproved = q.approvedRevisionId === revision.id;
  const facts = workspace.facts.filter(f => revision.factIds.includes(f.id));
  openDialog(`${revisionLabel(q, revision.id)} ${alreadyApproved ? "확정본" : "편집본"} 검토`,
    `<h3>${esc(q.title)}</h3><p class="review-body">${esc(revision.text)}</p>
    <h3>연결한 근거</h3>${evidenceList(facts)}
    <p class="description">수치와 이름, 역할이 실제 경험과 일치하는지 확인하세요. 확정한 버전이 TXT 파일에 담깁니다.</p>
    ${alreadyApproved ? '<p class="badge success">현재 확정본</p>' : locked(q) ? "" : '<button type="button" class="btn primary" id="confirm-revision">이 버전 확정</button>'}`,
    modal => modal.querySelector("#confirm-revision")?.addEventListener("click", async event => {
      try {
        const run = loops.get(q.id);
        if (run?.remote) {
          event.currentTarget.disabled = true;
          const snap = await run.controller.command("approve", {
            workspace, initial: draftInput(q), baseRevisionId: q.headRevisionId, revisionId: revision.id,
          });
          if (!acceptCheckpoint(q, run, snap)) return;
        } else approveRevision(workspace, q.id, revision.id);
        trackChanges(true);
        dialog.close();
        render();
        if (!desktopMode || await flushDesktopSession()) tell(`${revisionLabel(q, revision.id)}을 제출할 버전으로 확정했습니다.`);
        topbarActions.querySelector('[data-action="approve"]')?.focus();
      } catch (error) { showError(error); }
    }));
}

async function modelSettings(q, mode = "single") {
  const facts = selectedFacts(q);
  if (!facts.length) throw new Error("문항에서 확인된 사실을 한 건 이상 선택해 주세요.");
  if (facts.length > 40 || q.title.length > 4000 || facts.some(f => f.text.length > 4000)
      || facts.reduce((total, f) => total + f.text.length, 0) > 30000)
    throw new Error("문항은 4,000자 이내, 근거는 각 4,000자 이내로 최대 40건·합계 30,000자까지 전송할 수 있습니다.");
  const repeat = mode !== "single";
  const run = mode === "resume" ? loops.get(q.id) : null;
  let server = Boolean(run?.remote);
  if (mode === "loop") {
    try { server = (await listRemoteRuns()).available; } catch { server = false; }
    if (q !== activeQuestion() || currentPage !== "writer" || dialog.open) return;
  }
  const title = mode === "resume" ? "반복 작성 재개" : repeat ? "반복 작성 설정" : "모델에 초안 요청";
  const draft = draftOf(q);
  openDialog(title, `<form id="model-form" class="form-flow" data-mode="${mode}" autocomplete="off">
    ${repeat ? `<label class="field"><span>실행 위치</span><select name="execution" ${run ? "disabled" : ""}>
      <option value="server" ${server ? "selected" : "disabled"}>${desktopMode ? "로컬 서버 · 백그라운드에서 실행" : "로컬 서버 · 탭을 닫아도 계속"}</option>
      <option value="tab" ${server ? "" : "selected"}>${desktopMode ? "앱에서 실행" : "이 탭에서 실행"}</option></select></label>
      <p class="metadata" data-execution-info></p>` : ""}
    <label class="field"><span>모델 제공자</span><select name="provider"><option value="ollama">Ollama · 로컬</option><option value="anthropic">Anthropic · 개인 키</option><option value="openai">OpenAI · 개인 키</option><option value="gemini">Gemini · 개인 키</option></select></label>
    <div data-local class="form-flow">
      ${field("설치한 Ollama 모델","model",`required maxlength="120" ${run ? "readonly" : ""} value="${esc(run?.model || modelName || "qwen3:8b")}"`)}
      ${run ? "" : `<div class="cta-row"><button class="btn secondary" type="button" data-ollama-connect>Ollama 모델 찾기</button></div>
        <label class="field" hidden><span>찾은 로컬 모델</span><select data-ollama-choices></select></label>
        <p class="metadata" role="status" data-ollama-status></p>`}
    </div>
    <fieldset data-cloud hidden disabled class="form-flow"><legend>클라우드 호출 설정</legend>
      <span data-cloud-model></span>
      ${field("API 키","key",'required type="password" autocomplete="off" spellcheck="false"')}
      ${field(repeat ? "전체 반복 예산 (USD)" : "요청 한 번의 예산 (USD)","budget",`required type="number" min="0.000001" max="1" step="any" ${run ? "readonly" : ""} value="${esc(run?.budgetUsd ?? 0.03)}"`)}
      <label class="field"><span>추가로 가릴 이름·주소 (한 줄에 하나씩)</span><textarea name="redact" rows="2">${esc(run?.redactTerms?.join("\n") ?? "")}</textarea></label>
      <p class="muted-copy">서버가 이메일, 전화번호, 주민번호 형태와 입력한 이름·주소를 가린 후 선택한 제공자에 전송합니다. 원문에 남은 식별 정보를 확인하세요. 출력 상한은 ${generationCharLimit(q) == null ? "1,200토큰" : "문항 길이와 근거 수에 따라 1,200~3,000토큰"}입니다. 서버는 이 상한으로 예산을 먼저 확인합니다. Gemini 무료 등급은 입력이 제품 개선에 사용될 수 있으므로 계정 정책을 확인하세요.</p>
    </fieldset>
    ${repeat ? `<fieldset class="form-flow"><legend>반복 조건</legend><div class="field-grid">
      ${field("최대 작성 횟수","iterations",`type="number" min="1" max="10" step="1" required ${run ? "readonly" : ""} value="${run?.maxIterations ?? 3}"`)}
      ${field("목표 문체 지수 (선택)","target",`type="number" min="0" max="100" step="1" ${run ? "readonly" : ""} value="${run?.target ?? ""}"`)}
      </div><p class="metadata">모델은 각 회차에 문항, 연결한 사실, 작성 기준 본문과 직전 점검 의견${generationCharLimit(q) == null ? "" : `, 글자 한도(${q.limit}자)`}를 받습니다. 300자 미만은 목표 판정을 보류합니다.</p>
      </fieldset>` : ""}
    <section><h3>보낼 문항과 근거 · 로컬 원문</h3><p class="plain-output">${esc(q.title)}</p>${evidenceList(facts)}</section>
    ${repeat ? `<section><h3>현재 편집본</h3><p class="review-body">${esc(draft.text || "빈 답변")}</p>
      ${run?.controller.state.best && run.controller.state.best.text !== draft.text ? `<h3>이전 추천본</h3><p class="review-body">${esc(run.controller.state.best.text)}</p>` : ""}
      <p class="metadata">검증을 통과한 본문으로 다음 회차를 작성합니다. 추천본을 보관하려면 편집기에 반영해 저장하고 작업 JSON을 내려받으세요.</p></section>` : ""}
    ${run?.remote && isCloud(run.provider) ? '<label class="check-row"><input type="checkbox" required>이번 전송에서 가릴 이름·주소를 확인했습니다.</label>' : ""}
    ${mode === "resume" && modified(q) ? '<p class="metadata">수정한 본문과 근거를 새 편집본으로 저장한 뒤 재개합니다.</p>' : ""}
    <button class="btn primary" type="submit">${mode === "resume" ? "이 내용으로 재개" : repeat ? "이 설정으로 반복 시작" : "이 문항과 근거로 초안 요청"}</button>
    </form>`, modal => {
    const form = modal.querySelector("form");
    if (repeat) {
      const explain = () => {
        const info = form.querySelector("[data-execution-info]");
        if (form.elements.execution.value === "server") {
          info.textContent = desktopMode
            ? "프로젝트를 전환해도 반복 작성이 계속됩니다. 앱을 종료하면 실행과 미반영 추천본이 사라집니다. 모델에는 아래 문항, 선택한 근거, 기준 본문, 점검 의견을 보냅니다."
            : "전체 작업 JSON과 현재 문항의 편집본을 이 기기의 서버 메모리에 보관합니다. 탭을 닫아도 반복은 계속되고 같은 브라우저에서 다시 열 수 있습니다. 서버를 종료하면 원본이 사라집니다. 모델에는 아래 문항과 선택한 근거, 기준 본문, 점검 의견을 보냅니다.";
        } else {
          const availability = server || run ? "" : "서버 워커에 연결할 수 없습니다. ";
          info.textContent = desktopMode
            ? `${availability}앱에서 반복합니다. 앱을 종료하면 실행과 미반영 추천본이 사라집니다.`
            : `${availability}이 탭에서 반복합니다. 탭을 닫으면 실행과 미반영 추천본이 사라집니다.`;
        }
      };
      explain();
      form.elements.execution.onchange = explain;
    }
    function updateProvider() {
      const cloud = isCloud(form.elements.provider.value);
      form.querySelector("[data-local]").hidden = cloud;
      form.elements.model.disabled = cloud;
      form.querySelector("[data-cloud]").hidden = !cloud;
      form.querySelector("[data-cloud]").disabled = !cloud;
      form.elements.key.value = "";
      form.querySelector("[data-cloud-model]").textContent = cloud ? `모델 · ${cloudModels[form.elements.provider.value]}` : "";
    }
    if (run) {
      form.elements.provider.value = run.provider;
      form.elements.provider.disabled = true;
    }
    updateProvider();
    form.elements.provider.addEventListener("change", updateProvider);
    mountOllamaDiscovery(form);
  });
}

function openPasteDraft(question, sample = false) {
  if (!question || generating()) return;
  const project = workspace;
  const facts = selectedFacts(question);
  const sampleNext = sample ? `<div class="cta-row"><p>예시 답변의 13건을 시험일지에 적힌 12건으로 고친 뒤 ‘답변 점검’을 눌러 보세요.</p>
    ${button("다음 · 면접 질문", "sample-interview", "secondary")}</div>` : "";
  openDialog("API 키 없이 초안 쓰기", sampleNext + pasteDraftMarkup, modal => {
    const initialAnswer = sample ? draftOf(question).text.replace("12건", "13건") : "";
    mountPasteDraft(modal, { question, facts, initialAnswer, charLimit: generationCharLimit(question), onApply: text => {
      if (workspace !== project || question !== activeQuestion() || generating()) {
        showError(new Error("현재 문항을 다시 열고 답변을 붙여넣으세요."));
        return;
      }
      draftOf(question).proposal = {
        text, factIds: selectedFacts(question).map(fact => fact.id), context: sample ? "예시 답변" : "외부 대화에서 붙여넣은 답변",
      };
      dialog.close();
      void handleAction("apply-offer").catch(showError);
    } });
    if (sample) modal.querySelector('[data-action="sample-interview"]').onclick = () => {
      dialog.close();
      showSampleStep("applications");
    };
  });
}

function refreshModelPanel() {
  const q = activeQuestion();
  const panel = stage.querySelector(".model-offer");
  if (q && currentPage === "writer" && panel) {
    stage.querySelector('[data-action="paste-draft"]').disabled = generating();
    const wasFocused = panel.contains(document.activeElement);
    const focus = wasFocused ? document.activeElement.dataset.action : null;
    const compared = panel.querySelector(".loop-result details")?.open;
    panel.outerHTML = modelPanel(q, draftOf(q));
    const comparison = stage.querySelector(".loop-result details");
    if (comparison && compared) comparison.open = true;
    if (wasFocused) {
      const replacement = focus && stage.querySelector(`[data-action="${CSS.escape(focus)}"]:not([disabled])`);
      (replacement || stage.querySelector('.loop-result [role="status"]'))?.focus({preventScroll: true});
    }
    setEditorLocks(q);
    writerProposal?.update();
  }
}

function readModelSettings(form) {
  const provider = form.elements.provider.value;
  const cloud = isCloud(provider);
  const model = cloud ? cloudModels[provider] : form.elements.model.value.trim();
  const key = cloud ? form.elements.key.value.trim() : "";
  form.elements.key.value = "";
  if (!cloud) modelName = model;
  const redactTerms = cloud ? form.elements.redact.value.split(/\r?\n/).map(t => t.trim()).filter(Boolean) : [];
  return {provider, model, key, redactTerms, budgetUsd: cloud ? Number(form.elements.budget.value) : 0};
}

async function requestDraft(settings, payload, signal, budgetUsd) {
  const cloud = isCloud(settings.provider);
  const body = {...payload, provider: settings.provider, model: settings.model};
  const headers = {
    "Content-Type":"application/json", "X-CareerProof-Request":"1", "X-CareerProof-Command":crypto.randomUUID(),
  };
  if (cloud) {
    headers["X-LLM-API-Key"] = settings.key;
    Object.assign(body, {budgetUsd: String(budgetUsd), redactTerms: settings.redactTerms, confirmed: true});
  }
  let response;
  let result;
  try {
    response = await fetch("/api/draft", {method: "POST", headers, body: JSON.stringify(body), signal});
    result = await response.json();
  } catch (error) {
    if (signal.aborted) throw error;
    throw Object.assign(new Error("모델 응답을 받지 못했습니다."), {code: cloud ? "cost_unknown" : "provider_error"});
  } finally {
    delete headers["X-LLM-API-Key"];
  }
  if (!response.ok) throw Object.assign(new Error(result?.error || "모델 요청이 중단됐습니다."), {
    status: response.status, code: result?.code || (cloud ? "cost_unknown" : "provider_error"), usage: result?.usage,
  });
  if (typeof result?.text !== "string" || !result.text.trim() || !Array.isArray(result.factIds)
      || !result.factIds.length || !result.factIds.every(id => payload.facts.some(f => f.id === id))) {
    throw Object.assign(new Error("모델이 반환한 초안이나 근거를 확인할 수 없습니다."), {
      code: cloud && !result?.usage ? "cost_unknown" : "provider_error", usage: result?.usage,
    });
  }
  return result;
}

function draftInput(q) {
  const draft = draftOf(q);
  return {text: draft.text, factIds: [...draft.factIds]};
}

function attachRemote(q, snapshot) {
  const previous = loops.get(q.id);
  if (previous?.remote) previous.controller.dispose();
  const {provider, model, maxIterations, budgetUsd, target, redactTerms = []} = snapshot;
  recentWriter.set(workspace, model);
  const run = {remote: true, provider, model, maxIterations, budgetUsd, target, redactTerms};
  run.controller = new RemoteRun(snapshot, () => {
    if (loops.get(q.id) !== run) return;
    refreshModelPanel();
    trackChanges(needsBackup, false);
  });
  loops.set(q.id, run);
  run.controller.watch();
  return run;
}

function acceptCheckpoint(q, run, snapshot) {
  if (loops.get(q.id) !== run) return false;
  const accepted = snapshot.workspace.questions.find(item => item.id === q.id);
  if (!accepted) throw new Error("서버에서 저장한 문항을 찾을 수 없습니다.");
  // Other questions can still be edited while this command is in flight.
  q.revisions = accepted.revisions;
  q.approvedRevisionId = accepted.approvedRevisionId;
  q.headRevisionId = accepted.headRevisionId;
  draftOf(q).baseRevisionId = q.headRevisionId;
  return true;
}

async function submitServerLoop(form, q, settings) {
  const current = workspace;
  const input = draftInput(q);
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    if (form.dataset.mode === "resume") {
      const run = loops.get(q.id);
      const staged = restoreWorkspace(backupWorkspace(workspace));
      let baseRevisionId = draftOf(q).baseRevisionId;
      if (modified(q)) baseRevisionId = saveRevision(staged, q.id, {...input, baseRevisionId}).id;
      const snap = await run.controller.command("resume", {
        workspace: staged, initial: input, baseRevisionId, confirmed: true, redactTerms: settings.redactTerms,
      }, settings.key);
      if (!acceptCheckpoint(q, run, snap)) return;
      run.redactTerms = snap.redactTerms ?? settings.redactTerms;
      trackChanges(true);
    } else {
      openingWorker = true;
      const snap = await startRemoteRun({
        workspace, initial: input, questionId: q.id, provider: settings.provider, model: settings.model,
        maxIterations: Number(form.elements.iterations.value), budgetUsd: settings.budgetUsd,
        target: form.elements.target.value === "" ? null : Number(form.elements.target.value),
        redactTerms: settings.redactTerms,
      }, settings.key);
      if (current !== workspace) return;
      attachRemote(q, snap);
    }
    if (form.isConnected && dialog.open) dialog.close();
    if (current === workspace) {
      render();
      tell("서버 실행에 연결했습니다. 서버 작성 목록에서 이 작업을 다시 열 수 있습니다.");
    }
  } finally {
    settings.key = "";
    openingWorker = false;
    submit.disabled = false;
  }
}

async function reviewRemote(id) {
  const original = workspace;
  const snapshot = await openRemoteRun(id);
  if (original !== workspace || dialog.open) return;
  const next = restoreWorkspace(snapshot.workspace);
  const q = activeQuestions(next).find(item => item.id === snapshot.questionId);
  if (!q) throw new Error("서버의 문항 원본을 복원할 수 없습니다.");
  function open() {
    setWorkspace(next);
    activeId = q.id;
    const draft = draftOf(q);
    draft.text = snapshot.initial.text;
    draft.factIds = [...snapshot.initial.factIds];
    attachRemote(q, snapshot);
    goto("writer");
    trackChanges();
    tell("서버의 편집본과 추천본을 열었습니다.");
  }
  if (!workspace) { open(); return; }
  const local = workspace.questions.find(item => item.id === q.id);
  const compare = local ? `<div class="diff-grid"><div class="diff before"><strong>이 탭의 편집본</strong><p>${esc(draftOf(local).text || "빈 답변")}</p></div>
    <div class="diff after"><strong>서버 편집본</strong><p>${esc(snapshot.initial.text || "빈 답변")}</p></div></div>` : "";
  openDialog("서버 작업 열기", `<h3>${esc(next.company)} · ${esc(q.title)}</h3>${compare}
    <p class="note">서버 버전을 별도 프로젝트로 엽니다. 사이드바에서 현재 작업으로 돌아올 수 있습니다.</p>
    <div class="cta-row"><button type="button" class="btn primary" id="worker-confirm-open">서버 버전 열기</button>
    <button type="button" class="btn secondary" id="worker-keep">이 탭의 작업 유지</button></div>`, modal => {
    modal.querySelector("#worker-confirm-open").onclick = () => {
      dialog.close();
      try { open(); } catch (error) { showError(error); }
    };
    modal.querySelector("#worker-keep").onclick = () => dialog.close();
  });
}

async function submitLoop(form, q, settings) {
  const mode = form.dataset.mode;
  if (form.elements.execution?.value === "server") {
    await submitServerLoop(form, q, settings);
    return;
  }
  let run = loops.get(q.id);
  if (mode === "resume") {
    if (!run || run.controller.state.phase !== "paused") throw new Error("재개할 실행을 찾을 수 없습니다.");
  } else {
    const maxIterations = Number(form.elements.iterations.value);
    const target = form.elements.target.value === "" ? null : Number(form.elements.target.value);
    const snapshot = draftInput(q);
    run = {...settings, maxIterations, target};
    const journal = createRunJournal();
    run.controller = createLoop({
      workspace, question: q, initial: snapshot, maxIterations, target, provider: run.provider, budgetUsd: run.budgetUsd,
      generate: ({previous, facts, question, remainingUsd, signal, feedback}) => {
        const payload = {facts, question, charLimit: generationCharLimit(q), documentKind: q.kind, feedback};
        if (previous) payload.previousText = previous.text;
        return requestDraft(run, payload, signal, remainingUsd);
      },
      onChange: state => {
        journal.record(state);
        if (["paused", "completed", "cancelled"].includes(state.phase)) run.key = "";
        if (["completed", "cancelled"].includes(state.phase)) run.redactTerms = [];
        if (loops.get(q.id) === run) {
          refreshModelPanel();
          trackChanges(needsBackup, false);
        }
      },
    });
    const previous = loops.get(q.id);
    if (previous?.remote) previous.controller.dispose();
    loops.set(q.id, run);
  }
  const input = draftInput(q);
  try {
    if (mode === "resume") {
      if (modified(q)) {
        const revision = saveRevision(workspace, q.id, {...input, baseRevisionId: draftOf(q).baseRevisionId});
        draftOf(q).baseRevisionId = revision.id;
        trackChanges(true);
        render();
      }
      run.key = settings.key;
      run.redactTerms = settings.redactTerms;
    }
    settings.key = "";
    dialog.close();
    if (mode === "resume") await run.controller.resume(input, draftOf(q).baseRevisionId);
    else await run.controller.start();
  } finally {
    settings.key = "";
    if (!["running", "pausing"].includes(run.controller.state.phase)) run.key = "";
  }
}

async function fetchDraft(form) {
  if (generating()) throw new Error("진행 중인 모델 요청이 있습니다.");
  const q = activeQuestion();
  const settings = readModelSettings(form);
  recentWriter.set(workspace, settings.model);
  if (form.dataset.mode !== "single") return submitLoop(form, q, settings);
  const facts = selectedFacts(q).map(({id,text}) => ({id,text}));
  const {model, provider} = settings;
  const pending = {questionId: q.id, controller: new AbortController()};
  request = pending;
  dialog.close();
  refreshModelPanel();
  tell(`${model}에 초안을 요청했습니다.`);
  try {
    const result = await requestDraft(settings, {question:q.title, facts, charLimit:generationCharLimit(q), documentKind:q.kind}, pending.controller.signal, settings.budgetUsd);
    if (pending !== request) return;
    const cost = result.usage?.costUsd;
    const usage = isCloud(provider) && cost != null && Number.isFinite(Number(cost)) ? ` · 사용액 $${cost}` : "";
    draftOf(q).proposal = {text: result.text, factIds: [...new Set(result.factIds)], context: `${model}${usage}`};
    tell(`‘${q.title}’의 초안이 도착했습니다. 편집본과 비교해 주세요.`);
  } catch (error) {
    if (request === pending) {
      if (error.name === "AbortError") tell("응답 수신을 중단했습니다. 서버의 호출은 계속될 수 있습니다.");
      else report(error);
    }
  } finally {
    settings.key = "";
    if (request === pending) { request = null; refreshModelPanel(); }
  }
}

function handleSubmit(form) {
  const data = new FormData(form);
  switch (form.id) {
    case "create-form": {
      const next = createWorkspace({company: data.get("company"), role: data.get("role")});
      const profile = data.has("useBaseProfile") ? baseProfile : null;
      if (profile) applyBaseProfile(next, profile);
      const selection = data.get("factSource");
      const source = selection ? projects[Number(selection)]?.workspace : undefined;
      const copied = source ? copyFacts(next, source, source.facts.filter(fact => fact.verified).map(fact => fact.id)) : [];
      setWorkspace(next, true);
      if (dialog.open) dialog.close();
      tell(profile ? `내 기본 프로필을 불러왔습니다. ${baseProfileSummary(profile)}${copied.length ? ` · 다른 프로젝트의 사실 ${copied.length}건 추가` : ""}` :
        copied.length ? `프로젝트를 만들고 확인된 사실 ${copied.length}건을 복사했습니다.` :
        "프로젝트를 만들었습니다. 작성에 사용할 경험을 추가하세요.");
      break;
    }
    case "question-form": {
      const limit = Number(data.get("limit"));
      const rule = {maxChars: limit, maxBytes: Number(data.get("maxBytes")) || null, maxLines: Number(data.get("maxLines")) || null,
        byteEncoding: data.get("encoding"), charUnit: data.get("unit"), includeSpaces: data.has("spaces"),
        newline: data.get("newline"), emojiPolicy: data.get("emoji"), normalize: data.get("normalization")};
      const question = addQuestion(workspace, {title: data.get("title"), kind: data.get("kind"), limit, rule, inferredCharLimit: false});
      trackChanges(true);
      activeId = question.id;
      if (dialog.open) dialog.close();
      goto("writer", false);
      tell("문항을 추가했습니다.");
      stage.querySelector("#answer").focus();
      break;
    }
  }
}

document.addEventListener("submit", event => {
  event.preventDefault();
  try {
    if (event.target.id === "model-form") fetchDraft(event.target).catch(showError);
    else handleSubmit(event.target);
  } catch (error) { showError(error); }
});

async function handleAction(action) {
  const q = activeQuestion();
  const run = q && loops.get(q.id);
  switch (action) {
    case "demo": {
      const next = sampleTourWorkspace();
      setWorkspace(next, false, "resume");
      sampleProject = next;
      renderSampleTour();
      break;
    }
    case "print": window.print(); break;
    case "restore": restoreFile.click(); break;
    case "workspace-backup": openWorkspaceBackup(); break;
    case "import-tracker": importTracker(); break;
    case "paste-draft": openPasteDraft(q); break;
    case "base-profile": openBaseProfile(); break;
    case "new-project":
      if (workspace) openDialog("새 지원 프로젝트", `<details class="action-details">
        <summary>공고 URL로 시작 · 이력서 PDF 선택</summary><div data-project-onboarding></div>
      </details>${createProjectForm()}`, modal => mountProjectOnboarding(modal.querySelector("[data-project-onboarding]")));
      else {
        stage.querySelector("#start-manual").checked = true;
        stage.querySelector('#create-form [name="company"]').focus();
      }
      break;
    case "to-facts": goto("facts"); break;
    case "to-writer": goto("writer"); break;
    case "to-role-source": goto("research"); break;
    case "classify-role-questions": openRoleQuestionClassification(); break;
    case "to-export": goto("export"); break;
    case "submission-review": openSubmissionReview(); break;
    case "to-resume": goto("resume"); break;
    case "add-question": openDialog("새 문항", questionForm()); break;
    case "save": {
      const draft = draftOf(q);
      let revision;
      if (run?.remote) {
        const snap = await run.controller.command("edit", {workspace, initial: draftInput(q), baseRevisionId: draft.baseRevisionId});
        if (!acceptCheckpoint(q, run, snap)) return;
        revision = revisionOf(q);
      } else revision = saveRevision(workspace, q.id, {text: draft.text, factIds: draft.factIds, baseRevisionId: draft.baseRevisionId});
      draft.baseRevisionId = revision.id;
      draft.text = revision.text;
      draft.factIds = [...revision.factIds];
      trackChanges(true);
      render();
      if (!desktopMode || await flushDesktopSession()) tell(`${revisionLabel(q, revision.id)} 편집본을 저장했습니다.`);
      topbarActions.querySelector('[data-action="approve"]')?.focus();
      break;
    }
    case "approve": previewRevision(q, revisionOf(q)); break;
    case "model": await modelSettings(q); break;
    case "personal-agent": {
      if (!q || generating() || locked(q)) break;
      const project = workspace;
      const originalDraft = draftOf(q);
      const facts = selectedFacts(q).map(({id, text}) => ({id, text}));
      if (!facts.length) throw new Error("문항에서 확인된 사실을 한 건 이상 선택해 주세요.");
      openAgentDraft({
        openDialog, ensureSession, esc,
        input: {question: q.title, facts, documentKind: q.kind, charLimit: q.limit},
        onProposal(proposal) {
          if (workspace !== project || activeQuestion() !== q || originalDraft !== draftOf(q) || locked(q) ||
              !proposal.factIds.every(id => facts.some(original => original.id === id &&
                selectedFacts(q).some(live => live.id === id && live.text === original.text)))) {
            throw new Error("문항이나 연결 근거가 바뀌었습니다. 현재 편집본에서 새 요청을 만드세요.");
          }
          originalDraft.proposal = {...proposal, context: "내 AI 대화에서 받은 초안"};
          refreshModelPanel();
          tell("개인 AI의 제안이 도착했습니다. 현재 편집본과 비교해 주세요.");
        },
      });
      break;
    }
    case "loop-settings": await modelSettings(q, "loop"); break;
    case "loop-resume": await modelSettings(q, "resume"); break;
    case "loop-pause":
    case "loop-stop":
    case "loop-cancel": {
      const kind = action.slice(5);
      if (run.remote) await run.controller.command(kind);
      else run.controller[kind]();
      break;
    }
    case "remote-reopen": await reviewRemote(run.controller.id); break;
    case "remote-detach":
      run.controller.dispose(); loops.delete(q.id);
      render(); tell("이 탭의 편집 내용을 로컬 사본으로 유지했습니다. 서버 실행은 서버 작성 목록에서 열 수 있습니다.");
      break;
    case "loop-apply": {
      const best = run.controller.state.best;
      if (!best || locked(q)) break;
      const draft = draftOf(q);
      draft.text = best.text;
      draft.factIds = [...best.factIds];
      trackChanges();
      render();
      tell("추천본을 편집기에 반영했습니다. 내용을 확인한 뒤 저장하고 확정하세요.");
      stage.querySelector("#answer").focus();
      break;
    }
    case "cancel-request":
      request?.controller.abort();
      break;
    case "apply-offer": {
      const draft = draftOf(q);
      if (!draft.proposal || locked(q)) return;
      draft.text = draft.proposal.text;
      draft.factIds = [...draft.proposal.factIds];
      draft.proposal = null;
      trackChanges();
      render();
      tell("제안을 편집기에 반영했습니다. 경험과 표현을 검토한 뒤 저장하세요.");
      stage.querySelector("#answer").focus();
      break;
    }
    case "dismiss-offer":
      draftOf(q).proposal = null;
      refreshModelPanel();
      stage.querySelector("#answer")?.focus();
      break;
    case "backup": {
      const target = workspace;
      const text = backupWorkspace(target);
      const outcome = await saveJsonBackup(`${target.company}-CareerProof.json`, text);
      if (workspace !== target) break;
      if (outcome === "saved" && text === backupWorkspace(target)) trackChanges(false, false);
      tell(backupStatus(outcome, "요청 시점의 작업 JSON을 저장했습니다."));
      break;
    }
  }
}

applicationSteps.addEventListener("click", event => {
  const control = event.target.closest("button[data-step]:enabled");
  if (control && workspace) goto(control.dataset.step);
});

document.querySelector("#navigation").addEventListener("click", e => {
  const nav = e.target.closest("[data-nav]");
  if (nav && workspace) goto(nav.dataset.nav);
});

topbarActions.addEventListener("click", event => {
  const target = event.target.closest("button[data-action]:enabled");
  if (target) handleAction(target.dataset.action).catch(showError);
});
questionSelect.addEventListener("change", () => {
  activeId = questionSelect.value;
  goto("writer", false);
  questionSelect.focus();
});

projectSwitcher.querySelector(".project-menu").addEventListener("click", event => {
  const target = event.target.closest("button");
  if (!target) return;
  projectSwitcher.open = false;
  projectSwitcher.querySelector("summary").focus();
  if (target.hasAttribute("data-project")) {
    try { activateProject(projects[Number(target.dataset.project)]); }
    catch (error) { showError(error); }
  } else if (target.dataset.action) handleAction(target.dataset.action).catch(showError);
});

for (const menu of [projectSwitcher, document.querySelector(".workspace-utilities")]) {
  menu.addEventListener("keydown", event => {
    if (event.key === "Escape" && menu.open) {
      event.preventDefault();
      menu.open = false;
      menu.querySelector("summary").focus();
    }
  });
  document.addEventListener("pointerdown", event => {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  });
}

function mountCommands() {
  const trigger = document.querySelector("#command-open");
  const query = commandPalette.querySelector("#command-query");
  const results = commandPalette.querySelector("#command-results");
  const count = commandPalette.querySelector("#command-count");
  const more = commandPalette.querySelector("#command-more");
  const mac = /Mac/u.test(navigator.platform);
  document.querySelector("#command-shortcut").textContent = mac ? "⌘ K" : "Ctrl K";
  const batchSize = 20;
  let search;
  let matches = [];

  function showBatch() {
    const start = results.childElementCount;
    const batch = matches.slice(start, start + batchSize);
    results.insertAdjacentHTML("beforeend", batch.map((item, i) =>
      `<li><button type="button" data-command="${start + i}"><span>${esc(item.title)}</span>${item.detail ? `<small>${esc(item.detail)}</small>` : ""}</button></li>`
    ).join(""));
    const remaining = matches.length - results.childElementCount;
    more.hidden = remaining === 0;
    if (remaining) more.textContent = `${Math.min(batchSize, remaining)}개 더 보기`;
    count.textContent = remaining ? `총 ${matches.length}개 중 ${results.childElementCount}개 표시` :
      matches.length ? `검색 결과 ${matches.length}개` : "일치하는 결과가 없습니다.";
    if (start) results.children[start].querySelector("button").focus();
  }

  function fill() {
    if (!search) return;
    matches = search(query.value);
    results.replaceChildren();
    results.scrollTop = 0;
    showBatch();
  }

  function open() {
    if (document.querySelector("dialog[open]")) return;
    search = createCommandSearch([
      { title: "새 프로젝트", execute: () => handleAction("new-project") },
      { title: "샘플 데이터로 바로 보기", execute: () => handleAction("demo") },
      { title: "내 기본 프로필", execute: openBaseProfile },
      { title: "작업 JSON 열기", execute: () => handleAction("restore") },
      { title: "작업 공간 백업·복원", execute: openWorkspaceBackup },
      { title: "Career-Ops 지원 기록 가져오기", execute: importTracker },
      ...Object.entries(titles).filter(() => workspace).map(([key, title]) => ({ title, execute: () => goto(key) })),
    ], projects, openProjectDocument);
    query.value = "";
    fill();
    commandPalette.showModal();
    query.focus();
  }

  function run(index) {
    const command = matches[index];
    if (!command) return;
    commandPalette.close();
    Promise.resolve().then(command.execute).catch(showError);
  }

  trigger.onclick = open;
  commandPalette.querySelector("#command-close").onclick = () => commandPalette.close();
  commandPalette.addEventListener("close", () => {
    if (commandPalette.open) return;
    search = null;
    matches = [];
    results.replaceChildren();
    query.value = "";
  });
  query.addEventListener("input", fill);
  more.onclick = showBatch;
  results.addEventListener("click", event => {
    const selection = event.target.closest("[data-command]");
    if (selection) run(Number(selection.dataset.command));
  });
  commandPalette.addEventListener("keydown", event => {
    // A Korean IME can send 229 for the Enter that commits a syllable.
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" && event.target === query) {
      event.preventDefault();
      run(0);
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const controls = [query, ...results.querySelectorAll("button")];
    if (!more.hidden) controls.push(more);
    const index = controls.indexOf(document.activeElement);
    if (index < 0 || controls.length === 1) return;
    event.preventDefault();
    const step = event.key === "ArrowDown" ? 1 : -1;
    controls[(index + step + controls.length) % controls.length].focus();
  });
  document.addEventListener("keydown", event => {
    if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k" || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    open();
  });
}

stage.addEventListener("click", event => {
  const target = event.target.closest("button");
  if (!target || target.disabled) return;
  try {
    if (target.hasAttribute("data-recent-project")) {
      const record = projects[Number(target.dataset.recentProject)];
      if (record.workspace === workspace) goto(currentPage);
      else activateProject(record);
    }
    else if (target.dataset.action) handleAction(target.dataset.action).catch(showError);
    else if (target.dataset.recommendedFact) {
      const fact = [...stage.querySelectorAll("[data-fact]")].find(input => input.dataset.fact === target.dataset.recommendedFact);
      if (fact && !fact.disabled) {
        fact.checked = !fact.checked;
        syncDraftFacts();
        tell(fact.checked ? "문항에 근거를 연결했습니다. 편집본을 저장하면 함께 보관됩니다." : "이 문항에서 근거 연결을 해제했습니다.");
      }
    }
    else if (target.dataset.question) {
      if (activeSelection(workspace, target.dataset.question) !== target.dataset.question) return;
      activeId = target.dataset.question;
      goto("writer", false);
      questionSelect.focus();
    } else if (target.dataset.history) previewRevision(activeQuestion(), revisionOf(activeQuestion(), target.dataset.history));
    else if (target.dataset.copyAnswer) copyApprovedAnswer(target.dataset.copyAnswer).catch(showError);
    else if (target.dataset.txt) {
      const q = submissionQuestions().find(item => item.id === target.dataset.txt);
      if (!q?.approvedRevisionId) throw new Error("확정본을 찾을 수 없습니다.");
      const name = `${workspace.company}-${q.title}`.replace(/[\\/:*?"<>|]/g, "-").slice(0, 160).replace(/[.\s]+$/, "");
      download(`${maskPrivate(name)}.txt`, submissionOutput(revisionOf(q,q.approvedRevisionId)).text, "text/plain;charset=utf-8");
      tell("확정본 TXT 다운로드를 요청했습니다.");
    }
  } catch (error) { showError(error); }
});

stage.addEventListener("input", event => {
  if (event.target.id !== "answer") return;
  draftOf(activeQuestion()).text = event.target.value;
  trackChanges();
  stage.querySelectorAll(".diff.before p").forEach(item => { item.textContent = event.target.value || "빈 답변"; });
  updateEditor();
});
function syncDraftFacts() {
  const draft = draftOf(activeQuestion());
  draft.factIds = [...stage.querySelectorAll("[data-fact]:checked")].map(input => input.dataset.fact);
  trackChanges();
  updateEditor();
}

stage.addEventListener("change", event => {
  if (event.target.dataset.fact) syncDraftFacts();
});

async function readFile(input) {
  const file = input.files[0];
  if (!file) return;
  input.value = "";
  const original = workspace;
  if (input === restoreArchiveFile) {
    if (file.size > workspaceArchiveLimit) throw new Error("32MiB 이내의 작업 공간 백업 파일을 선택하세요.");
    const archive = readWorkspaceArchive(await file.text());
    await waitForResumeDrafts();
    if (workspace === original && !dialog.open) reviewWorkspaceArchive(archive);
    return;
  }
  if (file.size > 12 * 1024 * 1024) throw new Error("12MB 이내의 JSON 파일을 선택해 주세요.");
  let inputJson;
  try { inputJson = JSON.parse((await file.text()).replace(/^\uFEFF/, "")); }
  catch { throw new Error("파일의 JSON 형식을 읽을 수 없습니다."); }
  if (workspace !== original || dialog.open) return;
  if (input === restoreFile) {
    const next = restoreWorkspace(inputJson);
    const replace = workspace ? "<p class='note'>파일을 별도 프로젝트로 엽니다. 사이드바에서 현재 작업으로 돌아올 수 있습니다.</p>" : "";
    openDialog("작업 JSON 복원", `<h3>${esc(next.company)} · ${esc(next.role)}</h3>
      <p>문항 ${next.questions.length}개 · 사실 ${next.facts.length}건</p>${replace}
      <button type="button" class="btn primary" id="restore-confirm">이 작업 복원</button>`,
      modal => modal.querySelector("#restore-confirm").onclick = () => {
        try {
          setWorkspace(next);
          dialog.close();
          tell("작업을 복원했습니다.");
        } catch (error) { showError(error); }
      });
  } else {
    const preview = restoreWorkspace(backupWorkspace(workspace));
    const candidates = importResume(preview, inputJson);
    if (!candidates.length) throw new Error("새로 가져올 경력·프로젝트·기술·학력 항목이 없습니다.");
    openDialog("가져올 원장 항목", `<p>${candidates.length}건의 근거를 검토 목록에 추가합니다.</p>
      <ul class="review-body">${candidates.map(f => `<li>${esc(f.text)} · ${esc(f.source)}</li>`).join("")}</ul>
      <button type="button" class="btn primary" id="import-confirm">검토 목록에 추가</button>`,
      modal => modal.querySelector("#import-confirm").onclick = () => {
        try {
          const added = importResume(workspace, inputJson);
          trackChanges(true);
          dialog.close(); goto("facts");
          tell(`${added.length}건을 가져왔습니다. 원문과 대조한 뒤 사실 확인을 눌러 주세요.`);
        } catch (error) { showError(error); }
      });
  }
}

document.addEventListener("change", event => {
  if (event.target === restoreFile || event.target === restoreArchiveFile || event.target.id === "resume-file") readFile(event.target).catch(showError);
});
dialog.addEventListener("close", () => {
  const password = dialog.querySelector('input[type="password"]');
  if (password) password.value = "";
});

function mountRecovery() {
  const panel = document.querySelector("#server-runs");
  const choice = panel.querySelector("#worker-choice");
  const status = panel.querySelector("#worker-status");
  const open = panel.querySelector("#worker-open");
  const remove = panel.querySelector("#worker-delete");
  let rows = [], query = 0;
  function select() {
    const item = rows.find(row => row.id === choice.value);
    choice.disabled = !rows.length;
    open.disabled = !item;
    remove.disabled = !item || !(item.canDelete ?? (["completed","cancelled","failed"].includes(item.phase) || item.reason === "input_required"));
  }
  async function list() {
    const version = ++query;
    const last = choice.value;
    rows = []; select();
    status.textContent = "서버 작업을 확인하고 있습니다.";
    try {
      const response = await listRemoteRuns();
      if (version !== query) return;
      rows = response.runs;
      choice.replaceChildren(...rows.map(row => new Option(
        row.company + " · " + row.title + " · " + (phaseLabel[row.phase] || "상태 확인 필요"), row.id)));
      if (rows.some(row => row.id === last)) choice.value = last;
      select();
      status.textContent = rows.length ? "" : response.available ? "다시 열 서버 작업이 없습니다." : "서버 워커를 사용할 수 없습니다. 이 탭에서 반복 작성할 수 있습니다.";
    } catch {
      if (version !== query) return;
      choice.replaceChildren();
      status.textContent = "서버 작성 목록에 연결하지 못했습니다. 로컬 서버를 확인하세요.";
    }
  }
  panel.ontoggle = () => { if (panel.open) void list(); else query++; };
  panel.querySelector("#worker-refresh").onclick = list;
  choice.onchange = select;
  open.onclick = () => reviewRemote(choice.value).catch(error => { status.textContent = error.message; });
  remove.onclick = async () => {
    const item = rows.find(row => row.id === choice.value);
    if (!item || !window.confirm("선택한 실행의 문항 원본과 추천본을 서버에서 삭제할까요?")) return;
    remove.disabled = true;
    try {
      await deleteRemoteRun(item.id, item.version);
      const attached = loops.get(item.questionId);
      if (attached?.controller.id === item.id) {
        attached.controller.dispose(); loops.delete(item.questionId); render();
      }
      await list();
    } catch (error) {
      status.textContent = error.status === 409 ? "다른 탭이 실행을 변경했습니다. 목록을 새로고침한 뒤 다시 선택하세요." : error.message;
    }
  };
}
document.querySelector("#base-profile-manage").onclick = () => {
  try { openBaseProfile(); }
  catch (error) { showError(error); }
};
document.querySelector("#workspace-backup-manage").onclick = () => {
  try { openWorkspaceBackup(); }
  catch (error) { showError(error); }
};
document.querySelector("#privacy-erase").onclick = () => {
  if (desktopStarting) return;
  openDialog(desktopMode ? "이 앱의 작업과 기록 삭제" : "이 브라우저의 작업과 기록 삭제", `
    ${desktopMode ? `<p>이 앱에 열린 모든 프로젝트와 편집 내용, 내 기본 프로필, 로컬 프로젝트 파일, 서버 작업 원본·추천본·전체 실행 기록을 삭제합니다. 내려받은 JSON·TXT 파일은 별도로 정리하세요. 삭제한 작업은 복구할 수 없습니다.</p>` : `
    <p>이 탭에 열린 모든 프로젝트와 편집 내용, 내 기본 프로필, 이 브라우저 소유자의 서버 작업 원본·추천본·전체 실행 기록(목록에 보이지 않는 기록 포함)을 삭제합니다. 복구할 수 없습니다.</p>
    <p>다른 탭의 편집 내용과 내려받은 JSON·TXT 파일은 삭제되지 않습니다. 다른 탭을 닫아야 그 탭의 메모리가 비워지며, 열어 둔 탭은 기록을 다시 만들 수 있습니다. 브라우저 소유자 쿠키는 유지합니다.</p>`}
    <p>초안·위원회 재시도 응답은 소유자별 삭제가 불가능하여 서버 RAM에서 완료 후 최대 10분간 남습니다. 삭제는 제공자 과금·요청을 취소하지 않습니다. 미확인 비용 기록도 삭제되므로 제공자 사용 내역을 별도로 확인하세요.</p>
    <label class="field"><span><input type="checkbox" id="privacy-consent"> 삭제 범위와 미확인 비용 기록의 삭제를 이해했으며 전체 삭제에 동의합니다.</span></label>
    <p id="privacy-error" role="status"></p>
    <button type="button" class="btn primary" id="privacy-confirm" disabled>작업과 전체 기록 영구 삭제</button>`, modal => {
    const consent = modal.querySelector("#privacy-consent");
    const confirm = modal.querySelector("#privacy-confirm");
    const error = modal.querySelector("#privacy-error");
    consent.onchange = () => { confirm.disabled = !consent.checked; };
    confirm.onclick = async () => {
      if (!consent.checked) return;
      confirm.disabled = consent.disabled = true;
      const close = modal.querySelector("[data-close]");
      close.disabled = true;
      const preventClose = event => event.preventDefault();
      dialog.addEventListener("cancel", preventClose);
      let eraseSent = false;
      let eraseRejected = false;
      const alreadyPaused = desktopPaused;
      try {
        if (request || openingWorker || committeeView?.isBusy() || [...loops.values()].some(run =>
          !run.remote && ["running", "pausing", "paused"].includes(run.controller.state.phase))) {
          throw new Error("진행 중인 요청과 반복 작성을 종료하거나 취소하고 응답 및 사용량 정산이 끝난 뒤 삭제하세요.");
        }
        if (desktopMode) {
          desktopEraseRunning = desktopPaused = true;
          window.clearTimeout(desktopTimer);
          await desktopWrite;
        }
        await ensureSession();
        await flushRunJournals();
        eraseSent = true;
        const response = await fetch("/api/history/erase", {method:"POST", cache:"no-store",
          headers:{"Content-Type":"application/json", "X-CareerProof-Request":"1"},
          body:JSON.stringify({confirm:"erase-browser-workspace"})});
        eraseRejected = !response.ok;
        const result = await response.json();
        if (!response.ok || result.deleted !== true) throw new Error(result.error || "삭제를 완료하지 못했습니다.");
        if (!desktopMode) {
          try { await storeBaseProfile(null); }
          catch (failure) { if (baseProfile) throw failure; }
        }
        window.removeEventListener("beforeunload", warnBeforeUnload);
        // A fresh document clears every module's editor, report and retry cache.
        window.location.replace(window.location.pathname);
      } catch (failure) {
        error.textContent = failure.message;
        if (desktopMode && !alreadyPaused && (!eraseSent || eraseRejected)) {
          desktopPaused = false;
          if (desktopReady && desktopVersion !== savedDesktopVersion) {
            desktopTimer = window.setTimeout(() => void flushDesktopSession(), 400);
          }
        } else if (desktopMode && eraseSent && !eraseRejected) {
          desktopError = "삭제 결과를 확인하지 못해 자동 저장을 중지했습니다. 삭제를 다시 요청하거나 앱을 다시 열어 확인하세요.";
          error.textContent = desktopError;
        }
        confirm.disabled = !consent.checked;
        consent.disabled = false;
        close.disabled = false;
        dialog.removeEventListener("cancel", preventClose);
      } finally {
        desktopEraseRunning = false;
      }
    };
  });
};
mountRecovery();
mountCommands();
if (desktopMode) {
  // Prevent dropped files from replacing the page or another file input.
  // Text drags within the editor still use the browser's built-in behavior.
  for (const type of ["dragover", "drop"]) {
    document.addEventListener(type, event => {
      if (!event.dataTransfer?.types.includes("Files") || event.target.closest(".resume-picker")) return;
      event.preventDefault();
      if (type === "dragover") event.dataTransfer.dropEffect = "none";
    });
  }
  document.querySelector("#workspace-privacy .metadata").textContent =
    "이 기기의 프로젝트와 내 기본 프로필, 앱의 서버 작업·실행 기록을 삭제합니다. 내려받은 파일은 별도로 정리하세요.";
  document.body.inert = true;
  stage.textContent = "로컬 프로젝트를 불러오는 중…";
  const desktopLoad = loadDesktopSession().then(() => {
    if (!workspace) render();
    document.body.inert = false;
    // WebView2 moves focus to the first link when WinForms reveals the view.
    // Clear only that initial focus. Tab must still reach the skip link first.
    const skip = document.querySelector(".skip-link");
    const initialFocus = new AbortController();
    const options = { once: true, signal: initialFocus.signal };
    skip.addEventListener("focus", () => skip.blur(), options);
    for (const event of ["keydown", "pointerdown"]) {
      document.addEventListener(event, () => initialFocus.abort(), options);
    }
    // WinForms keeps WebView2 hidden until this message. Hidden views can
    // throttle both animation frames and timers even after the DOM is ready.
    publishDesktopTitle(true);
  });
  const flush = async () => {
    await desktopLoad;
    return flushDesktopSession();
  };
  window.careerProofFlush = flush;
  window.careerProofRequestClose = async () => {
    const pendingChange = desktopChange;
    const saved = (!pendingChange || await pendingChange.then(() => true, () => false)) && await flush();
    const busy = desktopEraseRunning || request || openingWorker || committeeView?.isBusy() ||
      [...loops.values()].some(run => run.controller.busy || ["running", "pausing"].includes(run.controller.state.phase));
    const reason = !saved ? "save-failed" : busy ? "work-in-progress" : undefined;
    window.chrome?.webview?.postMessage({ type: "careerproof-close-ready", ok: !reason, reason });
  };
} else render();
