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

const MD_CATEGORY = "Markdown 이력서";
const MD_BULLET = /^(?:[•●▪◦▶]|[-+*]|\d{1,3}[.)])\s+/u;
const MD_DATES = /^(?:19|20)\d{2}(?:[./-]\d{1,2})?\s*(?:--?|[~–—]|to)\s*(?:(?:19|20)\d{2}(?:[./-]\d{1,2})?|현재|재직\s*중|present|current)$/iu;
const MD_METRIC = /(?<![\p{L}\d.,])(?:[$€₩]\d+(?:,\d{3})*(?:\.\d+)?[KMB]?|\d+(?:,\d{3})*(?:\.\d+)?[ \t]*(?:%p?|퍼센트(?:포인트)?|밀리초|시간|분|초|[천만억]?\s*(?:건|회|명|개(?!월)|배|원)|(?:ms|s|fps|qps|[kmgt]b|[km]|\+)(?![a-z])))/giu;

// Treat Markdown as text. Discard the personal header, private sections and
// lines with contact details or external references rather than resolving them.
const PERSONAL = /^(?:개인\s*정보|인적\s*사항|기본\s*정보|연락처|이름|성명|주소|거주지|생년월일|전화(?:번호)?|휴대폰|이메일|계정|아이디|contact|personal(?:\s+(?:information|details))?|address|location|phone|mobile|tel|e-?mail|account|username|name|linkedin|portfolio|github(?=\s*[:：]))(?:$|[\s:：|])/iu;
const REFERENCE = /@|[<>\\|]|!\[|\]\s*[(\[]|\[[^\]]+\]:|(?:https?|file|mailto|data|javascript):|(?:^|\s)(?:www\.|(?:[.~]{0,2}|[a-z]:)\/\S)|\.(?:com|net|org|io|dev|co|kr|me|app|xyz|edu|ai)\b|[\w.-]{3,}\/[\w.-]+/iu;
const ADDRESS = /(?:\+?\d{1,3}[-. (]*)?\(?\d{2,4}\)?[-. ]*\d{3,4}[-. ]*\d{4}|[가-힣]+(?:로|길|동|리)\s*\d{1,4}(?:[-\s]|$)|\d+\s+.{1,60}\b(?:street|avenue|road|lane|drive|blvd|st|rd|ave)\b/iu;

function privateLine(text) {
  const normalized = text.normalize("NFKC");
  return PERSONAL.test(normalized) || REFERENCE.test(normalized) || ADDRESS.test(normalized);
}

function markdownText(line) {
  return line.replace(/\*\*|__|\x60/gu, "").replace(/\s+/gu, " ").trim();
}

function* markdownGroups(content) {
  const commentEnd = "-->";
  const lines = content.split(/\r\n?|\n/u);
  let hiddenUntil;
  let privateGroup = false;
  let section = "", company = "", title = "", period = "";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (hiddenUntil) {
      if (hiddenUntil.test(line)) hiddenUntil = null;
      continue;
    }
    if (i === 0 && (line === "---" || line === "+++")) {
      hiddenUntil = line === "---" ? /^(?:---|\.\.\.)$/u : /^\+{3}$/u;
      continue;
    }
    const fence = /^(\x60{3,}|~{3,})/u.exec(line)?.[1];
    if (fence) {
      hiddenUntil = new RegExp("^" + fence[0] + "{" + fence.length + ",}$", "u");
      continue;
    }
    if (line.includes("<!--")) {
      if (line.lastIndexOf(commentEnd) < line.lastIndexOf("<!--")) hiddenUntil = new RegExp(commentEnd, "u");
      continue;
    }
    const tag = /^<([a-z][\w-]*)(?=[\s/>])/iu.exec(line)?.[1];
    if (tag) {
      if (!/^(?:br|hr|img|input|meta|link|source)$/iu.test(tag) && !line.endsWith("/>")) {
        const close = new RegExp("</" + tag + "\\s*>", "iu");
        if (!close.test(line)) hiddenUntil = close;
      }
      continue;
    }
    if (!line || /^(?: {4}|\t)/u.test(lines[i])) continue;
    const heading = /^(#{1,6})\s+(.+)/u.exec(line);
    if (heading) {
      const [, hashes, raw] = heading;
      const label = markdownText(raw.split(/\s+--\s+/u)[0]);
      const safe = label.length <= 120 && !privateLine(label) ? label : "";
      if (hashes.length <= 2) section = hashes.length === 2 || HEADING.test(label) ? safe : "";
      privateGroup = !safe;
      company = hashes.length >= 3 ? safe : "";
      title = period = "";
      continue;
    }
    if (!section || privateGroup || /^(?:>|---|\+\+\+|\|)|^\{\{/u.test(line)) continue;
    // Career Ops' reference CV groups a bold job title and its date range
    // with the following achievements. Neither becomes a standalone claim.
    const dates = lines[i + 1]?.trim();
    if (/^\*\*.+\*\*$/u.test(line) && dates && MD_DATES.test(dates)) {
      const role = markdownText(line);
      title = role.length <= 120 && !privateLine(role) ? role : "";
      period = dates;
      i++;
      continue;
    }
    if (MD_DATES.test(line)) {
      period = line;
      continue;
    }
    const start = i + 1;
    let body = line.replace(MD_BULLET, "");
    if (body !== line) {
      while (/^ {2,3}\S/u.test(lines[i + 1])) {
        const next = lines[i + 1].trim();
        if (MD_BULLET.test(next) || /^(?:#|>|<|~{3}|\x60{3})|<!--/u.test(next)) break;
        body += " " + next;
        i++;
      }
    }
    const text = markdownText(body);
    if (!text || text.length > TEXT_LIMIT || !/[\p{L}\d]/u.test(text) || privateLine(text)) continue;
    const context = [section, company, title].filter(Boolean).join(" › ");
    yield { text, context, period, lines: start === i + 1 ? String(start) : start + "–" + (i + 1) };
  }
}

function evidenceIdentity(item) {
  // Inserting a blank line in a CV must not duplicate the same achievement.
  if (item.category === MD_CATEGORY) {
    return JSON.stringify([item.text, item.source.replace(/ · 원문 줄 \d+(?:–\d+)?$/u, ""), item.period]);
  }
  return JSON.stringify([item.text, item.source]);
}

export async function markdownFactCandidates(file) {
  if (!file || !/\.md$/iu.test(file.name)) throw new Error("Markdown 이력서(.md)를 선택하세요.");
  if (!file.size || file.size > 256 * 1024) throw new Error("1바이트 이상 256 KiB 이내의 이력서를 선택하세요.");
  const bytes = await file.arrayBuffer();
  let content;
  try {
    content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("UTF-8로 저장한 Markdown 파일을 선택하세요.");
  }
  if (content.includes("\0")) throw new Error("UTF-8 텍스트 파일을 선택하세요.");
  const name = /^[\p{L}\d_. ()-]{1,100}\.md$/iu.test(file.name) && !privateLine(file.name) ? file.name : MD_CATEGORY;
  const candidates = [];
  const seen = new Set();
  for (const { text, context, period, lines } of markdownGroups(content)) {
    const source = name + " · " + context + " · 원문 줄 " + lines;
    const candidate = { text, source, category: MD_CATEGORY };
    if (period && period.length <= 120) candidate.period = period;
    const key = evidenceIdentity(candidate);
    if (seen.has(key)) continue;
    if (candidates.length === FACT_LIMIT) return { candidates, truncated: true };
    seen.add(key);
    const quantity = text.match(MD_METRIC)?.join(", ");
    if (quantity && quantity.length <= 120) candidate.quantity = quantity;
    candidates.push(candidate);
  }
  return { candidates, truncated: false };
}

export function newEvidenceCandidates(facts, candidates) {
  const known = new Set(facts.map(evidenceIdentity));
  return candidates.filter(candidate => {
    const key = evidenceIdentity(candidate);
    if (known.has(key)) return false;
    known.add(key);
    return true;
  });
}
