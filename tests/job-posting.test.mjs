import assert from "node:assert/strict";
import test from "node:test";
import { emptyResearch, parseJobDescription, validateResearch } from "../frontend/research.js";

test("job import metadata survives workspace restore and rejects noncanonical source URLs", () => {
  const research = {
    ...emptyResearch(),
    jdText: "자격요건\n- Python 실무 경험",
    jobPosting: { source: "https://www.wanted.co.kr/wd/123", title: "백엔드 개발", organization: "가상 회사", deadline: "2028-02-29" },
  };
  assert.deepEqual(validateResearch(research), research);
  for (const source of ["https://www.wanted.co.kr.example/wd/123", "https://www.wanted.co.kr/wd/123?token=private", "http://www.wanted.co.kr/wd/123"]) {
    assert.throws(() => validateResearch({ ...research, jobPosting: { ...research.jobPosting, source } }));
  }
  assert.throws(() => validateResearch({ ...research, jobPosting: { ...research.jobPosting, deadline: "2027-02-29" } }));
  assert.deepEqual(validateResearch({ ...research, jobPosting: undefined }), { ...emptyResearch(), jdText: research.jdText });
});

test("normalized imported text keeps section priorities and question length", () => {
  const result = parseJobDescription("자격요건\n- Python 실무 경험\n\n우대사항\n- Docker 환경 구성\n\n지원 문항\n- 협업 경험을 기술하세요. (500자 이내)");
  assert.deepEqual(result.requirements.map(({ text, priority }) => ({ text, priority })), [
    { text: "Python 실무 경험", priority: "required" }, { text: "Docker 환경 구성", priority: "preferred" },
  ]);
  assert.equal(result.questions[0].limit, 500);
});

test("official corporate detail URLs survive workspace restore", () => {
  const posting = { title: "백엔드 개발", organization: "가상 회사", deadline: "" };
  const sources = [
    "https://talent.hyundai.com/apply/applyView.hc?recuCls=421&recuType=N2&recuYy=2026",
    "https://www.skcareers.com/Recruit/Detail/R262457",
    "https://recruit.kakaobank.com/jobs/272465",
  ];
  for (const source of sources) {
    const research = { ...emptyResearch(), jobPosting: { ...posting, source } };
    assert.deepEqual(validateResearch(research), research);
    for (const suffix of ["#details", "?tracking=1"]) {
      assert.throws(() => validateResearch({ ...research, jobPosting: { ...posting, source: source + suffix } }));
    }
  }
});
