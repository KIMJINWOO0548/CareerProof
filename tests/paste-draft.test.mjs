import test from "node:test";
import assert from "node:assert/strict";
import { inspectPastedDraft } from "../frontend/paste-draft.js";

const question = { kind: "self_intro", rule: { maxChars: 800 } };

test("a pasted answer uses the writer's actual numeric gate and length rules", () => {
  const text = "검증 과정에 참여해 회귀 테스트 13건을 실행했습니다.";
  const linked = [{ text: "회귀 테스트 12건을 실행했습니다.", verified: true }];
  const review = inspectPastedDraft(text, { ...question, rule: { maxChars: 20 } }, linked);
  assert.equal(review.counts.status, "over");
  assert.equal(review.score.abstain, true);
  assert.equal(review.issues[0].label, "수치 근거 부족");
  assert.equal(text.slice(review.issues[0].start, review.issues[0].end), "13건");
});

test("pasted drafts with editing notes can be reviewed without an API response schema", () => {
  const answer = `🚀 ${"또한 변경 사항을 팀과 공유했습니다. 다음 단계에서는 검증 순서를 함께 논의했습니다. ".repeat(9)}`;
  const { score, issues } = inspectPastedDraft(answer, question, []);
  assert.equal(score.abstain, false);
  const connector = issues.find(issue => issue.rule === "repeated_connector");
  assert.ok(connector);
  assert.match(answer.slice(connector.start, connector.end), /^또한/u);
});
