import assert from "node:assert/strict";
import test from "node:test";
import { groupEvidenceQuotes, requirementListView } from "../frontend/research-ui.js";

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
