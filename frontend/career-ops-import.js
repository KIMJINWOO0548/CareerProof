import { applicationStatuses } from "./application.js";
import { applyBaseProfile } from "./base-profile.js";
import { careerOpsKeys, parseCareerOpsTracker } from "./career-ops.js";
import { createWorkspace, setApplicationState } from "./workspace.js";
import { prepareWorkspaceArchiveRestore, workspaceArchiveLimit, workspaceProjectLimit } from "./workspace-archive.js";

export function markTrackerDuplicates(workspaces, rows) {
  const existing = new Set(workspaces.flatMap(workspace => careerOpsKeys({
    company: workspace.company, role: workspace.role,
    tracker: workspace.application?.tracker, url: workspace.research?.jobPosting?.source,
  })));
  const seen = new Set();
  return rows.map(row => {
    const keys = careerOpsKeys(row);
    const duplicate = keys.some(key => existing.has(key)) ? "existing" : keys.some(key => seen.has(key)) ? "file" : "";
    if (!duplicate) for (const key of keys) seen.add(key);
    return { row, duplicate };
  });
}

export function prepareTrackerImport(current, rows, profile) {
  if (!rows.length) throw new Error("가져올 지원 기록을 선택하세요.");
  if (current.projects.length + rows.length > workspaceProjectLimit) {
    throw new Error(`기존 프로젝트와 합쳐 최대 ${workspaceProjectLimit}개까지 열 수 있습니다. 선택한 항목을 줄여 주세요.`);
  }
  const checked = markTrackerDuplicates(current.projects.map(record => record.workspace), rows);
  if (checked.some(item => item.duplicate)) throw new Error("중복되는 지원 기록이 있습니다. 파일과 현재 프로젝트를 다시 확인하세요.");
  const encoder = new TextEncoder();
  let size = encoder.encode(JSON.stringify(current)).length;
  const projects = rows.map(({ company, role, status, tracker }) => {
    const workspace = createWorkspace({ company, role });
    if (profile) applyBaseProfile(workspace, profile);
    setApplicationState(workspace, { status, tracker });
    const record = { workspace, drafts: [], activeId: null, page: "applications" };
    size += encoder.encode(JSON.stringify(record)).length;
    if (size > workspaceArchiveLimit) throw new Error("작업 공간의 32MiB 한도를 초과합니다. 프로젝트 수나 복사할 자료를 줄이세요.");
    return record;
  });
  const plan = prepareWorkspaceArchiveRestore(current, { projects }, false);
  plan.session.selected = current.projects.length;
  return plan;
}

