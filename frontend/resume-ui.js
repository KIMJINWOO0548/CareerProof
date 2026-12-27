import { normalizeResumeProfile, resumeDigest, resumeDocument, resumeDraftChanges, resumeEditFields, resumeFields,
  resumeSections, resumeTableHeaders, resumeTemplates } from "./resume.js";
import { base64File, postEvidence } from "./evidence-api.js";
import { mergePdfPageText, mergeResumeCandidates, parseResumePdf } from "./resume-import.js";

const maxPdfBytes = 5 * 1024 * 1024;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function renderResumeCandidateRows(list, candidates, source, hasPages = true) {
  list.replaceChildren();
  for (const [index, { key, values, page, endPage, manualPages }] of candidates.entries()) {
    const row = element("li", "resume-import-row");
    const label = element("label", "check-row");
    const check = element("input");
    check.type = "checkbox";
    check.value = index;
    const info = element("span");
    info.append(element("strong", "", resumeSections[key]?.title ?? resumeFields[key].label));
    for (const value of Object.values(values).filter(Boolean)) info.append(element("span", "resume-import-value", value));
    const pages = page === endPage ? String(page) : `${page}–${endPage}`;
    const origin = hasPages ? `${source} · ${pages}쪽` : source;
    const pasted = manualPages?.length ? ` · 원문 입력 ${manualPages.join(", ")}쪽` : "";
    info.append(element("small", "resume-import-source", origin + pasted));
    label.append(check, info);
    row.append(label);
    list.append(row);
  }
}

function fieldMarkup(fields) {
  return Object.entries(fields).map(([key, field]) => {
    const attributes = `data-resume-field="${key}" maxlength="${field.max}"${field.placeholder ? ` placeholder="${field.placeholder}"` : ""}`;
    const input = field.multiline ? `<textarea ${attributes} rows="3"></textarea>`
      : `<input ${attributes} type="${field.type ?? "text"}"${field.autocomplete ? ` autocomplete="${field.autocomplete}"` : ""}>`;
    return `<label class="field${field.multiline ? " resume-wide" : ""}"><span>${field.label}</span>${input}</label>`;
  }).join("");
}

function fieldValues(container, fields, values) {
  return Object.fromEntries(Object.keys(fields).map(key => {
    const field = container.querySelector(`[data-resume-field="${key}"]`);
    if (values) field.value = values[key] ?? "";
    return [key, field.value];
  }));
}

function relabelRows(rows, button, section) {
  button.disabled = rows.childElementCount >= section.max;
  for (const [i, row] of [...rows.children].entries()) {
    const title = `${section.title} 항목 ${i + 1}`;
    row.querySelector("legend").textContent = title;
    row.querySelector("[data-resume-remove]").setAttribute("aria-label", `${title} 삭제`);
  }
}

function addRow(rows, section, values) {
  const row = element("fieldset", "resume-row");
  row.innerHTML = `<legend></legend><div class="resume-fields">${fieldMarkup(section.fields)}</div>
    <button class="btn ghost resume-remove" type="button" data-resume-remove>삭제</button>`;
  fieldValues(row, section.fields, values);
  rows.append(row);
  return row;
}

