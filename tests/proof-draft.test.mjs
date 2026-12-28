import assert from "node:assert/strict";
import test from "node:test";
import { runProofTool } from "../frontend/proof-tools.js";
import { annotate, rewrite, saveEdit } from "../frontend/proof-draft.js";
import { addFact, addQuestion, confirmFact, createWorkspace } from "../frontend/workspace.js";

const facts = [
  { id: "a", text: "React로 주문 화면을 개발했습니다. 회귀 테스트 12건을 수행했습니다.", verified: true },
  { id: "b", text: "Redis를 도입해 비용을 95% 절감했습니다.", verified: true },
  { id: "c", text: "팀을 총괄했습니다.", verified: false },
];
const request = { facts, selectedIds: ["a"], question: "Redis를 적용해 99% 개선한 경험", limit: 500 };
const generate = options => runProofTool("generate_draft", { ...request, ...options });

test("기술명이 없는 문항도 질문과 겹치는 행동이 있는 경험을 먼저 배치한다", () => {
  const options = {
    facts: [
      { id: "a", verified: true, text: "계약 문서를 검토했습니다." },
      { id: "b", verified: true, text: "동료와 의견을 조율했습니다." },
    ],
    selectedIds: ["a", "b"],
  };
  const result = generate({ ...options, question: "동료와 의견을 조율한 경험이 있나요?" });
  assert.equal(result.sentences[0].factIds[0], "b");
  assert.equal(generate({ ...options, question: "계약 문서를 검토한 과정" }).sentences[0].factIds[0], "a");
});

test("정정된 수치가 담긴 경험은 원문 정리 전까지 문장별로 쪼개 인정하지 않는다", () => {
  const text = "테스트 80건을 수행했습니다. 정정합니다. 실제로는 8건이었습니다.";
  const corrected = [{ id: "a", text, verified: true }];
  assert.equal(generate({ facts: corrected }).text, "");
  assert.ok(annotate("테스트 80건을 수행했습니다.", corrected)[0].reason);
});

test("문항·미선택·미확인 경험에서 주장이나 수치를 가져오지 않는다", () => {
  const result = generate();
  assert.equal(result.text, facts[0].text);
  assert.deepEqual(result.sentences.map(s => s.factIds), [["a"], ["a"]]);
  assert.doesNotMatch(result.text, /총괄|Redis|9/);
  for (const selectedIds of [["c"], ["a","a"], ["missing"]]) assert.throws(() => generate({ selectedIds }));
  assert.equal(generate({ selectedIds: [] }).text, "");
  assert.throws(() => generate({ facts: [facts[0], facts[0]] }));
  assert.equal(generate({ limit: 4 }).text, "");
  assert.equal(generate({ limit: 25 }).text, ""); // Never truncate away the context of a fact.
});

test("한 문장만 고쳐도 근거가 유지되고 수치·기술·기간·역할이 달라지면 경고한다", () => {
  const original = annotate(facts[0].text, facts);
  assert.equal(original.length, 2);
  for (const mode of ["short", "long", "rewrite"]) {
    const changed = rewrite(original[0], facts[0], mode);
    assert.notEqual(changed, original[0].text);
    assert.deepEqual(annotate(changed, facts)[0].factIds, ["a"]);
  }
  for (const text of ["회귀 테스트 17건을 수행했습니다.", "AWS 운영", "3년간 개발했습니다.", "팀을 총괄했습니다.", "개발 경험이 풍부합니다."]) {
    const [claim] = annotate(text, facts);
    assert.ok(claim.reason, text);
    assert.deepEqual(claim.factIds, []);
  }
  assert.equal(annotate("제 연락처는 010-1234-7777입니다.", [])[0].text.includes("7777"), false);
});

test("미저장 원고를 보존하고 새 편집본의 기준 리비전을 갱신한다", () => {
  const ws = createWorkspace({ company: "가상", role: "개발" });
  const q = addQuestion(ws, { title: "경험", limit: 300 });
  const f = addFact(ws, { text: facts[0].text, source: "경력서" });
  confirmFact(ws, f.id);
  const draft = { text: "원고", factIds: [], baseRevisionId: null };
  saveEdit(ws, q, draft, f.text, [f.id]);
  assert.deepEqual(q.revisions.map(row => row.text), ["원고", f.text]);
  assert.equal(q.headRevisionId, draft.baseRevisionId);
  assert.throws(() => saveEdit(ws, q, draft, "새 원고", ["bad"]));
  assert.equal(draft.text, f.text);
});
