import { countText, scoreText } from "./analysis.js";
import { postEvidence } from "./evidence-api.js";
import { writingIssues } from "./writer-review.js";

const TEXT_LIMIT = 50000;

export function inspectPastedDraft(text, question, facts) {
  const score = scoreText(text, { kind: question.kind, facts });
  return { score, counts: countText(text, question.rule), issues: writingIssues(text, score, facts) };
}

export const pasteDraftMarkup = `<div class="form-flow paste-draft">
  <section class="form-flow" aria-labelledby="paste-prompt-title">
    <h3 id="paste-prompt-title">공유할 프롬프트</h3>
    <p class="metadata" data-prompt-materials></p>
    <div data-prompt-options class="form-flow">
      <label class="field"><span>추가로 가릴 이름·주소 (한 줄에 하나씩)</span>
        <textarea rows="2" data-prompt-redact maxlength="9049"></textarea></label>
      <div class="cta-row"><button class="btn secondary" type="button" data-prompt-prepare>프롬프트 만들기</button>
        <button class="btn primary" type="button" data-prompt-copy hidden>프롬프트 복사</button></div>
      <label class="field" data-prompt-preview hidden><span>ChatGPT·Claude에 붙여넣을 내용</span>
        <textarea rows="6" class="manual-answer-copy" readonly></textarea></label>
    </div>
    <p class="metadata" data-prompt-status role="status"></p>
  </section>
  <section class="form-flow" aria-labelledby="paste-answer-title">
    <h3 id="paste-answer-title">답변 점검</h3>
    <label class="field"><span>붙여넣을 답변</span><textarea maxlength="${TEXT_LIMIT}" rows="5" data-pasted-answer spellcheck="false"></textarea></label>
    <div class="cta-row"><button class="btn primary" type="button" data-answer-check>답변 점검</button>
      <button class="btn secondary" type="button" data-answer-apply disabled>편집기에 반영</button></div>
    <p class="metadata" data-answer-status role="status"></p>
    <div data-answer-results class="form-flow" hidden>
      <div data-highlighted-answer class="review-body"></div>
      <ul data-answer-issues></ul>
    </div>
  </section>
</div>`;

function renderMarkedAnswer(preview, text, issues) {
  const fragment = document.createDocumentFragment();
  let cursor = 0;
  let lastMark;
  for (const { start, end } of [...issues].sort((left, right) => left.start - right.start)) {
    if (start < cursor) {
      if (end > cursor) lastMark.append(text.slice(cursor, end));
    } else {
      fragment.append(text.slice(cursor, start));
      lastMark = document.createElement("mark");
      lastMark.textContent = text.slice(start, end);
      fragment.append(lastMark);
    }
    cursor = Math.max(cursor, end);
  }
  fragment.append(text.slice(cursor));
  preview.replaceChildren(fragment);
}

