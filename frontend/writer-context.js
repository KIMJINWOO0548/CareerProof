import { getCachedReviewReport, quoteParts, reviewAnswers, reviewIsStale } from "./committee-ui.js";
import { matchRequirements } from "./research.js";

const perspectives = [
  { key: "hr", title: "인사팀", roles: ["hr", "editor"], hint: "인사 팀장·인사 담당자 관점" },
  { key: "tech", title: "실무 팀장", roles: ["tech"] },
  { key: "exec", title: "CTO", roles: ["exec"], hint: "보고서의 임원 관점" },
];
const selectedRoles = new WeakMap();

const states = { covered: "충족", weak: "부분", missing: "누락", review: "확인 필요" };
const escape = value => String(value ?? "").replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

function fitSummary(requirements, detailed = false) {
  const counts = { covered: 0, weak: 0, missing: 0, review: 0 };
  const stateOf = row => row.conditionReview && row.status !== "covered" ? "review" : row.status;
  requirements.forEach(row => { counts[stateOf(row)]++; });
  const total = requirements.length;
  const percent = total ? Math.round(100 * counts.covered / total) : null;
  const detail = detailed && total ? `
    <div class="writer-fit-counts">${Object.keys(states).filter(key => key !== "review" || counts[key])
      .map(key => `<span class="writer-fit-count" data-state="${key}">${states[key]} ${counts[key]}</span>`).join("")}</div>` : "";
  return `<section class="writer-context-card writer-fit-card">
    <h3>직무 적합도</h3>
    ${total ? `<div class="writer-fit-main">
      <div class="writer-fit-ring" style="--fit-value:${percent}%" aria-label="공고 요건 충족률 ${percent}%"><strong aria-hidden="true">${percent}%</strong></div>
      <div><strong>공고 요건 충족률</strong><p>${total}개 중 ${counts.covered}개에 확인된 근거가 있습니다.</p>
        <button class="btn secondary" type="button" data-writer-context-nav="research">상세 분석 보기</button></div>
    </div>${detail}` : `<p>공고 원문을 등록하면 경험 근거와 요건을 비교할 수 있습니다.</p>
    <button class="btn secondary" type="button" data-writer-context-nav="research">공고 분석 열기</button>`}
  </section>`;
}

function roleControls(selected) {
  return `<div class="writer-perspectives" role="group" aria-label="심사 관점">${perspectives.map(role =>
    `<button type="button" class="writer-perspective" data-writer-role="${role.key}" aria-pressed="${role.key === selected}"
      ${role.hint ? `title="${role.hint}"` : ""}>${role.title}</button>`).join("")}</div>`;
}

function emptyFeedback(message) {
  return `<section class="writer-context-card">
    <h3>평가 결과</h3><p>${message}</p>
    <button class="btn secondary" type="button" data-writer-context-nav="committee">심사 위원회 열기</button>
  </section>`;
}

function feedbackCards(personas, answer) {
  const available = personas.filter(persona => persona.valid && persona.max > 0);
  if (!available.length) return { html: emptyFeedback("이 관점에서 사용할 수 있는 평가 결과가 없습니다."), quotes: [] };
  const quotes = [];
  const points = [];
  const proposals = [];
  for (const persona of available) {
    points.push(...persona.criteria.filter(item => item.level === "L4").map(item =>
      `<li><strong>${escape(item.label)}</strong><span>${escape(persona.label)}</span></li>`));
    for (const item of persona.deductions) {
      if (item.answerId !== answer.id || !quoteParts(answer.text, item)) continue;
      const criterion = persona.criteria.find(criterion => criterion.id === item.criterionId);
      proposals.push(`<li><strong>${escape(criterion?.label)}</strong><p>${escape(item.reason)}</p>
        <p>${escape(item.fix)}</p><button class="btn ghost" type="button" data-writer-quote="${quotes.length}">본문에서 보기</button></li>`);
      quotes.push(item);
    }
  }
  const scores = available.map(persona =>
    `<li><span>${escape(persona.label)}</span><strong>${escape(persona.score)} / ${escape(persona.max)}점</strong></li>`).join("");
  return {
    html: `<section class="writer-context-card"><h3>종합 의견</h3>
      <ul class="writer-perspective-scores">${scores}</ul>
      <p>${proposals.length ? `이 문항의 수정 의견 ${proposals.length}개` : "이 문항에 인용된 수정 의견이 없습니다."}</p>
    </section>
    ${points.length ? `<section class="writer-context-card"><h3>높게 평가된 기준</h3>
      <ul class="writer-context-points">${points.join("")}</ul></section>` : ""}
    ${proposals.length ? `<section class="writer-context-card"><h3>개선 제안</h3>
      <ul class="writer-context-proposals">${proposals.join("")}</ul></section>` : ""}`,
    quotes,
  };
}

