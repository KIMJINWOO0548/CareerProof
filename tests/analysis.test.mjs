import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import { countText, scoreText } from '../frontend/analysis.js';

test('character, byte and logical-line limits are independent', () => {
  for (const separator of ['\r', '\n', '\r\n']) {
    const source = '가 A' + separator + '나';
    const one = countText(source, { byteEncoding: 'cp949' });
    assert.deepEqual([one.chars, one.bytes, one.lines], [5, 7, 2]);
    const two = countText(source, { newline: 'count_2', maxLines: 1 });
    assert.deepEqual([two.chars, two.bytes, two.lines], [6, 10, 2]);
    assert.equal(two.status, 'over');
    assert.deepEqual(countText(source, { newline: 'strip', includeSpaces: false }).chars, 3);
  }
  assert.equal(countText('').lines, 0);
  assert.equal(countText('가\n', { newline: 'strip' }).lines, 2);
  assert.equal(countText('가\t 나', { includeSpaces: false }).chars, 3);
});

test('normalization, grapheme width, native UTF-16 width and emoji policy', () => {
  const family = '👩‍👩‍👦';
  assert.equal(countText(family).chars, 1);
  assert.equal(countText(family, { charUnit: 'utf16' }).chars, family.length);
  assert.equal(countText(family, { charUnit: 'utf16', emojiPolicy: 'count_2' }).chars, 2);
  assert.equal(countText('🇰🇷', { emojiPolicy: 'count_1' }).chars, 1);
  assert.equal(countText('1️⃣', { emojiPolicy: 'forbid' }).status, 'over');
  assert.equal(countText('1', { emojiPolicy: 'forbid' }).status, 'ok');
  const decomposed = '가'.normalize('NFD');
  assert.equal(countText(decomposed).chars, 1);
  assert.equal(countText(decomposed).bytes, 6);
  assert.equal(countText(decomposed, { normalize: 'NFC' }).bytes, 3);
  assert.equal(countText(decomposed, { normalize: 'NFC', byteEncoding: 'cp949' }).bytes, 2);
});

test('strict CP949 covers extended Hangul and rejects unmappable scalars', () => {
  assert.equal(countText('A갂힣漢€', { byteEncoding: 'cp949' }).bytes, 9);
  for (const scalar of ['😀', '\uE000', '₩', '\u0081']) {
    const optional = countText(scalar, { byteEncoding: 'cp949', maxChars: 5 });
    assert.equal(optional.bytes, null);
    assert.deepEqual(optional.violations, []);
    assert.equal(countText(scalar, { byteEncoding: 'cp949', maxBytes: 100 }).status, 'over');
  }
});

test('largest limit ratio drives exact 90%, 100%, overflow and unrounded thresholds', () => {
  assert.equal(countText('x'.repeat(449), { maxChars: 500 }).status, 'ok');
  assert.equal(countText('x'.repeat(450), { maxChars: 500 }).status, 'near');
  assert.equal(countText('가나', { maxChars: 9, maxBytes: 6 }).status, 'full');
  assert.equal(countText('가나', { maxChars: 9, maxBytes: 5 }).status, 'over');
});

const fixtureURL = new URL('./fixtures/style-smoke.json', import.meta.url);
const smoke = JSON.parse(await readFile(fixtureURL, 'utf8'));
for (const row of smoke) {
  test('synthetic style fixture: ' + row.id, () => {
    const facts = [
      { id: 'F-1', text: row.verified ?? '', verified: true },
      { id: 'F-2', text: row.unverified ?? '', verified: false },
    ];
    const options = { kind: row.kind, facts };
    const value = scoreText(row.text, options);
    assert.deepEqual(value, scoreText(row.text, options));
    assert.equal(value.abstain, true);
    assert.equal(value.calibrated, false);
    assert.equal(value.total, row.total);
    if (row.rule) assert.ok(value.highlights.some(h => h.rule === row.rule));
  });
}

