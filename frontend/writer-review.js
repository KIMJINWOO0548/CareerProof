import { scoreText } from "./analysis.js";
import { unsupportedNumericClaim } from "./workspace.js";
import { mirrorParts, mountInlineEvidence } from "./inline-evidence.js";

const labels = {
  cliche_phrase: "상투 표현", abstract_phrase: "추상 표현", repeated_connector: "접속어 반복",
  repeated_ending: "종결 표현 반복", nested_through: "수단 표현 중첩", uniform_sentence_lengths: "문장 길이 반복", symbol_density: "기호 과다",
};
const escapeHTML = value => String(value).replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

export function highlightAnswer(editor, start, end) {
  editor.focus({ preventScroll: true });
  editor.setSelectionRange(start, end);
  const mirror = editor.previousElementSibling;
  if (mirror?.classList.contains("editor-mirror")) {
    const range = document.createRange();
    const walker = document.createTreeWalker(mirror, NodeFilter.SHOW_TEXT);
    let offset = start;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (offset >= node.length) { offset -= node.length; continue; }
      range.setStart(node, offset);
      range.setEnd(node, offset + 1);
      const rect = range.getBoundingClientRect();
      const frame = mirror.getBoundingClientRect();
      editor.scrollTop = Math.max(0, editor.scrollTop + rect.top - frame.top - editor.clientHeight / 3);
      mirror.scrollTop = editor.scrollTop;
      break;
    }
  }
  editor.scrollIntoView({ block: "nearest" });
}

export function writingIssues(text, score, facts) {
  const offsets = [0];
  for (const point of text) offsets.push(offsets.at(-1) + point.length);
  const issues = score.highlights.map(item => ({
    ...item, start: offsets[item.start], end: offsets[item.end],
    label: labels[item.rule] ?? "표현 점검", level: "warn",
  }));
  const unsupported = unsupportedNumericClaim(text, facts);
  if (unsupported && Number.isInteger(unsupported.start) && Number.isInteger(unsupported.end)) {
    issues.unshift({
      ...unsupported, label: "수치 근거 부족", level: "fail",
      reason: `연결한 사실에서 ‘${unsupported.token}’을 확인할 수 없습니다.`,
    });
  }
  return issues.slice(0, 10).map(issue => {
    const { start, end, rule, level } = issue;
    const match = rule === "repeated_connector" && /^또한[,，]?$/u.test(text.slice(start, end));
    const removable = match && text.slice(end).match(/^[,，]?[ \t]+(?=[^\r\n\s])/u);
    const replacementEnd = removable ? end + removable[0].length : end;
    const quote = text.slice(start, replacementEnd);
    return { ...issue, end: replacementEnd, quote, replacement: removable ? "" : null,
      id: JSON.stringify([rule ?? level, start, replacementEnd, quote]) };
  });
}