export function mountWriterContext(stage, { workspace, question, onNavigate, onQuote }) {
  const research = stage.querySelector("#writer-pane-research");
  const committee = stage.querySelector("#writer-pane-committee");
  const editor = stage.querySelector("#answer");
  if (!research || !committee) return;

  let selection = selectedRoles.get(question) ?? perspectives[0];
  let view = null;
  let quotes = [];
  committee.innerHTML = `<h2 class="writer-context-heading">심사 위원 피드백</h2>
    ${roleControls(selection.key)}
    <p class="writer-context-caption" role="status"></p>
    <div class="writer-context-feedback"></div><div class="writer-context-fit"></div>`;
  const status = committee.querySelector(".writer-context-caption");
  const feedback = committee.querySelector(".writer-context-feedback");

  function updateStatus() {
    if (!view) { status.textContent = ""; return; }
    const scope = view.report.source.scope === "application" ? "지원서 단위 평가" : "이 문항의 평가";
    const draft = editor.value === view.answer.text ? "저장된 답변 기준" : "평가 당시 답변과 편집 내용이 다릅니다.";
    status.textContent = `${scope} · ${draft}`;
  }

  function showFeedback() {
    if (!view) return;
    const data = feedbackCards(view.report.result.personas.filter(persona =>
      selection.roles.includes(persona.id)), view.answer);
    quotes = data.quotes;
    feedback.innerHTML = data.html;
    if (!feedback.querySelector('[data-writer-context-nav="committee"]')) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn ghost writer-context-open-report";
      button.dataset.writerContextNav = "committee";
      button.textContent = "전체 평가 보기";
      feedback.append(button);
    }
  }

  function navigate(event) {
    const target = event.target.closest("[data-writer-context-nav]");
    if (target) onNavigate(target.dataset.writerContextNav);
  }
  research.addEventListener("click", navigate);
  committee.addEventListener("click", navigate);
  committee.addEventListener("click", async event => {
    const role = event.target.closest("[data-writer-role]");
    if (role) {
      selection = perspectives.find(item => item.key === role.dataset.writerRole);
      selectedRoles.set(question, selection);
      committee.querySelectorAll("[data-writer-role]").forEach(button =>
        button.setAttribute("aria-pressed", String(button === role)));
      showFeedback();
      return;
    }
    const target = event.target.closest("[data-writer-quote]");
    const item = target && quotes[Number(target.dataset.writerQuote)];
    if (!item || !view) return;
    const { report, answer } = view;
    if (getCachedReviewReport(workspace) !== report || await reviewIsStale(workspace, report).catch(() => true)) {
      if (committee.isConnected) {
        view = null;
        updateStatus();
        feedback.innerHTML = emptyFeedback("평가 이후 저장된 답변 또는 근거 자료가 바뀌었습니다. 심사 화면에서 기존 결과를 확인할 수 있습니다.");
      }
      return;
    }
    if (target.isConnected) onQuote({ revisionId: answer.revisionId, start: item.start, end: item.end, quote: item.quote });
  });
  editor.addEventListener("input", updateStatus);

  const report = getCachedReviewReport(workspace);
  if (!report) feedback.innerHTML = emptyFeedback("아직 이 프로젝트의 심사 결과가 없습니다. 저장된 답변을 평가하거나 보고서를 가져올 수 있습니다.");
  else if (!report.answers.some(answer => answer.id === question.id)) {
    feedback.innerHTML = emptyFeedback("이 문항은 저장된 심사 결과에 포함되지 않았습니다.");
  } else {
    status.textContent = "평가 자료를 확인하는 중입니다.";
    reviewIsStale(workspace, report).catch(() => true).then(stale => {
      if (!committee.isConnected) return;
      const answer = reviewAnswers(workspace, report.source.drafts).find(answer => answer.id === question.id);
      if (stale || !answer || getCachedReviewReport(workspace) !== report) {
        feedback.innerHTML = emptyFeedback("평가 이후 저장된 답변 또는 근거 자료가 바뀌었습니다. 심사 화면에서 기존 결과를 확인할 수 있습니다.");
      } else {
        view = { report, answer };
        showFeedback();
      }
      updateStatus();
    });
  }
  const requirements = matchRequirements(workspace);
  research.innerHTML = fitSummary(requirements, true);
  committee.querySelector(".writer-context-fit").innerHTML = fitSummary(requirements);
}
