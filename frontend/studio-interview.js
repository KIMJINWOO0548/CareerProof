import { maskPrivate } from "./proof-privacy.js";
import { evaluateAnswer, interviewQuestions, practiceInput } from "./proof-interview.js";

const modes = { job: "직무 심화", followup: "경험 꼬리질문", behavioral: "인성", english: "영어 면접" };

export function interviewView(ctx) {
  const { root, workspace, questions, draftOf, session, escape: esc, go, navigate } = ctx;
  const filled = questions.filter(q => draftOf(q).text.trim() || q.approvedRevisionId);
  if (!filled.length) {
    root.innerHTML = '<h2>면접에서 설명할 경험을 준비하세요</h2><p>한 문항이라도 작성하면 연결 근거를 바탕으로 연습할 수 있습니다.</p><button class="btn primary">초안 작성으로</button>';
    root.querySelector("button").onclick = () => go(3);
    return;
  }
  const speech = window.speechSynthesis;
  const mode = session.mode ?? "job";
  const q = filled.find(item => item.id === session.interviewId) ?? filled[0];
  const approved = q.revisions.find(rev => rev.id === q.approvedRevisionId);
  const source = approved ?? draftOf(q);
  const input = { mode, facts: workspace.facts, selectedIds: source.factIds, text: source.text,
    posting: workspace.research?.jdText ?? "", question: q.title };
  const cards = interviewQuestions(input).questions;
  session.practice ??= new Map();
  const saved = session.practice;
  root.innerHTML = `<section class="proof-interview">
    <div class="proof-row"><h2>면접 답변 연습</h2><button class="btn secondary" data-checkout>제출 전 확인</button></div>
    <p class="proof-muted">${approved ? "확정본" : "작성 중인 답변"} 기준 · 연습 답변은 현재 세션에서만 보관합니다.</p>
    <div class="proof-row proof-options"><label>문항 <select data-interview-q>${filled.map((item, i) =>
      `<option value="${esc(item.id)}" ${q === item ? "selected" : ""}>${i + 1}. ${esc(maskPrivate(item.title).slice(0, 60))}</option>`).join("")}</select></label>
      <label>면접 유형 <select data-interview-mode>${Object.entries(modes).map(([key, label]) =>
        `<option value="${key}" ${key === mode ? "selected" : ""}>${label}</option>`).join("")}</select></label></div>
    <div data-practice></div></section>`;
  root.querySelector("[data-checkout]").onclick = () => navigate("export");
  root.querySelector("[data-interview-q]").onchange = e => { session.interviewId = e.target.value; ctx.refresh(); };
  root.querySelector("[data-interview-mode]").onchange = e => { session.mode = e.target.value; ctx.refresh(); };
  const host = root.querySelector("[data-practice]");
  const localEnglish = () => speech?.getVoices().find(v => v.localService && /^en[-_]/iu.test(v.lang));
  function voices() {
    const available = Boolean(localEnglish());
    for (const button of host.querySelectorAll("[data-speak]")) button.disabled = !available;
    for (const p of host.querySelectorAll("[data-voice-note]")) p.hidden = available;
  }
  function present(index) {
    const card = cards[index];
    const links = workspace.facts.filter(f => card.factIds.includes(f.id));
    const key = [q.id, source.baseRevisionId ?? source.id, mode, index].join(":");
    host.innerHTML = `<article class="proof-section">
      ${cards.length > 1 ? `<label>질문 선택 <select data-probe>${cards.map((_, i) =>
        `<option value="${i}" ${i === index ? "selected" : ""}>질문 ${i + 1}</option>`).join("")}</select></label>` : ""}
      <h3>${esc(card.question)}</h3><p class="proof-muted">${esc(card.intent)}</p>
      ${links.map(f => `<details><summary class="proof-ok">✓ 근거 · ${esc(maskPrivate(f.source))}</summary>${esc(maskPrivate(f.text))}</details>`).join("") ||
        '<p class="proof-warn">⚠ 연결 근거가 없어 예시를 만들지 않았습니다.</p>'}
      <p>${card.outline.map(esc).join(" → ")}</p>
      <label>내 답변<textarea data-practice-answer rows="5" maxlength="5000" placeholder="${mode === "english" ? "짧은 영어 3~4문장" : "결론부터 적고 근거와 결과를 설명해 보세요."}"></textarea></label>
      <div class="proof-row"><button class="btn primary" data-evaluate>답변 평가</button><button class="btn secondary" data-edit-answer>자소서 확인</button></div>
      <div role="status" data-assessment></div>
      ${card.example.length ? `<details><summary>연결한 근거로 만든 예시</summary>
        ${card.example.map((line, i) => `<p>${esc(line)} ${mode === "english" ? `<button class="btn secondary" type="button" data-speak="${i}">문장 재생</button>` : ""}</p>`).join("")}
        ${mode === "english" ? '<p class="proof-muted" data-voice-note>이 기기에 영어 음성이 있어야 재생할 수 있습니다.</p>' : ""}
        </details>` : ""}
      </article>`;
    const select = host.querySelector("[data-probe]");
    if (select) select.onchange = () => present(Number(select.value));
    const field = host.querySelector("textarea");
    const output = host.querySelector("[data-assessment]");
    field.value = saved.get(key) ?? "";
    field.oninput = e => {
      if (e.isComposing) return;
      const masked = maskPrivate(field.value);
      if (masked !== field.value) field.value = masked;
      saved.set(key, masked);
      output.replaceChildren();
      session.practiced = undefined;
      ctx.progress();
    };
    host.querySelector("[data-edit-answer]").onclick = () => go(3, { questionId: q.id });
    host.querySelector("[data-evaluate]").onclick = () => {
      if (!field.value.trim()) { output.textContent = "답변을 먼저 작성해 주세요."; field.focus(); return; }
      const result = evaluateAnswer({ ...practiceInput(input, card), answer: field.value });
      session.practiced = ctx.signature();
      ctx.progress();
      output.innerHTML = `<h3>연습 점수 ${result.score} / 100</h3><p>근거 일치 ${result.grounding} · 구체성 ${result.specificity} · 길이 ${result.length} · 질문 의도 ${result.intent}</p>
        <p class="proof-muted">원문과의 일치와 표현을 보는 로컬 참고 점수입니다.</p>
        <ul>${result.feedback.map(note => `<li>${esc(note)}</li>`).join("")}</ul>
        <strong>꼬리질문</strong><ul>${result.followups.map(item => `<li>${esc(item)}</li>`).join("")}</ul>`;
    };
    for (const button of host.querySelectorAll("[data-speak]")) button.onclick = () => {
      const voice = localEnglish();
      if (!voice) return voices();
      speech.cancel();
      const utterance = new SpeechSynthesisUtterance(card.example[Number(button.dataset.speak)]);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      speech.speak(utterance);
    };
    if (mode === "english") voices();
  }
  present(0);
  if (mode === "english") speech?.addEventListener("voiceschanged", voices);
  return () => {
    if (mode === "english") {
      speech?.removeEventListener("voiceschanged", voices);
      speech?.cancel();
    }
  };
}
