import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { matchRequirements, parseJobDescription } from "../frontend/research.js";

function compare(jd, ...records) {
  const facts = records.map((text, id) => ({ text, id: String(id), source: "업무 기록", verified: true }));
  return matchRequirements({ facts, questions: [] }, parseJobDescription(`필수\n${jd}`).requirements)[0];
}

for (const [jd, complete, partial] of [
  ["월별 손익 분석 및 경영진 보고", "매월 손익을 분석해 임원에게 보고했습니다.", "매월 손익을 분석하고 팀장에게 보고했습니다."],
  ["급여 정산 경험", "직원 급여와 수당을 계산해 지급액을 확정했습니다.", "급여 담당자에게 근태 자료를 발송했습니다."],
  ["인보이스와 패킹리스트 작성", "상업송장과 포장명세서를 작성했습니다.", "상업송장만 작성했습니다."],
  ["영문 비즈니스 메일 작성", "해외 고객에게 영어로 메일을 작성해 보냈습니다.", "해외 고객에게 국문 메일을 작성했습니다."],
  ["공공기관 제안서 작성과 입찰 발표", "지자체 입찰에 제출할 제안서를 작성하고 발표했습니다.", "정부 입찰을 위한 제안서를 작성했습니다."],
  ["외주 일정 관리 및 계약서 검토", "외주 납품 일정을 조정하고 계약서를 검토했습니다.", "외주 계약서를 검토했습니다."],
  ["신규 입사자 교육 기획 및 운영", "신입사원 교육을 설계하고 직접 진행했습니다.", "신입사원 교육 과정을 기획했습니다."],
  ["마케팅 예산 편성 및 집행", "광고 예산을 편성해 채널별로 집행했습니다.", "마케팅 예산을 편성했습니다."],
  ["월 1만 건 이상 주문 물류센터 운영", "월 주문 12,000건을 처리하는 물류센터를 운영했습니다.", "연 주문 2만 건을 처리하는 물류센터를 운영했습니다."],
  ["고객 상담 경력 2년 이상", "고객 문의 상담을 28개월간 담당했습니다.", "고객 상담을 1년 10개월간 담당했습니다."],
  ["Tableau 이탈률 대시보드 제작", "Tableau로 이탈률 대시보드를 만들었습니다.", "Power BI로 고객 이탈률 대시보드를 제작했습니다."],
  ["Google Sheets 반복 업무 자동화", "구글 스프레드시트로 월별 발주서 생성을 자동화했습니다.", "Google Sheets에서 발주서를 수동으로 작성했습니다."],
  ["기술 문서를 영어에서 한국어로 번역", "영문 개발 매뉴얼을 한국어로 번역했습니다.", "국문 개발 매뉴얼을 영어로 번역했습니다."],
  ["Selenium 테스트 자동화 및 CI 연동", "Selenium 테스트를 자동화하고 CI에 연동했습니다.", "Selenium 테스트를 자동화해 노트북에서 실행했습니다."],
  ["Redis 캐시 구현", "Redis에 가격을 저장하고 동일 요청에 DB 조회 없이 기존 값을 반환하도록 구현했습니다.", "Redis에 조회 이력을 저장하는 기능을 구현했습니다."],
  ["릴리스 전 회귀 테스트 수행", "배포 전에 이전 테스트 케이스를 다시 실행해 확인했습니다.", "배포 이후 이전 테스트 케이스를 다시 실행해 확인했습니다."],
]) {
  test(jd, () => {
    const row = compare(jd, complete);
    assert.equal(row.status, "covered", row.reason);
    assert.ok(row.recommended.some(match => match.span.quote === complete));
    assert.equal(compare(jd, partial).status, "weak", partial);
  });
}

test("같은 단어, 타인 수행, 계획 또는 별개 사실의 조합으로 업무를 충족할 수 없다", () => {
  assert.equal(compare("재고 실사", "광고용 실사 영상을 촬영했습니다.").status, "missing");
  assert.equal(compare("급여 정산", "동료가 급여를 정산했습니다.").status, "missing");
  assert.equal(compare("급여 정산", "급여 정산을 다음 달에 진행할 예정입니다.").status, "missing");
  assert.notEqual(compare("경영진 손익 보고", "손익을 집계했습니다.", "경영진에게 고용 지표를 보고했습니다.").status, "covered");
  assert.notEqual(compare("급여 정산", "급여 정산 교육을 수강했습니다.").status, "covered");
  assert.notEqual(compare("매월 손익 분석", "손익을 매년 분석했습니다.").status, "covered");
  assert.notEqual(compare("영문 비즈니스 메일 작성", "친구에게 영어로 메일을 작성했습니다.").status, "covered");
  assert.notEqual(compare("패킹리스트와 인보이스 작성", "패킹리스트를 검토하고 인보이스를 작성했습니다.").status, "covered");
  assert.notEqual(compare("제안서 작성", "제안서를 작성할 계획입니다.").status, "covered");
  assert.equal(compare("자동화 테스트 코드 작성 경험", "테스트 코드 작성을 학습 목표로 정했습니다.").status, "missing");
});

test("미확인 사실은 업무가 정확히 일치해도 추천하지 않는다", () => {
  const facts = [{ id: "a", text: "분기 손익을 분석했습니다.", verified: false, source: "가상 원장" }];
  const [row] = matchRequirements({ facts, questions: [] }, parseJobDescription("자격요건\n손익 분석 경험").requirements);
  assert.equal(row.status, "weak");
  assert.equal(row.recommended.length, 0);
});

test("직무 혼합 60건에서 충족 탐지와 부분 근거 판정을 함께 검증한다", () => {
  const { cases } = JSON.parse(readFileSync(new URL("./fixtures/matching-cross-role-2026-12-13.json", import.meta.url), "utf8"));
  const correct = { covered: 0, weak: 0, missing: 0 };
  for (const row of cases) {
    const result = compare(row.jd, ...row.facts);
    if (result.status === row.expected) correct[row.expected]++;
    if (row.expected !== "covered") assert.notEqual(result.status, "covered", row.id);
  }
  assert.ok(correct.covered >= 15 && correct.weak >= 15 && correct.missing >= 18, JSON.stringify(correct));
});
