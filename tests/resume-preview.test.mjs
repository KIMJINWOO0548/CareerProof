import assert from "node:assert/strict";
import test from "node:test";
import { resumePreviewChanges } from "../frontend/resume-ui.js";
import { normalizeResumeProfile, resumeEditFields } from "../frontend/resume.js";

test("preview marks only edited graphemes and keeps separate edits apart", () => {
  const saved = { summary: "검증 12건, 오류 4건 👩‍💻", email: "a@example.com" };
  const edited = { summary: "검증 13건, 오류 2건 👨‍💻", email: saved.email, phone: "010" };
  const changes = resumePreviewChanges(saved, edited);
  const text = (key, value) => changes.get(key).map(([start, end]) => value.slice(start, end));
  assert.deepEqual(text("summary", edited.summary), ["3", "2", "👨‍💻"]);
  assert.deepEqual(text("contact", "a@example.com · 010"), ["010"]);
});

test("removing a row or clearing a field does not highlight surviving text or a placeholder", () => {
  const saved = { name: "지원자", projects: [{ name: "첫째" }, { name: "둘째", details: "5건" }] };
  const edited = { projects: [{}, { name: "둘째", details: "6건" }, { role: "담당" }] };
  const changes = resumePreviewChanges(saved, edited);
  assert.deepEqual(changes.get("name"), []);
  assert.deepEqual(changes.get("projects.0.details"), [[0, 1]]);
  assert.deepEqual(changes.get("projects.1.subtitle"), [[0, 2]]);
  assert.equal(changes.has("projects.0.title"), false);
  assert.equal(changes.has("projects.1.title"), false);
  const deleted = resumePreviewChanges(saved, { ...saved, projects: saved.projects.slice(1) });
  assert.equal(deleted.size > 0, true);
  assert.deepEqual([...deleted.values()].flat(), []);
});

test("normalization, template changes, undo and a successful save leave no text changes", () => {
  const saved = normalizeResumeProfile({ name: "이름", summary: "요약", skills: [{ name: "도구", details: "SQL" }] });
  const current = resumeEditFields(saved);
  current.summary = "  요약\n";
  current.skills.push({});
  for (const template of ["modern", "columns", "table"]) {
    assert.equal(resumePreviewChanges(saved, { ...current, template }).size, 0);
  }
  current.skills[0].details = "SQL, Excel";
  assert.deepEqual(resumePreviewChanges(saved, current).get("skills.0.details"), [[3, 10]]);
  assert.equal(resumePreviewChanges(normalizeResumeProfile(current), current).size, 0);
  current.skills[0].details = "SQL";
  assert.equal(resumePreviewChanges(saved, current).size, 0);
});
