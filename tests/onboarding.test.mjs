import assert from "node:assert/strict";
import test from "node:test";
import { buildOnboardingProject, recentProjects, withOnboardingResume } from "../frontend/onboarding.js";

test("이어서 작성은 마지막 프로젝트와 최근 편집을 먼저 보여 주며 원본 순서와 개인정보를 보호한다", () => {
  const project = (company, createdAt) => ({ workspace: { company, role: "개발", questions: [
    { revisions: [{ createdAt, text: "원문 비공개" }] },
  ] } });
  const projects = [project("첫 회사", "2025-01-01"), project("두 번째", "2025-03-01"), project("a@example.org", "2025-06-01")];
  const result = recentProjects(projects, projects[0].workspace);
  assert.deepEqual(result.map(row => row.index), [0, 2, 1]);
  assert.equal(projects[1].workspace.company, "두 번째");
  assert.doesNotMatch(JSON.stringify(result), /example.org|원문 비공개/);
  assert.deepEqual(recentProjects([], null), []);
});
import { backupWorkspace, checkApproval, restoreWorkspace, setResumeProfile } from "../frontend/workspace.js";

const posting = {
  text: "자격요건\n- React 개발 경험\n- SQL 사용 경험\n\n지원 문항\n1. 프론트엔드 프로젝트 경험을 작성해 주세요. (800자 이내)\n2. 지원 동기를 작성해 주세요.",
  title: "프론트엔드 개발자",
  organization: "예제 회사",
  deadline: "2026-12-31",
  source: "https://www.wanted.co.kr/wd/12345",
};

test("onboarding carries posting, questions, and unverified PDF facts into a draft project", () => {
  const extraction = { pages: [{ page: 1, text: "프로젝트\n- React 화면을 구현하고 회귀 테스트 12건을 수행했습니다." }] };
  const { workspace, question, draft, match } = buildOnboardingProject("이력서.pdf", extraction, posting);

  assert.equal(workspace.company, posting.organization);
  assert.equal(workspace.role, posting.title);
  assert.equal(workspace.research.jobPosting.source, posting.source);
  assert.equal(workspace.application.deadline, posting.deadline);
  assert.equal(workspace.facts.length, 1);
  assert.equal(workspace.facts[0].verified, false);
  assert.match(workspace.facts[0].source, /이력서\.pdf · 1쪽 · 추출 줄 2/u);
  assert.equal(workspace.questions.length, 2);
  assert.equal(question.limit, 800);
  assert.equal(question.title, "프론트엔드 프로젝트 경험을 작성해 주세요.");
  assert.doesNotMatch(draft.text, /React|회귀 테스트|12건/u);
  assert.equal(question.headRevisionId, null);
  assert.deepEqual(question.revisions, []);
  assert.deepEqual(draft.factIds, []);
  assert.equal(question.approvedRevisionId, null);
  assert.throws(() => checkApproval(workspace, question, draft), { code: "missing_evidence" });
  assert.deepEqual(match, { confirmed: 0, related: 1, total: 2, score: 50 });
  assert.deepEqual(restoreWorkspace(backupWorkspace(workspace)), workspace);
});

test("URL alone yields a reviewable posting with all limits, no invented character limit or experience", () => {
  const project = buildOnboardingProject("", { pages: [] }, {
    ...posting,
    text: posting.text.replace("지원 문항", "우대사항\n- Docker 운영 경험\n지원 문항") +
      "\n3. 협업 사례를 작성해 주세요. (1500바이트 이내)",
  });
  assert.deepEqual(project.summary, {
    required: ["React 개발 경험", "SQL 사용 경험"],
    preferred: ["Docker 운영 경험"],
    unclassified: [],
    questions: [
      { title: "프론트엔드 프로젝트 경험을 작성해 주세요.", limit: "800자" },
      { title: "지원 동기를 작성해 주세요.", limit: "제한 미확인" },
      { title: "협업 사례를 작성해 주세요.", limit: "1500바이트" },
    ],
  });
  assert.deepEqual(project.workspace.facts, []);
  assert.ok(project.workspace.questions.every(q => !q.revisions.length));
});

test("onboarding masks contact and identification data across posting, résumé, provenance and candidates", () => {
  const input = { pages: [{ page: 1, text: [
    "성명: 김가상", "이메일: private@example.test", "연락처: 010-0000-1234", "경력",
    "가상회사 | 개발자 | 2023–현재", "- SQL 고객 정보 990101-1234567를 마스킹했습니다.",
  ].join("\n") }] };
  const project = buildOnboardingProject("010-0000-1234.pdf", input, {
    ...posting, text: posting.text + "\n4. hr@example.test로 연락한 경험을 작성해 주세요.",
  });
  assert.doesNotMatch(JSON.stringify(project), /김가상|example\.test|010-0000|990101/u);
  assert.match(project.workspace.facts[1].text, /SQL 고객 정보 \[주민번호\]/u);
  assert.equal(input.pages[0].text.includes("김가상"), true);
});

