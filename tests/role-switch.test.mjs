import assert from "node:assert/strict";
import test from "node:test";
import { recordSubmission } from "../frontend/application.js";
import { emptyResearch, parseJobDescription, selectJobPostingRole } from "../frontend/research.js";
import {
  activeQuestions, addFact, addQuestion, applyRoleChange, approveRevision, backupWorkspace,
  classifyRoleQuestion, confirmFact, createRoleWorkspace, createWorkspace, planRoleChange, prepareRoleChange,
  restoreWorkspace, saveRevision, setApplicationState, setResearch, setResumeProfile,
  unclassifiedQuestions, updateFact,
} from "../frontend/workspace.js";

const posting = {
  source: "https://www.wanted.co.kr/wd/12345", title: "공채", organization: "가상보험", deadline: "2027-01-01",
  text: [
    "공통 지원 문항", "- 지원 동기를 작성해 주세요. (600자 이내)",
    "모집분야: AI/데이터", "자격요건", "- SQL 활용 경험", "지원 문항", "- 분석 경험을 기술하세요. (500자 이내)",
    "모집분야: 영업지원", "자격요건", "- 보험 영업 경험", "지원 문항", "- 영업 경험을 기술하세요. (500자 이내)",
  ].join("\n"),
};
const scope = (index, source = posting) => selectJobPostingRole(source, index);

function makeProject() {
  const workspace = createWorkspace({ company: "가상보험", role: "공채" });
  const fact = confirmFact(workspace, addFact(workspace, { text: "SQL로 데이터를 분석하고 검증했습니다.", source: "검증 기록" }).id);
  applyRoleChange(workspace, planRoleChange(workspace, scope(0)));
  return { workspace, fact };
}

function approve(workspace, question, fact, text) {
  const revision = saveRevision(workspace, question.id, { text, factIds: [fact.id], baseRevisionId: question.headRevisionId });
  approveRevision(workspace, question.id, revision.id);
  return revision;
}

test("role round trip keeps original revisions, approvals and verified links while excluding parked submissions", () => {
  let { workspace, fact } = makeProject();
  const original = activeQuestions(workspace).find(question => question.title.includes("분석"));
  const common = activeQuestions(workspace).find(question => question.title.includes("동기"));
  const first = approve(workspace, original, fact, "검증 기록을 바탕으로 SQL 분석을 진행했습니다.");
  const shared = approve(workspace, common, fact, "검증한 경험을 토대로 지원했습니다.");
  saveRevision(workspace, original.id, { text: "두 번째 편집본입니다.", factIds: [fact.id], baseRevisionId: first.id });
  const required = parseJobDescription(workspace.research.jdText).requirements.find(row => row.text.includes("SQL"));
  setResearch(workspace, { ...workspace.research, requirementLinks: [{ text: required.text, priority: required.priority, factId: fact.id }] });

  const plan = planRoleChange(workspace, scope(1));
  assert.equal(plan.currentRole, "AI/데이터");
  assert.equal(plan.nextRole, "영업지원");
  assert.deepEqual(plan.previousQuestions.map(question => question.id), [original.id]);
  assert.deepEqual(plan.commonQuestions.map(question => question.id), [common.id]);
  applyRoleChange(workspace, plan);
  assert.equal(workspace.role, "영업지원");
  const sales = activeQuestions(workspace).find(question => question.title.includes("영업"));
  assert.deepEqual(activeQuestions(workspace).map(question => question.id), [common.id, sales.id]);
  const salesRevision = approve(workspace, sales, fact, "현장에서 얻은 경험을 검토했습니다.");
  assert.deepEqual(recordSubmission(workspace, {}).snapshots[0].answers.map(answer => answer.revisionId),
    [shared.id, salesRevision.id]);
  assert.deepEqual(workspace.research.requirementLinks ?? [], []);
  assert.notEqual(updateFact(workspace, fact.id, { text: "다른 경험" }).id, fact.id);
  workspace = restoreWorkspace(backupWorkspace(workspace));

  applyRoleChange(workspace, planRoleChange(workspace, scope(0)));
  const revived = activeQuestions(workspace).find(question => question.id === original.id);
  assert.deepEqual(revived, original);
  assert.equal(revived.approvedRevisionId, first.id);
  assert.equal(workspace.research.requirementLinks[0].factId, fact.id);
  applyRoleChange(workspace, planRoleChange(workspace, scope(1)));
  assert.equal(workspace.questions.length, 3);
  assert.equal(activeQuestions(workspace).find(question => question.title.includes("영업")).id, sales.id);
});

