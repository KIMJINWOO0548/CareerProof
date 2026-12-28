// Exercise WebView2 and the unpacked release's own API, Poppler and MCP bridge.
import { checkRoleSession, roleFixture, switchRoles } from "./verify-role-switch.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

if (process.platform !== "win32" || process.argv.length !== 3) {
  throw new Error("On Windows, run node scripts/verify-desktop.mjs <package-folder>");
}
const { chromium } = createRequire(import.meta.url)("playwright");
const folder = resolve(process.argv[2]);
const python = join(folder, "runtime/python/python.exe");
const launcher = fileURLToPath(new URL("./verify-desktop.py", import.meta.url));
const domain = await import(pathToFileURL(join(folder, "app/frontend/workspace.js")));
const research = await import(pathToFileURL(join(folder, "app/frontend/research.js")));
const fixture = await readFile(new URL("./pdf-diagnostics.hurl", import.meta.url), "utf8");
const { filename, contentBase64 } = JSON.parse(fixture.split(/\r?\n/u).find(line => line.startsWith("{")));
const buffer = Buffer.from(contentBase64, "base64");
const fingerprint = { name: filename, size: buffer.length, sha256: createHash("sha256").update(buffer).digest("hex") };
const company = `검수용 회사 ${randomUUID().slice(0, 8)}`;
const summary = "Evidence: 54 test cases.";
const originalDraft = "기존 초안입니다.";
const evidence = `${company}에서 주문 12건을 처리했습니다.`;

const roleProject = roleFixture(domain, research);

async function seed(file) {
  const workspace = domain.createWorkspace({ company, role: "검수 담당자" });
  domain.setResumeProfile(workspace, { name: "가상 지원자", summary });
  await writeFile(file, JSON.stringify({
    format: "careerproof-desktop-session", version: 1, selected: 0,
    projects: [{ workspace, drafts: [], activeId: null, page: "export" }, roleProject],
  }));
}

async function checkSnapshot(file, reopened = false) {
  const raw = await readFile(file, "utf8");
  const { projects } = JSON.parse(raw);
  assert.equal(projects.length, reopened ? 3 : 2);
  if (reopened) {
    checkRoleSession(domain, projects[1], roleProject);
    const imported = domain.restoreWorkspace(projects[2].workspace);
    assert.equal(imported.application.tracker.status, "Applied");
    assert.equal(imported.application.tracker.date, "2024-06-15");
    assert.equal(imported.application.submittedOn, "2024-06-17");
    assert.equal(imported.application.nextAction.type, "followup");
    assert.equal(imported.facts.length, 1);
    assert.equal(imported.facts[0].verified, false);
    assert.ok(!raw.includes("PRIVATE_NOTE") && !raw.includes("private@example.org"));
    assert.equal(projects[0].workspace.facts.length, 0);
  }
  const { workspace } = projects[0];
  assert.equal(workspace.company, company);
  assert.equal(workspace.application.snapshots.length, 1);
  const [snapshot] = workspace.application.snapshots;
  assert.deepEqual(snapshot.pdf, fingerprint);
  assert.equal(snapshot.resume.summary, summary);
  assert.ok(!raw.includes(contentBase64) && !raw.includes("Evidence: 12 test cases."));
}

async function checkStep(page, name, action) {
  const steps = page.locator("#application-steps");
  assert.equal(await steps.locator("button").count(), 4);
  assert.equal(await steps.locator('[aria-current="step"]').getAttribute("data-step"), name);
  const primary = page.locator(".app-shell .btn.primary:visible");
  assert.equal(await primary.count(), 1);
  assert.equal((await primary.innerText()).trim(), action);
}