export function mountResume(stage, rawProfile, { draft, onDraftChange, onSave }) {
  const profile = draft?.fields ?? resumeEditFields(rawProfile);
  stage.innerHTML = `<div class="resume-workbench"><form class="resume-editor">
    <div class="resume-toolbar">
      <button class="btn primary" type="submit">이력서 정보 저장</button>
      <button class="btn secondary" type="button" data-resume-import>PDF 가져오기</button>
      <button class="btn ghost resume-preview-jump" type="button" data-resume-preview-jump>미리보기</button>
      <button class="btn secondary" type="button" data-resume-print="resume">이력서 인쇄 · PDF 저장</button>
      <button class="btn secondary" type="button" data-resume-print="career">경력기술서 인쇄 · PDF 저장</button>
    </div>
    <p class="resume-feedback" role="status"></p><p class="resume-feedback" role="alert"></p>
    <section class="resume-section" data-resume-conflict hidden>
      <h2>저장본이 바뀌었습니다</h2>
      <p>저장한 이력서와 보존한 편집 내용을 비교한 뒤 저장하세요.</p>
      <dl data-resume-conflict-details></dl>
      <label><input type="checkbox" data-resume-confirm-base> 비교한 편집 내용으로 저장</label>
    </section>
    <section class="resume-section" data-resume-person>
      <h2>기본 정보</h2>
      <p class="resume-description">연락처는 입력한 경우 인쇄물과 작업 JSON에 포함됩니다.</p>
      <div class="resume-fields">${fieldMarkup(resumeFields)}</div>
    </section>
    ${Object.entries(resumeSections).map(([key, section]) => `<section class="resume-section" data-resume-section="${key}">
      <h2>${section.title}</h2><div class="resume-rows"></div>
      <button class="btn secondary" type="button" data-resume-add>${section.title} 추가</button>
    </section>`).join("")}
  </form>
  <aside class="resume-live" aria-labelledby="resume-live-title">
    <header class="resume-live-toolbar">
      <div><h2 id="resume-live-title" tabindex="-1">A4 미리보기</h2><p class="resume-live-count" role="status"></p></div>
      <div class="resume-live-options">
        <label class="field"><span id="resume-kind-label">문서 유형</span><select data-resume-kind aria-labelledby="resume-kind-label"><option value="resume">이력서</option><option value="career">경력기술서</option></select></label>
        <label class="field"><span id="resume-template-label">템플릿</span><select data-resume-template aria-labelledby="resume-template-label">
          ${Object.entries(resumeTemplates).map(([key, name]) => `<option value="${key}">${name}</option>`).join("")}
        </select></label>
      </div>
    </header>
    <div class="resume-live-window" tabindex="0" role="region" aria-label="미리보기 용지">
      <div class="resume-document resume-live-pages"></div>
    </div>
  </aside>
  <dialog class="resume-import-dialog" aria-labelledby="resume-import-title"></dialog>
  </div>`;
  const form = stage.querySelector(".resume-editor");
  const person = form.querySelector("[data-resume-person]");
  const status = form.querySelector('[role="status"]');
  const alert = form.querySelector('[role="alert"]');
  const submit = form.querySelector('[type="submit"]');
  const conflict = form.querySelector("[data-resume-conflict]");
  const confirmBase = conflict.querySelector("[data-resume-confirm-base]");
  const printButtons = form.querySelectorAll("[data-resume-print]");
  const preview = stage.querySelector(".resume-live");
  const template = preview.querySelector("[data-resume-template]");
  template.value = profile.template ?? "modern";
  const sections = Object.entries(resumeSections).map(([key, section]) => {
    const scope = form.querySelector(`[data-resume-section="${key}"]`);
    return { key, section, scope, rows: scope.querySelector(".resume-rows"), add: scope.querySelector("[data-resume-add]") };
  });
  const showDraft = edited => {
    status.textContent = edited ? "제출본에 반영하려면 ‘이력서 정보 저장’을 누르세요." : "";
    for (const button of printButtons) {
      const kind = button.dataset.resumePrint === "resume" ? "이력서" : "경력기술서";
      button.textContent = `${kind}${edited ? " 편집본" : ""} 인쇄 · PDF 저장`;
    }
  };
  function dirty(event) {
    if (event?.target === confirmBase) return;
    const edited = onDraftChange(readProfile());
    showDraft(edited);
    alert.textContent = "";
    livePreview.schedule();
  }
  const readProfile = () => ({
    ...fieldValues(person, resumeFields),
    template: template.value,
    ...Object.fromEntries(sections.map(({ key, section, rows }) => [key,
      [...rows.children].map(row => fieldValues(row, section.fields)),
    ])),
  });
  const livePreview = mountLivePreview(preview, readProfile, rawProfile);
  template.addEventListener("change", dirty);
  form.querySelector("[data-resume-preview-jump]").addEventListener("click", () => {
    preview.querySelector("h2").focus();
    preview.scrollIntoView({ block: "start" });
  });

  fieldValues(person, resumeFields, profile);
  for (const { key, section, scope, rows, add } of sections) {
    for (const row of profile[key]) addRow(rows, section, row);
    relabelRows(rows, add, section);
    scope.addEventListener("click", event => {
      if (event.target === add) {
        const row = addRow(rows, section);
        relabelRows(rows, add, section);
        row.querySelector("input").focus();
        dirty();
      } else if (event.target.closest("[data-resume-remove]")) {
        const row = event.target.closest(".resume-row");
        const next = row.nextElementSibling ?? row.previousElementSibling;
        row.remove();
        relabelRows(rows, add, section);
        (next?.querySelector("input") ?? add).focus();
        dirty();
      }
    });
  }

  showDraft(Boolean(draft));
  if (draft?.baseResumeSha256) {
    void resumeDigest(rawProfile).then(digest => {
      if (!form.isConnected || digest === draft.baseResumeSha256) return;
      conflict.hidden = false;
      const details = conflict.querySelector("[data-resume-conflict-details]");
      for (const change of resumeDraftChanges(rawProfile, { fields: readProfile() })) {
        details.append(element("dt", "", change.label),
          element("dd", "", `저장본 ${change.saved || "비어 있음"}`),
          element("dd", "", `편집본 ${change.draft || "비어 있음"}`));
      }
    }).catch(error => { alert.textContent = error.message; });
  }

  const closeImport = mountPdfImport(stage.querySelector(".resume-import-dialog"), form.querySelector("[data-resume-import]"), selected => {
    const current = readProfile();
    const merged = mergeResumeCandidates(current, selected);
    if (merged.added) {
      fieldValues(person, resumeFields, merged.profile);
      for (const { key, section, rows, add } of sections) {
        for (const row of merged.profile[key].slice(current[key].length)) addRow(rows, section, row);
        relabelRows(rows, add, section);
      }
      dirty();
    }
    status.textContent = [merged.added ? `${merged.added}개 항목을 폼에 추가했습니다. 내용을 확인하고 저장하세요.` : "추가할 항목이 없습니다.",
      merged.skipped ? `기존 또는 중복 항목 ${merged.skipped}개를 유지했습니다.` : ""].filter(Boolean).join(" ");
  });

  form.addEventListener("input", dirty);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    alert.textContent = "";
    submit.disabled = true;
    try {
      const submitted = normalizeResumeProfile(readProfile());
      const edited = await onSave(submitted, { acceptChangedBase: confirmBase.checked });
      livePreview.saved(submitted);
      conflict.hidden = true;
      confirmBase.checked = false;
      showDraft(edited);
      if (!edited) status.textContent = "이력서 정보를 저장했습니다.";
    } catch (error) {
      alert.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });

  for (const button of printButtons) {
    button.addEventListener("click", async () => {
      if (!form.reportValidity()) return;
      alert.textContent = "";
      button.disabled = true;
      try { await printResume(readProfile(), button.dataset.resumePrint); }
      catch (error) { alert.textContent = error.message; }
      finally { button.disabled = false; }
    });
  }
  livePreview.render();
  return () => {
    livePreview.dispose();
    closeImport();
  };
}

