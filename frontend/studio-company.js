import { sentenceObservations } from "./analysis.js";
import { needsCorrection, selectedFacts } from "./proof-draft.js";
import { hasPrivate, maskPrivate } from "./proof-privacy.js";
import { matchRequirements, parseJobDescription, requirementLabel } from "./research.js";

const labels = {
  overview: "회사 개요", business: "사업 영역", revenue: "매출", competitors: "경쟁사",
  official: "등록한 자료", dart: "OpenDART 기업개황",
};
const headings = [
  ["overview", /^(?:회사|기업)(?:소개|개요|개황)$/u],
  ["business", /^(?:(?:주요)?사업(?:내용|분야|영역|부문)?|업종|industry)$/iu],
  ["revenue", /^(?:연간)?매출(?:액)?$/u],
  ["competitors", /^(?:주요)?경쟁(?:사|기업)$/u],
];

function sourceInfo(raw, date) {
  let source = "";
  try {
    const url = new URL(raw);
    if (/^https:\/\//iu.test(raw) && !url.username && !url.password && !url.port &&
        !/[\s\\]/u.test(raw) && !hasPrivate(decodeURIComponent(raw)) &&
        ![...url.searchParams.keys()].some(key => /key|token|password|secret|signature/iu.test(key))) source = raw;
  } catch { /* A local excerpt is still useful without a valid link. */ }
  const valid = /^\d{4}-\d\d-\d\d$/u.test(date) && Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().startsWith(date);
  return { source, checkedOn: valid ? date : "" };
}

// Quote explicitly labelled values only. A role, technology or client name does
// not establish a line of business, a competitor or a revenue figure.
function publicItems(input, research, origin) {
  const items = [];
  const add = (kind, text, info) => items.push({ kind, text: maskPrivate(text), ...info, factIds: [] });
  function extract(text, info) {
    for (const line of text.split(/\r?\n/u)) {
      const match = /^[-•]?([^:：]{1,24})[:：](.+)$/u.exec(line.trim());
      if (!match || !match[2].trim()) continue;
      const key = match[1].replace(/\s+/gu, "");
      const kind = headings.find(([, pattern]) => pattern.test(key))?.[0];
      if (kind) add(kind, match[2].trim(), info);
    }
  }
  const posting = research.jobPosting;
  const employer = maskPrivate(posting?.organization).trim();
  const projectName = maskPrivate(input.company).trim();
  const company = !projectName || projectName === "회사 미확인" ? employer : projectName;
  const role = maskPrivate(input.role).trim();
  const unknown = sourceInfo("", "");
  add("company", company || "회사 미확인", !company || (posting && employer !== company) ? unknown : origin);
  add("role", role || "직무 미확인", posting && posting.title !== role &&
    posting.roleScope?.roles[posting.roleScope.selected]?.title !== role ? unknown : origin);
  if (!employer || employer === company) {
    if (posting?.business?.trim()) add("business", posting.business.trim(), origin);
    extract(input.posting, origin);
  }
  for (const row of research.officialSources ?? []) {
    const info = sourceInfo(row.url, row.checkedOn ?? "");
    const text = maskPrivate(row.text).trim();
    if (!text) continue;
    const kind = headings.find(([, pattern]) => pattern.test(row.label.replace(/\s+/gu, "")))?.[0];
    if (kind) add(kind, text, info);
    else {
      add("official", maskPrivate(row.label) + " · " + text, info);
      extract(text, info);
    }
  }
  const dart = research.dart;
  if (dart) {
    const info = sourceInfo(dart.url, dart.retrievedAt.slice(0, 10));
    const name = dart.fields.find(row => row.label === "기업명")?.text.trim();
    if (name && company && name === company) {
      for (const row of dart.fields) add("dart", row.label + " · " + maskPrivate(row.text), info);
    } else add("dart", "지원 기업과 동일한지 미확인. 공시 내용을 제외했습니다.", info);
  }
  for (const [kind] of headings) {
    if (!items.some(item => item.kind === kind)) add(kind, "미확인", unknown);
  }
  return items;
}

function completedWork(fact) {
  if (!/(?:설계|검증|분석|개발|구현|수행|운영|개선|구축|담당)(?:했|하였)습니다/u.test(fact.text)) return false;
  const statements = sentenceObservations(fact.text).flatMap(part => part.statements);
  return statements.length && statements.every(part => part.actor === "self" && !part.qualifier);
}

export function companyBrief(input, research = {}) {
  const posting = maskPrivate(input.posting);
  const origin = research.jobPosting
    ? sourceInfo(research.jobPosting.source, research.jobPosting.checkedOn)
    : sourceInfo(input.source, input.checkedOn);
  const items = publicItems({ ...input, posting }, research, origin);
  const { duties, requirements } = parseJobDescription(posting);
  for (const duty of duties) items.push({ kind: "duty", text: duty.text, ...origin, factIds: [] });

  // The MCP contract supplies opaque ids instead of personal source labels.
  const facts = selectedFacts(input).filter(f => !hasPrivate(f.text) && !needsCorrection(f.text))
    .map(f => ({ ...f, source: f.source || f.id }));
  const rows = matchRequirements({ questions: [], facts }, requirements);
  const byId = new Map(facts.map(f => [f.id, f]));
  const related = rows.find(r => r.status === "covered" && r.recommended.length)?.recommended[0];
  const alternate = byId.get(related?.factId) ?? facts.find(completedWork);
  for (const row of rows) {
    const factIds = [...new Set(row.recommended.map(match => match.factId))];
    const covered = row.status === "covered" && factIds.length > 0;
    const title = requirementLabel(row) + " · " + row.text;
    const reason = row.status === "covered" && !covered ? "확인할 수행 근거를 선택해 주세요." : row.reason;
    items.push({ kind: covered ? "covered" : "gap", text: title + "\n" + reason, ...origin, factIds });
    if (covered) continue;
    const proof = byId.get(factIds[0]) ?? alternate;
    if (!proof) continue;
    items.push({
      kind: "example", text: "현재 자료만으로는 이 요건을 충족했다고 말씀드리기 어렵습니다. " + proof.text,
      ...origin, factIds: [proof.id],
    });
  }
  return { items };
}

