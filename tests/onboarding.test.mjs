import assert from "node:assert/strict";
import test from "node:test";
import { buildOnboardingProject } from "../frontend/onboarding.js";
import { backupWorkspace, checkApproval, restoreWorkspace } from "../frontend/workspace.js";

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
  assert.match(draft.text, /React 화면을 구현하고 회귀 테스트 12건을 수행했습니다/u);
  assert.deepEqual(draft.factIds, []);
  assert.equal(question.approvedRevisionId, null);
  assert.throws(() => checkApproval(workspace, question, draft), { code: "missing_evidence" });
  assert.deepEqual(match, { confirmed: 0, related: 1, total: 2, score: 50 });
  assert.deepEqual(restoreWorkspace(backupWorkspace(workspace)), workspace);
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
