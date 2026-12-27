import { countText } from "./analysis.js";
import { emptyResearch, parseJobDescription, validateResearch } from "./research.js";
import { normalizeResumeProfile } from "./resume.js";
import { normalizeApplicationState } from "./application.js";
import { activeQuestions, postingScope, questionRoleIndex, questionsInScope, samePosting } from "./role-scope.js";

export { activeQuestions, unclassifiedQuestions } from "./role-scope.js";

const FORMAT = "careerproof-workspace";
const VERSION = 1;
const EXTENDED_VERSION = 2;
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_FACTS = 500;
const MAX_QUESTIONS = 100;
const MAX_REVISIONS = 500;
const MAX_TEXT = 50000;
const KINDS = new Set(["resume_form", "self_intro", "career_desc", "portfolio"]);
const RULE_VALUES = {
  byteEncoding: ["utf-8", "cp949"],
  charUnit: ["grapheme", "utf16"],
  newline: ["count_1", "count_2", "strip"],
  emojiPolicy: ["count_1", "count_2", "forbid", "native"],
  normalize: ["none", "NFC"],
};
const encoder = new TextEncoder();
const rolePlans = new WeakMap();
const beforeSubmission = new Set(["planned", "draft"]);

function fail(message, code = "invalid_input") {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function object(value, fields) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail("항목의 형식을 확인해 주세요.");
  }
  if (fields && Object.keys(value).some(key => !fields.includes(key))) {
    fail("현재 버전에서 읽을 수 없는 필드가 있습니다.");
  }
}

function string(value, max, label, allowBlank = false) {
  if (typeof value !== "string" || value.length > max || (!allowBlank && !value.trim())) {
    fail(`${label} 입력값을 확인해 주세요. 최대 ${max}자입니다.`);
  }
  return value;
}

function array(value, max) {
  if (!Array.isArray(value) || value.length > max) fail("항목 수 또는 목록 형식을 확인해 주세요.");
  return value;
}

function id(value) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9][\w-]{0,79}$/.test(value)) {
    fail("항목 식별자 형식이 잘못되었습니다.");
  }
  return value;
}

function find(items, itemId) {
  const item = items.find(row => row.id === itemId);
  if (!item) fail("선택한 항목을 찾을 수 없습니다.", "not_found");
  return item;
}

function uniqueIds(items) {
  const ids = items.map(item => id(item?.id));
  if (ids.length !== new Set(ids).size) fail("중복된 식별자가 있습니다.");
}

function serialize(workspace) {
  const json = JSON.stringify(workspace, null, 2);
  if (encoder.encode(json).length > MAX_BYTES) fail("작업 파일은 최대 8MiB까지 지원합니다.", "too_large");
  return json;
}

function requiresExtendedVersion(workspace) {
  return Boolean((Array.isArray(workspace.roleHistory) && workspace.roleHistory.some(version => version?.questionLinks !== undefined)) ||
    workspace.research?.inactiveRequirementLinks !== undefined || workspace.application?.completedActions !== undefined ||
    workspace.application?.tracker !== undefined);
}

function withWorkspaceVersion(workspace) {
  return workspace.version === VERSION && requiresExtendedVersion(workspace) ?
    { ...workspace, version: EXTENDED_VERSION } : workspace;
}

function checkedRule(limit, rule) {
  if (!Number.isSafeInteger(limit) || limit <= 0) fail("문자 제한은 양의 정수여야 합니다.");
  object(rule, ["maxChars", "maxBytes", "maxLines", "includeSpaces", ...Object.keys(RULE_VALUES)]);
  if (Object.hasOwn(rule, "maxChars") && rule.maxChars !== limit) fail("문항과 규칙의 문자 제한이 다릅니다.");
  for (const key of ["maxBytes", "maxLines"]) {
    if (rule[key] != null && (!Number.isSafeInteger(rule[key]) || rule[key] <= 0)) {
      fail("바이트와 줄 제한은 양의 정수여야 합니다.");
    }
  }
  if (Object.hasOwn(rule, "includeSpaces") && typeof rule.includeSpaces !== "boolean") fail("공백 포함 규칙을 확인해 주세요.");
  for (const [key, values] of Object.entries(RULE_VALUES)) {
    if (Object.hasOwn(rule, key) && !values.includes(rule[key])) fail("지원하지 않는 글자 수 규칙입니다.");
  }
  return { ...rule, maxChars: limit };
}

export function createWorkspace({ company, role }) {
  return {
    format: FORMAT, version: VERSION,
    company: string(company, 200, "회사명").trim(),
    role: string(role, 200, "직무").trim(),
    facts: [], questions: [],
  };
}

const FACT_DETAILS = {
  quantity: [120, "수치 근거"], category: [60, "분류"], period: [120, "기간"], project: [200, "연결 프로젝트"],
};
const FACT_FIELDS = ["id", "text", "source", "verified", "technologies", ...Object.keys(FACT_DETAILS)];

function factDetails(input) {
  const details = {};
  for (const [key, [limit, label]] of Object.entries(FACT_DETAILS)) {
    if (input[key] === undefined) continue;
    const value = string(input[key], limit, label, true).trim();
    if (value) details[key] = value;
  }
  if (input.technologies !== undefined) {
    const technologies = array(input.technologies, 30).map(value => string(value, 60, "기술").trim());
    if (technologies.length) details.technologies = [...new Set(technologies)];
  }
  return details;
}

