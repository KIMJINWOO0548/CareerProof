import { recordExternalReview } from "./workspace.js";
import { countText, scoreText } from "./analysis.js";

const esc = value => String(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const SAMPLE_LIMIT = 12000;
const SAMPLE_COUNT_LIMIT = 5;

function tokens(text) {
  return [...text.matchAll(/[\p{L}\p{N}]+/gu)].map(match => ({ value: match[0].normalize("NFKC").toLocaleLowerCase("ko-KR"), start: match.index, end: match.index + match[0].length }));
}

export function compareNgrams(draft, reference, size = 4, threshold = 0.2) {
  function windows(text) {
    const words = tokens(text), result = [];
    for (let i = 0; i + size <= words.length; i++) {
      const key = words.slice(i, i + size).map(word => word.value).join(" ");
      result.push({ key, span: { start: words[i].start, end: words[i + size - 1].end } });
    }
    return result;
  }
  const current = windows(draft), source = windows(reference);
  const sourceKeys = new Set(source.map(w => w.key));
  const matches = current.filter(w => sourceKeys.has(w.key));
  const shared = new Set(matches.map(w => w.key));
  const draftSpans = matches.map(w => w.span);
  const sourceSpans = source.filter(w => shared.has(w.key)).map(w => w.span);
  const denominator = current.length, matched = matches.length;
  const ratio = denominator ? matched / denominator : 0;
  return { draftSpans, sourceSpans, denominator, matched, ratio, threshold, thresholdExceeded: denominator > 0 && ratio >= threshold };
}

function marked(text, spans) {
  let cursor = 0;
  const merged = [];
  for (const span of spans) {
    const last = merged.at(-1);
    if (last && last.end >= span.start) last.end = Math.max(last.end, span.end);
    else merged.push({ ...span });
  }
  return merged.reduce((html, span) => {
    html += `${esc(text.slice(cursor, span.start))}<mark>${esc(text.slice(span.start, span.end))}</mark>`;
    cursor = span.end;
    return html;
  }, "") + esc(text.slice(cursor));
}

export function reviewStyleSample(text) {
  const body = text.trim();
  const { chars } = countText(body, { normalize: "NFC" });
  const { abstain, highlights } = scoreText(body);
  const points = [...body];
  const findings = abstain ? [] : highlights.map(({ start, end, rule, reason }) => ({
    rule, reason, quote: points.slice(start, Math.min(end, start + 140)).join("") + (end - start > 140 ? "…" : ""),
  }));
  return { chars, abstain, findings };
}

function mountPrivateStyleReview(container) {
  const panel = document.createElement("details");
  panel.className = "panel action-details private-style-review";
  panel.innerHTML = `<summary>내 자소서 문체 점검</summary>
    <p class="metadata">직접 작성한 글에서 상투어, 반복 표현 등 문체 규칙에 걸린 부분을 확인합니다. 본문은 브라우저에서만 처리하고 이 도구를 닫으면 지웁니다.</p>
    <form autocomplete="off">
      <label class="field"><span>자소서 붙여넣기</span><textarea rows="4" maxlength="${SAMPLE_LIMIT}" spellcheck="false" placeholder="개인정보를 뺀 답변을 붙여 넣으세요."></textarea></label>
      <label class="field"><span>자소서 TXT 파일 (UTF-8)</span><input type="file" accept=".txt,text/plain" multiple></label>
      <p class="metadata">한 번에 최대 ${SAMPLE_COUNT_LIMIT}편, 편당 12,000자. 300자 미만은 점검을 보류합니다.</p>
      <div class="cta-row"><button class="btn secondary" type="submit">문체 점검</button><button class="btn ghost" type="button" data-clear-samples>지우기</button></div>
    </form>
    <p class="metadata" role="status"></p><div data-sample-results></div>`;
  container.append(panel);
  const form = panel.querySelector("form");
  const editor = form.querySelector("textarea");
  const fileInput = form.querySelector('input[type="file"]');
  const status = panel.querySelector("[role=status]");
  const results = panel.querySelector("[data-sample-results]");
  let run = 0;

  function clear() {
    run += 1;
    form.reset();
    status.textContent = "";
    results.replaceChildren();
  }

  panel.querySelector("[data-clear-samples]").addEventListener("click", clear);
  for (const details of [panel, container]) {
    details.addEventListener("toggle", () => { if (!details.open) clear(); });
  }
  form.addEventListener("submit", async event => {
    event.preventDefault();
    event.stopPropagation();
    const currentRun = ++run;
    const pasted = editor.value.trim();
    const files = [...fileInput.files];
    const count = files.length + Number(Boolean(pasted));
    results.replaceChildren();
    if (count === 0 || count > SAMPLE_COUNT_LIMIT) {
      status.textContent = count ? `붙여넣은 글을 포함해 ${SAMPLE_COUNT_LIMIT}편까지 점검할 수 있습니다.` : "자소서를 입력하거나 TXT 파일을 선택하세요.";
      return;
    }
    status.textContent = "문체를 점검하고 있습니다.";
    const samples = pasted ? [{ name: "붙여넣은 자소서", ...reviewStyleSample(pasted) }] : [];
    for (const file of files) {
      try {
        if (!/\.txt$/iu.test(file.name) || file.size > SAMPLE_LIMIT * 4) throw new Error();
        const body = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer()).trim();
        if (currentRun !== run || !panel.isConnected) return;
        if (!body || body.length > SAMPLE_LIMIT || body.includes("\0")) throw new Error();
        samples.push({ name: file.name, ...reviewStyleSample(body) });
      } catch {
        samples.push({ name: file.name, error: true });
      }
    }
    if (currentRun !== run || !panel.isConnected) return;
    const checked = samples.filter(sample => !sample.abstain && !sample.error);
    const held = samples.filter(sample => sample.abstain).length;
    const failed = samples.length - checked.length - held;
    status.textContent = `점검 ${checked.length}편 · ${checked.filter(sample => sample.findings.length).length}편에서 표현 표시 · 보류 ${held}편${failed ? ` · 읽기 실패 ${failed}편` : ""}`;
    results.innerHTML = samples.map(({ name, abstain, chars, error, findings }) => `<section>
      <h3>${esc(name)}</h3>
      <p class="metadata">${error ? "읽지 못했습니다. 내용이 있는 12,000자 이하 UTF-8 TXT 파일인지 확인해 주세요."
        : `${chars.toLocaleString("ko-KR")}자 · ${abstain ? "300자 미만으로 점검 보류" : `문체 규칙 ${findings.length}건`}`}</p>
      ${findings?.length ? `<ul class="list-reset">${findings.map(({ reason, quote }) => `<li><p class="review-body">${esc(quote)}</p><p class="metadata">${esc(reason)}</p></li>`).join("")}</ul>` : ""}
    </section>`).join("");
  });
}

