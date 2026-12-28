import { countText, scoreText, sentenceObservations } from "./analysis.js";
import { matchRequirements, requirementLevel, termsIn } from "./research.js";
import { annotate, needsCorrection, rewrite, selectedFacts } from "./proof-draft.js";
import { hasPrivate, maskPrivate } from "./proof-privacy.js";

const ratio = (n, total) => total ? Math.round(100 * n / total) : 0;

export function reviewDraft(input, rule = {}) {
  const facts = selectedFacts(input).filter(f => !needsCorrection(f.text));
  const text = maskPrivate(input.text);
  const claims = annotate(text, facts);
  const issues = claims.filter(c => c.reason).map(({ start, end, reason }) => ({ start, end, reason }));
  const risk = ratio(issues.length, claims.length);
  const linked = claims.filter(c => c.factIds.length);
  const used = facts.filter(f => linked.some(c => c.factIds.includes(f.id)));
  const matches = matchRequirements({
    research: { jdText: maskPrivate(input.posting) }, questions: [],
    facts: used.map(f => ({
      ...f, source: f.source || "확인한 경험",
      text: linked.filter(c => c.factIds.includes(f.id)).map(c => c.text).join("\n"),
    })),
  }).filter(r => requirementLevel(r) !== "unclassified");
  const hasRequired = matches.some(r => requirementLevel(r) === "required");
  const requirements = matches.map(row => {
    const level = requirementLevel(row);
    // A technology and a completed action may refer to different tasks.
    // Only cite verified spans that support a condition of this requirement.
    const tool = row.text.match(/^(\S+?)(?:으로|로)\s/u)?.[1];
    const missingTool = tool && termsIn(tool).some(term => row.missingTerms.includes(term));
    const factIds = missingTool ? [] : [...new Set(row.recommended.map(m => m.factId))];
    const status = !factIds.length ? "missing" : row.status === "covered" ? "covered" : "partial";
    return { text: row.text, level, scored: !hasRequired || level === "required", status, factIds, reason: row.reason };
  });
  const rows = requirements.filter(r => r.scored);
  const covered = rows.filter(r => r.status === "covered").length;
  const partial = rows.filter(r => r.status === "partial").length;
  const fit = rows.length ? ratio(covered + partial / 2, rows.length) : null;
  const specific = linked.filter(c => /\d|검증|담당|테스트|측정|개발|분석|설계|구현|개선|운영/u.test(c.text) || termsIn(c.text).length);
  const specificity = ratio(specific.length, claims.length);
  const { violations } = countText(text, { ...rule, maxChars: input.limit });
  const style = scoreText(text, { facts: used });
  const writing = !claims.length || violations.length ? 0 :
    Math.max(0, (/[.!?。]$/u.test(text.trim()) ? 100 : 70) - (style.axes.pattern ?? 0) - (style.axes.cliche ?? 0));
  const axes = [specificity, Math.round(writing), 100 - risk];
  if (fit !== null) axes.push(fit);
  const score = claims.length ? Math.round(axes.reduce((sum, value) => sum + value, 0) / axes.length) : 0;
  const pass = score >= 70 && covered > 0 && !issues.length && !violations.length;
  const main = claims[0] ?? { start: 0, end: 0, text: "", factIds: [] };
  const focus = claims.find(c => c.reason) ?? main;
  const missing = rows.find(r => r.status !== "covered");
  const topic = new Set(termsIn(maskPrivate(input.question)));
  const relevant = used.find(f => termsIn(f.text).some(term => topic.has(term)));
  const shape = s => s.replace(/\d+(?:[,.]\d+)*/gu, "#").replace(/\s+/gu, "");
  const candidates = facts.filter(f => !hasPrivate(f.text)).flatMap(f => sentenceObservations(f.text));
  function feedback(persona, comment, claim, mode) {
    const { start, end } = claim;
    const proof = facts.find(f => claim.factIds.includes(f.id));
    let suggestion = "";
    if (proof) {
      try { suggestion = rewrite(claim, proof, mode); }
      catch { /* A manual edit is safer than inventing a missing detail. */ }
    } else {
      // A numerical correction must keep the original subject, verb and units.
      // If the recorded value is ambiguous, ask for a manual choice instead.
      const originals = new Set(candidates.filter(part => shape(part.text) === shape(claim.text)).map(part => part.text));
      if (originals.size === 1) suggestion = [...originals][0];
      else if (!originals.size && facts.length === 1 && !hasPrivate(facts[0].text) && !linked.length) {
        suggestion = facts[0].text;
      }
    }
    return { persona, comment, start, end, suggestion };
  }
  return {
    score, pass, fit, requirements, specificity, writing: Math.round(writing), risk, issues,
    feedback: [
      feedback("채용담당자", violations.length ? violations.join(" ") :
        main.text.length > 80 ? "첫 문장이 깁니다. 10초 안에 역할이 보이도록 줄이세요." :
        main.factIds.length ? "첫 문장에 확인한 근거가 있습니다. 담당한 일이 먼저 보이는지 확인하세요." :
        "첫 문장에 직접 맡은 일과 확인 가능한 출처를 연결하세요.", main, "short"),
      feedback("현업 팀장", missing ? "충족을 확인하지 못한 요건 · " + missing.text :
        rows.length ? "요건에 대응하는 행동을 어떤 환경에서 했는지 확인하세요." : "직무 요건이 없어 적합도를 판단할 수 없습니다. 공고를 확인하세요.",
      linked.find(c => c.factIds.includes(relevant?.id)) ?? focus, "rewrite"),
      feedback("임원", linked.some(c => /\d/u.test(c.text)) ?
        "결과의 측정 기준과 본인의 기여가 구분되는지 확인하세요." : "본인을 뽑을 이유가 드러나도록 확인한 결과와 기여를 연결하세요.",
      claims.at(-1) ?? main, "long"),
      feedback("회의론자", focus.reason || "원문과 일치합니다. 수치와 수행 주체를 원자료로 설명할 수 있는지 점검하세요.", focus, "rewrite"),
    ],
  };
}
