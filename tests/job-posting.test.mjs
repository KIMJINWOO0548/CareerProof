import assert from "node:assert/strict";
import test from "node:test";
import { emptyResearch, jobPostingRoleOptions, parseJobDescription, selectJobPostingRole, validateResearch } from "../frontend/research.js";

const multiRoleText = [
  "모집분야: 상품개발/보험계리", "자격요건", "- 보험계리 자격", "우대사항", "- 수리 통계 경험",
  "모집분야: AI/데이터", "주요업무", "- Python으로 모델 개발", "자격요건", "- SQL 활용 경험", "지원 문항", "- 분석 경험을 기술하세요. (500자 이내)",
  "모집분야: 영업지원", "자격요건", "- Salesforce 활용", "지원 문항", "- 고객 지원 경험을 기술하세요. (800자 이내)",
  "공통 응시자격", "- 대졸 또는 졸업예정", "공통 우대사항", "- 보험업 이해",
].join("\n");

test("choosing a recruitment role keeps its work, requirements, questions and explicit common terms", () => {
  const posting = { text: multiRoleText, source: "", title: "공개채용", organization: "가상 보험", deadline: "" };
  assert.deepEqual(jobPostingRoleOptions(posting).map(role => role.title), ["상품개발/보험계리", "AI/데이터", "영업지원"]);
  assert.throws(() => selectJobPostingRole(posting), /직무/);
  const { text, ...jobPosting } = selectJobPostingRole(posting, 1);
  assert.match(text, /Python으로 모델 개발/u);
  assert.match(text, /SQL 활용 경험/u);
  assert.match(text, /대졸 또는 졸업예정/u);
  assert.match(text, /보험업 이해/u);
  assert.doesNotMatch(text, /계리|Salesforce|고객 지원/u);
  assert.deepEqual(parseJobDescription(text).questions.map(q => q.limit), [500]);
  const stored = validateResearch({ ...emptyResearch(), jdText: text, jobPosting });
  const changed = selectJobPostingRole(stored.jobPosting, 2);
  assert.match(changed.text, /Salesforce/u);
  assert.doesNotMatch(changed.text, /SQL|계리/u);
  assert.equal(changed.roleScope.rawText, multiRoleText);
});

test("an official-style role list under responsibilities is not confused with required work", () => {
  const text = "[담당 업무]\n- 경영지원\n- 상품개발/보험계리\n- AI/데이터\n[공통 응시자격]\n· 학사 이상\n[전형절차]\n- 서류전형";
  const posting = { text, source: "", title: "공개채용", organization: "", deadline: "" };
  assert.deepEqual(jobPostingRoleOptions(posting).map(role => role.title), ["경영지원", "상품개발/보험계리", "AI/데이터"]);
  assert.equal(selectJobPostingRole(posting, 2).text, "자격요건\n- 학사 이상");
  const single = { ...posting, text: "담당 업무\n- Linux 서버 운영\n- Docker 환경 관리\n자격요건\n- 3년 개발 경험" };
  assert.deepEqual(jobPostingRoleOptions(single), []);
  assert.deepEqual(selectJobPostingRole(single), single);
  const singleHtml = { ...single, roleText: "## 담당 업무\nPostgreSQL 쿼리 튜닝\n## 자격요건\n관계형 데이터 모델링\n## 우대사항\n서버 운영 경험" };
  assert.deepEqual(jobPostingRoleOptions(singleHtml), []);
  const knownList = { ...posting, text: "[모집 직무]\n- 보험계리\n- 위험관리\n- AI/데이터\n[공통 응시자격]\n· 학사 이상" };
  assert.deepEqual(jobPostingRoleOptions(knownList).map(role => role.title), ["보험계리", "위험관리", "AI/데이터"]);
});

test("the role splitter and job parser agree on English and explicit common sections", () => {
  const posting = { source: "", title: "채용", organization: "예제 회사", deadline: "", text: [
    "모집분야: 데이터", "## Responsibilities", "- Python 배치 개발", "## Minimum Qualifications", "- SQL 쿼리 작성 경험",
    "## Preferred Qualifications", "- Docker 사용 경험", "## How to Apply", "- Git 포트폴리오 제출",
    "모집분야: 앱 개발", "## Requirements", "- Kotlin 개발 경험", "[공통 자격사항]", "- Linux 환경 사용 경험",
  ].join("\n") };
  const scoped = selectJobPostingRole(posting, 0);
  const parsed = parseJobDescription(scoped.text);
  assert.deepEqual(parsed.requirements.map(({ text, priority }) => [text, priority]), [
    ["SQL 쿼리 작성 경험", "required"], ["Docker 사용 경험", "preferred"], ["Linux 환경 사용 경험", "required"],
  ]);
  assert.deepEqual(parsed.duties.map(row => row.text), ["Python 배치 개발"]);
  assert.deepEqual(parsed.applicationGuidance.map(row => row.text), ["Git 포트폴리오 제출"]);
  assert.doesNotMatch(scoped.text, /Kotlin/u);
});

test("job import metadata survives workspace restore and rejects noncanonical source URLs", () => {
  const research = {
    ...emptyResearch(),
    jdText: "자격요건\n- Python 실무 경험",
    jobPosting: { source: "https://www.wanted.co.kr/wd/123", title: "백엔드 개발", organization: "가상 회사", deadline: "2028-02-29" },
  };
  assert.deepEqual(validateResearch(research), research);
  for (const source of ["https://www.wanted.co.kr.example/wd/123", "https://www.wanted.co.kr/wd/123?token=private", "http://www.wanted.co.kr/wd/123"]) {
    assert.throws(() => validateResearch({ ...research, jobPosting: { ...research.jobPosting, source } }));
  }
  assert.throws(() => validateResearch({ ...research, jobPosting: { ...research.jobPosting, deadline: "2027-02-29" } }));
  assert.deepEqual(validateResearch({ ...research, jobPosting: undefined }), { ...emptyResearch(), jdText: research.jdText });
});

test("normalized imported text keeps section priorities and question length", () => {
  const result = parseJobDescription("자격요건\n- Python 실무 경험\n\n우대사항\n- Docker 환경 구성\n\n지원 문항\n- 협업 경험을 기술하세요. (500자 이내)");
  assert.deepEqual(result.requirements.map(({ text, priority }) => ({ text, priority })), [
    { text: "Python 실무 경험", priority: "required" }, { text: "Docker 환경 구성", priority: "preferred" },
  ]);
  assert.equal(result.questions[0].limit, 500);
});

test("official corporate detail URLs survive workspace restore", () => {
  const posting = { title: "백엔드 개발", organization: "가상 회사", deadline: "" };
  const sources = [
    "https://talent.hyundai.com/apply/applyView.hc?recuCls=421&recuType=N2&recuYy=2026",
    "https://www.skcareers.com/Recruit/Detail/R262457",
    "https://recruit.kakaobank.com/jobs/272465",
  ];
  for (const source of sources) {
    const research = { ...emptyResearch(), jobPosting: { ...posting, source } };
    assert.deepEqual(validateResearch(research), research);
    for (const suffix of ["#details", "?tracking=1"]) {
      assert.throws(() => validateResearch({ ...research, jobPosting: { ...posting, source: source + suffix } }));
    }
  }
});
