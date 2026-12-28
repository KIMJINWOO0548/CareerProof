import { activeQuestions, addFact, addQuestion, setResearch } from "./workspace.js";
import { emptyResearch, parseJobDescription, matchRequirements, prioritizedActions, portfolioCandidates, jobPostingRoleOptions,
  requiredCoverage, requirementLabel, requirementLevel, selectJobPostingRole, postingDate } from "./research.js";
import { eventDisplay } from "./schedule-ui.js";
import { base64File, postEvidence as post } from "./evidence-api.js";

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text != null) element.textContent = text;
  if (className) element.className = className;
  return element;
}
function field(parent, label, value = "", type = "text") {
  const wrapper = node("label", null, "field");
  wrapper.append(node("span", label));
  const input = node(type === "textarea" ? "textarea" : "input");
  if (type !== "textarea") input.type = type;
  input.value = value; wrapper.append(input); parent.append(wrapper); return input;
}
function button(parent, label, handler, primary = false) {
  const element = node("button", label, `btn ${primary ? "primary" : "secondary"}`); element.type = "button";
  element.addEventListener("click", handler); parent.append(element); return element;
}
function panel(parent, title, description) {
  const section = node("section", null, "research-section form-flow"); section.append(node("h2", title));
  if (description) section.append(node("p", description, "description")); parent.append(section); return section;
}
function appendExcerpt(parent, span) {
  const source = span.source === "jd" ? "공고 원문" : span.source;
  const origin = `${source}${span.page ? ` ${span.page}쪽` : ""} · 문자 ${span.start}–${span.end} (끝 제외)`;
  parent.append(node("p", origin, "metadata"), node("blockquote", span.quote, "plain-output"));
}
function reference(parent, span) {
  const details = node("details", null, "action-details");
  details.append(node("summary", span.source === "jd" ? "공고에서 위치 확인" : "원문 근거 보기"));
  appendExcerpt(details, span);
  parent.append(details);
}
function check(parent, text) { const label = node("label", null, "check-row"); const input = node("input"); input.type = "checkbox"; label.append(input, node("span", text)); parent.append(label); return input; }
function safeLink(parent, title, url) {
  try { if (!["https:", "http:"].includes(new URL(url).protocol)) return; } catch { return; }
  const link = node("a", title); link.href = url; link.target = "_blank"; link.rel = "noopener noreferrer"; parent.append(link);
}

function renderPostingMeta(host, posting) {
  host.replaceChildren();
  if (!posting) return;
  const scope = posting.roleScope;
  const selectedRole = scope?.roles[scope.selected]?.title;
  const details = [posting.title, posting.organization, selectedRole && `선택 직무 ${selectedRole}`,
    posting.deadline && `마감 ${eventDisplay(posting.deadline, posting.deadlineTime)}`].filter(Boolean);
  if (details.length) host.append(node("p", details.join(" · "), "metadata"));
  if (posting.source) safeLink(host, "가져온 공고 열기", posting.source);
}

function addRoleChoice(host, roles, onChange, selected) {
  const label = node("label", null, "field");
  label.append(node("span", "지원 직무"));
  const input = node("select");
  const blank = node("option", "지원 직무 선택");
  blank.value = "";
  input.append(blank);
  for (const [index, role] of roles.entries()) {
    const option = node("option", role.title);
    option.value = String(index);
    input.append(option);
  }
  input.value = selected === undefined ? "" : String(selected);
  input.addEventListener("change", () => onChange(input.value === "" ? undefined : Number(input.value)));
  label.append(input);
  host.append(label, node("p", "선택한 직무와 공통 요건·문항을 매칭에 사용합니다.", "metadata"));
}