function mountPdfImport(dialog, launch, apply) {
  dialog.innerHTML = `<header class="resume-import-header"><h2 id="resume-import-title">이력서 PDF 가져오기</h2>
    <button class="btn ghost" type="button" data-close-resume-import>닫기</button></header>
    <form class="resume-import-form">
      <label class="field"><span>텍스트 PDF (최대 5 MiB)</span><input type="file" name="pdf" accept=".pdf,application/pdf" required></label>
      <label class="check-row" data-allow-pdf-temp hidden><input type="checkbox" name="temporary"> PDF 추출을 위한 임시 파일 생성을 허용합니다.</label>
      <button type="submit" class="btn secondary">항목 찾기</button>
    </form>
    <p class="resume-feedback" role="status"></p><p class="resume-feedback" role="alert"></p>
    <div data-resume-page-recovery hidden></div>
    <section class="resume-import-results" hidden>
      <header class="resume-import-header"><h3 tabindex="-1">가져올 항목</h3><button type="button" class="btn ghost" data-select-resume-import>모두 선택</button></header>
      <p class="resume-description">PDF와 대조한 항목을 선택하세요. 기본 정보는 빈 칸에만 채웁니다.</p>
      <ul class="resume-import-list"></ul>
      <button type="button" class="btn primary" data-apply-resume-import disabled>선택한 항목 추가</button>
    </section>`;
  const form = dialog.querySelector("form");
  const input = form.elements.pdf;
  const consent = form.querySelector("[data-allow-pdf-temp]");
  const submit = form.querySelector('button[type="submit"]');
  const message = dialog.querySelector('[role="status"]');
  const error = dialog.querySelector('[role="alert"]');
  const results = dialog.querySelector(".resume-import-results");
  const recovery = dialog.querySelector("[data-resume-page-recovery]");
  const list = results.querySelector("ul");
  const selectAll = results.querySelector("[data-select-resume-import]");
  const append = results.querySelector("[data-apply-resume-import]");
  let candidates = [];
  let request;

  function resetResults() {
    list.replaceChildren();
    results.hidden = true;
    candidates = [];
    renderPdfPageRecovery(recovery);
    message.textContent = "";
    error.textContent = "";
  }

  function updateSelection() {
    const selected = list.querySelectorAll("input:checked").length;
    append.disabled = selected === 0;
    append.textContent = selected ? `선택한 항목 ${selected}개 추가` : "선택한 항목 추가";
    selectAll.textContent = selected === candidates.length ? "선택 해제" : "모두 선택";
  }

  function showResults({ candidates: found, skipped }, file, warning) {
    candidates = found;
    const notes = [found.length ? `${found.length}개 후보를 찾았습니다.` : "분류할 항목을 찾지 못했습니다. PDF의 제목과 본문을 확인하세요.",
      skipped ? `구분하기 어렵거나 입력 한도를 넘긴 부분 ${skipped}개를 제외했습니다.` : "", warning];
    message.textContent = notes.filter(Boolean).join(" ");
    renderResumeCandidateRows(list, candidates, file.name);
    results.hidden = !found.length;
    updateSelection();
    if (found.length) results.querySelector("h3").focus();
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    request?.abort();
    const current = new AbortController();
    request = current;
    resetResults();
    submit.disabled = true;
    message.textContent = "PDF에서 이력서 항목을 찾고 있습니다.";
    try {
      const file = input.files[0];
      if (!file || !/\.pdf$/iu.test(file.name)) throw new Error("PDF 파일을 선택하세요.");
      if (!file.size || file.size > maxPdfBytes) throw new Error("5 MiB 이내의 PDF 파일을 선택하세요.");
      if (!consent.hidden && !form.elements.temporary.checked) throw new Error("임시 파일 생성을 허용하면 체크박스를 선택하세요.");
      const contentBase64 = await base64File(file);
      const payload = { filename: file.name, contentBase64 };
      if (!consent.hidden && form.elements.temporary.checked) payload.allowTemporaryFile = true;
      const output = await postEvidence("/api/extract", payload, {}, current.signal);
      if (dialog.open && dialog.isConnected && !current.signal.aborted) {
        showResults(parseResumePdf(output.pages), file, output.warning);
        renderPdfPageRecovery(recovery, output, updated => showResults(parseResumePdf(updated.pages), file));
      }
    } catch (problem) {
      if (current.signal.aborted || !dialog.open || !dialog.isConnected) return;
      message.textContent = "";
      error.textContent = problem.message;
      if (problem.code === "temporary_file_required") {
        consent.hidden = false;
        form.elements.temporary.checked = false;
        form.elements.temporary.focus();
      }
    } finally {
      if (request === current) {
        submit.disabled = false;
        request = undefined;
      }
    }
  });

  list.addEventListener("change", updateSelection);
  selectAll.addEventListener("click", () => {
    const checkAll = list.querySelectorAll("input:checked").length < candidates.length;
    for (const check of list.querySelectorAll("input")) check.checked = checkAll;
    updateSelection();
  });
  append.addEventListener("click", () => {
    try {
      apply([...list.querySelectorAll("input:checked")].map(check => candidates[Number(check.value)]));
      dialog.close();
    } catch (problem) { error.textContent = problem.message; }
  });
  const resetRequest = () => {
    request?.abort();
    request = undefined;
    submit.disabled = false;
    consent.hidden = true;
    form.elements.temporary.checked = false;
    resetResults();
  };
  input.addEventListener("change", resetRequest);
  dialog.querySelector("[data-close-resume-import]").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => {
    resetRequest();
    form.reset();
    if (launch.isConnected) launch.focus();
  });
  launch.addEventListener("click", () => {
    dialog.showModal();
    input.focus();
  });
  return () => {
    request?.abort();
    if (dialog.open) dialog.close();
  };
}

