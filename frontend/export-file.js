export function download(file, text, type) {
  if (window.careerProofDesktop && window.chrome?.webview) {
    window.chrome.webview.postMessage({ type: "careerproof-export-file", file, text });
    return;
  }
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = file;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function saveProjectArchive(file, text) {
  const host = window.chrome?.webview;
  if (!window.careerProofDesktop || window.careerProofProjectArchive !== true || !host) {
    download(file, text, "application/json;charset=utf-8");
    return { status: "verify" };
  }

  const requestId = crypto.randomUUID();
  return new Promise(resolve => {
    function receive(event) {
      const result = event.data;
      if (result?.type !== "careerproof-project-archive-result" || result.requestId !== requestId) return;
      host.removeEventListener("message", receive);
      if (result.status === "saved" && typeof result.sha256 === "string" && /^[a-f0-9]{64}$/u.test(result.sha256)) {
        resolve({ requestId, status: "saved", sha256: result.sha256 });
      } else resolve({ requestId, status: result.status === "cancelled" ? "cancelled" : "failed" });
    }
    host.addEventListener("message", receive);
    try { host.postMessage({ type: "careerproof-project-archive", requestId, file, text }); }
    catch {
      host.removeEventListener("message", receive);
      resolve({ requestId, status: "failed" });
    }
  });
}
