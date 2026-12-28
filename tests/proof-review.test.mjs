import assert from "node:assert/strict";
import test from "node:test";
import { runProofTool } from "../frontend/proof-tools.js";
import { annotate } from "../frontend/proof-draft.js";
import { exampleWorkspace } from "../frontend/demo.js";
import { dashboard } from "../frontend/studio-review.js";

const fact = { id: "a", verified: true, text: "React로 결제 화면을 개발했습니다. 회귀 테스트 12건을 수행했습니다." };
const inputs = { posting: "자격요건\nReact 개발 경험", facts: [fact], selectedIds: ["a"], question: "개발 경험", limit: 700 };
const review = (text, options) => runProofTool("review_draft", { ...inputs, text, ...options });

test("장비 제어 오류 재현은 부분 충족, 잘못 쓴 13건은 매칭에서 제외한다", () => {
  const { questions: [q], research, facts } = exampleWorkspace();
  const options = { question: q.title, posting: research.jdText, facts, selectedIds: facts.map(f => f.id) };
  const original = q.revisions[0].text;
  const result = review(original.replace("12건", "13건"), options);
  assert.equal(result.fit, 25);
  assert.equal(result.score, 56);
  assert.equal(result.pass, false);
  assert.deepEqual(result.requirements.map(r => [r.status, r.factIds, r.scored]), [
    ["partial", [facts[0].id], true], ["missing", [], true], ["missing", [], false],
  ]);
  const corrected = review(original, options);
  assert.equal(corrected.fit, 75);
  assert.equal(corrected.score, 86);
  assert.equal(corrected.requirements[1].status, "covered");
  assert.equal(corrected.pass, true);
  const html = dashboard({ text: original, result: corrected }, s => s);
  assert.ok(html.includes(facts[0].id) && html.includes("부분 충족") && html.includes("미충족"));
  assert.ok(html.indexOf("review-risk") < html.indexOf("review-score"));
  assert.equal(html.match(/data-review-jump/g).length, 4);
});

test("요건이 없으면 적합성을 표시와 평균에서 빼고 PASS를 보류한다", () => {
  for (const posting of ["", "지원 문항\n자기소개를 작성해 주세요. (500자)"]) {
    const result = review(fact.text, { posting });
    assert.equal(result.fit, null);
    assert.equal(result.score, Math.round((result.specificity + result.writing + 100 - result.risk) / 3));
    assert.equal(result.pass, false);
    const html = dashboard({ text: fact.text, result }, s => s);
    assert.match(html, /요건 미확인 — 점수 산정 제외/);
    assert.doesNotMatch(html, /progress aria-label="직무 적합성"/);
  }
});

test("무관한 원고와 계획만 있는 원고는 0점, 부분 수행만으로 PASS할 수 없다", () => {
  assert.equal(review(fact.text, { posting: "자격요건\nPython 개발 경험" }).fit, 0);
  const plan = { ...fact, text: "React 전환을 계획했습니다." };
  assert.equal(review(plan.text, { facts: [plan] }).fit, 0);
  const partial = review(fact.text, { posting: "자격요건\nReact 및 Kafka 개발 경험" });
  assert.equal(partial.fit, 50);
  assert.equal(partial.pass, false);
});

test("채용·수강·위임·모델명이나 지정 도구가 빠진 경험에 부분 점수를 주지 않는다", () => {
  for (const [requirement, text] of [
    ["React 개발 경험", "React 개발자 채용 공고를 작성했습니다."],
    ["React 개발 경험", "React 개발을 공부하며 강의를 수강했습니다."],
    ["React 개발 경험", "React 개발은 동료에게 맡기고 일정을 관리했습니다."],
    ["AWS S3 버킷에 파일을 보관하는 기능을 구현한 경험", "물류 매대의 S3 모델 바코드 스캐너를 점검했습니다."],
    ["Terraform으로 AWS VPC 구성을 코드로 관리한 경험", "AWS CloudFormation 템플릿으로 VPC와 서브넷을 생성했습니다."],
  ]) {
    const result = review(text, { posting: "자격요건\n" + requirement, facts: [{ ...fact, text }] });
    assert.equal(result.fit, 0, text);
    assert.equal(result.requirements[0].status, "missing", text);
    assert.deepEqual(result.requirements[0].factIds, []);
  }
});