function jobImportPanel(onApply, hasCurrentPosting) {
  const area = node("section", null, "research-section form-flow job-import-panel");
  area.append(node("h2", "공고 URL·HTML 가져오기"));
  const method = node("label", null, "field");
  method.append(node("span", "가져오기 방식"));
  const select = node("select");
  for (const [value, label] of [["url", "공고 URL"], ["html", "복사한 HTML"]]) {
    const choice = node("option", label); choice.value = value; select.append(choice);
  }
  method.append(select); area.append(method);

  const fields = node("div", null, "form-flow");
  const urlInput = field(fields, "공개 공고 URL", "", "url");
  urlInput.maxLength = 4096;
  urlInput.placeholder = "https://www.wanted.co.kr/wd/…";
  const htmlInput = field(fields, "채용 공고 HTML", "", "textarea");
  htmlInput.rows = 6; htmlInput.maxLength = 1024 * 1024;
  const help = node("p", "", "metadata"); help.id = "job-import-help";
  urlInput.setAttribute("aria-describedby", help.id); htmlInput.setAttribute("aria-describedby", help.id);
  const status = node("p", "", "status-message job-import-status"); status.setAttribute("role", "status");
  const preview = node("section", null, "evidence-preview job-import-preview");
  preview.hidden = true;
  area.append(fields, help);
  let request;
  const load = button(area, "공고 미리보기", async () => {
    const mode = select.value;
    const input = mode === "html" ? htmlInput : urlInput;
    const value = input.value.trim();
    if (!value) {
      showStatus(mode === "html" ? "채용 공고 HTML을 붙여 넣으세요." : "공개 공고 URL을 입력하세요.", true);
      input.focus(); return;
    }
    const payload = { [mode]: value };
    if (mode === "html" && new TextEncoder().encode(JSON.stringify(payload)).length > 1024 * 1024) {
      showStatus("HTML이 너무 깁니다. 채용 공고 본문 부분만 복사해 가져오세요.", true);
      return;
    }
    const pending = new AbortController();
    request = pending;
    load.disabled = true;
    preview.hidden = true;
    preview.replaceChildren();
    showStatus(mode === "url" ? "공개 공고를 읽는 중입니다." : "HTML에서 공고 내용을 찾고 있습니다.");
    try {
      const posting = await post("/api/job-posting", payload, {}, pending.signal);
      if (request !== pending || !area.isConnected) return;
      if (mode === "url" && posting.source) posting.checkedOn = postingDate();
      showPreview(posting);
      showStatus(jobPostingRoleOptions(posting).length ? "공고에 포함된 직무 중 지원할 직무를 선택하세요." : "가져온 내용과 분량을 확인하세요.");
    } catch (error) {
      if (request === pending && area.isConnected) showStatus(error.message, true);
    } finally {
      if (request === pending) { request = null; load.disabled = false; }
    }
  }, true);
  area.append(status, preview);

  function showStatus(text, error = false) {
    status.textContent = text; status.dataset.level = error ? "error" : "info";
  }

  function showPreview(posting) {
    const name = node("h3", "가져온 공고 미리보기");
    const metadata = node("div", null, "job-posting-meta");
    renderPostingMeta(metadata, posting);
    preview.append(name, metadata);
    const roles = jobPostingRoleOptions(posting);
    const grid = node("div", null, "job-preview-sections");
    let picked;
    if (roles.length) {
      addRoleChoice(preview, roles, roleIndex => {
        picked = roleIndex === undefined ? undefined : selectJobPostingRole(posting, roleIndex);
        apply.disabled = !picked;
        showSections(picked);
        showStatus(picked ? "선택한 직무에 적용할 내용을 확인하세요." : "지원할 직무를 선택하세요.");
      });
    } else {
      picked = selectJobPostingRole(posting);
    }
    preview.append(grid);
    const text = node("details", null, "action-details");
    text.append(node("summary", "가져온 공고 원문 보기"), node("p", posting.roleText ?? posting.text, "plain-output"));
    preview.append(text);
    if (hasCurrentPosting()) preview.append(node("p", "적용하면 이 프로젝트의 공고가 바뀝니다.", "metadata"));
    const apply = button(preview, "검토한 공고 적용", async () => {
      if (!picked) return;
      apply.disabled = true;
      try { if (await onApply(picked)) reset(); }
      catch (error) { showStatus(error.message, true); }
      finally { apply.disabled = !picked; }
    }, true);
    apply.disabled = !picked;
    showSections(picked);
    load.className = "btn secondary";
    preview.hidden = false;

    function showSections(candidate) {
      grid.replaceChildren();
      grid.hidden = !candidate;
      if (!candidate) return;
      const parsed = parseJobDescription(candidate.text);
      const sections = [
        ["필수 자격요건", parsed.requirements.filter(row => requirementLevel(row) === "required").map(row => row.text)],
        ["우대사항", parsed.requirements.filter(row => requirementLevel(row) === "preferred").map(row => row.text)],
        ["구분 확인", parsed.requirements.filter(row => requirementLevel(row) === "unclassified").map(row => row.text)],
        ["담당업무", parsed.duties.map(row => row.text)],
        ["지원 안내", parsed.applicationGuidance.map(row => row.text)],
        ["지원 문항", parsed.questions.map(row => `${row.title}${row.inferredCharLimit ? "" : ` (${row.limit}자)`}`)],
      ];
      for (const [label, items] of sections) {
        if (label === "구분 확인" && !items.length) continue;
        const section = node("section"); section.append(node("h4", `${label} ${items.length}건`));
        if (items.length) {
          const list = node("ul");
          for (const item of items) list.append(node("li", item));
          section.append(list);
        }
        grid.append(section);
      }
    }
  }

  function reset() {
    request?.abort(); request = null; load.disabled = false;
    load.className = "btn primary";
    preview.hidden = true; preview.replaceChildren(); showStatus("");
  }

  function updateMethod() {
    reset();
    urlInput.parentElement.hidden = select.value !== "url";
    htmlInput.parentElement.hidden = select.value !== "html";
    help.textContent = select.value === "url" ? "사람인·원티드·잡코리아·현대자동차·SK Careers·카카오뱅크의 공개 상세 공고 URL을 지원합니다. 본문을 읽을 수 없는 공고는 HTML이나 원문을 붙여 넣으세요." :
      "본문이 들어 있는 HTML을 붙여 넣으세요. 외부 사이트를 조회하거나 HTML을 실행하지 않습니다.";
  }
  select.addEventListener("change", updateMethod);
  for (const input of [urlInput, htmlInput]) input.addEventListener("input", reset);
  urlInput.addEventListener("keydown", event => { if (event.key === "Enter" && !event.isComposing) load.click(); });
  updateMethod();
  return area;
}

function requirementStatus(row) {
  return row.conditionReview && row.status !== "covered" ? "review" : row.status;
}

const requirementLabels = { covered: "충족", weak: "부분", missing: "누락", review: "확인 필요" };

