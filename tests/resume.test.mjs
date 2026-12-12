import assert from "node:assert/strict";
import test from "node:test";
import { recordSubmission } from "../frontend/application.js";
import { baseProfileFromWorkspace } from "../frontend/base-profile.js";
import { emptyResumeProfile, normalizeResumeDraft, normalizeResumeProfile, resumeDigest, resumeDocument, resumeEditFields } from "../frontend/resume.js";
import { backupWorkspace, createWorkspace, restoreWorkspace, setResumeProfile } from "../frontend/workspace.js";

test("a legacy workspace without a profile is a valid empty form", () => {
  assert.deepEqual(normalizeResumeProfile(), emptyResumeProfile());
  assert.equal(emptyResumeProfile().name, "");
  assert.deepEqual(emptyResumeProfile().experience, []);
});

test("resume drafts preserve partial, empty and untrimmed fields separately from saved profiles", async () => {
  const fields = resumeEditFields({ name: "저장본" });
  const digest = await resumeDigest({ name: "저장본", template: "modern" });
  assert.equal(digest, await resumeDigest({ name: "저장본" }));
  assert.equal(fields.template, "modern");
  fields.name = " 편집 중 ";
  fields.experience.push({ company: "", role: "", period: "", details: "작성 중\n" }, {});
  const draft = normalizeResumeDraft({ baseResumeSha256: digest, fields });
  assert.equal(draft.fields.name, " 편집 중 ");
  assert.equal(draft.fields.experience[0].details, "작성 중\n");
  assert.equal(draft.fields.experience.length, 2);
  assert.throws(() => normalizeResumeProfile(draft.fields), /근무 회사/u);
  assert.throws(() => normalizeResumeDraft({ baseResumeSha256: digest, fields: { ...fields, name: "x".repeat(101) } }), /최대 100/u);
});

test("resume profiles preserve order and content while trimming empty entries", () => {
  const input = {
    name: " 김가상 ",
    summary: "장비 제어\r\n회귀 검증 ",
    experience: [{ company: " 가상정밀 ", role: "제어 개발", period: "2023–현재" }, {}, { company: "예시제어" }],
    skills: [{ name: "언어", details: "C++, Python" }],
  };
  const result = normalizeResumeProfile(input);
  assert.equal(result.name, "김가상");
  assert.equal(result.summary, "장비 제어\n회귀 검증");
  assert.deepEqual(result.experience, [
    { company: "가상정밀", role: "제어 개발", period: "2023–현재", details: "" },
    { company: "예시제어", role: "", period: "", details: "" },
  ]);
  assert.deepEqual(result.skills, input.skills);
  assert.equal(input.name, " 김가상 ");
  assert.deepEqual(normalizeResumeProfile(result), result);
});

test("profiles reject invalid values, incomplete named records and oversized input", () => {
  assert.throws(() => normalizeResumeProfile(null), /형식/u);
  assert.throws(() => normalizeResumeProfile({ extra: true }), /필드/u);
  assert.throws(() => normalizeResumeProfile({ experience: { company: "가상정밀" } }), /목록/u);
  assert.throws(() => normalizeResumeProfile({ education: [{ program: "컴퓨터공학" }] }), /학교/u);
  assert.throws(() => normalizeResumeProfile({ name: "가".repeat(101) }), /100자/u);
});

test("document templates preserve all entered sections and use a variant-specific order", () => {
  const input = {
    name: "김가상", email: "kim@example.test", phone: "010-0000-0000",
    experience: [{ company: "가상정밀", role: "장비 제어", period: "2023–현재" }],
    education: [{ school: "가상대", program: "컴퓨터공학" }],
    projects: [{ name: "회귀 검증", details: "시험 12건" }],
    skills: [{ name: "언어", details: "C++, Python" }],
  };
  const resume = resumeDocument(input);
  assert.equal(resume.title, "이력서");
  assert.deepEqual(resume.groups.map(group => group.title), ["경력", "학력", "프로젝트", "기술 스택"]);
  assert.deepEqual(resume.groups[0].entries[0], { title: "가상정밀", subtitle: "장비 제어", period: "2023–현재", details: "" });
  assert.deepEqual(resume.contact, [input.email, input.phone]);

  const career = resumeDocument(input, "career");
  assert.equal(career.title, "경력기술서");
  assert.deepEqual(career.groups.map(group => group.title), ["경력", "프로젝트", "기술 스택", "학력"]);
  assert.equal(career.groups[1].entries[0].details, "시험 12건");
  assert.throws(() => resumeDocument({ name: "김가상" }), /내용/u);
  assert.throws(() => resumeDocument({ summary: "현장 자동화를 개발했습니다." }), /이름/u);
});

test("a chosen layout is part of the saved document and does not rewrite a legacy profile", () => {
  const data = { name: "김가상", experience: [{ company: "가상정밀", role: "장비 제어" }] };
  assert.equal(Object.hasOwn(normalizeResumeProfile(data), "template"), false);
  assert.equal(resumeDocument(data).template, "modern");
  assert.throws(() => normalizeResumeProfile({ ...data, template: "unknown" }), /템플릿/u);

  for (const template of ["modern", "columns", "table"]) {
    const project = createWorkspace({ company: "가상로보틱스", role: "제어 개발" });
    setResumeProfile(project, { ...data, template });
    const restored = restoreWorkspace(backupWorkspace(project));
    for (const kind of ["resume", "career"]) {
      const document = resumeDocument(restored.resume, kind);
      assert.equal(document.template, template);
      assert.equal(document.groups[0].key, "experience");
      assert.equal(document.groups[0].entries[0].title, "가상정밀");
    }
    const submission = recordSubmission(restored, {}, new Date("2026-11-30T04:00:00Z"));
    assert.equal(resumeDocument(submission.snapshots[0].resume).template, template);
  }
});

test("layout on an empty resume is a preference, not a submitted document", () => {
  const project = createWorkspace({ company: "가상로보틱스", role: "제어 개발" });
  setResumeProfile(project, { template: "table" });
  assert.equal(project.resume.template, "table");
  assert.equal(baseProfileFromWorkspace(project), null);
  assert.throws(() => recordSubmission(project, {}), /이력서 정보나 확정한 답변/u);
});
