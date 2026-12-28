import { countText } from "./analysis.js";
import { reviewSubmission } from "./application.js";
import { annotate } from "./proof-draft.js";
import { hasPrivate, maskPrivate } from "./proof-privacy.js";
import { parseJobDescription } from "./research.js";
import { activeQuestions } from "./role-scope.js";

const escapeHtml = value => value.replace(/[&<>"']/gu, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function answerOutput(text, facts = [], marks = false) {
  const body = maskPrivate(text);
  if (!marks) return { text: body, html: escapeHtml(body) };
  let cursor = 0;
  let html = "";
  let output = "";
  for (const part of annotate(body, facts)) {
    const gap = body.slice(cursor, part.start);
    const label = part.reason ? "근거 없음" : "근거 " + part.factIds.map(maskPrivate).join(", ");
    const tagged = body.slice(part.start, part.end) + " 〔" + label + "〕";
    output += gap + tagged;
    html += escapeHtml(gap) + `<mark class="proof-${part.reason ? "unsupported" : "supported"}">${escapeHtml(tagged)}</mark>`;
    cursor = part.end;
  }
  return { text: output + body.slice(cursor), html: html + escapeHtml(body.slice(cursor)) };
}

const normalize = value => (value ?? "").normalize("NFKC").replace(/주식회사|\(주\)|[\s.·]/gu, "").toLowerCase();
const unknown = value => !normalize(value) || /미확인|미정|미입력/u.test(value) || hasPrivate(value);

function checkTarget(workspace, review, warn) {
  const job = workspace.research?.jobPosting;
  const company = normalize(workspace.company);
  const role = normalize(workspace.role);
  const source = normalize(review.postingText);
  const title = job?.roleScope?.roles[job.roleScope.selected]?.title ?? job?.title;
  if (unknown(workspace.company) || (unknown(job?.organization) && !source.includes(company))) {
    warn("target", "공고에서 회사명을 확인하세요.");
  } else if (job?.organization && normalize(job.organization) !== company) {
    warn("target", "공고와 프로젝트의 회사명이 다릅니다.");
  }
  if (review.scopeMismatch) warn("target", "현재 공고 직무와 프로젝트 직무가 다릅니다.");
  else if (unknown(workspace.role) || (!normalize(title).includes(role) && !source.includes(role))) {
    warn("target", "공고에서 프로젝트의 지원 직무명을 확인하세요.");
  }
}

// Restrict prose checks to explicit application phrases. Past employers are not targets.
function checkNames(text, workspace, warn) {
  const labels = /(?:^|\n)\s*(?:지원[ \t]*)?(회사명?|기업명?|직무명?|모집분야)[ \t]*[:：][ \t]*([^\n,|·]+)/gu;
  for (const match of text.matchAll(labels)) {
    const role = /직무|분야/u.test(match[1]);
    const expected = normalize(role ? workspace.role : workspace.company);
    if (normalize(match[2]) !== expected) {
      const start = match.index + match[0].lastIndexOf(match[2]);
      warn("target", (role ? "직무명" : "회사명") + " 표기를 확인하세요.", start, start + match[2].length);
    }
  }
  const applying = /(?:^|\s)([\p{L}\d&./-]{2,60})(?:[ \t]+(직무|분야|포지션))?에[ \t]*지원(?:합|한|했|하|해|할)/gu;
  for (const match of text.matchAll(applying)) {
    const name = match[1];
    if (/^(?:귀사|당사|해당|관련|지원|희망|직무|분야|채용|공채|공고|포지션|부문|회사|기업|이번|여기|모집)$/u.test(name)) continue;
    const role = Boolean(match[2]);
    const expected = normalize(role ? workspace.role : workspace.company);
    if (!expected.includes(normalize(name))) {
      const start = match.index + match[0].indexOf(name);
      warn("target", (role ? "지원 직무" : "지원 대상") + " 표기를 확인하세요.", start, start + name.length);
    }
  }
}

export function checkSubmission(workspace, draftOf) {
  const review = reviewSubmission(workspace, draftOf);
  const questions = activeQuestions(workspace);
  const checks = {
    missing: "문항 누락", edits: "확정 후 변경", limit: "글자 수와 분량 제한",
    evidence: "근거 없는 문장", privacy: "개인정보", target: "회사명과 지원 직무",
  };
  const problems = Object.fromEntries(Object.keys(checks).map(key => [key, []]));
  const warn = (key, message) => problems[key].push({ message: maskPrivate(message) });
  checkTarget(workspace, review, warn);
  if (hasPrivate(workspace.company) || hasPrivate(workspace.role)) warn("privacy", "프로젝트의 회사명 또는 직무명에 개인정보가 포함되어 있습니다.");
  if (!questions.length || review.scopeMismatch) warn("missing", "제출할 직무와 문항을 확인하세요.");
  const posted = parseJobDescription(review.postingText).questions;
  const titles = new Set(questions.map(q => normalize(q.title)));
  for (const item of posted) {
    if (!titles.has(normalize(item.title))) warn("missing", "공고에서 확인한 문항을 추가하세요. " + item.title);
  }
  const edits = new Set(review.comparisons.filter(row => row.approved).map(row => row.id));
  const answers = new Map(review.answers.map(answer => [answer.revisionId, answer]));
  if (!review.scopeMismatch) questions.forEach((question, index) => {
    const answer = answers.get(question.approvedRevisionId);
    const changed = edits.has(question.id);
    function issue(key, message, start = 0, end = 0) {
      problems[key].push({
        message: `${index + 1}번 · ${maskPrivate(message)}`, questionId: question.id,
        start: changed ? 0 : start, end: changed ? 0 : end,
      });
    }
    if (question.inferredCharLimit) issue("limit", "글자 수 제한이 미확인입니다. 지원 양식에서 확인하세요.");
    if (!answer) {
      issue("missing", "확정한 답변이 없습니다.");
      return;
    }
    if (changed) issue("edits", "현재 편집본과 내보낼 확정본이 다릅니다.");
    const body = maskPrivate(answer.text);
    const contact = /\[(?:개인정보|전화번호|이메일|주민번호)\]/u.exec(body);
    if (contact) issue("privacy", "가려진 개인정보를 삭제하거나 확인하세요.", contact.index, contact.index + contact[0].length);
    if (hasPrivate(question.title)) issue("privacy", "문항 제목의 개인정보를 확인하세요.");
    const counts = countText(body, question.rule);
    const prompt = posted.find(item => normalize(item.title) === normalize(question.title));
    if (prompt && !prompt.inferredCharLimit && prompt.limit !== question.limit) {
      issue("limit", "공고의 글자 수 제한과 문항 설정이 다릅니다.");
    }
    if (counts.violations.length) issue("limit", counts.violations.join(" "), 0, body.length);
    const facts = review.facts.filter(fact => answer.factIds.includes(fact.id));
    for (const claim of annotate(body, facts)) {
      if (claim.reason) issue("evidence", claim.reason, claim.start, claim.end);
    }
    checkNames(body, workspace, issue);
  });
  return Object.entries(checks).map(([key, label]) => {
    const notChecked = (review.scopeMismatch || !answers.size) && !["target", "missing"].includes(key);
    const status = problems[key].length ? "warning" : notChecked ? "unknown" : "pass";
    return { key, label, status, problems: problems[key] };
  });
}

export function mountChecklist(container, { workspace, draftOf, edit, navigate, escape: esc }) {
  const checks = checkSubmission(workspace, draftOf);
  const actions = [];
  const link = problem => {
    const index = actions.push(problem) - 1;
    return `<button type="button" data-preflight-open="${index}">${esc(problem.message)}</button>`;
  };
  container.innerHTML = `<section aria-labelledby="preflight-heading">
    <div class="preflight-heading">
      <h2 id="preflight-heading">확정 답변 점검</h2>
      <label><input type="checkbox" data-proof-marks>근거 표시 포함 (검토용)</label>
    </div>
    <p>현재 직무의 확정본을 점검합니다. 회사명과 직무는 공고와 본문에 명시한 항목을 대조합니다.</p>
    <ul>${checks.map(({ key, label, status, problems }) => {
      const line = status === "pass" ? "m4 12 5 5L20 6" : "M12 3 2 21h20L12 3Zm0 6v5m0 3v.2";
      const result = status === "pass" ? "통과" : status === "unknown" ? "확정본 없음" : "확인 " + problems.length + "건";
      return `<li data-check="${key}" data-status="${status}">
        <div><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${line}"/></svg>
          <strong>${label}</strong><span>${result}</span></div>
        ${problems.length ? link(problems[0]) : ""}
        ${problems.length > 1 ? `<details><summary>${problems.length - 1}건 더 보기</summary>${problems.slice(1).map(link).join("")}</details>` : ""}
      </li>`;
    }).join("")}</ul>
  </section>`;
  container.onclick = event => {
    const button = event.target.closest("[data-preflight-open]");
    if (!button) return;
    const { questionId, start, end } = actions[button.dataset.preflightOpen];
    const question = activeQuestions(workspace).find(q => q.id === questionId);
    if (question) edit(question, start, end);
    else navigate("research");
  };
}