function importanceReason(row) {
  const { source, label } = row.importance;
  if (source === "explicit") return `요건 문장에 ${requirementLabel(row)} 조건으로 표시되어 있습니다.`;
  if (source === "section") return `공고의 ‘${label}’ 항목에 있어 ${requirementLabel(row)} 조건으로 분류했습니다.`;
  return (source === "mixed" ? "조건에 서로 다른 표현이 있습니다." : "원문에서 필수·우대 구분을 찾지 못했습니다.") +
    " 필수 충족률에서 제외했습니다.";
}

export function requirementListView(rows, selectedId, gapsOnly) {
  const counts = { covered: 0, weak: 0, missing: 0, review: 0 };
  const coverage = requiredCoverage(rows);
  counts.covered = coverage.covered;
  for (const row of coverage.requiredGaps) counts[requirementStatus(row)]++;
  const gaps = rows.filter(row => row.status !== "covered");
  const filtered = gapsOnly && gaps.length > 0;
  const visible = filtered ? gaps : rows;
  return {
    counts, ...coverage,
    visible, gapsOnly: filtered, gapCount: gaps.length,
    selected: visible.find(row => row.id === selectedId) ?? visible[0],
  };
}

// Display a shared quotation once, keeping each source and its own verification state.
export function groupEvidenceQuotes(matches) {
  const quotes = new Map();
  for (const match of matches) {
    const key = match.span.quote;
    if (!quotes.has(key)) quotes.set(key, []);
    quotes.get(key).push(match);
  }
  return [...quotes.values()];
}

function evidenceKey(match) {
  if (match.revisionId) return JSON.stringify([match.revisionId, match.factId]);
  if (match.factId) return match.factId;
  return JSON.stringify([match.source, match.page]);
}

function renderEvidenceCard(group, unlink) {
  const card = node("article", null, "matrix-evidence-card");
  card.append(node("blockquote", group[0].span.quote, "matrix-evidence-quote"));
  for (const match of group) {
    const source = node("div", null, "matrix-source");
    const heading = node("div", null, "matrix-source-title");
    const kind = match.revisionId ? "확정본" : match.factId ? "사실 원장" : "포트폴리오";
    const state = match.verified ? "확인됨" : "미확인";
    heading.append(node("h4", kind), node("span", state, match.verified ? "verified" : "unverified"));
    if (match.manual) heading.append(node("span", "수동 연결"));
    source.append(heading, node("p", `${match.source}${match.page ? ` · ${match.page}쪽` : ""}`, "metadata"));
    const spans = match.supportingSpans.length ? match.supportingSpans : [match.span];
    const proof = node("details", null, "action-details");
    proof.append(node("summary", match.detail));
    for (const span of spans) appendExcerpt(proof, span);
    source.append(proof);
    if (match.manual && unlink) button(source, "수동 연결 해제", unlink(match.factId));
    card.append(source);
  }
  return card;
}