export function mountStyleTools(container, workspace, question, onChanged) {
  mountPrivateStyleReview(container);
  const revisions = question.revisions;
  const selected = revisions.at(-1);
  const panel = document.createElement("details");
  panel.className = "panel action-details";
  panel.innerHTML = `<summary>외부 평가·문장 비교 (선택)</summary>
    <p class="metadata">저장한 편집본만 선택할 수 있습니다. 입력한 점수는 참고 기록이며 내부 점수·추천본·확정 상태에 영향을 주지 않습니다. 비교는 이 브라우저에서만 실행됩니다.</p>
    ${revisions.length ? `<label class="field"><span>저장 리비전</span><select data-revision>${revisions.map((revision, i) => `<option value="${esc(revision.id)}" ${revision === selected ? "selected" : ""}>편집본 ${i + 1} · ${esc(new Date(revision.createdAt).toLocaleDateString("ko-KR"))}</option>`).join("")}</select></label>
      <form data-review-form><label class="field"><span>외부 평가 도구 이름</span><input name="provider" required maxlength="80" placeholder="예: 직접 평가"></label>
      <label class="field"><span>평가 항목</span><select name="kind"><option value="">일반 점수</option><option value="ai_detection">AI 탐지율 (%)</option></select></label>
      <label class="field"><span>전체 수치 (0–100)</span><input name="score" type="number" min="0" max="100" step="1" required></label>
      <label class="field"><span>문단별 점수 (선택, 쉼표로 구분)</span><input name="paragraphs" inputmode="numeric" placeholder="예: 78, 84"></label>
      <button class="btn secondary" type="submit">선택한 리비전에 기록</button><p data-note-status role="status"></p></form>
      <ul data-reviews class="list-reset"></ul>
      <label class="field"><span>비교할 참고 문장</span><textarea data-reference rows="3" maxlength="12000" placeholder="비교할 문장을 붙여 넣으세요. 저장하거나 전송하지 않습니다."></textarea></label>
      <button class="btn secondary" type="button" data-compare>4단어 연속 일치 비교</button><div data-result aria-live="polite"></div>`
      : `<p class="empty-message">먼저 답변을 저장하면 해당 리비전을 선택해 비교할 수 있습니다.</p>`}`;
  container.append(panel);
  const getRevision = () => revisions.find(item => item.id === panel.querySelector("[data-revision]")?.value);
  const showReviews = () => {
    const list = panel.querySelector("[data-reviews]");
    if (!list) return;
    const revisionId = getRevision()?.id;
    const entries = (workspace.externalReviews ?? []).filter(entry => entry.questionId === question.id && entry.revisionId === revisionId);
    list.innerHTML = entries.length ? entries.map(entry => `<li><span class="badge">${esc(entry.score)}${entry.kind === "ai_detection" ? "% · AI 탐지율" : " / 100"}</span> ${esc(entry.provider)} · 문단 ${esc((entry.paragraphScores ?? []).join(", ") || "미입력")} · ${esc(new Date(entry.createdAt).toLocaleString("ko-KR"))}</li>`).join("") : '<li class="metadata">아직 외부 평가 기록이 없습니다.</li>';
  };
  panel.querySelector("[data-revision]")?.addEventListener("change", showReviews);
  const paragraphField = panel.querySelector('[name="paragraphs"]');
  paragraphField?.addEventListener("input", () => paragraphField.setCustomValidity(""));
  panel.querySelector("[data-review-form]")?.addEventListener("submit", event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const raw = String(form.get("paragraphs") || "").trim();
    const paragraphScores = raw ? raw.split(",").map(part => part.trim() ? Number(part.trim()) : NaN) : [];
    if (raw && paragraphScores.some(value => !Number.isInteger(value) || value < 0 || value > 100)) {
      event.currentTarget.querySelector('[name="paragraphs"]').setCustomValidity("0에서 100 사이의 정수를 쉼표로 구분해 입력하세요.");
      event.currentTarget.querySelector('[name="paragraphs"]').reportValidity(); return;
    }
    const revision = getRevision();
    const feedback = event.currentTarget.querySelector("[data-note-status]");
    try {
      recordExternalReview(workspace, question.id, revision.id, { provider: form.get("provider"), score: Number(form.get("score")), paragraphScores,
        kind: form.get("kind") || undefined });
      event.currentTarget.reset(); showReviews(); onChanged();
      feedback.textContent = "선택한 편집본의 외부 점수를 기록했습니다.";
    } catch (error) { feedback.textContent = error.message; }
  });
  panel.querySelector("[data-compare]")?.addEventListener("click", () => {
    const revision = getRevision();
    const reference = panel.querySelector("[data-reference]").value;
    const result = panel.querySelector("[data-result]");
    if (!reference.trim()) { result.textContent = "비교할 참고 문장을 입력해 주세요."; return; }
    const comparison = compareNgrams(revision.text, reference);
    result.innerHTML = `<p class="metadata">4단어 연속 구간 ${comparison.matched} / ${comparison.denominator}개 일치 (${(comparison.ratio * 100).toFixed(1)}%) · 참고 기준 ${comparison.threshold * 100}% ${comparison.thresholdExceeded ? "도달" : "미도달"}. 단순 텍스트 비교이며 출처·표절 판정이나 문서 전체 범위 점검이 아닙니다.</p>
      <h3>답변에서 겹친 구간</h3><p class="review-body">${marked(revision.text, comparison.draftSpans)}</p>
      <h3>참고 문장에서 겹친 구간</h3><p class="review-body">${marked(reference, comparison.sourceSpans)}</p>`;
  });
  showReviews();
}
