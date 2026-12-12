import { resumeDocument, resumeFields, resumeSections } from "./resume.js";

const pageLimit = 30;
const textLimit = 100_000;
const quantity = /[+\-−]?\d+(?:,\d{3})*(?:\.\d+)?(?:%p|%|ms|μs|초|밀리초|시간|개월|년|만건|건|회|명|개|배|원|[kmg]b|fps|qps)?/giu;

function expectedFields(profile, kind) {
  const doc = resumeDocument(profile, kind);
  const fields = [{ label: "문서 종류", value: doc.title }];
  for (const [key, field] of Object.entries(resumeFields)) {
    const value = profile[key]?.trim();
    if (value) fields.push({ label: field.label, value });
  }
  for (const { key, title } of doc.groups) {
    profile[key].forEach((row, index) => {
      for (const [field, { label }] of Object.entries(resumeSections[key].fields)) {
        const value = row[field]?.trim();
        if (value) fields.push({ label: `${title} ${index + 1} · ${label}`, value });
      }
    });
  }
  return fields;
}

function readPages(extraction) {
  const invalid = () => { throw new Error("PDF 추출 결과와 원본 쪽번호를 확인해 주세요."); };
  const { pages, pageDiagnostics: diagnostics, kind } = extraction ?? {};
  if ((kind && kind !== "pdf") || !Array.isArray(pages) || pages.length > pageLimit) invalid();
  const text = new Map();
  let remaining = textLimit;
  for (const row of pages) {
    if (!Number.isInteger(row?.page) || row.page < 1 || row.page > pageLimit || text.has(row.page) ||
        row.userText || typeof row.text !== "string" || row.text.length > 2 * remaining) invalid();
    remaining -= Array.from(row.text).length;
    if (remaining < 0) invalid();
    text.set(row.page, normalize(row.text).trim());
  }
  const entries = diagnostics?.entries ?? [];
  if (!Array.isArray(entries) || entries.length > pageLimit) invalid();
  const last = Math.max(0, ...text.keys(), ...entries.map(entry => entry?.page));
  const count = diagnostics?.pageCount ?? last;
  if (!Number.isSafeInteger(count) || count < last) invalid();
  const unreadable = new Set();
  const seen = new Set();
  let truncated = Boolean(diagnostics?.pageLimitReached || diagnostics?.textLimitReached || count > pageLimit);
  for (const entry of entries) {
    if (!Number.isInteger(entry?.page) || entry.page < 1 || entry.page > pageLimit || seen.has(entry.page) ||
        !["text", "no_text", "partial", "text_limit"].includes(entry.status)) invalid();
    seen.add(entry.page);
    if (entry.status !== "text") unreadable.add(entry.page);
    if (entry.status === "partial" || entry.status === "text_limit") truncated = true;
  }
  for (let page = 1; page <= Math.min(count, pageLimit); page++) {
    if (!text.get(page)) unreadable.add(page);
  }
  return { text, truncated, unreadablePages: [...unreadable].sort((a, b) => a - b) };
}

function normalize(text) {
  return text.normalize("NFKC").replace(/[\0\u00ad\u200b\ufeff]/gu, "").replace(/−/gu, "-");
}

function view(text) {
  const breaks = new Set();
  let removed = 0;
  const compact = text.replace(/\s+/gu, (space, index) => {
    breaks.add(index - removed);
    removed += space.length;
    return "";
  });
  const metrics = [];
  const shape = compact.replace(quantity, metric => {
    metrics.push(metric);
    return "\0";
  });
  return { compact, breaks, shape, metrics };
}

