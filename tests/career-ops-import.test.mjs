import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createWorkspace, addFact, addFacts, activeQuestions, applyRoleChange, planRoleChange, confirmFact, setResumeProfile, setApplicationState } from "../frontend/workspace.js";
import { matchRequirements, requiredCoverage, selectJobPostingRole } from "../frontend/research.js";
import { baseProfileFromWorkspace } from "../frontend/base-profile.js";
import { recordSubmission } from "../frontend/application.js";
import { createWorkspaceArchive, readWorkspaceArchive } from "../frontend/workspace-archive.js";
import { markTrackerDuplicates, prepareTrackerImport } from "../frontend/career-ops-import.js";
import { parseCareerOpsTracker } from "../frontend/career-ops.js";
import { markdownFactCandidates } from "../frontend/fact-evidence-import.js";

const row = {
  line: 4, company: "가상제작소", role: "기획", status: "submitted",
  tracker: { number: "3", date: "2026-05-07", status: "Applied", score: "4.1/5", url: "https://careers.example.com/jobs/123" },
};
const second = { ...row, line: 5, role: "운영", tracker: { ...row.tracker, number: "4", url: "" } };
const current = { selected: null, projects: [], version: 1, format: "careerproof-desktop-session" };

test("the downloadable examples preserve two roles, keep notes out and offer four separate CV claims", async () => {
  const example = path => readFile(new URL("../examples/career-ops/" + path, import.meta.url), "utf8");
  const { rows, skipped } = parseCareerOpsTracker(await example("data/applications.md"));
  assert.deepEqual(skipped, []);
  assert.deepEqual(rows.map(row => row.status), ["submitted", "planned", "interview"]);
  const { session } = prepareTrackerImport(current, rows);
  const [first, second] = session.projects.map(record => record.workspace);
  assert.equal(first.company, second.company);
  assert.notEqual(first.role, second.role);
  assert.doesNotMatch(JSON.stringify(session), /제출 영수증|직무별 공고|면접 시간을/u);
  const cv = await example("cv.md");
  const { candidates } = await markdownFactCandidates(new File([cv], "cv.md"));
  assert.equal(candidates.length, 4);
  assert.equal(candidates[0].period, "2021 -- 2025");
  assert.equal(candidates[3].quantity, "12건");
  for (const item of candidates) {
    const line = Number(item.source.match(/원문 줄 (\d+)$/u)[1]);
    assert.equal(cv.split(/\r?\n/u)[line - 1], "- " + item.text);
  }

  const posting = { source: "", title: "", organization: "", deadline: "", text: await example("posting.txt") };
  assert.ok(planRoleChange(first, selectJobPostingRole(posting, 0)).requiresSeparateProject);
  const claims = addFacts(second, candidates.slice(2));
  applyRoleChange(second, planRoleChange(second, selectJobPostingRole(posting, 1)));
  assert.equal(requiredCoverage(matchRequirements(second)).covered, 0);
  for (const claim of claims) confirmFact(second, claim.id);
  const result = requiredCoverage(matchRequirements(second));
  assert.deepEqual([result.covered, result.totalRequired, result.percent], [2, 3, 67]);
  assert.equal(result.requiredGaps.length, 1);
  assert.match(result.requiredGaps[0].text, /실시간 운영체제/u);
  const questions = activeQuestions(second);
  assert.equal(questions.length, 2);
  assert.match(questions[0].title, /동료/u);
  assert.match(questions[1].title, /중복 전송/u);
  assert.equal(second.application.tracker.score, "3.7/5");
  assert.equal(first.facts.length, 0);
});

test("an imported tracker does not imply a submission date, a source fact, or a submission snapshot", () => {
  const { added, session } = prepareTrackerImport(current, [row, second]);
  assert.equal(current.projects.length, 0);
  assert.equal(session.selected, 0);
  assert.equal(session.version, 2);
  assert.equal(added.length, 2);
  const [copy] = readWorkspaceArchive(createWorkspaceArchive(added)).projects;
  assert.equal(copy.page, "applications");
  assert.equal(copy.workspace.application.status, "submitted");
  assert.equal(copy.workspace.application.submittedOn, "");
  assert.deepEqual(copy.workspace.application.tracker, row.tracker);
  assert.deepEqual(copy.workspace.application.snapshots, []);
  assert.deepEqual(copy.workspace.facts, []);
  assert.equal(copy.workspace.research, undefined);
});

test("existing projects and repeated rows are identified before preview and checked again at save", () => {
  const { session } = prepareTrackerImport(current, [row]);
  const original = structuredClone(session);
  const byUrl = { ...row, role: "다른 직무" };
  const byName = { ...row, tracker: { ...row.tracker, url: "" } };
  const choices = markTrackerDuplicates(session.projects.map(p => p.workspace), [byUrl, byName, second, second]);
  assert.deepEqual(choices.map(item => item.duplicate), ["existing", "existing", "", "file"]);
  const posting = { company: "다른회사", role: "개발", research: { jobPosting: { source: row.tracker.url } } };
  assert.equal(markTrackerDuplicates([posting], [row])[0].duplicate, "existing");
  assert.throws(() => prepareTrackerImport(session, [second, byUrl]), /중복/);
  assert.throws(() => prepareTrackerImport(current, [second, second]), /중복/);
  assert.throws(() => prepareTrackerImport(current, []), /선택/);
  assert.throws(() => prepareTrackerImport({ ...session, projects: Array(128).fill(session.projects[0]) }, [second]), /128/);
  assert.deepEqual(session, original);
});

test("profile copy is opt-in and private tracker metadata never appears in the submitted document", () => {
  const original = createWorkspace({ company: "원본", role: "기획" });
  setResumeProfile(original, { name: "가상 지원자" });
  confirmFact(original, addFact(original, { text: "상품 운영을 맡았습니다.", source: "경력 기록" }).id);
  const baseProfile = baseProfileFromWorkspace(original);
  const input = { ...current, baseProfile };
  assert.equal(prepareTrackerImport(input, [row]).added[0].workspace.resume, undefined);
  const { added } = prepareTrackerImport(input, [row], baseProfile);
  const { workspace } = added[0];
  assert.equal(workspace.facts.length, 1);
  assert.notEqual(original.facts[0].id, workspace.facts[0].id);
  const submitted = recordSubmission(workspace);
  assert.equal(submitted.tracker.number, row.tracker.number);
  assert.ok(!JSON.stringify(submitted.snapshots).includes(row.tracker.url));
  assert.throws(() => setApplicationState(workspace, { ...submitted, tracker: { ...row.tracker, url: "javascript:alert(1)" } }));
});
