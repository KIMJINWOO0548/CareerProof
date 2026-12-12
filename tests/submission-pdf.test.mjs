import assert from "node:assert/strict";
import test from "node:test";
import { compareSubmissionPdf } from "../frontend/submission-pdf.js";

const resume = {
  name: "김가람",
  email: "garam@example.test",
  summary: "API 지연을 12.5% 줄였습니다.",
  experience: [{ company: "가상테크", details: "장애 12건을 복구했습니다." }],
};
const header = "이력서\n김가람\ngaram@example.test";
const first = `${header}\nAPI 지연을 12.5% 줄였습니다.`;
const second = "가상테크\n장애 12건을 복구했습니다.";

function pdf(...texts) {
  return {
    kind: "pdf",
    pages: texts.map((text, index) => ({ page: index + 1, text })).filter(row => row.text),
    pageDiagnostics: {
      pageCount: texts.length,
      entries: texts.map((text, index) => ({ page: index + 1, status: text ? "text" : "no_text" })),
      pageLimitReached: false,
      textLimitReached: false,
    },
  };
}

test("저장한 필드별로 공백·한글 분해·줄바꿈을 허용하고 실제 출처 쪽을 보고한다", () => {
  const extraction = pdf(first.normalize("NFD").replace("12.5%", "１２.５ %"), second.replace("복구", "복\n구"));
  const report = compareSubmissionPdf(resume, "resume", extraction);
  assert.equal(report.status, "matched");
  assert.equal(report.total, 6);
  assert.equal(report.matched, report.total);
  assert.deepEqual(report.fields.find(field => field.value === resume.summary).pages, [1]);
  assert.deepEqual(report.fields.find(field => field.label.includes("주요 업무와 성과")).pages, [2]);
  const career = compareSubmissionPdf(resume, "career", extraction);
  assert.equal(career.status, "review");
  assert.deepEqual(career.fields.filter(field => field.status === "missing").map(field => field.value), ["경력기술서"]);
});

test("같은 수치가 다른 문단에 있어도 수치나 단위가 바뀐 문장을 짚는다", () => {
  const extraction = pdf(first.replace("12.5%", "12.5%p"), `${second.replace("12건", "112건")}\n기존 지표 12.5% · 총 12건`);
  const report = compareSubmissionPdf(resume, "resume", extraction);
  assert.equal(report.status, "review");
  const changes = report.fields.filter(field => field.status === "metric_mismatch");
  assert.deepEqual(changes.map(field => field.missingMetrics), [["12.5%"], ["12건"]]);
  assert.deepEqual(changes.map(field => field.pages), [[1], [2]]);
  assert.deepEqual(changes.map(field => field.metricChanges), [
    [{ expected: "12.5%", actual: "12.5%p" }], [{ expected: "12건", actual: "112건" }],
  ]);
});

test("다른 이메일의 일부와 하나뿐인 중복 항목을 근거로 재사용하지 않는다", () => {
  const profile = { ...resume, experience: [...resume.experience, { company: "가상테크" }] };
  const report = compareSubmissionPdf(profile, "resume", pdf(first.replace("garam", "newgaram"), second));
  const missing = report.fields.filter(field => field.status === "missing");
  assert.deepEqual(missing.map(field => field.value), [resume.email, "가상테크"]);
  assert.match(missing[1].label, /경력.*2/u);
});

test("비슷한 이름과 저장 주소로 시작하는 다른 이메일을 구별한다", () => {
  const report = compareSubmissionPdf(resume, "resume", pdf(
    first.replace("김가람", "김가람희").replace("example.test", "example.test.org"), second,
  ));
  assert.deepEqual(report.fields.filter(f => f.status === "missing").map(f => f.value), [resume.name, resume.email]);
});

test("C# 같은 기술명이 앞에 있어도 수치별 대조 위치가 밀리지 않는다", () => {
  const summary = "C# 검증 3건 중 2건 완료";
  const report = compareSubmissionPdf({ name: "김가람", summary }, "resume", pdf(
    "이력서\n김가람\nC#\nC# 검증 3건 중 1건 완료",
  ));
  assert.deepEqual(report.fields.find(f => f.value === summary).missingMetrics, ["2건"]);
});

