import assert from "node:assert/strict";
import test from "node:test";
import { answerOutput, checkSubmission } from "../frontend/studio-checklist.js";
import { emptyResearch, selectJobPostingRole } from "../frontend/research.js";
import {
  activeQuestions, addFact, addQuestion, applyRoleChange, approveRevision, confirmFact,
  createWorkspace, planRoleChange, saveRevision,
} from "../frontend/workspace.js";

function fixture() {
  const w = createWorkspace({ company: "가상보험", role: "데이터" });
  w.research = { ...emptyResearch(), jobPosting: { organization: "가상보험", title: "데이터", source: "", deadline: "" } };
  return w;
}

function sign(w, question, evidence, text = evidence) {
  const fact = confirmFact(w, addFact(w, { text: evidence, source: "검증 기록" }).id);
  const rev = saveRevision(w, question.id, { text, factIds: [fact.id], baseRevisionId: question.headRevisionId });
  return approveRevision(w, question.id, rev.id);
}

const byKey = checks => Object.fromEntries(checks.map(item => [item.key, item.problems]));

test("제출용 기본 출력은 줄바꿈을 유지하고 검토용에만 확인된 근거와 경고를 넣는다", () => {
  const text = "  SQL을 적용했습니다.\r\n\r\n이벤트를 총괄했습니다.  ";
  const facts = [
    { verified: true, id: "sql-1", text: "SQL을 적용했습니다." },
    { verified: false, id: "blocked", text: "이벤트를 총괄했습니다." },
  ];
  assert.deepEqual(answerOutput(text, facts), { text, html: text });
  const report = answerOutput(text, facts, true);
  assert.match(report.html, /class="proof-supported"/);
  assert.match(report.html, /class="proof-unsupported"/);
  assert.match(report.text, /근거 sql-1.*\r\n\r\n이벤트.*근거 없음/u);
  assert.doesNotMatch(report.text, /blocked/);
});

test("제출용·검토용 본문과 HTML은 개인정보를 가리고 태그를 실행하지 않는다", () => {
  const text = "940305-1234567 · 010-1234-5678 · demo@example.com\n<img src=x onerror=alert(1)> & 개발";
  for (const marks of [false, true]) {
    const output = answerOutput(text, [], marks);
    assert.doesNotMatch(JSON.stringify(output), /940305|1234|example/);
    assert.doesNotMatch(output.html, /<img/);
    assert.match(output.html, /&lt;img/);
    assert.match(output.html, /&amp;/);
    assert.match(output.text, /\[이메일\]/);
  }
});

test("확정본과 편집본을 구분하고 미확정·공고 문항 누락·제한 미상을 보고한다", () => {
  const w = fixture();
  const q = addQuestion(w, { title: "경험", limit: 500 });
  const rev = sign(w, q, "데이터를 확인했습니다.");
  assert.ok(checkSubmission(w).every(row => row.status === "pass"));
  const unfinished = addQuestion(w, { title: "지원 동기", limit: 50000, inferredCharLimit: true });
  w.research.jdText = "지원 문항\n1. 지원할 직무를 선택한 이유를 작성해 주세요. (600자 이내)";
  const report = byKey(checkSubmission(w, item => item === q ? { ...rev, text: "임의의 편집본 demo@example.org" } : undefined));
  assert.equal(report.edits[0].questionId, q.id);
  assert.ok(report.missing.some(issue => issue.questionId === unfinished.id));
  assert.ok(report.missing.some(issue => !issue.questionId));
  assert.equal(report.limit[0].questionId, unfinished.id);
  assert.deepEqual(report.privacy, []);
  assert.deepEqual(report.evidence, []);
});

test("잘못된 지원 대상, 제한 초과, 근거 없는 역할과 연락처는 확정본을 기준으로 경고한다", () => {
  const w = fixture();
  const q = addQuestion(w, { title: "동기", limit: 300 });
  const text = "지원 회사: 다른보험\n지원 직무: 영업\n프로젝트를 총괄했습니다.\n메일 demo@example.com";
  sign(w, q, "제품을 개발했습니다.", text);
  q.rule.maxChars = 10;
  const report = byKey(checkSubmission(w));
  assert.equal(report.target.length, 2);
  assert.equal(report.privacy[0].questionId, q.id);
  assert.doesNotMatch(JSON.stringify(report), /demo@/);
  assert.match(report.limit[0].message, /초과/);
  const issue = report.evidence.find(item => item.message.includes("역할 과장"));
  assert.equal(text.slice(issue.start, issue.end), "프로젝트를 총괄했습니다.");
  w.research.jobPosting.organization = "다른보험";
  assert.ok(byKey(checkSubmission(w)).target.some(issue => !issue.questionId));
});

test("직무를 변경하면 이전 직무의 확정본과 미완성 문항은 제출 전 점검 범위에서 빠진다", () => {
  const w = createWorkspace({ company: "가상보험", role: "공채" });
  const posting = {
    organization: "가상보험", title: "공채", source: "https://www.wanted.co.kr/wd/12345", deadline: "",
    text: "모집분야: AI/데이터\n지원 문항\n- 분석 경험을 기술하세요. (500자 이내)\n모집분야: 영업지원\n지원 문항\n- 영업 경험을 기술하세요. (500자 이내)",
  };
  const choose = index => applyRoleChange(w, planRoleChange(w, selectJobPostingRole(posting, index)));
  choose(0);
  sign(w, activeQuestions(w)[0], "기록", "팀을 총괄했습니다. demo@example.com");
  choose(1);
  sign(w, activeQuestions(w)[0], "영업 경험을 정리했습니다.");
  assert.ok(checkSubmission(w).every(row => row.status === "pass"));
  choose(0);
  assert.equal(byKey(checkSubmission(w)).privacy.length, 1);
});

test("지원 문장 속 명시적인 회사·직무를 점검하고 과거 근무처는 구별한다", () => {
  const w = fixture();
  const q = addQuestion(w, { title: "동기", limit: 300 });
  const text = "이전회사에서 개발했습니다. 저는 다른보험에 지원합니다. 영업 직무에 지원한 이유입니다. 데이터 직무에 지원합니다.";
  sign(w, q, "관련 문서", text);
  const report = byKey(checkSubmission(w));
  assert.deepEqual(report.target.map(item => text.slice(item.start, item.end)), ["다른보험", "영업"]);
});
