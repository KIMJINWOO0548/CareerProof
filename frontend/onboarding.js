import { countText } from "./analysis.js";
import { extractResume, postEvidence } from "./evidence-api.js";
import { newEvidenceCandidates, pdfFactCandidates } from "./fact-evidence-import.js";
import { emptyResearch, jobPostingRoleOptions, matchRequirements, parseJobDescription, requirementLevel, selectJobPostingRole, termsIn } from "./research.js";
import { mergeResumeCandidates, parseResumePdf } from "./resume-import.js";
import { renderPdfPageRecovery, renderResumeCandidateRows } from "./resume-ui.js";
import { questionGuide } from "./writer-guide.js";
import { activeQuestions, addFacts, addQuestion, applyRoleChange, createWorkspace, planRoleChange, saveRevision, setApplicationState, setResearch, setResumeProfile } from "./workspace.js";

const MAX_PDF_BYTES = 5 * 1024 * 1024;
const MAX_JOB_TEXT = 50000;
const PRIVATE_LINE = /^(?:성명|이름|전화|연락처|휴대전화|이메일|주소|생년월일|name|phone|e-?mail|address)(?:\s|[:：]|$)|[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:^|\s)(?:\+82[-\s]?)?0?1[016789][-\s]?\d{3,4}[-\s]?\d{4}\b|^https?:\/\//iu;
const EXPERIENCE_CUE = /담당|맡아|개발|구현|분석|개선|수행|작성|운영|지원했|검증|관리했|설계|참여|도입|(?:built|developed|implemented|tested|analyzed|improved|managed)\b/iu;

function draftStarter(question, facts, matches) {
  const relatedFacts = new Set(matches.flatMap(row => row.matches
    .filter(match => match.matchedTerms.length && match.factId)
    .map(match => match.factId)));
  const questionTerms = new Set(termsIn(question.title));
  const experience = facts.filter(fact => fact.text.length >= 15 && fact.text.length <= 330 && EXPERIENCE_CUE.test(fact.text));
  const excerpt = experience.find(fact => termsIn(fact.text).some(term => questionTerms.has(term))) ??
    experience.find(fact => relatedFacts.has(fact.id)) ?? experience[0];
  const steps = questionGuide(question.title).steps;
  const hasSituation = steps[0].title === "상황·과제";
  const outline = steps.map((step, index) => {
    if (index === 1 && excerpt) return excerpt.text;
    return index === 0 && hasSituation ? "[직무와 관련된 경험의 배경과 목표를 입력하세요.]" : `[${step.title} · ${step.text}]`;
  });
  const fullDraft = outline.join("\n\n");
  const shortDraft = excerpt?.text ?? "[직무와 관련된 경험을 입력하세요.]";
  return [fullDraft, shortDraft].find(text => !countText(text, question.rule).violations.length) ?? "";
}

