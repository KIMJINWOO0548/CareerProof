import { maskPrivate } from "./proof-privacy.js";
import { matchRequirements, requirementLevel } from "./research.js";
import { addFact, confirmFact, updateFact } from "./workspace.js";

const levels = { required: "자격요건", preferred: "우대사항", unclassified: "구분 확인" };
const periodPattern = /(?:19|20)\d{2}(?:[./-]\d{1,2}|년(?:\s*\d{1,2}월)?)?\s*(?:[~–—-]|부터)\s*(?:(?:19|20)\d{2}(?:[./-]\d{1,2}|년(?:\s*\d{1,2}월)?)?|현재|재직\s*중)|(?<!\d)\d{1,2}\s*(?:개월|년간|주간|일간)/u;
const metricPattern = /\d+(?:[.,]\d+)*\s*(?:%p?|퍼센트|건|회|명|개(?!월)|배|[천만억]?원|시간|분(?!기)|밀리초|초|ms\b|fps\b|qps\b)/giu;

function summary(fact) {
  const text = maskPrivate(fact.text);
  const period = maskPrivate(fact.period) || text.match(periodPattern)?.[0] || "";
  const quantity = maskPrivate(fact.quantity) || [...new Set(text.match(metricPattern))].join(", ");
  const role = text.match(/(?:^|[\s·|,])(?:역할|직책|담당 업무|role)\s*[:：]\s*([^\n·|,]+)/iu)?.[1].trim() ?? "";
  const title = maskPrivate(fact.project) || text.split("\n")[0];
  return {
    id: fact.id, text, source: maskPrivate(fact.source), verified: fact.verified,
    title: title.length > 48 ? title.slice(0, 48) + "…" : title,
    period, quantity, role, weak: !/\d/u.test(period) || !/\d/u.test(quantity),
    links: [], recommended: false,
  };
}

export function experienceCards(workspace) {
  const cards = new Map(workspace.facts.map(fact => [fact.id, summary(fact)]));
  for (const row of matchRequirements(workspace)) {
    const level = requirementLevel(row);
    const text = maskPrivate(row.text);
    const recommended = new Set(row.recommended.map(match => match.factId));
    for (const match of row.matches) {
      const card = cards.get(match.factId);
      if (!card || match.revisionId) continue;
      const supported = recommended.has(card.id);
      card.recommended ||= supported;
      card.links.push({ text, label: levels[level], supported, required: level === "required" });
    }
  }
  const rank = card => card.links.filter(link => link.supported && link.required).length;
  return [...cards.values()].sort((a, b) =>
    Number(b.recommended) - Number(a.recommended) || rank(b) - rank(a) || b.links.length - a.links.length);
}

export function verifiedSelection(workspace, selected) {
  return workspace.facts.filter(fact => fact.verified && selected.has(fact.id)).map(fact => fact.id);
}

export function recordExperience(workspace, input, previousId) {
  const original = workspace.facts.find(fact => fact.id === previousId);
  if (previousId && !original) throw new Error("보강할 경험을 다시 선택하세요.");
  const fields = ["text", "source", "quantity", "period"];
  const data = Object.fromEntries(fields.map(key => [key, maskPrivate(input[key]).trim()]));
  if (original && fields.every(key => data[key] === maskPrivate(original[key]).trim())) {
    throw new Error("확인한 근거를 한 가지 이상 추가하거나 수정하세요.");
  }
  // Keep a verified fact and its revision links intact even for metadata-only edits.
  if (original?.verified) {
    return addFact(workspace, { ...data, category: maskPrivate(original.category), project: maskPrivate(original.project) });
  }
  return original ? updateFact(workspace, previousId, data) : addFact(workspace, data);
}

function experienceForm(esc, fact) {
  const field = key => esc(maskPrivate(fact?.[key]));
  return `<form class="xp-form">
    <label class="field"><span>어떤 일을 맡았고 무엇이 달라졌나요?</span>
      <textarea rows="3" required name="text" maxlength="4000" placeholder="직접 수행한 일과 결과를 적으세요. 역할은 ‘역할:’ 뒤에 적으면 따로 표시합니다.">${field("text")}</textarea></label>
    <label class="field"><span>수행 기간</span><input name="period" maxlength="120" value="${field("period")}" placeholder="시작일과 종료일 또는 개월 수"></label>
    <label class="field"><span>확인할 수 있는 수치와 단위</span><input name="quantity" maxlength="120" value="${field("quantity")}" placeholder="확인할 수 없다면 비워 두세요"></label>
    <label class="field"><span>어떤 기록으로 확인할 수 있나요?</span><input required name="source" maxlength="500" value="${field("source")}" placeholder="문서명과 쪽수 또는 항목명"></label>
    <div class="proof-row"><button type="submit" class="btn secondary">${fact ? "보강한 경험 저장" : "경험 추가"}</button>
    <span class="proof-muted">${fact?.verified ? "기존 경험은 유지하고 검토할 새 경험으로 저장합니다." : "저장한 뒤 원문을 확인해 주세요."}</span></div>
    <p role="alert" hidden></p>
  </form>`;
}