async function checkComparison(page) {
  await checkStep(page, "export", "제출 전 확인");
  await page.locator('[data-step="facts"]').click();
  await checkStep(page, "facts", "자료 가져오기");
  await page.locator('[data-step="research"]').click();
  await checkStep(page, "research", "공고 저장 · 요구사항 갱신");
  await page.locator('[data-step="committee"]').click();
  await checkStep(page, "committee", "문항 작성으로");
  await page.locator('[data-nav="resume"]').click();
  await checkStep(page, "facts", "이력서 정보 저장");
  const field = page.locator('[data-resume-person] [data-resume-field="summary"]');
  const mark = page.locator(".resume-live-pages mark");
  await field.fill(summary + " 추가 문장");
  await mark.first().waitFor();
  assert.equal((await mark.allTextContents()).join("").trim(), "추가 문장");
  const paper = await page.locator(".resume-live-paper").first().boundingBox();
  assert.ok(paper.width > 0 && Math.abs(paper.width - paper.height * 210 / 297) < 1);
  await field.fill(summary);
  await mark.first().waitFor({ state: "detached" });
  await page.locator('[data-step="export"]').click();
  console.log("Checking PDF against the saved application");
  await page.getByRole("button", { name: "제출 전 확인", exact: true }).click();
  const review = page.locator("[data-submission-review]");
  const compare = review.locator("[data-compare-pdf]");
  const feedback = review.locator("[data-pdf-feedback]");
  const report = review.locator("[data-pdf-report]");
  await review.locator("[name=pdf]").setInputFiles({ name: filename, mimeType: "application/pdf", buffer });
  const [response] = await Promise.all([
    page.waitForResponse(reply => reply.url().endsWith("/api/extract")),
    compare.click(),
  ]);
  assert.equal(response.status(), 200);
  await report.getByText(/\b54\b/u).first().waitFor();
  await report.getByText(/\b12\b/u).first().waitFor();
  assert.match(await feedback.textContent(), /\b2\s*쪽/u);
  await review.getByRole("button", { name: "제출 완료 기록", exact: true }).click();
  await review.waitFor({ state: "hidden" });
}

async function checkReopened(page) {
  console.log("Checking the saved fingerprint in the reopened application");
  await page.locator('[data-nav="applications"]').click();
  const snapshot = page.locator(".application-snapshot").filter({ has: page.locator("[data-snapshot-pdf]") });
  await snapshot.locator(":scope > summary").click();
  await snapshot.getByText("제출 PDF 지문 확인", { exact: true }).click();
  await snapshot.getByText(fingerprint.sha256).waitFor();
  await checkCareerOps(page);
  await switchRoles(page);
}

async function checkCareerOps(page) {
  const markdown = (name, content) => ({ name, mimeType: "text/markdown", buffer: Buffer.from(content) });
  const tracker = [
    "| # | Date | Company | Role | Score | Status | PDF | Report | Notes |",
    "|---|---|---|---|---|---|---|---|---|",
    `| 12 | 2024-06-14 | ${company} | 검수 담당자 | 3.9/5 | Interview | ❌ | — | — |`,
    "| 13 | 2024-06-15 | 가상모빌리티 | 서비스 개발 | 4.2/5 | Applied | ✅ | — | PRIVATE_NOTE |",
    "| 14 | 2024-06-16 | 가상정밀 | 품질 관리 | 4.0/5 | Evaluated | ❌ | — | — |",
    "| 15 | 2024-06-17 | 미정 | 검수 | — | Unmapped | ❌ | — | — |",
  ].join("\n");
  await page.locator('[data-action="import-tracker"]').click();
  await page.locator("[data-tracker-file]").setInputFiles(markdown("applications.md", tracker));
  await page.locator("[data-tracker-active]").click();
  assert.equal(await page.locator('[name="tracker-row"]:disabled').count(), 1);
  assert.equal(await page.locator('[name="tracker-row"]:checked').count(), 1);
  assert.equal(await page.locator("[data-tracker-skipped] li").count(), 1);
  await page.locator("[data-tracker-apply]").click();
  await page.locator(".tracker-origin").filter({ hasText: "4.2/5" }).waitFor();
  assert.equal(await page.locator("#application-status").inputValue(), "submitted");
  assert.equal(await page.locator('[name="submittedOn"]').inputValue(), "");
  await page.locator('[name="submittedOn"]').fill("2024-06-17");
  await page.locator('.application-form [type="submit"]').click();
  await page.locator('[data-new-next-action]').click();
  await page.locator('[name="actionType"]').selectOption("followup");
  await page.locator('[name="actionTitle"]').fill("답신 여부 확인");
  await page.locator('[name="actionDate"]').fill("2024-06-24");
  await page.locator('.application-action-form [type="submit"]').click();
  await page.locator("[data-export-next-action]").waitFor();

  await page.locator('[data-nav="facts"]').click();
  await page.locator("[data-open-import]").click();
  const cv = [
    "# CV", "**Email:** private@example.org", "## Work Experience", "### 가상상사 -- 서울", "**개발자**",
    "2022 -- Present", "- 배포 로그 12건을 검증했습니다.", "- 지연을 80ms로 줄였습니다.",
  ].join("\n");
  await page.locator('[data-markdown] input[name="markdown"]').setInputFiles(markdown("cv.md", cv));
  await page.locator('[data-markdown] button[type="submit"]').click();
  const boxes = page.locator(".facts-import-candidates li input");
  await boxes.first().waitFor();
  assert.equal(await boxes.count(), 2);
  assert.equal(await page.locator(".facts-import-candidates input:checked").count(), 0);
  await boxes.first().check();
  await page.locator("[data-add-import]").click();
  await page.locator('.facts-indicator[data-verified="false"]').waitFor();

  // A project without a question must still be reachable by keyboard.
  await page.keyboard.press("Control+k");
  const query = page.locator("#command-query");
  await query.fill("검수 담당자");
  await query.press("Enter");
  await page.locator('[data-nav="applications"]').click();
  await page.locator(".application-heading h2").filter({ hasText: company }).waitFor();
  assert.equal(await page.locator(".tracker-origin").count(), 0);
}

