import { civilDate } from "./schedule.js";

// Career-Ops 649c5d9: modes/tracker.md, tracker-aliases.json and templates/states.yml.
const states = {
  Evaluated: "planned", Speculative: "planned", Applied: "submitted", Responded: "screening",
  Assessment: "screening", Interview: "interview", Offer: "accepted", Hired: "accepted",
  Rejected: "rejected", Discarded: "withdrawn", SKIP: "withdrawn",
};
const canonical = new Map(Object.keys(states).map(status => [status.toLowerCase(), status]));
const fields = ["number", "date", "status", "score", "url"];
const headers = new Map();
for (const [key, labels] of Object.entries({
  number: "# num no no. number 번호 순번 기록번호",
  date: "date fecha datum data dato tanggal tarih 날짜 일자 기록일 평가일 등록일 지원일",
  company: "company empresa firma virksomhed virksomhet perusahaan entreprise azienda şirket 회사 회사명 기업 기업명",
  role: "role puesto rolle rola vaga ruolo rol position 직무 지원직무 직무명 포지션 직책",
  score: "score punteggio puan 점수 평점 평가점수",
  status: "status statut stato durum 상태 지원상태 진행상태 진행단계",
  url: "url joburl 공고url 공고링크 링크",
  apply: "applylink apply 지원링크 지원url",
})) {
  for (const label of labels.split(" ")) headers.set(label, key);
}

const tracking = /^(?:utm_.+|gclid|dclid|fbclid|msclkid|gh_src|trk|trackingId|lever-source|lever-origin)$/iu;
const jobParam = /^(?:id|no|seq|idx|jk|gno|lang|locale|(?:job|gh|rec|recruit|posting|requisition|position|vacancy|notice|career|opening|annc|recruitment|post)[_-]?(?:id|jid|no|seq|idx|code|number))$/iu;
const privatePath = /(?:^|\/)(?:auth|oauth2?|sso|login|sign-?in|account|profile|me|users?|candidates?|invite|invitation|private|session|token|magic-link|reset-password|unsubscribe)(?:\/|$)/iu;

