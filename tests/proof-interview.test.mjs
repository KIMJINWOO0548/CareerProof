import assert from "node:assert/strict";
import test from "node:test";
import { runProofTool } from "../frontend/proof-tools.js";
import { practiceInput } from "../frontend/proof-interview.js";

const text = "SQL 조회 기능을 구현했습니다. 회귀 테스트 12건을 수행했습니다.";
const data = {
  facts: [{ id: "a", text, verified: true }, { id: "b", text: "Redis 83건을 분석했습니다.", verified: true }],
  selectedIds: ["a"], posting: "자격요건\nSQL 개발 경험", question: "개발 경험", text,
};
const ask = (mode, options) => runProofTool("interview_questions", { ...data, mode, ...options }).questions;

test("정정·부정 맥락과 서로 다른 경험의 수치를 섞지 않는다", () => {
  const correction = "테스트 80건을 수행했다는 주장은 오기였습니다. 실제로는 8건만 수행했습니다.";
  const [english] = ask("english", { text: correction, facts: [{ id: "a", text: correction, verified: true }] });
  assert.doesNotMatch(english.example.join(" "), /80/);
  const input = { ...data, text: text + "\n" + data.facts[1].text, selectedIds: ["a", "b"], mode: "followup" };
  const card = ask("followup", input)[1];
  const scoped = practiceInput(input, card);
  assert.deepEqual(scoped.selectedIds, ["b"]);
  assert.doesNotMatch(scoped.text, /12건/);
  assert.equal(runProofTool("evaluate_answer", { ...scoped, answer: text }).grounding, 0);
});
const answer = (value, options) => runProofTool("evaluate_answer", {
  ...data, mode: "followup", question: "회귀 테스트 12건의 기준을 설명하세요.", answer: value, ...options,
});

test("면접 네 유형의 질문과 예시는 자소서에 연결된 경험만 사용한다", () => {
  const first = new Set();
  for (const mode of ["job", "followup", "behavioral", "english"]) {
    const [card] = ask(mode);
    first.add(card.question);
    assert.deepEqual(card.factIds, ["a"]);
    assert.equal(card.outline.length, 3);
    assert.doesNotMatch(JSON.stringify(card), /Redis|83/);
    if (mode === "english") {
      assert.ok([3, 4].includes(card.example.length));
      assert.ok(card.example.every(line => /^[A-Za-z0-9 .,%-]+$/u.test(line)));
    } else assert.ok(card.example.every(line => text.includes(line)));
  }
  assert.equal(first.size, 4);
  assert.equal(ask("job", { selectedIds: [] })[0].example.length, 0);
  assert.equal(ask("job", { text: "현재 경험과 무관합니다." })[0].example.length, 0);
});

test("수치·역할 설명이 누락되거나 근거가 어긋난 답변은 후속 질문과 경고를 받는다", () => {
  const good = answer(text);
  const bad = answer("팀을 총괄하고 98건을 처리했습니다. 전화 010-2222-3333");
  assert.ok(good.score > bad.score);
  assert.ok(bad.followups.length && bad.feedback.length);
  assert.match(bad.feedback.join(" "), /12건/);
  assert.doesNotMatch(JSON.stringify(bad), /2222/);
  assert.match(answer("확인했습니다.", { text: "프로젝트를 담당했습니다." }).feedback.join(" "), /역할/);
  assert.match(answer("I worked.", { mode: "english" }).feedback.join(" "), /3~4/);
});
