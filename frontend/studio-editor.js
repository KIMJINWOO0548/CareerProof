import { countText } from "./analysis.js";
import { approveRevision } from "./workspace.js";
import { maskPrivate } from "./proof-privacy.js";
import { annotate, generateDraft, rewrite, saveEdit } from "./proof-draft.js";
import { proposalChanges } from "./writer-proposal.js";

export function linkedFacts(workspace, draft) {
  return workspace.facts.filter(f => f.verified && draft.factIds.includes(f.id));
}

export function sentenceList(claims, expanded, esc) {
  return claims.map((part, i) => {
    if (!expanded && !part.reason) return "";
    const label = part.reason ? "⚠ " + part.reason : "✓ 근거 확인";
    return `<button type="button" data-claim="${i}" class="${part.reason ? "missing" : "linked"}"
      aria-expanded="false">${esc(part.text)}<span>${esc(label)}</span></button>`;
  }).join("");
}

function history(panel, q, esc) {
  const versions = q.revisions;
  panel.innerHTML = `<summary>버전 비교 · ${versions.length}개</summary>`;
  if (versions.length < 2) {
    panel.insertAdjacentHTML("beforeend", "<p>저장한 버전이 두 개 이상이면 변경된 문장을 비교할 수 있습니다.</p>");
    return;
  }
  function column(label, selected) {
    return `<div><label>${label} <select>${versions.map((r, i) =>
      `<option value="${i}" ${i === selected ? "selected" : ""}>v${i + 1} · ${esc(new Date(r.createdAt).toLocaleString("ko-KR"))}</option>`).join("")}</select></label><p></p></div>`;
  }
  panel.insertAdjacentHTML("beforeend", `<div class="proof-compare">${column("이전", versions.length - 2)}${column("비교", versions.length - 1)}</div>`);
  const [a, b] = panel.querySelectorAll("select");
  function compare() {
    const { prefix, before, after, suffix } = proposalChanges(maskPrivate(versions[a.value].text), maskPrivate(versions[b.value].text));
    panel.querySelectorAll("p").forEach((p, i) => {
      p.innerHTML = esc(prefix) + "<mark>" + esc(i ? after : before) + "</mark>" + esc(suffix);
    });
  }
  panel.onchange = compare;
  compare();
}