test("submission history requires a branch that copies only confirmed facts and the saved resume", () => {
  const { workspace, fact } = makeProject();
  addFact(workspace, { text: "확인하지 않은 글", source: "업로드" });
  setResumeProfile(workspace, { name: "가상 지원자", summary: "검증 기록" });
  applyRoleChange(workspace, planRoleChange(workspace, scope(1)));
  const custom = addQuestion(workspace, { title: "영업지원 메모용 문항", limit: 100 });
  applyRoleChange(workspace, planRoleChange(workspace, scope(0)));
  const original = activeQuestions(workspace).find(question => question.title.includes("분석"));
  approve(workspace, original, fact, "원래 직무를 위한 답변입니다.");
  setApplicationState(workspace, recordSubmission(workspace, { status: "submitted" }));
  const before = backupWorkspace(workspace);
  const plan = planRoleChange(workspace, scope(1));
  assert.equal(plan.requiresSeparateProject, true);
  assert.ok(!plan.nextQuestions.includes(custom));
  assert.ok(plan.previousQuestions.includes(original));
  assert.throws(() => applyRoleChange(workspace, plan), /새 프로젝트/u);
  const fork = createRoleWorkspace(workspace, plan);
  assert.equal(backupWorkspace(workspace), before);
  assert.equal(fork.role, "영업지원");
  assert.deepEqual(fork.resume, workspace.resume);
  assert.equal(fork.facts.length, 1);
  assert.notEqual(fork.facts[0].id, fact.id);
  assert.deepEqual(fork.application?.snapshots ?? [], []);
  assert.deepEqual(fork.questions.map(question => question.title),
    [...plan.commonQuestions, ...plan.nextQuestions].map(question => question.title));
  assert.ok(fork.questions.every(question => question.revisions.length === 0));
  assert.throws(() => createRoleWorkspace(workspace, plan), /다시 확인/u);
});

test("a newer posting and a stale or abandoned preview preserve old histories and isolate versions", () => {
  const { workspace, fact } = makeProject();
  const original = activeQuestions(workspace).find(question => question.title.includes("분석"));
  const row = parseJobDescription(workspace.research.jdText).requirements[0];
  setResearch(workspace, { ...workspace.research, requirementLinks: [{ text: row.text, priority: row.priority, factId: fact.id }] });
  const newer = { ...posting, source: "https://www.wanted.co.kr/wd/7890" };
  const before = backupWorkspace(workspace);
  const plan = planRoleChange(workspace, scope(0, newer));
  assert.equal(backupWorkspace(workspace), before);
  approve(workspace, original, fact, "미리보기 이후에 확정했습니다.");
  const after = backupWorkspace(workspace);
  assert.throws(() => applyRoleChange(workspace, plan), /다시 확인/u);
  assert.equal(backupWorkspace(workspace), after);
  applyRoleChange(workspace, planRoleChange(workspace, scope(0, newer)));
  assert.deepEqual(workspace.research.requirementLinks ?? [], []);
  assert.notEqual(activeQuestions(workspace).find(question => question.title.includes("분석")).id, original.id);
  applyRoleChange(workspace, planRoleChange(workspace, scope(0)));
  assert.equal(workspace.research.requirementLinks[0].factId, fact.id);
  assert.equal(activeQuestions(workspace).find(question => question.title.includes("분석")).id, original.id);
});

test("an old multirole question remains editable but excluded until classified; single-role exports are unchanged", () => {
  let workspace = createWorkspace({ company: "가상보험", role: "AI/데이터" });
  const original = addQuestion(workspace, { title: "직접 만든 문항", limit: 200 });
  const fact = confirmFact(workspace, addFact(workspace, { text: "실험 결과를 기록했습니다.", source: "실험 기록" }).id);
  const revision = approve(workspace, original, fact, "실험을 수행했습니다.");
  assert.equal(recordSubmission(workspace, {}).snapshots[0].answers[0].revisionId, revision.id);
  const { text, ...jobPosting } = scope(0);
  setResearch(workspace, { ...emptyResearch(), jdText: text, jobPosting });
  workspace = restoreWorkspace(backupWorkspace(workspace));
  assert.deepEqual(activeQuestions(workspace), []);
  assert.deepEqual(unclassifiedQuestions(workspace).map(question => question.id), [original.id]);
  assert.throws(() => recordSubmission(workspace, {}), /확정한 답변/u);
  classifyRoleQuestion(workspace, original.id, "common");
  assert.equal(recordSubmission(workspace, {}).snapshots[0].answers[0].revisionId, revision.id);
  assert.deepEqual(unclassifiedQuestions(workspace), []);
});

