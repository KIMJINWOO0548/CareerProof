import { contentCues, countText, sentenceObservations } from "./analysis.js";
import { inlineEvidence } from "./inline-evidence.js";
import { termsIn } from "./research.js";
import { hasPrivate, maskPrivate } from "./proof-privacy.js";
import { saveRevision } from "./workspace.js";

export function needsCorrection(text) {
  return /정정(?:합니다|했습니다|하자면|[ :：])|오기(?:였|입|로|재)|잘못\s*(?:기재|기록|표기|된 수치)|사실과\s*다(?:릅|른)|수치\s*오류/u.test(text);
}

export function selectedFacts({ facts, selectedIds }) {
  const index = new Map(facts.map(f => [f.id, f]));
  if (index.size !== facts.length || new Set(selectedIds).size !== selectedIds.length)
    throw new Error("중복된 근거가 있습니다.");
  return selectedIds.map(id => {
    const f = index.get(id);
    if (!id || maskPrivate(id) !== id || f?.verified !== true || !f.text.trim())
      throw new Error("원문을 확인한 경험만 선택해 주세요.");
    return { ...f, text: maskPrivate(f.text.trim()), source: maskPrivate(f.source) };
  });
}

// Keep the entire evidence item together: a following sentence can qualify a
// metric or attribute the work to a colleague. Never cut it at the limit.
export function generateDraft(input, rule = {}) {
  const facts = selectedFacts(input);
  const question = maskPrivate(input.question);
  const topics = new Set(termsIn(question));
  const cues = contentCues(question);
  const rank = f => 2 * termsIn(f.text).filter(term => topics.has(term)).length +
    [...contentCues(f.text)].filter(cue => cues.has(cue)).length;
  const warnings = [];
  const sentences = [];
  let text = "";
  for (const fact of facts.map(f => ({ ...f, rank: rank(f) })).sort((a, b) => b.rank - a.rank)) {
    if (needsCorrection(fact.text)) {
      warnings.push("정정 내용이 있는 경험을 제외했습니다. 원문에서 최종 수치를 확인해 보강하세요.");
      continue;
    }
    if (hasPrivate(fact.text)) {
      warnings.push("개인정보가 섞인 경험을 제외했습니다. 해당 부분을 지우고 원문을 다시 확인하세요.");
      continue;
    }
    const candidate = [text, fact.text].filter(Boolean).join("\n");
    if (candidate.length > 50000 || countText(candidate, { ...rule, maxChars: input.limit }).violations.length) {
      warnings.push("글자 수 또는 입력 제한을 넘는 경험은 문맥을 보존하기 위해 제외했습니다.");
      continue;
    }
    text = candidate;
    for (const part of sentenceObservations(fact.text)) sentences.push({ text: part.text, factIds: [fact.id] });
  }
  if (!facts.length) warnings.push("검토를 마친 경험을 선택하세요.");
  return { text, sentences, warnings: [...new Set(warnings)] };
}

// Accept a small set of grammatical variants, never a bag of overlapping words.
// Keep order, scope, numbers, negation and the subject intact.
function evidenceKey(text) {
  if (!/(?:했습니다|하였습니다)[.!]?$/u.test(text) || /(?:계획|예정|목표|고자|타인|동료|싶|예상|부정|못했|않았|검토 중)/u.test(text)) return text;
  return text.replace(/하였습니다(?=[.!?]?$)/u, "했습니다")
    .replace(/(수행|설계|개발|검증|구현|분석|테스트|기록|수정|확인)했으며(?= )/gu, "$1하고")
    .replace(/(수행|설계|개발|검증|구현|분석|테스트|기록|수정|확인)하여(?= )/gu, "$1해");
}

// Finite, reversible changes only. No inferred ownership, tools, time, or results.
function alternatives(text) {
  const short = text.replace(/하였습니다([.!?]?)$/u, "했습니다$1")
    .replace(/했습니다([.!?]?)$/u, "했다$1").replace(/였습니다([.!?]?)$/u, "였다$1")
    .replace(/습니다([.!?]?)$/u, "다$1");
  const long = text.replace(/했습니다([.!?]?)$/u, "하였습니다$1");
  const prefix = "구체적으로, ";
  return {
    original: text,
    short,
    rewrite: "제 경험을 정리하면, " + text,
    long: long === text ? prefix + text : long,
  };
}