function mountCard(ctx, q, card) {
  const { workspace, draftOf, selected, escape: esc, changed, notify, progress, busy, target } = ctx;
  const draft = draftOf(q);
  const input = card.querySelector("textarea");
  const preview = card.querySelector(".proof-sentences");
  const toggle = card.querySelector("[data-toggle-claims]");
  const summary = card.querySelector("[data-claim-summary]");
  const counter = card.querySelector("output");
  const note = card.querySelector("[data-edit-note]");
  const panel = card.querySelector("details");
  const approve = card.querySelector("[data-sign]");
  const create = card.querySelector("[data-create]");
  const pop = card.querySelector(".proof-pop");
  let claims = [];
  let expanded = false;
  let composing = false;
  let editing = false;
  input.value = maskPrivate(draft.text);
  function check() {
    if (busy()) throw new Error("진행 중인 작성 작업이 끝나면 다시 시도하세요.");
    if (!card.isConnected || q.headRevisionId !== draft.baseRevisionId) throw new Error("최신 원고를 다시 열어 주세요.");
  }
  function guard(work) {
    try { check(); work(); }
    catch (error) { note.textContent = error.message; }
  }
  function renderClaims() {
    const warnings = claims.filter(part => part.reason).length;
    const confirmed = claims.length - warnings;
    preview.innerHTML = sentenceList(claims, expanded, esc);
    summary.textContent = claims.length ? `✓ 근거 확인 ${confirmed}개` + (warnings ? ` · ⚠ 확인 필요 ${warnings}개` : "") :
      "초안을 입력하면 문장마다 근거를 대조합니다.";
    toggle.hidden = !confirmed;
    toggle.setAttribute("aria-expanded", String(expanded));
    toggle.textContent = expanded ? "확인된 문장 접기" : "전체 문장 보기";
    pop.hidden = true;
  }
  toggle.onclick = () => {
    expanded = !expanded;
    renderClaims();
  };
  function paint(refreshClaims = true) {
    pop.hidden = true;
    const counts = countText(input.value, q.rule);
    counter.className = counts.violations.length ? "proof-fail" : "proof-muted";
    counter.textContent = counts.chars + (q.inferredCharLimit ? "자 · 제한 미확인" : " / " + q.limit + "자")
      + (q.rule.maxBytes ? ` · ${counts.bytes} / ${q.rule.maxBytes}바이트` : "")
      + (counts.violations.length ? " · 제한 초과 " + counts.violations.join(" ") : "");
    if (refreshClaims) {
      claims = annotate(input.value, linkedFacts(workspace, draft));
      renderClaims();
    }
    const signed = q.approvedRevisionId && q.approvedRevisionId === q.headRevisionId && input.value === q.revisions.at(-1)?.text;
    approve.textContent = signed ? "✓ 확정됨" : "답변 확정";
    approve.disabled = !input.value.trim() || Boolean(signed) || !!counts.violations.length || claims.some(p => p.reason);
    create.textContent = input.value.trim() ? "초안 다시 생성" : "초안 생성";
    progress();
  }
  function save(text, ids, refreshClaims = true) {
    check();
    saveEdit(workspace, q, draft, text, ids);
    input.value = draft.text;
    editing = false;
    note.textContent = `v${q.revisions.length} 저장됨`;
    changed();
    history(panel, q, esc);
    paint(refreshClaims);
  }
  function commitInput() {
    if (!editing) return;
    try { save(input.value, draft.factIds, false); }
    catch (error) { note.textContent = error.message; }
  }
  function typing() {
    if (composing) return;
    const masked = maskPrivate(input.value);
    if (masked !== input.value) input.value = masked;
    if (masked === draft.text) return;
    if (!editing && draft.text && draft.text !== q.revisions.at(-1)?.text) {
      try { saveEdit(workspace, q, draft, draft.text, draft.factIds); }
      catch (error) { input.value = maskPrivate(draft.text); note.textContent = error.message; return; }
    }
    // Keep the desktop autosave copy current even if the window closes before blur.
    editing = true;
    const ids = new Set([...draft.factIds, ...selected]);
    const linked = annotate(masked, workspace.facts.filter(f => ids.has(f.id))).flatMap(c => c.factIds);
    Object.assign(draft, { text: masked, factIds: [...new Set([...draft.factIds, ...linked])], proposal: null });
    changed();
    note.textContent = "편집 중 · 입력란을 벗어나면 버전으로 저장합니다.";
    paint();
  }
  input.oncompositionstart = () => { composing = true; };
  input.oncompositionend = () => { composing = false; typing(); };
  input.oninput = typing;
  input.onchange = commitInput;
  input.onblur = commitInput;
  input.readOnly = busy();
  approve.onclick = () => guard(() => {
    if (input.value !== draft.text || !q.headRevisionId || q.revisions.at(-1).text !== draft.text ||
      JSON.stringify(draft.factIds) !== JSON.stringify(q.revisions.at(-1).factIds))
      save(input.value, draft.factIds);
    approveRevision(workspace, q.id, q.headRevisionId);
    changed();
    paint();
    notify("이 버전을 확정했습니다. 제출 전 점검에서 다시 확인하세요.");
  });
  function show(i) {
    const claim = claims[i];
    if (claim && !claim.reason && !expanded) {
      expanded = true;
      renderClaims();
    }
    const button = preview.querySelector(`[data-claim="${i}"]`);
    if (!claim || !button) return;
    for (const other of preview.children) other.setAttribute("aria-expanded", String(other === button));
    const facts = linkedFacts(workspace, draft).filter(f => claim.factIds.includes(f.id));
    const choices = workspace.facts.filter(f => f.verified && selected.has(f.id));
    pop.hidden = false;
    pop.innerHTML = `<div class="proof-row"><strong class="${facts.length ? "proof-ok" : "proof-fail"}">${facts.length ? "✓ 연결 근거" : "⚠ 근거 없음"}</strong>
      <button type="button" class="btn ghost" data-dismiss>닫기</button></div>
      ${facts.length ? facts.map(f => `<p>${esc(maskPrivate(f.text))}</p><p class="proof-muted">${esc(maskPrivate(f.source))}</p>`).join("") : `<p>${esc(claim.reason)}</p>`}
      <div class="proof-row">${facts.length ? [["rewrite", "다시 쓰기"], ["short", "짧게"], ["long", "길게"]].map(([mode, label]) =>
        `<button class="btn secondary" data-rewrite="${mode}">${label}</button>`).join("") : ""}
      ${choices.length ? `<select aria-label="교체할 경험">${choices.map((f, n) =>
        `<option value="${n}">${esc(maskPrivate(f.text).slice(0, 72))}</option>`).join("")}</select>
        <button class="btn secondary" data-exchange>근거 교체</button>` : '<button class="btn secondary" data-choose>교체할 경험 선택</button>'}</div>`;
    pop.querySelector("[data-dismiss]").onclick = () => { pop.hidden = true; button.setAttribute("aria-expanded", "false"); button.focus(); };
    function replace(text, fact) {
      const next = input.value.slice(0, claim.start) + text + input.value.slice(claim.end);
      const ids = new Set([...draft.factIds, fact.id]);
      const used = annotate(next, workspace.facts.filter(f => ids.has(f.id))).flatMap(part => part.factIds);
      save(next, [...new Set(used)]);
    }
    for (const action of pop.querySelectorAll("[data-rewrite]")) action.onclick = () => guard(() => {
      const fact = facts.find(f => selected.has(f.id));
      if (!fact) throw new Error("경험 매칭에서 이 근거를 먼저 선택하세요.");
      replace(rewrite(claim, fact, action.dataset.rewrite), fact);
    });
    if (choices.length) pop.querySelector("[data-exchange]").onclick = () => guard(() => {
      const fact = choices[pop.querySelector("select").value];
      replace(maskPrivate(fact.text), fact);
    });
    else pop.querySelector("[data-choose]").onclick = () => ctx.go(2);
    pop.scrollIntoView({ block: "nearest" });
  }
  preview.onclick = e => {
    const button = e.target.closest("[data-claim]");
    if (button) show(Number(button.dataset.claim));
  };
  card.querySelector("[data-advanced]").onclick = () => ctx.edit(q);
  history(panel, q, esc);
  paint();
  if (target?.questionId === q.id) requestAnimationFrame(() => {
    if (!card.isConnected) return;
    input.focus();
    input.setSelectionRange(target.start ?? 0, target.end ?? 0);
    card.scrollIntoView({ block: "center" });
    const i = claims.findIndex(c => c.start === target.start && c.end === target.end);
    if (i >= 0) {
      show(i);
      preview.querySelector('[aria-expanded="true"]')?.focus();
    }
  });

  async function generate() {
    if (!selected.size) return ctx.go(2);
    check();
    create.disabled = true;
    input.readOnly = true;
    card.setAttribute("aria-busy", "true");
    note.textContent = "경험 매칭 중…";
    try {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      if (!card.isConnected) return;
      note.textContent = "선택한 근거로 문장 구성 중…";
      await new Promise(resolve => requestAnimationFrame(resolve));
      if (!card.isConnected) return;
      const result = generateDraft({ facts: workspace.facts, selectedIds: [...selected], question: q.title, limit: q.limit }, q.rule);
      if (result.text) save(result.text, [...new Set(result.sentences.flatMap(s => s.factIds))]);
      if (result.warnings.length) note.textContent = result.warnings.join(" ");
    } finally {
      create.disabled = false;
      input.readOnly = busy();
      card.removeAttribute("aria-busy");
    }
  }
  create.onclick = () => {
    if (!selected.size) return ctx.go(2);
    if (input.value.trim() && !window.confirm("현재 답변을 버전으로 보관하고 선택한 경험으로 다시 작성할까요?")) return;
    generate().catch(error => { note.textContent = error.message; });
  };
  return { generate, input };
}