async function seedWriter(file) {
  const workspace = domain.createWorkspace({ company, role: "업무 자동화" });
  const question = domain.addQuestion(workspace, { title: "자동화 경험을 기술하세요.", limit: 50, kind: "self_intro" });
  const fact = domain.addFact(workspace, { text: evidence, source: "가상 주문 기록" });
  domain.confirmFact(workspace, fact.id);
  domain.saveRevision(workspace, question.id, { text: originalDraft, factIds: [fact.id], baseRevisionId: null });
  await writeFile(file, JSON.stringify({
    format: "careerproof-desktop-session", version: 1, selected: 0,
    projects: [{ workspace, drafts: [], activeId: question.id, page: "studio",
      studioStep: 4, studioReviewed: true, lastEditedAt: new Date().toISOString() }],
  }));
}

function callTool(port, code, name, args = {}) {
  const request = (method, params, id) => JSON.stringify({ jsonrpc: "2.0", id, method, params });
  const input = [
    request("initialize", {
      protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "desktop-smoke", version: "1" },
    }, 1),
    request("notifications/initialized", {}),
    request("tools/call", { name, arguments: { code, ...args } }, 2),
    "",
  ].join("\n");
  const script = join(folder, "app/scripts/careerproof_mcp.py");
  const proc = spawnSync(python, ["-B", script, "--port", port], {
    input, encoding: "utf8", windowsHide: true, timeout: 30_000,
  });
  if (proc.error) throw proc.error;
  assert.equal(proc.status, 0, proc.stderr);
  const reply = JSON.parse(proc.stdout.trim().split("\n").at(-1));
  assert.equal(reply.id, 2);
  assert.equal(reply.result?.isError, false, `${name} failed: ${reply.result?.content[0]?.text ?? reply.error?.message}`);
  return reply.result.structuredContent ?? JSON.parse(reply.result.content[0].text);
}