export function renderPdfPageRecovery(container, extraction, onUpdate) {
  const diagnostics = extraction?.pageDiagnostics;
  container.replaceChildren();
  container.hidden = !diagnostics?.entries.length;
  if (container.hidden) return;
  let current = extraction;
  const details = element("details", "action-details");
  const recoverable = diagnostics.entries.filter(entry => entry.status !== "text");
  details.open = Boolean(recoverable.length);
  const count = diagnostics.pageCount === null ? `확인한 ${diagnostics.entries.length}쪽` : `원본 ${diagnostics.pageCount}쪽`;
  details.append(element("summary", "", `PDF 쪽별 상태 · ${count}`));
  if (diagnostics.pageLimitReached || diagnostics.textLimitReached) {
    const limits = [diagnostics.pageLimitReached && "앞 30쪽까지 확인합니다.",
      diagnostics.textLimitReached && "추출 텍스트는 100,000자까지 표시합니다."];
    details.append(element("p", "metadata", limits.filter(Boolean).join(" ")));
  }
  const list = element("ul", "resume-import-list");
  const labels = { text: "텍스트 추출", no_text: "텍스트 미검출", partial: "텍스트 일부 추출", text_limit: "텍스트 한도 도달" };
  function showPages() {
    const pasted = new Set(current.pages.filter(page => page.userText).map(({ page }) => page));
    list.replaceChildren(...diagnostics.entries.map(({ page, status }) => element("li", "resume-import-row",
      `${page}쪽 · ${pasted.has(page) ? "원문 입력됨" : labels[status]}`)));
  }
  showPages();
  details.append(list);
  container.append(details);
  if (!recoverable.length) return;

  const controls = element("div", "form-flow");
  const pageLabel = element("label", "field");
  const pageSelect = element("select");
  for (const { page } of recoverable) pageSelect.append(new Option(`${page}쪽`, String(page)));
  pageLabel.append(element("span", "", "보완할 쪽"), pageSelect);
  const textLabel = element("label", "field");
  const textarea = element("textarea");
  textarea.rows = 4;
  textarea.maxLength = 50000;
  textLabel.append(element("span", "", "이 쪽 원문 붙여넣기"), textarea);
  const apply = element("button", "btn secondary", "이 쪽 원문 반영");
  apply.type = "button";
  const feedback = element("p", "metadata");
  feedback.setAttribute("role", "status");
  function fillText() {
    textarea.value = current.pages.find(page => page.page === Number(pageSelect.value) && page.userText)?.text ?? "";
    const page = recoverable.find(entry => entry.page === Number(pageSelect.value));
    feedback.textContent = page?.status === "partial" ? "이 쪽의 전체 원문을 넣으면 기존 추출 내용을 교체합니다." : "";
  }
  pageSelect.addEventListener("change", fillText);
  apply.addEventListener("click", () => {
    try {
      const page = Number(pageSelect.value);
      const updated = mergePdfPageText(current, page, textarea.value);
      onUpdate(updated);
      current = updated;
      showPages();
      feedback.textContent = `${page}쪽 원문을 반영했습니다.`;
    } catch (problem) { feedback.textContent = problem.message; }
  });
  fillText();
  controls.append(pageLabel, textLabel, apply, feedback);
  details.append(controls);
}

