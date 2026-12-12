import { scoreText } from "./analysis.js";
import { unsupportedNumericClaim } from "./workspace.js";

const metric = /\d+(?:[.,]\d+)*[ \t]*(?:%p|%|퍼센트포인트|퍼센트|밀리초|초|분|시간|건|회|배|명|점|개(?!월)|원|ms\b)/iu;
const scope = /직접|역할|담당|제가|팀[이원과]|맡[았은아]/u;
const personal = /직접|제가|저는|담당|맡[았은아]/u;
const result = /검증|테스트|시험|결과|성과|검사|측정|확인|단축|감소|증가/u;
const constraint = /제약|한계|실패|오류|충돌|대안|선택|결정|설계|방식/u;

const probes = [
  {
    kind: "metric",
    question: value => /(?:건|회|명|개)$/u.test(value) ?
      `‘${value}’라는 수치를 어떤 기준으로 집계했나요? 포함하거나 제외한 항목의 예를 설명해 주세요.` :
      `‘${value}’의 기준값과 측정 조건은 무엇이었나요? 그 수치가 어디까지 적용되나요?`,
    approach: "무엇을 세거나 측정했는지 먼저 말하세요. 본인이 확인한 범위와 결과의 한계를 구분하세요.",
    check: "집계 기준과 당시 수치를 보여줄 자료를 먼저 확인하세요.",
  },
  {
    kind: "role", cue: scope, evidenceCue: personal,
    question: () => "이 경험에서 본인이 직접 결정하거나 수행한 부분은 어디까지였나요?",
    approach: "본인이 맡은 범위와 직접 한 일을 짚으세요. 협업했다면 동료의 역할과 구분해 설명하세요.",
    check: "업무 분담표나 본인이 남긴 산출물에서 역할을 확인하세요.",
  },
  {
    kind: "verification", cue: result, evidenceCue: result,
    question: () => "기재한 판단이나 결과가 맞는지 어떤 방법으로 검증했나요? 다시 확인한다면 무엇을 보여줄 수 있나요?",
    approach: "확인 대상, 재현 조건, 결과를 순서대로 말하세요. 검증에서 제외한 조건도 함께 밝혀 두세요.",
    check: "검증 결과나 그때 사용한 재현 절차를 확인하세요.",
  },
  {
    kind: "tradeoff", cue: constraint, evidenceCue: constraint,
    question: () => "같은 문제를 해결할 다른 방법을 하나 비교해 주세요. 당시 제약을 고려해도 같은 선택을 하겠나요?",
    approach: "당시 제약과 비교한 대안을 먼저 말하세요. 비교 자료가 없다면 기억하는 판단 기준과 확인이 필요한 부분을 나누세요.",
    check: "당시 결정 이유가 적힌 설계 문서나 논의 기록을 확인하세요.",
  },
  {
    kind: "skills",
    question: () => "기재한 기술 중 지원 직무에 필요한 하나를 골라, 직접 사용한 작업과 문제 발생 시 확인 순서를 설명해 주세요.",
    approach: "기술 이름에 이어 실제로 맡은 작업 하나를 설명하고, 테스트나 작업 기록으로 어디까지 보여줄 수 있는지 확인하세요.",
    check: "사용한 기술을 확인할 수 있도록 본인 작업이나 테스트 기록을 찾아 두세요.",
  },
  {
    kind: "transfer",
    question: () => "제출한 경험을 이번 직무에 바로 적용한다면 무엇을 그대로 쓰고, 어느 부분을 먼저 검증하겠나요?",
    approach: "이미 해본 작업 한 가지와 새 환경에서 다시 확인해야 할 가정을 나누어 말하세요.",
    check: "지원 직무의 조건과 제출한 경험이 실제로 이어지는 부분을 확인하세요.",
  },
];

function clip(text, limit, cue) {
  const normalized = text.replace(/\s+/gu, " ").trim();
  const points = [...normalized];
  if (points.length <= limit) return normalized;
  const index = cue ? normalized.indexOf(cue) : -1;
  const start = index >= 0 ? Math.max(0, [...normalized.slice(0, index)].length - Math.floor(limit / 3)) : 0;
  return `${start ? "…" : ""}${points.slice(start, start + limit).join("")}${start + limit < points.length ? "…" : ""}`;
}