export function mountPasteDraft(dialog, { question, facts, charLimit, initialAnswer = "", onApply }) {
  const field = selector => dialog.querySelector(selector);
  const prepare = field("[data-prompt-prepare]");
  const redact = field("[data-prompt-redact]");
  const copy = field("[data-prompt-copy]");
  const preview = field("[data-prompt-preview]");
  const prompt = preview.querySelector("textarea");
  const promptStatus = field("[data-prompt-status]");
  const answer = field("[data-pasted-answer]");
  const apply = field("[data-answer-apply]");
  const answerStatus = field("[data-answer-status]");
  const results = field("[data-answer-results]");
  const lifetime = new AbortController();
  let reviewed = "";

  const hasFacts = facts.length > 0;
  field("[data-prompt-options]").hidden = !hasFacts;
  field("[data-prompt-materials]").textContent = hasFacts
    ? `연결한 사실 ${facts.length}건과 문항을 담습니다. 연락처와 추가로 입력한 이름·주소는 가립니다.`
    : "이 문항에 확인한 사실을 연결하면 공유용 프롬프트를 만들 수 있습니다. 기존 답변은 바로 점검할 수 있습니다.";

  const clearPrompt = () => {
    copy.hidden = preview.hidden = true;
    prompt.value = promptStatus.textContent = "";
  };
  dialog.addEventListener("close", () => {
    lifetime.abort();
    redact.value = answer.value = reviewed = "";
    clearPrompt();
    results.replaceChildren();
  }, { once: true });
  redact.addEventListener("input", clearPrompt);
  prepare.onclick = async () => {
    clearPrompt();
    const terms = redact.value.split(/\r?\n/).map(term => term.trim()).filter(Boolean);
    prepare.disabled = redact.disabled = true;
    promptStatus.textContent = "공유할 내용을 준비하고 있습니다.";
    try {
      const data = await postEvidence("/api/draft-prompt", {
        question: question.title, documentKind: question.kind, charLimit,
        facts: facts.map(({ id, text }) => ({ id, text })), redactTerms: terms,
      }, {}, lifetime.signal);
      if (!prepare.isConnected || !dialog.open) return;
      prompt.value = data.prompt;
      copy.hidden = preview.hidden = false;
      promptStatus.textContent = "가려지지 않은 개인정보가 있는지 확인한 뒤 복사하세요.";
    } catch (error) {
      if (!lifetime.signal.aborted) promptStatus.textContent = error.message;
    } finally {
      prepare.disabled = redact.disabled = false;
    }
  };
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(prompt.value);
      promptStatus.textContent = "프롬프트를 복사했습니다. 사용 중인 ChatGPT 또는 Claude에 붙여넣으세요.";
    } catch {
      prompt.focus();
      prompt.select();
      promptStatus.textContent = "선택한 프롬프트를 직접 복사하세요.";
    }
  };

  answer.addEventListener("input", () => {
    reviewed = "";
    apply.disabled = results.hidden = true;
    answerStatus.textContent = "";
  });
  field("[data-answer-check]").onclick = () => {
    const text = answer.value.trim();
    if (!text || text.length > TEXT_LIMIT) {
      answerStatus.textContent = "50,000자 이내의 답변을 붙여넣으세요.";
      return;
    }
    const { score, counts, issues } = inspectPastedDraft(text, question, facts);
    reviewed = text;
    answerStatus.textContent = [`${counts.chars}자`, `지적 사항 ${issues.length}건`,
      score.abstain ? "문체 점수 보류" : `문체 지수 ${score.total}점`, ...counts.violations].join(" · ");
    renderMarkedAnswer(field("[data-highlighted-answer]"), text, issues);
    const list = field("[data-answer-issues]");
    list.replaceChildren(...issues.map(issue => {
      const item = document.createElement("li");
      item.textContent = `${issue.label} · ${issue.reason}`;
      return item;
    }));
    list.hidden = issues.length === 0;
    apply.disabled = results.hidden = false;
  };
  apply.onclick = () => { if (reviewed) onApply(reviewed); };
  if (initialAnswer) {
    answer.value = initialAnswer;
    field("[data-answer-check]").click();
  }
}

export function mountOllamaDiscovery(form) {
  const connect = form.querySelector("[data-ollama-connect]");
  if (!connect) return;
  const choices = form.querySelector("[data-ollama-choices]");
  const status = form.querySelector("[data-ollama-status]");
  const model = form.elements.model;
  choices.onchange = () => { model.value = choices.value; };
  connect.onclick = async () => {
    connect.disabled = true;
    status.textContent = "Ollama에 설치된 모델을 찾고 있습니다.";
    try {
      const { models } = await postEvidence("/api/ollama/models", {}, {}, AbortSignal.timeout(6000));
      choices.replaceChildren(...models.map(name => new Option(name, name)));
      choices.parentElement.hidden = models.length < 2;
      if (models.length) {
        if (!models.includes(model.value.trim())) model.value = models[0];
        choices.value = model.value.trim();
        status.textContent = `설치 모델 ${models.length}개 · ${model.value.trim()} 연결 준비 완료`;
      } else {
        status.textContent = "Ollama는 실행 중입니다. 사용하려는 모델을 내려받은 뒤 다시 찾으세요.";
      }
    } catch (error) {
      choices.parentElement.hidden = true;
      status.textContent = error.name === "TimeoutError" ? "Ollama 응답이 없습니다. 실행 상태를 확인하세요." : error.message;
    } finally {
      connect.disabled = false;
    }
  };
}