function makeHeader(doc, continued) {
  const header = element("header", continued ? "resume-continuation" : "resume-document-head");
  if (continued) {
    header.append(element("span", "", doc.name), element("span", "", doc.title));
    return header;
  }
  if (doc.template === "table") {
    const fields = element("dl", "resume-identity-table");
    const values = [["name", "성명", doc.name], ["headline", "직무", doc.headline], ["contact", "연락처", doc.contact.join(" · ")]];
    for (const [key, label, value] of values) {
      if (!value) continue;
      const cell = element("dd", "", value);
      cell.dataset.field = key;
      fields.append(element("dt", "", label), cell);
    }
    header.append(element("h1", "", doc.title), fields);
    return header;
  }
  header.append(element("p", "resume-document-kind", doc.title), element("h1", "", doc.name));
  if (doc.headline) header.append(element("p", "resume-document-headline", doc.headline));
  if (doc.contact.length) header.append(element("p", "resume-document-contact", doc.contact.join(" · ")));
  return header;
}

function record(entry) {
  const article = element("div", "resume-record");
  if (entry.title) {
    const line = element("div", "resume-record-line");
    const heading = element("div");
    heading.append(element("h3", "", entry.title));
    if (entry.subtitle) heading.append(element("p", "resume-record-subtitle", entry.subtitle));
    line.append(heading);
    if (entry.period) line.append(element("p", "resume-record-period", entry.period));
    article.append(line);
  }
  if (entry.details) article.append(element("p", "resume-record-details", entry.details));
  return article;
}