// Only keep a public posting. Never copy an arbitrary query, redirect or signed URL.
function postingURL(raw) {
  if (typeof raw !== "string" || raw.length > 2048 || !/^https:\/\/[^/]/iu.test(raw) || /[\s\p{Cc}<>\\@]/u.test(raw)) return "";
  try {
    const url = new URL(raw);
    const host = url.hostname;
    if (url.port || !/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/u.test(host) ||
        /\.(?:local|localhost|localdomain|internal|intranet|lan|corp|home|arpa|onion)$/u.test(host)) return "";
    const path = decodeURIComponent(url.pathname);
    if (/[\p{Cc}<>\\@%?#=]/u.test(path) || privatePath.test(path)) return "";
    for (const [key, value] of [...url.searchParams]) {
      if (tracking.test(key)) url.searchParams.delete(key);
      else if (!jobParam.test(key) || !/^[\w.-]{1,100}$/u.test(value)) return "";
    }
    url.searchParams.sort();
    // A hash route can identify the posting. Never reduce distinct routes to the same origin.
    if (/^#(?:!\/|\/)?(?:jobs?|postings?|recruit|careers?|positions?|openings?)[/-][\w./-]+$/iu.test(url.hash)) {
      if (privatePath.test(url.hash)) return "";
    } else if (url.hash) {
      if (!/^#[a-z_-]+$/iu.test(url.hash)) return "";
      url.hash = "";
    }
    return url.href.length <= 2048 ? url.href : "";
  } catch {
    return "";
  }
}

export function normalizeCareerOpsTracker(value) {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== fields.length ||
      !fields.every(key => Object.hasOwn(value, key) && typeof value[key] === "string")) {
    throw new Error("Career-Ops 기록 형식을 확인해 주세요.");
  }
  const { number, date, score } = value;
  if (!/^\d{1,16}$/u.test(number)) throw new Error("기록 번호가 올바르지 않습니다.");
  const status = canonical.get(value.status.toLowerCase());
  if (!status) throw new Error("Career-Ops 상태가 비었거나 표준 상태가 아닙니다.");
  if (score && !/^(?:[0-4](?:\.\d)?|5(?:\.0)?)\/5$/u.test(score)) throw new Error("점수 형식이 올바르지 않습니다.");
  try { civilDate(date); } catch { throw new Error("기록 날짜가 올바르지 않습니다."); }
  const url = postingURL(value.url);
  if (value.url && !url) throw new Error("공개 공고 URL을 확인해 주세요.");
  return Object.freeze({ number, date, status, score: score.replace(/^(\d)\/5$/u, "$1.0/5"), url });
}

export function careerOpsKeys({ company, role, tracker, url, research }) {
  const normalize = value => value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
  const keys = new Set([JSON.stringify([normalize(company), normalize(role)])]);
  for (const raw of [tracker?.url, url, research?.jobPosting?.source]) {
    const link = postingURL(raw);
    if (link) keys.add(link);
  }
  return [...keys];
}

export function careerOpsDuplicate(a, b) {
  const keys = careerOpsKeys(a);
  return careerOpsKeys(b).some(key => keys.includes(key));
}

function splitCells(line) {
  const cells = [];
  let cell = "";
  for (let i = line.startsWith("|") ? 1 : 0; i < line.length; i++) {
    if (line[i] === "|") {
      if (cells.length === 128) return [];
      cells.push(cell.trim());
      cell = "";
    } else if (line[i] === "\\" && (line[i + 1] === "|" || line[i + 1] === "\\")) {
      cell += line[++i];
    } else {
      cell += line[i];
    }
  }
  if (cell) cells.push(cell.trim());
  return cells;
}

function tableHeader(labels, width) {
  const columns = labels.map(label => headers.get(label.normalize("NFKC").toLowerCase().replace(/\s+/gu, "")));
  const mapped = columns.filter(Boolean);
  const known = new Set(mapped);
  const missingCount = ["number", "company", "role", "status"].filter(key => !known.has(key)).length;
  if (missingCount > 1) return null;
  const invalid = missingCount > 0 || columns.length !== width || known.size !== mapped.length;
  return { columns, invalid };
}

const missing = value => !value || /^(?:N\/A|—|-)$/iu.test(value);
const markdownLink = /^\[([^\]]+)\]\((\S+)\)$/u;

function displayLabel(value) {
  const label = (value.match(markdownLink)?.[1] ?? value).replace(/^\*\*(.+)\*\*$/u, "$1").trim();
  if (missing(label) || label === "?" || label.length > 200 || /[<>\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\uFFFD\\`]|\]\(|(?:https?|file|javascript|data):/iu.test(label) ||
      /(?:^|\s)(?:[a-z]:\/|(?:~|\.\.?)?\/\S)|\/\S+\.(?:md|pdf|docx?)$/iu.test(label)) {
    throw new Error("회사명과 직무는 확인할 수 있는 일반 텍스트여야 합니다.");
  }
  return label;
}

function readRow({ columns, invalid }, cells, line) {
  if (invalid) throw new Error("필수 열이 빠졌거나 중복된 표 머리글입니다.");
  if (columns.length !== cells.length) throw new Error("표의 열 개수가 맞지 않습니다.");
  const get = key => cells[columns.indexOf(key)] ?? "";
  const company = displayLabel(get("company"));
  const role = displayLabel(get("role"));
  const raw = [get("url"), get("apply"), get("role").match(markdownLink)?.[2]].find(value => !missing(value)) ?? "";
  const url = postingURL(raw.match(markdownLink)?.[2] ?? raw.match(/^<(\S+)>$/u)?.[1] ?? raw);
  const tracker = normalizeCareerOpsTracker({
    number: get("number"), date: missing(get("date")) ? "" : get("date"), status: get("status"),
    score: missing(get("score")) ? "" : get("score"), url,
  });
  return { line, company, role, status: states[tracker.status], tracker };
}

export function parseCareerOpsTracker(text) {
  const maxBytes = 2 * 1024 * 1024;
  if (typeof text !== "string" || text.length > maxBytes || new TextEncoder().encode(text).length > maxBytes) {
    throw new Error("2MiB 이하인 Career-Ops 마크다운 파일을 선택해 주세요.");
  }
  const rows = [], skipped = [];
  let table = null, labels = [], fence = "", htmlEnd = "";
  const lines = text.replace(/^\uFEFF/u, "").split(/\r\n?|\n/u);
  for (const [i, raw] of lines.entries()) {
    const line = raw.trim();
    if (fence) {
      if (line.startsWith(fence) && /^(`+|~+)$/u.test(line)) fence = "";
      continue;
    }
    if (htmlEnd) {
      if (line.toLowerCase().includes(htmlEnd)) htmlEnd = "";
      continue;
    }
    fence = line.match(/^(`{3,}|~{3,})/u)?.[1] ?? "";
    const tag = line.match(/^<([a-z][\w-]*)(?:\s|>)/iu)?.[1]?.toLowerCase();
    const paired = tag && !/^(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/u.test(tag) && !line.endsWith("/>");
    const end = line.startsWith("<!--") ? "-->" : paired ? "</" + tag + ">" : "";
    if (end && !line.toLowerCase().includes(end)) htmlEnd = end;
    if (fence || end || /^(?: {4}| {0,3}\t)/u.test(raw) || !line.includes("|")) {
      table = null;
      labels = [];
      continue;
    }
    const cells = splitCells(line);
    if (!table && cells.length && cells.every(cell => /^:?-+:?$/u.test(cell))) {
      table = tableHeader(labels, cells.length);
      labels = [];
    } else if (!table) {
      labels = cells;
    } else {
      if (rows.length + skipped.length >= 2000) throw new Error("기록은 한 번에 2,000행까지 가져올 수 있습니다.");
      try {
        rows.push(readRow(table, cells, i + 1));
      } catch (error) {
        skipped.push({ line: i + 1, reason: error.message });
      }
    }
  }
  return { rows, skipped };
}
