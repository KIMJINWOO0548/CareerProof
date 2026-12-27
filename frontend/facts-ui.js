import { addFact, confirmFact, updateFact } from "./workspace.js";
import { mountFactsImport } from "./facts-import-ui.js";

const icons = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  add: '<path d="M12 5v14M5 12h14"/>',
  file: '<path d="M12 16V4m-4 4 4-4 4 4M4 16v4h16v-4"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
};

function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function row(fact) {
  const technologies = fact.technologies ?? [];
  const tags = technologies.slice(0, 3).map(technology =>
    `<span class="facts-tag" title="${escapeHTML(technology)}">${escapeHTML(technology)}</span>`).join("");
  const overflow = technologies.length > 3
    ? `<span class="facts-tag facts-tag-more" title="${escapeHTML(technologies.slice(3).join(", "))}">+${technologies.length - 3}</span>` : "";
  return `<tr>
    <td><button class="facts-row-button" type="button" data-open-fact="${escapeHTML(fact.id)}" title="${escapeHTML(fact.text)}">
      <span class="facts-indicator" data-verified="${fact.verified}" role="img" aria-label="${fact.verified ? "확인됨" : "검토 필요"}"></span>
      <span class="facts-ellipsis">${escapeHTML(fact.text)}</span>
    </button></td>
    <td>${fact.quantity ? `<span class="facts-quantity" title="${escapeHTML(fact.quantity)}">${escapeHTML(fact.quantity)}</span>` : "—"}</td>
    <td>${tags ? `<div class="facts-tags">${tags}${overflow}</div>` : "—"}</td>
    <td class="facts-ellipsis" title="${escapeHTML(fact.period)}">${escapeHTML(fact.period) || "—"}</td>
  </tr>`;
}

function editor(fact, canLink, linkLabel) {
  return `<div class="facts-drawer-head"><h2 id="facts-drawer-title">${fact ? "사실 상세" : "새 사실"}</h2>
    <button class="btn ghost facts-icon-button" data-close-fact type="button" aria-label="닫기">${icon("close")}</button>
  </div>
  <form class="facts-editor">
    <div class="facts-editor-fields">
      ${fact ? `<p class="facts-verification" data-verified="${fact.verified}">${fact.verified ? "확인됨" : "검토 필요"}</p>` : ""}
      <label class="field"><span>사실 문장</span><textarea name="text" required maxlength="4000" rows="4" placeholder="맡은 일과 결과를 적으세요.">${escapeHTML(fact?.text)}</textarea></label>
      <label class="field"><span>수치 근거</span><input name="quantity" maxlength="120" value="${escapeHTML(fact?.quantity)}" placeholder="예: 12건, 35% 감소"></label>
      <label class="field"><span>연결 프로젝트</span><input name="project" maxlength="200" value="${escapeHTML(fact?.project)}"></label>
      <label class="field"><span>원본 근거</span><textarea name="source" required maxlength="500" rows="3" placeholder="원문 위치, 기록 또는 URL을 적으세요.">${escapeHTML(fact?.source)}</textarea></label>
      <div class="facts-field-pair">
        <label class="field"><span>분류</span><input name="category" maxlength="60" value="${escapeHTML(fact?.category)}"></label>
        <label class="field"><span>기간</span><input name="period" maxlength="120" value="${escapeHTML(fact?.period)}" placeholder="예: 2024.03 ~ 2024.09"></label>
      </div>
      <label class="field"><span>기술</span><input name="technologies" value="${escapeHTML(fact?.technologies?.join(", "))}" placeholder="쉼표로 구분" maxlength="1858"></label>
      <p class="facts-error" role="alert"></p>
      <p class="facts-save-message" role="status"></p>
    </div>
    <div class="facts-editor-footer">
      ${canLink ? `<button class="btn ${fact?.verified ? "primary" : "secondary"}" type="button" data-link-fact ${fact?.verified ? "" : "disabled"}>${escapeHTML(linkLabel)}</button>` : ""}
      <button class="btn ${fact && (!fact.verified || canLink) ? "secondary" : "primary"}" value="save">저장</button>
      ${fact && !fact.verified ? '<button class="btn primary" value="confirm">사실 확인</button>' : ""}
    </div>
  </form>`;
}