function cardMarkup(card, selected, esc) {
  const { id, title, text, source, period, quantity, role, verified, links } = card;
  const titleText = esc(title);
  const link = item => `<li><strong>${item.label}</strong> ${esc(item.text)} → ${titleText}${item.supported ? "" : " (관련 표현)"}</li>`;
  return `<article class="proof-section xp-card" data-experience="${esc(id)}">
    <div class="proof-row xp-head">
      <h3>${titleText}</h3>
      ${card.recommended ? '<span class="proof-ok">추천</span>' : ""}
      <span class="${verified ? "proof-ok" : "proof-warn"}">${verified ? "확인됨" : "검토 필요"}</span>
    </div>
    ${title !== text ? `<p class="xp-text">${esc(text)}</p>` : ""}
    <dl>${[["기간", period], ["역할", role], ["수치", quantity], ["출처", source]].map(([name, value]) =>
      `<div><dt>${name}</dt><dd>${esc(value || "미확인")}</dd></div>`).join("")}</dl>
    ${links.length ? `<ul>${link(links[0])}</ul>` : ""}
    ${links.length > 1 ? `<details><summary>연결된 요건 ${links.length - 1}개 더 보기</summary><ul>${links.slice(1).map(link).join("")}</ul></details>` : ""}
    <details data-supplement><summary class="${card.weak ? "proof-warn" : ""}">${card.weak ? "근거 보강 필요" : "경험 보강하기"}</summary></details>
    <div class="proof-row xp-actions">
      ${verified ? "" : `<form class="proof-row">
        <label><input type="checkbox" required name="reviewed"> 내용과 출처를 대조했습니다</label>
        <button type="submit" class="btn secondary">확인 완료</button></form>`}
      <label><input type="checkbox" data-use-experience aria-label="${titleText} 초안에 사용" ${verified ? "" : "disabled"} ${selected.has(id) ? "checked" : ""}> 초안에 사용</label>
    </div>
  </article>`;
}

export function experienceView(ctx) {
  const { root, workspace, selected, go, navigate, changed, notify, escape: esc } = ctx;
  const available = new Set(verifiedSelection(workspace, selected));
  for (const id of selected) if (!available.has(id)) selected.delete(id);
  root.innerHTML = `<div class="xp-view">
    <div class="proof-row xp-head"><h2>초안에 쓸 경험 선택</h2>
      <span role="status"></span><button class="btn primary" type="button" data-compose>초안 작성으로</button></div>
    <p class="proof-muted">추천은 공고 요건과 연결된 경험입니다. 내용과 출처를 확인한 뒤 사용할 경험만 체크하세요.</p>
    <details class="proof-section" data-manual ${workspace.facts.length ? "" : "open"}>
      <summary>경험 직접 입력</summary>${experienceForm(esc)}
    </details>
    <div class="proof-row"><button type="button" class="btn secondary" data-import>사실 원장에서 자료 가져오기</button></div>
    <div class="xp-list"></div>
  </div>`;
  const view = root.querySelector(".xp-view");
  const list = view.querySelector(".xp-list");
  const manual = view.querySelector("[data-manual]");
  const next = view.querySelector("[data-compose]");
  const status = view.querySelector('[role="status"]');
  view.querySelector("[data-import]").onclick = () => navigate("facts");
  next.onclick = () => { if (verifiedSelection(workspace, selected).length) go(3); };

  function updateSelection() {
    status.textContent = selected.size + "개 선택";
    next.disabled = !selected.size;
    ctx.progress?.();
  }

  function renderCards(focusId) {
    const cards = experienceCards(workspace);
    list.innerHTML = cards.map(card => cardMarkup(card, selected, esc)).join("");
    for (const block of list.querySelectorAll("[data-supplement]")) {
      block.ontoggle = () => {
        if (!block.open || block.querySelector("form")) return;
        const id = block.closest("[data-experience]").dataset.experience;
        block.insertAdjacentHTML("beforeend", experienceForm(esc, workspace.facts.find(fact => fact.id === id)));
      };
    }
    updateSelection();
    if (focusId) {
      const card = list.querySelector(`[data-experience="${CSS.escape(focusId)}"]`);
      card?.querySelector("input[name=reviewed], [data-use-experience]")?.focus();
    }
  }
  renderCards();
  view.onchange = event => {
    if (!event.target.matches("[data-use-experience]")) return;
    const id = event.target.closest("[data-experience]").dataset.experience;
    if (event.target.checked && workspace.facts.some(fact => fact.id === id && fact.verified)) selected.add(id);
    else selected.delete(id);
    updateSelection();
  };
  view.onsubmit = event => {
    event.preventDefault();
    event.stopPropagation();
    const form = event.target;
    const previousId = form.closest("[data-experience]")?.dataset.experience;
    const reviewing = Boolean(form.elements.reviewed);
    if (reviewing && !form.elements.reviewed.checked) return;
    try {
      const fact = reviewing ? confirmFact(workspace, previousId) :
        recordExperience(workspace, Object.fromEntries(new FormData(form)), previousId);
      if (manual.contains(form)) {
        form.reset();
        manual.open = false;
      }
      changed();
      renderCards(fact.id);
      notify(reviewing ? "경험을 확인했습니다. 초안에 사용할지 선택하세요." : "저장했습니다. 원문과 대조해 확인해 주세요.");
    } catch (error) {
      const alert = form.querySelector('[role="alert"]');
      if (alert) {
        alert.textContent = error.message;
        alert.hidden = false;
      } else notify(error.message);
    }
  };
}
