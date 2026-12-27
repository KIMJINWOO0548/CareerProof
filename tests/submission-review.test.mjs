import assert from "node:assert/strict";
import test from "node:test";
import * as submissions from "../frontend/application.js";
import { buildSubmissionReview, exportAnswerDetails } from "../frontend/application-ui.js";
import { prepareInterview } from "../frontend/interview.js";
import { emptyResearch, parseJobDescription, selectJobPostingRole } from "../frontend/research.js";
import { resumeEditFields } from "../frontend/resume.js";
import {
  activeQuestions, addFact, addQuestion, applyRoleChange, approveRevision, backupWorkspace, confirmFact,
  createWorkspace, planRoleChange, restoreWorkspace, saveRevision, setApplicationState, setResearch,
  setResumeProfile,
} from "../frontend/workspace.js";

const posting = {
  source: "https://www.wanted.co.kr/wd/12345", title: "가상 공채", organization: "가상보험", deadline: "",
  text: [
    "모집분야: AI/데이터", "자격요건", "- SQL 활용 경험", "지원 문항", "- 분석 경험을 기술하세요. (500자 이내)",
    "모집분야: 영업지원", "자격요건", "- 보험 영업 경험", "지원 문항", "- 영업 경험을 기술하세요. (500자 이내)",
  ].join("\n"),
};

test("preflight links to unsatisfied current requirements without blocking a submission or changing the snapshot", () => {
  const workspace = createWorkspace({ company: "가상보험", role: "지원" });
  setResumeProfile(workspace, { name: "가상 지원자" });
  assert.doesNotMatch(buildSubmissionReview(workspace, {}).html, /data-submission-requirement|필수 요건/u);
  setResearch(workspace, { ...emptyResearch(), jdText: "React 개발 경험\n자격요건\n- Redis 운영 경험\n우대사항\n- Git 개발 경험" });
  const { html } = buildSubmissionReview(workspace, {});
  assert.match(html, /필수 요건 1개 중 0개 충족/u);
  assert.match(html, /구분 확인 1개/u);
  assert.match(html, /data-submission-requirement="jd-2"/u);
  assert.doesNotMatch(html, /data-submission-requirement="jd-[13]"|type="submit"[^>]*disabled/u);
  assert.equal(submissions.recordSubmission(workspace).snapshots[0].requirementGaps, undefined);
  applyRoleChange(workspace, planRoleChange(workspace, selectJobPostingRole(posting, 1)));
  const switched = buildSubmissionReview(workspace, {}).html;
  assert.match(switched, /보험 영업 경험/u);
  assert.doesNotMatch(switched, /SQL 활용 경험|Redis 운영 경험/u);
});

test("submission preview offers separate saved-resume confirmation when a draft differs", () => {
  const { workspace } = applicationFixture();
  const draft = { fields: { ...resumeEditFields(workspace.resume), name: "새 이력서 편집" } };
  const { html } = buildSubmissionReview(workspace, { readResumeDraft: () => draft });
  assert.match(html, /이력서 편집으로 이동/u);
  assert.match(html, /저장본으로 계속/u);
  assert.match(html, /새 이력서 편집/u);
  assert.equal(submissions.recordSubmission(workspace).snapshots[0].resume.name, "가상 지원자");
});

test("제출할 저장본이 있을 때만 PDF 내용 대조를 제공하고 지문 저장은 독립적으로 유지한다", () => {
  const { workspace } = applicationFixture();
  const { html } = buildSubmissionReview(workspace, {});
  assert.match(html, /저장본과 PDF 대조/u);
  assert.match(html, /지문.*64MiB/u);
  assert.match(html, /내용 대조.*5MiB/u);
  assert.match(html, /data-pdf-feedback[^>]*role="status"/u);
  const answersOnly = buildSubmissionReview({ ...workspace, resume: undefined }, {});
  assert.match(answersOnly.html, /name="pdf"/u);
  assert.doesNotMatch(answersOnly.html, /data-compare-pdf/u);
  const wrongScope = buildSubmissionReview({ ...workspace, role: "영업지원" }, {});
  assert.doesNotMatch(wrongScope.html, /data-compare-pdf|name="pdf"/u);
});