test('highlights map to original Unicode code points and merge repeated-ending runs', () => {
  const text = '😀 이를 통해 분석했습니다.\r\n테스트를 작성했습니다. 문제를 수정했습니다. 결과를 확인했습니다.';
  const { highlights } = scoreText(text);
  const word = highlights.find(h => h.rule === 'cliche_phrase');
  assert.equal([...text].slice(word.start, word.end).join(''), '이를 통해');
  assert.equal(highlights.filter(h => h.rule === 'repeated_ending').length, 1);
});

test('300 normalized graphemes marks the reference threshold for supported prose only', () => {
  assert.equal(scoreText('가'.repeat(299) + ' ').abstain, true);
  assert.equal(scoreText('가'.normalize('NFD').repeat(300)).abstain, false);
  assert.equal(scoreText('가'.repeat(300), { kind: 'resume_form' }).abstain, true);
});

test('a paraphrase preserves the quantified result on the same measurement', () => {
  const fact = { id: 'F-1', text: '주문 조회 p95를 120ms에서 85ms로 낮췄습니다.', verified: true };
  const quoted = scoreText(fact.text, { facts: [fact] });
  const paraphrased = scoreText('주문 조회의 p95 응답 시간을 120 ms에서 85 ms로 줄였습니다.', { facts: [fact] });
  assert.equal(quoted.axes.specificity_deficit, 30);
  assert.equal(paraphrased.axes.specificity_deficit, 30);
  assert.deepEqual(paraphrased.factIds, ['F-1']);
  assert.notEqual(paraphrased.version, 'ko-rules-1');
});

test('reversed values, shifted targets, and misattributed results receive no credit', () => {
  const facts = [{ id: 'F-1', text: '동료가 주문 조회 p95를 120ms에서 85ms로 낮췄습니다.', verified: true }];
  for (const text of [
    '동료가 주문 조회 p95를 85ms에서 120ms로 낮췄습니다.',
    '동료가 주문 조회 p95를 120ms에서 85ms로 높였습니다.',
    '동료가 결제 승인 p95를 120ms에서 85ms로 줄였습니다.',
    '제가 주문 조회 p95를 120ms에서 85ms로 낮췄습니다.',
    '동료가 테스트를 작성했고 제가 주문 조회 p95를 120ms에서 85ms로 낮췄습니다.',
    '동료가 주문 조회 p99를 120ms에서 85ms로 낮췄습니다.',
  ]) {
    const result = scoreText(text, { facts });
    assert.equal(result.axes.specificity_deficit, 40, text);
    assert.deepEqual(result.factIds, [], text);
  }
});

test('a generic shared action or tool and a supplied fact ID do not support a specificity axis', () => {
  const facts = [{ id: 'F-1', text: 'Redis로 주문 상세 캐시를 개발했습니다.', verified: true }];
  for (const text of ['F-1', '개발했습니다.', 'Redis로 개발했습니다.', 'Redis로 로그인 인증을 개발했습니다.']) {
    assert.equal(scoreText(text, { facts }).axes.specificity_deficit, 40, text);
  }
});

test('specificity only credits the dimensions expressed in the supported draft sentence', () => {
  const facts = [{ id: 'F-1', text: '제가 오류 재현을 담당하고 테스트를 작성했습니다.', verified: true }];
  const result = scoreText('오류를 다시 재현했습니다.', { facts });
  assert.deepEqual(result.factIds, ['F-1']);
  assert.equal(result.axes.specificity_deficit, 20);
});

test('number order is checked without units or spaces around Korean particles', () => {
  const facts = [{ id: 'F-1', text: '주문 조회 p95를 120에서85로 낮췄습니다.', verified: true }];
  assert.equal(scoreText('주문 조회의 p95를 120에서 85로 줄였습니다.', { facts }).axes.specificity_deficit, 30);
  assert.equal(scoreText('주문 조회 p95를 85에서120으로 낮췄습니다.', { facts }).axes.specificity_deficit, 40);
});

