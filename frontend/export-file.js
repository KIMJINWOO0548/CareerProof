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
