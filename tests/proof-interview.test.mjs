import assert from "node:assert/strict";
import test from "node:test";
import { practiceInput } from "../frontend/proof-interview.js";
import { runProofTool } from "../frontend/proof-tools.js";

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
  const input = { ...data, text: `${text}\n${data.facts[1].text}`, selectedIds: ["a", "b"], mode: "followup" };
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

test("12건과 112건을 구별하고 수치와 역할을 따로 검증하는 꼬리질문을 만든다", () => {
  const wrong = answer("저는 프로젝트를 총괄했습니다. 회귀 테스트 112건을 수행했습니다. 문의 test@example.org");
  assert.match(wrong.feedback.join(" "), /‘12건’/u);
  assert.ok(wrong.followups.some(line => line.includes("112건") && /측정|집계/u.test(line)));
  assert.ok(wrong.followups.some(line => line.includes("총괄") && /직접|팀원/u.test(line)));
  assert.doesNotMatch(JSON.stringify(wrong), /example.org/u);
  assert.equal(wrong.intent, 0);
  assert.equal(wrong.specificity, 0);
  assert.match(answer("12개를 확인했습니다.", { text: "12개월 동안 검증했습니다." }).feedback.join(" "), /12개월/u);
  assert.equal(answer("SQL 조회 기능을 구현했습니다. 112건입니다.").intent, 0);
});

test("영어 예시는 답변에 연결된 근거만 3~4개 짧은 문장으로 읽고 같은 범위로 평가한다", () => {
  const excerpt = "수정 후 동일한 조건에서 회귀 테스트 12건을 수행해 중복 전송 여부를 확인했습니다.";
  const input = { mode: "english", text: excerpt, facts: [
    { id: "a", text: `Redis 캐시를 구축했습니다. ${excerpt}`, verified: true },
  ] };
  const [card] = ask("english", input);
  assert.ok([3, 4].includes(card.example.length));
  assert.ok(card.example.every(line => line.split(/\s+/u).length <= 16));
  const sample = card.example.join(" ");
  assert.match(sample, /12 tests/u);
  assert.doesNotMatch(sample, /Redis|83/u);
  const result = answer(sample, { ...input, question: card.question });
  assert.equal(result.grounding, 100);
  assert.equal(result.length, 100);
  assert.doesNotMatch(result.feedback.join(" "), /12건/u);
  const wrong = answer(sample.replace("12 tests", "112 tests"), input);
  assert.ok(wrong.grounding < 100);
  assert.match(wrong.feedback.join(" "), /12건/u);
  assert.match(wrong.followups.join(" "), /112 tests/u);
  assert.equal(answer("My example is about Redis.", input).grounding, 0);
  assert.equal(answer("Here is one example from my application. 112 tests.", input).specificity, 0);
});