test("제출 검수에서 선택한 직무의 자료와 근거를 요약하고 PDF 선택을 취소할 수 있다", () => {
  const { workspace } = applicationFixture();
  const { html } = buildSubmissionReview(workspace, {});
  assert.match(html, /가상보험 · AI\/데이터/u);
  assert.match(html, /연결한 근거 1개/u);
  assert.match(html, /확정 답변 1개/u);
  assert.match(html, /현재 제출 범위 밖의 문항 1개/u);
  assert.match(html, /data-clear-pdf hidden/u);
  assert.match(html, /채용 사이트로 전송되지 않습니다/u);
  assert.match(html, /aria-describedby="submission-pdf-hint"/u);
  const empty = buildSubmissionReview(createWorkspace({ company: "빈 프로젝트", role: "신입" }), {});
  assert.doesNotMatch(empty.html, /data-clear-pdf|data-compare-pdf/u);
  assert.match(empty.html, /이력서나 확정 답변을 먼저 준비/u);
});

test("확정 답변의 글자 수와 연결한 검증 근거만 화면에서 펼쳐 볼 수 있다", () => {
  const { workspace, ai, evidence } = applicationFixture();
  const { question, revision } = ai;
  const html = exportAnswerDetails(question, revision, [
    { ...evidence, source: "원장 <기록>" },
    { ...evidence, id: "extra", source: "다른 항목" },
  ]);
  assert.match(html, /export-scope-controls/u);
  assert.match(html, /근거 1개/u);
  assert.match(html, /원장 &lt;기록&gt;/u);
  assert.match(html, /500자/u);
  assert.doesNotMatch(html, /다른 항목|<기록>/u);
  const unverified = exportAnswerDetails(question, revision, [{ ...workspace.facts[0], verified: false }]);
  assert.doesNotMatch(unverified, /집계 검증 기록/u);
});

function applicationFixture() {
  const workspace = createWorkspace({ company: "가상보험", role: "공채" });
  const evidence = confirmFact(workspace, addFact(workspace, {
    text: "제가 직접 SQL 집계를 검증해 17건을 확인했습니다.", source: "집계 검증 기록",
  }).id);
  const approve = title => {
    const question = activeQuestions(workspace).find(item => item.title.includes(title));
    const revision = saveRevision(workspace, question.id, {
      text: evidence.text, factIds: [evidence.id], baseRevisionId: null,
    });
    approveRevision(workspace, question.id, revision.id);
    return { question, revision };
  };
  applyRoleChange(workspace, planRoleChange(workspace, selectJobPostingRole(posting, 1)));
  const sales = approve("영업");
  applyRoleChange(workspace, planRoleChange(workspace, selectJobPostingRole(posting, 0)));
  const ai = approve("분석");
  const requirement = parseJobDescription(workspace.research.jdText).requirements.find(item => item.text.includes("SQL"));
  setResearch(workspace, { ...workspace.research,
    requirementLinks: [{ text: requirement.text, priority: requirement.priority, factId: evidence.id }] });
  setResumeProfile(workspace, { name: "가상 지원자", summary: "이력서 요약", template: "table" });
  return { workspace, evidence, ai, sales };
}

test("preflight shows scoped approvals, character counts, evidence, resume and a separate unsaved comparison", () => {
  const { workspace, evidence, ai, sales } = applicationFixture();
  const review = submissions.reviewSubmission(workspace, question => question.id === ai.question.id ? {
    text: "저장 전 편집본", factIds: [],
  } : undefined);
  assert.equal(review.role, "AI/데이터");
  assert.equal(review.scopeMismatch, false);
  assert.match(review.postingText, /SQL 활용/u);
  assert.doesNotMatch(review.postingText, /보험 영업/u);
  assert.deepEqual(review.answers.map(answer => answer.revisionId), [ai.revision.id]);
  assert.equal(review.answers[0].count.chars, [...ai.revision.text].length);
  assert.deepEqual(review.answers[0].factIds, [evidence.id]);
  assert.deepEqual(review.facts.map(fact => fact.source), [evidence.source]);
  assert.deepEqual(review.requirementLinks.map(link => link.factId), [evidence.id]);
  assert.equal(review.resume.template, "table");
  assert.equal(review.comparisons[0].editing.text, "저장 전 편집본");
  assert.equal(review.comparisons[0].approved.text, ai.revision.text);
  assert.deepEqual(review.excluded.map(question => question.id), [sales.question.id]);
  assert.equal(submissions.reviewSubmission({ ...workspace, role: "영업지원" }).scopeMismatch, true);
});

