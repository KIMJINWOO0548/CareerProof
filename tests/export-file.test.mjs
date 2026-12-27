import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { saveJsonBackup, saveProjectArchive } from "../frontend/export-file.js";

test("a JSON backup is saved only when the desktop receipt matches the actual UTF-8 content", async t => {
  const text = JSON.stringify({ company: "주식회사 가상", action: "자료 준비" });
  let receipt;
  const host = desktop(t, true, ({ requestId }) => {
    host.dispatchEvent(new MessageEvent("message", { data: {
      type: "careerproof-project-archive-result", requestId, ...receipt,
    } }));
  });
  const save = () => saveJsonBackup("보관.json", text);
  receipt = { status: "saved", sha256: createHash("sha256").update(text).digest("hex") };
  assert.equal(await save(), "saved");
  receipt.sha256 = "a".repeat(64);
  await assert.rejects(save, /내용/);
  receipt = { status: "cancelled" };
  assert.equal(await save(), "cancelled");
  receipt = { status: "failed" };
  await assert.rejects(save, /저장/);
  globalThis.window.careerProofProjectArchive = false;
  assert.equal(await save(), "verify");
});

function desktop(t, archiveSupported, postMessage) {
  const previous = globalThis.window;
  const webview = Object.assign(new EventTarget(), { postMessage });
  globalThis.window = { careerProofDesktop: true, careerProofProjectArchive: archiveSupported, chrome: { webview } };
  t.after(() => {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  return webview;
}

test("archive save waits for the matching native write receipt", async t => {
  let request;
  const host = desktop(t, true, value => { request = value; });
  const pending = saveProjectArchive("작업.json", '{"format":"careerproof-workspace-archive"}');
  assert.equal(request.type, "careerproof-project-archive");
  assert.equal(request.file, "작업.json");
  const receipt = { type: "careerproof-project-archive-result", requestId: request.requestId, status: "saved", sha256: "a".repeat(64) };
  let settled = false;
  pending.then(() => { settled = true; });
  host.dispatchEvent(new MessageEvent("message", { data: { ...receipt, requestId: "other-request" } }));
  await Promise.resolve();
  assert.equal(settled, false);
  host.dispatchEvent(new MessageEvent("message", { data: receipt }));
  assert.deepEqual(await pending, { requestId: request.requestId, status: "saved", sha256: receipt.sha256 });
});

test("archive save propagates native cancellation and fails safely when the bridge throws", async t => {
  let request;
  const host = desktop(t, true, value => { request = value; });
  const pending = saveProjectArchive("작업.json", "{}");
  host.dispatchEvent(new MessageEvent("message", { data: {
    type: "careerproof-project-archive-result", requestId: request.requestId, status: "cancelled",
  } }));
  assert.deepEqual(await pending, { requestId: request.requestId, status: "cancelled" });
  host.postMessage = () => { throw new Error("unavailable"); };
  assert.equal((await saveProjectArchive("작업.json", "{}")).status, "failed");
});

test("legacy desktop download requires reading back the saved archive", async t => {
  const requests = [];
  desktop(t, false, request => requests.push(request));
  assert.deepEqual(await saveProjectArchive("작업.json", "{}"), { status: "verify" });
  assert.deepEqual(requests, [{ type: "careerproof-export-file", file: "작업.json", text: "{}" }]);
});

test("a browser workspace backup requests a download without claiming the file was saved", async t => {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  });
  let requested;
  const link = { click() { requested = this.download; }, remove() {} };
  globalThis.window = {};
  globalThis.document = { createElement: () => link, body: { append() {} } };
  const file = "CareerProof-작업-공간.json";
  assert.deepEqual(await saveProjectArchive(file, "{}"), { status: "verify" });
  assert.equal(requested, file);
});

test("workspace backup rejects failed requests and incomplete native receipts", async t => {
  let request;
  const host = desktop(t, true, value => { request = value; });
  const file = "CareerProof-작업-공간.json";
  const text = '{"format":"careerproof-workspace-archive","version":2}';
  for (const receipt of [{ status: "failed" }, { status: "saved", sha256: "incomplete" }]) {
    const pending = saveProjectArchive(file, text);
    assert.equal(request.text, text);
    host.dispatchEvent(new MessageEvent("message", { data: {
      type: "careerproof-project-archive-result", requestId: request.requestId, ...receipt,
    } }));
    assert.equal((await pending).status, "failed");
  }
  globalThis.window.careerProofProjectArchive = false;
  host.postMessage = () => { throw new Error("bridge unavailable"); };
  assert.equal((await saveProjectArchive(file, text)).status, "failed");
});