function makeFact(input, factId = crypto.randomUUID()) {
  const { text, source } = input;
  return {
    id: factId,
    text: string(text, 4000, "사실").trim(),
    source: string(source, 500, "출처").trim(),
    verified: false,
    ...factDetails(input),
  };
}

function appendFacts(workspace, added) {
  if (workspace.facts.length + added.length > MAX_FACTS) fail("사실은 프로젝트당 최대 500개입니다.");
  serialize({ ...workspace, facts: [...workspace.facts, ...added] });
  workspace.facts.push(...added);
}

export function addFact(workspace, input) {
  return addFacts(workspace, [input])[0];
}

export function addFacts(workspace, inputs) {
  const added = array(inputs, MAX_FACTS).map(input => makeFact(input));
  appendFacts(workspace, added);
  return added;
}

const factIdentity = ({ text, source }) => JSON.stringify([text, source]);

export function copyFacts(workspace, fromWorkspace, factIds) {
  const known = new Set(workspace.facts.map(factIdentity));
  const added = [];
  for (const factId of new Set(array(factIds, MAX_FACTS))) {
    const original = find(fromWorkspace.facts, factId);
    const copy = makeFact(original);
    const key = factIdentity(copy);
    if (known.has(key)) continue;
    known.add(key);
    copy.verified = original.verified;
    added.push(copy);
  }
  appendFacts(workspace, added);
  return added;
}

export function updateFact(workspace, factId, changes) {
  const fact = find(workspace.facts, factId);
  const next = makeFact({ ...fact, ...changes }, factId);
  const evidenceChanged = ["text", "source", "quantity"].some(key => next[key] !== fact[key]);
  const linked = workspace.research?.requirementLinks?.some(link => link.factId === factId) ||
    workspace.research?.inactiveRequirementLinks?.some(link => link.factId === factId) ||
    workspace.roleHistory?.some(version => version.savedLinks.some(row => row.links.some(link => link.factId === factId))) ||
    workspace.questions.some(question => question.revisions.some(revision => revision.factIds.includes(factId)));
  if (evidenceChanged && linked) {
    return addFact(workspace, next);
  }
  next.verified = fact.verified && !evidenceChanged;
  const facts = workspace.facts.map(item => item === fact ? next : item);
  serialize({ ...workspace, facts });
  workspace.facts = facts;
  return next;
}

export function confirmFact(workspace, factId) {
  const fact = find(workspace.facts, factId);
  fact.verified = true;
  return fact;
}

// JSON Pointers refer to the selected file. URLs and contact fields are never resolved.
const RESUME_FIELDS = {
  work: { labels: ["name", "position", "startDate", "endDate"], fields: ["summary"], lists: ["highlights"] },
  projects: { labels: ["name", "startDate", "endDate"], fields: ["summary", "description"], lists: ["highlights", "keywords"] },
  skills: { labels: ["name", "level"], fields: [], lists: ["keywords"] },
  education: { labels: ["institution", "area", "studyType", "startDate", "endDate"], fields: ["score"], lists: ["courses"] },
  certificates: { labels: ["name", "issuer", "date"], fields: [], lists: [] },
};

export function importResume(workspace, resume) {
  object(resume);
  if (Object.hasOwn(resume, "format")) fail("이 파일은 JSON Resume 형식이 아닙니다.");
  const known = new Set(workspace.facts.map(factIdentity));
  const added = [];
  let seen = 0;
  function collect(value, source) {
    if (value == null || value === "") return;
    const text = string(value, 4000, "가져올 사실", true).trim();
    if (!text) return;
    seen++;
    const identity = factIdentity({ text, source });
    if (!known.has(identity)) {
      if (workspace.facts.length + added.length === MAX_FACTS) fail("사실은 프로젝트당 최대 500개입니다.");
      known.add(identity);
      added.push(makeFact({ text, source }));
    }
  }
  for (const [section, mapping] of Object.entries(RESUME_FIELDS)) {
    if (!Object.hasOwn(resume, section)) continue;
    for (const [i, row] of array(resume[section], MAX_FACTS).entries()) {
      object(row);
      const pointer = `/${section}/${i}`;
      const labels = mapping.labels.filter(key => row[key] != null)
        .map(key => string(row[key], 4000, key, true).trim()).filter(Boolean);
      collect(labels.join(" · "), pointer);
      for (const key of mapping.fields) collect(row[key], `${pointer}/${key}`);
      for (const key of mapping.lists) {
        if (!Object.hasOwn(row, key)) continue;
        array(row[key], MAX_FACTS).forEach((value, j) => collect(value, `${pointer}/${key}/${j}`));
      }
    }
  }
  if (!seen) fail("가져올 경력·프로젝트·기술·학력·자격 항목이 없습니다.");
  appendFacts(workspace, added);
  return added;
}

function makeQuestion({ title, limit, kind = "self_intro", rule = {}, inferredCharLimit }, roleScope) {
  if (!KINDS.has(kind)) fail("문서 유형을 확인해 주세요.");
  if (inferredCharLimit !== undefined && typeof inferredCharLimit !== "boolean") fail("문자 제한의 확인 상태가 잘못되었습니다.");
  return {
    id: crypto.randomUUID(), title: string(title, 1000, "문항").trim(), kind, limit,
    ...(inferredCharLimit === undefined ? {} : { inferredCharLimit }),
    rule: checkedRule(limit, rule), revisions: [], headRevisionId: null, approvedRevisionId: null,
    ...(roleScope ? { roleScope } : {}),
  };
}