export function mountWriterReview(stage, workspace, question, draft, onShowEditor = () => {}) {
  const editor = stage.querySelector("#answer");
  const mirror = stage.querySelector(".editor-mirror");
  const evidence = mountInlineEvidence(stage, editor, mirror);
  const metrics = stage.querySelector(".writer-metrics");
  const list = stage.querySelector(".writer-findings");
  draft.dismissedFindings ??= new Set();
  const dismissed = draft.dismissedFindings;
  let cursor = null;
  let issues = [];
  let composing = false;
  const syncScroll = () => { mirror.scrollTop = editor.scrollTop; mirror.scrollLeft = editor.scrollLeft; };

  function updateMetrics(score) {
    const external = editor.value === question.revisions.find(item => item.id === question.headRevisionId)?.text &&
      (workspace.externalReviews ?? []).findLast(entry =>
        entry.kind === "ai_detection" && entry.questionId === question.id && entry.revisionId === question.headRevisionId);
    const specificity = score.abstain ? null : score.axes.specificity_deficit;
    const canScore = ["self_intro", "career_desc"].includes(question.kind);
    const detail = specificity === null
      ? (canScore ? "<small>구체성 점수는 300자부터 표시합니다.</small>" : "")
      : `<div>구체성 <strong>${40 - specificity} / 40</strong><small>연결된 사실 기준</small></div>`;
    metrics.innerHTML = detail + (external
      ? `<div>AI 탐지율 <strong>${external.score}%</strong><small>${escapeHTML(external.provider)}</small></div>`
      : "");
  }

  function underline(warnings) {
    const ranges = issues.flatMap(issue => issue.rule === "repeated_ending"
      ? [...editor.value.slice(issue.start, issue.end).matchAll(/(?:했습니다|하였습니다|됐습니다|되었습니다|하겠습니다|합니다|됩니다|입니다|있습니다|습니다)(?=[.!?。！？…"'”’」』)\]\r\n]|$)/gu)]
        .map(match => ({ ...issue, start: issue.start + match.index, end: issue.start + match.index + match[0].length }))
      : [issue]);
    mirror.innerHTML = mirrorParts(editor.value, ranges, warnings).map(part => {
      const text = escapeHTML(part.text);
      const mark = part.level ? ' class="writer-underline" data-level="' + part.level + '"' : "";
      const warning = part.warning === undefined ? "" : ' data-evidence-warning="' + part.warning + '"';
      return mark || warning ? "<span" + mark + warning + ">" + text + "</span>" : text;
    }).join("") + (editor.value.endsWith("\n") ? " " : "");
    syncScroll();
  }

  function choose(index, move) {
    const issue = issues[index];
    if (!issue) return;
    cursor = issue.id;
    const cards = [...list.querySelectorAll(".writer-finding")];
    cards.forEach((card, i) => { card.classList.toggle("is-selected", i === index); });
    if (move) {
      onShowEditor();
      highlightAnswer(editor, issue.start, issue.end);
    }
    else {
      const tab = stage.querySelector("#writer-tab-review");
      if (tab?.getAttribute("aria-selected") === "false") tab.click();
      cards[index]?.scrollIntoView({ block: "nearest" });
    }
  }

  function update() {
    if (composing) return;
    const facts = workspace.facts.filter(fact => fact.verified && draft.factIds.includes(fact.id));
    const score = scoreText(editor.value, { kind: question.kind, facts });
    updateMetrics(score);
    issues = writingIssues(editor.value, score, facts).filter(issue => !dismissed.has(issue.id));
    stage.querySelector("[data-issue-count]").textContent = issues.length ? `${issues.length}건` : "";
    const warnings = evidence.update(facts);
    underline(warnings);
    list.innerHTML = issues.length ? issues.map((issue, i) => `
      <li class="writer-finding${cursor === issue.id ? " is-selected" : ""}" data-finding-card="${i}">
        <span class="badge ${issue.level === "fail" ? "danger" : "warning"}">${escapeHTML(issue.label)}</span>
        <button class="writer-quote" type="button" data-finding="${i}" title="본문에서 보기">${escapeHTML([...issue.quote].slice(0, 130).join("") + ([...issue.quote].length > 130 ? "…" : ""))}</button>
        <p>${escapeHTML(issue.reason)}</p>
        <div class="cta-row">${issue.replacement === null
          ? `<button class="btn secondary" type="button" data-finding="${i}">본문에서 수정</button>`
          : `<button class="btn secondary" type="button" data-replace="${i}" ${editor.readOnly ? "disabled" : ""}>교체 제안 적용</button>`}
          <button class="btn ghost" type="button" data-ignore="${i}">무시</button></div>
        ${issue.replacement === null ? "" : '<small>문장 첫 접속어를 삭제합니다.</small>'}
      </li>`).join("")
      : warnings.length ? '<li class="writer-empty">본문에서 강조된 문장을 선택해 근거를 확인하세요.</li>'
      : `<li class="writer-empty">${editor.value.trim()
        ? '<svg viewBox="0 0 24 24" class="study-icon" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/></svg>지금 표시할 수정 제안이 없습니다.'
        : "답변을 입력하면 점검 결과가 표시됩니다."}</li>`;
    const questions = stage.querySelector(".writer-questions");
    questions.hidden = !editor.value.trim() || !score.questions.length;
    questions.querySelector("ul").innerHTML = score.questions.map(question => `<li>${escapeHTML(question)}</li>`).join("");
  }

  list.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) {
      const card = event.target.closest("[data-finding-card]");
      if (card && !getSelection()?.toString()) choose(Number(card.dataset.findingCard), true);
      return;
    }
    const { finding, replace, ignore } = button.dataset;
    if (finding !== undefined) choose(Number(finding), true);
    if (replace !== undefined && !editor.readOnly) {
      const issue = issues[Number(replace)];
      if (editor.value.slice(issue.start, issue.end) !== issue.quote) return;
      highlightAnswer(editor, issue.start, issue.end);
      // Use the browser's edit command to keep the replacement in its undo history.
      if (!document.execCommand("delete")) {
        editor.setRangeText(issue.replacement, issue.start, issue.end, "end");
        editor.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }
    if (ignore !== undefined) {
      const i = Number(ignore);
      dismissed.add(issues[i].id);
      update();
      const next = list.querySelectorAll(".writer-quote");
      (next[Math.min(i, next.length - 1)] ?? stage.querySelector("#writer-inspector-title")).focus();
    }
  });
  editor.addEventListener("scroll", syncScroll);
  editor.addEventListener("click", event => {
    if (composing || evidence.showAtCaret(event)) return;
    const position = editor.selectionStart;
    const matching = issues.map((issue, index) => ({ issue, index }))
      .filter(({ issue }) => issue.start <= position && issue.end >= position)
      .sort((a, b) => Number(b.issue.level === "fail") - Number(a.issue.level === "fail"));
    if (matching.length) choose(matching[0].index, false);
  });
  editor.addEventListener("compositionstart", () => { composing = true; evidence.close(); editor.classList.add("is-composing"); });
  editor.addEventListener("compositionend", () => { composing = false; editor.classList.remove("is-composing"); update(); });
  return { update };
}
