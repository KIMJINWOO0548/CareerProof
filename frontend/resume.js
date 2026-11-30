export const resumeFields = {
  name: { label: "이름", max: 100, autocomplete: "name" },
  headline: { label: "직무·소개 한 줄", max: 140 },
  email: { label: "이메일", max: 160, type: "email", autocomplete: "email" },
  phone: { label: "전화번호", max: 60, type: "tel", autocomplete: "tel" },
  summary: { label: "경력 요약", max: 750, multiline: true },
};

export const resumeTemplates = Object.freeze({
  modern: "모던 개발자형",
  columns: "깔끔한 2단형",
  table: "한국형 표형",
});

const period = { label: "기간", max: 80, placeholder: "예: 2023.03–현재" };

export const resumeSections = {
  experience: {
    title: "경력", max: 18, fields: {
      company: { label: "근무 회사", max: 160 },
      role: { label: "직책·담당 직무", max: 140 },
      period,
      details: { label: "주요 업무와 성과", max: 650, multiline: true },
    },
  },
  education: {
    title: "학력", max: 12, fields: {
      school: { label: "학교", max: 160 },
      program: { label: "전공·학위", max: 140 },
      period,
      details: { label: "학력 세부 내용", max: 400, multiline: true },
    },
  },
  projects: {
    title: "프로젝트", max: 18, fields: {
      name: { label: "프로젝트명", max: 160 },
      role: { label: "역할·사용 기술", max: 140 },
      period,
      details: { label: "기여한 내용과 성과", max: 650, multiline: true },
    },
  },
  skills: {
    title: "기술 스택", max: 12, fields: {
      name: { label: "기술 분야", max: 100, placeholder: "예: 언어" },
      details: { label: "기술 목록", max: 300, placeholder: "예: C++, Python" },
    },
  },
};

const sectionKeys = Object.keys(resumeSections);
const contentKeys = [...Object.keys(resumeFields), ...sectionKeys];
const profileKeys = [...contentKeys, "template"];

function validateObject(value, keys, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} 형식을 확인해 주세요.`);
  }
  if (Object.keys(value).some(key => !keys.includes(key))) {
    throw new Error(`${label}에서 지원하지 않는 필드가 있습니다.`);
  }
}

function normalizeFields(raw, fields) {
  return Object.fromEntries(Object.entries(fields).map(([key, field]) => {
    const value = Object.hasOwn(raw, key) ? raw[key] : "";
    if (typeof value !== "string" || value.length > field.max) {
      throw new Error(`${field.label} 입력값을 확인해 주세요. 최대 ${field.max}자입니다.`);
    }
    const lines = value.replace(/\r\n?/gu, "\n");
    return [key, (field.multiline ? lines : lines.replace(/\n/gu, " ")).trim()];
  }));
}

function readResumeProfile(raw, partial) {
  validateObject(raw, profileKeys, "이력서");
  const profile = normalizeFields(raw, resumeFields);
  if (Object.hasOwn(raw, "template")) {
    if (typeof raw.template !== "string" || !Object.hasOwn(resumeTemplates, raw.template)) {
      throw new Error("이력서 템플릿을 확인해 주세요.");
    }
    if (raw.template !== "modern") profile.template = raw.template;
  }
  for (const [key, section] of Object.entries(resumeSections)) {
    const rows = Object.hasOwn(raw, key) ? raw[key] : [];
    if (!Array.isArray(rows) || rows.length > section.max) {
      throw new Error(`${section.title} 목록은 최대 ${section.max}개입니다.`);
    }
    const fields = Object.keys(section.fields);
    const [first] = fields;
    profile[key] = rows.map(row => {
      validateObject(row, fields, section.title);
      return normalizeFields(row, section.fields);
    }).filter(row => Object.values(row).some(Boolean));
    if (!partial && profile[key].some(row => !row[first])) {
      throw new Error(`${section.title} 항목의 ${section.fields[first].label} 입력칸을 확인해 주세요.`);
    }
  }
  return profile;
}

export function normalizeResumeProfile(raw = {}) {
  return readResumeProfile(raw, false);
}

export function emptyResumeProfile() {
  return normalizeResumeProfile();
}

export function hasResumeContent(profile) {
  return contentKeys.some(key => profile?.[key]?.length > 0);
}

export function resumeDocument(raw = {}, kind = "resume", { preview = false } = {}) {
  const profile = readResumeProfile(raw, preview);
  if (kind !== "resume" && kind !== "career") throw new Error("인쇄할 문서 종류를 확인해 주세요.");
  if (!preview && !profile.name) throw new Error("인쇄할 이력서의 이름을 입력해 주세요.");
  const order = kind === "career" ? ["experience", "projects", "skills", "education"] : sectionKeys;
  const groups = order.filter(key => profile[key].length).map(key => ({
    key,
    title: resumeSections[key].title,
    entries: profile[key].map(row => ({
      title: (row.company ?? row.school ?? row.name) || Object.values(resumeSections[key].fields)[0].label,
      subtitle: row.role ?? row.program ?? "",
      period: row.period ?? "",
      details: row.details,
    })),
  }));
  if (!preview && !groups.length && !profile.summary) throw new Error("인쇄할 경력 요약이나 항목 내용을 입력해 주세요.");
  return {
    title: kind === "career" ? "경력기술서" : "이력서",
    template: profile.template ?? "modern",
    name: profile.name || "이름",
    headline: profile.headline,
    contact: [profile.email, profile.phone].filter(Boolean),
    summary: profile.summary,
    groups,
  };
}
