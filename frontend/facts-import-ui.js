import { base64File, postEvidence } from "./evidence-api.js";
import { githubFactCandidates, markdownFactCandidates, newEvidenceCandidates, pdfFactCandidates } from "./fact-evidence-import.js";
import { addFacts } from "./workspace.js";

const MAX_PDF_BYTES = 5 * 1024 * 1024;

export function mountFactsImport(dialog, { workspace, launch, resume, onImported }) {
  dialog.innerHTML = `
    <div class="facts-import-heading">
      <h2 id="facts-import-title">자료 가져오기</h2>
      <button class="btn ghost" type="button" data-close-import>닫기</button>
    </div>
    <p class="description">원문을 확인하고 가져올 사실을 선택하세요. 추가한 사실은 검토 필요로 표시됩니다.</p>
    <div class="facts-import-sources">
      <form data-pdf class="facts-import-source">
        <label class="field"><span>이력서 PDF (최대 5 MiB)</span><input type="file" name="pdf" accept=".pdf,application/pdf" required></label>
        <label class="check-row" data-temporary hidden><input type="checkbox" name="temporary"> <span>PDF 추출을 위한 임시 파일 생성을 허용합니다.</span></label>
        <button class="btn secondary" type="submit">PDF 후보 보기</button>
      </form>
      <form data-markdown class="facts-import-source">
        <label class="field"><span>Markdown 이력서 (최대 256 KiB)</span><input type="file" name="markdown" accept=".md,text/markdown" required></label>
        <p class="description">이 기기에서 cv.md를 읽습니다. 비공개 표시가 있는 경력도 보일 수 있으니 공개할 문장만 고르세요.</p>
        <button class="btn secondary" type="submit">Markdown 후보 보기</button>
      </form>
      <form data-github class="facts-import-source">
        <label class="field"><span>GitHub 공개 저장소 URL</span><input type="url" name="url" required maxlength="175" placeholder="https://github.com/owner/repository"></label>
        <p class="description">GitHub에 공개 주소를 조회합니다. 표시되는 정보는 저장소 자체의 관측값입니다.</p>
        <button class="btn secondary" type="submit">공개 저장소 조회</button>
      </form>
    </div>
    <button class="btn ghost" type="button" data-import-json>JSON Resume 가져오기</button>
    <p class="facts-error" role="alert"></p>
    <p class="metadata" role="status"></p>
    <section class="facts-import-preview" hidden aria-labelledby="facts-import-preview-title">
      <div class="facts-import-heading">
        <h3 id="facts-import-preview-title" tabindex="-1">사실 후보</h3>
        <button class="btn secondary" type="button" data-select-import>모두 선택</button>
      </div>
      <ul class="facts-import-candidates"></ul>
      <button class="btn primary" type="button" data-add-import disabled>선택한 사실 추가</button>
    </section>`;

  const pdfForm = dialog.querySelector("[data-pdf]");
  const markdownForm = dialog.querySelector("[data-markdown]");
  const githubForm = dialog.querySelector("[data-github]");
  const pdfInput = pdfForm.elements.pdf;
  const temporary = pdfForm.querySelector("[data-temporary]");
  const message = dialog.querySelector("[role='status']");
  const error = dialog.querySelector("[role='alert']");
  const preview = dialog.querySelector(".facts-import-preview");
  const list = dialog.querySelector(".facts-import-candidates");
  const add = preview.querySelector("[data-add-import]");
  const selectAll = preview.querySelector("[data-select-import]");
  let candidates = [];
  let request;
  let currentForm;

  function updateSelection() {
    const selected = list.querySelectorAll("input:checked").length;
    add.disabled = !selected;
    add.textContent = selected ? `선택한 사실 ${selected}건 추가` : "선택한 사실 추가";
    selectAll.textContent = selected === candidates.length ? "선택 해제" : "모두 선택";
  }

  function clearPreview() {
    candidates = [];
    list.replaceChildren();
    preview.hidden = true;
    error.textContent = "";
    message.textContent = "";
  }

  function showCandidates(items, note) {
    candidates = newEvidenceCandidates(workspace.facts, items);
    const omitted = items.length - candidates.length;
    message.textContent = [note, candidates.length ? `사실 후보 ${candidates.length}건` : "새로 가져올 후보가 없습니다.",
      omitted ? `중복 ${omitted}건 제외` : ""].filter(Boolean).join(" · ");
    for (const [index, candidate] of candidates.entries()) {
      const row = document.createElement("li");
      const label = document.createElement("label");
      label.className = "check-row";
      const check = document.createElement("input");
      check.type = "checkbox";
      check.value = index;
      const text = document.createElement("span");
      text.textContent = candidate.text;
      label.append(check, text);
      const origin = document.createElement(candidate.source.startsWith("https://github.com/") ? "a" : "small");
      origin.className = "facts-import-origin";
      origin.textContent = [candidate.source, candidate.period, candidate.quantity].filter(Boolean).join(" · ");
      if (origin.tagName === "A") {
        origin.href = candidate.source;
        origin.target = "_blank";
        origin.rel = "noopener noreferrer";
      }
      row.append(label, origin);
      list.append(row);
    }
    preview.hidden = !candidates.length;
    updateSelection();
    if (candidates.length) preview.querySelector("h3").focus();
  }

  async function lookup(form, pending, load) {
    request?.abort();
    const current = new AbortController();
    request = current;
    currentForm = form;
    clearPreview();
    message.textContent = pending;
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      const result = await load(current.signal);
      if (!current.signal.aborted && dialog.open && dialog.isConnected) showCandidates(result.candidates, result.note);
    } catch (problem) {
      if (current.signal.aborted || !dialog.open || !dialog.isConnected) return;
      message.textContent = "";
      if (problem.code === "temporary_file_required") {
        temporary.hidden = false;
        pdfForm.elements.temporary.checked = false;
        pdfForm.elements.temporary.focus();
      }
      error.textContent = problem.message;
    } finally {
      submit.disabled = false;
      if (request === current) request = undefined;
    }
  }

  function resetSource(form) {
    if (currentForm !== form) return;
    request?.abort();
    clearPreview();
    currentForm = undefined;
  }

  pdfInput.addEventListener("change", () => {
    resetSource(pdfForm);
    temporary.hidden = true;
    pdfForm.elements.temporary.checked = false;
  });
  githubForm.elements.url.addEventListener("input", () => resetSource(githubForm));
  markdownForm.elements.markdown.addEventListener("change", () => resetSource(markdownForm));
  markdownForm.addEventListener("submit", event => {
    event.preventDefault();
    lookup(markdownForm, "이력서에서 사실 후보를 찾는 중입니다.", async () => {
      const { candidates, truncated } = await markdownFactCandidates(markdownForm.elements.markdown.files[0]);
      const note = [truncated ? "처음 500개의 후보를 표시합니다." : "",
        candidates.length ? "문장과 출처에 개인정보가 남아 있는지 확인하세요" : "## 제목 아래에 경력이나 성과를 적은 파일을 선택하세요."];
      return { candidates, note: note.filter(Boolean).join(" ") };
    });
  });
  pdfForm.addEventListener("submit", event => {
    event.preventDefault();
    lookup(pdfForm, "PDF에서 사실 후보를 찾는 중입니다.", async signal => {
      const file = pdfInput.files[0];
      if (!file || !/\.pdf$/iu.test(file.name)) throw new Error("PDF 파일을 선택하세요.");
      if (!file.size || file.size > MAX_PDF_BYTES) throw new Error("PDF는 5 MiB 이내의 파일을 선택하세요.");
      const allowTemporaryFile = !temporary.hidden && pdfForm.elements.temporary.checked;
      if (!temporary.hidden && !allowTemporaryFile) throw new Error("임시 파일 생성을 허용하려면 체크박스를 선택하세요.");
      const contentBase64 = await base64File(file);
      const result = await postEvidence("/api/extract", {
        filename: file.name, contentBase64, ...(allowTemporaryFile ? { allowTemporaryFile: true } : {}),
      }, {}, signal);
      const { candidates, truncated } = pdfFactCandidates(file.name, result);
      const note = [result.warning, truncated ? "처음 500개의 후보를 표시합니다." : ""].filter(Boolean).join(" ");
      return { candidates, note };
    });
  });
  githubForm.addEventListener("submit", event => {
    event.preventDefault();
    lookup(githubForm, "공개 저장소에서 사실 후보를 찾는 중입니다.", async signal => {
      const result = await postEvidence("/api/github", { url: githubForm.elements.url.value.trim() }, {}, signal);
      return { candidates: githubFactCandidates(result), note: result.truncated ? "조회된 파일에서 확인한 관측값만 표시합니다." : "" };
    });
  });
  list.addEventListener("change", updateSelection);
  selectAll.addEventListener("click", () => {
    const toggled = list.querySelectorAll("input:checked").length !== candidates.length;
    for (const input of list.querySelectorAll("input")) input.checked = toggled;
    updateSelection();
  });
  add.addEventListener("click", () => {
    try {
      const selected = [...list.querySelectorAll("input:checked")].map(input => candidates[Number(input.value)]);
      const added = addFacts(workspace, newEvidenceCandidates(workspace.facts, selected));
      dialog.close();
      onImported(added.length);
    } catch (problem) {
      error.textContent = problem.message;
    }
  });
  dialog.querySelector("[data-close-import]").addEventListener("click", () => dialog.close());
  dialog.querySelector("[data-import-json]").addEventListener("click", () => {
    dialog.close();
    resume.click();
  });
  dialog.addEventListener("close", () => {
    request?.abort();
    currentForm = undefined;
    clearPreview();
    pdfForm.reset();
    markdownForm.reset();
    githubForm.reset();
    temporary.hidden = true;
    if (launch.isConnected) launch.focus();
  });
  launch.addEventListener("click", () => dialog.showModal());
}
