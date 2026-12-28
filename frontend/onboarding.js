import { countText } from "./analysis.js";
import { extractResume, postEvidence } from "./evidence-api.js";
import { newEvidenceCandidates, pdfFactCandidates } from "./fact-evidence-import.js";
import { maskPrivate } from "./proof-privacy.js";
import { emptyResearch, jobPostingRoleOptions, matchRequirements, parseJobDescription, postingDate, requirementLevel, selectJobPostingRole, termsIn } from "./research.js";
import { mergeResumeCandidates, parseResumePdf } from "./resume-import.js";
import { renderPdfPageRecovery, renderResumeCandidateRows } from "./resume-ui.js";
import { questionGuide } from "./writer-guide.js";
import { latestEdit } from "./welcome-recent.js";
import { activeQuestions, addFacts, addQuestion, applyRoleChange, createWorkspace, planRoleChange, setApplicationState, setResearch, setResumeProfile } from "./workspace.js";

const MAX_PDF_BYTES = 5 * 1024 * 1024;
const MAX_JOB_TEXT = 50000;

// Keep the last open project first, then order by the most recent known edit.
export function recentProjects(projects, current) {
  return projects.map(({ workspace, lastEditedAt }, index) => ({
    index, current: workspace === current,
    company: maskPrivate(workspace.company), role: maskPrivate(workspace.role),
    edited: latestEdit(workspace, lastEditedAt),
  })).sort((a, b) => Number(b.current) - Number(a.current) || b.edited - a.edited || b.index - a.index).slice(0, 3);
}
const PRIVATE_LINE = /^(?:성명|이름|전화|연락처|휴대전화|이메일|주소|생년월일|name|phone|e-?mail|address)(?:\s|[:：]|$)|[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:^|\s)(?:\+82[-\s]?)?0?1[016789][-\s]?\d{3,4}[-\s]?\d{4}\b|^https?:\/\//iu;

function maskedPosting(posting) {
  const clean = { ...posting, text: maskPrivate(posting.text), title: maskPrivate(posting.title),
    organization: maskPrivate(posting.organization), roleText: maskPrivate(posting.roleText) };
  if (posting.roleScope) {
    const scope = posting.roleScope;
    clean.roleScope = { ...scope, rawText: maskPrivate(scope.rawText), commonText: maskPrivate(scope.commonText),
      roles: scope.roles.map(role => ({ title: maskPrivate(role.title), text: maskPrivate(role.text) })) };
  }
  return clean;
}

function postingSummary(requirements, questions) {
  const summary = { required: [], preferred: [], unclassified: [], questions: [] };
  for (const row of requirements) summary[requirementLevel(row)].push(row.text);
  for (const { title, rule } of questions) {
    const limits = [];
    if (rule.maxChars) limits.push(`${rule.maxChars}자`);
    if (rule.maxBytes) limits.push(`${rule.maxBytes}바이트`);
    if (rule.maxLines) limits.push(`${rule.maxLines}줄`);
    if (rule.includeSpaces !== undefined) limits.push(rule.includeSpaces ? "공백 포함" : "공백 제외");
    summary.questions.push({ title, limit: limits.join(" · ") || "제한 미확인" });
  }
  return summary;
}

function draftStarter(question) {
  const steps = questionGuide(question.title).steps;
  const outline = steps.map((step, index) =>
    index === 0 && step.title === "상황·과제" ? "[직무와 관련된 경험의 배경과 목표를 입력하세요.]" : `[${step.title} · ${step.text}]`);
  return [outline.join("\n\n"), "[직무와 관련된 경험을 입력하세요.]"]
    .find(text => !countText(text, question.rule).violations.length) ?? "";
}

