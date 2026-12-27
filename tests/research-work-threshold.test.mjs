import assert from "node:assert/strict";
import test from "node:test";
import { matchRequirements, parseJobDescription } from "../frontend/research.js";

const tenure = "고객 상담 경력 2년 이상";
const orders = "월 1만 건 이상 주문 물류센터 운영";
function compare(requirement, ...records) {
  const facts = records.map((text, id) => ({ text, id: String(id), source: "업무 기록", verified: true }));
  const { requirements } = parseJobDescription("필수\n" + requirement);
  assert.equal(requirements.length, 1);
  return matchRequirements({ questions: [], facts }, requirements)[0];
}

function review(requirement, ...records) {
  const result = compare(requirement, ...records);
  assert.notEqual(result.status, "covered", records.join(" / "));
  assert.equal(result.recommended.length, 0);
}

test("근속 기간과 달력 연도, 상한 또는 불확실한 범위를 구분한다", () => {
  for (const value of [
    "2024년부터 6개월", "2023년 1월부터 2024년 6월까지", "2025년", "1.5년", "2년 미만", "최대 30개월",
    "2년 이하", "약 2년", "1~3년", "1년에서 3년", "-3년", "−30개월", "2년 합산", "2천년",
  ]) review(tenure, "고객 상담을 " + value + " 담당했습니다.");
  review(tenure, "고객 상담을 1년 담당했습니다.", "고객 상담을 18개월 담당했습니다.");
  review(tenure, "고객 상담을 1년과 2년씩 담당했습니다.");
});

test("한 기간의 연·개월만 환산하고 요건에도 같은 단위를 적용한다", () => {
  const minimum = "고객 상담 경력 1년 6개월 이상";
  for (const value of ["1년 6개월", "18개월", "1.5년", "1 년 7 개월", "2년 이상"]) {
    assert.equal(compare(minimum, "고객 상담을 " + value + " 담당했습니다.").status, "covered", value);
  }
  review(minimum, "고객 상담을 17개월간 담당했습니다.");
  review("고객 상담 경력 1.5년 이상", "고객 상담을 1년간 담당했습니다.");
  assert.equal(compare("고객 상담 경력 1.5년 이상", "고객 상담을 18개월 담당했습니다.").status, "covered");
});

test("주문 수량은 유효한 단위와 천 단위 구분, 소수 단위까지 전체 숫자를 대조한다", () => {
  const record = value => "월 주문 " + value + "을 처리하는 물류센터를 운영했습니다.";
  for (const value of ["1만 건", "10,000건", "10천 건", "1.25만 건"]) {
    assert.equal(compare(orders, record(value)).status, "covered", value);
  }
  for (const value of ["0.8만 건", "1,000건", "1,00,00건", "1만 건 미만", "최대 2만 건", "5천~1만 건", "-15000건"]) {
    review(orders, record(value));
  }
  const minimum = "월 1.2만 건 이상 주문 물류센터 운영";
  assert.equal(compare(minimum, record("12,000건")).status, "covered");
  review(minimum, record("11,999건"));
});

test("다른 업무의 근속이나 처리량을 가져오지 않는다", () => {
  review(tenure, "회계 업무를 5년 수행하고 고객 상담을 담당했습니다.");
  review(tenure, "총 경력 5년 중 고객 상담을 담당했습니다.");
  review(tenure, "고객 상담을 담당하며 영업 업무를 3년 수행했습니다.");
  review(orders, "월 반품 2만 건을 처리하고 주문 물류센터를 운영했습니다.");
  review(orders, "월 반품 2만 건을 처리하는 주문 물류센터를 운영했습니다.");
  review(orders, "월 주문을 처리하는 물류센터를 3년 운영했습니다.");
});

test("여러 기준, 범위 또는 잘못된 수치를 포함한 요건은 검토 대상으로 남긴다", () => {
  for (const requirement of [
    "고객 상담 2년 이상 월 100건 이상", "고객 상담 1~2년 이상", "고객 상담 -2년 이상",
    "고객 상담 2년 이상 및 교육 업무 3년 이상", "고객 상담 1.5개월 이상", "고객 상담 2년 미만",
  ]) {
    const result = compare(requirement, "고객 상담을 3년간 담당했습니다.");
    assert.ok(result.manualConditions.includes("업무 범위·수치"), requirement);
    assert.notEqual(result.status, "covered");
  }
});
