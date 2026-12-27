import assert from "node:assert/strict";
import test from "node:test";
import { groupEvidenceQuotes, requirementListView } from "../frontend/research-ui.js";
import { parseJobDescription, prioritizedActions, requirementLevel } from "../frontend/research.js";

test("mandatory coverage distinguishes an explicit condition, a section label and an unlabelled mention", () => {
  const text = [
    "React 개발 경험", "Java 운영 경험 필수", "자격요건", "- PostgreSQL 설계 경험", "- Docker 운영 경험 우대",
    "- Python 개발은 필수가 아닙니다", "우대사항", "- Redis 운영 경험", "- SQL 필수 또는 우대",
  ].join("\n");
  const rows = parseJobDescription(text).requirements.map(row => ({ ...row, status: "missing" }));
  assert.deepEqual(rows.map(requirementLevel), [
    "unclassified", "required", "required", "preferred", "unclassified", "preferred", "unclassified",
  ]);
  assert.equal(rows[0].priority, "required", "saved link keys must not change");
  assert.equal(rows[1].importance.source, "explicit");
  assert.equal(rows[2].importance.label, "자격요건");
  assert.equal(rows[2].importance.source, "section");
  const list = requirementListView(rows, null, false);
  assert.equal(list.totalRequired, 2);
  assert.equal(list.unclassified, 3);
  assert.deepEqual(list.requiredGaps.map(row => row.text), ["Java 운영 경험 필수", "PostgreSQL 설계 경험"]);
  assert.deepEqual(prioritizedActions(rows).slice(0, 2).map(action => action.requirementId), ["jd-2", "jd-3"]);
  assert.match(prioritizedActions(rows).at(-1).text, /구분 확인/);
});

test("a repeated requirement gains a section source and negated conditions stay outside the score", () => {
  const rows = parseJobDescription([
    "SQL 분석 경험", "자격요건", "- SQL 분석 경험", "- Flutter 개발 경험은 필수 사항은 아닙니다",
    "- Java 개발 경험을 우대하지 않습니다", "- Docker is not required", "- Python is a plus but not mandatory",
  ].join("\n")).requirements;
  assert.deepEqual(rows.map(requirementLevel), ["required", ...Array(4).fill("unclassified")]);
  assert.equal(rows[0].importance.label, "자격요건");
  assert.equal(rows[0].span.quote, "- SQL 분석 경험");
});

test("missing required evidence comes before optional gaps without changing the original job order", () => {
  const rows = parseJobDescription("우대사항\n데이터 분석 경험\n필수사항\n직무 경력 3년 이상\n자격증 보유").requirements
    .map((row, i) => ({ ...row, status: i === 1 ? "weak" : "missing" }));
  const view = requirementListView(rows, null, true);
  assert.deepEqual(view.requiredGaps.map(row => row.id), ["jd-3", "jd-2"]);
  assert.deepEqual(view.visible.map(row => row.id), ["jd-1", "jd-2", "jd-3"]);
  assert.equal(view.unclassified, 0);
});

test("the gap filter keeps unverified conditions and preferences without changing required coverage", () => {
  const rows = [
    { id: "a", priority: "required", status: "covered" },
    { id: "b", priority: "preferred", status: "missing" },
    { id: "c", priority: "required", status: "weak", conditionReview: true },
    { id: "d", priority: "required", status: "weak" },
  ];
  const filtered = requirementListView(rows, "a", true);
  assert.deepEqual(filtered.visible.map(row => row.id), ["b", "c", "d"]);
  assert.equal(filtered.selected.id, "b");
  assert.deepEqual(filtered.counts, { covered: 1, weak: 1, missing: 0, review: 1 });
  assert.equal(filtered.totalRequired, 3);
  assert.equal(filtered.percent, 33);
  assert.equal(requirementListView(rows, "c", true).selected.id, "c");
  const restored = requirementListView(rows, "d", false);
  assert.deepEqual(restored.visible, rows);
  assert.equal(restored.selected.id, "d");
  assert.equal(restored.percent, filtered.percent);
});

test("a refreshed posting never leaves the evidence panel on a hidden or absent row", () => {
  const done = { id: "a", priority: "preferred", status: "covered" };
  const full = requirementListView([done], "stale", true);
  assert.equal(full.selected, done);
  assert.equal(full.gapsOnly, false);
  assert.equal(full.percent, null);
  assert.equal(requirementListView([], "stale", true).selected, undefined);
});

test("a repeated quote is displayed once with separate source verification and direct links", () => {
  const text = "회귀 테스트 12건을 수행했습니다.";
  const ledger = { factId: "f1", span: { quote: text }, verified: true, manual: true };
  const portfolio = { source: "resume.pdf", page: 2, span: { quote: text }, verified: false };
  const revision = { revisionId: "v1", span: { quote: text.replace("12건", "12%") }, verified: true };
  const groups = groupEvidenceQuotes([ledger, revision, portfolio]);
  assert.deepEqual(groups, [[ledger, portfolio], [revision]]);
  assert.deepEqual(groupEvidenceQuotes([]), []);
});
