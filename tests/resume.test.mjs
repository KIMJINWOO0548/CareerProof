import assert from "node:assert/strict";
import test from "node:test";
import { emptyResumeProfile, normalizeResumeProfile, resumeDocument } from "../frontend/resume.js";

test("a legacy workspace without a profile is a valid empty form", () => {
  assert.deepEqual(normalizeResumeProfile(), emptyResumeProfile());
  assert.equal(emptyResumeProfile().name, "");
  assert.deepEqual(emptyResumeProfile().experience, []);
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