async function checkWelcome(page) {
  const recent = page.locator("[data-recent-project]");
  assert.equal(await recent.count(), 1);
  assert.equal(await recent.locator(".study-stage").textContent(), "심사 완료");
  assert.ok(await recent.locator("time").getAttribute("datetime"));
  const form = page.locator(".study-entry [data-quick-start-form]");
  const submit = form.locator("button[type=submit]");
  const url = form.locator("[name=posting]");
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  try {
    for (const [width, height] of [[900, 700], [360, 640], [320, 568]]) {
      await page.setViewportSize({ width, height });
      const layout = await submit.evaluate(async button => {
        await document.fonts.ready;
        const stage = button.closest("#stage");
        const start = stage.querySelector(".study-start").getBoundingClientRect();
        const library = stage.querySelector(".study-library").getBoundingClientRect();
        const box = button.getBoundingClientRect();
        return {
          stacked: library.top >= start.bottom,
          overflow: stage.scrollWidth - stage.clientWidth,
          scrollTop: stage.scrollTop, top: box.top, bottom: box.bottom, height: box.height,
          inputHeight: stage.querySelector("[name=posting]").getBoundingClientRect().height,
          visibleBottom: Math.min(innerHeight, stage.getBoundingClientRect().bottom),
        };
      });
      if (process.env.CAREERPROOF_TEST_SHOTS)
        await page.screenshot({ path: join(process.env.CAREERPROOF_TEST_SHOTS, `welcome-${width}.png`) });
      assert.ok(layout.height === 52 && layout.inputHeight === 56 && layout.stacked &&
        !layout.overflow && !layout.scrollTop && layout.top >= 0 &&
        layout.bottom <= layout.visibleBottom, `Welcome at ${width}x${height}: ${JSON.stringify(layout)}`);
    }
  } finally {
    await page.setViewportSize(viewport);
  }

  await submit.click();
  assert.ok(await url.evaluate(input => document.activeElement === input));
  assert.ok(await form.locator("#posting-note").isVisible());
  assert.match(await form.locator("#posting-note").textContent(), /URL|링크|주소/u);
  const fallback = form.locator("[data-quick-start-fallback]");
  assert.ok(await fallback.isHidden());

  const drop = name => form.locator(".resume-picker").evaluate((target, { name, content }) => {
    const dataTransfer = new DataTransfer();
    const pdf = name.endsWith(".pdf");
    const bytes = pdf ? Uint8Array.from(atob(content), c => c.charCodeAt(0)) : "text";
    dataTransfer.items.add(new File([bytes], name, { type: pdf ? "application/pdf" : "text/plain" }));
    for (const type of ["dragenter", "dragover", "drop"]) {
      const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer });
      target.dispatchEvent(event);
      if (!event.defaultPrevented) throw new Error(`Unprotected file ${type}`);
    }
  }, { name, content: contentBase64 });
  const resume = form.locator("[name=resume]");
  const fileError = form.locator("[data-file-error]");
  assert.ok(await url.evaluate(input => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["not a resume"], "other.txt"));
    return !input.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
  }), "An unrelated file drop must not replace the app or populate a different input");
  await drop("지원서-010-1234-5678.pdf");
  assert.match(await form.locator("[data-selected-file]").textContent(), /전화번호/u);
  assert.match(await form.locator("[data-file-detail]").textContent(), /\d (?:B|KiB|MiB)$/u);
  await drop("지원서.txt");
  assert.ok(await fileError.isVisible());
  assert.match(await fileError.textContent(), /PDF/u);
  assert.equal(await resume.evaluate(input => input.files[0]?.size), buffer.length);
  await form.locator("[data-remove-resume]").click();
  assert.equal(await resume.evaluate(input => input.files.length), 0);
  assert.ok(await fileError.isHidden());

  await page.route(new URL("/api/job-posting", page.url()).href,
    route => route.fulfill({ status: 400, json: { error: "invalid_posting" } }), { times: 1 });
  await url.fill("https://careers.example.invalid/test");
  await form.locator("[data-url-progress]").waitFor();
  await fallback.waitFor();
  assert.ok(await fallback.locator("[name=manualCompany]").evaluate(input => document.activeElement === input));
  assert.match(await fallback.locator("[data-posting-reason]").textContent(), /공고/u);
  assert.ok(await page.locator(".study-entry [data-quick-start-status]").isHidden());
  await url.fill("");
  await url.press("Tab");
  assert.ok(await form.locator("[data-enter-posting]").evaluate(button => document.activeElement === button));
  await page.keyboard.press("Tab");
  assert.ok(await resume.evaluate(input => document.activeElement === input));
  await page.keyboard.press("Tab");
  assert.ok(await submit.evaluate(button => document.activeElement === button));
  await page.keyboard.press("Tab");
  assert.ok(await recent.evaluate(button => document.activeElement === button));
  await page.keyboard.press("Enter");
  console.log("PASS WebView2 welcome layout, empty URL, PDF drop and manual fallback focus");
}

