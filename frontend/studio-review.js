import { countText } from "./analysis.js";
import { getCachedReviewReport, reviewIsStale } from "./committee-ui.js";
import { annotate, saveEdit } from "./proof-draft.js";
import { maskPrivate } from "./proof-privacy.js";
import { reviewDraft } from "./proof-review.js";

function scoreQuestion(ctx, question) {
  const draft = ctx.draftOf(question);
  const text = maskPrivate(draft.text);
  if (!text.trim()) return { question, text, draft };
  try {
    const result = reviewDraft({
      question: question.title, limit: question.limit, posting: ctx.workspace.research?.jdText ?? "",
      text, facts: ctx.workspace.facts, selectedIds: draft.factIds,
    }, question.rule);
    return { question, text, draft, result };
  } catch (error) {
    return { question, text, draft, error: maskPrivate(error.message) };
  }
}

async function showCommittee(ctx, container) {
  const report = getCachedReviewReport(ctx.workspace);
  if (!report || await reviewIsStale(ctx.workspace, report) || !container.isConnected) return;
  // A current committee report may still describe the approved version rather than the edit in progress.
  const current = new Map(ctx.questions.map(q => [q.id, ctx.draftOf(q).text]));
  if (!report.answers.every(answer => current.get(answer.id) === answer.text)) return;
  const { total, personas } = report.result;
  const safe = value => ctx.escape(maskPrivate(value));
  container.innerHTML = `<details class="proof-section"><summary>위원회 정밀 심사 · ${report.answers.length}문항 ·
    ${total.max ? total.value + " / " + total.max + "점" : "평가 불가"}${total.complete ? "" : " (부분 평가)"}</summary>
    <p class="proof-muted">현재 답변과 일치하는 위원회 보고서입니다. 로컬 점수와 평가 기준이 다릅니다.</p>
    <ul>${personas.map(p => `<li><strong>${safe(p.label)}</strong> ${p.max ? p.score + " / " + p.max + "점" : "평가 불가"}
      ${p.deductions.map(d => `<p>${safe(d.reason)}</p>`).join("")}</li>`).join("")}</ul></details>`;
}

function meter(label, value) {
  if (value === null) return `<p class="proof-warn">${label} · 요건 미확인 — 점수 산정 제외</p>`;
  return `<div class="review-meter"><span>${label}</span><progress aria-label="${label}" value="${value}" max="100"></progress><strong>${value}</strong></div>`;
}

function requirementList(rows, esc) {
  if (!rows.length) return '<p class="proof-muted">공고 분석에서 자격요건이나 우대사항을 확인해 주세요. 그때까지 PASS 판정을 보류합니다.</p>';
  const status = { covered: ["ok", "✓ 충족"], partial: ["warn", "△ 부분 충족"], missing: ["fail", "! 미충족"] };
  return `<section class="review-requirements"><h4>요건별 근거</h4>
    <ul>${rows.map(row => {
      const [tone, label] = status[row.status];
      return `<li><b class="proof-${tone}">${label}</b>
        <div><strong>${esc(row.text)}</strong> · ${row.level === "required" ? "필수" : "우대"}${row.scored ? "" : " (참고)"}
          <p>${esc(row.reason)}</p><p class="proof-muted">근거 ID · ${row.factIds.length ? row.factIds.map(esc).join(", ") : "없음"}</p>
        </div></li>`;
    }).join("")}</ul></section>`;
}

