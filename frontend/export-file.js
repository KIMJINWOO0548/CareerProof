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
    try {
      download(file, text, "application/json;charset=utf-8");
      return { status: "verify" };
    } catch {
      return { status: "failed" };
    }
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

export async function archiveDigest(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function saveJsonBackup(file, text) {
  const result = await saveProjectArchive(file, text);
  if (result.status === "failed") throw new Error("파일을 저장하지 못했습니다. 저장 위치와 파일이 열려 있는지 확인해 주세요.");
  if (result.status === "saved" && result.sha256 !== await archiveDigest(new TextEncoder().encode(text))) {
    throw new Error("저장한 파일의 내용이 일치하지 않습니다. 다른 이름으로 다시 저장해 주세요.");
  }
  return result.status;
}