test("수치로 시작하는 요약을 더 큰 수치의 일부와 혼동하지 않는다", () => {
  const report = compareSubmissionPdf({ name: "김가람", summary: "10% 감소" }, "resume", pdf("이력서\n김가람\n110% 감소"));
  assert.deepEqual(report.fields.at(-1).metricChanges, [{ expected: "10%", actual: "110%" }]);
});

test("Windows 표·2단 PDF에서 옆 열이 끼어든 줄과 헤드라인 양쪽으로 갈린 이름을 복원한다", () => {
  const profile = {
    name: "가상 지원자 김가람", headline: "검증 지원자", summary: "통합 테스트 12건을 실행했습니다.",
    skills: [{ name: "사용 기술", details: "C++, SQL, Python" }],
  };
  const extraction = pdf([
    "이력서", "가상   지원자", "검증 지원자", "           김가람",
    "통합 테스트 12건을    사용 기술", "실행했습니다.       C++, SQL, Python",
  ].join("\n"));
  assert.equal(compareSubmissionPdf(profile, "resume", extraction).status, "matched");
  const table = pdf(`${first}\n가상테크    장애 12건을\n담당자      복구했습니다.`);
  assert.equal(compareSubmissionPdf(resume, "resume", table).status, "matched");
});

test("읽을 수 없는 쪽이나 잘린 추출 결과를 누락으로 단정하지 않는다", () => {
  const partial = compareSubmissionPdf(resume, "resume", pdf(first, "", second));
  assert.equal(partial.status, "incomplete");
  assert.deepEqual(partial.unreadablePages, [2]);
  assert.equal(partial.matched, partial.total);
  const limited = pdf(first);
  limited.pageDiagnostics.textLimitReached = true;
  limited.pageDiagnostics.entries[0].status = "partial";
  const report = compareSubmissionPdf(resume, "resume", limited);
  assert.equal(report.status, "incomplete");
  assert.equal(report.truncated, true);
  assert.deepEqual(report.unreadablePages, [1]);
  assert.equal(report.fields.find(field => field.value === "가상테크").status, "unverified");
  const empty = compareSubmissionPdf(resume, "resume", pdf("", ""));
  assert.equal(empty.status, "no_text");
  assert.ok(empty.fields.every(field => field.status === "unverified"));
});

test("서로 다른 쪽번호와 추출기 한도를 검증하고 수동 보완 본문은 비교에서 거절한다", () => {
  for (const extraction of [
    { kind: "txt", pages: [] }, pdf("x".repeat(100001)), pdf(...Array(31).fill("x")),
    { pages: [{ page: 1, text: first }, { page: 1, text: second }] },
    { pages: [{ page: 1, text: first, userText: true }] },
    { ...pdf(first, second), pageDiagnostics: { pageCount: 1, entries: [] } },
    { ...pdf(first), pageDiagnostics: { entries: [{ page: 1, status: "bad" }] } },
    { ...pdf(first), pageDiagnostics: { entries: [{ page: 1, status: "text" }, { page: 1, status: "text" }] } },
  ]) assert.throws(() => compareSubmissionPdf(resume, "resume", extraction), /PDF/u);
});

test("추출 텍스트가 없는 구버전·진단 한계와 줄바꿈 속 음수를 구분한다", () => {
  const silent = compareSubmissionPdf(resume, "resume", { kind: "pdf", pages: [{ page: 1, text: "\u200B" }] });
  assert.equal(silent.status, "no_text");
  const clipped = pdf(first, second);
  clipped.pageDiagnostics.pageCount = 31;
  clipped.pageDiagnostics.pageLimitReached = true;
  assert.equal(compareSubmissionPdf(resume, "resume", clipped).status, "incomplete");
  const signed = compareSubmissionPdf({ name: "김가람", summary: "10% 감소" }, "resume", pdf("이력서\n김가람\n−\n10% 감소"));
  assert.deepEqual(signed.fields.at(-1).metricChanges, [{ expected: "10%", actual: "-10%" }]);
});
