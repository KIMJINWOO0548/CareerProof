import assert from "node:assert/strict";
import test from "node:test";
import { annotate } from "../frontend/proof-draft.js";
import { sentenceList } from "../frontend/studio-editor.js";

const facts = [{ id: "a", verified: true, text: "모듈을 설계했습니다. 회귀 테스트 12건을 수행했습니다." }];
const render = (text, all = false) => sentenceList(annotate(text, facts), all, (value) => value);

test("처음에는 근거 경고와 이유만 표시하고 펼쳐도 원문 순서를 보존한다", () => {
  const changed = facts[0].text.replace("12건", "13건");
  const warnings = render(changed);
  assert.doesNotMatch(warnings, /모듈을/);
  assert.match(warnings, /data-claim="1".*13건.*수치/s);
  const all = render(changed, true);
  assert.match(all, /data-claim="0".*모듈을.*✓.*data-claim="1"/s);
  assert.doesNotMatch(render(facts[0].text), /data-claim/);
  assert.equal(render(facts[0].text, true).match(/✓ 근거 확인/g).length, 2);
});
