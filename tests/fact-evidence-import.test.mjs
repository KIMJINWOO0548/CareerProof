import test from "node:test";
import assert from "node:assert/strict";
import { pdfFactCandidates, githubFactCandidates, markdownFactCandidates, newEvidenceCandidates } from "../frontend/fact-evidence-import.js";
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

test("Career Ops cv.md keeps role, dates, metrics and original lines on each selected achievement", async () => {
  const text = [
    "# CV -- 가상 지원자", "**Location:** 가상시", "**Email:** test@example.com", "",
    "## Work Experience", "### 예시연구소 -- 가상시", "**Backend Engineer**", "2022 -- Present", "",
    "- **PostgreSQL** 인덱스를 튜닝해", "  응답 시간을 1,250 ms에서 80ms로 단축했습니다.",
    "• CI/CD 검증 12건을 추가해 실패율 3.5% 감소", "",
    "## Projects", "- **버스 알림** -- 도착 지연 분석", "## Skills", "- **ML/AI:** Python, SQL",
  ].join("\r\n");
  const workspace = createWorkspace({ company: "모의", role: "개발" });
  const { candidates, truncated } = await markdownFactCandidates(new File(["\uFEFF", text], "cv.md"));
  assert.equal(truncated, false);
  assert.deepEqual(candidates.map(item => item.text), [
    "PostgreSQL 인덱스를 튜닝해 응답 시간을 1,250 ms에서 80ms로 단축했습니다.",
    "CI/CD 검증 12건을 추가해 실패율 3.5% 감소", "버스 알림 -- 도착 지연 분석", "ML/AI: Python, SQL",
  ]);
  assert.equal(candidates[0].source, "cv.md · Work Experience › 예시연구소 › Backend Engineer · 원문 줄 10–11");
  assert.equal(candidates[0].period, "2022 -- Present");
  assert.equal(candidates[0].quantity, "1,250 ms, 80ms");
  assert.equal(candidates[1].quantity, "12건, 3.5%");
  assert.equal(candidates[2].period, undefined);
  assert.equal(candidates[2].source, "cv.md · Projects · 원문 줄 15");
  assert.equal(workspace.facts.length, 0);
  const [added] = addFacts(workspace, [candidates[1]]);
  assert.equal(added.verified, false);
  assert.equal(added.text, candidates[1].text);
  assert.equal(workspace.facts.length, 1);
});

test("Markdown skips identity, addresses, contacts, links, paths, hidden text and code blocks", async () => {
  const text = [
    "---", "## front matter", "name: Sample", "---", "# CV -- 가상 지원자", "**Portfolio:** test.dev",
    "## 연락처", "- 개인 연락 정보", "## 프로젝트", "- **계정:** private", "- **GitHub:** someone",
    "- 주소: 서울특별시 강남구 가상로 11", "- 123 Sample Street, Unit 23", "- 010-9876-5432", "- +1 (202) 555-0123",
    "- dev@example.org", "- @user", "- [프로필](https://example.org)", "![사진](./photo.jpg)",
    "- github.com/user", "- C:\\Users\\name", "- /Users/user", "- ../documents/private", "- 팀별 자료 https://example.org",
    "- <img src='https://example.org'>", "<div>", "- 숨은 정보", "</div>", "<!--", "## 주석", "- 미공개", "-->",
    "```markdown", "## 임시", "- 붙여넣은 코드", "```", "~~~", "- 코드", "~~~", "    - 들여쓴 코드",
    "## 검증", "1. 주문 검증을 자동화했습니다.", "2. 오류 3건을 재현했습니다.",
  ].join("\n");
  const { candidates } = await markdownFactCandidates(new File([text], "test@example.org.md"));
  assert.deepEqual(candidates.map(item => item.text), ["주문 검증을 자동화했습니다.", "오류 3건을 재현했습니다."]);
  assert.doesNotMatch(JSON.stringify(candidates), /example|@|사용자/u);
});

test("Markdown suppresses duplicate claims after line shifts but preserves separate employers", async () => {
  const text = "## 경력\n### 별하\n- 검증 도구 도입\n- 검증 도구 도입\n### 어울\n- 검증 도구 도입";
  const read = async value => (await markdownFactCandidates(new File([value], "경력.MD"))).candidates;
  const candidates = await read(text);
  assert.equal(candidates.length, 2);
  assert.match(candidates[0].source, /별하 · 원문 줄 3$/u);
  assert.match(candidates[1].source, /어울 · 원문 줄 6$/u);
  assert.deepEqual(newEvidenceCandidates(candidates, await read("\n" + text)), []);
});

test("Markdown autolinks and comments hide only private content, retaining prose and URL-free metrics", async () => {
  const cv = [
    "# CV -- Sample", "<test@example.com>", "<https://example.org>",
    "## Professional Summary", "Built a recommendation engine with 18% uplift.",
    "## Work Experience", "### Lab -- Remote", "**Senior Engineer / Team Lead**", "2020-2024",
    "- Reduced latency to 50ms.", "  private <!--", "- confidential", "-->",
    "- Saved $2M/year on CI/CD workloads.", "## Projects", "- **Lab** -- 500+ GitHub stars",
  ];
  const { candidates } = await markdownFactCandidates(new File([cv.join("\n")], "cv.md"));
  assert.deepEqual(candidates.map(item => item.quantity), ["18%", "50ms", "$2M", "500+"]);
  assert.equal(candidates[2].period, "2020-2024");
  assert.equal(candidates[2].source, "cv.md · Work Experience › Lab › Senior Engineer / Team Lead · 원문 줄 14");
  assert.doesNotMatch(JSON.stringify(candidates), /private|confidential|example/u);
});

test("Markdown validates file type, size and UTF-8 before offering a bounded list", async () => {
  await assert.rejects(markdownFactCandidates(new File(["## 경력"], "data.pdf")), /\.md/u);
  await assert.rejects(markdownFactCandidates({ name: "cv.md", size: 256 * 1024 + 1 }), /256/u);
  await assert.rejects(markdownFactCandidates(new File([new Uint8Array([255, 255])], "cv.md")), /UTF-8/u);
  await assert.rejects(markdownFactCandidates(new File(["## 경력\n- 데이터\0"], "cv.md")), /UTF-8/u);
  const input = ["## 경력", ...Array.from({ length: 501 }, (_, i) => `- 자동 검증 ${i}건 수행`)].join("\n");
  const result = await markdownFactCandidates(new File([input], "cv.md"));
  assert.equal(result.candidates.length, 500);
  assert.equal(result.truncated, true);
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