export function buildOnboardingProject(filename, extraction, posting, roleIndex = posting.roleScope?.selected) {
  const { text, ...jobPosting } = selectJobPostingRole(posting, roleIndex);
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

  const { candidates, truncated } = pdfFactCandidates(filename, extraction);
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
  const draft = saveRevision(workspace, question.id, { text: draftStarter(question, workspace.facts, matches), factIds: [], baseRevisionId: null });
  const required = matches.filter(row => requirementLevel(row) === "required");
  const confirmed = required.filter(row => row.status === "covered").length;
  const related = required.filter(row => row.matches.some(match => match.matchedTerms.length)).length;
  return {
    workspace, question, draft, truncated, inferredQuestion: !questions.length,
    resumeImport: parseResumePdf(extraction.pages),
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

export function mountOnboarding(container, { onCreate }) {
  container.innerHTML = `<section class="quick-start" aria-labelledby="quick-start-title">
    <header class="quick-start-header">
      <h2 id="quick-start-title">이력서와 공고로 시작</h2>
      <p>PDF에서 사실 후보를 뽑고, 공고와 얼마나 관련 있는지 살핀 뒤 첫 문항 초안을 만듭니다.</p>
    </header>
    <form data-quick-start-form class="form-flow">
      <div class="quick-start-fields">
        <label class="field"><span id="resume-pdf-label">이력서 PDF</span>
          <span class="resume-picker">
            <svg viewBox="0 0 24 24" class="study-icon" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6m-8 10v-7m-3 3 3-3 3 3"/></svg>
            <strong data-selected-file>이력서 파일 선택</strong>
            <small>텍스트 PDF · 최대 5 MiB</small>
            <input type="file" name="resume" accept=".pdf,application/pdf" aria-labelledby="resume-pdf-label" aria-describedby="quick-start-note" required>
          </span>
        </label>
        <label class="field"><span>지원 공고 URL</span>
          <span class="posting-field">
            <svg viewBox="0 0 24 24" class="study-icon" aria-hidden="true"><path d="m9 15 6-6m-4-3 2-2a5 5 0 0 1 7 7l-3 3m-4 4-2 2a5 5 0 0 1-7-7l3-3"/></svg>
            <input type="url" name="posting" inputmode="url" maxlength="4096" placeholder="채용 공고 링크를 붙여넣으세요" required>
          </span>
        </label>
      </div>
      <label class="check-row" data-quick-start-temporary hidden>
        <input name="temporary" type="checkbox"><span>PDF 추출을 위한 임시 파일 생성을 허용합니다.</span>
      </label>
      <label class="field" data-quick-start-resume-fallback hidden><span>이력서 원문 붙여넣기</span>
        <textarea name="manualResume" rows="5" maxlength="${MAX_JOB_TEXT}" placeholder="PDF에서 읽지 못한 경력과 프로젝트 내용을 붙여 넣으세요."></textarea>
      </label>
      <label class="field" data-quick-start-fallback hidden><span>공고 원문 붙여넣기</span>
        <textarea name="manualPosting" rows="5" maxlength="${MAX_JOB_TEXT}" placeholder="업무, 지원 자격, 자소서 문항을 붙여 넣으세요."></textarea>
      </label>
      <p id="quick-start-note" class="visually-hidden">텍스트 PDF는 5 MiB까지 지원합니다. 외부 AI 없이 이 앱에서 자료를 처리합니다.</p>
      <div class="cta-row">
        <button class="btn primary" type="submit">공고 분석하고 초안 만들기
          <svg class="study-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16m-7-7 7 7-7 7"/></svg>
        </button>
        <button class="btn ghost" type="button" data-quick-start-cancel hidden>취소</button>
      </div>
    </form>
    <p class="status-message" role="status" data-quick-start-status></p>
    <div data-quick-start-page-recovery hidden></div>
    <label class="field quick-start-role" hidden><span>지원 직무</span>
      <select data-quick-start-role aria-describedby="quick-start-role-note"></select>
      <small id="quick-start-role-note">선택한 직무와 공통 요건으로 매칭과 초안을 준비합니다.</small>
    </label>
    <section class="quick-start-result" aria-labelledby="quick-start-result-title" hidden>
      <h3 id="quick-start-result-title" tabindex="-1">검토용 초안</h3>
      <dl class="quick-start-metrics">
        <div><dt>사실 후보</dt><dd data-quick-start-facts></dd></div>
        <div><dt>필수 요건 관련도</dt><dd data-quick-start-score></dd></div>
      </dl>
      <p data-quick-start-match class="metadata"></p>
      <p data-quick-start-source class="metadata"></p>
      <h4 data-quick-start-question></h4>
      <p data-quick-start-draft class="plain-output"></p>
      <p class="metadata">가져온 사실은 ‘검토 필요’로 표시됩니다. 사실 원장에서 원문과 본인의 역할을 대조한 뒤 ‘사실 확인’을 누르세요.</p>
      <details class="action-details" data-quick-start-resume-import hidden>
        <summary>이력서 양식에 추가</summary>
        <p class="metadata" data-quick-start-resume-note></p>
        <ul class="resume-import-list" data-quick-start-resume-list></ul>
        <button class="btn secondary" type="button" data-quick-start-open-resume disabled>선택한 항목으로 A4 미리보기 열기</button>
      </details>
      <button class="btn primary" data-quick-start-open type="button">프로젝트에서 검토</button>
    </section>
  </section>`;

  const form = container.querySelector("[data-quick-start-form]");
  const { resume, posting, temporary, manualResume, manualPosting } = form.elements;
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
  const resumeImport = preview.querySelector("[data-quick-start-resume-import]");
  const resumeList = resumeImport.querySelector("[data-quick-start-resume-list]");
  const openResume = resumeImport.querySelector("[data-quick-start-open-resume]");
  let pending;
  let extraction;
  let importedPosting;
  let roleInput;
  let project;
  let resumeCandidates = [];
  let opening = false;

  container.closest("dialog")?.addEventListener("close", () => {
    pending?.abort();
    pending = extraction = importedPosting = roleInput = project = undefined;
    form.reset();
    renderPdfPageRecovery(recovery);
    clearPreview();
  }, { once: true });

  function showStatus(message = "", isError = false) {
    status.textContent = message;
    status.dataset.level = isError ? "error" : "info";
  }

  function setBusy(busy) {
    submit.disabled = busy;
    for (const input of [resume, posting, temporary, manualResume, manualPosting]) input.disabled = busy;
    recovery.inert = busy;
    cancel.hidden = !busy;
  }

  function clearPreview() {
    preview.hidden = true;
    submit.className = "btn primary";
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
    const { workspace, question, draft, match } = result;
    project = workspace;
    preview.querySelector("[data-quick-start-facts]").textContent = `${workspace.facts.length}건 · 검토 필요`;
    preview.querySelector("[data-quick-start-score]").textContent = match.score === null ? "비교할 필수 요건 없음" : `${match.score}%`;
    const scope = workspace.research.jobPosting?.roleScope;
    const scopeNote = scope && !scope.roles[scope.selected].text ? "직무별 요건을 찾지 못해 공통 요건만 반영했습니다. " : "";
    preview.querySelector("[data-quick-start-match]").textContent = scopeNote + (match.total ?
      `필수 요건 ${match.total}건 중 이력서에 관련 표현이 있는 요건 ${match.related}건 · 확인한 사실로 충족한 요건 ${match.confirmed}건` :
      "공고 원문에서 필수 요건을 확인한 뒤 직접 비교하세요.");
    preview.querySelector("[data-quick-start-source]").textContent = [workspace.company, workspace.role,
      workspace.application?.deadline && `마감 ${workspace.application.deadline}`].filter(Boolean).join(" · ");
    preview.querySelector("[data-quick-start-question]").textContent = result.inferredQuestion ?
      `연습 문항 · ${question.title}` : question.title;
    preview.querySelector("[data-quick-start-draft]").textContent = draft.text ||
      "이 문항의 짧은 분량 제한을 확인하고, 경험 한 가지부터 직접 정리하세요.";
    const { candidates, skipped } = result.resumeImport;
    resumeCandidates = candidates;
    resumeImport.open = false;
    resumeImport.hidden = !candidates.length;
    renderResumeCandidateRows(resumeList, candidates, filename, !pastedResume);
    resumeImport.querySelector("[data-quick-start-resume-note]").textContent =
      "원문을 확인한 항목을 선택하세요. 연락처도 선택한 경우에만 이력서에 추가됩니다." +
      (skipped ? ` 구분하거나 입력하기 어려운 부분 ${skipped}개는 제외했습니다.` : "");
    updateOpenButtons();
    showStatus([extracted.warning, result.truncated && "이력서 앞쪽의 사실 후보 500건까지 읽었습니다."].filter(Boolean).join(" "));
    preview.hidden = false;
    submit.className = "btn secondary";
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
    submit.className = "btn primary";
    project = undefined;
    try { showPreview(roleInput, Number(role.value)); }
    catch (error) { showStatus(error.message, true); }
  });

  resume.addEventListener("change", () => {
    form.querySelector("[data-selected-file]").textContent = resume.files[0]?.name ?? "이력서 파일 선택";
    temporaryOption.hidden = true;
    temporary.checked = false;
    resumeFallback.hidden = true;
    manualResume.value = "";
    extraction = undefined;
    renderPdfPageRecovery(recovery);
    clearPreview();
  });
  manualResume.addEventListener("input", clearPreview);
  posting.addEventListener("input", () => {
    importedPosting = undefined;
    fallback.hidden = true;
    manualPosting.value = "";
    posting.required = true;
    clearPreview();
  });
  manualPosting.addEventListener("input", () => {
    posting.required = !manualPosting.value.trim();
    clearPreview();
  });
  cancel.addEventListener("click", () => {
    pending?.abort();
    pending = undefined;
    setBusy(false);
    showStatus("가져오기를 취소했습니다.");
    submit.focus();
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    event.stopPropagation();
    if (pending) return;
    const file = resume.files[0];
    if (!file || !/\.pdf$/iu.test(file.name) || !file.size || file.size > MAX_PDF_BYTES) {
      showStatus("5 MiB 이하의 PDF 파일을 선택하세요.", true);
      resume.focus();
      return;
    }
    const resumeText = resumeFallback.hidden ? "" : manualResume.value.trim();
    if (!resumeText && !temporaryOption.hidden && !temporary.checked) {
      showStatus("임시 파일 생성 허용을 선택하거나 이력서 원문을 붙여 넣으세요.", true);
      temporary.focus();
      return;
    }
    const manual = fallback.hidden ? "" : manualPosting.value.trim();
    const url = posting.value.trim();
    const pastedPosting = manual && { text: manual, source: "", title: "", organization: "", deadline: "" };
    const controller = new AbortController();
    pending = controller;
    clearPreview();
    setBusy(true);
    showStatus("PDF와 공고를 읽고 있습니다.");
    try {
      const [pdf, job] = await Promise.allSettled([
        resumeText ? { pages: [{ page: 1, text: resumeText }] } :
          extraction ?? extractResume(file, !temporaryOption.hidden && temporary.checked, controller.signal),
        pastedPosting || importedPosting || postEvidence("/api/job-posting", { url }, {}, controller.signal),
      ]);
      if (pending !== controller || !container.isConnected) return;
      const messages = [];
      if (pdf.status === "fulfilled" && !resumeText) {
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
      if (job.status === "fulfilled" && !pastedPosting) importedPosting = job.value;
      if (job.status === "rejected") {
        messages.push(`공고 · ${job.reason.message}`);
        fallback.hidden = false;
      }
      if (messages.length) {
        showStatus(messages.join("\n"), true);
        return;
      }
      const input = { filename: resumeText ? "붙여넣은 이력서" : file.name, extracted: pdf.value,
        job: pastedPosting || importedPosting, pastedResume: Boolean(resumeText) };
      const roles = jobPostingRoleOptions(input.job);
      roleInput = input;
      if (roles.length) {
        const placeholder = new Option("지원할 직무를 선택하세요", "");
        placeholder.disabled = true;
        role.replaceChildren(placeholder, ...roles.map(({ title }, index) => new Option(title, String(index))));
        role.value = "";
        role.parentElement.hidden = false;
        showStatus();
        role.focus();
      } else {
        showPreview(input);
        preview.querySelector("h3").focus();
      }
    } catch (error) {
      if (pending === controller && container.isConnected) showStatus(error.message, true);
    } finally {
      if (pending === controller) {
        pending = undefined;
        setBusy(false);
      }
    }
  });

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
    try { await onCreate(withOnboardingResume(project, selected), page); }
    catch (error) { showStatus(error.message, true); }
    finally {
      opening = false;
      updateOpenButtons();
    }
  }

  resumeList.addEventListener("change", updateOpenButtons);
  open.addEventListener("click", () => openProject());
  openResume.addEventListener("click", () => openProject("resume"));
}