test('an explicit personal action performed on a team stays distinct from colleagues’ actions', () => {
  const text = '팀에서 제가 주문 조회 p95를 120ms에서 85ms로 줄였습니다.';
  const source = '제가 주문 조회 p95를 120ms에서 85ms로 낮췄습니다.';
  const fact = { id: 'F-1', text: source, verified: true };
  assert.ok(scoreText(text, { facts: [fact] }).factIds.includes(fact.id));
  const teamFact = { ...fact, text: source.replace('제가', '동료들이') };
  assert.equal(scoreText(text, { facts: [teamFact] }).axes.specificity_deficit, 40);
});

test('a specific identifier can support an action after rephrasing', () => {
  const facts = [{ id: 'F-1', text: 'orderLookup을 구현했습니다.', verified: true }];
  assert.equal(scoreText('orderLookup 모듈을 개발했습니다.', { facts }).axes.specificity_deficit, 30);
});

const filler = '수정 내용을 설명하는 문장과 앞서 보관한 작업 노트를 읽고 관련된 맥락을 문단에 보충합니다'.repeat(7);

test('repeated paragraph openers highlight the exact Korean phrase and count each sentence once', () => {
  const repeated = '또한, 먼저 로그를 작성했습니다. 또한 기록을 다시 작성했습니다. 또한 대조표를 작성했습니다.';
  const text = `😀 앞선 과정을 정리합니다.\r\n\r\n${repeated} ${filler}.`;
  const { highlights, axes } = scoreText(text);
  assert.deepEqual(highlights.filter(h => h.rule === 'repeated_connector').map(h => [...text].slice(h.start, h.end).join('')), ['또한', '또한', '또한']);
  assert.equal(axes.pattern, 18);
  const split = repeated.replaceAll('. ', '.\r\n\r\n');
  assert.ok(!scoreText(`${split} ${filler}.`).highlights.some(h => h.rule === 'repeated_connector'));
  assert.ok(!scoreText(repeated).highlights.some(h => h.rule === 'repeated_connector'));
});

test('abstract phrases are reported without duplicating a sentence penalty and concrete behavior can contextualize them', () => {
  const first = '이를 통해 인사이트를 도출하고 역량을 함양했습니다.';
  const unsupported = `${first} ${filler}.`;
  const { highlights, axes } = scoreText(unsupported);
  assert.deepEqual(highlights.filter(h => h.rule === 'abstract_phrase').map(h => [...unsupported].slice(h.start, h.end).join('')), ['인사이트를 도출', '역량을 함양']);
  assert.equal(axes.cliche, 15);
  const supported = `${first} 주문 조회 인덱스를 수정해 지연을 120ms에서 85ms로 줄였습니다. ${filler}.`;
  assert.ok(!scoreText(supported).highlights.some(h => h.rule === 'abstract_phrase'));
  assert.ok(scoreText(`${first}\r\n\r\n${filler}.`).highlights.some(h => h.rule === 'abstract_phrase'));
  assert.ok(!scoreText(first).highlights.some(h => h.rule === 'abstract_phrase'));
});

test('uniform sentence lengths are flagged in long paragraphs and skipped for uneven prose, lists, and quotations', () => {
  const sentence = '개별 기록을 대조하며 공개된 자료에 적힌 순서가 실무 기록과 일치하는지 동료와 함께 차분하게 확인했습니다.';
  const prose = Array(6).fill(sentence).join(' ');
  assert.equal(scoreText(prose).abstain, false);
  assert.ok(scoreText(prose).highlights.some(h => h.rule === 'uniform_sentence_lengths'));
  const uneven = Array.from({ length: 6 }, (_, i) => i % 2 === 0 ? sentence + ' 다시 읽습니다.' : sentence).join(' ');
  assert.ok(!scoreText(uneven).highlights.some(h => h.rule === 'uniform_sentence_lengths'));
  for (const prefix of ['- ', '> ']) {
    const marked = Array(6).fill(prefix + sentence).join('\n');
    assert.ok(!scoreText(marked).highlights.some(h => h.rule === 'uniform_sentence_lengths'));
  }
});
