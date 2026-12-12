import assert from "node:assert/strict";
import test from "node:test";
import { saveProjectArchive } from "../frontend/export-file.js";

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