test("현재 직무의 미작성과 미확정 문항만 누락으로 알리고 기록 범위를 확인받는다", () => {
  const { workspace, sales, evidence } = applicationFixture();
  const blank = addQuestion(workspace, { title: "협업 경험", limit: 200 });
  const pending = addQuestion(workspace, { title: "입사 후 계획", limit: 200 });
  saveRevision(workspace, pending.id, { text: "작성 중인 계획", factIds: [], baseRevisionId: null });
  const readDraft = question => {
    assert.notEqual(question.id, sales.question.id);
    if (question.id === blank.id) return { text: "  \n", factIds: [evidence.id] };
  };
  const review = submissions.reviewSubmission(workspace, readDraft);
  assert.equal(review.questionCount, 3);
  assert.deepEqual(review.unanswered.map(question => question.id), [blank.id]);
  assert.deepEqual(review.comparisons.map(item => item.title), [pending.title]);
  assert.equal(review.answers.length, 1);
  const { html } = buildSubmissionReview(workspace, { readDraft });
  assert.match(html, /현재 직무 문항 3개 중 확정 답변 1개/u);
  assert.match(html, /미작성 · 협업 경험/u);
  assert.match(html, /미확정 · 입사 후 계획/u);
  assert.match(html, /name="confirmAnswerScope" required/u);
  assert.match(html, /type="submit"[^>]*disabled/u);
  const [snapshot] = submissions.recordSubmission(workspace).snapshots;
  assert.deepEqual(snapshot.answers.map(answer => answer.title), [review.answers[0].title]);
});

test("본문과 근거 수가 같아도 추가·제외된 근거의 출처와 문장을 비교하고 확정 근거만 기록한다", () => {
  const { workspace, ai, evidence } = applicationFixture();
  const added = confirmFact(workspace, addFact(workspace, {
    text: "SQL <재확인> 결과 17건을 검증했습니다.", source: "새 기록 & 검토",
  }).id);
  const readDraft = () => ({ text: ai.revision.text, factIds: [added.id] });
  const { html } = buildSubmissionReview(workspace, { readDraft });
  assert.match(html, /확정 후 변경 · 분석 경험/u);
  assert.match(html, /편집본에서 추가한 근거[\s\S]*새 기록 &amp; 검토[\s\S]*SQL &lt;재확인&gt;/u);
  assert.match(html, /편집본에서 제외한 근거[\s\S]*집계 검증 기록[\s\S]*제가 직접 SQL/u);
  assert.match(html, /name="confirmAnswerScope"/u);
  assert.doesNotMatch(html, /<재확인>/u);
  const [snapshot] = submissions.recordSubmission(workspace).snapshots;
  assert.deepEqual(snapshot.facts.map(fact => fact.id), [evidence.id]);
  assert.deepEqual(snapshot.answers[0].factIds, [evidence.id]);
  assert.doesNotMatch(JSON.stringify(snapshot), /새 기록/u);
});

test("이력서 단독 기록과 다른 직무 문항은 불필요한 확인을 요구하지 않는다", () => {
  const { workspace } = applicationFixture();
  const scoped = buildSubmissionReview(workspace, {});
  assert.match(scoped.html, /영업 경험.*다른 직무/u);
  assert.doesNotMatch(scoped.html, /confirmAnswerScope/u);
  const resumeOnly = createWorkspace({ company: "다람솔", role: "개발" });
  setResumeProfile(resumeOnly, { name: "가상 지원자", summary: "이력서만 제출" });
  const direct = buildSubmissionReview(resumeOnly, {});
  assert.doesNotMatch(direct.html, /confirmAnswerScope|type="submit"[^>]*disabled/u);
  addQuestion(resumeOnly, { title: "선택 문항", limit: 100 });
  const partial = buildSubmissionReview(resumeOnly, {});
  assert.match(partial.html, /미작성 · 선택 문항/u);
  assert.match(partial.html, /저장한 이력서만 기록/u);
  assert.match(partial.html, /name="confirmAnswerScope"/u);
  assert.equal(submissions.recordSubmission(resumeOnly).snapshots[0].answers.length, 0);
});