test("a parked manual-only evidence reference remains tied to the confirmed fact", () => {
  const { workspace, fact } = makeProject();
  const row = parseJobDescription(workspace.research.jdText).requirements[0];
  setResearch(workspace, { ...workspace.research, requirementLinks: [{ text: row.text, priority: row.priority, factId: fact.id }] });
  applyRoleChange(workspace, planRoleChange(workspace, scope(1)));
  const newFact = updateFact(workspace, fact.id, { text: "서로 다른 작업을 했습니다." });
  assert.notEqual(newFact.id, fact.id);
  assert.equal(workspace.facts[0], fact);
  applyRoleChange(workspace, planRoleChange(workspace, scope(0)));
  assert.equal(workspace.research.requirementLinks[0].factId, fact.id);
});

test("replacing a scoped posting with a single role parks the old role and common questions", () => {
  const { workspace, fact } = makeProject();
  const original = activeQuestions(workspace)[0];
  approve(workspace, original, fact, "공통 항목에 답변했습니다.");
  const replacement = { ...posting, title: "품질 담당", source: "https://www.wanted.co.kr/wd/67920",
    text: "지원 문항\n- 품질 개선 경험을 기술하세요. (300자 이내)" };
  applyRoleChange(workspace, planRoleChange(workspace, replacement));
  assert.equal(workspace.role, "품질 담당");
  assert.match(activeQuestions(workspace)[0].title, /품질/u);
  assert.throws(() => recordSubmission(workspace, {}), /확정한 답변/u);
  assert.equal(workspace.questions.find(question => question.id === original.id), original);
});

test("a previously submitted legacy project with a mismatched selected role can only prepare it in a new project", () => {
  const workspace = createWorkspace({ company: "가상보험", role: "AI/데이터" });
  const { text, ...jobPosting } = scope(1);
  setResearch(workspace, { ...emptyResearch(), jdText: text, jobPosting });
  setResumeProfile(workspace, { name: "가상 지원자", summary: "이력서" });
  setApplicationState(workspace, { status: "submitted" });
  assert.throws(() => recordSubmission(workspace, {}), /지원 직무가 다릅니다/u);
  const plan = planRoleChange(workspace, scope(1));
  assert.equal(plan.requiresReview, true);
  assert.equal(plan.requiresSeparateProject, true);
  assert.equal(createRoleWorkspace(workspace, plan).role, "영업지원");
  assert.equal(workspace.role, "AI/데이터");
});

test("same posting refresh carries unchanged approvals, manual evidence and historical submissions", () => {
  const { workspace, fact } = makeProject();
  const original = activeQuestions(workspace).find(question => question.title.includes("분석"));
  const revision = approve(workspace, original, fact, "기존 확정 답변입니다.");
  const links = [{ text: "SQL 활용 경험", priority: "required", factId: fact.id }];
  setResearch(workspace, { ...workspace.research, requirementLinks: links });
  setApplicationState(workspace, recordSubmission(workspace, { status: "submitted" }));
  const submission = JSON.stringify(workspace.application);
  const before = backupWorkspace(workspace);
  const refreshed = { ...posting, text: posting.text.replace("보험 영업 경험", "보험 상담 경험") };
  const plan = planRoleChange(workspace, scope(0, refreshed));
  assert.equal(plan.kind, "same-posting-update");
  assert.equal(plan.requiresReview, true);
  assert.equal(plan.requiresSeparateProject, false);
  assert.ok(plan.retainedQuestions.some(question => question.id === original.id));
  const staged = prepareRoleChange(workspace, plan);
  assert.equal(backupWorkspace(workspace), before);
  assert.equal(activeQuestions(staged.workspace).find(question => question.id === original.id).approvedRevisionId, revision.id);
  assert.deepEqual(staged.workspace.research.requirementLinks, links);
  assert.equal(staged.workspace.version, 2);
  assert.throws(() => restoreWorkspace({ ...staged.workspace, version: 1 }), /버전/u);
  assert.equal(restoreWorkspace(backupWorkspace(staged.workspace)).questions.length, workspace.questions.length);
  const wrongScope = structuredClone(staged.workspace);
  const carried = wrongScope.roleHistory.at(-1).questionLinks.find(link => link.questionId === original.id);
  carried.roleIndex = 1;
  assert.throws(() => restoreWorkspace(wrongScope), /직무/u);
  staged.publish();
  assert.equal(JSON.stringify(workspace.application), submission);
  assert.throws(() => staged.publish(), /다시 확인/u);
  assert.equal(planRoleChange(workspace, scope(0, refreshed)).newQuestions.length, 0);
});