const escapeHtml = value => String(value).replace(/[&<>"']/gu, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]));

export function trackerSource(tracker) {
  if (!tracker) return "";
  const { number, date, status, score, url } = tracker;
  const detail = [date && `기록일 ${date}`, status, score && `원본 점수 ${score}`].filter(Boolean).join(" · ");
  return `<details class="tracker-origin"><summary>Career-Ops #${escapeHtml(number)} · ${escapeHtml(detail)}</summary>
    <p>가져온 시점의 정보입니다. 실제 지원일과 현재 진행 상태는 직접 확인해 주세요.</p>
    ${url ? `<p class="metadata">공고 주소 · ${escapeHtml(url)}</p>` : ""}</details>`;
}

function optionMarkup({ row, duplicate }, index) {
  const { company, role, status, tracker } = row;
  const reason = duplicate === "existing" ? "이미 열린 프로젝트" : "파일 안에서 중복";
  const source = [`#${tracker.number}`, tracker.date, tracker.score, tracker.status].filter(Boolean).join(" · ");
  return `<label><input type="checkbox" name="tracker-row" value="${index}"${duplicate ? " disabled" : ""}>
    <span>${escapeHtml(company)} · ${escapeHtml(role)}</span>
    <small class="metadata">${escapeHtml(source)} → ${applicationStatuses[status]}${duplicate ? ` · ${reason}` : ""}</small></label>`;
}

export function openTrackerImport(openDialog, workspaces, profile, importRows) {
  const available = workspaceProjectLimit - workspaces.length;
  openDialog("Career-Ops 지원 기록 가져오기", `<div class="form-flow tracker-import">
    <label class="field"><span>지원 내역 파일 · data/applications.md</span>
      <input type="file" accept=".md,.markdown,text/markdown" data-tracker-file></label>
    <p class="metadata">이 기기에서 표를 읽고 메모와 첨부 파일은 제외합니다. 회사와 직무를 확인하세요. 실제 지원일은 직접 입력합니다.</p>
    <p class="metadata">이 기능이 없는 이전 앱에서는 가져온 지원 기록을 열 수 없습니다. 이전 앱도 쓴다면 먼저 작업 공간을 백업하세요.</p>
    <div class="tracker-preview" hidden>
      <p data-tracker-report role="status"></p>
      <details data-tracker-skipped hidden><summary>읽지 못한 행 확인</summary><ul></ul></details>
      <div class="cta-row">
        <button class="btn ghost" type="button" data-tracker-active>진행 중인 지원 선택</button>
        <button class="btn ghost" type="button" data-tracker-clear>선택 해제</button>
      </div>
      <fieldset class="archive-project-options"><legend>새 프로젝트로 열 항목</legend><div data-tracker-rows></div></fieldset>
      ${profile ? '<label><input type="checkbox" name="tracker-profile"> 내 기본 프로필과 확인된 사실도 각 프로젝트에 복사</label>' : ""}
      <button class="btn primary" type="button" data-tracker-apply disabled>선택한 프로젝트 가져오기</button>
    </div>
    <p data-archive-error role="alert"></p>
  </div>`, modal => {
    const file = modal.querySelector("[data-tracker-file]");
    const preview = modal.querySelector(".tracker-preview");
    const error = modal.querySelector("[data-archive-error]");
    const rows = modal.querySelector("[data-tracker-rows]");
    const skip = modal.querySelector("[data-tracker-skipped]");
    const apply = modal.querySelector("[data-tracker-apply]");
    const profileChoice = modal.querySelector('[name="tracker-profile"]');
    let choices = [];
    function selected() {
      return [...rows.querySelectorAll("input:enabled:checked")].map(input => choices[Number(input.value)].row);
    }
    function refresh() {
      const count = selected().length;
      apply.textContent = count ? `프로젝트 ${count}개 가져오기` : "선택한 프로젝트 가져오기";
      apply.disabled = !count || count > available;
      error.textContent = count > available ? `현재 ${available}개까지 추가할 수 있습니다.` : "";
    }
    file.onchange = async () => {
      const chosen = file.files[0];
      preview.hidden = true;
      rows.replaceChildren();
      error.textContent = "";
      if (profileChoice) profileChoice.checked = false;
      if (!chosen) return;
      try {
        if (chosen.size > 2 * 1024 * 1024) throw new Error("2MiB 이하의 지원 내역 파일을 선택하세요.");
        const data = await chosen.arrayBuffer();
        if (!modal.open || !file.isConnected || file.files[0] !== chosen) return;
        const parsed = parseCareerOpsTracker(new TextDecoder("utf-8", { fatal: true }).decode(data));
        choices = markTrackerDuplicates(workspaces, parsed.rows);
        const duplicates = choices.filter(item => item.duplicate).length;
        modal.querySelector("[data-tracker-report]").textContent =
          `새 항목 ${choices.length - duplicates}개 · 중복 ${duplicates}개 · 읽지 못한 행 ${parsed.skipped.length}개 · 추가 가능 ${available}개`;
        skip.hidden = !parsed.skipped.length;
        skip.querySelector("ul").innerHTML = parsed.skipped.map(item => `<li>${item.line}행 · ${escapeHtml(item.reason)}</li>`).join("");
        rows.innerHTML = choices.map(optionMarkup).join("") || "<p>가져올 항목이 없습니다.</p>";
        preview.hidden = false;
        refresh();
      } catch (failure) {
        error.textContent = failure instanceof TypeError ? "UTF-8로 저장한 지원 내역 파일을 선택하세요." : failure.message;
      }
    };
    rows.onchange = refresh;
    modal.querySelector("[data-tracker-active]").onclick = () => {
      for (const input of rows.querySelectorAll("input:enabled")) {
        input.checked = ["submitted", "screening", "interview"].includes(choices[Number(input.value)].row.status);
      }
      refresh();
    };
    modal.querySelector("[data-tracker-clear]").onclick = () => {
      for (const input of rows.querySelectorAll("input:checked")) input.checked = false;
      refresh();
    };
    apply.onclick = async () => {
      const selection = selected();
      const copy = profileChoice?.checked;
      const controls = modal.querySelectorAll("button:enabled, input:enabled");
      const preventClose = event => event.preventDefault();
      modal.addEventListener("cancel", preventClose);
      for (const input of controls) input.disabled = true;
      error.textContent = "";
      try { await importRows(selection, copy ? profile : null); }
      catch (failure) { error.textContent = failure.message; }
      finally {
        modal.removeEventListener("cancel", preventClose);
        for (const input of controls) input.disabled = false;
      }
    };
  });
}