function makeGroup(group, table) {
  const section = element("section", "resume-document-group");
  section.dataset.group = group.key;
  section.append(element("h2", "", group.title));
  if (!table) return { section, records: section, makeRecord: record };

  const grid = element("table", "resume-record-table");
  grid.dataset.group = group.key;
  const head = element("thead");
  const headings = element("tr");
  const headers = resumeTableHeaders[group.key];
  for (const label of headers) {
    const cell = element("th", "", label);
    cell.scope = "col";
    headings.append(cell);
  }
  head.append(headings);
  const records = element("tbody");
  grid.append(head, records);
  section.append(grid);
  function makeRecord(entry) {
    const row = element("tr", "resume-record");
    if (headers.length === 3) row.append(element("td", "resume-table-period", entry.period));
    const title = element("th", "", entry.title);
    title.scope = "row";
    if (entry.subtitle) title.append(element("p", "resume-record-subtitle", entry.subtitle));
    row.append(title, element("td", "resume-record-details", entry.details));
    return row;
  }
  return { section, records, makeRecord };
}

function groupColumns(doc) {
  const summary = { key: "summary", title: "경력 요약", entries: [{ details: doc.summary }] };
  const groups = doc.summary ? [summary, ...doc.groups] : doc.groups;
  if (doc.template !== "columns") return [groups];
  const side = group => group.key === "education" || group.key === "skills";
  const main = groups.filter(group => !side(group));
  const sidebar = groups.filter(side);
  return main.length && sidebar.length ? [main, sidebar] : [groups];
}

function arrangeSheets(root, doc, pageHeight, compact) {
  root.replaceChildren();
  root.dataset.template = doc.template;
  root.classList.toggle("resume-print-compact", compact);
  const columns = groupColumns(doc);
  const sheets = [];
  function sheetAt(index) {
    if (sheets[index]) return sheets[index];
    const sheet = element("article", "resume-sheet");
    const body = element("div", columns.length > 1 ? "resume-sheet-columns" : "");
    const lanes = columns.map(() => element("div", "resume-sheet-column"));
    body.append(...lanes);
    sheet.append(makeHeader(doc, index > 0), body);
    root.append(sheet);
    const page = { sheet, lanes };
    sheets[index] = page;
    return page;
  }
  for (const [laneIndex, groups] of columns.entries()) {
    let pageIndex = 0;
    let page = sheetAt(pageIndex);
    for (const group of groups) {
      const table = doc.template === "table" && group.key !== "summary";
      let { section, records, makeRecord } = makeGroup(group, table);
      page.lanes[laneIndex].append(section);
      for (const entry of group.entries) {
        const row = makeRecord(entry);
        records.append(row);
        if (page.sheet.scrollHeight <= pageHeight) continue;
        row.remove();
        if (!records.querySelector(".resume-record")) section.remove();
        if (pageIndex >= 1 || page.lanes.every(lane => !lane.childElementCount)) return false;
        pageIndex += 1;
        page = sheetAt(pageIndex);
        ({ section, records, makeRecord } = makeGroup(group, table));
        page.lanes[laneIndex].append(section);
        records.append(row);
        if (page.sheet.scrollHeight > pageHeight) return false;
      }
    }
  }
  for (const { lanes } of sheets) {
    if (lanes.length === 2 && lanes.some(lane => !lane.childElementCount)) {
      lanes[0].parentElement.classList.remove("resume-sheet-columns");
    }
  }
  return true;
}

function fitDocument(root, doc, pageHeight) {
  return arrangeSheets(root, doc, pageHeight, false) || arrangeSheets(root, doc, pageHeight, true);
}

const graphemes = new Intl.Segmenter("ko", { granularity: "grapheme" });