export function buildOnboardingProject(filename, extraction, posting, roleIndex = posting.roleScope?.selected) {
  const { text, ...jobPosting } = selectJobPostingRole(maskedPosting(posting), roleIndex);
  const selectedRole = jobPosting.roleScope?.roles[roleIndex]?.title;
  const workspace = createWorkspace({
    company: jobPosting.organization.trim().slice(0, 200) || "회사 미확인",
    role: selectedRole ?? (jobPosting.title.trim().slice(0, 200) || "지원 직무 미확인"),
  });
  if (jobPosting.roleScope) applyRoleChange(workspace, planRoleChange(workspace, { text, ...jobPosting }));
  else setResearch(workspace, { ...emptyResearch(), jdText: text, ...(jobPosting.source ? { jobPosting } : {}) });
  if (jobPosting.deadline) setApplicationState(workspace, {
    deadline: jobPosting.deadline,
    ...(jobPosting.deadlineTime ? { deadlineTime: jobPosting.deadlineTime } : {}),
  });

  const pages = extraction.pages.map(page => ({ ...page, text: maskPrivate(page.text) }));
  const { candidates, truncated } = pdfFactCandidates(maskPrivate(filename), { pages });
  const relevant = newEvidenceCandidates([], candidates.filter(candidate =>
    !PRIVATE_LINE.test(candidate.text) && (candidate.text.length >= 6 || termsIn(candidate.text).length)));
  addFacts(workspace, relevant);
  const { questions, requirements } = parseJobDescription(text);
  if (!jobPosting.roleScope) for (const candidate of questions.slice(0, 100)) addQuestion(workspace, candidate);
  const question = activeQuestions(workspace)[0] ?? addQuestion(workspace, {
    title: "지원 직무와 관련된 경험과 본인의 역할을 기술해 주세요.",
    limit: MAX_JOB_TEXT, inferredCharLimit: true,
  });
  const matches = matchRequirements(workspace, requirements);
  // A writing guide is never an answer or a saved revision.
  const draft = { text: draftStarter(question), factIds: [] };
  const required = matches.filter(row => requirementLevel(row) === "required");
  const confirmed = required.filter(row => row.status === "covered").length;
  const related = required.filter(row => row.matches.some(match => match.matchedTerms.length)).length;
  return {
    workspace, question, draft, truncated, inferredQuestion: !questions.length,
    summary: postingSummary(requirements, questions),
    resumeImport: parseResumePdf(pages),
    match: { confirmed, related, total: required.length, score: required.length ? Math.round(related / required.length * 100) : null },
  };
}

export function withOnboardingResume(workspace, selected) {
  const { profile, added } = mergeResumeCandidates(workspace.resume ?? {}, selected);
  if (!added) return workspace;
  const next = { ...workspace };
  setResumeProfile(next, profile);
  return next;
}

function renderPostingSummary(container, summary, question) {
  container.replaceChildren();
  function addGroup(title, items, fallback) {
    const section = document.createElement("section");
    const heading = document.createElement("h4");
    heading.textContent = title;
    const list = document.createElement("ul");
    for (const value of items.length ? items : [fallback]) {
      const item = document.createElement("li");
      item.textContent = value;
      list.append(item);
    }
    section.append(heading, list);
    container.append(section);
  }
  addGroup("자격요건", summary.required, "필수 요건 미확인");
  addGroup("우대사항", summary.preferred, "우대사항 미확인");
  if (summary.unclassified.length) addGroup("필수·우대 구분 확인", summary.unclassified);
  addGroup("자소서 문항", summary.questions.map(item => `${item.title} · ${item.limit}`),
    `공고에서 문항을 찾지 못했습니다. 연습 문항으로 시작합니다.\n${question.title}`);
}

function pdfIssue(file) {
  if (!/\.pdf$/iu.test(file.name) || (file.type && !["application/pdf", "application/x-pdf", "application/octet-stream"].includes(file.type)))
    return "PDF 형식의 이력서를 선택하세요.";
  if (!file.size) return "파일이 비어 있습니다. 다른 PDF를 선택하세요.";
  return file.size > MAX_PDF_BYTES ? "5 MiB 이하의 PDF를 선택하세요." : "";
}

function pdfSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const unit = bytes >= 1024 * 1024 ? "MiB" : "KiB";
  return `${Number((bytes / (unit === "MiB" ? 1024 * 1024 : 1024)).toFixed(1))} ${unit}`;
}

