import test from "node:test";
import assert from "node:assert/strict";
import { countText } from "../frontend/analysis.js";
import { applyCountingPreset, countingPresets } from "../frontend/counting-presets.js";

test("일반 계산 프리셋은 문자 계산을 바꾸고 문항의 한도는 보존한다", () => {
  const original = { maxChars: 10, maxBytes: 30, maxLines: 2, includeSpaces: false };
  const rule = applyCountingPreset(original, "utf16-spaces");
  assert.equal(countText("가 👍🏽\nAx\u0301B", rule).chars, 11);
  assert.equal(original.includeSpaces, false);
  assert.deepEqual([rule.maxChars, rule.maxBytes, rule.maxLines], [10, 30, 2]);
});

test("폼 안내와 알 수 없는 식별자는 문항에 규칙을 적용하지 않는다", () => {
  const original = { maxChars: 800, includeSpaces: false, emojiPolicy: "forbid" };
  const guides = countingPresets.filter(preset => preset.kind === "guide");
  assert.ok(guides.some(preset => preset.id === "midas-guide"));
  assert.ok(guides.some(preset => preset.id === "samsung-guide"));
  for (const preset of [...guides, { id: "unknown" }]) {
    assert.deepEqual(applyCountingPreset(original, preset.id), original);
  }
});

test("공개 계산기의 공백 포함 문자 예문을 재현하고 바이트 제한과 인코딩은 보존한다", () => {
  const original = { maxChars: 10, maxBytes: 20, byteEncoding: "utf-8", emojiPolicy: "forbid" };
  for (const id of ["saramin-counter", "jobkorea-counter"]) {
    const rule = applyCountingPreset(original, id);
    assert.equal(countText("가 나 다 라\n마", rule).chars, 9);
    assert.equal(countText("가", rule).chars, 2);
    assert.equal(rule.maxBytes, 20);
    assert.equal(rule.byteEncoding, "utf-8");
  }
  assert.equal(applyCountingPreset(original, "saramin-counter").emojiPolicy, "forbid");
  assert.equal(countText("가👍🏽나", applyCountingPreset(original, "jobkorea-counter")).chars, 6);
});