export function addQuestion(workspace, input) {
  if (workspace.questions.length >= MAX_QUESTIONS) fail("문항은 프로젝트당 최대 100개입니다.");
  const scope = postingScope(workspace.research, workspace.role, Boolean(workspace.roleHistory));
  const history = scope ? [...(workspace.roleHistory ?? [])] : undefined;
  const version = scope && ensurePostingVersion(history, scope);
  const question = makeQuestion(input, version ? { postingId: version.id, roleIndex: scope.roleIndex } : undefined);
  const next = { ...workspace, questions: [...workspace.questions, question] };
  if (history) {
    next.roleHistory = history;
    if (!submissionExists(workspace)) next.role = scope.titles[scope.roleIndex];
    validateRoleHistory(next);
  }
  serialize(next);
  Object.assign(workspace, next);
  return question;
}

function linkedFacts(workspace, factIds) {
  array(factIds, MAX_FACTS);
  if (new Set(factIds).size !== factIds.length) fail("같은 사실을 두 번 연결할 수 없습니다.");
  return factIds.map(factId => {
    const fact = find(workspace.facts, id(factId));
    if (!fact.verified) fail("확인한 사실만 본문에 연결할 수 있습니다.", "unverified_fact");
    return fact;
  });
}

export function saveRevision(workspace, questionId, { text, factIds, baseRevisionId }) {
  const question = find(workspace.questions, questionId);
  if (question.headRevisionId !== baseRevisionId) fail("편집 기준이 변경되었습니다. 최신 답변을 확인해 주세요.", "stale_revision");
  string(text, MAX_TEXT, "본문", true);
  linkedFacts(workspace, factIds);
  const previous = question.revisions.at(-1);
  if (previous && previous.text === text && JSON.stringify(previous.factIds) === JSON.stringify(factIds)) return previous;
  if (question.revisions.length >= MAX_REVISIONS) fail("문항당 리비전은 최대 500개입니다.");
  const revision = { id: crypto.randomUUID(), parentId: baseRevisionId, text, factIds: [...factIds], createdAt: new Date().toISOString() };
  const next = { ...question, headRevisionId: revision.id, revisions: [...question.revisions, revision] };
  serialize({ ...workspace, questions: workspace.questions.map(item => item === question ? next : item) });
  question.revisions.push(revision);
  question.headRevisionId = revision.id;
  return revision;
}

function validateExternalReview(review, fields) {
  object(review, fields);
  string(review.provider, 80, "평가 도구");
  if (review.kind !== undefined && review.kind !== "ai_detection") fail("외부 평가 종류를 확인해 주세요.");
  if (!Number.isInteger(review.score) || review.score < 0 || review.score > 100) fail("외부 점수를 확인해 주세요.");
  if (review.paragraphScores !== undefined && array(review.paragraphScores, 200).some(score => !Number.isInteger(score) || score < 0 || score > 100)) fail("문단 점수를 확인해 주세요.");
  const timestamp = new Date(review.createdAt);
  if (!Number.isFinite(timestamp.getTime()) || timestamp.toISOString() !== review.createdAt) fail("외부 평가 시각을 확인해 주세요.");
}

function validateExternalReviews(workspace) {
  if (workspace.externalReviews === undefined) return;
  const counts = new Map();
  for (const review of array(workspace.externalReviews, 50000)) {
    validateExternalReview(review, ["questionId", "revisionId", "provider", "score", "paragraphScores", "createdAt", "kind"]);
    id(review.questionId); id(review.revisionId);
    const question = find(workspace.questions, review.questionId);
    find(question.revisions, review.revisionId);
    const count = (counts.get(review.revisionId) ?? 0) + 1;
    if (count > 100) fail("리비전당 외부 평가는 최대 100개입니다.");
    counts.set(review.revisionId, count);
  }
}

export function recordExternalReview(workspace, questionId, revisionId, review) {
  const question = find(workspace.questions, questionId);
  find(question.revisions, revisionId);
  object(review, ["provider", "score", "paragraphScores", "kind"]);
  const entry = { questionId, revisionId, provider: typeof review.provider === "string" ? review.provider.trim() : review.provider,
    score: review.score, paragraphScores: review.paragraphScores === undefined ? [] : structuredClone(review.paragraphScores), createdAt: new Date().toISOString(),
    ...(review.kind === undefined ? {} : { kind: review.kind }) };
  // Notes belong to the workspace, never to immutable revision snapshots.
  const externalReviews = [...(workspace.externalReviews ?? []), entry];
  const next = { ...workspace, externalReviews };
  validateExternalReviews(next);
  serialize(next);
  workspace.externalReviews = externalReviews;
  return entry;
}