export function mountResumePicker(form, changed) {
  const { resume } = form.elements;
  const picker = form.querySelector(".resume-picker");
  const remove = form.querySelector("[data-remove-resume]");
  const title = form.querySelector("[data-selected-file]");
  const detail = form.querySelector("[data-file-detail]");
  const error = form.querySelector("[data-file-error]");
  const emptyTitle = title.textContent;
  const emptyDetail = detail.textContent;
  let selected;

  function choose(files) {
    const file = files?.[0];
    const message = files && files.length !== 1 ? "이력서 PDF 하나만 선택하세요." : file && pdfIssue(file);
    error.hidden = !message;
    error.textContent = message || "";
    if (message) {
      // A browser selection replaces the old FileList before firing change.
      // An invalid drop leaves it untouched.
      if (files === resume.files) {
        if (selected) {
          const previous = new DataTransfer();
          previous.items.add(selected);
          resume.files = previous.files;
        } else resume.value = "";
      }
      return;
    }
    if (!file) resume.value = "";
    else if (files !== resume.files) resume.files = files;
    selected = file;
    picker.classList.toggle("has-file", Boolean(file));
    remove.hidden = !file;
    title.textContent = file ? maskPrivate(file.name) : emptyTitle;
    resume.title = title.textContent;
    detail.textContent = file ? `PDF · ${pdfSize(file.size)}` : emptyDetail;
    changed();
  }
  resume.addEventListener("change", () => choose(resume.files.length ? resume.files : null));
  remove.addEventListener("click", () => {
    choose(null);
    resume.focus();
  });
  for (const event of ["dragenter", "dragover"]) picker.addEventListener(event, e => {
    e.preventDefault();
    picker.classList.add("is-dragging");
  });
  picker.addEventListener("dragleave", e => {
    if (!picker.contains(e.relatedTarget)) picker.classList.remove("is-dragging");
  });
  picker.addEventListener("drop", e => {
    e.preventDefault();
    picker.classList.remove("is-dragging");
    if (e.dataTransfer) choose(e.dataTransfer.files);
  });
}