export function dashboard({ text, result }, esc) {
  const { issues, score, pass, fit, specificity, writing, risk, feedback } = result;
  const jump = ({ start, end }) => `<button type="button" class="review-quote" data-review-jump
    data-start="${start}" data-end="${end}"><span>문장 보기</span> ${esc(text.slice(start, end))}</button>`;
  const icon = issues.length ? "M12 3 2 21h20L12 3Zm0 6v5m0 3v.2" : "m4 12 5 5L20 6";
  return `<section class="review-risk ${issues.length ? "has-risk" : ""}" aria-label="과장 위험">
    <h3><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icon}"/></svg>
      ${issues.length ? `근거를 확인할 문장 ${issues.length}개` : "근거 경고 없음"}</h3>
    ${meter("과장 위험도", risk)}
    <p>연결한 원문과 일치하지 않는 문장의 비율입니다. 낮을수록 좋습니다.</p>
    ${issues.length ? `<ol>${issues.map(issue => `<li><strong>${esc(issue.reason)}</strong>${jump(issue)}</li>`).join("")}</ol>` : ""}
  </section>
  <div class="review-score">
    <div><span class="proof-muted">총점</span><div><strong>${score}</strong> / 100</div>
    <b class="${pass ? "proof-ok" : "proof-warn"}">${pass ? "PASS" : "보완 필요"}</b></div>
    <div>${meter("직무 적합성", fit)}${meter("근거 구체성", specificity)}${meter("문장 완성도", writing)}</div>
  </div>
  <p class="proof-muted">참고 점수 · 실제 채용 결과로 보정되지 않음</p>
  <details><summary>PASS 기준과 점수 계산</summary>
    <p>필수 요건이 있으면 필수만, 없으면 우대를 평가합니다. 충족 1점, 확인된 수행이 있는 부분 충족 0.5점, 미충족 0점을 평균해 100점으로 환산합니다.</p>
    <p>직무 적합성, 근거 구체성, 문장 완성도, 100에서 과장 위험도를 뺀 값의 평균을 반올림합니다. 요건 미확인 시 나머지 세 항목만 평균합니다. 총점이 70점 이상이고 평가 대상 요건을 하나 이상 완전히 충족하며 근거 경고와 분량 위반이 없어야 PASS입니다.</p>
  </details>
  ${requirementList(result.requirements, esc)}
  <section class="proof-section"><h3>관점별 피드백</h3>
    <div class="review-grid">${feedback.map((item, i) => `<article class="review-persona">
      <h4>${esc(item.persona)}</h4><p>${esc(item.comment)}</p>${jump(item)}
      <button type="button" class="btn secondary" data-review-fix="${i}" aria-expanded="false">이렇게 고치기</button>
      <div class="review-fix" hidden></div></article>`).join("")}</div>
  </section>`;
}

function proposal(ctx, entry, item, trigger, signature) {
  const { workspace, escape: esc, go } = ctx;
  const { question, draft, text } = entry;
  const { start, end, suggestion } = item;
  const panel = trigger.nextElementSibling;
  const close = () => {
    trigger.setAttribute("aria-expanded", "false");
    panel.hidden = true;
    panel.replaceChildren();
    trigger.focus();
  };
  if (!panel.hidden) return close();
  panel.hidden = false;
  trigger.setAttribute("aria-expanded", "true");
  const proofs = workspace.facts.filter(f => f.verified && draft.factIds.includes(f.id));
  const parts = annotate(suggestion, proofs);
  if (!parts.length || parts.some(part => !part.factIds.length)) {
    panel.innerHTML = `<p>바꿔 쓸 근거가 부족합니다. 원문을 확인한 경험을 선택하고 초안에서 근거를 교체하세요.</p>
      <button type="button" class="btn secondary">경험 보강하기</button>`;
    panel.querySelector("button").onclick = () => go(2);
  } else {
    const ids = new Set(parts.flatMap(part => part.factIds));
    const sources = proofs.filter(f => ids.has(f.id)).map(f => esc(maskPrivate(f.source)));
    const next = text.slice(0, start) + suggestion + text.slice(end);
    const { violations } = countText(next, question.rule);
    panel.innerHTML = `<strong>현재 문장</strong><p>${esc(text.slice(start, end))}</p>
      <strong>수정 제안</strong><p>${esc(maskPrivate(suggestion))}</p><p class="proof-muted">근거 · ${sources.join(" · ")}</p>
      <p class="proof-warn">${esc(violations.join(" "))}</p>
      <div class="proof-row"><button type="button" class="btn secondary" data-review-approve>승인하고 반영</button>
      <button type="button" class="btn ghost" data-review-cancel>취소</button></div>
      <p role="alert" class="proof-fail"></p>`;
    panel.querySelector("[data-review-cancel]").onclick = close;
    panel.querySelector("[data-review-approve]").onclick = () => {
      try {
        if (ctx.busy()) throw new Error("진행 중인 작성이 끝나면 다시 심사하세요.");
        if (!panel.isConnected || signature !== ctx.signature() || ctx.draftOf(question) !== draft ||
            !scoreQuestion(ctx, question).result?.feedback.some(f =>
              f.start === start && f.end === end && f.suggestion === suggestion)) {
          throw new Error("심사 자료가 바뀌었습니다. 최신 원고를 다시 심사해 주세요.");
        }
        saveEdit(workspace, question, draft, next, draft.factIds);
        ctx.changed();
        ctx.refresh();
        ctx.notify("승인한 문장을 새 버전으로 저장하고 점수를 다시 계산했습니다.");
      } catch (error) {
        panel.querySelector("[role=alert]").textContent = maskPrivate(error.message);
      }
    };
  }
  panel.scrollIntoView({ block: "nearest" });
}

