import assert from "node:assert/strict";
import test from "node:test";
import { runProofTool } from "../frontend/proof-tools.js";
import { annotate } from "../frontend/proof-draft.js";

const fact = { id: "a", verified: true, text: "React로 결제 화면을 개발했습니다. 회귀 테스트 12건을 수행했습니다." };
const inputs = { posting: "자격요건\nReact 개발 경험", facts: [fact], selectedIds: ["a"], question: "개발 경험", limit: 700 };
const review = (text, options) => runProofTool("review_draft", { ...inputs, text, ...options });

test("다른 문장은 보존하고 근거를 벗어난 수치가 있는 문장만 제안한다", () => {
  const text = fact.text.replace("12건", "91건");
  const fix = review(text).feedback.find(f => f.persona === "회의론자");
  assert.equal(text.slice(0, fix.start) + fix.suggestion + text.slice(fix.end), fact.text);
});

test("확인 근거의 실제 수행과 제한을 기준으로만 PASS한다", () => {
  const result = review(fact.text);
  assert.equal(result.pass, true);
  assert.equal(result.fit, 100);
  assert.equal(result.risk, 0);
  assert.equal(review(fact.text, { limit: 5 }).pass, false);
  assert.equal(review(fact.text, { posting: "자격요건\nPython 개발 경험" }).pass, false);
  assert.equal(review("").score, 0);
});

test("역할·수치·기간이 다른 주장은 지적하고 근거 밖의 수정안을 만들지 않는다", () => {
  const text = "팀을 총괄했습니다. 회귀 테스트 99건을 수행했습니다. 3년간 근무했습니다.";
  const result = review(text);
  assert.equal(result.pass, false);
  assert.equal(result.risk, 100);
  assert.equal(new Set(result.feedback.map(row => row.persona)).size, 4);
  assert.match(result.issues[0].reason, /역할/);
  assert.match(result.issues[1].reason, /수치/);
  assert.match(result.issues[2].reason, /기간/);
  for (const row of result.feedback) {
    assert.ok(text.slice(row.start, row.end));
    assert.ok(annotate(row.suggestion, [fact]).every(part => part.factIds.includes("a")));
  }
  const noProof = review(text, { selectedIds: [] });
  assert.ok(noProof.feedback.every(row => !row.suggestion));
});
