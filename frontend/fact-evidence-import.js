const FACT_LIMIT = 500;
const TEXT_LIMIT = 4000;
const BULLET = /^(?:[•●▪◦▶]|[-–—*]\s|\d{1,2}[.)]\s)\s*/u;
const HEADING = /^(?:이력서|자기소개|기본\s*정보|연락처|경력(?:\s*사항)?|업무\s*경험|프로젝트(?:\s*경험)?|학력(?:\s*사항)?|보유\s*기술|기술\s*스택|자격(?:증|\s*사항)?|resume|profile|experience|projects|education|skills|certifications)\s*[:：]?$/iu;

function* pdfLineGroups(text) {
  let group = null;
  for (const [index, raw] of text.split(/\r?\n/u).entries()) {
    const line = raw.trim();
    const bullet = BULLET.test(line);
    const indent = raw.length - raw.trimStart().length;
    const lineNumber = index + 1;
    if (line && group?.bullet && !bullet && !HEADING.test(line) && indent > group.indent) {
      group.text += ` ${line.replace(/\s+/gu, " ")}`;
      group.end = lineNumber;
      continue;
    }
    if (group) yield group;
    group = null;
    if (!line || HEADING.test(line) || /^(?:\d+|[\w.+-]+@[\w.-]+\.[a-z]+)$/iu.test(line)) continue;
    const content = line.replace(BULLET, "").replace(/\s+/gu, " ").trim();
    if (content) group = { text: content, start: lineNumber, end: lineNumber, bullet, indent };
  }
  if (group) yield group;
}

function* boundedParts(text) {
  while (text.length > TEXT_LIMIT) {
    let end = text.lastIndexOf(" ", TEXT_LIMIT);
    if (end < TEXT_LIMIT / 2) end = /[\uD800-\uDBFF]/u.test(text[TEXT_LIMIT - 1]) ? TEXT_LIMIT - 1 : TEXT_LIMIT;
    yield text.slice(0, end);
    text = text.slice(end).trimStart();
  }
  if (text) yield text;
}

export function pdfFactCandidates(filename, result) {
  const name = filename.replace(/\p{Cc}/gu, " ").trim().slice(0, 380) || "PDF";
  const candidates = [];
  for (const { page, text, userText } of result.pages) {
    for (const group of pdfLineGroups(text)) {
      const lines = group.start === group.end ? group.start : `${group.start}–${group.end}`;
      const source = `${name} · ${page}쪽 · ${userText ? "붙여넣은 줄" : "추출 줄"} ${lines}`;
      for (const part of boundedParts(group.text)) {
        if (candidates.length === FACT_LIMIT) return { candidates, truncated: true };
        candidates.push({ text: part, source, category: "PDF 자료" });
      }
    }
  }
  return { candidates, truncated: false };
}

export function githubFactCandidates(result) {
  const repo = /^https:\/\/github\.com\/([a-z0-9][a-z0-9-]{0,38}\/[\w.-]{1,100})\/?$/iu.exec(result.url)?.[1]?.toLowerCase();
  if (!repo || !/^[a-f0-9]{40}$/iu.test(result.sha)) throw new Error("공개 저장소의 커밋 정보를 확인할 수 없습니다.");
  const category = "공개 저장소 관측";
  const project = repo;
  const base = `https://github.com/${repo}`;
  const sha = result.sha.toLowerCase();
  const tree = `${base}/tree/${sha}`;
  const candidates = [];
  if (result.language) {
    candidates.push({ text: `공개 저장소 ${repo}의 주 언어는 ${result.language}로 표시됩니다.`, source: tree, category, project });
  }
  for (const row of result.checks) {
    if (row.status !== "present" || !row.path) continue;
    const url = `${base}/blob/${sha}/${row.path.split("/").map(encodeURIComponent).join("/")}`;
    const source = url.length <= 500 ? url : tree;
    const description = `공개 저장소 ${repo}의 ${row.label} 파일 경로: `;
    const path = row.path.length + description.length <= TEXT_LIMIT ? row.path : `${row.path.slice(0, 3700)}…`;
    candidates.push({ text: description + path, source, category, project });
  }
  return candidates;
}

export function newEvidenceCandidates(facts, candidates) {
  const identity = item => JSON.stringify([item.text, item.source]);
  const known = new Set(facts.map(identity));
  return candidates.filter(candidate => {
    const key = identity(candidate);
    if (known.has(key)) return false;
    known.add(key);
    return true;
  });
}
