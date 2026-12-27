// Use the packaged domain to construct a synthetic posting. Exercise changes
// through the actual WebView2 controls, then inspect the closed session on disk.
import assert from "node:assert/strict";

const employer = "가상직무연구소";
const role = "AI/데이터";
const accepted = "SQL로 주문 내역을 분석하고 원장 합계를 검증했습니다.";
const edited = "편집 중인 분석 결과입니다.";

export function roleFixture(domain, research) {
  const workspace = domain.createWorkspace({ company: employer, role: "공채" });
  const posting = {
    source: "", title: "공채", organization: employer, deadline: "",
    text: [
      "공통 지원 문항", "- 지원 동기를 작성해 주세요. (600자 이내)",
      "모집분야: AI/데이터", "자격요건", "- SQL 활용 경험", "지원 문항", "- 분석 경험을 기술하세요. (500자 이내)",
      "모집분야: 영업지원", "자격요건", "- 보험 영업 경험", "지원 문항", "- 영업 경험을 기술하세요. (500자 이내)",
    ].join("\n"),
  };
  domain.applyRoleChange(workspace, domain.planRoleChange(workspace, research.selectJobPostingRole(posting, 0)));
  const fact = domain.addFact(workspace, { text: accepted, source: "가상 분석 기록" });
  domain.confirmFact(workspace, fact.id);
  const question = domain.activeQuestions(workspace).find(q => q.title.includes("분석"));
  const revision = domain.saveRevision(workspace, question.id, { text: accepted, factIds: [fact.id], baseRevisionId: null });
  domain.approveRevision(workspace, question.id, revision.id);
  domain.saveRevision(workspace, question.id, { text: edited, factIds: [fact.id], baseRevisionId: revision.id });
  const [required] = research.parseJobDescription(workspace.research.jdText).requirements;
  const link = { text: required.text, priority: required.priority, factId: fact.id };
  domain.setResearch(workspace, { ...workspace.research, requirementLinks: [link] });
  return { workspace, drafts: [], page: "writer", activeId: question.id };
}

export async function switchRoles(page) {
  await page.keyboard.press("Control+k");
  const query = page.locator("#command-query");
  await query.fill(employer);
  await query.press("Enter");
  for (const [index, title] of [["1", "영업지원"], ["0", role]]) {
    await page.locator('[data-nav="research"]').click();
    await page.locator('[aria-controls="research-tool-source"][aria-expanded="false"]').click();
    await page.locator(".jd-source select").selectOption(index);
    await page.getByRole("button", { name: "공고 저장 · 요구사항 갱신" }).click();
    const confirm = page.locator("#role-change-confirm");
    assert.equal(await confirm.textContent(), "직무 변경 적용");
    await confirm.click();
    await confirm.waitFor({ state: "hidden" });
    await page.locator('[data-action="to-export"]').click();
    const heading = await page.locator(".export-overview h2").textContent();
    assert.ok(heading.includes(employer) && heading.includes(title));
    const outputs = page.locator(".printable .plain-output");
    assert.deepEqual(await outputs.allTextContents(), index === "1" ? [] : [accepted]);
  }
  await page.locator('[data-action="submission-review"]').click();
  const review = page.locator("[data-submission-review]");
  const preview = await review.textContent();
  assert.ok(preview.includes("미작성") && preview.includes("다른 직무"));
  assert.ok(preview.includes(edited) && preview.includes(accepted));
  const submit = review.locator('[type="submit"]');
  assert.ok(await submit.isDisabled());
  await review.locator('[name="confirmAnswerScope"]').check();
  assert.ok(await submit.isEnabled());
  await page.keyboard.press("Escape");
}

export function checkRoleSession(domain, project, original) {
  const restored = domain.restoreWorkspace(project.workspace);
  assert.equal(restored.role, role);
  const question = domain.activeQuestions(restored).find(q => q.id === original.activeId);
  const first = original.workspace.questions.find(q => q.id === original.activeId);
  assert.deepEqual(question.revisions, first.revisions);
  assert.equal(question.headRevisionId, first.headRevisionId);
  assert.equal(question.approvedRevisionId, first.approvedRevisionId);
  assert.deepEqual(restored.research.requirementLinks, original.workspace.research.requirementLinks);
  assert.equal(restored.questions.length, 3);
  assert.ok(!restored.application?.snapshots?.length);
}
