import { annotate, needsCorrection, selectedFacts } from "./proof-draft.js";
import { maskPrivate } from "./proof-privacy.js";
import { parseJobDescription, termsIn } from "./research.js";

const roles = /총괄|주도|팀장|담당|책임자|단독|직접|제가|맡았|리드|\b(?:led|managed|owned)\b/iu;
const amounts = /\d+(?:[.,]\d+)*\s*(?:%p?|건|개월|개|명|회|초|시간|년|배|원|ms|tests?\b)/giu;
const normalizeAmount = value => value.replace(/\s+/gu, "").toLowerCase();
const styles = {
  job: ["직무 요건을 구체적인 선택과 검증 방법으로 설명하는지 봅니다.", "어떤 문제였는지", "직접 선택한 방법", "검증 기록과 한계"],
  followup: ["수치와 역할의 범위를 확인합니다.", "내가 한 일", "기록과 측정 조건", "팀 성과와 내 기여 구분"],
  behavioral: ["타인과의 협업 과정에서 내 판단을 설명하는지 봅니다.", "공동 목표", "의견을 조율한 행동", "확인할 수 있는 변화"],
  english: ["짧고 쉬운 영어로 경험을 근거와 함께 설명하는지 봅니다.", "State the task.", "Give one detail.", "Explain the result."],
};

