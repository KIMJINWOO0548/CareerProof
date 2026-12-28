import { normalizeBaseProfile } from "./base-profile.js";
import { normalizeResumeDraft } from "./resume.js";
import { restoreWorkspace } from "./workspace.js";

export const desktopSessionFormat = "careerproof-desktop-session";
export const workspaceArchiveFormat = "careerproof-workspace-archive";
export const workspaceProjectLimit = 128;
export const workspaceArchiveLimit = 32 * 1024 * 1024;

const pages = new Set(["writer", "facts", "research", "committee", "resume", "applications", "export", "studio"]);
const localFields = ["studioStep", "studioReviewed", "lastEditedAt"];
const encoder = new TextEncoder();

function record(value, fields) {
  return value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).every(key => fields.includes(key));
}

function checkSize(text) {
  if (text.length > workspaceArchiveLimit || encoder.encode(text).length > workspaceArchiveLimit) {
    throw new Error("작업 공간 파일의 최대 크기는 32MiB입니다.");
  }
  return text;
}

function checkProjects(projects) {
  if (!Array.isArray(projects)) throw new Error("작업 공간의 프로젝트 목록을 확인하세요.");
  if (projects.length > workspaceProjectLimit) throw new Error("작업 공간에는 프로젝트를 최대 128개까지 보관할 수 있습니다.");
}

export function workspaceSessionVersion(projects) {
  return projects.some(project => project?.resumeDraft !== undefined || project?.workspace?.version === 2) ? 2 : 1;
}

function validEditTime(value) {
  if (typeof value !== "string" || value.length !== 24 || value.startsWith("0000")) return false;
  const timestamp = new Date(value);
  return Number.isFinite(timestamp.getTime()) && timestamp.toISOString() === value;
}

function normalizeProject(input, version) {
  if (!record(input, ["workspace", "drafts", "activeId", "page", "resumeDraft", ...localFields]) || !input.workspace ||
      (Object.hasOwn(input, "studioStep") && (!Number.isInteger(input.studioStep) || input.studioStep < 1 || input.studioStep > 6)) ||
      (Object.hasOwn(input, "studioReviewed") && input.studioReviewed !== true) ||
      (Object.hasOwn(input, "lastEditedAt") && !validEditTime(input.lastEditedAt)) ||
      !Array.isArray(input.drafts) || !pages.has(input.page) || workspaceSessionVersion([input]) > version) {
    throw new Error("작업 공간의 프로젝트 형식을 확인하세요.");
  }
  const workspace = restoreWorkspace(input.workspace);
  const questions = new Map(workspace.questions.map(question => [question.id, question]));
  if ((input.activeId !== null && !questions.has(input.activeId)) || input.drafts.length > questions.size) {
    throw new Error("프로젝트의 문항과 편집본 연결을 확인하세요.");
  }
  const verifiedIds = new Set(workspace.facts.filter(fact => fact.verified).map(fact => fact.id));
  const seen = new Set();
  const drafts = input.drafts.map(draft => {
    const question = questions.get(draft?.questionId);
    if (!record(draft, ["questionId", "text", "factIds", "baseRevisionId"]) || !question || seen.has(question.id) ||
        draft.baseRevisionId !== question.headRevisionId || typeof draft.text !== "string" || draft.text.length > 50000 ||
        !Array.isArray(draft.factIds) || new Set(draft.factIds).size !== draft.factIds.length ||
        draft.factIds.some(id => !verifiedIds.has(id))) {
      throw new Error("프로젝트의 저장 전 편집본 형식이나 연결 근거를 확인하세요.");
    }
    seen.add(question.id);
    return { questionId: question.id, text: draft.text, factIds: [...draft.factIds], baseRevisionId: draft.baseRevisionId };
  });
  const resumeDraft = input.resumeDraft === undefined ? undefined : normalizeResumeDraft(input.resumeDraft);
  return { workspace, drafts, activeId: input.activeId, page: input.page, ...(resumeDraft ? { resumeDraft } : {}) };
}

export function restoreSessionProject(input, version = 2) {
  const project = normalizeProject(input, version);
  for (const key of localFields) {
    if (Object.hasOwn(input, key)) project[key] = input[key];
  }
  return project;
}

function normalizeArchive(input) {
  if (!record(input, ["format", "version", "projects", "baseProfile"]) ||
      input.format !== workspaceArchiveFormat || ![1, 2].includes(input.version)) {
    throw new Error("작업 공간 백업 형식 또는 버전을 확인하세요.");
  }
  checkProjects(input.projects);
  const profile = normalizeBaseProfile(input.baseProfile);
  if (!input.projects.length && !profile) throw new Error("프로젝트나 기본 프로필을 한 가지 이상 선택하세요.");
  const projects = input.projects.map(project => normalizeProject(project, input.version));
  return { format: workspaceArchiveFormat, version: workspaceSessionVersion(projects), projects,
    ...(profile ? { baseProfile: profile } : {}) };
}

export function createWorkspaceArchive(projects, baseProfile) {
  checkProjects(projects);
  const archive = normalizeArchive({ format: workspaceArchiveFormat, version: workspaceSessionVersion(projects), projects, baseProfile });
  return checkSize(JSON.stringify(archive));
}

export function readWorkspaceArchive(text) {
  checkSize(text);
  let input;
  try { input = JSON.parse(text.replace(/^\uFEFF/u, "")); }
  catch { throw new Error("작업 공간 백업의 JSON을 읽을 수 없습니다."); }
  return normalizeArchive(input);
}

function projectIdentity(project) {
  const drafts = [...project.drafts].sort((left, right) => left.questionId.localeCompare(right.questionId));
  return JSON.stringify([project.workspace, drafts, project.resumeDraft], (_key, value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
  });
}

export function prepareArchivedProjectClose(session, index, archive) {
  const project = session.projects[index];
  if (!project || archive.projects.length !== 1 || archive.baseProfile ||
      projectIdentity(project) !== projectIdentity(archive.projects[0])) {
    throw new Error("보관할 프로젝트가 바뀌었습니다. 현재 내용으로 다시 파일을 보관하세요.");
  }
  const projects = session.projects.filter((_record, position) => position !== index);
  const selected = !projects.length ? null : index === session.selected ? Math.min(index, projects.length - 1)
    : session.selected > index ? session.selected - 1 : session.selected;
  return { ...session, projects, selected, version: workspaceSessionVersion(projects) };
}

export function prepareWorkspaceArchiveRestore(current, archive, includeBaseProfile) {
  const added = [];
  const duplicates = [];
  const known = new Set(current.projects.map(projectIdentity));
  for (const project of archive.projects) {
    const identity = projectIdentity(project);
    if (known.has(identity)) duplicates.push(project);
    else {
      known.add(identity);
      added.push(project);
    }
  }
  const projects = [...current.projects, ...added];
  checkProjects(projects);
  const baseProfile = (includeBaseProfile && archive.baseProfile) || current.baseProfile;
  const session = { format: desktopSessionFormat, version: workspaceSessionVersion(projects), projects,
    selected: current.selected ?? (projects.length ? 0 : null), ...(baseProfile ? { baseProfile } : {}) };
  checkSize(JSON.stringify(session));
  return { session, added, duplicates };
}