// Numeric claims are compared with their units. Human review covers authorship,
// causality, and free-form claims that cannot be inferred from number matching.
const claimPattern = /(?:C\+\+|C#|\.NET|Python|React|Java|CUDA|Windows)\s*v?\d+(?:\.\d+)*|[−+-]?\d+(?:,\d{3})*(?:\.\d+)?(?:[ \t]*(?:%p|%|퍼센트포인트|퍼센트|시간|개월|분기|주일|밀리초|(?:천|만|억|조)(?:[ \t]*(?:개사|달러|유로|원|명|개|건|회|배))?|개사|달러|유로|회|건|명|배|개|대|초|분|일|주|달|월|년|원|점|[a-zA-Zµμ]+))?/gu;
const normalizeClaim = token => token.replace(/[\s,]/gu, "").replace("−", "-");

export function unsupportedNumericClaim(text, facts) {
  return numericClaimChecker(facts)(text);
}

// The editor checks many sentences against the same linked facts.
export function numericClaimChecker(facts) {
  const supported = new Set(facts.flatMap(fact => [...fact.text.normalize("NFKC").matchAll(claimPattern)].map(match => normalizeClaim(match[0]))));
  return text => firstUnsupportedClaim(text, supported);
}

function firstUnsupportedClaim(text, supported) {
  const normalized = text.normalize("NFKC");
  const match = [...normalized.matchAll(claimPattern)].find(value => !supported.has(normalizeClaim(value[0])));
  if (!match) return null;
  let start = match.index;
  let end = start + match[0].length;
  if (normalized !== text) {
    // Project normalized match offsets back to whole graphemes in the answer.
    let cursor = 0;
    const offsets = [];
    for (const { segment, index } of new Intl.Segmenter("ko").segment(text)) {
      const next = cursor + segment.normalize("NFKC").length;
      offsets.push({ cursor, next, index, end: index + segment.length });
      cursor = next;
    }
    start = offsets.find(part => part.next > start)?.index;
    end = offsets.find(part => part.next >= end)?.end;
  }
  return { token: normalizeClaim(match[0]), start, end };
}

export function checkApproval(workspace, question, revision) {
  if (!revision.text.trim()) fail("답변을 입력한 후 확정해 주세요.", "empty_answer");
  const { violations } = countText(revision.text, question.rule);
  if (violations.length) fail(violations.join(" "), "count_limit");
  const facts = linkedFacts(workspace, revision.factIds);
  if (!facts.length) fail("본문을 뒷받침하는 확인된 사실을 연결해 주세요.", "missing_evidence");
  const unsupported = unsupportedNumericClaim(revision.text, facts);
  if (unsupported) fail(`연결한 사실에서 수치·단위 ‘${unsupported.token}’를 확인할 수 없습니다.`, "unsupported_number");
}

export function approveRevision(workspace, questionId, revisionId) {
  const question = find(workspace.questions, questionId);
  const revision = find(question.revisions, revisionId);
  checkApproval(workspace, question, revision);
  // A change from null to a UUID also counts towards the backup size limit.
  const next = { ...question, approvedRevisionId: revision.id };
  serialize({ ...workspace, questions: workspace.questions.map(item => item === question ? next : item) });
  question.approvedRevisionId = revision.id;
  return revision;
}

export function backupWorkspace(workspace) {
  const research = workspace.research === undefined ? undefined : validateResearch(workspace.research);
  const next = withWorkspaceVersion(research === undefined ? workspace : { ...workspace, research });
  if (next.resume !== undefined) normalizeResumeProfile(next.resume);
  if (next.application !== undefined) normalizeApplicationState(next.application);
  validateRoleHistory(next);
  validateExternalReviews(next);
  return serialize(next);
}

export function setResumeProfile(workspace, input) {
  const resume = normalizeResumeProfile(input);
  serialize({ ...workspace, resume });
  workspace.resume = resume;
  return resume;
}

export function setApplicationState(workspace, input) {
  const application = normalizeApplicationState(input);
  const archived = workspace.application?.snapshots ?? [];
  const postings = Object.entries(workspace.application?.postings ?? {});
  if (archived.some((snapshot, index) => JSON.stringify(snapshot) !== JSON.stringify(application.snapshots[index])) ||
    postings.some(([key, posting]) => JSON.stringify(posting) !== JSON.stringify(application.postings?.[key]))) {
    fail("저장된 제출본 기록은 변경할 수 없습니다.");
  }
  const next = withWorkspaceVersion({ ...workspace, application });
  serialize(next);
  workspace.application = application;
  workspace.version = next.version;
  return application;
}

export function setResearch(workspace, input) {
  const research = validateResearch(input);
  const next = withWorkspaceVersion({ ...workspace, research });
  serialize(next);
  workspace.research = research;
  workspace.version = next.version;
  return research;
}

function ensurePostingVersion(history, scope) {
  const previous = history.find(item => samePosting(item, scope));
  if (previous) return previous;
  const { source, rawText, titles } = scope;
  const version = { id: crypto.randomUUID(), source, rawText, titles, savedLinks: [] };
  history.push(version);
  return version;
}

function sameQuestion(left, right) {
  if (left.title.trim() !== right.title.trim() || (left.kind ?? "self_intro") !== (right.kind ?? "self_intro") || left.limit !== right.limit) return false;
  const keys = new Set([...Object.keys(left.rule ?? {}), ...Object.keys(right.rule ?? {})]);
  keys.delete("maxChars");
  return [...keys].every(key => left.rule?.[key] === right.rule?.[key]);
}

function sameQuestionForRefresh(left, right) {
  return sameQuestion(left, right) && left.inferredCharLimit === right.inferredCharLimit;
}

function uniqueMatch(items, predicate) {
  let found;
  for (const item of items) {
    if (!predicate(item)) continue;
    if (found !== undefined) return undefined;
    found = item;
  }
  return found;
}

function postingParts(research, includeDuplicates = false) {
  const scope = research?.jobPosting?.roleScope;
  const parse = text => parseJobDescription(text, "jd", { includeDuplicates });
  return {
    common: parse(scope?.commonText ?? ""),
    active: parse(scope?.roles[scope.selected].text ?? research?.jdText ?? ""),
  };
}

function postingQuestions(research) {
  const { common, active } = postingParts(research);
  return { common: common.questions, active: active.questions.filter(question =>
    !common.questions.some(shared => sameQuestion(question, shared))) };
}

function roleTitle(title) {
  return title.trim().normalize("NFC");
}

function sameSelectedRole(workspace, before, next) {
  if (!before || !next) return !before && !next;
  const title = roleTitle(workspace.role);
  return [before, next].every(scope => roleTitle(scope.titles[scope.roleIndex]) === title &&
    uniqueMatch(scope.titles, name => roleTitle(name) === title) !== undefined);
}

function deadlineDetails(posting) {
  const timing = posting?.deadlineTime;
  return { deadline: posting?.deadline ?? "",
    ...(timing ? { deadlineTime: { time: timing.time, offset: timing.offset } } : {}) };
}

function postingRequirements(research, includeDuplicates = false) {
  const parts = postingParts(research, includeDuplicates);
  return Object.entries(parts).flatMap(([scope, part]) => part.requirements.map(({ text, priority, importance }) =>
    ({ text, priority, scope, ...(importance.level !== priority ? { importance } : {}) })));
}

function sameRequirement(left, right) {
  return left.text === right.text && left.priority === right.priority;
}

function retainedPostingLinks(workspace, afterResearch) {
  const previous = postingRequirements(workspace.research, true);
  const next = postingRequirements(afterResearch, true);
  const verifiedIds = new Set(workspace.facts.filter(fact => fact.verified).map(fact => fact.id));
  return (workspace.research?.requirementLinks ?? []).filter(link => {
    if (!verifiedIds.has(link.factId)) return false;
    const before = uniqueMatch(previous, row => sameRequirement(link, row));
    const after = uniqueMatch(next, row => sameRequirement(link, row));
    return before && after && before.scope === after.scope;
  });
}

function carriedQuestionLinks(workspace, research, currentVersion, roleIndex) {
  if (!currentVersion) return [];
  const before = postingParts(workspace.research, true);
  const after = postingParts(research, true);
  const active = activeQuestions(workspace);
  const links = [];
  for (const [section, index] of [["common", null], ["active", roleIndex]]) {
    const existing = active.filter(question => (questionRoleIndex(question, currentVersion) === null) === (index === null));
    for (const question of existing) {
      const matches = row => sameQuestionForRefresh(question, row);
      if (uniqueMatch(existing, matches) && uniqueMatch(before[section].questions, matches) &&
          uniqueMatch(after[section].questions, matches)) {
        links.push({ questionId: question.id, roleIndex: index });
      }
    }
  }
  return links;
}

function submissionExists(workspace) {
  const state = workspace.application;
  return Boolean(state && (state.submittedOn || state.snapshots?.length || !beforeSubmission.has(state.status)));
}

export function planRoleChange(workspace, posting) {
  const { text, ...metadata } = posting;
  const jobPosting = Object.values(metadata).some(Boolean) ? metadata : undefined;
  const previousPosting = workspace.research?.jobPosting;
  const sameSource = Boolean(previousPosting?.source && previousPosting.source === jobPosting?.source);
  const changedOrganization = Boolean(sameSource && previousPosting.organization && jobPosting.organization &&
    roleTitle(previousPosting.organization) !== roleTitle(jobPosting.organization));
  const before = postingScope(workspace.research, workspace.role, Boolean(workspace.roleHistory));
  const research = validateResearch({ ...(workspace.research ?? emptyResearch()), jdText: text, jobPosting,
    ...((before || jobPosting?.roleScope) ? { requirementLinks: [] } : {}) });
  const selectedRole = research.jobPosting?.roleScope;
  const keepSingleRole = sameSource && !changedOrganization && !previousPosting?.roleScope && !selectedRole;
  const nextRole = selectedRole?.roles[selectedRole.selected].title ??
    ((before && !keepSingleRole && metadata.title?.trim()) || workspace.role);
  const next = postingScope(research, nextRole, Boolean(before));
  const same = before && next && samePosting(before, next) && before.roleIndex === next.roleIndex;
  const deadlineBefore = deadlineDetails(previousPosting);
  const deadlineAfter = deadlineDetails(jobPosting);
  const deadlineChange = JSON.stringify(deadlineBefore) === JSON.stringify(deadlineAfter) ? null :
    { before: deadlineBefore, after: deadlineAfter };
  const sameRoleScopeKind = Boolean(previousPosting?.roleScope) === Boolean(selectedRole);
  const refresh = sameSource && !changedOrganization && sameRoleScopeKind && sameSelectedRole(workspace, before, next) &&
    ((next ? !same : text !== workspace.research?.jdText) || deadlineChange !== null ||
      previousPosting.title !== jobPosting.title || previousPosting.organization !== jobPosting.organization);
  const requiresReview = Boolean(refresh || changedOrganization || (next && (!same || workspace.role !== nextRole)));
  const requiresSeparateProject = changedOrganization || (requiresReview && !refresh && submissionExists(workspace));
  const version = next && !requiresSeparateProject && workspace.roleHistory?.find(item => samePosting(item, next));
  const currentVersion = before && workspace.roleHistory?.find(item => samePosting(item, before));
  const questionLinks = refresh && next && !version ? carriedQuestionLinks(workspace, research, currentVersion, next.roleIndex) : [];
  const pendingVersion = { id: "", questionLinks };
  const selected = next ? questionsInScope(workspace.questions, version || pendingVersion, next.roleIndex) :
    refresh ? activeQuestions(workspace) : [];
  const selectedVersion = version || pendingVersion;
  const candidates = next ? postingQuestions(research) : { common: [], active: [] };
  const unclassified = next && !requiresSeparateProject ? workspace.questions.filter(question => !question.roleScope) : [];
  const fresh = (list, existing) => list.filter(candidate =>
    !existing.some(question => sameQuestion(question, candidate)) && !unclassified.some(question => sameQuestion(question, candidate)));
  const existingCommon = selected.filter(question => questionRoleIndex(question, selectedVersion) === null);
  const newCommon = fresh(candidates.common, existingCommon);
  const commonQuestions = [...existingCommon, ...newCommon];
  const existingActive = selected.filter(question => questionRoleIndex(question, selectedVersion) !== null);
  const newQuestions = fresh(candidates.active, existingActive);
  const previousQuestions = requiresReview ? activeQuestions(workspace).filter(question =>
    requiresSeparateProject || (question.roleScope && !selected.includes(question))) : [];
  const newlyProposed = [...newCommon, ...newQuestions];
  const changedQuestions = refresh ? newlyProposed.filter(question =>
    previousQuestions.some(previous => previous.title.trim() === question.title.trim())) : [];
  const priorRequirements = refresh ? postingRequirements(workspace.research) : [];
  const nextRequirements = refresh ? postingRequirements(research) : [];
  const difference = (rows, other) => rows.filter(row => !other.some(item => sameRequirement(row, item) && row.scope === item.scope));
  const plan = {
    kind: refresh ? "same-posting-update" : "role-change",
    currentRole: workspace.role,
    nextRole,
    requiresReview,
    requiresSeparateProject,
    previousQuestions,
    retainedQuestions: refresh ? selected : [],
    changedQuestions,
    addedQuestions: newlyProposed.filter(question => !changedQuestions.includes(question)),
    removedQuestions: previousQuestions.filter(question => !changedQuestions.some(changed => changed.title.trim() === question.title.trim())),
    deadlineChange,
    requirementChanges: { added: difference(nextRequirements, priorRequirements), removed: difference(priorRequirements, nextRequirements) },
    commonQuestions,
    newQuestions,
    nextQuestions: [...existingActive, ...newQuestions],
    unclassifiedQuestions: unclassified,
  };
  const freshLinks = refresh && !version ? retainedPostingLinks(workspace, research) : undefined;
  rolePlans.set(plan, { workspace, before: serialize(workspace), research, next, nextRole,
    requiresSeparateProject, questionLinks, freshLinks });
  return plan;
}

function rolePlan(workspace, plan) {
  const operation = rolePlans.get(plan);
  if (operation?.workspace !== workspace || operation.before !== serialize(workspace)) {
    fail("작업이 변경되었습니다. 직무 변경 내용을 다시 확인해 주세요.", "stale_role_change");
  }
  return operation;
}

function withQuestionScope(questions, classifications, scope) {
  if (classifications === undefined) return questions;
  object(classifications);
  for (const [questionId, choice] of Object.entries(classifications)) {
    const question = find(questions, questionId);
    if (question.roleScope || !scope || !["role", "common"].includes(choice)) fail("문항의 직무 분류를 확인해 주세요.");
  }
  return questions.map(question => {
    if (!Object.hasOwn(classifications, question.id)) return question;
    return { ...question, roleScope: { postingId: scope.postingId, roleIndex: classifications[question.id] === "common" ? null : scope.roleIndex } };
  });
}

function projectForRole(workspace, operation, classifications) {
  const { research, next: scope, nextRole, freshLinks, questionLinks } = operation;
  if (!scope) return withWorkspaceVersion({ ...workspace, research: freshLinks === undefined ? research :
    validateResearch({ ...research, requirementLinks: freshLinks }) });
  const history = structuredClone(workspace.roleHistory ?? []);
  const current = postingScope(workspace.research, workspace.role, Boolean(workspace.roleHistory));
  const verifiedIds = new Set(workspace.facts.filter(fact => fact.verified).map(fact => fact.id));
  const verifiedLinks = (links = []) => links.filter(link => verifiedIds.has(link.factId));
  if (current) {
    const version = ensurePostingVersion(history, current);
    version.savedLinks = version.savedLinks.filter(row => row.roleIndex !== current.roleIndex);
    const links = verifiedLinks(workspace.research?.requirementLinks);
    if (links.length) version.savedLinks.push({ roleIndex: current.roleIndex, links });
  }
  const target = ensurePostingVersion(history, scope);
  if (questionLinks?.length) target.questionLinks = structuredClone(questionLinks);
  const linkRow = target.savedLinks.find(row => row.roleIndex === scope.roleIndex);
  target.savedLinks = target.savedLinks.filter(row => row !== linkRow);
  const nextResearch = validateResearch({ ...research, requirementLinks: verifiedLinks(linkRow?.links ?? freshLinks) });
  const selectedScope = { postingId: target.id, roleIndex: scope.roleIndex };
  const questions = [...withQuestionScope(workspace.questions, classifications, selectedScope)];
  const candidates = postingQuestions(nextResearch);
  for (const [list, roleIndex] of [[candidates.common, null], [candidates.active, scope.roleIndex]]) {
    for (const candidate of list) {
      if (questions.some(question => (!question.roleScope || questionRoleIndex(question, target) === roleIndex) && sameQuestion(question, candidate))) continue;
      if (questions.length >= MAX_QUESTIONS) fail("문항은 프로젝트당 최대 100개입니다.");
      questions.push(makeQuestion(candidate, { postingId: target.id, roleIndex }));
    }
  }
  const next = withWorkspaceVersion({ ...workspace, role: nextRole, roleHistory: history, research: nextResearch, questions });
  validateRoleHistory(next);
  return next;
}

export function prepareRoleChange(workspace, plan, { classifications } = {}) {
  const operation = rolePlan(workspace, plan);
  if (operation.requiresSeparateProject) fail("제출 기록이 있는 지원서는 새 프로젝트에서 다른 직무를 준비해 주세요.", "role_requires_new_project");
  const next = projectForRole(workspace, operation, classifications);
  serialize(next);
  return { workspace: next, publish() {
    rolePlan(workspace, plan);
    Object.assign(workspace, next);
    rolePlans.delete(plan);
    return workspace;
  } };
}

export function applyRoleChange(workspace, plan, options) {
  return prepareRoleChange(workspace, plan, options).publish();
}

export function createRoleWorkspace(workspace, plan) {
  const operation = rolePlan(workspace, plan);
  if (!operation.requiresSeparateProject) fail("현재 프로젝트에서 직무를 변경할 수 있습니다.");
  const next = createWorkspace({ company: operation.research.jobPosting?.organization || workspace.company, role: operation.nextRole });
  copyFacts(next, workspace, workspace.facts.filter(fact => fact.verified).map(fact => fact.id));
  if (workspace.resume) setResumeProfile(next, workspace.resume);
  const { deadline, deadlineTime } = operation.research.jobPosting ?? {};
  if (deadline) setApplicationState(next, { deadline, deadlineTime });
  const research = { ...emptyResearch(), jdText: operation.research.jdText };
  if (operation.research.jobPosting) research.jobPosting = operation.research.jobPosting;
  const fork = projectForRole(next, { ...operation, research });
  serialize(fork);
  rolePlans.delete(plan);
  return fork;
}

export function classifyRoleQuestion(workspace, questionId, classification) {
  const scope = postingScope(workspace.research, workspace.role, Boolean(workspace.roleHistory));
  if (!scope) fail("공고에서 지원 직무를 먼저 선택해 주세요.");
  const history = [...(workspace.roleHistory ?? [])];
  const version = ensurePostingVersion(history, scope);
  const questions = withQuestionScope(workspace.questions, { [questionId]: classification }, { ...scope, postingId: version.id });
  const next = { ...workspace, roleHistory: history, questions };
  if (!submissionExists(workspace)) next.role = scope.titles[scope.roleIndex];
  validateRoleHistory(next);
  serialize(next);
  Object.assign(workspace, next);
  return find(workspace.questions, questionId);
}

function validateRoleHistory(workspace) {
  const history = workspace.roleHistory === undefined ? [] : array(workspace.roleHistory, MAX_QUESTIONS);
  uniqueIds(history);
  const verified = new Map(workspace.facts.map(fact => [fact.id, fact.verified]));
  const identities = new Set();
  for (const version of history) {
    object(version, ["id", "source", "rawText", "titles", "savedLinks", "questionLinks"]);
    string(version.source, 4096, "공고 주소", true);
    string(version.rawText, MAX_TEXT, "공고 원문", true);
    const titles = array(version.titles, 30).map(title => string(title, 200, "공고 직무"));
    if (!titles.length || new Set(titles).size !== titles.length) fail("보관한 공고 직무를 확인해 주세요.");
    const identity = JSON.stringify([version.source, version.rawText, titles]);
    if (identities.has(identity)) fail("같은 공고 버전을 두 번 보관할 수 없습니다.");
    identities.add(identity);
    const roles = new Set();
    for (const entry of array(version.savedLinks, titles.length)) {
      object(entry, ["roleIndex", "links"]);
      if (!Number.isInteger(entry.roleIndex) || !titles[entry.roleIndex] || roles.has(entry.roleIndex)) fail("근거를 보관한 직무를 확인해 주세요.");
      roles.add(entry.roleIndex);
      for (const link of array(entry.links, MAX_FACTS)) {
        object(link, ["text", "priority", "factId"]);
        string(link.text, MAX_TEXT, "요건 문구");
        if (!verified.get(id(link.factId)) || !["required", "preferred"].includes(link.priority)) fail("보관한 근거 연결을 확인해 주세요.");
      }
    }
  }
  const versions = new Map(history.map(version => [version.id, version]));
  for (const question of workspace.questions) {
    if (question.roleScope === undefined) continue;
    object(question.roleScope, ["postingId", "roleIndex"]);
    const { postingId, roleIndex } = question.roleScope;
    const version = versions.get(id(postingId));
    if (!version || (roleIndex !== null && (!Number.isInteger(roleIndex) || !version.titles[roleIndex]))) fail("문항에 연결된 공고 직무를 확인해 주세요.");
  }
  const questionsById = new Map(workspace.questions.map(question => [question.id, question]));
  for (const target of history) {
    if (target.questionLinks === undefined) continue;
    const seen = new Set();
    for (const link of array(target.questionLinks, MAX_QUESTIONS)) {
      object(link, ["questionId", "roleIndex"]);
      const question = questionsById.get(id(link.questionId));
      const originScope = question?.roleScope;
      const origin = versions.get(originScope?.postingId);
      if (!origin || origin === target || !origin.source || origin.source !== target.source || seen.has(link.questionId)) {
        fail("갱신한 공고에 연결된 문항을 확인해 주세요.");
      }
      seen.add(link.questionId);
      if (link.roleIndex === null && originScope.roleIndex === null) continue;
      if (originScope.roleIndex === null || !Number.isInteger(link.roleIndex) || !target.titles[link.roleIndex]) {
        fail("갱신한 공고에 연결된 문항의 직무를 확인해 주세요.");
      }
      const title = roleTitle(origin.titles[originScope.roleIndex]);
      if (roleTitle(target.titles[link.roleIndex]) !== title ||
          [origin, target].some(version => !uniqueMatch(version.titles, item => roleTitle(item) === title))) {
        fail("갱신한 공고에 연결된 문항의 직무를 확인해 주세요.");
      }
    }
  }
}

export function restoreWorkspace(input) {
  const raw = typeof input === "string" ? input : serialize(input);
  if (encoder.encode(raw).length > MAX_BYTES) fail("작업 파일은 최대 8MiB까지 지원합니다.", "too_large");
  let workspace;
  try {
    workspace = JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch {
    fail("작업 파일의 JSON 형식을 확인해 주세요.");
  }
  object(workspace, ["format", "version", "company", "role", "facts", "questions", "research", "externalReviews", "resume", "application", "roleHistory"]);
  if (workspace.format !== FORMAT || ![VERSION, EXTENDED_VERSION].includes(workspace.version) ||
      (workspace.version === VERSION && requiresExtendedVersion(workspace))) fail("지원하는 CareerProof 작업 파일 버전이 아닙니다.");
  if (workspace.research !== undefined) workspace.research = validateResearch(workspace.research);
  if (workspace.resume !== undefined) workspace.resume = normalizeResumeProfile(workspace.resume);
  if (workspace.application !== undefined) workspace.application = normalizeApplicationState(workspace.application);
  workspace = withWorkspaceVersion(workspace);
  string(workspace.company, 200, "회사명");
  string(workspace.role, 200, "직무");
  uniqueIds(array(workspace.facts, MAX_FACTS));
  for (const fact of workspace.facts) {
    object(fact, FACT_FIELDS);
    string(fact.text, 4000, "사실");
    string(fact.source, 500, "출처");
    if (typeof fact.verified !== "boolean") fail("사실의 확인 상태가 잘못되었습니다.");
    factDetails(fact);
  }
  uniqueIds(array(workspace.questions, MAX_QUESTIONS));
  const revisionIds = new Set();
  for (const question of workspace.questions) {
    object(question, ["id", "title", "kind", "limit", "inferredCharLimit", "rule", "revisions", "headRevisionId", "approvedRevisionId", "roleScope"]);
    string(question.title, 1000, "문항");
    if (!KINDS.has(question.kind)) fail("문서 유형이 잘못되었습니다.");
    if (question.inferredCharLimit !== undefined && typeof question.inferredCharLimit !== "boolean") {
      fail("문자 제한의 확인 상태가 잘못되었습니다.");
    }
    question.rule = checkedRule(question.limit, question.rule);
    let parentId = null;
    for (const revision of array(question.revisions, MAX_REVISIONS)) {
      object(revision, ["id", "parentId", "text", "factIds", "createdAt", "externalReviews"]);
      id(revision.id);
      if (parentId !== revision.parentId || revisionIds.has(revision.id)) fail("리비전 이력 연결을 확인해 주세요.");
      revisionIds.add(revision.id);
      parentId = revision.id;
      string(revision.text, MAX_TEXT, "본문", true);
      linkedFacts(workspace, revision.factIds);
      // Migrate the unreleased annotation shape without changing official v1 backups.
      if (revision.externalReviews !== undefined) {
        for (const review of array(revision.externalReviews, 100)) {
          validateExternalReview(review, ["provider", "score", "paragraphScores", "createdAt", "kind"]);
          if (workspace.externalReviews === undefined) workspace.externalReviews = [];
          array(workspace.externalReviews, 50000).push({ ...review, questionId: question.id, revisionId: revision.id });
        }
        delete revision.externalReviews;
      }
      const timestamp = new Date(revision.createdAt);
      if (!Number.isFinite(timestamp.getTime()) || timestamp.toISOString() !== revision.createdAt) fail("리비전 생성 시각을 확인해 주세요.");
    }
    if (question.headRevisionId !== parentId) fail("현재 편집본의 연결이 잘못되었습니다.");
    if (question.approvedRevisionId !== null) {
      checkApproval(workspace, question, find(question.revisions, question.approvedRevisionId));
    }
  }
  validateRoleHistory(workspace);
  validateExternalReviews(workspace);
  serialize(workspace);
  return workspace;
}
