import assert from "node:assert/strict";
import test from "node:test";
import { recordSubmission } from "../frontend/application.js";
import { baseProfileFromWorkspace } from "../frontend/base-profile.js";
import { resumeDigest, resumeEditFields } from "../frontend/resume.js";
import { addFact, addQuestion, approveRevision, confirmFact, createWorkspace, saveRevision, setApplicationState, setResumeProfile } from "../frontend/workspace.js";
import { createWorkspaceArchive, prepareArchivedProjectClose, prepareWorkspaceArchiveRestore, readWorkspaceArchive, restoreSessionProject } from "../frontend/workspace-archive.js";

function project(company, role, draft) {
  const workspace = createWorkspace({ company, role });
  const fact = confirmFact(workspace, addFact(workspace, { text: "운영 환경에서 SQL로 분석했습니다.", source: "가상 작업 기록" }).id);
  const question = addQuestion(workspace, { title: "경험을 작성하세요.", limit: 500 });
  const revision = saveRevision(workspace, question.id, { text: "SQL로 데이터를 분석했습니다.", factIds: [fact.id], baseRevisionId: null });
  approveRevision(workspace, question.id, revision.id);
  setResumeProfile(workspace, { name: "가상 지원자" });
  setApplicationState(workspace, recordSubmission(workspace, { status: "submitted" }, new Date("2026-12-02T00:00:00Z")));
  return { workspace, activeId: question.id, page: "writer",
    drafts: draft ? [{ questionId: question.id, text: draft, factIds: [fact.id], baseRevisionId: revision.id }] : [] };
}

test("studio progress survives local sessions without altering backups or project identity", () => {
  const original = project("가상보험", "데이터", "초안");
  const local = { ...original, page: "studio", studioStep: 6, studioReviewed: true, lastEditedAt: "2026-12-02T12:34:56.789Z" };
  for (const version of [1, 2]) {
    assert.deepEqual(restoreSessionProject(original, version), original);
    assert.deepEqual(restoreSessionProject(local, version), local);
  }
  const text = createWorkspaceArchive([local]);
  assert.equal(text, createWorkspaceArchive([{ ...original, page: "studio" }]));
  const archive = readWorkspaceArchive(createWorkspaceArchive([original]));
  const current = { projects: [local], selected: 0 };
  const merged = prepareWorkspaceArchiveRestore(current, archive, false);
  assert.equal(merged.duplicates.length, 1);
  assert.deepEqual(merged.session.projects, [local]);
  assert.equal(prepareArchivedProjectClose(current, 0, archive).projects.length, 0);
});

test("local studio progress rejects invalid steps, review flags and noncanonical UTC timestamps", () => {
  const original = project("가상보험", "데이터");
  for (const invalid of [
    { studioStep: 0 }, { studioStep: 7 }, { studioStep: 1.5 }, { studioStep: true },
    { studioReviewed: 1 }, { studioReviewed: false }, { lastEditedAt: null },
    { lastEditedAt: "2026-02-30T00:00:00.000Z" }, { lastEditedAt: "2026-12-02T12:34:56+09:00" },
  ]) {
    assert.throws(() => restoreSessionProject({ ...original, ...invalid }), /형식/u);
  }
});

test("workspace archive round trips three projects, two drafts, submission and opted-in profile", () => {
  const projects = [project("가상보험", "데이터", "새 분석 편집"), project("가상보험", "데이터", "다른 분석 편집"), project("가상은행", "기획")];
  const profile = baseProfileFromWorkspace(projects[0].workspace);
  const source = readWorkspaceArchive(createWorkspaceArchive(projects, profile));
  const { session, added, duplicates } = prepareWorkspaceArchiveRestore({ projects: [], selected: null }, source, true);
  assert.deepEqual(session.projects, JSON.parse(JSON.stringify(projects)));
  assert.deepEqual(session.baseProfile, profile);
  assert.deepEqual(added, session.projects);
  assert.deepEqual(duplicates, []);
  assert.equal(session.selected, 0);
  assert.equal(readWorkspaceArchive(createWorkspaceArchive(projects)).baseProfile, undefined);
});

test("identical content is skipped while equal names and distinct drafts remain separate", () => {
  const existing = project("가상보험", "데이터", "원본 초안");
  const other = structuredClone(existing);
  other.drafts[0].text = "별개의 초안";
  const same = { ...structuredClone(existing), page: "research" };
  same.workspace = Object.fromEntries(Object.entries(same.workspace).reverse());
  const source = readWorkspaceArchive(createWorkspaceArchive([same, other]));
  const current = { projects: [existing], selected: 0 };
  const first = prepareWorkspaceArchiveRestore(current, source, false);
  assert.equal(first.session.selected, 0);
  assert.equal(first.added.length, 1);
  assert.equal(first.duplicates.length, 1);
  assert.equal(first.session.projects.length, 2);
  assert.equal(current.projects.length, 1);
  assert.equal(prepareWorkspaceArchiveRestore(first.session, source, false).added.length, 0);
});