test("a saved submission keeps role, posting, resume and evidence, and reuses an identical posting version", () => {
  const { workspace, ai, evidence } = applicationFixture();
  const first = submissions.recordSubmission(workspace, { status: "submitted" }, new Date("2026-12-02T09:00:00Z"));
  const second = submissions.recordSubmission(workspace, first, new Date("2026-12-03T09:00:00Z"));
  assert.equal(Object.keys(second.postings).length, 1);
  assert.equal(second.snapshots[0].postingId, second.snapshots[1].postingId);
  assert.equal(second.snapshots[0].role, "AI/데이터");
  assert.deepEqual(second.snapshots[0].answers.map(answer => answer.revisionId), [ai.revision.id]);
  assert.equal(second.snapshots[0].facts[0].source, evidence.source);
  assert.deepEqual(second.snapshots[0].requirementLinks.map(link => link.factId), [evidence.id]);
  assert.equal(second.snapshots[0].resume.template, "table");
  assert.ok(Object.isFrozen(second.snapshots[0].facts[0]));
  setApplicationState(workspace, second);
  const overwritten = structuredClone(second);
  overwritten.postings[second.snapshots[0].postingId].roles[second.snapshots[0].postingRoleIndex].text = "바뀐 과거 공고";
  assert.throws(() => setApplicationState(workspace, overwritten), /저장된 제출본/u);
  setResearch(workspace, { ...emptyResearch(), jdText: "변경된 외부 공고 본문" });
  const restored = restoreWorkspace(backupWorkspace(workspace));
  const state = restored.application;
  const archived = submissions.submissionPosting(state.snapshots[0], state);
  assert.match(archived.text, /SQL 활용/u);
  assert.doesNotMatch(archived.text, /보험 영업/u);
  assert.equal(archived.source, posting.source);
  const changedWorkspace = { ...restored, facts: [], questions: [] };
  assert.equal(prepareInterview(state.snapshots[0], changedWorkspace).missingRevisionCount, 0);
  const missing = { ...state, postings: {} };
  assert.throws(() => submissions.normalizeApplicationState(missing), /공고/u);
});

test("PDF matching verifies bytes across renamed files without storing the PDF", async () => {
  const original = new File(["%PDF-1.7\nfile-one"], "직무 이력서.pdf", { type: "application/pdf" });
  const otherName = new File(["%PDF-1.7\nfile-one"], "보관본.pdf", { type: "application/pdf" });
  const changed = new File(["%PDF-1.7\nfile-two"], original.name, { type: "application/pdf" });
  const fingerprint = await submissions.pdfFingerprint(original);
  assert.deepEqual(Object.keys(fingerprint), ["name", "size", "sha256"]);
  assert.equal(fingerprint.name, original.name);
  assert.match(fingerprint.sha256, /^[a-f\d]{64}$/u);
  assert.equal(await submissions.matchesPdfFingerprint(fingerprint, otherName), true);
  assert.equal(await submissions.matchesPdfFingerprint(fingerprint, changed), false);
  await assert.rejects(() => submissions.pdfFingerprint(new File(["not a PDF"], "renamed.pdf")), /PDF/u);
  const { workspace } = applicationFixture();
  const state = submissions.recordSubmission(workspace, {}, new Date(), { pdf: fingerprint, resumeKind: "career" });
  assert.deepEqual(state.snapshots[0].pdf, fingerprint);
  assert.equal(state.snapshots[0].resumeKind, "career");
  assert.deepEqual(submissions.normalizeApplicationState(JSON.parse(JSON.stringify(state))), state);
});

test("older snapshots retain their original fields and recorded role on read", () => {
  const legacy = {
    capturedAt: "2026-11-30T12:00:00.000Z", submittedOn: "2026-11-30", company: "가상보험", role: "이전 직무",
    resume: null, answers: [{ title: "이전 문항", revisionId: "old-revision", text: "이전 답변" }],
  };
  const state = submissions.normalizeApplicationState({ status: "submitted", snapshots: [legacy] });
  assert.deepEqual(state.snapshots[0], legacy);
  assert.equal(submissions.submissionPosting(state.snapshots[0], state), null);
});