export function mountResearch(stage, { workspace, onChanged = () => {}, onFact, onQuestion, onApplyPosting, onLinkRequirement, onUnlinkRequirement, selectedRequirementId }) {
  stage.replaceChildren();
  const layout = node("div", null, "research-workbench"); stage.append(layout);
  const status = node("p", "", "status-message research-status"); status.setAttribute("role", "status"); status.setAttribute("aria-live", "polite");
  function tell(text, error = false) { status.textContent = text; status.dataset.level = error ? "error" : "info"; }
  function save(patch) { setResearch(workspace, { ...(workspace.research ?? emptyResearch()), ...patch }); onChanged(); }
  function guard(action) { return async () => { try { await action(); } catch (error) { tell(error.message, true); } }; }

  const research = workspace.research ?? emptyResearch();
  const tabs = node("div", null, "research-tabs"); tabs.setAttribute("role", "tablist"); tabs.setAttribute("aria-label", "리서치 작업 영역");
  const viewHost = node("div", null, "research-view"); layout.append(tabs, status, viewHost);
  const views = [];
  function addTab(label, id, render) {
    const tab = node("button", label, "research-tab"); tab.type = "button"; tab.id = `${id}-tab`; tab.setAttribute("role", "tab"); tab.setAttribute("aria-controls", `${id}-view`); tab.setAttribute("aria-selected", "false"); tab.tabIndex = -1;
    const view = node("section", null, "research-tabpanel"); view.id = `${id}-view`; view.setAttribute("role", "tabpanel"); view.setAttribute("aria-labelledby", tab.id); view.hidden = true;
    tabs.append(tab); viewHost.append(view); views.push({ tab, view });
    tab.addEventListener("click", () => activate(tab));
    tab.addEventListener("keydown", event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault(); const index = views.findIndex(row => row.tab === tab);
      const next = event.key === "Home" ? 0 : event.key === "End" ? views.length - 1 : (index + (event.key === "ArrowRight" ? 1 : views.length - 1)) % views.length;
      activate(views[next].tab); views[next].tab.focus();
    });
    return render(view);
  }
  function activate(active) { for (const row of views) { const selected = row.tab === active; row.tab.setAttribute("aria-selected", String(selected)); row.tab.tabIndex = selected ? 0 : -1; row.view.hidden = !selected; } }

  const jdView = addTab("공고 분석", "research-jd", view => {
    const summary = node("section", null, "coverage-summary"); summary.setAttribute("aria-label", "필수 자격요건 근거 요약");
    const summaryTitle = node("h2", null, "coverage-role");
    const summaryLine = node("div", null, "coverage-line");
    const summaryLabel = node("strong", "", "coverage-label");
    summaryLabel.title = "자동으로 충족한 필수 자격요건의 비율입니다. 수동 연결은 검토용 근거에 표시합니다.";
    const progress = node("progress"); progress.setAttribute("aria-label", "필수 자격요건 충족률"); progress.max = 100;
    const summaryStats = node("div", null, "coverage-stats");
    const unknownCount = node("small", "", "coverage-unknown");
    const focusGap = node("button", "", "btn secondary coverage-gap");
    focusGap.type = "button";
    focusGap.setAttribute("aria-controls", "research-requirements");
    const write = node("button", "문항 작성으로", "btn secondary");
    write.type = "button";
    write.dataset.action = "to-writer";
    summaryLine.append(summaryLabel, progress, summaryStats, unknownCount, focusGap, write);
    summary.append(summaryTitle, summaryLine);
    view.append(summary);

    const sourceDetails = node("section", null, "jd-source research-section form-flow");
    const jdInput = field(sourceDetails, "채용 공고 원문", research.jdText ?? "", "textarea"); jdInput.rows = 8; jdInput.maxLength = 50000; jdInput.setAttribute("aria-describedby", "jd-source-help");
    const sourceHelp = node("p", "원문은 작업 파일에 저장됩니다. 여러 직무를 자동으로 구분하기 어렵다면 각 구간 앞에 ‘직무: 직무명’을 적으세요.", "metadata"); sourceHelp.id = "jd-source-help"; sourceDetails.append(sourceHelp);
    const sourceMeta = node("div", null, "job-posting-meta");
    const roleChoices = node("div", null, "form-flow");
    sourceDetails.append(sourceMeta, roleChoices);
    renderPostingMeta(sourceMeta, research.jobPosting);
    let roleIndex;
    const saveSource = button(sourceDetails, "공고 저장 · 요구사항 갱신", guard(async () => {
      if (await applyPosting(selectJobPostingRole(sourcePosting(), roleIndex))) {
        tell("공고를 저장하고 요구사항을 갱신했습니다.");
      }
    }), true);
    jdInput.addEventListener("input", updateRoleChoices);
    updateRoleChoices();

    function sourcePosting() {
      const { jdText, jobPosting } = workspace.research ?? {};
      if (jdInput.value === jdText && jobPosting) return { ...jobPosting, text: jdInput.value };
      return { text: jdInput.value, source: "", title: "", organization: "", deadline: "" };
    }

    function updateRoleChoices() {
      const posting = sourcePosting();
      const roles = jobPostingRoleOptions(posting);
      roleIndex = posting.roleScope?.selected;
      roleChoices.replaceChildren();
      saveSource.disabled = roles.length > 0 && roleIndex === undefined;
      if (!roles.length) return;
      addRoleChoice(roleChoices, roles, index => {
        roleIndex = index;
        saveSource.disabled = index === undefined;
      }, roleIndex);
      if (posting.roleScope) {
        const original = node("details", null, "action-details");
        original.append(node("summary", "공고 전체 보기"), node("p", posting.roleScope.rawText, "plain-output"));
        roleChoices.append(original);
      }
    }

    async function applyPosting(posting) {
      const prior = workspace.research?.jobPosting;
      const sameSource = prior?.source && prior.source === posting.source;
      if (onApplyPosting && (workspace.roleHistory || prior?.roleScope || posting.roleScope || sameSource)) {
        return onApplyPosting(posting);
      }
      const { text, ...metadata } = posting;
      const jobPosting = Object.values(metadata).some(Boolean) ? metadata : undefined;
      save({ jdText: text, jobPosting });
      jdInput.value = text;
      renderPostingMeta(sourceMeta, jobPosting);
      updateRoleChoices();
      renderRequirements();
      return true;
    }

    const importHost = jobImportPanel(async posting => {
      if (!await applyPosting(posting)) return false;
      selectTool(null);
      if (view.isConnected) toolEntries.at(-1).control.focus();
      tell("검토한 공고를 저장했습니다.");
      return true;
    }, () => Boolean(workspace.research?.jdText.trim()));
    const requirements = node("div", null, "requirement-matrix");
    const requirementColumn = node("section", null, "matrix-column");
    const requirementHeading = node("div", null, "matrix-heading");
    const requirementCount = node("h3");
    requirementHeading.append(requirementCount);
    const onlyGaps = check(requirementHeading, "보완할 요건만");
    requirementColumn.append(requirementHeading);
    const requirementList = node("ul", null, "matrix-requirements");
    requirementList.id = "research-requirements";
    onlyGaps.setAttribute("aria-controls", requirementList.id);
    requirementColumn.append(requirementList);
    const evidenceColumn = node("section", null, "matrix-column");
    const evidenceDetails = node("div", null, "matrix-evidence-details");
    evidenceDetails.id = "research-evidence";
    evidenceDetails.tabIndex = 0;
    evidenceDetails.setAttribute("role", "region");
    evidenceDetails.setAttribute("aria-labelledby", "selected-requirement");
    evidenceColumn.append(evidenceDetails);
    requirements.append(requirementColumn, evidenceColumn);
    const actionsHost = node("div", null, "research-actions");
    const questionsHost = node("div", null, "research-questions");
    const tools = node("div", null, "research-tools");
    const toolBody = node("div", null, "research-tool-body");
    const toolEntries = [
      { key: "source", label: "공고 원문 보기 · 수정", content: sourceDetails },
      { key: "actions", label: "보완 과제", content: actionsHost },
      { key: "questions", label: "공고 문항 가져오기", content: questionsHost },
      { key: "import", label: "공고 URL·HTML 가져오기", content: importHost },
    ];
    let openTool = null;
    function prioritizeAction() {
      const editing = openTool?.key === "source" || openTool?.key === "import";
      focusGap.className = editing ? "btn secondary coverage-gap" : "btn primary coverage-gap";
      write.hidden = editing || !focusGap.hidden || !workspace.research?.jdText.trim();
      write.className = "btn primary";
    }
    function selectTool(selected) {
      openTool = selected;
      prioritizeAction();
      toolBody.hidden = !selected;
      toolBody.scrollTop = 0;
      for (const entry of toolEntries) {
        entry.content.hidden = entry !== selected;
        entry.control.setAttribute("aria-expanded", String(entry === selected));
      }
    }
    for (const entry of toolEntries) {
      entry.content.id = `research-tool-${entry.key}`;
      entry.control = button(tools, entry.label, () => selectTool(openTool === entry ? null : entry));
      entry.control.className = "research-tool-button";
      entry.control.setAttribute("aria-controls", entry.content.id);
      toolBody.append(entry.content);
    }
    const postingNotes = node("div", null, "form-flow");
    summary.append(tools);
    view.append(toolBody, requirements, postingNotes);
    selectTool(research.jdText ? null : toolEntries[0]);

    function renderRequirements() {
      const jdText = workspace.research?.jdText ?? "";
      const currentParsed = parseJobDescription(jdText);
      const matches = matchRequirements(workspace, currentParsed.requirements);
      const initial = requirementListView(matches, selectedRequirementId, onlyGaps.checked);
      const { counts, percent, totalRequired, gapCount } = initial;
      unknownCount.hidden = initial.unclassified === 0;
      unknownCount.textContent = `구분 확인 ${initial.unclassified}개 · 충족률 제외`;
      focusGap.hidden = !initial.requiredGaps.length;
      prioritizeAction();
      focusGap.textContent = `필수 보완 ${initial.requiredGaps.length}개 보기`;
      focusGap.onclick = () => {
        const gaps = initial.requiredGaps;
        const current = gaps.findIndex(row => row.id === selectedRequirementId);
        const next = gaps[(current + 1) % gaps.length];
        if (next) focusRequirement(next);
      };
      const allEvidence = new Map();
      for (const row of matches) {
        for (const match of row.matches) {
          const key = evidenceKey(match);
          if (!allEvidence.has(key)) allEvidence.set(key, match);
        }
      }
      const scope = workspace.research?.jobPosting?.roleScope;
      summaryTitle.textContent = scope?.roles[scope.selected]?.title || workspace.role;
      summaryLabel.textContent = totalRequired ? `필수 자격요건 ${totalRequired}개 중 ${counts.covered}개 충족 · ${percent}%` :
        jdText.trim() ? "공고에서 필수 자격요건을 구분하지 못했습니다." : "공고 원문을 붙여넣거나 URL로 가져오면 사실 원장과 비교합니다.";
      progress.value = percent ?? 0;
      progress.hidden = !totalRequired;
      summaryStats.hidden = !totalRequired;
      summaryStats.replaceChildren();
      for (const [state, count] of Object.entries(counts)) {
        if (!count) continue;
        summaryStats.append(node("span", `${requirementLabels[state]} ${count}`, `requirement-status ${state}`));
      }
      requirementList.replaceChildren();
      requirements.hidden = !matches.length;
      const rows = [];
      for (const row of matches) {
        const item = node("li");
        const select = node("button", null, "matrix-requirement");
        select.type = "button";
        select.setAttribute("aria-controls", evidenceDetails.id);
        select.addEventListener("click", () => selectRequirement(row));
        const state = requirementStatus(row);
        const meta = node("span", null, "requirement-meta");
        meta.append(node("span", requirementLabel(row), "requirement-priority"));
        meta.append(node("span", requirementLabels[state], `requirement-status ${state}`));
        select.append(meta, node("span", row.text, "matrix-requirement-text"));
        item.append(select);
        requirementList.append(item);
        rows.push({ row, select, item });
      }

      function focusRequirement(row) {
        selectTool(null);
        selectRequirement(row);
        const target = rows.find(item => item.row === row).select;
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: "nearest" });
      }

      function selectRequirement(row) {
        selectedRequirementId = row?.id;
        for (const entry of rows) entry.select.setAttribute("aria-pressed", String(entry.row === row));
        evidenceDetails.replaceChildren();
        evidenceDetails.scrollTop = 0;
        if (!row) return;
        const selected = new Map(row.matches.map(match => [evidenceKey(match), match]));
        const detail = node("div", null, "matrix-requirement-detail");
        const heading = node("h3", row.text);
        heading.id = "selected-requirement";
        heading.setAttribute("aria-live", "polite");
        const state = requirementStatus(row);
        detail.append(heading, node("p", importanceReason(row), "matrix-importance"), node("p", row.reason, `matrix-reason ${state}`));
        reference(detail, row.span);
        if (row.status !== "covered" && onLinkRequirement) {
          button(detail, "사실 원장에서 직접 연결", guard(() => onLinkRequirement(row)));
        }
        evidenceDetails.append(detail);
        const groups = groupEvidenceQuotes(selected.values());
        evidenceDetails.append(node("h3", groups.length
          ? `연결 근거 · 발췌 ${groups.length}개 · 출처 ${selected.size}개`
          : "연결된 근거가 없습니다.", "matrix-evidence-heading"));
        const cards = node("div", null, "matrix-evidence-cards");
        const unlink = onUnlinkRequirement && (factId => guard(() => onUnlinkRequirement(row, factId)));
        for (const group of groups) cards.append(renderEvidenceCard(group, unlink));
        evidenceDetails.append(cards);
        if (selected.size < allEvidence.size) {
          const others = node("details", null, "matrix-other-evidence");
          others.append(node("summary", `다른 요구사항의 근거 ${allEvidence.size - selected.size}개`));
          others.addEventListener("toggle", () => {
            if (!others.open || others.childElementCount > 1) return;
            const list = node("div", null, "matrix-evidence-cards");
            const rest = [...allEvidence].filter(([key]) => !selected.has(key)).map(([, match]) => match);
            for (const group of groupEvidenceQuotes(rest)) list.append(renderEvidenceCard(group));
            others.append(list);
          });
          evidenceDetails.append(others);
        }
      }
      function showList(list) {
        onlyGaps.checked = list.gapsOnly;
        requirementCount.textContent = `공고 요건 ${list.visible.length}개`;
        for (const entry of rows) entry.item.hidden = list.gapsOnly && entry.row.status === "covered";
        selectRequirement(list.selected);
      }
      onlyGaps.parentElement.hidden = !gapCount;
      onlyGaps.onchange = () => showList(requirementListView(matches, selectedRequirementId, onlyGaps.checked));
      showList(initial);
      postingNotes.replaceChildren();
      for (const [label, items] of [["담당업무", currentParsed.duties], ["지원 안내", currentParsed.applicationGuidance]]) {
        if (!items.length) continue;
        const details = node("details", null, "action-details research-section");
        const list = node("ul");
        details.append(node("summary", `${label} ${items.length}건`), list);
        for (const row of items) {
          const item = node("li", row.text);
          reference(item, row.span);
          list.append(item);
        }
        postingNotes.append(details);
      }
      const inactive = workspace.research?.inactiveRequirementLinks ?? [];
      if (inactive.length) {
        const details = node("details", null, "action-details research-section");
        const list = node("ul");
        const facts = new Map(workspace.facts.map(fact => [fact.id, fact]));
        details.append(node("summary", `보관한 수동 근거 ${inactive.length}건`), list);
        for (const row of inactive) {
          const item = node("li", row.text);
          const fact = facts.get(row.factId);
          if (fact) item.append(node("p", `${fact.text} · ${fact.source}`, "metadata"));
          list.append(item);
        }
        postingNotes.append(details);
      }
      postingNotes.hidden = !postingNotes.childElementCount;
      actionsHost.replaceChildren();
      const actions = prioritizedActions(matches);
      if (actions.length) {
        const area = panel(actionsHost, "먼저 보완할 일");
        const byId = new Map(matches.map(row => [row.id, row]));
        for (const action of actions) {
          const row = node("article", null, "action-card");
          row.append(node("h3", `${action.priority}. ${action.text}`), node("p", action.action), node("p", action.reason, "metadata"));
          reference(row, action.span);
          button(row, "해당 요건과 근거 보기", () => focusRequirement(byId.get(action.requirementId)));
          area.append(row);
        }
      }
      else actionsHost.append(node("p", "등록된 보완 과제가 없습니다.", "empty-message"));
      toolEntries[1].control.textContent = `보완 과제 ${actions.length}`;

      questionsHost.replaceChildren();
      const questions = panel(questionsHost, "공고 문항 가져오기", "가져온 문항과 분량은 추가 전에 원문에서 확인하세요.");
      if (!currentParsed.questions.length) questions.append(node("p", "추출된 작성 문항이 없습니다.", "empty-message"));
      for (const candidate of currentParsed.questions) {
        const row = node("article", null, "evidence-preview"); row.append(node("h3", candidate.title));
        row.append(node("p", `${candidate.inferredCharLimit ? "문자 제한 미명시 (임시 50,000자)" : `${candidate.limit}자`}${candidate.rule.maxBytes ? ` · ${candidate.rule.maxBytes}바이트` : ""}${candidate.rule.maxLines ? ` · ${candidate.rule.maxLines}줄` : ""}${candidate.rule.includeSpaces === false ? " · 공백 제외" : candidate.rule.includeSpaces ? " · 공백 포함" : ""}`, "metadata")); reference(row, candidate.span);
        const exists = activeQuestions(workspace).some(q => q.title === candidate.title);
        const add = button(row, exists ? "이미 추가한 문항" : "이 문항 추가", guard(() => {
          const question = addQuestion(workspace, { title: candidate.title, limit: candidate.limit, rule: candidate.rule, inferredCharLimit: candidate.inferredCharLimit }); onChanged(); add.disabled = true; add.textContent = "추가 완료"; onQuestion?.(question); tell("문항을 추가했습니다.");
        })); add.disabled = exists; questions.append(row);
      }
    }
    renderRequirements();
    return { renderRequirements };
  });

  addTab("포트폴리오", "research-portfolio", view => {
    const portfolio = panel(view, "포트폴리오 자료", "파일과 붙여넣은 글에서 사실 후보를 찾습니다. 가져온 문장은 미확인 상태이며 사실 원장에서 역할과 출처를 검토하세요.");
    const filename = field(portfolio, "출처 이름 또는 파일 경로", research.portfolio?.filename ?? "붙여넣은 포트폴리오"); filename.maxLength = 500;
    const portfolioText = field(portfolio, "포트폴리오 텍스트 붙여넣기", research.portfolio?.kind === "text" ? research.portfolio.pages.map(p => p.text).join("\n") : "", "textarea"); portfolioText.maxLength = 100000;
    const candidatesArea = node("div", null, "form-flow");
    function showPortfolio() {
      candidatesArea.replaceChildren(); const data = workspace.research?.portfolio; if (!data) { candidatesArea.append(node("p", "아직 가져온 포트폴리오 자료가 없습니다.", "empty-message")); return; }
      const candidates = portfolioCandidates(data); const choices = [];
      candidatesArea.append(node("h3", `${data.filename} · ${data.pages.length}쪽 · 후보 ${candidates.length}개`));
      for (const candidate of candidates) { const item = node("div", null, "evidence-preview"); const input = check(item, candidate.text); choices.push({ input, candidate }); reference(item, candidate.span); candidatesArea.append(item); }
      if (candidates.length) button(candidatesArea, "선택한 후보를 사실 원장에 추가", guard(() => {
        const selected = choices.filter(row => row.input.checked); if (!selected.length) throw new Error("가져올 후보를 선택하세요."); let count = 0;
        for (const { input, candidate } of selected) { const source = `${data.filename} · ${candidate.span.page}쪽 · 문자 ${candidate.span.start}–${candidate.span.end}`.slice(0, 500); if (!workspace.facts.some(f => f.text === candidate.text && f.source === source)) { const fact = addFact(workspace, { text: candidate.text, source }); count++; onFact?.(fact); } input.checked = false; }
        onChanged(); jdView.renderRequirements(); tell(`${count}개 후보를 미확인 사실로 추가했습니다. 사실 원장에서 검토하세요.`);
      }), true);
    }
    button(portfolio, "붙여넣은 텍스트 미리보기", guard(() => { if (!portfolioText.value.trim()) throw new Error("포트폴리오 텍스트를 입력하세요."); save({ portfolio: { filename: filename.value.trim() || "붙여넣은 포트폴리오", kind: "text", pages: [{ page: 1, text: portfolioText.value }] } }); showPortfolio(); jdView.renderRequirements(); tell("텍스트를 저장했습니다. 후보의 출처 범위를 확인하세요."); }));
    const file = field(portfolio, "파일 선택 (PDF, MD, TXT, DOCX, HWPX)", "", "file"); file.accept = ".pdf,.md,.txt,.docx,.hwpx";
    const fallback = node("div", null, "temporary-file-notice"); fallback.hidden = true;
    fallback.append(node("p", "이 PDF는 Windows Xpdf 추출을 위해 로컬 임시 파일이 필요합니다. 동의하면 서버가 임시 파일을 생성하고 처리 후 삭제를 시도합니다."));
    const consent = check(fallback, "이 PDF의 로컬 임시 파일 생성을 허용합니다"); let pendingFile = null;
    async function extract(allowTemporaryFile = false) {
      const chosen = allowTemporaryFile ? pendingFile : file.files?.[0]; if (!chosen) throw new Error("파일을 선택하세요.");
      if (chosen.size > 5 * 1024 * 1024) throw new Error("파일 크기는 최대 5MiB입니다.");
      tell("파일을 추출하고 있습니다.");
      try {
        const result = await post("/api/extract", { filename: chosen.name, contentBase64: await base64File(chosen), ...(allowTemporaryFile ? { allowTemporaryFile: true } : {}) });
        save({ portfolio: { filename: chosen.name, kind: result.kind, pages: result.pages } }); pendingFile = null; fallback.hidden = true; consent.checked = false; showPortfolio(); jdView.renderRequirements(); tell(result.warning || "추출했습니다. 후보와 원문 범위를 확인하세요.");
      } catch (error) { if (error.code === "temporary_file_required" && !allowTemporaryFile) { pendingFile = chosen; fallback.hidden = false; consent.checked = false; tell("아래 임시 파일 안내를 확인한 뒤 다시 추출할 수 있습니다."); } else throw error; }
    }
    button(portfolio, "선택 파일 추출 · 미리보기", guard(() => { fallback.hidden = true; consent.checked = false; return extract(); }));
    button(fallback, "동의한 임시 파일 방식으로 다시 추출", guard(() => { if (!consent.checked) throw new Error("임시 파일 생성 안내에 동의해야 합니다."); return extract(true); }));
    portfolio.append(fallback, candidatesArea); showPortfolio();
  });

  addTab("회사 자료", "research-company", view => {
    const official = panel(view, "회사 공식 자료", "회사 또는 채용처가 공개한 원문을 직접 등록합니다. URL과 발췌의 진위는 자동 검증되지 않습니다.");
    const officialLabel = field(official, "자료 이름 (예: 공식 채용 페이지)"); officialLabel.maxLength = 200;
    const officialUrl = field(official, "공식 원문 URL", "", "url");
    const officialText = field(official, "직접 확인한 원문 발췌", "", "textarea"); officialText.maxLength = 50000;
    const sources = node("div", null, "form-flow");
    function renderSources() { sources.replaceChildren(); for (const [index, source] of (workspace.research?.officialSources ?? []).entries()) { const item = node("article", null, "evidence-preview"); item.append(node("h3", source.label)); safeLink(item, source.url, source.url); item.append(node("p", source.text, "plain-output")); button(item, "이 자료 삭제", guard(() => { save({ officialSources: workspace.research.officialSources.filter((_, i) => i !== index) }); renderSources(); })); sources.append(item); } if (!sources.childNodes.length) sources.append(node("p", "등록된 회사 자료가 없습니다.", "empty-message")); }
    button(official, "공식 자료 등록", guard(() => { if (!officialLabel.value.trim() || !officialText.value.trim()) throw new Error("자료 이름과 원문을 입력하세요."); if (!officialUrl.value.trim()) throw new Error("원문 URL을 입력하세요."); save({ officialSources: [...(workspace.research?.officialSources ?? []), { label: officialLabel.value.trim(), url: officialUrl.value.trim(), text: officialText.value }] }); officialLabel.value = officialUrl.value = officialText.value = ""; renderSources(); tell("출처와 발췌문을 저장했습니다."); })); official.append(sources); renderSources();

    const github = panel(view, "GitHub 공개 저장소", "공개 저장소에서 관측한 파일·언어 신호를 확인합니다. 이는 저장소의 관측값이며 개인의 기여나 능력을 증명하지 않습니다.");
    const githubUrl = field(github, "GitHub 공개 저장소 URL", research.github?.url ?? "", "url");
    const githubResult = node("div", null, "form-flow");
    function showGithub() {
      githubResult.replaceChildren(); const value = workspace.research?.github; if (!value) { githubResult.append(node("p", "조회한 저장소 자료가 없습니다.", "empty-message")); return; }
      githubResult.append(node("p", `조회 ${value.retrievedAt} · 커밋 ${value.sha?.slice(0, 12) ?? "미확인"} · 주 언어 ${value.language ?? "미확인"} · 최근 push ${value.pushedAt ?? "미확인"}`, "metadata")); safeLink(githubResult, "저장소 열기", value.url);
      for (const row of value.checks) { const item = node("article", null, "source-observation"); const statusText = ({ present: "확인됨", missing: "찾지 못함", unknown: "미확인" })[row.status] ?? "미확인"; item.append(node("span", statusText, `source-state ${row.status}`), node("strong", row.label)); if (row.path && row.url) safeLink(item, `경로 보기 · ${row.path}`, row.url); else if (row.path) item.append(node("p", `경로 · ${row.path}`, "metadata")); githubResult.append(item); }
    }
    button(github, "공개 저장소 신호 조회", guard(async () => { const value = await post("/api/github", { url: githubUrl.value.trim() }); save({ github: { url: value.url, sha: value.sha ?? null, language: value.language ?? null, pushedAt: value.pushedAt ?? null, retrievedAt: value.retrievedAt, checks: value.checks.map(row => ({ label: row.label, status: row.status, path: row.path ?? null, url: row.url ?? null })) } }); showGithub(); tell("공개 저장소 관측값을 저장했습니다."); })); github.append(githubResult); showGithub();

    const dart = panel(view, "DART 기업 공시", "OpenDART 기업개황은 회사 정보입니다. 지원자의 경험·성과에 대한 근거로 사용하지 않습니다. API 키는 요청에만 쓰고 저장하지 않습니다.");
    const corpCode = field(dart, "DART 고유번호 (8자리)", research.dart?.corpCode ?? ""); corpCode.inputMode = "numeric"; corpCode.maxLength = 8;
    const dartKey = field(dart, "DART API 키", "", "password"); dartKey.autocomplete = "off";
    safeLink(dart, "OpenDART 공식 사이트", "https://opendart.fss.or.kr/");
    const dartResult = node("div", null, "form-flow");
    function showDart() {
      dartResult.replaceChildren();
      const value = workspace.research?.dart;
      if (!value) { dartResult.append(node("p", "조회한 DART 자료가 없습니다.", "empty-message")); return; }
      safeLink(dartResult, `${value.source} · 자료 제공처`, value.url);
      dartResult.append(node("p", `고유번호 ${value.corpCode} · 조회 시각 ${value.retrievedAt}`, "metadata"));
      for (const row of value.fields) dartResult.append(node("p", `${row.label} · ${row.text}`, "plain-output"));
    }
    button(dart, "DART 공시 조회", guard(async () => { const key = dartKey.value.trim(); dartKey.value = ""; if (!key) throw new Error("DART API 키를 입력하세요."); const value = await post("/api/dart", { corpCode: corpCode.value.trim() }, { "X-DART-API-Key": key }); save({ dart: { source: value.source, url: value.url, corpCode: value.corpCode, retrievedAt: value.retrievedAt, fields: value.fields.map(row => ({ label: row.label, text: row.text })) } }); showDart(); tell("DART 기업 자료를 저장했습니다. API 키 입력값은 비웠습니다."); })); dart.append(dartResult); showDart();
  });

  activate(views[0].tab);
}