// A coordinated sentence may combine consecutive actions from ONE record.
// Never infer a causal relationship or join across a qualifying sentence.
function* evidencePhrases(text) {
  const parts = sentenceObservations(text);
  for (const [i, part] of parts.entries()) {
    yield part.text;
    const second = parts[i + 1]?.text;
    if (!second || !/했습니다\.$/u.test(part.text) || !/했습니다\.$/u.test(second)) continue;
    if (/동료|대신|아니|않|미확인|계획|예정|한정|제외|정정/u.test(part.text + second)) continue;
    for (const ending of ["했고, ", "했으며 "]) yield part.text.replace(/했습니다\.$/u, ending) + second;
  }
}

export function rewrite(sentence, fact, mode) {
  if (!fact?.verified || !sentence.factIds.includes(fact.id)) throw new Error("먼저 확인한 근거로 교체하세요.");
  for (const phrase of evidencePhrases(maskPrivate(fact.text))) {
    const variants = alternatives(phrase);
    if (!Object.values(variants).some(value => evidenceKey(value) === evidenceKey(sentence.text))) continue;
    let next = variants[mode];
    if (next === sentence.text && mode === "rewrite") next = variants.original;
    if (!next || next === sentence.text || (mode === "long" && next.length <= sentence.text.length) ||
        (mode === "short" && next.length >= sentence.text.length))
      throw new Error("의미를 지키면서 더 바꾸기 어렵습니다. 직접 편집한 뒤 근거를 확인하세요.");
    return next;
  }
  throw new Error("연결된 원문을 다시 확인하세요.");
}

function issue(text, reason) {
  if (hasPrivate(text)) return "개인정보를 가렸습니다. 제출 전에 삭제하세요.";
  if (/(?:\d+\s*(?:년|개월|주간|일간)|20\d{2}[./-]\d+)/u.test(text))
    return "기간 불일치 가능성 · 연결한 원문의 시작일과 종료일을 대조하세요.";
  if (/총괄|단독|주도|이끌|책임자|리드|팀장/u.test(text))
    return "역할 과장 가능성 · 팀과 본인의 담당 범위를 구분하세요.";
  return reason ||
    "근거 없음 · 확인한 원문과 표현이 다릅니다. 기술, 역할과 결과를 대조하세요.";
}

export function annotate(text, facts) {
  const verified = facts.filter(f => f.verified === true && !needsCorrection(f.text)).map(f => ({ ...f, text: maskPrivate(f.text) }));
  const index = new Map();
  for (const fact of verified) {
    for (const phrase of evidencePhrases(fact.text)) {
      for (const variant of new Set(Object.values(alternatives(phrase)).map(evidenceKey))) {
        if (!index.has(variant)) index.set(variant, []);
        if (!index.get(variant).includes(fact.id)) index.get(variant).push(fact.id);
      }
    }
  }
  const masked = maskPrivate(text);
  const parts = sentenceObservations(masked);
  const hints = new Map();
  if (parts.some(part => !index.has(evidenceKey(part.text)))) {
    for (const warning of inlineEvidence(masked, verified)) hints.set(warning.start, warning.reason);
  }
  return parts.map(({ text: body, start, end }) => {
    const factIds = hasPrivate(body) ? [] : index.get(evidenceKey(body)) ?? [];
    return { start, end, text: body, factIds, reason: factIds.length ? "" : issue(body, hints.get(start)) };
  });
}

export function saveEdit(workspace, q, draft, text, factIds) {
  // Preserve an unsaved draft before any edit that would replace it.
  const before = q.revisions.at(-1);
  if (draft.baseRevisionId !== q.headRevisionId) throw new Error("편집 기준이 달라졌습니다. 최신 원고를 확인하세요.");
  if ((before?.text !== draft.text && draft.text) || (before && JSON.stringify(before.factIds) !== JSON.stringify(draft.factIds))) {
    const prior = saveRevision(workspace, q.id, { ...draft, text: maskPrivate(draft.text) });
    draft.baseRevisionId = prior.id;
  }
  const revision = saveRevision(workspace, q.id, { text: maskPrivate(text), factIds, baseRevisionId: draft.baseRevisionId });
  Object.assign(draft, { text: revision.text, factIds: [...revision.factIds], baseRevisionId: revision.id, proposal: null });
  return revision;
}
