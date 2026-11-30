const utf16WithSpaces = Object.freeze({
  includeSpaces: true, charUnit: "utf16", newline: "count_1", normalize: "none",
});
const graphemeWithSpaces = Object.freeze({
  includeSpaces: true, charUnit: "grapheme", newline: "count_1", normalize: "none", emojiPolicy: "count_1",
});
const calculatorSamples = Object.freeze([
  { text: "가 나 다 라\n마", chars: 9 },
  { text: "Ax\u0301B", chars: 4 },
  { text: "\u1100\u1161", chars: 2 },
]);

export const countingPresets = Object.freeze([
  {
    id: "grapheme-spaces", label: "표시 문자 · 공백 포함", kind: "generic",
    scope: "결합 문자와 복합 이모지를 1자로 셉니다.", rule: graphemeWithSpaces,
  },
  {
    id: "grapheme-no-spaces", label: "표시 문자 · 일반 공백 제외", kind: "generic",
    scope: "일반 공백(U+0020)은 빼고 줄바꿈은 1자로 셉니다.",
    rule: { ...graphemeWithSpaces, includeSpaces: false },
  },
  {
    id: "utf16-spaces", label: "UTF-16 · 공백 포함", kind: "generic",
    scope: "UTF-16 단위로 세며 줄바꿈은 1자로 셉니다.",
    rule: { ...utf16WithSpaces, emojiPolicy: "native" },
  },
  {
    id: "saramin-counter", label: "사람인 공개 계산기 · 공백 포함 문자", kind: "verified",
    scope: "공개 계산기의 공백 포함 문자 범위입니다. 지원 폼의 한도와 이모지·바이트 처리는 직접 확인하세요.",
    sourceUrl: "https://www.saramin.co.kr/zf_user/tools/character-counter", verifiedOn: "2026-11-30",
    observations: { environment: "Windows Chrome 158", samples: calculatorSamples },
    rule: utf16WithSpaces,
  },
  {
    id: "jobkorea-counter", label: "잡코리아 공개 계산기 · 공백 포함 문자", kind: "verified",
    scope: "공개 계산기의 공백 포함 문자 범위입니다. 지원 폼의 한도와 바이트 처리는 직접 확인하세요.",
    sourceUrl: "https://www.jobkorea.co.kr/service/user/tool/textcount", verifiedOn: "2026-11-30",
    observations: { environment: "Windows Chrome 158", samples: [...calculatorSamples, { text: "가👍🏽나", chars: 6 }] },
    rule: { ...utf16WithSpaces, emojiPolicy: "native" },
  },
  {
    id: "midas-guide", label: "마이다스 JOBFLEX·JOBDA", kind: "guide",
    scope: "기업별 지원 폼에서 글자 수와 바이트 표시값을 확인하세요.",
    sourceUrl: "https://recruit.jobda.im/lounge",
  },
  {
    id: "samsung-guide", label: "삼성커리어스", kind: "guide",
    scope: "계열사와 공고에 해당하는 지원 폼에서 문항별 한도를 확인하세요.",
    sourceUrl: "https://www.samsungcareers.com/hr/?no=23055",
  },
  {
    id: "lg-guide", label: "LG Careers", kind: "guide",
    scope: "지원할 계열사의 공고를 열고 문항별 글자 수 표시를 확인하세요.",
    sourceUrl: "https://careers.lg.com/jobnotice/",
  },
  {
    id: "hyundai-guide", label: "현대자동차 인재채용", kind: "guide",
    scope: "공고별 지원서에서 문항의 한도와 공백 처리 기준을 확인하세요.",
    sourceUrl: "https://talent.hyundai.com/faq/faqList.hc",
  },
]);

const presetFields = ["includeSpaces", "charUnit", "newline", "normalize", "emojiPolicy", "byteEncoding"];

/** Apply observed calculation fields without changing the limits of the question. */
export function applyCountingPreset(rule, presetId) {
  const preset = countingPresets.find(item => item.id === presetId);
  if (!preset?.rule || preset.kind === "guide") return { ...rule };
  const settings = presetFields.filter(field => Object.hasOwn(preset.rule, field));
  return { ...rule, ...Object.fromEntries(settings.map(field => [field, preset.rule[field]])) };
}