// Follow a longest common subsequence within one field (at most 750 UTF-16
// units). Keep DOM offsets, but never cut through a combined character.
function insertedRanges(before, after, offset) {
  if (!after) return [];
  if (!before) return [[offset, offset + after.length]];
  const left = Array.from(graphemes.segment(before), part => part.segment);
  const right = Array.from(graphemes.segment(after), part => part.segment);
  let start = 0;
  while (start < left.length && left[start] === right[start]) offset += left[start++].length;
  while (left.length > start && right.length > start && left.at(-1) === right.at(-1)) {
    left.pop();
    right.pop();
  }
  left.splice(0, start);
  right.splice(0, start);
  if (!right.length) return [];
  if (!left.length) return [[offset, offset + right.join("").length]];
  const lengths = Array.from({ length: left.length + 1 }, () => new Uint16Array(right.length + 1));
  for (let i = left.length - 1; i >= 0; i--) {
    for (let j = right.length - 1; j >= 0; j--) {
      lengths[i][j] = left[i] === right[j] ? 1 + lengths[i + 1][j + 1] :
        Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    }
  }
  const ranges = [];
  let i = 0;
  for (let j = 0; j < right.length; j++) {
    while (i < left.length && left[i] !== right[j] && lengths[i + 1][j] === lengths[i][j]) i++;
    const end = offset + right[j].length;
    if (left[i] === right[j]) i++;
    else if (ranges.at(-1)?.[1] === offset) ranges.at(-1)[1] = end;
    else ranges.push([offset, end]);
    offset = end;
  }
  return ranges;
}

// Match unchanged rows first, then titles. Deleting an earlier row must not
// mark every later company, school or project as new.
function alignRows(before, after) {
  const remaining = new Set(before);
  const matches = [];
  for (const same of [
    (a, b) => Object.keys(a).every(key => a[key] === b[key]),
    (a, b) => a.title && a.title === b.title,
  ]) {
    for (const [index, entry] of after.entries()) {
      if (matches[index]) continue;
      const prior = [...remaining].find(row => same(row, entry));
      if (prior) {
        matches[index] = prior;
        remaining.delete(prior);
      }
    }
  }
  return after.map((_, i) => matches[i] ?? (remaining.has(before[i]) ? before[i] : undefined));
}

export function resumePreviewChanges(saved, current) {
  const before = resumeEditFields(saved);
  const after = resumeEditFields(current);
  const changes = new Map();
  function compare(key, a = "", b = "", offset = 0) {
    if (a.trim() === b.trim()) return;
    const ranges = insertedRanges(a.trim(), b.trim(), offset);
    changes.set(key, [...(changes.get(key) ?? []), ...ranges]);
  }
  for (const key of ["name", "headline", "summary"]) compare(key, before[key], after[key]);
  compare("contact", before.email, after.email);
  compare("contact", before.phone, after.phone, after.email.trim() ? after.email.trim().length + " · ".length : 0);
  function rows(items) {
    return items.map(row => ({
      title: (row.company ?? row.school ?? row.name).trim(),
      subtitle: (row.role ?? row.program ?? "").trim(),
      period: (row.period ?? "").trim(),
      details: row.details.trim(),
    })).filter(row => Object.values(row).some(Boolean));
  }
  for (const key of Object.keys(resumeSections)) {
    const previous = rows(before[key]);
    const entries = rows(after[key]);
    if (previous.length > entries.length) changes.set(key, []);
    const prior = alignRows(previous, entries);
    for (const [index, entry] of entries.entries()) {
      for (const field of Object.keys(entry)) {
        compare(`${key}.${index}.${field}`, prior[index]?.[field], entry[field]);
      }
    }
  }
  return changes;
}

// Apply only after pagination, never to the separate print tree.
function markPreview(root, changes) {
  function mark(node, key) {
    const ranges = changes.get(key);
    if (!node || !ranges?.length) return;
    const text = node.firstChild;
    for (const [start, end] of ranges.toReversed()) {
      const part = text.splitText(start);
      part.splitText(end - start);
      part.replaceWith(element("mark", "", part.data));
    }
  }
  const identity = root.querySelector(".resume-identity-table");
  if (identity) {
    for (const field of identity.querySelectorAll("dd")) mark(field, field.dataset.field);
  } else {
    mark(root.querySelector(".resume-document-head h1"), "name");
    mark(root.querySelector(".resume-document-headline"), "headline");
    mark(root.querySelector(".resume-document-contact"), "contact");
  }
  for (const name of root.querySelectorAll(".resume-continuation span:first-child")) mark(name, "name");
  const indices = new Map();
  for (const group of root.querySelectorAll(".resume-document-group")) {
    const key = group.dataset.group;
    for (const row of group.querySelectorAll(".resume-record")) {
      const index = indices.get(key) ?? 0;
      indices.set(key, index + 1);
      const path = `${key}.${index}`;
      mark(row.querySelector("h3, th"), `${path}.title`);
      mark(row.querySelector(".resume-record-subtitle"), `${path}.subtitle`);
      mark(row.querySelector(".resume-record-period, .resume-table-period"), `${path}.period`);
      mark(row.querySelector(".resume-record-details"), key === "summary" ? key : `${path}.details`);
    }
  }
}

