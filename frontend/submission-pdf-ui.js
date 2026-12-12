import { extractResume } from "./evidence-api.js";
import { compareSubmissionPdf } from "./submission-pdf.js";

const comparisonLimit = 5 * 1024 * 1024;

export function submissionPdfFields(hasResume) {
  return `<section class="submission-pdf">
    <h3>${hasResume ? "제출 PDF 대조" : "제출 PDF 지문"} <span class="muted">선택 사항</span></h3>
    <label class="submission-file">
      <svg width="32" height="38" viewBox="0 0 32 38" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true">
        <path d="M4 2h15l8 8v11M4 2v32h12M19 2v9h8M9 16h13M9 21h6"/>
        <circle cx="22" cy="28" r="6.5"/><path d="m19 28 2 2 4-4"/>
      </svg>
      <span><strong data-pdf-name>제출할 PDF 선택</strong><small data-pdf-size>지문 기록은 64MiB까지${hasResume ? " · 내용 대조는 5MiB까지" : ""}</small></span>
      <input type="file" name="pdf" accept=".pdf,application/pdf" aria-label="제출할 PDF 선택" aria-describedby="submission-pdf-hint">
    </label>
    <p id="submission-pdf-hint" class="muted">파일명, 크기, SHA-256만 기록합니다.${hasResume ? " 본문은 이 기기에서만 대조합니다." : ""}</p>
    ${hasResume ? `<label class="check-row" data-pdf-consent hidden>
      <input type="checkbox" name="allowPdfTemp">대조를 위한 임시 파일 생성을 허용합니다.
    </label>` : ""}
    <div class="button-row">
      ${hasResume ? '<button class="btn secondary" type="button" data-compare-pdf disabled>저장본과 PDF 대조</button>' : ""}
      <button class="btn secondary" type="button" data-clear-pdf hidden>선택 취소</button>
    </div>
    ${hasResume ? `<p data-pdf-feedback role="status"></p>
    <div data-pdf-report></div>` : ""}
  </section>`;
}

function renderReport(report, feedback, container) {
  const { status, total, matched, fields, unreadablePages, truncated } = report;
  container.replaceChildren();
  const notes = [];
  if (status === "no_text") notes.push("PDF에서 글자를 읽지 못했습니다. 원본을 직접 확인하세요.");
  else notes.push(`저장본 ${total}개 항목 중 ${matched}개를 PDF에서 찾았습니다.`);
  if (unreadablePages.length) notes.push(`직접 확인할 쪽은 ${unreadablePages.join(", ")}쪽입니다.`);
  if (truncated) notes.push("추출 한도에 도달해 일부 내용만 대조했습니다.");
  feedback.textContent = notes.join(" ");
  container.dataset.result = status;
  if (status === "no_text") return;
  const meter = document.createElement("progress");
  meter.max = total;
  meter.value = matched;
  meter.setAttribute("aria-label", "PDF에서 찾은 항목");
  meter.setAttribute("aria-valuetext", `${total}개 중 ${matched}개`);
  container.append(meter);
  const list = document.createElement("ul");
  const found = document.createElement("ul");
  for (const field of fields) {
    const item = document.createElement("li");
    const title = document.createElement("strong");
    title.textContent = field.label;
    item.append(title);
    if (field.status === "matched") {
      item.append(` · ${field.pages.join(", ")}쪽`);
      found.append(item);
      continue;
    }
    let why = field.status === "missing" ? "일치하는 문구를 찾지 못했습니다." : "원본 확인이 필요합니다.";
    if (field.status === "metric_mismatch") {
      why = `${field.pages.join(", ")}쪽 수치·단위 확인`;
    }
    item.append(` · ${why}`);
    for (const { expected, actual } of field.metricChanges ?? []) {
      const row = document.createElement("div");
      row.className = "submission-values";
      const saved = document.createElement("span");
      const observed = document.createElement("strong");
      saved.textContent = `저장본 ${expected}`;
      observed.textContent = `PDF ${actual}`;
      row.append(saved, " → ", observed);
      item.append(row);
    }
    const value = document.createElement("p");
    value.textContent = field.value;
    item.append(value);
    list.append(item);
  }
  if (list.childElementCount) container.append(list);
  if (found.childElementCount) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "찾은 항목과 쪽번호 보기";
    details.append(summary, found);
    container.append(details);
  }
}

export function bindSubmissionPdf(dialog, form, resume, setChecking) {
  const { pdf, resumeKind, allowPdfTemp } = form.elements;
  if (!pdf) return;
  const clear = form.querySelector("[data-clear-pdf]");
  const name = form.querySelector("[data-pdf-name]");
  const size = form.querySelector("[data-pdf-size]");
  const originalSize = size.textContent;
  const compare = form.querySelector("[data-compare-pdf]");
  const consent = form.querySelector("[data-pdf-consent]");
  const feedback = form.querySelector("[data-pdf-feedback]");
  const container = form.querySelector("[data-pdf-report]");
  let controller;
  let extraction;

  function reset() {
    const file = pdf.files[0];
    clear.hidden = !file;
    name.textContent = file?.name ?? "제출할 PDF 선택";
    size.textContent = file ? `${file.size.toLocaleString("ko-KR")}바이트 · 다른 파일 선택` : originalSize;
    if (!compare) return;
    controller?.abort();
    controller = undefined;
    extraction = undefined;
    consent.hidden = true;
    allowPdfTemp.checked = false;
    container.replaceChildren();
    const tooLarge = file?.size > comparisonLimit;
    compare.disabled = !file || tooLarge;
    feedback.textContent = tooLarge ? "5MiB를 넘는 파일은 지문만 기록할 수 있습니다." : "";
    setChecking(false);
  }

  function showComparison() {
    if (!extraction) return;
    try {
      renderReport(compareSubmissionPdf(resume, resumeKind.value, extraction), feedback, container);
    } catch (error) {
      container.replaceChildren();
      feedback.textContent = error.message;
    }
  }

  pdf.addEventListener("change", reset);
  clear.addEventListener("click", () => {
    pdf.value = "";
    reset();
    pdf.focus();
  });
  dialog.addEventListener("close", reset, { once: true });
  if (!compare) return;
  resumeKind.addEventListener("change", showComparison);
  compare.addEventListener("click", async () => {
    const file = pdf.files[0];
    if (!file || file.size > comparisonLimit || controller || form.getAttribute("aria-busy") === "true") return;
    if (!consent.hidden && !allowPdfTemp.checked) {
      feedback.textContent = "임시 파일 생성을 허용한 뒤 다시 대조하세요.";
      allowPdfTemp.focus();
      return;
    }
    const request = new AbortController();
    controller = request;
    extraction = undefined;
    compare.disabled = true;
    setChecking(true);
    container.replaceChildren();
    feedback.textContent = "PDF에서 저장한 문구와 수치를 찾고 있습니다.";
    try {
      if (await file.slice(0, 5).text() !== "%PDF-") throw new Error("PDF 파일을 선택해 주세요.");
      if (request.signal.aborted) return;
      const result = await extractResume(file, !consent.hidden && allowPdfTemp.checked, request.signal);
      if (request.signal.aborted || !dialog.open || pdf.files[0] !== file) return;
      extraction = result;
      showComparison();
    } catch (error) {
      if (request.signal.aborted || !dialog.open) return;
      if (error.code === "temporary_file_required") {
        consent.hidden = false;
        allowPdfTemp.focus();
      }
      feedback.textContent = error.message;
    } finally {
      if (controller === request) {
        controller = undefined;
        compare.disabled = false;
        setChecking(false);
      }
    }
  });
}