export function editorView(ctx) {
  const { root, questions, selected, escape: esc, go, notify, navigate } = ctx;
  if (!questions.length) {
    root.innerHTML = '<h2>첫 문항을 추가해 주세요</h2><button class="btn primary">문항 직접 입력</button>';
    root.querySelector("button").onclick = () => navigate("writer");
    return;
  }
  root.innerHTML = `<div class="proof-row"><h2>문항별 초안</h2>
    <button class="btn secondary" data-reselect>경험 선택 · ${selected.size}개</button>
    <button class="btn primary" data-next></button></div>
    <p class="proof-muted">선택한 경험만 사용합니다. 확인이 필요한 문장은 아래에 표시됩니다.</p>
    ${questions.map((q, i) => `<article class="proof-section proof-editor">
      <h3 id="proof-q-${i}">${i + 1}. ${esc(maskPrivate(q.title))}</h3>
      <div class="proof-row"><output aria-live="polite"></output><button class="btn secondary" data-create></button></div>
      <textarea rows="5" aria-labelledby="proof-q-${i}" maxlength="50000" placeholder="경험을 선택한 뒤 초안을 생성하거나 직접 작성하세요."></textarea>
      <p role="status" data-edit-note></p>
      <h4>문장별 근거 확인</h4>
      <p class="proof-muted">문장을 누르면 연결된 근거와 수정 도구가 열립니다</p>
      <div class="proof-row"><span data-claim-summary aria-live="polite"></span>
        <button class="btn ghost" type="button" data-toggle-claims aria-controls="proof-claims-${i}" hidden></button></div>
      <div id="proof-claims-${i}" class="proof-sentences"></div>
      <aside class="proof-pop" hidden></aside>
      <div class="proof-row"><details></details><button class="btn ghost" data-advanced>문항 상세 편집</button>
      <button class="btn secondary" data-sign>답변 확정</button></div>
    </article>`).join("")}`;
  const cards = [...root.querySelectorAll(".proof-editor")].map((card, i) => mountCard(ctx, questions[i], card));
  root.querySelector("[data-reselect]").onclick = () => go(2);
  const next = root.querySelector("[data-next]");
  const blank = () => cards.filter(c => !c.input.value.trim());
  function label() {
    next.textContent = !blank().length ? "점수 심사하기" : selected.size ? "빈 문항 초안 생성" : "경험 선택하기";
  }
  next.onclick = async () => {
    const pending = blank();
    if (!pending.length) return go(4);
    if (!selected.size) return go(2);
    next.disabled = true;
    root.setAttribute("aria-busy", "true");
    for (const card of cards) card.input.readOnly = true;
    try {
      for (const card of pending) {
        if (!root.isConnected) return;
        await card.generate();
      }
    } catch (error) { notify(error.message); }
    finally {
      root.removeAttribute("aria-busy");
      next.disabled = false;
      for (const card of cards) card.input.readOnly = ctx.busy();
      label();
    }
  };
  root.addEventListener("input", label);
  root.addEventListener("change", label);
  root.addEventListener("click", label);
  const observer = new MutationObserver(label);
  observer.observe(root, { subtree: true, attributeFilter: ["aria-busy"] });
  label();
  return () => observer.disconnect();
}