test("채용 문구의 기술명으로 총점과 PASS가 올라가지 않는다", () => {
  const text = "SQL로 보고서를 개발했습니다. React 개발자 채용 공고를 작성했습니다. 매일 소통했습니다. 일정도 지켰습니다. 기한도 맞췄습니다. 팀을 도왔습니다.";
  const result = review(text, { posting: "자격요건\n- SQL 개발 경험\n- React 개발 경험", facts: [{ ...fact, text }] });
  assert.equal(result.fit, 50);
  assert.equal(result.pass, false);
});

test("장비 제어 요건에서 언어만 같은 다른 업무와 제어 오류 재현·개발을 구별한다", () => {
  for (const [requirement, text, expected] of [
    ["C++ 장비 제어 개발", "C++로 쇼핑몰 결제 시스템을 개발했습니다.", 0],
    ["C++ 장비 제어 개발", "C++ 장비 제어 개발자 채용 공고를 작성했습니다.", 0],
    ["장비 제어 개발", "장비 제어 오류를 재현했습니다.", 50],
    ["장비 제어 경험", "장비를 제어했습니다.", 100],
    ["C++ 장비 제어 개발", "C++로 장비 제어 모듈을 개발했습니다.", 100],
  ]) {
    const result = review(text, { posting: "자격요건\n" + requirement, facts: [{ ...fact, text }] });
    assert.equal(result.fit, expected, text);
    assert.equal(result.pass, expected === 100, text);
  }
});

test("둘 다 필요한 분석 도구와 구축 이후의 장애 복구를 각각 확인한다", () => {
  const tools = "데이터 분석에 R과 SQL을 모두 사용할 수 있는 분을 우대합니다.";
  const recovery = "쿠버네티스 클러스터를 직접 구축하고 장애가 발생하면 복구할 수 있어야 합니다.";
  for (const [requirement, text, missing] of [
    [tools, "SQL로 매장별 일일 방문자 수와 재방문 비율을 계산해 상권을 비교했다.", "R"],
    [tools, "R&D 부서에서 SQL로 방문자 수를 분석했습니다.", "R"],
    [tools, "R과 SQL로 방문자 수와 재방문 비율을 계산했습니다.", ""],
    [recovery, "테스트용 서버 세 대에 Kubernetes 클러스터를 처음부터 설치하고 네트워크를 설정했다.", "장애 복구"],
    [recovery, "Kubernetes 클러스터를 구축하고 장애 복구 매뉴얼을 작성했습니다.", "장애 복구"],
    [recovery, "Kubernetes 클러스터를 구축하고 장애 발생 시 노드를 복구했습니다.", ""],
  ]) {
    const result = review(text, { posting: "자격요건\n" + requirement, facts: [{ ...fact, text }] });
    assert.equal(result.fit, missing ? 50 : 100, text);
    assert.equal(result.pass, !missing, text);
    if (missing) assert.ok(result.requirements[0].reason.includes(missing), text);
  }
});

test("다른 문장은 보존하고 근거를 벗어난 수치가 있는 문장만 제안한다", () => {
  const text = fact.text.replace("12건", "91건");
  const fix = review(text).feedback.find(f => f.persona === "회의론자");
  assert.equal(text.slice(0, fix.start) + fix.suggestion + text.slice(fix.end), fact.text);
});

test("확인 근거의 실제 수행과 제한을 기준으로만 PASS한다", () => {
  const result = review(fact.text);
  assert.equal(result.pass, true);
  assert.equal(result.fit, 100);
  assert.equal(result.risk, 0);
  assert.equal(review(fact.text, { limit: 5 }).pass, false);
  assert.equal(review(fact.text, { posting: "자격요건\nPython 개발 경험" }).pass, false);
  assert.equal(review("").score, 0);
});

test("역할·수치·기간이 다른 주장은 지적하고 근거 밖의 수정안을 만들지 않는다", () => {
  const text = "팀을 총괄했습니다. 회귀 테스트 99건을 수행했습니다. 3년간 근무했습니다.";
  const result = review(text);
  assert.equal(result.pass, false);
  assert.equal(result.risk, 100);
  assert.equal(new Set(result.feedback.map(row => row.persona)).size, 4);
  assert.match(result.issues[0].reason, /역할/);
  assert.match(result.issues[1].reason, /수치/);
  assert.match(result.issues[2].reason, /기간/);
  for (const row of result.feedback) {
    assert.ok(text.slice(row.start, row.end));
    assert.ok(annotate(row.suggestion, [fact]).every(part => part.factIds.includes("a")));
  }
  const noProof = review(text, { selectedIds: [] });
  assert.ok(noProof.feedback.every(row => !row.suggestion));
});