test("an unlabelled posting or a PDF without useful facts leads to an editing starter", () => {
  const { workspace, question, draft, match } = buildOnboardingProject("기본정보.pdf", {
    pages: [{ page: 1, text: "연락처: 010-0000-1234\n이메일: private@example.test\n성명: 김지원" }],
  }, { text: "팀 소개", source: "", deadline: "", organization: "", title: "" });

  assert.equal(workspace.company, "회사 미확인");
  assert.equal(workspace.role, "지원 직무 미확인");
  assert.equal(workspace.research.jobPosting, undefined);
  assert.equal(workspace.facts.length, 0);
  assert.equal(question.inferredCharLimit, true);
  assert.match(draft.text, /\[직무와 관련된 경험/u);
  assert.doesNotMatch(draft.text, /private@example|010-0000|김지원/u);
  assert.deepEqual(match, { confirmed: 0, related: 0, total: 0, score: null });
});

test("onboarding requires picking a role and keeps only that role's requirements and questions", () => {
  const multi = { ...posting, source: "", text: [
    "공통 자격요건", "- 학사 이상", "모집분야: 영업지원", "자격요건", "- 보험 영업 경험",
    "모집분야: AI/데이터", "자격요건", "- SQL 활용 경험", "지원 문항", "- 분석 경험을 기술하세요. (500자 이내)",
  ].join("\n") };
  const resume = { pages: [{ page: 1, text: "SQL로 운영 데이터를 분석하고 분류 기준을 정리했습니다." }] };
  assert.throws(() => buildOnboardingProject("이력서.pdf", resume, multi), /지원 직무/u);
  const { workspace, question } = buildOnboardingProject("이력서.pdf", resume, multi, 1);
  assert.equal(workspace.role, "AI/데이터");
  assert.match(workspace.research.jdText, /학사 이상/u);
  assert.match(workspace.research.jdText, /SQL/u);
  assert.doesNotMatch(workspace.research.jdText, /보험 영업/u);
  assert.equal(question.title, "분석 경험을 기술하세요.");
  assert.equal(restoreWorkspace(backupWorkspace(workspace)).research.jobPosting.roleScope.selected, 1);
});

test("onboarding uses the same PDF pages for unverified facts and selected resume fields", () => {
  const pages = [
    { page: 1, text: "이력서\n성명: 김가상\n이메일: private@example.test\n경력\n가상회사 | 백엔드 개발자 | 2024.02–현재\n- PostgreSQL 쿼리를 튜닝하고 회귀 테스트 14건을 추가했습니다." },
    { page: 2, text: "" },
    { page: 3, text: "학력\n가상대학교 2020.03–2024.02\n컴퓨터공학 학사\n프로젝트\n지표 프로젝트  |  분석 담당  |  2024.04–2024.08\n- 집계 일정을 단축했습니다.\n기술 스택\n데이터베이스: PostgreSQL" },
  ];
  const { workspace, resumeImport, draft } = buildOnboardingProject("경력.pdf", { pages }, posting);
  assert.equal(workspace.resume, undefined);
  assert.deepEqual(resumeImport.candidates.map(({ key, page, endPage }) => [key, page, endPage]), [
    ["name", 1, 1], ["email", 1, 1], ["experience", 1, 1], ["education", 3, 3], ["projects", 3, 3], ["skills", 3, 3],
  ]);
  assert.ok(workspace.facts.some(({ text, source }) => text.includes("회귀 테스트 14건") && source.includes("1쪽")));
  assert.ok(workspace.facts.every(({ verified, text }) => !verified && !text.includes("private@example.test")));
  assert.deepEqual(draft.factIds, []);

  setResumeProfile(workspace, { name: "이미 작성한 이름", email: "keep@example.test" });
  const original = backupWorkspace(workspace);
  assert.equal(backupWorkspace(withOnboardingResume(workspace, [])), original);
  const selected = resumeImport.candidates.filter(({ key }) => ["email", "experience", "skills"].includes(key));
  const merged = withOnboardingResume(workspace, selected);
  assert.equal(backupWorkspace(workspace), original);
  assert.equal(merged.resume.name, "이미 작성한 이름");
  assert.equal(merged.resume.email, "keep@example.test");
  assert.equal(merged.resume.experience[0].company, "가상회사");
  assert.equal(merged.resume.skills[0].details, "PostgreSQL");
  assert.equal(merged.resume.projects.length, 0);
  assert.equal(merged.resume.education.length, 0);
  assert.deepEqual(merged.facts, workspace.facts);
  assert.deepEqual(restoreWorkspace(backupWorkspace(merged)), merged);
});

test("onboarding keeps per-page pasted evidence unverified with its original page source", () => {
  const pages = [
    { page: 1, text: "경력\n첫 회사 | 개발자 | 2021–2023" },
    { page: 3, text: "경력\n복원 회사 | 개발자 | 2023–현재\n- 회귀 테스트를 검증했습니다.", userText: true },
  ];
  const { workspace, resumeImport } = buildOnboardingProject("경력.pdf", { pages }, posting);
  const recovered = workspace.facts.find(({ text }) => text.includes("회귀 테스트"));
  assert.equal(recovered.verified, false);
  assert.match(recovered.source, /경력\.pdf · 3쪽 · 붙여넣은 줄 3/u);
  assert.deepEqual(resumeImport.candidates.find(({ page }) => page === 3).manualPages, [3]);
  assert.equal(workspace.resume, undefined);
});

test("onboarding with no extracted pages leaves the resume empty for manual entry", () => {
  const { workspace, resumeImport } = buildOnboardingProject("스캔.pdf", { pages: [] }, posting);
  assert.deepEqual(resumeImport, { candidates: [], skipped: 0 });
  assert.equal(workspace.resume, undefined);
});
