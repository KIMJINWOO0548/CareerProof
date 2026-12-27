import { agreesWithFact, latinWords, sentenceObservations } from "./analysis.js";
import { numericClaimChecker } from "./workspace.js";

// Suggestions only. Intentions, questions and reflections need not be statements of past work.
const action = /개발|구현|설계|개선|도입|분석|제작|구축|관리|담당|운영|수행|기획|배포|작성|제공|참여|기여|달성|검증|확인|수상|해결|자동화|측정|단축|감소|증가|절감|조정|조사|주도|수정|총괄|전환|출시|계약|합격|재현|수료|이수|취득|근무|적용|진행|향상|최적화|이끌|만들|줄였|늘렸|맡았|낮췄|높였/u;
const completed = /(?:했|하였|됐|되었|맡았|만들었|높였|낮췄|늘렸|줄였|왔|었|았)(?:습니다|다|어요)|(?:함|완료|담당|수상|취득|근무|개발|구현|구축|운영|달성|절감|단축|개선)[.!。]?$|(?:담당|운영|관리|근무)하고 있습니다/u;

function withNames(statement) {
  const names = latinWords(statement.text).filter(word => /[A-Z+#]|[a-z]\d/u.test(word)).map(word => word.toLowerCase());
  // A common tool alone does not link claims about different work.
  const meaningful = word => !/(?:습니다|었다|였다|했어요|었으며|었고)$/u.test(word);
  const scope = statement.scope.filter(meaningful);
  const topics = statement.topics.filter(meaningful);
  return scope.length ? { ...statement, names, scope, topics } : { ...statement, names, scope: names, topics: names };
}

function comparableText(text) {
  return text.normalize("NFKC").replace(/\s+/gu, "").replace(/[.!。]+$/u, "");
}

export function inlineEvidence(text, facts) {
  if (!text.trim()) return [];
  const verified = facts.filter(fact => fact.verified === true);
  const unsupported = numericClaimChecker(verified);
  const byTopic = new Map();
  const exact = new Set();
  for (const fact of verified) {
    for (const sentence of sentenceObservations(fact.text)) {
      for (const statement of sentence.statements) {
        exact.add(comparableText(statement.text));
        const proof = withNames(statement);
        for (const cue of proof.scope) {
          if (!byTopic.has(cue)) byTopic.set(cue, []);
          byTopic.get(cue).push(proof);
        }
      }
    }
  }

  function checkStatement(statement) {
    if (statement.qualifier || !action.test(statement.text) || !completed.test(statement.text) ||
        exact.has(comparableText(statement.text))) return "";
    const claim = withNames(statement);
    let reason = "연결한 사실에서 이 문장의 근거를 찾지 못했습니다. 맡은 일과 결과를 대조해 보세요.";
    for (const proof of new Set(claim.scope.flatMap(cue => byTopic.get(cue) ?? []))) {
      if (!claim.names.every(name => proof.names.includes(name))) continue;
      if (agreesWithFact(claim, proof)) return "";
      if (claim.actor !== proof.actor) reason = "연결한 사실과 수행 주체가 다릅니다. 누가 맡은 일인지 확인하세요.";
      else if (claim.direction && proof.direction && claim.direction !== proof.direction) {
        reason = "연결한 사실과 변화 방향이 다릅니다. 증가와 감소를 확인하세요.";
      }
    }
    return reason;
  }

  const warnings = [];
  for (const { start, end, text: sentence, statements } of sentenceObservations(text)) {
    const number = unsupported(sentence);
    let reason = number ? "연결한 사실에서 ‘" + number.token + "’을 찾지 못했습니다. 수치와 단위를 확인하세요." : "";
    for (const statement of statements) {
      if (reason) break;
      reason = checkStatement(statement);
    }
    if (!reason) continue;
    if (!verified.length) reason = "이 문장을 뒷받침할 확인된 사실을 연결해 주세요.";
    warnings.push({ start, end, reason });
  }
  return warnings;
}

// Sentence ranges never overlap. Preserve existing word-level highlights inside each range.
export function mirrorParts(text, ranges, warnings) {
  const changes = new Map();
  for (const { start, end, level } of ranges) {
    for (const [offset, delta] of [[start, 1], [end, -1]]) {
      if (!changes.has(offset)) changes.set(offset, { fail: 0, warn: 0 });
      changes.get(offset)[level] += delta;
    }
  }
  const offsets = [0, text.length, ...changes.keys()];
  for (const item of warnings) offsets.push(item.start, item.end);
  const boundaries = [...new Set(offsets)].sort((a, b) => a - b);
  let index = 0;
  let failures = 0;
  let suggestions = 0;
  return boundaries.slice(0, -1).map((start, i) => {
    const end = boundaries[i + 1];
    while (index < warnings.length && warnings[index].end <= start) index++;
    const warning = warnings[index]?.start <= start ? index : undefined;
    failures += changes.get(start)?.fail ?? 0;
    suggestions += changes.get(start)?.warn ?? 0;
    const level = failures ? "fail" : suggestions ? "warn" : undefined;
    return { text: text.slice(start, end), level, warning };
  });
}

export function mountInlineEvidence(stage, editor, mirror) {
  const trigger = stage.querySelector("[data-evidence-next]");
  const hint = stage.querySelector("#writer-evidence-hint");
  const note = stage.querySelector("#writer-evidence-note");
  const reason = note.querySelector("[data-evidence-reason]");
  const dismiss = note.querySelector("[data-evidence-close]");
  let warnings = [];
  let active = -1;
  const marks = index => mirror.querySelectorAll('[data-evidence-warning="' + index + '"]');

  function close() {
    if (active >= 0) for (const mark of marks(active)) mark.classList.remove("is-active");
    active = -1;
    note.hidden = true;
    reason.textContent = "";
    trigger.setAttribute("aria-expanded", "false");
    trigger.querySelector("span").textContent = "근거 확인 " + warnings.length + "건";
    trigger.hidden = !warnings.length;
  }

  function update(facts) {
    warnings = inlineEvidence(editor.value, facts);
    close();
    hint.textContent = warnings.length ? "근거 확인이 필요한 문장이 " + warnings.length +
      "개 있습니다. 강조된 문장을 누르거나 Tab 키로 근거 확인 버튼에 이동하세요." : "";
    editor.setAttribute("aria-describedby", warnings.length ? "counter writer-evidence-hint" : "counter");
    return warnings;
  }

  function show(index, navigate, pointerY) {
    if (!warnings[index]) return;
    if (active >= 0) for (const mark of marks(active)) mark.classList.remove("is-active");
    active = index;
    const spans = marks(active);
    for (const mark of spans) mark.classList.add("is-active");
    const frame = editor.getBoundingClientRect();
    const first = spans[0]?.getClientRects()[0];
    const offset = first ? first.top - frame.top : 0;
    if (navigate && (offset < 0 || offset > frame.height * 0.65)) {
      editor.scrollTop = Math.max(0, editor.scrollTop + offset - frame.height * 0.2);
      mirror.scrollTop = editor.scrollTop;
    }
    const top = pointerY ?? spans[0]?.getClientRects()[0]?.top ?? frame.top;
    note.classList.toggle("is-above", top - frame.top > frame.height / 2);
    note.hidden = false;
    reason.textContent = "근거 확인 " + (index + 1) + "/" + warnings.length + " · " + warnings[index].reason;
    trigger.setAttribute("aria-expanded", "true");
    trigger.querySelector("span").textContent = warnings.length === 1 ? "근거 안내 닫기" : "다음 근거 확인";
  }

  function showAtCaret(event) {
    const position = editor.selectionStart;
    const index = warnings.findIndex(item => item.start <= position && position <= item.end);
    // A click in the blank area after a wrapped line can put the caret at its last character.
    const inside = rect => event.clientX >= rect.left && event.clientX <= rect.right &&
      event.clientY >= rect.top - 6 && event.clientY <= rect.bottom + 6;
    if (index < 0 || editor.selectionEnd !== position ||
        (event.detail && ![...marks(index)].some(mark => [...mark.getClientRects()].some(inside)))) {
      close();
      return false;
    }
    show(index, false, event.detail ? event.clientY : undefined);
    return true;
  }

  function dismissNote() {
    close();
    editor.focus({ preventScroll: true });
  }
  trigger.addEventListener("click", () => {
    if (active === 0 && warnings.length === 1) dismissNote();
    else if (warnings.length) show((active + 1) % warnings.length, true);
  });
  dismiss.addEventListener("click", dismissNote);
  editor.closest(".writer-editor").addEventListener("keydown", event => {
    if (active < 0 || event.isComposing) return;
    if (event.key === "Escape") {
      event.stopPropagation();
      event.preventDefault();
      dismissNote();
    } else if (event.target === editor && !["Tab", "Shift", "Control", "Alt"].includes(event.key)) close();
  });
  return { update, close, showAtCaret };
}
