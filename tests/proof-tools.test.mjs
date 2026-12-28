import assert from "node:assert/strict";
import test from "node:test";
import { runProofTool } from "../frontend/proof-tools.js";
import { maskPrivate } from "../frontend/proof-privacy.js";
import { emptyResearch, selectJobPostingRole, validateResearch } from "../frontend/research.js";

test("공고 확인일은 URL을 읽은 기록이 있을 때만 보존하며 잘못된 날짜를 거부한다", () => {
  const job = { text: "공고", source: "https://www.wanted.co.kr/wd/12345", deadline: "", organization: "회사", title: "직무" };
  assert.equal(selectJobPostingRole(job).checkedOn, undefined);
  const { text, ...jobPosting } = selectJobPostingRole({ ...job, checkedOn: "2026-12-18" });
  const next = validateResearch({ ...emptyResearch(), jdText: text, jobPosting });
  assert.equal(next.jobPosting.checkedOn, "2026-12-18");
  jobPosting.checkedOn = "2026-02-30";
  assert.throws(() => validateResearch({ ...emptyResearch(), jdText: text, jobPosting }));
});

test("개인정보 마스킹은 공고·경험·답변에 반복 적용해도 안정적이다", () => {
  const masked = maskPrivate("성명: 홍길동\n전화 +82 10-1234-5678 · 02-987-6543 · 990108-1234567 · a-b@example.com · 24% 절감");
  assert.doesNotMatch(masked, /홍길동|1234|987|990108|example/);
  assert.match(masked, /24% 절감/);
  assert.equal(maskPrivate(masked), masked);
});

test("공고 골든 케이스에서 필수·우대, 명시된 글자 수와 미확인 제한을 구분한다", () => {
  const text = "자격요건\nReact 개발 경험\n우대사항\nSQL 운영 경험\n지원 문항\n1. 관련 경험을 작성해 주세요. (800자 이내)\n2. 지원 동기를 작성해 주세요.";
  assert.deepEqual(runProofTool("parse_posting", { text }), {
    requirements: [{ text: "React 개발 경험", level: "required" }, { text: "SQL 운영 경험", level: "preferred" }],
    questions: [{ title: "관련 경험을 작성해 주세요.", limit: 800 }, { title: "지원 동기를 작성해 주세요.", limit: null }],
  });
  assert.throws(() => runProofTool("unknown", { text }));
});