function resumeMaterials(resume) {
  if (!resume) return [];
  return [
    ...[...(resume.experience ?? []), ...(resume.projects ?? [])].map(row => ({
      kind: "work", label: `이력서 · ${row.company ?? row.name}`, text: [row.details, row.role].filter(Boolean).join(". "),
    })),
    ...(resume.skills ?? []).map(row => ({ kind: "skills", label: `이력서 · ${row.name}`, text: row.details || row.name })),
    { kind: "summary", label: "이력서 · 소개", text: [resume.headline, resume.summary].filter(Boolean).join(". ") },
  ].filter(item => item.text);
}

function excerptFor(text, cue) {
  const sentences = text.split(/(?<=[.!?。！？])\s+|\n+/u).map(line => line.trim()).filter(Boolean);
  const match = sentences.find(line => cue?.test(line)) ?? sentences[0] ?? "";
  return clip(match, 220, cue ? match.match(cue)?.[0] : undefined);
}

function chooseEvidence(source, excerpt, value, evidenceCue) {
  const facts = source.facts;
  if (!facts.length) return [];
  const supported = new Set(scoreText(excerpt, { facts }).factIds);
  return facts.filter(fact => {
    const relevant = supported.has(fact.id) || fact.text.includes(excerpt);
    return relevant && (!value || !unsupportedNumericClaim(value, [fact])) && (!evidenceCue || evidenceCue.test(fact.text));
  }).slice(0, 2).map(fact => ({ text: clip(fact.text, 260, value), source: fact.source }));
}

export function prepareInterview(snapshot, workspace) {
  const facts = new Map(workspace.facts.filter(fact => fact.verified).map(fact => [fact.id, fact]));
  const archivedFacts = snapshot.facts && new Map(snapshot.facts.map(fact => [fact.id, { ...fact, verified: true }]));
  const revisions = new Map(workspace.questions.flatMap(question => question.revisions.map(revision => [revision.id, revision])));
  let missingRevisionCount = 0;
  const answers = snapshot.answers.map(answer => {
    // Revisions remain immutable, as do the text, source and quantity of facts referenced by them.
    const revision = revisions.get(answer.revisionId);
    const linked = archivedFacts ? (answer.factIds ?? []).map(id => archivedFacts.get(id)).filter(Boolean) :
      revision?.text === answer.text ? revision.factIds.map(id => facts.get(id)).filter(Boolean) : [];
    if (!linked.length) missingRevisionCount++;
    return { kind: "answer", label: `제출 답변 · ${answer.title}`, text: answer.text, facts: linked };
  });
  const savedFacts = archivedFacts ? [...archivedFacts.values()] :
    [...new Map(answers.flatMap(answer => answer.facts.map(fact => [fact.id, fact]))).values()];
  const resume = resumeMaterials(snapshot.resume).map(source => ({ ...source, facts: savedFacts }));
  const materials = [...answers, ...resume];
  const narrative = materials.filter(item => item.kind !== "skills");
  const work = narrative.filter(item => item.kind === "answer" || item.kind === "work");
  const metricSource = narrative.find(item => {
    const value = item.text.match(metric)?.[0];
    return value && unsupportedNumericClaim(value, item.facts);
  }) ?? narrative.find(item => metric.test(item.text));
  const selectable = [
    metricSource,
    work.find(item => !scope.test(item.text)) ?? work[0],
    work.find(item => result.test(item.text)) ?? work[0],
    work.find(item => constraint.test(item.text)) ?? work[0],
    resume.find(item => item.kind === "skills"),
    narrative[0],
  ];
  const questions = [];
  for (const [index, probe] of probes.entries()) {
    const source = selectable[index];
    if (!source) continue;
    const value = probe.kind === "metric" ? source.text.match(metric)[0] : undefined;
    const excerpt = excerptFor(source.text, value ? metric : probe.cue);
    const evidence = chooseEvidence(source, excerpt, value, probe.evidenceCue);
    const check = evidence.length ? "" : probe.check;
    questions.push({ kind: probe.kind, question: probe.question(value), source: clip(source.label, 90), excerpt, evidence, approach: probe.approach, check });
    if (questions.length === 5) break;
  }
  return { questions, missingRevisionCount };
}
