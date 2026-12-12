// Exercise the installed WebView2 runtime and an unpacked release's own API and Poppler.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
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
const fixture = await readFile(new URL("./pdf-diagnostics.hurl", import.meta.url), "utf8");
const { filename, contentBase64 } = JSON.parse(fixture.split(/\r?\n/u).find(line => line.startsWith("{")));
const buffer = Buffer.from(contentBase64, "base64");
const fingerprint = { name: filename, size: buffer.length, sha256: createHash("sha256").update(buffer).digest("hex") };
const company = `검수용 회사 ${randomUUID().slice(0, 8)}`;
const summary = "Evidence: 54 test cases.";

async function seed(file) {
  const workspace = domain.createWorkspace({ company, role: "검수 담당자" });
  domain.setResumeProfile(workspace, { name: "가상 지원자", summary });
  await writeFile(file, JSON.stringify({
    format: "careerproof-desktop-session", version: 1, selected: 0,
    projects: [{ workspace, drafts: [], activeId: null, page: "export" }],
  }));
}

async function checkSnapshot(file) {
  const raw = await readFile(file, "utf8");
  const { projects } = JSON.parse(raw);
  assert.equal(projects.length, 1);
  const { workspace } = projects[0];
  assert.equal(workspace.company, company);
  assert.equal(workspace.application.snapshots.length, 1);
  const [snapshot] = workspace.application.snapshots;
  assert.deepEqual(snapshot.pdf, fingerprint);
  assert.equal(snapshot.resume.summary, summary);
  assert.ok(!raw.includes(contentBase64) && !raw.includes("Evidence: 12 test cases."));
}

async function checkComparison(page) {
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
        return await chromium.connectOverCDP(endpoint, { timeout: 30_000 });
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
  await checkSnapshot(file);
  console.log("PASS Windows WebView2 PDF comparison, submission fingerprint, shutdown and relaunch");
} finally {
  // The WebView2 processes may hold profile files briefly after the WinForms host exits.
  await rm(data, { recursive: true, force: true, maxRetries: 12, retryDelay: 250 });
}