function pageViews(text, headline) {
  const rows = text.split(/\r?\n/u);
  const views = [view(text)];
  // Poppler -layout interleaves adjacent table cells. Rejoin consecutive lines
  // only within the same printed column, retaining the original page as well.
  let previous = new Map();
  const columns = [];
  for (const row of rows) {
    const current = new Map();
    for (const cell of row.matchAll(/\S+(?: \S+)*/gu)) {
      const { index } = cell;
      const cells = previous.get(index) ?? previous.get(index - 1) ?? previous.get(index + 1) ?? [];
      cells.push(cell[0]);
      if (cells.length === 2) columns.push(cells);
      current.set(index, cells);
    }
    previous = current;
  }
  for (const cells of columns) views.push(view(cells.join("\n")));
  // WebView2 may put the last run of a large name below the smaller headline.
  if (headline) {
    const header = rows.slice(0, 5);
    const line = header.findIndex(row => row.trim() === normalize(headline));
    if (line > 0 && line + 1 < header.length) views.push(view(`${header[line - 1]}\n${header[line + 1]}`));
  }
  return views;
}

function countMatches({ compact, breaks }, target, limit) {
  let count = 0;
  for (let index = compact.indexOf(target); index >= 0; index = compact.indexOf(target, index + target.length)) {
    const end = index + target.length;
    const before = breaks.has(index) ? "" : compact[index - 1] ?? "";
    const after = breaks.has(end) ? "" : compact[end] ?? "";
    if (target.includes("@") && /[a-z\d.@_+-]/iu.test(before + after)) continue;
    if (/^[가-힣]/u.test(target) && /[가-힣]/u.test(before)) continue;
    if (/[가-힣]$/u.test(target) && /[가-힣]/u.test(after)) continue;
    if (/^[\da-z]/iu.test(target) && /[\da-z]/iu.test(before)) continue;
    if (/[\da-z]$/iu.test(target) && /[\da-z]/iu.test(after)) continue;
    if (/^\d/u.test(target) && (/[+-]/u.test(compact[index - 1]) || /[.,]/u.test(before))) continue;
    if (target.endsWith("%") && /p/iu.test(after)) continue;
    count++;
    if (count >= limit) break;
  }
  return count;
}

function inspectField(field, pages, occurrence, incomplete) {
  const target = view(normalize(field.value));
  let remaining = occurrence;
  const hits = [];
  for (const [page, views] of pages) {
    let count = 0;
    for (const candidate of views) {
      count = Math.max(count, countMatches(candidate, target.compact, occurrence));
      if (count >= occurrence) break;
    }
    if (count) hits.push(page);
    remaining -= count;
  }
  if (remaining <= 0) return { ...field, status: "matched", pages: hits, missingMetrics: [] };
  if (target.metrics.length && /[가-힣a-z]/iu.test(target.shape)) {
    for (const [page, views] of pages) {
      for (const candidate of views) {
        const index = candidate.shape.indexOf(target.shape);
        if (index < 0) continue;
        const offset = candidate.shape.slice(0, index).split("\0").length - 1;
        const metricChanges = target.metrics.map((expected, i) => ({ expected, actual: candidate.metrics[offset + i] }))
          .filter(change => change.expected !== change.actual);
        if (metricChanges.length) {
          const missingMetrics = metricChanges.map(change => change.expected);
          return { ...field, status: "metric_mismatch", pages: [page], missingMetrics, metricChanges };
        }
      }
    }
  }
  return { ...field, status: incomplete ? "unverified" : "missing", pages: [], missingMetrics: [] };
}

// Presence of the selected document's fields is independent of file identity.
export function compareSubmissionPdf(resume, kind, extraction) {
  const expected = expectedFields(resume, kind);
  const { text, unreadablePages, truncated } = readPages(extraction);
  const pages = new Map();
  for (const [page, content] of text) {
    if (content) pages.set(page, pageViews(content, resume.headline));
  }
  const incomplete = !pages.size || truncated || unreadablePages.length > 0;
  const repetitions = new Map();
  const fields = expected.map(field => {
    const key = normalize(field.value).replace(/\s+/gu, "");
    if (!key) throw new Error("PDF와 대조할 이력서 원문을 확인해 주세요.");
    const occurrence = (repetitions.get(key) ?? 0) + 1;
    repetitions.set(key, occurrence);
    return inspectField(field, pages, occurrence, incomplete);
  });
  const matched = fields.filter(field => field.status === "matched").length;
  const status = !pages.size ? "no_text" : incomplete ? "incomplete" : matched === fields.length ? "matched" : "review";
  return { status, total: fields.length, matched, fields, unreadablePages, truncated };
}