async function checkWriter(page) {
  await page.locator('[data-phase="4"][aria-current="step"]').waitFor();
  const score = page.locator(".review-score");
  await score.getByText(/요건 미확인 — 점수 산정 제외/u).waitFor();
  assert.equal(await score.locator('progress[aria-label="직무 적합성"]').count(), 0);
  if (process.env.CAREERPROOF_TEST_SHOTS)
    await page.screenshot({ path: join(process.env.CAREERPROOF_TEST_SHOTS, "unknown-fit.png") });
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  for (const width of [320, 390, 680]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(await page.locator("#stage").evaluate(stage => {
      const boxes = [...stage.querySelectorAll("[data-phase]")].map(el => el.getBoundingClientRect());
      return stage.scrollWidth <= stage.clientWidth && boxes.length === 5 &&
        boxes.every(b => b.width >= 44 && b.height >= 44 && b.left >= 0 && b.right <= innerWidth && b.top === boxes[0].top);
    }), `Five steps should fit at ${width}px`);
  }
  await page.setViewportSize(viewport);
  await page.locator('[data-phase="3"]').click();
  await page.locator("[data-advanced]").click();
  console.log("PASS WebView2 excluded fit and five accessible steps at 320, 390 and 680px");
  const answer = page.locator("#answer");
  await checkStep(page, "committee", "확정 검토");
  const unsupported = "주문 83건을 처리했습니다.";
  await answer.fill(unsupported);
  await checkStep(page, "committee", "편집본 저장");
  await page.locator("[data-evidence-next]").press("Enter");
  const reason = page.locator("#writer-evidence-note [data-evidence-reason]");
  await reason.waitFor();
  assert.match(await reason.textContent(), /83건/u);
  await page.keyboard.press("Escape");
  assert.equal(await reason.isVisible(), false);
  assert.equal(await answer.inputValue(), unsupported);
  await answer.fill(originalDraft);
  const focusMode = page.locator("[data-focus-writing]");
  await focusMode.click();
  assert.equal(await page.locator(".writer-inspector").isVisible(), false);
  assert.equal(await answer.inputValue(), originalDraft);
  await page.keyboard.press("Escape");
  await page.locator(".writer-inspector").waitFor();
  assert.equal(await focusMode.getAttribute("aria-pressed"), "false");
  await page.locator("[data-open-evidence]").click();
  await page.locator("[data-fact]:checked").waitFor();
  assert.equal(await answer.inputValue(), originalDraft);
  console.log("Checking masked facts and draft proposals through the bundled MCP bridge");
  const connect = page.locator('[data-action="personal-agent"]');
  const tools = page.locator("details").filter({ has: connect }).last();
  if (!await tools.evaluate(el => el.open)) await tools.locator("summary").first().click();
  await connect.click();
  const pane = page.locator("[data-agent-view]");
  await pane.locator("[data-redact]").fill(company);
  await pane.locator("[data-prepare]").click();
  const field = pane.locator("[data-code]");
  await field.waitFor();
  const code = await field.inputValue();
  assert.ok(code);
  const port = new URL(page.url()).port;
  const { context } = callTool(port, code, "read_writing_task");
  assert.ok(!JSON.stringify(context).includes(company));
  assert.equal(context.charLimit, 50);
  assert.equal(context.facts.length, 1);
  const [fact] = context.facts;
  const draft = { text: fact.text, factIds: [fact.id] };
  const invalid = callTool(port, code, "check_draft", {
    ...draft, text: fact.text.replace("12건", "12%") + "가".repeat(51),
  });
  assert.ok(invalid.overBy > 0 && invalid.hasMasks);
  assert.equal(invalid.unsupportedNumber, "12%");
  const corrected = callTool(port, code, "check_draft", draft);
  assert.equal(corrected.unsupportedNumber, null);
  assert.equal(corrected.overBy, 0);
  await pane.locator("[data-check]").click();
  await pane.getByText(/아직 초안이 도착하지 않았습니다/u).waitFor();
  assert.equal(await page.locator("#answer").inputValue(), originalDraft);
  assert.equal(callTool(port, code, "submit_draft", draft).status, "received");
  const proposal = page.locator(".model-offer .diff.after p");
  await proposal.waitFor();
  assert.equal(await proposal.textContent(), evidence);
  assert.equal(await page.locator("#answer").inputValue(), originalDraft);
  await checkStudio(page);
}

