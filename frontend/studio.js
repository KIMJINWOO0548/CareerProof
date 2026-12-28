import { maskPrivate } from "./proof-privacy.js";
import { runProofTool } from "./proof-tools.js";
import { experienceView } from "./studio-experience.js";
import { editorView } from "./studio-editor.js";
import { reviewView } from "./studio-review.js";
import { interviewView } from "./studio-interview.js";
import { companyView } from "./studio-company.js";

const sessions = new WeakMap();
const phases = ["공고 분석", "경험 매칭", "초안 작성", "심사", "면접 준비"];
const shortNames = ["공고", "경험", "초안", "심사", "면접"];

export function studioNavigation(step) {
  return `<nav class="proof-navigation" aria-label="지원 준비 단계">
    <div class="proof-phases">${phases.map((name, i) =>
      `<button type="button" data-phase="${i + 1}" ${step === i + 1 ? 'aria-current="step"' : ""}>
        <span></span><span class="phase-name">${name}</span><span class="phase-short">${shortNames[i]}</span>
      </button>`).join("")}</div>
    <button type="button" data-tab-step="6" ${step === 6 ? 'aria-current="page"' : ""}>기업 분석</button>
  </nav>`;
}

// The ledger and revisions are persistent. Permission to use a fact for a new
// generation belongs to this project and role in this session only.
export function studioSession(workspace, questions) {
  const scope = JSON.stringify([workspace.role, workspace.research?.jobPosting?.roleScope?.selected]);
  let session = sessions.get(workspace);
  if (session?.scope !== scope) {
    const step = questions.some(q => q.headRevisionId) ? 3 : workspace.research?.jdText ? 2 : 1;
    session = { scope, step, selected: new Set() };
    sessions.set(workspace, session);
  }
  const available = new Set(workspace.facts.filter(f => f.verified).map(f => f.id));
  session.checkedOn = workspace.research?.jobPosting?.checkedOn ?? "";
  for (const id of session.selected) if (!available.has(id)) session.selected.delete(id);
  return session;
}

function postingView({ workspace, root, escape: esc, navigate, go }) {
  const text = workspace.research?.jdText ?? "";
  const { requirements, questions } = runProofTool("parse_posting", { text });
  const groups = [["required", "자격요건"], ["preferred", "우대사항"], ["unclassified", "구분 확인"]];
  root.innerHTML = `<div class="proof-row"><h2>${esc(maskPrivate(workspace.company))} · ${esc(maskPrivate(workspace.role))}</h2>
    <button class="btn secondary" data-posting>공고 가져오기 · 수정</button></div>
    ${groups.map(([level, title]) => {
      const rows = requirements.filter(r => r.level === level);
      return rows.length ? `<section class="proof-section"><h3>${title}</h3><ul>${rows.map(r => `<li>${esc(r.text)}</li>`).join("")}</ul></section>` : "";
    }).join("")}
    <section class="proof-section"><h3>공고에서 찾은 문항</h3>
    ${questions.length ? `<ol>${questions.map(q => `<li>${esc(q.title)} · ${q.limit ? q.limit + "자" : "제한 미확인"}</li>`).join("")}</ol>` :
      "<p>공고에서 문항을 찾지 못했습니다. 공고 원문과 연습 문항을 구분해 확인하세요.</p>"}</section>
    <button class="btn primary" data-start>${text ? "경험 매칭으로" : "공고 입력하기"}</button>`;
  root.querySelector("[data-posting]").onclick = () => navigate("research");
  root.querySelector("[data-start]").onclick = () => text ? go(2) : navigate("research");
}

const views = { 1: postingView, 2: experienceView, 3: editorView, 4: reviewView, 5: interviewView, 6: companyView };

export function mountStudio(stage, options) {
  const { workspace, questions, draftOf } = options;
  const session = studioSession(workspace, questions);
  const { selected } = session;
  // Restore only the completion marker. Fact selection and practice stay in memory.
  session.reviewed = options.reviewed ? signature() : undefined;
  let cleanup;
  function go(step, target) {
    options.notify();
    const view = stage.querySelector(".proof-studio");
    if (!view || view.querySelector(".proof-body[aria-busy]")) return;
    const show = () => {
      if (!view.isConnected) return;
      session.step = step;
      paint(target);
      stage.scrollTop = 0;
      if (!target) stage.querySelector(".proof-body").focus({ preventScroll: true });
    };
    if (![2, 4, 6].includes(step)) return show();
    const feedback = document.createElement("p");
    feedback.setAttribute("role", "status");
    feedback.textContent = { 2: "경험과 요건을 맞추는 중…", 4: "문장별 근거와 점수를 확인하는 중…", 6: "공고와 자료를 대조하는 중…" }[step];
    for (const nav of view.querySelectorAll("nav")) nav.inert = true;
    const body = view.querySelector(".proof-body");
    body.setAttribute("aria-busy", "true");
    body.replaceChildren(feedback);
    stage.scrollTop = 0;
    requestAnimationFrame(() => requestAnimationFrame(show));
  }
  function progress() {
    const written = Boolean(questions.length && questions.every(q => draftOf(q).text.trim()));
    const current = session.reviewed || session.practiced ? signature() : null;
    const complete = [false, Boolean(workspace.research?.jdText?.trim()), selected.size > 0, written,
      written && current && session.reviewed === current, current && session.practiced === current];
    options.onStage?.(session.step, Boolean(complete[4]));
    for (const button of stage.querySelectorAll("[data-phase]")) {
      const n = Number(button.dataset.phase);
      button.querySelector("span").textContent = complete[n] ? "✓" : n;
      button.classList.toggle("done", complete[n]);
      button.setAttribute("aria-label", phases[n - 1] + (complete[n] ? " 완료" : ""));
    }
  }
  function signature() {
    return JSON.stringify([workspace.research?.jdText, questions.map(q => [q.id, q.title, q.limit, draftOf(q).text, draftOf(q).factIds])]);
  }
  function paint(target) {
    cleanup?.();
    const { step } = session;
    stage.innerHTML = `<div class="proof-studio">
      ${studioNavigation(step)}
      <div class="proof-body" tabindex="-1"></div></div>`;
    const root = stage.querySelector(".proof-body");
    for (const btn of stage.querySelectorAll("[data-tab-step],[data-phase]")) {
      btn.onclick = () => go(Number(btn.dataset.tabStep ?? btn.dataset.phase));
    }
    cleanup = views[step]({ ...options, root, go, refresh: paint, selected, session, progress, signature, target });
    root.addEventListener("change", progress);
    progress();
  }
  if (!views[session.step]) session.step = 1;
  const target = session.target;
  delete session.target;
  paint(target);
  return () => cleanup?.();
}
