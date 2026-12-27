import assert from "node:assert/strict";
import test from "node:test";
import { inlineEvidence, mirrorParts } from "../frontend/inline-evidence.js";
import { checkApproval } from "../frontend/workspace.js";

const fact = (text, verified = true) => ({ id: "f", text, verified, source: "가상 기록" });
const report = fact("주문 처리 시간을 30% 단축했습니다.");

test("확인한 사실과 같은 문장 및 자연스러운 바꿔 쓰기는 유지하고 새 경험만 표시한다", () => {
  const text = "주문 처리 시간을 30% 줄였습니다. 고객 상담 도구를 개발했습니다. 입사 후에는 분석 역량을 키우겠습니다.";
  const findings = inlineEvidence(text, [report]);
  assert.equal(findings.length, 1);
  assert.equal(text.slice(findings[0].start, findings[0].end), "고객 상담 도구를 개발했습니다.");
  assert.match(findings[0].reason, /연결한 사실/u);
  assert.deepEqual(inlineEvidence("Redis를 도입했습니다.", [fact("Redis를 도입했습니다.")]), []);
  assert.deepEqual(inlineEvidence("", []), []);
});

test("미확인 사실은 경고를 지우지 않고 소감과 포부는 실적으로 간주하지 않는다", () => {
  const text = "데이터 정제 모듈을 구현했습니다.";
  assert.match(inlineEvidence(text, [fact(text, false)])[0].reason, /연결/u);
  assert.deepEqual(inlineEvidence(text, [fact(text)]), []);
  assert.deepEqual(inlineEvidence("협업의 중요성을 깨달았습니다. 도구를 개발할 계획입니다. 서비스 품질을 개선하겠습니다.", []), []);
  assert.equal(inlineEvidence("제가 검색 서버를 개발했습니다.", [fact("동료가 검색 서버를 개발했습니다.")]).length, 1);
  assert.equal(inlineEvidence("주문 처리 시간을 30% 늘렸습니다.", [report]).length, 1);
});

test("같은 도구만으로 다른 작업의 근거가 되지 않고, 주체와 변화 방향을 구분해 설명한다", () => {
  const proof = fact("Python으로 주문 목록을 만들었습니다.");
  assert.equal(inlineEvidence("Python으로 지원자 통계를 만들었습니다.", [proof]).length, 1);
  assert.match(inlineEvidence("제가 검색 서버를 개발했습니다.", [fact("동료가 검색 서버를 개발했습니다.")])[0].reason, /주체|누가/u);
  assert.match(inlineEvidence("주문 처리 시간을 30% 늘렸습니다.", [report])[0].reason, /증가.*감소/u);
});

test("다중 문장의 수치와 단위는 기존 확정 검사와 일치하며 한글, 이모지, 줄바꿈 위치를 보존한다", () => {
  const text = "  😀 주문 처리 시간을 ３０초 줄였습니다.\r\n 검사 7건을 마쳤습니다. 검사 7건을 마쳤습니다.  ";
  const findings = inlineEvidence(text, [report]);
  assert.deepEqual(findings.map(item => text.slice(item.start, item.end)),
    ["😀 주문 처리 시간을 ３０초 줄였습니다.", "검사 7건을 마쳤습니다.", "검사 7건을 마쳤습니다."]);
  assert.match(findings[0].reason, /30초/u);
  assert.match(findings[2].reason, /7건/u);
  const approve = body => checkApproval({ facts: [report] }, { rule: { maxChars: 500 } }, { text: body, factIds: ["f"] });
  assert.throws(() => approve(text), { code: "unsupported_number" });
  assert.doesNotThrow(() => approve("고객 상담 도구를 개발했습니다."));
});

test("문체 밑줄과 근거 경고가 겹쳐도 본문과 모든 문장 범위를 유지한다", () => {
  const text = "😀 <자료> 검토를 담당했습니다. ".repeat(13) + "\n";
  const findings = inlineEvidence(text, []);
  assert.equal(findings.length, 13);
  const marks = [{ start: 3, end: 7, level: "warn" }, { start: 4, end: 6, level: "fail" }];
  const parts = mirrorParts(text, marks, findings);
  assert.equal(parts.map(part => part.text).join(""), text);
  assert.ok(parts.some(part => part.text === "자료" && part.level === "fail" && part.warning === 0));
  assert.equal(parts.filter(part => part.warning === 12).length, 1);
  assert.equal(parts.at(-1).warning, undefined);
});