export function reviewView(ctx) {
  const { questions, root, escape: esc, session, go, navigate } = ctx;
  const signature = ctx.signature();
  const entries = questions.map(q => scoreQuestion(ctx, q));
  const complete = entries.length > 0 && entries.every(item => item.result);
  const pending = entries.find(item => !item.result);
  root.innerHTML = `<section class="proof-report">
    <div class="proof-row"><h2>문항별 심사</h2><button class="btn primary" type="button" data-review-next>
      ${complete ? "면접 준비로" : "문항 작성하기"}</button></div>
    <p class="proof-muted">이 기기에서 공고와 연결한 경험을 대조한 참고 점수입니다.</p>
    ${entries.length ? `<label>검토할 문항<select aria-label="검토할 문항">${entries.map(({ question, result, error }, i) =>
      `<option value="${i}">${i + 1}번 · ${result ? result.score + "점 · " + (result.pass ? "PASS" : "보완 필요") : error ? "근거 재확인" : "미작성"} · ${esc(maskPrivate(question.title))}</option>`).join("")}</select></label>` : ""}
    <div data-question-report></div><div data-committee-report></div>
    <div class="proof-section proof-row"><button type="button" class="btn secondary" data-committee-go>위원회 정밀 심사</button>
      <button type="button" class="btn secondary" data-export-go>제출 전 확인</button></div>
  </section>`;
  const target = root.querySelector("[data-question-report]");
  root.querySelector("[data-review-next]").onclick = () => complete ? go(5) : go(3, pending && { questionId: pending.question.id });
  root.querySelector("[data-committee-go]").onclick = () => navigate("committee");
  root.querySelector("[data-export-go]").onclick = () => navigate("export");
  if (!entries.length) {
    target.innerHTML = "<p>심사할 문항이 없습니다. 문항을 추가하고 답변을 작성하세요.</p>";
    return;
  }
  const select = root.querySelector("select");
  const first = entries.findIndex(entry => entry.question.id === session.reviewQuestionId);
  select.selectedIndex = Math.max(0, first);
  function show() {
    const entry = entries[select.selectedIndex];
    const { question, error, result } = entry;
    session.reviewQuestionId = question.id;
    target.innerHTML = `<h3>${esc(maskPrivate(question.title))}</h3>` +
      (result ? dashboard(entry, esc) : `<p>${esc(error || "답변을 작성하면 근거와 직무 적합성을 확인할 수 있습니다.")}</p>
        <button type="button" class="btn secondary" data-review-jump>이 문항 작성하기</button>`);
    for (const btn of target.querySelectorAll("[data-review-jump]")) btn.onclick = () => go(3, {
      questionId: question.id, start: Number(btn.dataset.start ?? 0), end: Number(btn.dataset.end ?? 0),
    });
    for (const btn of target.querySelectorAll("[data-review-fix]")) {
      btn.onclick = () => proposal(ctx, entry, result.feedback[btn.dataset.reviewFix], btn, signature);
    }
  }
  select.onchange = show;
  show();
  session.reviewed = complete ? signature : undefined;
  showCommittee(ctx, root.querySelector("[data-committee-report]")).catch(() => {
    root.querySelector("[data-committee-report]").textContent = "위원회 보고서의 최신 여부를 확인하지 못했습니다.";
  });
}