export function mountFacts(stage, { workspace, onChanged = () => {}, focusFactId = null, onLinkFact, linkLabel = "이 사실 연결", onCopyFacts }) {
  stage.innerHTML = `<section class="facts-ledger" aria-label="사실 원장">
    <div class="facts-toolbar">
      <label class="facts-search">${icon("search")}<input type="search" aria-label="사실 검색" placeholder="사실 검색"></label>
      <select class="facts-filter" data-category aria-label="분류 필터"></select>
      <select class="facts-filter" data-technology aria-label="기술 필터"></select>
      <div class="facts-toolbar-actions">
        <input hidden type="file" id="resume-file" accept=".json,application/json" aria-label="JSON Resume 파일 선택">
        <button class="btn ghost" data-open-import type="button">${icon("file")}자료 가져오기</button>
        ${onCopyFacts ? '<button class="btn ghost" data-copy-facts type="button">다른 프로젝트에서 복사</button>' : ""}
        <button class="btn primary" data-add-fact type="button">${icon("add")}새 사실 추가</button>
      </div>
    </div>
    <div class="facts-meta" role="status"></div>
    <div class="facts-table-wrap" role="region" aria-label="사실 목록" tabindex="0">
      <table class="facts-table" aria-label="사실 원장">
        <colgroup><col class="facts-main-col"><col class="facts-quantity-col"><col class="facts-tech-col"><col class="facts-period-col"></colgroup>
        <thead><tr><th scope="col">핵심 사실</th><th scope="col">수치</th><th scope="col">기술</th><th scope="col">기간</th></tr></thead>
        <tbody></tbody>
      </table>
    </div>
    <dialog class="facts-drawer" aria-labelledby="facts-drawer-title"></dialog>
    <dialog class="facts-import" aria-labelledby="facts-import-title"></dialog>
  </section>`;

  const panel = stage.querySelector(".facts-ledger");
  const drawer = panel.querySelector(".facts-drawer");
  const search = panel.querySelector('input[type="search"]');
  const category = panel.querySelector("[data-category]");
  const technology = panel.querySelector("[data-technology]");
  const add = panel.querySelector("[data-add-fact]");
  let openId = null;
  let trigger = null;

  mountFactsImport(panel.querySelector(".facts-import"), {
    workspace,
    launch: panel.querySelector("[data-open-import]"),
    resume: panel.querySelector("#resume-file"),
    onImported: count => {
      search.value = category.value = technology.value = "";
      refresh();
      onChanged(count ? `사실 ${count}건을 검토 목록에 추가했습니다.` : "이미 가져온 사실입니다.");
    },
  });

  function options(select, label, values) {
    const previous = select.value;
    const sorted = [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, "ko"));
    select.innerHTML = `<option value="">${label}</option>${sorted.map(value => `<option value="${escapeHTML(value)}">${escapeHTML(value)}</option>`).join("")}`;
    if (sorted.includes(previous)) select.value = previous;
  }

  function renderTable() {
    const query = search.value.trim().toLocaleLowerCase();
    const facts = workspace.facts.filter(fact => {
      const values = [fact.text, fact.source, fact.quantity, fact.project, fact.category, fact.period, ...(fact.technologies ?? [])];
      return (!category.value || fact.category === category.value)
        && (!technology.value || fact.technologies?.includes(technology.value))
        && (!query || values.some(value => value?.toLocaleLowerCase().includes(query)));
    });
    panel.querySelector(".facts-meta").textContent = `${facts.length}건 · 확인 ${facts.filter(fact => fact.verified).length}건`;
    panel.querySelector("tbody").innerHTML = facts.length ? facts.map(row).join("")
      : `<tr><td class="facts-empty" colspan="4">${workspace.facts.length ? "검색 조건에 맞는 사실이 없습니다." : "새 사실을 추가하거나 PDF, Markdown, GitHub, JSON Resume 자료를 가져오세요."}</td></tr>`;
  }

  function refresh() {
    panel.querySelector("[data-open-import]").className = workspace.facts.length ? "btn secondary" : "btn primary";
    panel.querySelector("[data-add-fact]").className = workspace.facts.length ? "btn primary" : "btn secondary";
    options(category, "모든 분류", workspace.facts.map(fact => fact.category));
    options(technology, "모든 기술", workspace.facts.flatMap(fact => fact.technologies ?? []));
    renderTable();
  }

  function openDrawer(fact) {
    openId = fact?.id ?? null;
    drawer.innerHTML = editor(fact, Boolean(onLinkFact), linkLabel);
    if (!drawer.open) drawer.showModal();
    drawer.querySelector('textarea[name="text"]').focus();
  }

  function factButton(id) {
    return id ? panel.querySelector(`[data-open-fact="${CSS.escape(id)}"]`) : null;
  }

  search.addEventListener("input", renderTable);
  category.addEventListener("change", renderTable);
  technology.addEventListener("change", renderTable);
  panel.addEventListener("click", event => {
    const button = event.target.closest("button") ?? event.target.closest("tr")?.querySelector("[data-open-fact]");
    if (!button) return;
    if (button.hasAttribute("data-copy-facts")) onCopyFacts();
    if (button.hasAttribute("data-close-fact")) drawer.close();
    if (button.hasAttribute("data-add-fact") || button.dataset.openFact) {
      trigger = button;
      openDrawer(workspace.facts.find(fact => fact.id === button.dataset.openFact));
    }
    if (button.hasAttribute("data-link-fact")) {
      const fact = workspace.facts.find(item => item.id === openId);
      if (fact?.verified) {
        drawer.close();
        onLinkFact(fact);
      }
    }
  });

  drawer.addEventListener("input", () => {
    const link = drawer.querySelector("[data-link-fact]");
    if (link && !link.disabled) {
      link.disabled = true;
      link.className = "btn secondary";
      drawer.querySelector('[value="save"]').className = "btn primary";
    }
  });

  drawer.addEventListener("submit", event => {
    event.preventDefault();
    const input = Object.fromEntries(new FormData(event.target));
    input.technologies = input.technologies.split(",").map(value => value.trim()).filter(Boolean);
    const previous = openId;
    try {
      const fact = previous ? updateFact(workspace, previous, input) : addFact(workspace, input);
      const confirmed = event.submitter?.value === "confirm";
      if (confirmed) confirmFact(workspace, fact.id);
      refresh();
      openDrawer(fact);
      const message = confirmed ? "사실을 확인했습니다." : previous && previous !== fact.id
        ? "이미 연결된 근거를 보존하고 새 사실을 검토 목록에 추가했습니다."
        : "사실을 저장했습니다.";
      drawer.querySelector(".facts-save-message").textContent = message;
      onChanged(message);
    } catch (error) {
      drawer.querySelector(".facts-error").textContent = error.message;
    }
  });

  drawer.addEventListener("close", () => {
    if (!drawer.isConnected) return;
    (factButton(openId) ?? (trigger?.isConnected ? trigger : add)).focus();
  });

  refresh();
  if (focusFactId) {
    const fact = workspace.facts.find(item => item.id === focusFactId);
    if (fact) openDrawer(fact);
  }
}
