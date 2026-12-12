import assert from "node:assert/strict";
import test from "node:test";
import * as submissions from "../frontend/application.js";
import { buildSubmissionReview, exportAnswerDetails } from "../frontend/application-ui.js";
import { prepareInterview } from "../frontend/interview.js";
import { emptyResearch, parseJobDescription, selectJobPostingRole } from "../frontend/research.js";
import { resumeEditFields } from "../frontend/resume.js";
import {
  activeQuestions, addFact, applyRoleChange, approveRevision, backupWorkspace, confirmFact,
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