async function checkStudio(page) {
  console.log("Checking posting to review with a local fixture and a separate project");
  const posting = {
    source: "https://www.wanted.co.kr/wd/12345", organization: "가상검수개발", title: "백엔드 개발자", deadline: "",
    text: "자격요건\n- SQL 개발 경험\n우대사항\n- Redis 사용 경험\n지원 문항\n1. SQL 경험을 기술해 주세요. (500자 이내)",
  };
  await page.route("**/api/job-posting", async route => {
    await wait(160);
    await route.fulfill({ status: 400, json: { error: "invalid_posting" } });
  }, { times: 1 });
  await page.locator(".project-tree-new").click();
  const start = page.locator("#review [data-project-onboarding]");
  await page.locator("#review details:has(> [data-project-onboarding]) > summary").click();
  await start.locator("[name=posting]").fill("https://careers.example.invalid/test");
  await start.locator("[data-url-progress]").waitFor();
  await start.locator("[name=manualCompany]").waitFor();
  assert.equal(await start.locator("[name=posting]").inputValue(), "https://careers.example.invalid/test");
  await page.route("**/api/job-posting", route => route.fulfill({ json: posting }), { times: 1 });
  await start.locator("[data-enter-posting]").click();
  await start.getByText("SQL 경험을 기술해 주세요. · 500자", { exact: true }).waitFor();
  await start.locator("[data-quick-start-open]").click();

  const manual = page.locator(".xp-view [data-manual]");
  const fact = "SQL 조회 기능을 구현했습니다. 회귀 테스트 12건을 수행했습니다.";
  const source = "합성 검수 기록 1쪽";
  const local = callTool(new URL(page.url()).port, undefined, "generate_draft", {
    question: "SQL 경험을 기술해 주세요.", limit: 500, selectedIds: ["sql"],
    facts: [{ id: "sql", text: fact, verified: true }, { id: "unused", text: "Redis 83건", verified: true }],
  });
  assert.equal(local.text, fact);
  assert.deepEqual(local.sentences.map(part => part.factIds), [["sql"], ["sql"]]);
  async function verifyExperience(text, record) {
    if (!await manual.evaluate(el => el.open)) await manual.locator("summary").click();
    await manual.locator("[name=text]").fill(text);
    await manual.locator("[name=source]").fill(record);
    await manual.locator("button[type=submit]").click();
    const card = page.locator("[data-experience]").filter({ hasText: record });
    const use = card.locator("[data-use-experience]");
    assert.ok(await use.isDisabled());
    await card.locator("[name=reviewed]").check();
    await card.locator(".xp-actions button[type=submit]").click();
    assert.ok(!await use.isChecked());
    return use;
  }
  await verifyExperience("Redis 캐시 오류 83건을 분석했습니다.", "합성 검수 기록 2쪽");
  const use = await verifyExperience(fact, source);
  await use.check();
  await page.locator("[data-compose]").click();

  const editor = page.locator(".proof-editor");
  const answer = editor.locator("textarea");
  assert.equal(await answer.inputValue(), "");
  await editor.locator("[data-create]").click();
  const claims = editor.locator("[data-claim].linked");
  await editor.locator("[data-toggle-claims]:not([hidden])").waitFor();
  assert.equal(await claims.count(), 0);
  await editor.locator("[data-toggle-claims]").click();
  await claims.nth(1).waitFor();
  assert.equal(await answer.inputValue(), fact);
  await claims.first().click();
  await editor.locator(".proof-pop").getByText(source, { exact: true }).waitFor();
  await editor.locator('[data-rewrite="short"]').click();
  const revised = await answer.inputValue();
  assert.ok(revised.length < fact.length && revised.endsWith("회귀 테스트 12건을 수행했습니다."));
  assert.equal(await claims.count(), 2);
  await editor.locator("details > summary").click();
  const comparison = editor.locator(".proof-compare");
  await comparison.waitFor();
  assert.deepEqual(await comparison.locator("p").allTextContents(), [fact, revised]);
  assert.equal(await comparison.locator("mark").count(), 2);
  await page.locator('[data-phase="4"]').click();
  await page.locator(".proof-report").waitFor();
  assert.equal(await page.locator(".review-persona").count(), 4);
  const snapshot = async name => {
    if (process.env.CAREERPROOF_TEST_SHOTS) {
      await page.screenshot({ path: join(process.env.CAREERPROOF_TEST_SHOTS, name + ".png") });
    }
  };
  await snapshot("review");
  await page.locator('[data-phase="3"]').click();
  await answer.fill(revised.replace("12건", "91건"));
  await editor.locator(".missing").filter({ hasText: /수치/u }).waitFor({ timeout: 300 });
  assert.equal(await claims.count(), 0);
  await answer.press("Tab");
  await editor.locator(".missing").click();
  await editor.locator(".proof-pop").getByText(/수치/u).waitFor();
  assert.ok(await editor.locator("[data-sign]").isDisabled());
  await snapshot("warning");
  await page.locator('[data-phase="4"]').click();
  await page.locator(".review-risk.has-risk").waitFor();
  const fix = page.locator('[data-review-fix="3"]');
  await fix.click();
  await page.locator("[data-review-cancel]").click();
  await page.locator(".review-risk [data-review-jump]").first().click();
  assert.match(await answer.inputValue(), /91건/u);
  await editor.locator(".missing[aria-expanded=true]").waitFor();
  await page.locator('[data-phase="4"]').click();
  await fix.click();
  await page.locator("[data-review-approve]").click();
  await page.locator(".review-risk:not(.has-risk)").waitFor();
  await page.locator('[data-phase="3"]').click();
  assert.equal(await answer.inputValue(), revised, "approval must replace only the unsupported sentence");
  await editor.locator("[data-sign]").click();
  await page.locator('[data-phase="5"]').click();
  await page.locator("[data-interview-mode]").selectOption("followup");
  await page.locator("[data-practice-answer]").fill("회귀 테스트 91건을 단독으로 진행했습니다.");
  await page.locator("[data-evaluate]").click();
  assert.match(await page.locator("[data-assessment]").innerText(), /12건/u);
  await page.locator("[data-interview-mode]").selectOption("english");
  assert.equal(await page.locator("[data-speak]").count(), 3);
  await snapshot("interview");
  await page.locator('[data-tab-step="6"]').click();
  const brief = page.locator(".proof-company");
  assert.match(await brief.textContent(), /Redis/u);
  assert.doesNotMatch(await brief.textContent(), /83건/u);
  await page.locator('[data-action="to-export"]').click();
  const marks = page.locator("[data-proof-marks]");
  assert.ok(!await marks.isChecked());
  await page.locator('[data-check="evidence"][data-status="pass"]').waitFor();
  const plain = page.locator(".plain-output");
  const submission = await plain.innerText();
  assert.match(submission, /12건/u);
  assert.doesNotMatch(submission, /근거|91건/u);
  await marks.check();
  await plain.locator(".proof-supported").first().waitFor();
  await marks.uncheck();
  assert.equal(await plain.innerText(), submission);
  await snapshot("submission");
  await page.locator('[data-nav="studio"]').click();
  await page.locator('[data-phase="3"]').click();
  await checkStudioProposals(page, editor, answer, revised);
  await answer.fill(`${revised} 종료 직전 편집`);
  assert.ok(await answer.evaluate(el => el === document.activeElement));
  console.log("PASS Windows WebView2 approval, interview, company brief and submission checklist");
}

