import { applicationStatuses, completeNextAction, matchesPdfFingerprint, normalizeApplicationState, pdfFingerprint, recordSubmission,
  reviewSubmission, saveNextAction, submissionPosting } from "./application.js";
import { actionTypes, applicationEvents, applicationPriority, compareApplicationPriority, nextActionCalendar } from "./schedule.js";
import { trackerSource } from "./career-ops-import.js";
import { eventDisplay, importedSchedule, nextActionSection, readNextActionFields, readScheduleFields, scheduleFields,
  setScheduleDeadline } from "./schedule-ui.js";
import { download } from "./export-file.js";
import { prepareInterview } from "./interview.js";
import { activeQuestions } from "./role-scope.js";
import { resumeDraftChanges, resumeFields, resumeSections, resumeTemplates } from "./resume.js";
import { printResume } from "./resume-ui.js";
import { bindSubmissionPdf, submissionPdfFields } from "./submission-pdf-ui.js";
import { countText } from "./analysis.js";
import { matchRequirements, requiredCoverage } from "./research.js";

const emptyApplication = normalizeApplicationState();
const captureDate = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" });

const escapeHtml = value => String(value).replace(/[&<>"']/gu, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]));

function statusOptions(selected) {
  return Object.entries(applicationStatuses).map(([value, label]) =>
    `<option value="${value}"${value === selected ? " selected" : ""}>${label}</option>`).join("");
}

function stateOf(workspace) {
  return workspace.application ?? { ...emptyApplication, ...importedSchedule(workspace) };
}

function row(workspace, state, events, index, selected) {
  return `<li><button type="button" class="application-row" data-project-row="${index}"${selected ? ' aria-current="true"' : ""}>
    <span class="application-target"><strong>${escapeHtml(workspace.company)}</strong><small>${escapeHtml(workspace.role)}</small></span>
    <span class="application-phase" data-status="${state.status}">${applicationStatuses[state.status]}</span>
    <span class="application-due"${events.some(event => event.relevant && event.days <= 3) ? ' data-urgent=""' : ""}>
      ${events.length ? events.map(event => `<strong>${[event.type === "deadline" ? "마감" : actionTypes[event.type],
        event.label === "마감" ? "" : event.label].filter(Boolean).join(" · ")}</strong>
        <time datetime="${event.date}${event.time ? `T${event.time}${event.offset}` : ""}">${eventDisplay(event.date, event)}</time>`).join("") : "<strong>미정</strong>"}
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

function postingDetails(text, source) {
  return text ? `<details><summary>제출 직무의 공고 범위 보기</summary>
    ${source ? `<p class="muted application-snapshot-answer">${escapeHtml(source)}</p>` : ""}
    <p class="application-snapshot-answer">${escapeHtml(text)}</p></details>` : "";
}

function evidenceDetails(facts) {
  return facts.length ? `<dl>${facts.map(fact =>
    `<dt>${escapeHtml(fact.source)}</dt><dd class="application-snapshot-answer">${escapeHtml(fact.text)}</dd>`).join("")}</dl>` : "";
}

export function exportAnswerDetails(question, revision, facts) {
  const { chars } = countText(revision.text, question.rule);
  const linked = facts.filter(fact => fact.verified && revision.factIds.includes(fact.id));
  return `<div class="export-scope-controls export-evidence">
    <span>${chars} / ${question.limit}자</span>
    ${linked.length ? `<details><summary>연결 근거 ${linked.length}개</summary>${evidenceDetails(linked)}</details>` :
      '<span>연결한 근거 없음</span>'}
  </div>`;
}

function requirementDetails(links, facts) {
  return links?.length ? `<details><summary>공고 요건과 연결한 근거 ${links.length}개</summary>
    <ul>${links.map(link => `<li><strong>${escapeHtml(link.text)}</strong>
      ${evidenceDetails([facts.get(link.factId)])}</li>`).join("")}</ul></details>` : "";
}

function submissionCoverage(workspace) {
  if (!workspace.research?.jdText?.trim()) return "";
  const { totalRequired, covered, requiredGaps, unclassified } = requiredCoverage(matchRequirements(workspace));
  if (!totalRequired && !unclassified) return "";
  const summary = [totalRequired ? `필수 요건 ${totalRequired}개 중 ${covered}개 충족` : "",
    unclassified ? `구분 확인 ${unclassified}개 · 충족률 제외` : ""].filter(Boolean).join(" · ");
  if (!requiredGaps.length) return `<p class="muted">${summary}</p>`;
  return `<details class="submission-gaps"><summary>${summary}</summary>
    <p>보완할 요건을 선택하면 공고 매칭에서 근거를 확인할 수 있습니다. 제출 기록은 그대로 진행할 수 있습니다.</p>
    <ul>${requiredGaps.map(row => `<li><button type="button" class="btn ghost" data-submission-requirement="${escapeHtml(row.id)}">
      ${row.conditionReview ? "확인 필요" : row.status === "weak" ? "부분" : "누락"} · ${escapeHtml(row.text)}</button></li>`).join("")}</ul>
    </details>`;
}

function answerComparison({ title, editing, approved, unsaved }, facts) {
  const previous = approved?.factIds ?? [];
  const added = editing.factIds.filter(id => !previous.includes(id));
  const removed = previous.filter(id => !editing.factIds.includes(id));
  const evidence = (heading, ids) => ids.length ? `<h4>${heading}</h4>
    ${evidenceDetails(ids.map(id => facts.get(id)).filter(Boolean)) || '<p class="muted">표시할 수 있는 확인된 사실이 없습니다. 사실 원장에서 내용을 다시 확인하세요.</p>'}` : "";
  return `<details>
    <summary>${approved ? "확정 후 변경" : "미확정"} · ${escapeHtml(title)}</summary>
    ${approved?.text === editing.text ? '<p>본문은 같고 연결한 근거가 달라졌습니다.</p>' : `
      ${approved ? `<h4>현재 확정본</h4><p class="application-snapshot-answer">${escapeHtml(approved.text)}</p>` : ""}
      <h4>${unsaved ? "저장 전 편집본" : "저장한 편집본"}</h4>
      <p class="application-snapshot-answer">${escapeHtml(editing.text.trim() ? editing.text : "본문 없음")}</p>`}
    ${evidence("편집본에서 추가한 근거", added)}
    ${evidence("편집본에서 제외한 근거", removed)}
  </details>`;
}

export function buildSubmissionReview(workspace, { readDraft, readResumeDraft = () => undefined, application, onSave, onRecorded, onEditResume, onCheckRequirement }) {
  const review = reviewSubmission(workspace, readDraft);
  const openingReview = JSON.stringify(review);
  const resumeDraft = readResumeDraft();
  const openingResumeDraft = JSON.stringify(resumeDraft?.fields);
  const resumeChanges = resumeDraftChanges(workspace.resume, resumeDraft);
  const previousState = workspace.application;
  const facts = new Map([...review.facts, ...review.draftFacts].map(fact => [fact.id, fact]));
  const ready = !review.scopeMismatch && Boolean(review.resume || review.answers.length);
  const checkAnswers = review.unanswered.length > 0 || review.comparisons.length > 0;
  const html = `<form data-submission-review>
    <div class="submission-body">
    <div class="submission-sources">
    <section><h3>${escapeHtml(review.company)} · ${escapeHtml(review.role)}</h3>
    ${review.scopeMismatch ? `<p role="alert">프로젝트 직무는 ${escapeHtml(workspace.role)}입니다. 공고 화면에서 직무 변경을 먼저 확인해 주세요.</p>` : ""}
    ${postingDetails(review.postingText, review.postingSource)}
    ${review.scopeMismatch ? "" : submissionCoverage(workspace)}
    ${requirementDetails(review.requirementLinks, facts)}
    ${review.excluded.length ? `<details><summary>현재 제출 범위 밖의 문항 ${review.excluded.length}개</summary>
      <ul>${review.excluded.map(question => `<li>${escapeHtml(question.title)} · ${question.unclassified ? "범위 지정 필요" : "다른 직무 또는 이전 공고"}</li>`).join("")}</ul>
    </details>` : ""}
    </section>
    <section><h3>현재 직무 문항 ${review.questionCount}개 중 확정 답변 ${review.answers.length}개</h3>
      ${checkAnswers ? `<div class="submission-answer-changes">
        <p>미작성·미확정 문항은 제외합니다. 확정 후 수정한 문항은 기존 확정본을 기록합니다.</p>
        ${review.unanswered.map(question => `<p>미작성 · ${escapeHtml(question.title)}</p>`).join("")}
        ${review.comparisons.map(item => answerComparison(item, facts)).join("")}
      </div>` : ""}
      ${review.answers.length ? review.answers.map(answer => `<details><summary>${escapeHtml(answer.title)} · ${answer.count.chars}/${answer.limit}자</summary>
        <p class="application-snapshot-answer">${escapeHtml(answer.text)}</p>
        ${evidenceDetails(answer.factIds.map(id => facts.get(id)).filter(Boolean))}</details>`).join("") : '<p class="muted">저장한 확정 답변이 없습니다.</p>'}
    </section>
    <section><h3>저장한 이력서</h3>
      ${resumeChanges.length ? `<details open><summary>이력서 편집본에서 바뀐 항목 ${resumeChanges.length}개</summary>
        <dl>${resumeChanges.map(change => `<dt>${escapeHtml(change.label)}</dt>
          <dd class="application-snapshot-answer">저장본 · ${escapeHtml(change.saved || "비어 있음")}</dd>
          <dd class="application-snapshot-answer">편집본 · ${escapeHtml(change.draft || "비어 있음")}</dd>`).join("")}</dl>
        <div class="button-row"><button class="btn secondary" type="button" data-submission-edit-resume>이력서 편집으로 이동</button></div>
        ${ready ? '<label class="field"><span><input type="checkbox" name="useSavedResume"> 저장본으로 계속</span></label>' : ""}</details>` : ""}
      ${review.resume ? `<label class="field submission-kind"><span>제출 문서</span><select name="resumeKind">
        <option value="resume">이력서</option><option value="career">경력기술서</option></select></label>
        <details><summary>${resumeTemplates[review.resume.template ?? "modern"]} · 저장 내용 보기</summary>${resumeDetails(review.resume)}</details>
        ${ready ? '<button type="button" data-print-preflight class="btn secondary">선택한 문서 인쇄 · PDF 저장</button>' : ""}` : '<p class="muted">저장한 이력서 정보가 없습니다.</p>'}
    </section>
    </div>
    ${ready ? submissionPdfFields(Boolean(review.resume)) : ""}
    </div>
    <footer class="submission-actions">
      <p role="alert" class="application-feedback" data-submission-error></p>
      ${ready && checkAnswers ? `<label class="check-row submission-answer-scope">
        <input type="checkbox" name="confirmAnswerScope" required>
        ${review.answers.length ? `답변은 현재 확정본 ${review.answers.length}개만 기록합니다.` : "답변을 제외하고 저장한 이력서만 기록합니다."}
      </label>` : ""}
      <p class="muted">${ready ? "이 프로젝트에만 기록되며 채용 사이트로 전송되지 않습니다." :
        review.scopeMismatch ? "제출할 직무를 먼저 확인하세요." : "이력서나 확정 답변을 먼저 준비하세요."}</p>
      <div class="button-row">
        <button type="button" data-submission-cancel class="btn secondary">닫기</button>
        <button type="submit" class="btn primary"${ready && !checkAnswers && !resumeChanges.length ? "" : " disabled"}>제출 완료 기록</button>
      </div>
    </footer>
  </form>`;

  function bind(dialog) {
    const form = dialog.querySelector("[data-submission-review]");
    const action = form.querySelector('[type="submit"]');
    const error = form.querySelector("[data-submission-error]");
    const print = form.querySelector("[data-print-preflight]");
    const cancel = form.querySelector("[data-submission-cancel]");
    const close = dialog.querySelector("[data-close]");
    const preventClose = event => event.preventDefault();
    const useSaved = form.elements.useSavedResume;
    const confirmAnswers = form.elements.confirmAnswerScope;
    const confirmed = () => (!useSaved || useSaved.checked) && (!confirmAnswers || confirmAnswers.checked);
    let busy = false;
    let checkingPdf = false;
    function updateControls() {
      action.disabled = busy || checkingPdf || !ready || !confirmed();
      if (print) print.disabled = busy || Boolean(useSaved && !useSaved.checked);
    }
    bindSubmissionPdf(dialog, form, review.resume, checking => {
      checkingPdf = checking;
      updateControls();
    });
    if (useSaved) useSaved.onchange = updateControls;
    if (confirmAnswers) confirmAnswers.onchange = updateControls;
    updateControls();
    for (const button of form.querySelectorAll("[data-submission-requirement]")) {
      button.onclick = () => {
        if (busy || checkingPdf) return;
        try { onCheckRequirement?.(button.dataset.submissionRequirement); }
        catch (failure) { error.textContent = failure.message; }
      };
    }
    const editResume = form.querySelector("[data-submission-edit-resume]");
    if (editResume) editResume.onclick = () => {
      try { onEditResume?.(); }
      catch (failure) { error.textContent = failure.message; }
    };
    cancel.onclick = () => dialog.close();
    if (print) print.onclick = async () => {
      print.disabled = true;
      error.textContent = "";
      try { await printResume(review.resume, form.elements.resumeKind.value); }
      catch (failure) { error.textContent = failure.message; }
      finally { updateControls(); }
    };
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (action.disabled) return;
      busy = true;
      updateControls();
      form.setAttribute("aria-busy", "true");
      error.textContent = "";
      try {
        const chosen = form.elements.pdf.files[0];
        const resumeKind = form.elements.resumeKind?.value;
        const pdf = chosen ? await pdfFingerprint(chosen) : undefined;
        if (!dialog.open || !form.isConnected) return;
        if (form.elements.pdf.files[0] !== chosen || form.elements.resumeKind?.value !== resumeKind) {
          throw new Error("선택한 제출 문서나 PDF 파일이 바뀌었습니다. 내용을 다시 확인해 주세요.");
        }
        if (workspace.application !== previousState || JSON.stringify(reviewSubmission(workspace, readDraft)) !== openingReview ||
            JSON.stringify(readResumeDraft()?.fields) !== openingResumeDraft || !confirmed()) {
          throw new Error("검토 중에 제출 자료가 바뀌었습니다. 제출 전 확인을 다시 열어 주세요.");
        }
        const state = application ?? stateOf(workspace);
        const now = new Date();
        const submittedOn = state.submittedOn || new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul", dateStyle: "short" }).format(now);
        const status = ["planned", "draft"].includes(state.status) ? "submitted" : state.status;
        const next = recordSubmission(workspace, { ...state, submittedOn, status }, now, { pdf, resumeKind });
        const controls = form.querySelectorAll("input, select, button:not([disabled])");
        for (const control of controls) control.disabled = true;
        if (close) close.disabled = true;
        dialog.addEventListener("cancel", preventClose);
        try { await onSave(next); }
        finally {
          for (const control of controls) control.disabled = false;
          if (close) close.disabled = false;
          dialog.removeEventListener("cancel", preventClose);
        }
        if (form.isConnected) dialog.close();
        onRecorded?.();
      } catch (failure) {
        error.textContent = failure.message;
      } finally {
        busy = false;
        updateControls();
        form.removeAttribute("aria-busy");
      }
    });
  }
  return { html, bind };
}

function pastSubmission(snapshot, index, state) {
  const printable = snapshot.resume?.name && (snapshot.resume.summary ||
    Object.keys(resumeSections).some(key => snapshot.resume[key].length));
  const posting = submissionPosting(snapshot, state);
  const facts = new Map((snapshot.facts ?? []).map(fact => [fact.id, fact]));
  return `<details class="application-snapshot">
    <summary><time datetime="${snapshot.capturedAt}">${captureDate.format(new Date(snapshot.capturedAt))}</time>
    <span>${[snapshot.resume && (snapshot.resumeKind === "career" ? "경력기술서" : "이력서"), snapshot.answers.length && `답변 ${snapshot.answers.length}개`].filter(Boolean).join(" · ")}</span></summary>
    <p>${escapeHtml(snapshot.company)} · ${escapeHtml(snapshot.role)}</p>
    ${snapshot.submittedOn ? `<p class="muted">지원일 <time datetime="${snapshot.submittedOn}">${snapshot.submittedOn}</time></p>` : ""}
    ${posting ? postingDetails(posting.text, posting.source) : ""}
    <div class="button-row">
      <button class="btn secondary" type="button" data-snapshot-action="interview" data-snapshot-index="${index}" aria-expanded="false" aria-controls="application-interview-${index}">면접 질문 준비</button>
      ${printable ? `<button class="btn secondary" type="button" data-snapshot-action="resume" data-snapshot-index="${index}">이력서 인쇄</button>
      <button class="btn secondary" type="button" data-snapshot-action="career" data-snapshot-index="${index}">경력기술서 인쇄</button>` : ""}
      <button class="btn secondary" type="button" data-snapshot-action="download" data-snapshot-index="${index}">제출본 JSON 저장</button>
    </div>
    <section class="application-interview" id="application-interview-${index}" aria-labelledby="interview-title-${index}" hidden></section>
    ${snapshot.pdf ? `<details><summary>제출 PDF 지문 확인</summary>
      <p>${escapeHtml(snapshot.pdf.name)} · ${snapshot.pdf.size.toLocaleString("ko-KR")} 바이트</p>
      <p class="application-snapshot-answer">SHA-256 ${snapshot.pdf.sha256}</p>
      <label class="field"><span>확인할 PDF 파일</span><input type="file" accept=".pdf,application/pdf" data-snapshot-pdf="${index}"></label>
      <p role="status" data-pdf-match></p></details>` : ""}
    ${resumeDetails(snapshot.resume)}
    ${requirementDetails(snapshot.requirementLinks, facts)}
    ${snapshot.answers.map(answer => `<h4>${escapeHtml(answer.title)}${answer.characters === undefined ? "" : ` · ${answer.characters}/${answer.limit}자`}</h4>
      <p class="application-snapshot-answer">${escapeHtml(answer.text)}</p>${evidenceDetails((answer.factIds ?? []).map(id => facts.get(id)))}`).join("")}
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

function detailMarkup(workspace, state, draft, editingAction, canOpen) {
  const imported = importedSchedule(workspace);
  const importedLabel = imported.deadline ? eventDisplay(imported.deadline, imported.deadlineTime) : "";
  const hint = importedLabel && !workspace.application ? `공고 마감일이 입력되었습니다. ${importedLabel}` : "";
  const differentDeadline = imported.deadline !== state.deadline || imported.deadlineTime?.time !== state.deadlineTime?.time ||
    (imported.deadlineTime?.offset && imported.deadlineTime.offset !== state.deadlineTime?.offset);
  const included = activeQuestions(workspace);
  const excluded = workspace.questions.length - included.length;
  const approved = included.filter(question => question.approvedRevisionId).length;
  return `<div class="application-heading">
      <div><h2 id="application-detail-title" tabindex="-1">${escapeHtml(workspace.company)}</h2><p>${escapeHtml(workspace.role)}</p></div>
      ${canOpen ? '<button class="btn secondary" type="button" data-application-open>프로젝트 열기</button>' : ""}
    </div>
    ${trackerSource(state.tracker)}
    <form class="application-form">
      <div class="application-fields">
        <div class="field"><label for="application-status">진행 상태</label><select id="application-status" name="status">${statusOptions(draft.status)}</select></div>
        <label class="field"><span>마감일</span><input name="deadline" type="date" min="1000-01-01" max="9999-12-31" value="${draft.deadline}"></label>
        <label class="field"><span>지원일</span><input name="submittedOn" type="date" min="1000-01-01" max="9999-12-31" value="${draft.submittedOn}"></label>
      </div>
      ${hint ? `<p class="muted">${hint}</p>` : ""}
      ${scheduleFields(draft)}
      <div class="button-row">
        <button class="btn ${editingAction ? "secondary" : "primary"}" type="submit">지원 현황 저장</button>
        <span class="metadata">다른 화면으로 이동하거나 자료를 가져오기 전에 저장하세요.</span>
        ${importedLabel && differentDeadline ? `<button class="btn secondary" type="button" data-application-deadline>공고 마감일 ${importedLabel} 사용</button>` : ""}
      </div>
    </form>
    ${nextActionSection(state, editingAction)}
    <section class="application-archive" aria-labelledby="application-archive-title">
      <h3 id="application-archive-title">제출본 기록</h3>
      <p>지원 당시의 공고 범위, 이력서, 확정 답변과 연결 근거를 보관합니다.</p>
      ${excluded ? `<p class="muted">현재 직무의 확정 답변 ${approved}개가 기록 대상입니다. 다른 직무와 분류가 필요한 문항 ${excluded}개는 작성 이력에 보관됩니다.</p>` : ""}
      <button class="btn secondary" type="button" data-application-capture>제출 전 확인</button>
      ${state.snapshots.length ? `<div class="application-snapshots">${state.snapshots.map((snapshot, index) => pastSubmission(snapshot, index, state)).reverse().join("")}</div>` :
        '<p class="muted">보관한 제출본이 없습니다.</p>'}
    </section>`;
}

export function mountApplications(stage, { projects, onSave, onOpen, onReview, selectedWorkspace, previewInterview = false }) {
  if (!projects.length) {
    stage.innerHTML = '<p class="application-empty">프로젝트를 만든 뒤 지원 상태와 마감일을 기록할 수 있습니다.</p>';
    return;
  }
  stage.innerHTML = `<div class="application-dashboard">
    <section class="application-overview" aria-labelledby="application-overview-title">
      <div class="application-heading">
        <h2 id="application-overview-title">지원 프로젝트</h2>
        <button type="button" class="btn ghost" data-action="import-tracker">Career-Ops 가져오기</button>
      </div>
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
  const actionEdits = new Map();
  let selected = projects.includes(selectedWorkspace) ? selectedWorkspace : projects[0];
  let pending = false;

  function showProjects() {
    const keyword = search.value.trim().toLocaleLowerCase("ko-KR");
    const now = new Date();
    const entries = projects.map((workspace, index) => {
      const state = stateOf(workspace);
      return { workspace, index, state, events: applicationEvents(state, now), priority: applicationPriority(state, now) };
    }).filter(({ workspace, state }) => (!filter.value || filter.value === state.status) &&
      `${workspace.company} ${workspace.role}`.toLocaleLowerCase("ko-KR").includes(keyword));
    entries.sort((a, b) => compareApplicationPriority(a.priority, b.priority));
    list.innerHTML = entries.map(({ workspace, state, events, index }) => row(workspace, state, events, index, workspace === selected)).join("");
    dashboard.querySelector(".application-no-results").hidden = Boolean(entries.length);
  }

  function showEditor() {
    const state = stateOf(selected);
    editor.innerHTML = detailMarkup(selected, state, edits.get(selected) ?? state, actionEdits.get(selected)?.fields, Boolean(onOpen));
  }

  function enteredValues(form) {
    return { status: form.elements.status.value, deadline: form.elements.deadline.value, submittedOn: form.elements.submittedOn.value,
      ...readScheduleFields(form) };
  }

  function trackScheduleEdit(form) {
    const values = enteredValues(form);
    edits.set(selected, values);
    form.querySelector("[data-deadline-zone-hint]").hidden = !values.deadlineTime || Boolean(values.deadlineTime.offset);
  }

  async function save(buildState, { message, focus, afterSave }) {
    if (pending) return;
    const workspace = selected;
    const previous = workspace.application;
    const fields = editor.querySelectorAll("button:not([disabled]), select:not([disabled]), input:not([disabled])");
    pending = true;
    editor.setAttribute("aria-busy", "true");
    for (const field of fields) field.disabled = true;
    status.textContent = "";
    error.textContent = "";
    try {
      await onSave(workspace, buildState(stateOf(workspace)));
      afterSave?.(workspace);
      showProjects();
      showEditor();
      editor.querySelector(focus)?.focus();
      status.textContent = message;
    } catch (failure) {
      if (workspace.application !== previous) {
        showProjects();
        showEditor();
      }
      error.textContent = failure.message;
    } finally {
      pending = false;
      editor.removeAttribute("aria-busy");
      for (const field of fields) field.disabled = false;
    }
  }

  function saveApplicationForm(form, capture = false) {
    if (!form.reportValidity()) return;
    const values = enteredValues(form);
    return save(state => {
      const input = { ...state, ...values };
      return capture ? recordSubmission(selected, input) : normalizeApplicationState(input);
    }, {
      message: capture ? "제출본 기록을 저장했습니다." : "지원 현황을 저장했습니다.",
      focus: capture ? "[data-application-capture]" : '.application-form [type="submit"]',
      afterSave: workspace => edits.delete(workspace),
    });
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
    if (form?.matches(".application-form")) trackScheduleEdit(form);
    else if (form?.matches(".application-action-form")) {
      actionEdits.get(selected).fields = readNextActionFields(form);
    }
  });
  editor.addEventListener("submit", event => {
    event.preventDefault();
    const form = event.target;
    if (form.matches(".application-form")) void saveApplicationForm(form);
    else if (form.matches(".application-action-form") && form.reportValidity()) {
      const { expectedId } = actionEdits.get(selected);
      const fields = readNextActionFields(form);
      if (!fields.time) fields.offset = "";
      void save(state => saveNextAction(state, expectedId, fields), {
        message: "다음 일정을 저장했습니다.", focus: "[data-edit-next-action]",
        afterSave: workspace => actionEdits.delete(workspace),
      });
    }
  });
  editor.addEventListener("change", async event => {
    const input = event.target;
    if (input.dataset.snapshotPdf === undefined || !input.files[0]) return;
    const { pdf } = stateOf(selected).snapshots[Number(input.dataset.snapshotPdf)];
    const feedback = input.closest("details").querySelector("[data-pdf-match]");
    input.disabled = true;
    feedback.textContent = "PDF 지문을 비교하고 있습니다.";
    try {
      feedback.textContent = await matchesPdfFingerprint(pdf, input.files[0]) ?
        "제출 당시 기록한 PDF 지문과 일치합니다." : "제출 당시 기록한 PDF 지문과 다릅니다.";
    } catch (failure) { feedback.textContent = failure.message; }
    finally { input.disabled = false; input.value = ""; }
  });
  editor.addEventListener("click", async event => {
    const button = event.target.closest("button");
    if (!button || pending) return;
    const form = editor.querySelector(".application-form");
    if (button.hasAttribute("data-application-capture")) {
      if (!onReview) await saveApplicationForm(form, true);
      else if (form.reportValidity()) {
        const workspace = selected;
        try {
          onReview(workspace, { ...stateOf(workspace), ...enteredValues(form) }, () => {
            edits.delete(workspace);
            showProjects();
            showEditor();
            status.textContent = "제출본 기록을 저장했습니다.";
            editor.querySelector("[data-application-capture]").focus();
          });
        } catch (failure) { error.textContent = failure.message; }
      }
    } else if (button.hasAttribute("data-application-open")) {
      try { await onOpen(selected); }
      catch (failure) { error.textContent = failure.message; }
    } else if (button.hasAttribute("data-application-deadline")) {
      setScheduleDeadline(form, importedSchedule(selected));
      trackScheduleEdit(form);
      form.elements.deadline.focus();
    } else if (button.hasAttribute("data-confirm-deadline-zone")) {
      form.elements.deadlineOffset.value = "+09:00";
      trackScheduleEdit(form);
      form.elements.deadlineOffset.focus();
    } else if (button.hasAttribute("data-new-next-action") || button.hasAttribute("data-edit-next-action")) {
      const action = stateOf(selected).nextAction;
      if (Boolean(action) !== button.hasAttribute("data-edit-next-action")) return;
      const fields = action ?? { type: "interview", title: "", date: "", time: "", offset: "+09:00" };
      actionEdits.set(selected, { expectedId: action?.id ?? null, fields });
      status.textContent = "";
      error.textContent = "";
      showEditor();
      editor.querySelector('[name="actionTitle"]').focus();
    } else if (button.hasAttribute("data-cancel-next-action")) {
      actionEdits.delete(selected);
      error.textContent = "";
      showEditor();
      editor.querySelector("[data-edit-next-action], [data-new-next-action]").focus();
    } else if (button.hasAttribute("data-complete-next-action")) {
      const expectedId = button.dataset.completeNextAction;
      await save(state => completeNextAction(state, expectedId), {
        message: "일정을 완료로 표시했습니다.", focus: "[data-new-next-action]",
        afterSave: workspace => actionEdits.delete(workspace),
      });
    } else if (button.hasAttribute("data-export-next-action")) {
      try { download("지원-다음-일정.ics", nextActionCalendar(stateOf(selected).nextAction), "text/calendar;charset=utf-8"); }
      catch (failure) { error.textContent = failure.message; }
    } else if (button.dataset.snapshotAction) {
      const snapshot = stateOf(selected).snapshots[Number(button.dataset.snapshotIndex)];
      error.textContent = "";
      try {
        if (button.dataset.snapshotAction === "interview") {
          toggleInterview(button, snapshot, selected);
        } else if (button.dataset.snapshotAction === "download") {
          const filename = `제출본-${snapshot.capturedAt.replace(/[:.]/gu, "-")}.json`;
          const posting = submissionPosting(snapshot, stateOf(selected));
          download(filename, JSON.stringify(posting ? { ...snapshot, posting } : snapshot, null, 2), "application/json");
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
