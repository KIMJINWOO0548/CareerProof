import { addFacts, confirmFact, createWorkspace, restoreWorkspace, setResumeProfile } from "./workspace.js";
import { hasResumeContent } from "./resume.js";

const FORMAT = "careerproof-base-profile";
const VERSION = 1;
const FIELDS = ["format", "version", "resume", "facts"];

export function normalizeBaseProfile(raw) {
  if (raw == null) return null;
  if (typeof raw !== "object" || Array.isArray(raw) || raw.format !== FORMAT || raw.version !== VERSION ||
      Object.keys(raw).some(key => !FIELDS.includes(key)) || raw.resume === undefined || !Array.isArray(raw.facts)) {
    throw new Error("내 기본 프로필 형식 또는 버전을 확인해 주세요.");
  }
  if (raw.facts.some(fact => fact?.verified !== true)) {
    throw new Error("내 기본 프로필에는 확인한 사실만 저장할 수 있습니다.");
  }
  const { resume, facts } = restoreWorkspace({
    ...createWorkspace({ company: "CareerProof", role: "기본 프로필" }),
    facts: raw.facts,
    ...(raw.resume === null ? {} : { resume: raw.resume }),
  });
  const hasResume = hasResumeContent(resume);
  if (!hasResume && !facts.length) return null;
  return { format: FORMAT, version: VERSION, resume: hasResume ? resume : null, facts };
}

export function baseProfileFromWorkspace(workspace) {
  return normalizeBaseProfile({
    format: FORMAT, version: VERSION, resume: workspace.resume ?? null,
    facts: workspace.facts.filter(fact => fact.verified),
  });
}

export function applyBaseProfile(workspace, raw) {
  const profile = normalizeBaseProfile(raw);
  if (!profile) return workspace;
  const staged = { ...workspace, facts: [...workspace.facts] };
  if (profile.resume) setResumeProfile(staged, profile.resume);
  if (profile.facts.length) {
    for (const fact of addFacts(staged, profile.facts)) confirmFact(staged, fact.id);
  }
  workspace.facts = staged.facts;
  if (profile.resume) workspace.resume = staged.resume;
  return workspace;
}
