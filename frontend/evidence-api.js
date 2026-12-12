export async function postEvidence(path, body, headers = {}, signal) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CareerProof-Request": "1", ...headers },
    signal,
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error?.message ?? data.message ?? (typeof data.error === "string" ? data.error : "요청을 처리하지 못했습니다."));
    error.code = data.code ?? data.error?.code;
    throw error;
  }
  return data;
}

export function base64File(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("파일을 읽지 못했습니다."));
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.readAsDataURL(file);
  });
}

export async function extractResume(file, allowTemporaryFile, signal) {
  const contentBase64 = await base64File(file);
  return postEvidence("/api/extract", {
    filename: file.name, contentBase64, ...(allowTemporaryFile ? { allowTemporaryFile: true } : {}),
  }, {}, signal);
}