function englishExample(text) {
  const tech = termsIn(text).find(term => /^[a-z][\w.+# -]{0,30}$/iu.test(term));
  // Translate only a completed test count, without inferring who ran it or whether it passed.
  const test = text.match(/(?:^|[.!?]\s+)(?:수정 후\s+)?(동일한 조건에서\s+)?(회귀\s*)?(?:테스트|시험)\s*(\d+)건을\s*(?:수행|진행|실시)(?:했|해\s+[^.!?]{1,60}여부를 확인했)습니다[.]?(?:$|\s)/u);
  const topic = tech ?? (test?.[2] ? "regression testing" : "");
  return [
    topic ? `My example is about ${topic}.` : "Here is one example from my application.",
    test ? `The record shows ${test[3]} ${test[3] === "1" ? "test" : "tests"}.` : "I will stick to the recorded facts.",
    test?.[1] ? "The conditions stayed the same." : "Let me explain the evidence step by step.",
  ];
}

export function interviewQuestions(input) {
  const facts = selectedFacts(input);
  const parts = annotate(maskPrivate(input.text), facts);
  const posting = parseJobDescription(maskPrivate(input.posting));
  const requirement = posting.requirements[0]?.text ?? posting.duties[0]?.text;
  const [intent, ...outline] = styles[input.mode];
  const linked = facts.filter(f => parts.some(s => s.factIds.includes(f.id)));
  const questions = (linked.length ? linked : [null]).slice(0, 5).map(f => {
    const excerpt = f ? parts.filter(s => s.factIds.includes(f.id)).map(s => s.text) : [];
    const detail = excerpt.join(" ").match(amounts)?.[0];
    const title = termsIn(excerpt.join(" "))[0];
    const prompts = {
      job: requirement ? `공고의 ‘${requirement.slice(0, 160)}’와 관련해 어떤 기술적 판단을 내렸고, 대안과 어떻게 비교했나요?` :
        `‘${maskPrivate(input.question).slice(0, 100)}’에 쓴 방법을 다른 상황에서도 선택할까요?`,
      followup: detail ? `‘${detail}’의 측정 기준은 무엇이며 본인이 직접 맡은 범위는 어디까지인가요?` : "이 답변에서 직접 한 일과 팀이 맡은 일을 어떻게 구분하나요?",
      behavioral: "이 경험에서 동료와 의견이 달랐다면, 무엇을 기준으로 조율했나요?",
      english: title && /^[a-z][a-z0-9.+# -]*$/iu.test(title) ?
        `How does your example relate to ${title}?` : "What is one example from your application?",
    };
    const example = !f ? [] : input.mode === "english" ? englishExample(excerpt.join(" ")) : excerpt.length <= 4 ? excerpt : [];
    return { question: prompts[input.mode], intent, factIds: f ? [f.id] : [], outline, example };
  });
  return { questions };
}

export function practiceInput(input, card) {
  const selectedIds = card.factIds.filter(id => input.selectedIds.includes(id));
  const facts = input.facts.filter(f => selectedIds.includes(f.id));
  const text = annotate(input.text, facts).filter(c => c.factIds.length).map(c => c.text).join(" ");
  return { question: card.question, mode: input.mode, facts, selectedIds, text: selectedIds.length ? text : maskPrivate(input.text) };
}

export function evaluateAnswer(input) {
  const facts = selectedFacts(input).filter(f => !needsCorrection(f.text));
  const answer = maskPrivate(input.answer).trim();
  const text = maskPrivate(input.text);
  const question = maskPrivate(input.question);
  const english = input.mode === "english";
  const parts = annotate(answer, facts);
  const supported = new Set();
  if (english) {
    const source = annotate(text, facts);
    for (const fact of facts) {
      const excerpt = source.filter(part => part.factIds.includes(fact.id)).map(p => p.text).join(" ");
      if (excerpt) for (const line of englishExample(excerpt)) supported.add(line);
    }
  }
  const matched = [];
  const misses = [];
  for (const part of parts) {
    if (part.factIds.length || supported.has(part.text)) matched.push(part);
    else misses.push(part);
  }
  const feedback = [];
  const followups = [];
  const grounding = parts.length ? Math.round(100 * (1 - misses.length / parts.length)) : 0;
  const claimed = new Set((answer.match(amounts) ?? []).map(normalizeAmount));
  for (const part of matched) {
    const count = supported.has(part.text) && part.text.match(/(\d+) tests?\b/u);
    if (count) claimed.add(`${count[1]}건`);
  }
  const missing = (text.match(amounts) ?? []).find(n => !claimed.has(normalizeAmount(n)));
  if (missing) {
    feedback.push(`자소서의 ‘${missing}’을 설명하지 않았습니다. 측정 방식과 범위를 확인하세요.`);
    followups.push(`‘${missing}’을 확인할 수 있는 기록은 무엇인가요?`);
  }
  if (roles.test(text) && !roles.test(answer)) {
    feedback.push("자소서에 쓴 본인의 역할 설명이 빠졌습니다.");
    followups.push("어디까지 직접 맡았고 어떤 일은 팀원이 맡았나요?");
  }
  for (const part of misses.slice(0, 3)) {
    feedback.push(part.reason);
    const amount = part.text.match(amounts)?.[0];
    const role = part.text.match(roles)?.[0];
    if (amount) followups.push(`답변의 ‘${amount}’은 어떤 기준으로 측정하거나 집계했나요? 원본 기록은 어디에 있나요?`);
    if (role) followups.push(`‘${part.text.slice(0, 100)}’에서 직접 맡은 일과 팀원의 역할을 어떻게 구분하나요?`);
    if (!amount && !role) followups.push(`‘${part.text.slice(0, 100)}’의 근거를 어떤 문서에서 확인할 수 있나요?`);
  }
  const length = english ? (parts.length >= 3 && parts.length <= 4 && parts.every(p =>
    p.text.split(/\s+/u).length <= 16 && /[a-z]/iu.test(p.text) && !/[가-힣]/u.test(p.text)) ? 100 : 0) :
    answer.length >= 25 && answer.length <= 600 ? 100 : 0;
  if (!length) feedback.push(english ? "영어 3~4문장으로, 문장당 16단어 이내로 연습하세요." : "결론과 검증 근거를 25~600자로 정리하세요.");
  const grounded = matched.map(part => part.text).join(" ");
  const specificity = grounded.match(amounts) || termsIn(grounded).length || /측정|검증|시험|테스트|기록|구현|설계|조율|tests?/iu.test(grounded) ? 100 : 0;
  if (!specificity) feedback.push("기록에 남은 행동과 결과를 구체적으로 설명하세요.");
  const cues = termsIn(question);
  const aligned = {
    job: /기술|설계|구현|선택|검증|분석|개발|대안/u,
    followup: /기준|측정|조건|기록|역할|담당|수행|검증/u,
    behavioral: /동료|팀원|협업|조율|소통|합의|의견/u,
    english: /\b(?:example|task|role|result|record)\b/iu,
  }[input.mode];
  const intent = aligned.test(answer) && (!cues.length || cues.some(t => termsIn(answer).includes(t))) && !missing ? 100 : 0;
  if (!intent) feedback.push("질문에서 묻는 대상에 대한 결론부터 말해 보세요.");
  if (!feedback.length) feedback.push("연결한 기록과 일치합니다. 같은 조건에서 결과를 재현하는 방법도 준비하세요.");
  if (!followups.length) followups.push("같은 상황이 다시 주어진다면 어떤 선택을 바꾸겠습니까?");
  return {
    score: Math.round((grounding + specificity + length + intent) / 4),
    grounding, specificity, length, intent, feedback: [...new Set(feedback)], followups: [...new Set(followups)],
  };
}