test("merging V1 into a V2 session preserves partial resume drafts and distinguishes their content", async () => {
  const first = project("가상보험", "데이터", "초안");
  const fields = resumeEditFields(first.workspace.resume);
  fields.experience.push({ company: "", role: "", period: "", details: "아직 회사 미입력" });
  first.resumeDraft = { baseResumeSha256: await resumeDigest(first.workspace.resume), fields };
  const saved = readWorkspaceArchive(createWorkspaceArchive([first]));
  assert.equal(saved.version, 2);
  assert.deepEqual(saved.projects[0].resumeDraft, first.resumeDraft);
  assert.throws(() => readWorkspaceArchive(JSON.stringify({ ...saved, version: 1 })), /형식|버전/u);
  const legacy = readWorkspaceArchive(createWorkspaceArchive([project("가상은행", "기획")]));
  assert.equal(legacy.version, 1);
  const merged = prepareWorkspaceArchiveRestore({ projects: saved.projects, selected: 0 }, legacy, false);
  assert.equal(merged.session.version, 2);
  assert.deepEqual(merged.session.projects[0].resumeDraft, first.resumeDraft);
  const altered = structuredClone(first);
  altered.resumeDraft.fields.experience[0].details += " 수정";
  const different = readWorkspaceArchive(createWorkspaceArchive([first, altered]));
  assert.equal(prepareWorkspaceArchiveRestore(merged.session, different, false).added.length, 1);
});

test("a bad draft, an oversized file and merged project overflow leave the source session intact", () => {
  const first = project("가상보험", "데이터", "초안");
  const archive = JSON.parse(createWorkspaceArchive([first]));
  archive.projects[0].drafts[0].baseRevisionId = null;
  assert.throws(() => readWorkspaceArchive(JSON.stringify(archive)), /편집본/u);
  assert.throws(() => readWorkspaceArchive(" ".repeat(32 * 1024 * 1024 + 1)), /32\s*MiB/u);
  const current = { projects: Array.from({ length: 128 }, () => first), selected: 0 };
  const source = readWorkspaceArchive(createWorkspaceArchive([project("가상은행", "기획")]));
  assert.throws(() => prepareWorkspaceArchiveRestore(current, source, false), /128/u);
  assert.equal(current.projects.length, 128);
});

test("merging projects rejects a result larger than 32MiB even when the backup file fits", () => {
  const workspace = createWorkspace({ company: "가상 기록", role: "지원 직무" });
  const draftText = "x".repeat(45000);
  const drafts = Array.from({ length: 90 }, (_, index) => {
    const question = addQuestion(workspace, { title: `문항 ${index + 1}`, limit: 50000 });
    return { questionId: question.id, text: draftText, factIds: [], baseRevisionId: null };
  });
  const existing = { workspace, drafts, activeId: drafts[0].questionId, page: "writer" };
  const source = readWorkspaceArchive(createWorkspaceArchive([{ ...existing, workspace: { ...workspace, company: "별도 기록" } }]));
  const current = { projects: Array(8).fill(existing), selected: 0 };
  assert.throws(() => prepareWorkspaceArchiveRestore(current, source, false), /32MiB/u);
  assert.equal(current.projects.length, 8);
  assert.equal(current.projects[0].drafts[0].text, draftText);
});

test("a checked portable archive frees one slot and retains the next selected project", () => {
  const selected = project("가상보험", "데이터", "보관할 초안");
  const other = project("가상은행", "기획");
  const current = { format: "careerproof-desktop-session", version: 1, selected: 0,
    projects: [selected, ...Array(127).fill(other)] };
  const archive = readWorkspaceArchive(createWorkspaceArchive([selected]));
  const staged = prepareArchivedProjectClose(current, 0, archive);
  assert.equal(staged.projects.length, 127);
  assert.equal(current.projects.length, 128);
  assert.equal(staged.selected, 0);
  assert.equal(staged.projects[staged.selected], other);
  assert.equal(prepareWorkspaceArchiveRestore(staged, archive, false).session.projects.length, 128);
  const changed = structuredClone(selected);
  changed.drafts[0].text = "저장 후 바뀐 편집본";
  assert.throws(() => prepareArchivedProjectClose({ ...current, projects: [changed, other] }, 0, archive), /바뀌었/u);
});