function mountLivePreview(panel, readProfile, savedProfile) {
  const root = panel.querySelector(".resume-live-pages");
  const selector = panel.querySelector("[data-resume-kind]");
  const count = panel.querySelector(".resume-live-count");
  const measure = element("div", "resume-page-measure resume-live-measure");
  measure.setAttribute("aria-hidden", "true");
  panel.append(measure);
  let timer;
  let disposed = false;

  function resize() {
    const width = measure.getBoundingClientRect().width;
    if (width) root.style.setProperty("--resume-scale", Math.min(1, root.getBoundingClientRect().width / width));
  }

  function render() {
    if (disposed || !panel.isConnected) return;
    try {
      const profile = readProfile();
      const doc = resumeDocument(profile, selector.value, { preview: true });
      const fits = fitDocument(root, doc, Math.floor(measure.getBoundingClientRect().height));
      const sheets = [...root.children];
      for (const sheet of sheets) {
        const paper = element("div", "resume-live-paper");
        sheet.replaceWith(paper);
        paper.append(sheet);
      }
      const changes = resumePreviewChanges(savedProfile, profile);
      if (changes.size) markPreview(root, changes);
      const edits = !changes.size ? "" : root.querySelector("mark") ? " · 변경 부분에 밑줄" : " · 삭제한 내용 있음";
      const description = fits ? `${sheets.length}쪽${edits}` : "2쪽을 넘습니다. PDF를 저장하려면 내용을 줄여 주세요.";
      if (description !== count.textContent) count.textContent = description;
      resize();
    } catch (problem) {
      root.replaceChildren();
      count.textContent = problem.message;
    }
  }

  function schedule() {
    if (disposed) return;
    clearTimeout(timer);
    timer = setTimeout(render, 80);
  }
  selector.addEventListener("change", schedule);
  const observer = new ResizeObserver(resize);
  observer.observe(root);
  document.fonts.ready.then(schedule);
  function dispose() {
    disposed = true;
    clearTimeout(timer);
    observer.disconnect();
  }
  function saved(profile) {
    savedProfile = profile;
    clearTimeout(timer);
    render();
  }
  return { render, schedule, saved, dispose };
}

export async function printResume(profile, kind = "resume") {
  const doc = resumeDocument(profile, kind);
  if (document.querySelector(".resume-print-root")) throw new Error("열린 인쇄 미리보기를 먼저 닫아 주세요.");
  const root = element("main", "resume-document resume-print-root");
  const measure = element("div", "resume-page-measure");
  const priorTitle = document.title;
  const printTitle = `${doc.name} - ${doc.title}`;
  const cleanup = () => {
    window.removeEventListener("afterprint", cleanup);
    document.body.classList.remove("resume-printing");
    if (document.title === printTitle) document.title = priorTitle;
    root.remove();
  };
  root.append(measure);
  document.body.append(root);

  try {
    const pageHeight = Math.floor(measure.getBoundingClientRect().height);
    if (!pageHeight) throw new Error("이력서 인쇄 레이아웃을 불러오지 못했습니다. 페이지를 새로 고쳐 주세요.");
    arrangeSheets(root, doc, Number.POSITIVE_INFINITY, false);
    await document.fonts.ready;
    if (!fitDocument(root, doc, pageHeight)) {
      throw new Error("A4 2쪽에 담기 어렵습니다. 경력·프로젝트 설명이나 항목 수를 줄인 뒤 다시 시도해 주세요.");
    }
    window.addEventListener("afterprint", cleanup, { once: true });
    document.body.classList.add("resume-printing");
    document.title = printTitle;
    window.print();
  } catch (error) {
    cleanup();
    throw error;
  }
}