export function mountOnboarding(container, { onCreate }) {
  container.innerHTML = `<section class="quick-start" aria-labelledby="quick-start-title">
    <header class="quick-start-header">
      <h2 id="quick-start-title">공고로 시작</h2>
      <p>공고에서 요건과 문항을 찾습니다. 이력서를 추가하면 관련 경험도 함께 비교합니다.</p>
    </header>
    <form data-quick-start-form class="form-flow" novalidate>
      <div class="quick-start-fields">
        <div class="posting-entry">
          <label class="field"><span>채용공고 URL</span>
            <span class="posting-field">
              <svg viewBox="0 0 24 24" class="study-icon" aria-hidden="true"><path d="m9 15 6-6m-4-3 2-2a5 5 0 0 1 7 7l-3 3m-4 4-2 2a5 5 0 0 1-7-7l3-3"/></svg>
              <input type="url" name="posting" inputmode="url" autocomplete="off" maxlength="4096" placeholder="채용공고 URL을 붙여넣으세요" aria-describedby="posting-note">
              <span data-url-progress role="status" hidden>분석 중…</span>
            </span>
          </label>
          <div class="posting-help"><span id="posting-note" aria-live="polite">입력하면 자동으로 분석합니다.</span>
            <button type="button" class="btn ghost" data-enter-posting aria-expanded="false">본문 직접 입력</button>
          </div>
          <div data-quick-start-fallback hidden>
            <p id="posting-reason" data-posting-reason hidden></p>
            <label class="field"><span>회사명</span><input name="manualCompany" maxlength="200" aria-describedby="posting-reason"></label>
            <label class="field"><span>지원 직무</span><input name="manualRole" maxlength="200"></label>
            <label class="field"><span>공고 원문 붙여넣기</span>
              <textarea name="manualPosting" rows="5" maxlength="${MAX_JOB_TEXT}" placeholder="업무, 지원 자격, 자소서 문항을 붙여 넣으세요."></textarea>
            </label>
          </div>
        </div>
        <label class="field"><span id="resume-pdf-label">이력서 PDF · 선택</span>
          <span class="resume-picker">
            <svg viewBox="0 0 24 24" class="study-icon" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6m-8 10v-7m-3 3 3-3 3 3"/></svg>
            <strong data-selected-file aria-live="polite">이력서 파일 선택 또는 여기로 끌어 놓기</strong>
            <small data-file-detail>PDF · 최대 5 MiB</small>
            <input type="file" name="resume" accept=".pdf,application/pdf" aria-labelledby="resume-pdf-label" aria-describedby="quick-start-note resume-pdf-error">
          </span>
          <small id="resume-pdf-error" data-file-error role="alert" hidden></small>
        </label>
        <button class="btn ghost" data-remove-resume type="button" hidden>이력서 제거</button>
      </div>
      <label class="check-row" data-quick-start-temporary hidden>
        <input name="temporary" type="checkbox"><span>PDF 추출을 위한 임시 파일 생성을 허용합니다.</span>
      </label>
      <label class="field" data-quick-start-resume-fallback hidden><span>이력서 원문 붙여넣기</span>
        <textarea name="manualResume" rows="5" maxlength="${MAX_JOB_TEXT}" placeholder="PDF에서 읽지 못한 경력과 프로젝트 내용을 붙여 넣으세요."></textarea>
      </label>
      <p id="quick-start-note" class="visually-hidden">텍스트 PDF는 5 MiB까지 지원합니다. 외부 AI 없이 이 앱에서 자료를 처리합니다.</p>
      <div class="cta-row">
        <button class="btn primary" type="submit">공고 분석하기
          <svg class="study-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16m-7-7 7 7-7 7"/></svg>
        </button>
        <button class="btn ghost" type="button" data-quick-start-cancel hidden>취소</button>
      </div>
    </form>
    <p class="status-message" role="status" data-quick-start-status></p>
    <div data-quick-start-page-recovery hidden></div>
    <label class="field quick-start-role" hidden><span>지원 직무</span>
      <select data-quick-start-role aria-describedby="quick-start-role-note"></select>
      <small id="quick-start-role-note">선택한 직무와 공통 요건만 경험에 대조합니다.</small>
    </label>
    <section class="quick-start-result" aria-labelledby="quick-start-result-title" hidden>
      <h3 id="quick-start-result-title" tabindex="-1"></h3>
      <p data-quick-start-source class="metadata"></p>
      <label class="field" hidden><span>공고에서 찾지 못한 회사명</span><input data-missing-company maxlength="200"></label>
      <label class="field" hidden><span>공고에서 찾지 못한 직무</span><input data-missing-role maxlength="200"></label>
      <dl class="quick-start-metrics">
        <div><dt>사실 후보</dt><dd data-quick-start-facts></dd></div>
        <div><dt>필수 요건 관련도</dt><dd data-quick-start-score></dd></div>
      </dl>
      <p data-quick-start-match class="metadata"></p>
      <button class="btn primary" data-quick-start-open type="button">경험 선택으로 이동</button>
      <div class="posting-summary"></div>
      <details class="action-details" data-quick-start-resume-import hidden>
        <summary>이력서 양식에 추가</summary>
        <p class="metadata" data-quick-start-resume-note></p>
        <ul class="resume-import-list" data-quick-start-resume-list></ul>
        <button class="btn secondary" type="button" data-quick-start-open-resume disabled>선택한 항목으로 A4 미리보기 열기</button>
      </details>
    </section>
  </section>`;

  const form = container.querySelector("[data-quick-start-form]");
  const { resume, posting, temporary, manualResume, manualPosting, manualCompany, manualRole } = form.elements;
  const enterPosting = form.querySelector("[data-enter-posting]");
  const postingNote = form.querySelector("#posting-note");
  const defaultNote = postingNote.textContent;
  const reason = form.querySelector("[data-posting-reason]");
  const urlProgress = form.querySelector("[data-url-progress]");
  const submit = form.querySelector('button[type="submit"]');
  const cancel = form.querySelector("[data-quick-start-cancel]");
  const temporaryOption = form.querySelector("[data-quick-start-temporary]");
  const resumeFallback = form.querySelector("[data-quick-start-resume-fallback]");
  const fallback = form.querySelector("[data-quick-start-fallback]");
  const status = container.querySelector("[data-quick-start-status]");
  const recovery = container.querySelector("[data-quick-start-page-recovery]");
  const role = container.querySelector("[data-quick-start-role]");
  const preview = container.querySelector(".quick-start-result");
  const open = preview.querySelector("[data-quick-start-open]");
  const missingCompany = preview.querySelector("[data-missing-company]");
  const missingRole = preview.querySelector("[data-missing-role]");
  const resumeImport = preview.querySelector("[data-quick-start-resume-import]");
  const resumeList = resumeImport.querySelector("[data-quick-start-resume-list]");
  const openResume = resumeImport.querySelector("[data-quick-start-open-resume]");
  let pending;
  let scheduled;
  let extraction;
  let importedPosting;
  let roleInput;
  let project;
  let resumeCandidates = [];
  let opening = false;

  container.closest("dialog")?.addEventListener("close", () => {
    clearTimeout(scheduled);
    pending?.abort();
    pending = extraction = importedPosting = roleInput = project = undefined;
    form.reset();
    renderPdfPageRecovery(recovery);
    clearPreview();
  }, { once: true });

  function showStatus(message = "", isError = false) {
    status.textContent = maskPrivate(message);
    status.dataset.level = isError ? "error" : "info";
  }

  function setBusy(busy) {
    form.setAttribute("aria-busy", String(busy));
    urlProgress.hidden = !busy || !fallback.hidden;
    submit.disabled = busy;
    for (const input of [temporary, manualResume, manualPosting, manualCompany, manualRole]) input.disabled = busy;
    recovery.inert = busy;
    cancel.hidden = !busy;
  }

  function clearPreview() {
    preview.hidden = true;
    submit.hidden = false;
    role.parentElement.hidden = true;
    roleInput = undefined;
    project = undefined;
    resumeCandidates = [];
    resumeImport.hidden = true;
    resumeImport.open = false;
    resumeList.replaceChildren();
    showStatus();
  }

  function showPreview({ filename, extracted, job, pastedResume }, roleIndex) {
    const result = buildOnboardingProject(filename, extracted, job, roleIndex);
    const { workspace, question, summary, match } = result;
    project = workspace;
    preview.querySelector("[data-quick-start-facts]").textContent = `${workspace.facts.length}건 · 검토 필요`;
    preview.querySelector("[data-quick-start-score]").textContent = match.score === null ? "비교할 필수 요건 없음" : `${match.score}%`;
    const scope = workspace.research.jobPosting?.roleScope;
    const scopeNote = scope && !scope.roles[scope.selected].text ? "직무별 요건을 찾지 못해 공통 요건만 반영했습니다. " : "";
    preview.querySelector(".quick-start-metrics").hidden = !workspace.facts.length;
    preview.querySelector("[data-quick-start-match]").textContent = scopeNote + (!workspace.facts.length ?
      "다음 단계에서 직접 경험을 추가하거나 위에서 이력서 PDF를 선택하세요." : match.total ?
      `필수 요건 ${match.total}건 중 이력서에 관련 표현이 있는 요건 ${match.related}건 · 확인한 사실로 충족한 요건 ${match.confirmed}건` :
      "공고 원문에서 필수 요건을 확인한 뒤 직접 비교하세요.");
    preview.querySelector("h3").textContent = `${workspace.company} · ${workspace.role}`;
    missingCompany.parentElement.hidden = Boolean(job.organization.trim());
    missingRole.parentElement.hidden = Boolean(scope || job.title.trim());
    preview.querySelector("[data-quick-start-source]").textContent = [job.source ? new URL(job.source).hostname : "직접 입력",
      workspace.application?.deadline && `마감 ${workspace.application.deadline}`].filter(Boolean).join(" · ");
    renderPostingSummary(preview.querySelector(".posting-summary"), summary, question);
    const { candidates, skipped } = result.resumeImport;
    resumeCandidates = candidates.filter(item => !["name", "phone", "email"].includes(item.key));
    resumeImport.open = false;
    resumeImport.hidden = !resumeCandidates.length;
    renderResumeCandidateRows(resumeList, resumeCandidates, filename, !pastedResume);
    resumeImport.querySelector("[data-quick-start-resume-note]").textContent =
      "원문을 확인한 항목을 선택하세요. 이름과 연락처는 이력서에서 직접 입력하세요." +
      (skipped ? ` 구분하거나 입력하기 어려운 부분 ${skipped}개는 제외했습니다.` : "");
    updateOpenButtons();
    showStatus([extracted.warning, result.truncated && "이력서 앞쪽의 사실 후보 500건까지 읽었습니다.",
      summary.questions.length > 100 && "문항은 프로젝트에 앞쪽 100개만 추가했습니다."].filter(Boolean).join(" "));
    preview.hidden = false;
    submit.hidden = true;
  }

  function updatePageRecovery(updated) {
    if (opening) throw new Error("프로젝트를 여는 중입니다. 잠시 후 다시 시도하세요.");
    if (roleInput && !roleInput.pastedResume) {
      const next = { ...roleInput, extracted: updated };
      if (role.parentElement.hidden) showPreview(next);
      else if (role.value) showPreview(next, Number(role.value));
      roleInput = next;
    }
    extraction = updated;
    resumeFallback.hidden = Boolean(updated.pages.length);
  }

  role.addEventListener("change", () => {
    if (!roleInput || !role.value) return;
    preview.hidden = true;
    submit.hidden = false;
    project = undefined;
    try { showPreview(roleInput, Number(role.value)); }
    catch (error) { showStatus(error.message, true); }
  });

  function cancelAnalysis() {
    clearTimeout(scheduled);
    pending?.abort();
    pending = undefined;
    setBusy(false);
  }

  function manualMode(enabled, message = "") {
    postingNote.textContent = enabled ? "공고 원문을 붙여 넣으세요." : defaultNote;
    posting.removeAttribute("aria-invalid");
    reason.hidden = !message;
    reason.textContent = message;
    fallback.hidden = !enabled;
    enterPosting.setAttribute("aria-expanded", String(enabled));
    enterPosting.textContent = enabled ? "URL로 다시 시도" : "본문 직접 입력";
  }

  function scheduleAnalysis() {
    if (fallback.hidden && /^https?:\/\//iu.test(posting.value) && posting.validity.valid) {
      urlProgress.hidden = false;
      scheduled = setTimeout(() => {
        urlProgress.hidden = true;
        if (form.isConnected && form.getClientRects().length) analyze(true);
      }, 500);
    }
  }

  mountResumePicker(form, () => {
    cancelAnalysis();
    temporaryOption.hidden = true;
    temporary.checked = false;
    resumeFallback.hidden = true;
    manualResume.value = "";
    extraction = undefined;
    renderPdfPageRecovery(recovery);
    clearPreview();
    scheduleAnalysis();
  });
  for (const field of [manualResume, manualPosting, manualCompany, manualRole]) {
    field.addEventListener("input", clearPreview);
  }
  posting.addEventListener("input", () => {
    cancelAnalysis();
    importedPosting = undefined;
    missingCompany.value = missingRole.value = "";
    manualMode(false);
    clearPreview();
    scheduleAnalysis();
  });
  enterPosting.addEventListener("click", () => {
    cancelAnalysis();
    clearPreview();
    manualMode(fallback.hidden);
    if (!fallback.hidden) manualCompany.focus();
    else {
      posting.focus();
      if (posting.value.trim()) analyze(false);
    }
  });
  cancel.addEventListener("click", () => {
    cancelAnalysis();
    showStatus("가져오기를 취소했습니다.");
    submit.focus();
  });

  form.addEventListener("submit", event => {
    event.preventDefault();
    event.stopPropagation();
    analyze(false);
  });

  async function analyze(automatic) {
    clearTimeout(scheduled);
    if (pending || opening) return;
    urlProgress.hidden = true;
    const file = resume.files[0];
    const fileIssue = file && pdfIssue(file);
    if (fileIssue) {
      showStatus(fileIssue, true);
      resume.focus();
      return;
    }
    const resumeText = resumeFallback.hidden ? "" : maskPrivate(manualResume.value.trim());
    if (!resumeText && !temporaryOption.hidden && !temporary.checked) {
      showStatus("임시 파일 생성 허용을 선택하거나 이력서 원문을 붙여 넣으세요.", true);
      temporary.focus();
      return;
    }
    const manual = fallback.hidden ? "" : maskPrivate(manualPosting.value.trim());
    const url = posting.value.trim();
    if (!fallback.hidden && !manual) {
      showStatus("공고 원문을 입력한 뒤 다시 분석하세요.", true);
      manualPosting.focus();
      return;
    }
    if (!manual && !url) {
      postingNote.textContent = "채용공고 URL을 입력하세요.";
      posting.setAttribute("aria-invalid", "true");
      posting.focus();
      return;
    }
    if (!manual && (!posting.validity.valid || !/^https?:\/\//iu.test(url) || url !== maskPrivate(url))) {
      manualMode(true, url !== maskPrivate(url) ? "주소에 개인정보가 포함되어 있습니다." : "공고 주소 형식을 확인할 수 없습니다.");
      manualCompany.focus();
      return;
    }
    const pastedPosting = manual && { text: manual, source: "", title: maskPrivate(manualRole.value.trim()),
      organization: maskPrivate(manualCompany.value.trim()), deadline: "" };
    const controller = new AbortController();
    pending = controller;
    clearPreview();
    setBusy(true);
    showStatus(file ? "이력서와 공고를 분석하고 있습니다." : "공고에서 요건과 문항을 찾고 있습니다.");
    try {
      const [pdf, job] = await Promise.allSettled([
        !file ? { pages: [] } : resumeText ? { pages: [{ page: 1, text: resumeText, userText: true }] } :
          extraction ?? extractResume(file, !temporaryOption.hidden && temporary.checked, controller.signal),
        pastedPosting || importedPosting || postEvidence("/api/job-posting", { url }, {}, controller.signal),
      ]);
      if (pending !== controller || !container.isConnected) return;
      const messages = [];
      if (file && pdf.status === "fulfilled" && !resumeText) {
        extraction = pdf.value;
        if (!extraction.pages.length) resumeFallback.hidden = false;
        renderPdfPageRecovery(recovery, extraction, updatePageRecovery);
      }
      if (resumeText) renderPdfPageRecovery(recovery);
      if (pdf.status === "rejected") {
        messages.push(`PDF · ${pdf.reason.message}`);
        resumeFallback.hidden = false;
        if (pdf.reason.code === "temporary_file_required") temporaryOption.hidden = false;
      }
      if (job.status === "fulfilled" && !pastedPosting && !importedPosting) {
        importedPosting = maskedPosting({ ...job.value, checkedOn: postingDate() });
      }
      if (job.status === "rejected") {
        const errors = {
          unsupported_job_url: "자동 분석을 지원하지 않는 주소입니다.",
          multiple_job_postings: "링크에 여러 공고가 있습니다.",
          job_description_too_long: "공고가 너무 길어 자동 분석할 수 없습니다.",
          job_fetch_unavailable: "공고 페이지에 연결할 수 없습니다.",
        };
        manualMode(true, errors[job.reason.code] ?? "링크에서 공고 본문을 읽지 못했습니다.");
        showStatus();
      }
      if (messages.length) showStatus(messages.join("\n"), true);
      if (messages.length || job.status === "rejected") return;
      const input = { filename: resumeText ? "붙여넣은 이력서" : maskPrivate(file?.name), extracted: pdf.value,
        job: pastedPosting || importedPosting, pastedResume: Boolean(resumeText) };
      const roles = jobPostingRoleOptions(input.job);
      roleInput = input;
      if (roles.length) {
        const placeholder = new Option("지원할 직무를 선택하세요", "");
        placeholder.disabled = true;
        role.replaceChildren(placeholder, ...roles.map(({ title }, index) => new Option(title, String(index))));
        role.value = "";
        role.parentElement.hidden = false;
        showStatus("여러 직무가 있습니다. 지원할 직무를 선택하세요.");
        if (!automatic) role.focus();
      } else {
        showPreview(input);
        if (!automatic) preview.querySelector("h3").focus();
        else if (document.activeElement === posting || document.activeElement === resume) {
          preview.scrollIntoView({ block: "nearest" });
        }
      }
    } catch (error) {
      if (pending === controller && container.isConnected) {
        manualMode(true, maskPrivate(error.message));
        showStatus();
      }
    } finally {
      if (pending === controller) {
        pending = undefined;
        setBusy(false);
        if (!manual && !fallback.hidden && form.getClientRects().length) manualCompany.focus();
      }
    }
  }

  function updateOpenButtons() {
    open.disabled = opening;
    openResume.disabled = opening || !resumeList.querySelector("input:checked");
  }

  async function openProject(page) {
    if (!project || opening) return;
    const selected = page === "resume" ? [...resumeList.querySelectorAll("input:checked")]
      .map(check => resumeCandidates[Number(check.value)]) : [];
    if (page === "resume" && !selected.length) return;
    opening = true;
    updateOpenButtons();
    try {
      const next = { ...project };
      if (!missingCompany.parentElement.hidden && missingCompany.value.trim()) next.company = maskPrivate(missingCompany.value.trim());
      if (!missingRole.parentElement.hidden && missingRole.value.trim()) next.role = maskPrivate(missingRole.value.trim());
      await onCreate(withOnboardingResume(next, selected), page);
    }
    catch (error) { showStatus(error.message, true); }
    finally {
      opening = false;
      updateOpenButtons();
    }
  }

  resumeList.addEventListener("change", updateOpenButtons);
  open.addEventListener("click", () => openProject("facts"));
  openResume.addEventListener("click", () => openProject("resume"));
}
