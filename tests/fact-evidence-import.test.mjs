import test from "node:test";
import assert from "node:assert/strict";
import { pdfFactCandidates, githubFactCandidates, newEvidenceCandidates } from "../frontend/fact-evidence-import.js";
import { matchRequirements, parseJobDescription } from "../frontend/research.js";
import { addFacts, confirmFact, createWorkspace } from "../frontend/workspace.js";

test("PDF candidates retain page and original line spans, and join an indented bullet continuation", () => {
  const input = { kind: "pdf", pages: [
    { page: 2, text: "경력 사항\n• 배포 오류 로그를 재현해\n  회귀 테스트 12건을 수행했습니다.\n\n- 장비 제어 모듈을 개발했습니다." },
    { page: 4, text: "프로젝트\n이전 기록을 바탕으로 화면을 개편했습니다." },
  ] };
  const result = pdfFactCandidates("가상 이력서.pdf", input);
  assert.deepEqual(result.candidates.map(({ text, source }) => ({ text, source })), [
    { text: "배포 오류 로그를 재현해 회귀 테스트 12건을 수행했습니다.", source: "가상 이력서.pdf · 2쪽 · 추출 줄 2–3" },
    { text: "장비 제어 모듈을 개발했습니다.", source: "가상 이력서.pdf · 2쪽 · 추출 줄 5" },
    { text: "이전 기록을 바탕으로 화면을 개편했습니다.", source: "가상 이력서.pdf · 4쪽 · 추출 줄 2" },
  ]);
  assert.equal(result.truncated, false);
});

test("long PDF lines are split without losing content and candidate truncation is explicit", () => {
  const longText = "검증".repeat(2200);
  const distinctRows = Array.from({ length: 501 }, (_, i) => `실험 결과 ${i}번`);
  const long = pdfFactCandidates("가상.pdf", { pages: [{ page: 1, text: longText }] });
  assert.equal(long.candidates.map(fact => fact.text).join(""), longText);
  assert.ok(long.candidates.every(fact => fact.text.length <= 4000));
  const crowded = pdfFactCandidates("가상.pdf", { pages: [{ page: 1, text: distinctRows.join("\n") }] });
  assert.equal(crowded.candidates.length, 500);
  assert.equal(crowded.truncated, true);
});

test("GitHub candidates contain only public observations and pin present files to the fetched commit", () => {
  const sha = "abc01234".repeat(5);
  const result = githubFactCandidates({ url: "https://github.com/Sample/Robot", sha, language: "C++", checks: [
    { label: "README", status: "present", path: "README.md" },
    { label: "테스트", status: "present", path: "테스트/sample test.js" },
    { label: "CI 설정", status: "unknown", path: null },
    { label: "라이선스", status: "missing", path: null },
  ] });
  assert.equal(result.length, 3);
  assert.match(result[0].text, /공개 저장소 sample\/robot의 주 언어는 C\+\+/);
  assert.match(result[1].text, /README 파일/);
  assert.equal(result[2].source, `https://github.com/sample/robot/blob/${sha}/%ED%85%8C%EC%8A%A4%ED%8A%B8/sample%20test.js`);
  assert.ok(result.every(item => !Object.hasOwn(item, "verified") && !item.technologies));
  assert.throws(() => githubFactCandidates({ url: "javascript:alert(1)", sha }), /저장소/);
});

test("reimport drops source-and-text matches and leaves distinct sources available", () => {
  const known = { text: "같은 기록", source: "기록.pdf · 1쪽 · 추출 줄 1", verified: true };
  const distinct = { text: known.text, source: "기록.pdf · 2쪽 · 추출 줄 1" };
  assert.deepEqual(newEvidenceCandidates([known], [known, distinct, distinct]), [distinct]);
});

test("reviewing public observations does not turn repository metadata into personal work experience", () => {
  const workspace = createWorkspace({ company: "가상 회사", role: "개발" });
  const candidates = githubFactCandidates({ url: "https://github.com/sample/robot", sha: "a".repeat(40), language: "TypeScript", checks: [
    { label: "테스트", status: "present", path: "tests/React.test.ts" },
  ] });
  const facts = addFacts(workspace, candidates);
  assert.ok(facts.every(fact => !fact.verified));
  for (const fact of facts) confirmFact(workspace, fact.id);
  const { requirements } = parseJobDescription("자격요건\n- TypeScript 개발 경험\n- React 개발 경험\n- 테스트 경험");
  assert.equal(requirements.length, 3);
  assert.ok(matchRequirements(workspace, requirements).every(row => row.status !== "covered"));
});
