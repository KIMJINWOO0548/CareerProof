import { applicationStatuses, deadlineInfo, normalizeApplicationState, recordSubmission } from "./application.js";
import { download } from "./export-file.js";
import { prepareInterview } from "./interview.js";
import { resumeFields, resumeSections } from "./resume.js";
import { printResume } from "./resume-ui.js";

const emptyApplication = normalizeApplicationState();
const captureDate = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" });

const escapeHtml = value => String(value).replace(/[&<>"']/gu, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]));

function statusOptions(selected) {
  return Object.entries(applicationStatuses).map(([value, label]) =>
    `<option value="${value}"${value === selected ? " selected" : ""}>${label}</option>`).join("");
}

function importedDeadline(workspace) {
  const date = workspace.research?.jobPosting?.deadline ?? "";
  try {
    deadlineInfo(date);
    return date;
  } catch {
    return "";
  }
}

function stateOf(workspace) {
  return workspace.application ?? { ...emptyApplication, deadline: importedDeadline(workspace) };
}

function row(workspace, state, due, index, selected) {
  return `<li><button type="button" class="application-row" data-project-row="${index}"${selected ? ' aria-current="true"' : ""}>
    <span class="application-target"><strong>${escapeHtml(workspace.company)}</strong><small>${escapeHtml(workspace.role)}</small></span>
    <span class="application-phase" data-status="${state.status}">${applicationStatuses[state.status]}</span>
    <span class="application-due"${due.days !== null && due.days >= 0 && due.days <= 3 ? ' data-urgent=""' : ""}>
      <strong>${due.label}</strong>${state.deadline ? `<time datetime="${state.deadline}">${state.deadline}</time>` : ""}
    </span>
  </button></li>`;
}

function resumeDetails(resume) {
  if (!resume) return "";
  const fields = entries => entries.filter(([key]) => resume[key]).map(([key, field]) =>
    `<dt>${field.label}</dt><dd>${escapeHtml(resume[key])}</dd>`).join("");
  return `<dl class="application-snapshot-profile">${fields(Object.entries(resumeFields))}</dl>` +
    Object.entries(resumeSections).filter(([key]) => resume[key].length).map(([key, section]) =>
      `<h4>${section.title}</h4><ul>${resume[key].map(item => `<li>${Object.values(item).filter(Boolean).map(escapeHtml).join(" · ")}</li>`).join("")}</ul>`).join("");
}

function pastSubmission(snapshot, index) {
  const printable = snapshot.resume?.name && (snapshot.resume.summary ||
    Object.keys(resumeSections).some(key => snapshot.resume[key].length));
  return `<details class="application-snapshot">
    <summary><time datetime="${snapshot.capturedAt}">${captureDate.format(new Date(snapshot.capturedAt))}</time>
    <span>${[snapshot.resume && "이력서", snapshot.answers.length && `답변 ${snapshot.answers.length}개`].filter(Boolean).join(" · ")}</span></summary>
    ${snapshot.submittedOn ? `<p class="muted">지원일 <time datetime="${snapshot.submittedOn}">${snapshot.submittedOn}</time></p>` : ""}
    <div class="button-row">
      <button class="btn secondary" type="button" data-snapshot-action="interview" data-snapshot-index="${index}" aria-expanded="false" aria-controls="application-interview-${index}">면접 질문 준비</button>
      ${printable ? `<button class="btn secondary" type="button" data-snapshot-action="resume" data-snapshot-index="${index}">이력서 인쇄</button>
      <button class="btn secondary" type="button" data-snapshot-action="career" data-snapshot-index="${index}">경력기술서 인쇄</button>` : ""}
      <button class="btn secondary" type="button" data-snapshot-action="download" data-snapshot-index="${index}">제출본 JSON 저장</button>
    </div>
    <section class="application-interview" id="application-interview-${index}" aria-labelledby="interview-title-${index}" hidden></section>
    ${resumeDetails(snapshot.resume)}
    ${snapshot.answers.map(answer => `<h4>${escapeHtml(answer.title)}</h4><p class="application-snapshot-answer">${escapeHtml(answer.text)}</p>`).join("")}
  </details>`;
}

function toggleInterview(button, snapshot, workspace) {
  const section = button.closest(".application-snapshot").querySelector(".application-interview");
  if (!section.hidden) {
    section.hidden = true;
    button.setAttribute("aria-expanded", "false");
    return;
  }
  if (!section.childElementCount) {
    const { questions, missingRevisionCount } = prepareInterview(snapshot, workspace);
    section.innerHTML = `<h4 id="interview-title-${button.dataset.snapshotIndex}" tabindex="-1">면접 질문 ${questions.length}개</h4>
      ${missingRevisionCount ? `<p class="muted">확인할 원래 근거 연결이 없는 답변 ${missingRevisionCount}개는 제출한 문구를 기준으로 질문을 준비했습니다.</p>` : ""}
      ${questions.length ? `<ol class="application-interview-list">${questions.map(item => `<li>
        <h5>${escapeHtml(item.question)}</h5>
        <figure><figcaption>${escapeHtml(item.source)}</figcaption><blockquote>${escapeHtml(item.excerpt)}</blockquote></figure>
        <p>${escapeHtml(item.approach)}</p>
        ${item.evidence.length ? `<dl>${item.evidence.map(fact => `<div>
          <dt>${escapeHtml(fact.source)}</dt><dd>${escapeHtml(fact.text)}</dd>
        </div>`).join("")}</dl>` : `<p class="application-interview-check muted">${escapeHtml(item.check)}</p>`}
      </li>`).join("")}</ol>` : '<p class="muted">질문을 만들려면 경력·프로젝트·기술이 포함된 이력서나 확정 답변을 기록하세요.</p>'}`;
  }
  section.hidden = false;
  button.setAttribute("aria-expanded", "true");
  section.querySelector("h4").focus();
}

function detailMarkup(workspace, state, draft, canOpen) {
  const imported = importedDeadline(workspace);
  const hint = imported && !workspace.application ? `공고에서 가져온 마감일 ${imported}이 입력되었습니다.` : "";
  return `<div class="application-heading">
      <div><h2 id="application-detail-title" tabindex="-1">${escapeHtml(workspace.company)}</h2><p>${escapeHtml(workspace.role)}</p></div>
      ${canOpen ? '<button class="btn secondary" type="button" data-application-open>프로젝트 열기</button>' : ""}
    </div>
    <form class="application-form">
      <div class="application-fields">
        <div class="field"><label for="application-status">진행 상태</label><select id="application-status" name="status">${statusOptions(draft.status)}</select></div>
        <label class="field"><span>마감일</span><input name="deadline" type="date" min="1000-01-01" max="9999-12-31" value="${draft.deadline}"></label>
        <label class="field"><span>지원일</span><input name="submittedOn" type="date" min="1000-01-01" max="9999-12-31" value="${draft.submittedOn}"></label>
      </div>
      ${hint ? `<p class="muted">${hint}</p>` : ""}
      <div class="button-row">
        <button class="btn primary" type="submit">지원 현황 저장</button>
        ${imported && state.deadline !== imported ? `<button class="btn secondary" type="button" data-application-deadline="${imported}">공고 마감일 ${imported} 사용</button>` : ""}
      </div>
    </form>
    <section class="application-archive" aria-labelledby="application-archive-title">
      <h3 id="application-archive-title">제출본 기록</h3>
      <p>지원 당시의 이력서 정보와 확정한 문항 답변을 보관합니다.</p>
      <button class="btn secondary" type="button" data-application-capture>현재 제출본 기록</button>
      ${state.snapshots.length ? `<div class="application-snapshots">${state.snapshots.map(pastSubmission).reverse().join("")}</div>` :
        '<p class="muted">보관한 제출본이 없습니다.</p>'}
    </section>`;
}

export function mountApplications(stage, { projects, onSave, onOpen, selectedWorkspace, previewInterview = false }) {
  if (!projects.length) {
    stage.innerHTML = '<p class="application-empty">프로젝트를 만든 뒤 지원 상태와 마감일을 기록할 수 있습니다.</p>';
    return;
  }
  stage.innerHTML = `<div class="application-dashboard">
    <section class="application-overview" aria-labelledby="application-overview-title">
      <h2 id="application-overview-title">지원 프로젝트</h2>
      <div class="application-filters">
        <label class="field"><span>회사·직무 검색</span><input type="search" placeholder="회사 또는 직무"></label>
        <div class="field"><label for="application-filter">상태 필터</label><select id="application-filter"><option value="">전체 상태</option>${statusOptions()}</select></div>
      </div>
      <ul class="application-list"></ul>
      <p class="application-no-results muted" hidden>검색 조건에 맞는 프로젝트가 없습니다.</p>
    </section>
    <section class="application-detail" aria-labelledby="application-detail-title">
      <p class="application-feedback" role="status"></p>
      <p class="application-feedback" role="alert"></p>
      <div class="application-editor"></div>
    </section>
  </div>`;

  const dashboard = stage.querySelector(".application-dashboard");
  const search = dashboard.querySelector("input[type=search]");
  const filter = dashboard.querySelector(".application-filters select");
  const list = dashboard.querySelector(".application-list");
  const editor = dashboard.querySelector(".application-editor");
  const status = dashboard.querySelector('[role="status"]');
  const error = dashboard.querySelector('[role="alert"]');
  const edits = new Map();
  let selected = projects.includes(selectedWorkspace) ? selectedWorkspace : projects[0];
  let pending = false;

  function showProjects() {
    const keyword = search.value.trim().toLocaleLowerCase("ko-KR");
    const now = new Date();
    const entries = projects.map((workspace, index) => {
      const state = stateOf(workspace);
      const due = deadlineInfo(state.deadline, now);
      const group = due.days === null ? 2 : due.days < 0 ? 1 : 0;
      return { workspace, index, state, due, group };
    }).filter(({ workspace, state }) => (!filter.value || filter.value === state.status) &&
      `${workspace.company} ${workspace.role}`.toLocaleLowerCase("ko-KR").includes(keyword));
    entries.sort((a, b) => a.group - b.group || Math.abs(a.due.days) - Math.abs(b.due.days));
    list.innerHTML = entries.map(({ workspace, state, due, index }) => row(workspace, state, due, index, workspace === selected)).join("");
    dashboard.querySelector(".application-no-results").hidden = Boolean(entries.length);
  }

  function showEditor() {
    const state = stateOf(selected);
    editor.innerHTML = detailMarkup(selected, state, edits.get(selected) ?? state, Boolean(onOpen));
  }

  function enteredValues(form) {
    return { status: form.elements.status.value, deadline: form.elements.deadline.value, submittedOn: form.elements.submittedOn.value };
  }

  async function save(form, capture) {
    if (pending || !form.reportValidity()) return;
    const values = enteredValues(form);
    const workspace = selected;
    const previous = workspace.application;
    const fields = form.querySelectorAll("button, select, input");
    const captureButton = editor.querySelector("[data-application-capture]");
    pending = true;
    form.setAttribute("aria-busy", "true");
    for (const field of [...fields, captureButton]) field.disabled = true;
    status.textContent = "";
    error.textContent = "";
    try {
      const input = { ...stateOf(workspace), ...values };
      const next = capture ? recordSubmission(workspace, input) : normalizeApplicationState(input);
      await onSave(workspace, next);
      edits.delete(workspace);
      showProjects();
      showEditor();
      editor.querySelector(capture ? "[data-application-capture]" : '[type="submit"]').focus();
      status.textContent = capture ? "제출본 기록을 저장했습니다." : "지원 현황을 저장했습니다.";
    } catch (failure) {
      if (workspace.application !== previous) {
        showProjects();
        showEditor();
      }
      error.textContent = failure.message;
    } finally {
      pending = false;
      form.removeAttribute("aria-busy");
      for (const field of [...fields, captureButton]) field.disabled = false;
    }
  }

  search.addEventListener("input", showProjects);
  filter.addEventListener("change", showProjects);
  list.addEventListener("click", event => {
    const button = event.target.closest("[data-project-row]");
    if (!button || pending) return;
    selected = projects[Number(button.dataset.projectRow)];
    list.querySelector("[aria-current]")?.removeAttribute("aria-current");
    button.setAttribute("aria-current", "true");
    status.textContent = "";
    error.textContent = "";
    showEditor();
    editor.querySelector("h2").focus();
  });
  editor.addEventListener("input", event => {
    const form = event.target.closest("form");
    if (form) edits.set(selected, enteredValues(form));
  });
  editor.addEventListener("submit", event => {
    event.preventDefault();
    void save(event.target, false);
  });
  editor.addEventListener("click", async event => {
    const button = event.target.closest("button");
    if (!button || pending) return;
    const form = editor.querySelector("form");
    if (button.hasAttribute("data-application-capture")) {
      await save(form, true);
    } else if (button.hasAttribute("data-application-open")) {
      try { await onOpen(selected); }
      catch (failure) { error.textContent = failure.message; }
    } else if (button.dataset.applicationDeadline) {
      form.elements.deadline.value = button.dataset.applicationDeadline;
      edits.set(selected, enteredValues(form));
      form.elements.deadline.focus();
    } else if (button.dataset.snapshotAction) {
      const snapshot = stateOf(selected).snapshots[Number(button.dataset.snapshotIndex)];
      error.textContent = "";
      try {
        if (button.dataset.snapshotAction === "interview") {
          toggleInterview(button, snapshot, selected);
        } else if (button.dataset.snapshotAction === "download") {
          const filename = `제출본-${snapshot.capturedAt.replace(/[:.]/gu, "-")}.json`;
          download(filename, JSON.stringify(snapshot, null, 2), "application/json");
        } else {
          await printResume(snapshot.resume, button.dataset.snapshotAction);
        }
      } catch (failure) { error.textContent = failure.message; }
    }
  });

  showProjects();
  showEditor();
  if (previewInterview) {
    const button = editor.querySelector('[data-snapshot-action="interview"]');
    if (button) {
      button.closest("details").open = true;
      toggleInterview(button, stateOf(selected).snapshots[Number(button.dataset.snapshotIndex)], selected);
    }
  }
}
