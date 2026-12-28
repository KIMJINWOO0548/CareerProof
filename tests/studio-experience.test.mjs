import assert from "node:assert/strict";
import test from "node:test";
import { experienceCards, recordExperience, verifiedSelection } from "../frontend/studio-experience.js";
import { addFact, confirmFact, createWorkspace, saveRevision, addQuestion, restoreWorkspace, backupWorkspace } from "../frontend/workspace.js";
import { emptyResearch } from "../frontend/research.js";

function project() {
  const workspace = createWorkspace({ company: "가상 상점", role: "개발" });
  workspace.research = { ...emptyResearch(), jdText: "자격요건\nReact 개발 경험\n우대사항\nSQL 운영 경험" };
  return workspace;
}

test("경험 매칭 골든 사례에서 확인된 수행만 추천하고 필수와 우대를 구별한다", () => {
  const w = project();
  const irrelevant = addFact(w, { text: "고객 지원을 담당했습니다.", source: "메모" });
  const planned = addFact(w, { text: "React 전환 계획", source: "공고" });
  const unconfirmed = addFact(w, { text: "React로 결제 화면을 개발했습니다.", source: "지원서" });
  const preferred = addFact(w, { text: "SQL 서버를 운영했습니다.", source: "보고서" });
  const required = addFact(w, {
    project: "주문 시스템", text: "React로 주문 화면을 개발했습니다. 오류가 12% 감소했습니다.",
    source: "이력서.pdf · 2쪽 · 추출 줄 3", period: "2023.01 ~ 2024.05",
  });
  for (const fact of [irrelevant, planned, preferred, required]) confirmFact(w, fact.id);
  const cards = experienceCards(w);
  assert.deepEqual(cards.filter(card => card.recommended).map(card => card.id), [required.id, preferred.id]);
  assert.equal(cards[0].title, "주문 시스템");
  assert.equal(cards[0].quantity, "12%");
  assert.equal(cards[0].weak, false);
  assert.equal(cards[0].source, required.source);
  assert.equal(cards[0].links[0].label, "자격요건");
  assert.equal(cards[1].links[0].label, "우대사항");
  assert.equal(cards.find(card => card.id === unconfirmed.id).links[0].text, "React 개발 경험");
  assert.equal(cards.find(card => card.id === planned.id).weak, true);
  assert.deepEqual(verifiedSelection(w, new Set([required.id, unconfirmed.id, "removed"])), [required.id]);
});

test("기존 원장에서도 연락처를 가리고 명시한 기간과 역할만 노출한다", () => {
  const w = project();
  addFact(w, { text: "2020.06 ~ 2022.04\n역할: 품질 담당\n검수 23건 수행 · 010-1234-5678",
    source: "자료 · foo@example.com", project: "개선 990121-1234567" });
  addFact(w, { text: "2024년 문의 처리", source: "메모", period: "미확인", quantity: "미정" });
  const [first, second] = experienceCards(w);
  assert.equal(first.period, "2020.06 ~ 2022.04");
  assert.equal(first.role, "품질 담당");
  assert.equal(first.quantity, "23건");
  assert.equal(first.weak, false);
  assert.equal(second.weak, true);
  assert.equal(second.role, "");
  assert.doesNotMatch(JSON.stringify(first), /1234|foo@|990121/);
});

test("직접 입력과 보강은 검토 전까지 선택할 수 없고 기존 버전의 근거를 보존한다", () => {
  const w = project();
  const entry = { text: "검수 3건 수행 · 010-1234-5678", source: "담당 기록 · foo@example.com" };
  const first = recordExperience(w, entry);
  assert.equal(first.verified, false);
  assert.doesNotMatch(JSON.stringify(first), /1234|foo@/);
  const revised = recordExperience(w, { ...entry, period: "3개월" }, first.id);
  assert.equal(revised.id, first.id);
  assert.deepEqual(verifiedSelection(w, new Set([first.id])), []);
  confirmFact(w, revised.id);
  const q = addQuestion(w, { title: "검수 경험", limit: 300 });
  saveRevision(w, q.id, { text: revised.text, factIds: [revised.id], baseRevisionId: null });
  const replacement = recordExperience(w, { ...entry, period: "4개월" }, revised.id);
  assert.notEqual(replacement.id, revised.id);
  assert.equal(replacement.verified, false);
  assert.equal(revised.period, "3개월");
  assert.deepEqual(verifiedSelection(w, new Set([revised.id, replacement.id])), [revised.id]);
  assert.deepEqual(restoreWorkspace(backupWorkspace(w)).questions[0].revisions[0].factIds, [revised.id]);
  assert.throws(() => recordExperience(w, { ...entry, source: "  " }));
});
