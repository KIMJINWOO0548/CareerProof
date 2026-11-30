import assert from "node:assert/strict";
import test from "node:test";
import { applyBaseProfile, baseProfileFromWorkspace, normalizeBaseProfile } from "../frontend/base-profile.js";
import { addFact, addFacts, confirmFact, createWorkspace, setResumeProfile } from "../frontend/workspace.js";

function project(company) {
  return createWorkspace({ company, role: "백엔드 엔지니어" });
}

function savedProfile() {
  const source = project("이전 지원 회사");
  setResumeProfile(source, {
    name: "지원자", experience: [{ company: "이전 직장", period: "2023.03–현재" }],
  });
  const verified = addFact(source, {
    text: "PostgreSQL 지표를 점검했습니다.", source: "운영 회고", technologies: ["PostgreSQL"], period: "2024.01",
  });
  confirmFact(source, verified.id);
  addFact(source, { text: "검토 중인 초안", source: "메모" });
  return { source, profile: baseProfileFromWorkspace(source), verified };
}

test("the personal profile saves only the résumé and confirmed facts", () => {
  const { source, profile, verified } = savedProfile();
  assert.deepEqual(profile, {
    format: "careerproof-base-profile", version: 1, resume: source.resume, facts: [verified],
  });
  assert.notEqual(profile.resume.experience[0], source.resume.experience[0]);
  assert.notEqual(profile.facts[0].technologies, verified.technologies);
  assert.deepEqual(normalizeBaseProfile(JSON.parse(JSON.stringify(profile))), profile);
});

test("new projects receive independent résumé data and fresh fact IDs", () => {
  const { source, profile, verified } = savedProfile();
  const first = applyBaseProfile(project("첫 지원"), profile);
  const second = applyBaseProfile(project("둘째 지원"), profile);
  assert.equal(first.company, "첫 지원");
  assert.equal(first.resume.experience[0].company, "이전 직장");
  assert.deepEqual(first.facts, [{ ...verified, id: first.facts[0].id }]);
  assert.notEqual(first.facts[0].id, verified.id);
  assert.notEqual(first.facts[0].id, second.facts[0].id);

  first.resume.experience[0].company = "편집된 직장";
  first.facts[0].technologies.push("Redis");
  assert.equal(second.resume.experience[0].company, "이전 직장");
  assert.equal(profile.resume.experience[0].company, "이전 직장");
  assert.deepEqual(source.facts[0].technologies, ["PostgreSQL"]);
  assert.deepEqual(profile.facts[0].technologies, ["PostgreSQL"]);
  assert.deepEqual(second.facts[0].technologies, ["PostgreSQL"]);
});

test("profiles may omit résumé data and legacy empty profiles need no import", () => {
  const source = project("내 작업");
  setResumeProfile(source, {});
  assert.equal(baseProfileFromWorkspace(source), null);
  assert.equal(normalizeBaseProfile(undefined), null);
  assert.equal(normalizeBaseProfile(null), null);
  assert.deepEqual(applyBaseProfile(project("지원"), null), project("지원"));

  const fact = addFact(source, { text: "공통 사실", source: "이전 작업" });
  confirmFact(source, fact.id);
  const profile = baseProfileFromWorkspace(source);
  assert.equal(profile.resume, null);
  assert.equal(applyBaseProfile(project("지원"), profile).resume, undefined);
});

test("invalid or unsupported profile data cannot be applied", () => {
  const { profile, verified } = savedProfile();
  assert.throws(() => normalizeBaseProfile({ ...profile, version: 2 }));
  assert.throws(() => normalizeBaseProfile({ ...profile, questions: [] }));
  assert.throws(() => normalizeBaseProfile({ ...profile, resume: false }));
  assert.throws(() => normalizeBaseProfile({ ...profile, facts: [{ ...verified, verified: false }] }));
  assert.throws(() => normalizeBaseProfile({ ...profile, facts: [{ ...verified, source: "" }] }));
  assert.throws(() => normalizeBaseProfile({ ...profile, facts: [verified, verified] }));
});

test("failure to copy over-capacity facts leaves the target unchanged", () => {
  const { profile } = savedProfile();
  const target = project("기존 지원");
  addFacts(target, Array.from({ length: 500 }, () => ({ text: "기존 사실", source: "메모" })));
  assert.throws(() => applyBaseProfile(target, profile), /500/u);
  assert.equal(target.resume, undefined);
  assert.equal(target.facts.length, 500);
});