async function checkStudioProposals(page, editor, answer, original) {
  const settings = page.locator("[data-provider]");
  const endpoint = "https://api.openai.com/v1/chat/completions";
  let attempts = 0;
  await page.route(endpoint, async route => {
    const request = route.request();
    const headers = { "Access-Control-Allow-Origin": new URL(page.url()).origin,
      "Access-Control-Allow-Headers": "authorization,content-type", "Access-Control-Allow-Methods": "POST" };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    const payload = JSON.parse(request.postDataJSON().messages[1].content);
    assert.equal(payload.facts.length, 1);
    assert.doesNotMatch(request.postData(), /83건|memory-only/);
    assert.ok(!request.headers()["x-careerproof-desktop"]);
    attempts++;
    if (attempts === 4) {
      await wait(900);
      return route.abort().catch(() => {});
    }
    const text = attempts === 1 ? "회귀 테스트 929건을 수행했습니다." : "회귀 테스트 12건을 수행했습니다.";
    const content = attempts === 2 ? "일반 텍스트" :
      JSON.stringify({ sentences: [{ text, factIds: [payload.facts[0].id] }], warnings: [] });
    await route.fulfill({ headers, json: { choices: [{ finish_reason: "stop", message: { content } }] } });
  });
  await settings.locator("summary").click();
  await settings.locator("input").fill("memory-only");
  await settings.locator("[data-activate]").click();
  await editor.locator("[data-create]").click();
  const offer = editor.locator("[data-draft-offer]");
  await offer.locator(".offer-error").filter({ hasText: /수치/u }).waitFor();
  assert.ok(await offer.locator("[data-apply-offer]").isDisabled());
  assert.equal(await answer.inputValue(), original);
  await offer.locator("[data-retry]").click();
  await offer.getByText(/로컬 방식으로 전환/u).waitFor();
  assert.equal(await answer.inputValue(), original);
  await offer.locator("[data-retry]").click();
  await offer.getByText(/OpenAI 초안 제안/u).waitFor();
  assert.ok(await offer.locator("[data-apply-offer]").isEnabled());
  assert.equal(await answer.inputValue(), original);
  await offer.locator("[data-apply-offer]").click();
  const applied = "회귀 테스트 12건을 수행했습니다.";
  assert.equal(await answer.inputValue(), applied);
  assert.ok(await editor.locator("[data-sign]").isEnabled(), "accepting a proposal must not sign it");
  await editor.locator("[data-create]").click();
  await editor.locator("[data-generation-cancel]").evaluate(button => button.click());
  await editor.locator("[data-edit-note]").filter({ hasText: /취소/u }).waitFor();
  assert.equal(await answer.inputValue(), applied);
  await settings.locator("summary").click();
  await settings.locator("[data-forget]").click();
  console.log("PASS WebView2 BYOK warning, fallback, retry, explicit approval and cancellation");
}

async function attach(port, child) {
  const endpoint = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 120_000;
  let ready = false;
  while (Date.now() < deadline && child.exitCode === null) {
    try {
      // Avoid adding CDP startup work while WebView2 is still showing about:blank.
      const response = await fetch(`${endpoint}/json/list`, { signal: AbortSignal.timeout(3000) });
      const targets = await response.json();
      if (!ready) {
        ready = true;
        console.log("WebView2 ready, waiting for CareerProof navigation");
      }
      if (targets.some(target => target.url.startsWith("http://127.0.0.1:"))) {
        // Keep WebView2's font and download settings. Replacing the download
        // handler can remove a PDF just saved through the Windows print UI.
        return await chromium.connectOverCDP(endpoint, { noDefaults: true, timeout: 30_000 });
      }
    } catch (error) {
      if (error.cause?.code !== "ECONNREFUSED" && error.name !== "TimeoutError") throw error;
    }
    await wait(500);
  }
  throw new Error(ready ? "WebView2 started but CareerProof did not navigate to the local app"
    : "CareerProof did not start the WebView2 debugging endpoint");
}