export function companyView(ctx) {
  const { root, workspace, selected, escape: esc, go, navigate } = ctx;
  const research = workspace.research ?? {};
  const posting = research.jdText ?? "";
  const { items } = companyBrief({
    company: workspace.company, role: workspace.role, posting,
    source: "", checkedOn: "",
    facts: workspace.facts, selectedIds: [...selected],
  }, research);
  const facts = new Map(workspace.facts.map(fact => [fact.id, fact]));
  const rows = kind => items.filter(row => row.kind === kind);
  const examples = new Map(items.flatMap((item, i) => item.kind === "example" ? [[items[i - 1], item]] : []));
  const gaps = rows("gap");
  const covered = rows("covered");
  const duties = rows("duty");
  function cite({ source, checkedOn }) {
    const link = source ? `<a href="${esc(source)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">${esc(new URL(source).hostname)} 원문</a>` : "출처 미확인";
    return `<small class="company-citation proof-muted">${link} · 확인일 ${esc(checkedOn || "미확인")}</small>`;
  }
  function detail(item) {
    return `<div data-company-kind="${item.kind}" class="${item.text === "미확인" ? "company-unknown" : ""}"><dt>${labels[item.kind]}</dt>
      <dd>${esc(item.text)}${item.text === "미확인" ? "" : cite(item)}</dd></div>`;
  }
  function requirement(row) {
    const sample = examples.get(row);
    const ids = new Set([...row.factIds, ...(sample?.factIds ?? [])]);
    const ok = row.kind === "covered";
    const [heading, ...info] = row.text.split("\n");
    const proofs = [...ids].map(id => {
      const fact = facts.get(id);
      return `<li>${esc(maskPrivate(fact.text))}<small class="proof-muted">${esc(maskPrivate(fact.source))}</small></li>`;
    }).join("");
    return `<article data-company-kind="${row.kind}">
      <strong class="${ok ? "proof-ok" : "proof-warn"}">${ok ? "충족" : "근거 보완"} · ${esc(heading)}</strong>
      <p>${esc(info.join("\n"))}</p>${cite(row)}
      ${ids.size ? `<details><summary>${sample ? "솔직하게 쓰는 예시와 연결 근거" : "연결한 경험 보기"}</summary>
        ${sample ? `<blockquote data-company-kind="example">${esc(sample.text)}</blockquote>` : ""}
        <ul>${proofs}</ul></details>` : ""}
    </article>`;
  }
  const next = !posting.trim() ? 1 : !selected.size || gaps.length ? 2 : 3;
  const extras = [...rows("official"), ...rows("dart")];
  root.innerHTML = `<section class="proof-company">
    <header class="proof-row"><div><h2>${esc(items[0].text)} · ${esc(items[1].text)}</h2>
      <p class="proof-muted">선택한 경험과 공고 요건을 대조합니다. 회사 자료는 개인의 성과로 쓰지 않습니다.</p>
      ${cite(items[0])}${items[0].source !== items[1].source ? cite(items[1]) : ""}</div>
      <button type="button" class="btn primary" data-company-next>${["", "공고 입력하기", "경험 선택·보강", "초안 작성으로"][next]}</button></header>
    <section class="proof-section">
      <div class="proof-row"><h3>기업 정보</h3><button type="button" class="btn secondary" data-company-source>공고·공식 자료 등록</button></div>
      <dl class="company-profile">${headings.flatMap(([key]) => rows(key)).map(detail).join("")}</dl>
      ${extras.length ? `<details><summary>등록 자료와 기업 공시</summary><dl class="company-profile">${extras.map(detail).join("")}</dl></details>` : ""}
    </section>
    <section class="proof-section"><h3>직무 핵심 업무</h3>
      ${duties.length ? `<ul>${duties.map(item => `<li>${esc(item.text)}</li>`).join("")}</ul>${cite(duties[0])}` :
        "<p class='proof-muted'>주요 업무 미확인 · 공고 원문에서 담당 업무를 확인하세요.</p>"}</section>
    <section class="proof-section"><h3>공고 요건과 내 경험</h3>
      ${covered.length + gaps.length ? `<p>충족 ${covered.length}건 · 근거 보완 ${gaps.length}건</p>
        ${[...gaps, ...covered].map(requirement).join("")}` : "<p>비교할 요건이 없습니다. 공고에 자격요건과 우대사항을 추가하세요.</p>"}
    </section>
  </section>`;
  root.querySelector("[data-company-source]").onclick = () => navigate("research");
  root.querySelector("[data-company-next]").onclick = () => next === 1 ? navigate("research") : go(next);
}
