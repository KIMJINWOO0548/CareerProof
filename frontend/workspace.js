import { countText } from "./analysis.js";
import { validateResearch } from "./research.js";
import { normalizeResumeProfile } from "./resume.js";
import { normalizeApplicationState } from "./application.js";

const FORMAT = "careerproof-workspace";
const VERSION = 1;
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

export function addQuestion(workspace, { title, limit, kind = "self_intro", rule = {}, inferredCharLimit }) {
  if (!KINDS.has(kind)) fail("문서 유형을 확인해 주세요.");
  if (workspace.questions.length >= MAX_QUESTIONS) fail("문항은 프로젝트당 최대 100개입니다.");
  if (inferredCharLimit !== undefined && typeof inferredCharLimit !== "boolean") fail("문자 제한의 확인 상태가 잘못되었습니다.");
  const question = {
    id: crypto.randomUUID(), title: string(title, 1000, "문항").trim(), kind, limit,
    ...(inferredCharLimit === undefined ? {} : { inferredCharLimit }),
    rule: checkedRule(limit, rule), revisions: [], headRevisionId: null, approvedRevisionId: null,
  };
  serialize({ ...workspace, questions: [...workspace.questions, question] });
  workspace.questions.push(question);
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
  const supported = new Set(facts.flatMap(fact => [...fact.text.normalize("NFKC").matchAll(claimPattern)].map(match => normalizeClaim(match[0]))));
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
  if (workspace.research !== undefined) validateResearch(workspace.research);
  if (workspace.resume !== undefined) normalizeResumeProfile(workspace.resume);
  if (workspace.application !== undefined) normalizeApplicationState(workspace.application);
  validateExternalReviews(workspace);
  return serialize(workspace);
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
  if (archived.some((snapshot, index) => JSON.stringify(snapshot) !== JSON.stringify(application.snapshots[index]))) {
    fail("저장된 제출본 기록은 변경할 수 없습니다.");
  }
  serialize({ ...workspace, application });
  workspace.application = application;
  return application;
}

export function setResearch(workspace, input) {
  const research = validateResearch(input);
  serialize({ ...workspace, research });
  workspace.research = research;
  return research;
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
  object(workspace, ["format", "version", "company", "role", "facts", "questions", "research", "externalReviews", "resume", "application"]);
  if (workspace.research !== undefined) workspace.research = validateResearch(workspace.research);
  if (workspace.resume !== undefined) workspace.resume = normalizeResumeProfile(workspace.resume);
  if (workspace.application !== undefined) workspace.application = normalizeApplicationState(workspace.application);
  if (workspace.format !== FORMAT || workspace.version !== VERSION) fail("지원하는 CareerProof 작업 파일 버전이 아닙니다.");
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
    object(question, ["id", "title", "kind", "limit", "inferredCharLimit", "rule", "revisions", "headRevisionId", "approvedRevisionId"]);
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
  validateExternalReviews(workspace);
  serialize(workspace);
  return workspace;
}