async function run(data, scenario) {
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const { port } = listener.address();
  await new Promise(resolve => listener.close(resolve));
  const env = {
    ...process.env,
    CAREERPROOF_DATA_DIR: data,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
  };
  delete env.CAREERPROOF_PYTHON;
  delete env.WEBVIEW2_USER_DATA_FOLDER;
  const child = spawn(python, ["-B", launcher, folder, company], {
    env, windowsHide: true, stdio: ["pipe", "pipe", "inherit"],
  });
  await once(child, "spawn");
  const closed = once(child, "close");
  let browser;
  let passed = false;
  try {
    const [signal] = await Promise.race([once(child.stdout, "data"), closed]);
    assert.equal(signal?.toString().trim(), "ready", "WinForms did not report the expected company");
    browser = await attach(port, child);
    const deadline = Date.now() + 60_000;
    let page;
    while (browser.isConnected() && Date.now() < deadline) {
      page = browser.contexts().flatMap(context => context.pages()).find(tab => tab.url().startsWith("http://127.0.0.1:"));
      if (page) break;
      await wait(200);
    }
    assert.ok(page, "CareerProof did not open its local application");
    page.setDefaultTimeout(45_000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.waitForFunction(() => window.careerProofDesktop === true, null, { polling: 200 });
    await page.locator("summary.project-tree-folder").filter({ hasText: company }).waitFor({ state: "attached" });
    const recent = page.locator("[data-recent-project]").first();
    await recent.waitFor();
    assert.ok(await page.locator("#workspace-progress").isHidden());
    assert.ok((await recent.textContent()).trim().length > 0);
    if (process.env.CAREERPROOF_TEST_SHOTS && scenario === checkReopened)
      await page.screenshot({ path: join(process.env.CAREERPROOF_TEST_SHOTS, "recent.png") });
    if (scenario === checkWriter) await checkWelcome(page);
    else await recent.click();
    await scenario(page);
    assert.deepEqual(errors, []);
    passed = true;
  } finally {
    child.stdin.end(passed ? "close\n" : "");
    const [exitCode] = await closed;
    if (browser?.isConnected()) await browser.close();
    if (passed) assert.equal(exitCode, 0, "Normal Windows shutdown failed");
  }
}

const data = await mkdtemp(join(resolve(tmpdir()), "CareerProof-Smoke-"));
try {
  const file = join(data, "workspaces.json");
  await seed(file);
  await run(data, checkComparison);
  await checkSnapshot(file);
  console.log("Submission saved, relaunching CareerProof");
  // Windows releases a WebView2 user-data folder asynchronously after WM_CLOSE.
  await wait(4000);
  await run(data, checkReopened);
  await checkSnapshot(file, true);
  console.log("PASS Windows Career-Ops tracker, scheduling, Markdown facts project search and role-specific submissions");
  console.log("PASS Windows WebView2 PDF comparison, submission fingerprint, shutdown and relaunch");
  const writer = await mkdtemp(join(data, "CareerProof-Smoke-Writer-"));
  await seedWriter(join(writer, "workspaces.json"));
  await run(writer, checkWriter);
  const { projects } = JSON.parse(await readFile(join(writer, "workspaces.json"), "utf8"));
  const original = projects.find(record => record.workspace.company === company);
  assert.equal(original.workspace.questions[0].revisions.length, 1);
  assert.equal(original.workspace.questions[0].revisions[0].text, originalDraft);
  const project = projects.find(record => record.workspace.company === "가상검수개발");
  assert.equal(project.studioStep, 3);
  assert.equal(project.studioReviewed, undefined);
  assert.ok(Date.parse(project.lastEditedAt));
  const current = project.workspace.questions[0];
  assert.doesNotMatch(JSON.stringify(project), /memory-only|929건/u);
  const editing = project.drafts.find(d => d.questionId === current.id) ?? current.revisions.at(-1);
  assert.match(editing.text, /종료 직전 편집$/u);
  const approved = current.revisions.find(r => r.id === current.approvedRevisionId);
  assert.match(approved.text, /SQL/u);
  assert.doesNotMatch(approved.text, /종료 직전|91건|83건/u);
  console.log("PASS Windows MCP masking, draft checks, explicit submission and original draft preservation");
  console.log("PASS Windows WebView2 posting, verified selection, linked draft, sentence edits, comparison and review");
} finally {
  // The WebView2 processes may hold profile files briefly after the WinForms host exits.
  await rm(data, { recursive: true, force: true, maxRetries: 12, retryDelay: 250 });
}