test("reordered roles keep their own questions and returning to a prior version restores its links", () => {
  const { workspace, fact } = makeProject();
  const original = activeQuestions(workspace).find(question => question.title.includes("분석"));
  approve(workspace, original, fact, "역할 순서 변경 전 확정했습니다.");
  const links = [{ text: "SQL 활용 경험", priority: "required", factId: fact.id }];
  setResearch(workspace, { ...workspace.research, requirementLinks: links });
  const first = posting.text.indexOf("모집분야: AI/데이터");
  const second = posting.text.indexOf("모집분야: 영업지원");
  const reordered = { ...posting, text: [posting.text.slice(0, first), posting.text.slice(second), posting.text.slice(first, second)].join("\n") };
  const plan = planRoleChange(workspace, scope(1, reordered));
  assert.equal(plan.kind, "same-posting-update");
  applyRoleChange(workspace, plan);
  assert.equal(activeQuestions(workspace).find(question => question.title.includes("분석")).id, original.id);
  setResearch(workspace, { ...workspace.research, requirementLinks: [] });
  applyRoleChange(workspace, planRoleChange(workspace, scope(0)));
  assert.deepEqual(workspace.research.requirementLinks, links);
  applyRoleChange(workspace, planRoleChange(workspace, scope(1, reordered)));
  assert.deepEqual(workspace.research.requirementLinks, []);
});

test("a duplicated prompt or requirement and changed limits are not carried into the new posting version", () => {
  const { workspace, fact } = makeProject();
  const original = activeQuestions(workspace).find(question => question.title.includes("분석"));
  approve(workspace, original, fact, "중복 공고 전 확정했습니다.");
  setResearch(workspace, { ...workspace.research, requirementLinks: [{ text: "SQL 활용 경험", priority: "required", factId: fact.id }] });
  const refresh = { ...posting, text: posting.text
    .replace("- SQL 활용 경험", "- SQL 활용 경험\n- SQL 활용 경험")
    .replace("- 분석 경험을 기술하세요. (500자 이내)", "- 분석 경험을 기술하세요. (500자 이내)\n- 분석 경험을 기술하세요. (500자 이내)")
    .replace("600자", "300자") };
  const plan = planRoleChange(workspace, scope(0, refresh));
  assert.equal(plan.kind, "same-posting-update");
  assert.equal(plan.retainedQuestions.length, 0);
  assert.equal(plan.changedQuestions.length, 2);
  applyRoleChange(workspace, plan);
  assert.equal(activeQuestions(workspace).length, 2);
  assert.ok(activeQuestions(workspace).every(question => question.approvedRevisionId === null));
  assert.deepEqual(workspace.research.requirementLinks, []);
});

test("single role deadline-only refresh keeps unscoped questions and the application deadline", () => {
  const workspace = createWorkspace({ company: "가상보험", role: "AI/데이터" });
  const single = { ...posting, text: "자격요건\n- SQL 활용 경험" };
  applyRoleChange(workspace, planRoleChange(workspace, single));
  const question = addQuestion(workspace, { title: "직접 만든 문항", limit: 200 });
  setApplicationState(workspace, { status: "planned", deadline: "2027-01-13" });
  const plan = planRoleChange(workspace, { ...single, deadline: "2027-01-12" });
  assert.equal(plan.kind, "same-posting-update");
  assert.equal(plan.requiresReview, true);
  assert.equal(plan.requiresSeparateProject, false);
  assert.equal(plan.deadlineChange.before.deadline, "2027-01-01");
  assert.equal(plan.deadlineChange.after.deadline, "2027-01-12");
  applyRoleChange(workspace, plan);
  assert.equal(activeQuestions(workspace)[0].id, question.id);
  assert.equal(workspace.application.deadline, "2027-01-13");
  assert.equal(workspace.research.jobPosting.deadline, "2027-01-12");
  assert.equal(workspace.roleHistory, undefined);
});

test("a same-source posting without its prior role split requires separate review", () => {
  const { workspace, fact } = makeProject();
  const original = activeQuestions(workspace).find(question => question.title.includes("분석"));
  approve(workspace, original, fact, "다직무 공고에서 확정했습니다.");
  setApplicationState(workspace, recordSubmission(workspace, { status: "submitted" }));
  const changed = { ...posting, title: workspace.role, text: workspace.research.jdText };
  const plan = planRoleChange(workspace, scope(0, changed));
  assert.equal(plan.requiresSeparateProject, true);
  assert.equal(plan.retainedQuestions.length, 0);
});

test("preparing a refresh can be retried without changing the source, and a stale prepare cannot publish", () => {
  const { workspace, fact } = makeProject();
  const candidate = { ...posting, text: posting.text.replace("보험 영업 경험", "보험 상담 경험") };
  const plan = planRoleChange(workspace, scope(0, candidate));
  const before = backupWorkspace(workspace);
  prepareRoleChange(workspace, plan);
  const pending = prepareRoleChange(workspace, plan);
  assert.equal(backupWorkspace(workspace), before);
  approve(workspace, activeQuestions(workspace)[0], fact, "준비 후 바뀐 작업입니다.");
  const after = backupWorkspace(workspace);
  assert.throws(() => pending.publish(), /다시 확인/u);
  assert.equal(backupWorkspace(workspace), after);
});
