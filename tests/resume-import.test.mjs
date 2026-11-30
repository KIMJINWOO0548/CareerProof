import assert from "node:assert/strict";
import test from "node:test";
import { mergeResumeCandidates, parseResumePdf } from "../frontend/resume-import.js";
import { resumeDocument } from "../frontend/resume.js";

test("PDF extraction keeps career fields, exact achievements and the pages that supplied them", () => {
  const { candidates } = parseResumePdf([
    { page: 1, text: "이력서\n이름: 김가상\n이메일: example@company.test\n경력 요약\n제품 API와 운영 자동화 개발\n경력 사항\n예시정밀 | 백엔드 개발자 | 2022.03 ~ 현재\n• 결제 API p95를 48 ms 개선\n성과: 회귀 테스트 12건 추가" },
    { page: 2, text: "• 장애 대응 문서 정리\n학력\n가상대학교 · 컴퓨터공학 · 2017.03–2021.02\n프로젝트\n검증 도구 | 구현 담당 | 2023.04 - 2023.10\n- CI 처리 시간을 20% 감축\n기술 스택\n언어: Python, C++\n도구: GitHub Actions\n자격증\n정보처리기사" },
  ]);
  assert.deepEqual(candidates.map(candidate => candidate.key), ["name", "email", "summary", "experience", "education", "projects", "skills", "skills"]);
  assert.deepEqual(candidates.find(candidate => candidate.key === "experience"), {
    key: "experience", values: { company: "예시정밀", role: "백엔드 개발자", period: "2022.03 ~ 현재", details: "결제 API p95를 48 ms 개선\n회귀 테스트 12건 추가\n장애 대응 문서 정리" },
    page: 1, endPage: 2,
  });
  assert.equal(candidates.find(candidate => candidate.key === "education").values.program, "컴퓨터공학");
  assert.equal(candidates.find(candidate => candidate.key === "projects").values.details, "CI 처리 시간을 20% 감축");
  assert.deepEqual(candidates.filter(candidate => candidate.key === "skills").map(candidate => candidate.values), [
    { name: "언어", details: "Python, C++" }, { name: "도구", details: "GitHub Actions" },
  ]);
});

test("unrecognized excerpts and over-limit rows are not presented as complete structured data", () => {
  const { candidates, skipped } = parseResumePdf([{ page: 1, text: `작업 보고서\n김이름\n2025년\n경력\n• 이 성과만 보고 회사명을 추정할 수 없습니다.\n긴 회사 | 개발자 | 2023–2024\n- ${"가".repeat(651)}\n기술\n언어: Java` }]);
  assert.deepEqual(candidates.map(candidate => candidate.key), ["skills"]);
  assert.ok(skipped >= 2);
});

test("PDF extraction reads stacked degree and skill labels without changing source capitalization", () => {
  const { candidates } = parseResumePdf([{ page: 1, text: "학력\n가상대학교 2017.03–2021.02\n전자공학 학사\n기술 스택\nLanguages\nPython, Kotlin\nAWS: Lambda, ECS" }]);
  assert.equal(candidates.find(candidate => candidate.key === "education").values.program, "전자공학 학사");
  assert.deepEqual(candidates.filter(candidate => candidate.key === "skills").map(candidate => candidate.values), [
    { name: "Languages", details: "Python, Kotlin" }, { name: "AWS", details: "Lambda, ECS" },
  ]);
});

test("applying only selected candidates appends new rows, keeps original profile and skips repeats", () => {
  const old = { name: "작성 중 이름", experience: [{ company: "기존 회사" }], education: [{ program: "미완성 입력" }] };
  const selected = parseResumePdf([{ page: 1, text: "이름: PDF 이름\n경력\n기존 회사\n새 회사 | 개발 | 2023–현재\n기술\n언어: JS" }]).candidates.filter(candidate => candidate.key !== "skills");
  const applied = mergeResumeCandidates(old, selected);
  assert.equal(applied.added, 1);
  assert.equal(applied.skipped, 2);
  assert.deepEqual(applied.profile.experience.map(row => row.company), ["기존 회사", "새 회사"]);
  assert.equal(applied.profile.name, old.name);
  assert.deepEqual(applied.profile.education, old.education);
  assert.equal(old.experience.length, 1);
  assert.equal(mergeResumeCandidates(applied.profile, selected).added, 0);
});

test("live document renders a partial profile without allowing it to print", () => {
  const raw = { experience: [{ role: "제어 개발", details: "시험 12건" }], education: [{ school: "가상대" }] };
  const document = resumeDocument(raw, "career", { preview: true });
  assert.equal(document.name, "이름");
  assert.equal(document.groups[0].entries[0].title, "근무 회사");
  assert.equal(document.groups[0].entries[0].details, "시험 12건");
  assert.throws(() => resumeDocument(raw, "career"), /회사/u);
});
