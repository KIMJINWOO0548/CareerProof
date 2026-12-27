// All public offsets are half-open Unicode code-point offsets in the original text.
const graphemes = new Intl.Segmenter('ko', { granularity: 'grapheme' });
const sentences = new Intl.Segmenter('ko', { granularity: 'sentence' });
const utf8 = new TextEncoder();
const emoji = /[\p{Emoji_Presentation}\p{Regional_Indicator}\uFE0F\u20E3]/u;

let cp949Membership;

function cp949Bytes(characters) {
  if (!cp949Membership) {
    cp949Membership = Uint8Array.from(atob(CP949_BITMAP), byte => byte.charCodeAt(0));
  }
  let bytes = 0;
  for (const character of characters) {
    const point = character.codePointAt(0);
    if (point < 128) {
      bytes++;
    } else if ((cp949Membership[point >>> 3] & (1 << (point & 7))) !== 0) {
      bytes += 2;
    } else {
      return { bytes: null, unsupported: character };
    }
  }
  return { bytes, unsupported: null };
}

/** Counts against all configured limits. Only an enabled byte limit blocks on an unencodable scalar. */
export function countText(text, rule = {}) {
  let logical = text.replace(/\r\n?/g, '\n');
  const lines = logical ? logical.split('\n').length : 0;
  if (rule.normalize === 'NFC') logical = logical.normalize('NFC');
  if (rule.includeSpaces === false) logical = logical.replaceAll(' ', '');
  const newline = { count_1: '\n', count_2: '\r\n', strip: '' }[rule.newline ?? 'count_1'];
  let chars = 0;
  let forbiddenEmoji = null;
  for (const { segment } of graphemes.segment(logical)) {
    if (segment === '\n') {
      chars += newline.length;
      continue;
    }
    let width = rule.charUnit === 'utf16' ? segment.length : 1;
    if (emoji.test(segment)) {
      if (rule.emojiPolicy === 'count_1') width = 1;
      if (rule.emojiPolicy === 'count_2') width = 2;
      if (rule.emojiPolicy === 'forbid') forbiddenEmoji ??= segment;
    }
    chars += width;
  }
  const encodedText = logical.replaceAll('\n', newline);
  const { bytes, unsupported } = rule.byteEncoding === 'cp949'
    ? cp949Bytes(encodedText)
    : { bytes: utf8.encode(encodedText).length, unsupported: null };
  const violations = [];
  if (forbiddenEmoji) violations.push(`규칙에서 허용하지 않는 이모지(${forbiddenEmoji})가 있습니다.`);
  if (unsupported && rule.maxBytes != null) {
    violations.push(`CP949로 표현할 수 없는 문자(${unsupported})가 있습니다.`);
  }
  let ratio = 0;
  for (const [value, limit, unit] of [
    [chars, rule.maxChars, '자'], [bytes, rule.maxBytes, '바이트'], [lines, rule.maxLines, '줄'],
  ]) {
    if (limit == null || value == null) continue;
    ratio = Math.max(ratio, value / limit);
    if (value > limit) violations.push(`${value - limit}${unit} 초과했습니다.`);
  }
  let status = 'ok';
  if (violations.length) status = 'over';
  else if (ratio === 1) status = 'full';
  else if (ratio >= 0.9) status = 'near';
  return { chars, bytes, lines, violations, status, ratio, unsupported };
}

const stockPhrases = /이를 통해|이러한 경험을 (?:통해|바탕으로)|이를 바탕으로|끊임없(?:이|는)|최선을 다하|귀사의 발전에 기여/gu;
const endForm = /(했습니다|하였습니다|됐습니다|되었습니다|하겠습니다|합니다|됩니다|입니다|있습니다|습니다)(?:[.!?。！？…"'”’」』)\]]*)$/u;
const equivalentEndings = new Map([["하였습니다", "했습니다"], ["되었습니다", "됐습니다"]]);
const formatSymbols = /[·→•]|^\s*[-*]\s/gu;
const fallingResult = /단축|감소|줄[였이]|낮[췄춘추]/u;
const risingResult = /증가|늘[렸리]|높[였이]/u;
const specificity = [
  { key: 'action', cues: [/구현|개발/u, /설계/u, /분석|조사/u, /연동|연결/u, /수정|조정|개선/u, /재현/u, /측정/u, /정리/u, /작성/u], question: '직접 수행한 행동은 무엇인가요?' },
  { key: 'role', cues: [/제가|저는|담당|맡[아았은]|역할|기여 범위|팀원으로/u], question: '본인이 맡은 범위를 확인할 수 있나요?' },
  { key: 'constraint', cues: [/제약|한계/u, /오류|결함|에러|버그/u, /실패/u, /충돌/u, /타임아웃|시간 초과/u, /병목/u, /문제|원인/u], question: '어떤 제약이나 시행착오가 있었나요?' },
  { key: 'result', cues: [/검증|확인|점검/u, /통과/u, /측정/u, /테스트|시험|검사/u, fallingResult, risingResult], question: '결과나 검증 방법을 뒷받침할 근거가 있나요?' },
];

// The writing loop uses the same tokenization for its independent fact-preservation check.
const genericCues = new Set((
  '제가 저는 직접 당시 위해 통해 해당 대해 관련 이러 그러 가장 새로 함께 스스로 우리 이후 이전 바탕 ' +
  '프로젝트 업무 경험 팀원 역할 담당 책임 수행 참여 진행 기여 활동 활용 사용 기록 작성 도입 확인 ' +
  '성공 성과 결과 성장 공유 완료 실행 개발 구현 적용 해결 개선 노력 기술 역량 지원 상황 과정 부분 목적 ' +
  '정리 관리 분석 검토 계획 비교 점검 준비 학습 진행 기획 설계 협업 방법 사례 내용 기간 시간 사용 방식 ' +
  'i we a an and or of the to for my our in on by as is was with from at project team work done ms s mb gb kb'
).split(/\s+/));
const cueAliases = new Map([['시험', '테스트'], ['에러', '오류'], ['버그', '결함'], ['문서화', '문서']]);
const latinTokens = /[A-Za-z][A-Za-z0-9]*(?:(?:[._/-][A-Za-z0-9]+)|(?:[+#]+[0-9]*))*/gu;
const particle = /(?:으로부터|에게서|에서도|에서는|으로는|에서|에게|부터|까지|처럼|으로|에는|과의|와의|은|는|이|가|을|를|에|로|와|과|도|만|의)$/u;
const actionEnding = /(?:하였습니다|했습니다|하겠습니다|하였으며|했으며|하였고|합니다|하였다|했다|했어요|하며|하여|해서|하고|했고|하는|하던|했던|하기|했을|한|해)$/u;

export function latinWords(text) {
  return text.normalize('NFKC').match(latinTokens) ?? [];
}

export function contentCues(text) {
  const cues = new Set(latinWords(text).map(word => word.toLowerCase()).filter(word => !genericCues.has(word)));
  for (const matched of text.normalize('NFKC').match(/[가-힣]+/gu) ?? []) {
    const stem = matched.replace(particle, '').replace(actionEnding, '');
    if (/^(?:배우|배웠|있습니|있었|했습니|합니|하였|했으며|됩니다|위하|이러한|그래서)/u.test(stem)) continue;
    if (stem.length >= 2 && !genericCues.has(stem)) cues.add(cueAliases.get(stem) ?? stem);
  }
  return cues;
}

const nonProse = /^\s*(?:[-*+•·]\s|\d+[.)]\s|>|["“‘「『])/u;

function splitSentences(text) {
  const parts = [];
  let paragraph = 0;
  for (const line of text.matchAll(/[^\r\n]+|(?:\r\n|[\r\n])+/gu)) {
    if (!line[0].trim()) {
      if (!/^(?:\r\n|[\r\n])$/u.test(line[0])) paragraph++;
      continue;
    }
    const prose = !nonProse.test(line[0]);
    for (const { segment, index } of sentences.segment(line[0])) {
      const body = segment.trim();
      if (!body) continue;
      const start = line.index + index + segment.length - segment.trimStart().length;
      parts.push({ text: body, start, end: start + body.length, paragraph, prose });
    }
    if (!prose) paragraph++;
  }
  return parts;
}

function pointOffsets(text) {
  const offsets = new Uint32Array(text.length + 1);
  let unit = 0;
  let point = 0;
  for (const char of text) {
    offsets[unit] = point++;
    unit += char.length;
  }
  offsets[unit] = point;
  return offsets;
}

function canonical(text) {
  return text.normalize('NFC').replace(/\s+/gu, ' ').trim();
}

const measurement = /(?<![a-z\d.,])[-+−]?\d+(?:,\d{3})*(?:\.\d+)?(?:\s*(?:%p|%|ms|µs|μs|s|fps|qps|MB|GB|KB|퍼센트|밀리초|초|시간|개월|년|만\s*건|건|회|명|개|배))?(?![a-z\d])/giu;
const metricName = /\bp\d{2}(?:\.\d+)?\b/giu;
const scopeStop = /^(?:동료|팀원|팀이|팀은|본인|측정|응답|속도|지연|수치|시간|기준|처리|작성|인사이트|역량)$/u;
const otherSubject = /(?:^|\s)(?:동료|팀원|다른\s*(?:팀|개발자))(?:들)?(?:가|은|는|이)(?=\s|$)/u;
const selfSubject = /(?:^|\s)(?:제가|저는|본인이)(?=\s|$)/u;
const teamSubject = /(?:^|\s)(?:저희\s+)?팀(?:이|은|에서)(?=\s|$)/u;
const clauseBoundary = /[;；]\s*|(?:[,，]\s*|(?<=고|며|지만)\s+)(?=제가|저는|본인이|동료|팀원|다른\s*(?:팀|개발자)|팀(?:이|은|에서))/u;

function actorOf(text) {
  const self = selfSubject.test(text);
  if (otherSubject.test(text)) return self ? 'mixed' : 'other';
  return !self && teamSubject.test(text) ? 'team' : 'self';
}

function observations(parts) {
  return parts.flatMap(part => part.text.split(clauseBoundary).map(raw => {
    const text = canonical(raw);
    const korean = [...contentCues(text)].filter(word => /^[가-힣]{2,}$/u.test(word) && !scopeStop.test(word));
    const identifiers = latinWords(text).filter(word => /[a-z][A-Z]|[a-z\d]_[a-z\d]/u.test(word));
    const scope = [...new Set([...korean, ...identifiers.map(word => word.toLowerCase())])];
    const topics = scope.filter(word => !specificity.some(axis => axis.cues.some(pattern => pattern.test(word))));
    const amounts = (text.normalize('NFKC').match(measurement) ?? []).map(value => value.toLowerCase().replace(/[\s,]/gu, '').replace('−', '-'));
    const metrics = (text.match(metricName) ?? []).map(value => value.toLowerCase());
    const direction = fallingResult.test(text) ? 'falling' : risingResult.test(text) ? 'rising' : null;
    const qualifier = /하지\s*않|못했|미수행/u.test(text) ? 'negative'
      : /할\s*계획|착수\s*예정|할\s*예정/u.test(text) ? 'planned' : null;
    return { text, scope, topics, amounts, metrics, actor: actorOf(text), direction, qualifier };
  }));
}

// Preserve UTF-16 sentence ranges for the textarea, including after emoji and CRLFs.
export function sentenceObservations(text) {
  return splitSentences(text).map(part => ({ ...part, statements: observations([part]) }));
}

export function agreesWithFact(draft, fact) {
  if (draft.actor === 'mixed' || draft.actor !== fact.actor || draft.qualifier !== fact.qualifier ||
      (draft.direction && fact.direction && draft.direction !== fact.direction) ||
      draft.metrics.some(metric => !fact.metrics.includes(metric))) return false;
  if (draft.amounts.length && (draft.amounts.length !== fact.amounts.length ||
      draft.amounts.some((amount, index) => amount !== fact.amounts[index]))) return false;
  const sharedScope = fact.scope.filter(word => draft.scope.includes(word));
  if (sharedScope.length && draft.text.includes(fact.text)) return true;
  const sharedTopics = fact.topics.filter(word => draft.topics.includes(word)).length;
  if (draft.amounts.length) {
    return sharedTopics >= Math.max(1, Math.min(fact.topics.length, 2));
  }
  return sharedTopics > 0 || sharedScope.length >= 2;
}

function coveredAxes(parts, facts) {
  const byCue = new Map();
  for (const fact of facts) {
    if (fact.verified !== true || typeof fact.text !== 'string') continue;
    for (const proof of observations(splitSentences(fact.text))) {
      proof.id = fact.id;
      for (const cue of proof.scope) {
        if (!byCue.has(cue)) byCue.set(cue, []);
        byCue.get(cue).push(proof);
      }
    }
  }

  const axes = new Set();
  const factIds = new Set();
  for (const draft of observations(parts)) {
    const candidates = new Set(draft.scope.flatMap(cue => byCue.get(cue) ?? []));
    for (const fact of candidates) {
      if (!agreesWithFact(draft, fact)) continue;
      for (const axis of specificity) {
        if (axis.key === 'result' && fact.amounts.length && !draft.amounts.length) continue;
        if (axis.cues.some(cue => cue.test(draft.text) && cue.test(fact.text))) {
          axes.add(axis.key);
          factIds.add(fact.id);
        }
      }
    }
  }
  return { axes, factIds };
}

const connector = /^(또한|특히|뿐만\s+아니라)(?=[\s,，]|$)/u;
const abstractPhrase = /인사이트(?:를|의)?\s*(?:도출|발굴)|역량(?:을|의)?\s*(?:함양|제고)/gu;
const throughPhrase = /(?<![\p{L}\p{N}·-])[\p{L}\p{N}][\p{L}\p{N}·-]*[을를][ \t]+통해(?=[ \t])/gu;
const objectParticle = /[\p{L}\p{N}][을를](?=[\s,，]|$)/u;

function endingOf(part) {
  const ending = part.prose ? part.text.match(endForm)?.[1] : undefined;
  return equivalentEndings.get(ending) ?? ending;
}

function hasConcreteOutcome(text) {
  const outcome = text.match(measurement)?.some(amount => /[a-z가-힣%]/iu.test(amount)) ||
    fallingResult.test(text) || risingResult.test(text) || /통과|해결|사라졌/u.test(text);
  return Boolean(outcome && specificity[0].cues.some(action => action.test(text)));
}

function markParagraphStyle(parts, add, patternHits, clicheHits) {
  const paragraphs = new Map();
  for (const [index, part] of parts.entries()) {
    if (!part.prose) continue;
    if (!paragraphs.has(part.paragraph)) paragraphs.set(part.paragraph, []);
    paragraphs.get(part.paragraph).push({ ...part, index });
  }

  for (const paragraph of paragraphs.values()) {
    const openers = new Map();
    for (const [index, part] of paragraph.entries()) {
      const phrase = part.text.match(connector)?.[0];
      if (phrase) {
        const key = canonical(phrase);
        if (!openers.has(key)) openers.set(key, []);
        openers.get(key).push({ index, end: part.start + phrase.length });
      }
      const phrases = [...part.text.matchAll(abstractPhrase)];
      if (!phrases.length || hasConcreteOutcome(`${part.text} ${paragraph[index + 1]?.text ?? ''}`)) continue;
      for (const match of phrases) {
        const start = part.start + match.index;
        add(start, start + match[0].length, 'abstract_phrase', '어떤 행동이나 결과를 뜻하는지 구체적으로 써 보세요.');
      }
      clicheHits.add(part.index);
    }

    for (const hits of openers.values()) {
      const repeated = new Set();
      for (let index = 0; index + 2 < hits.length; index++) {
        if (hits[index + 2].index - hits[index].index <= 4) {
          for (const hit of hits.slice(index, index + 3)) repeated.add(hit);
        }
      }
      for (const hit of repeated) {
        const part = paragraph[hit.index];
        patternHits.add(part.index);
        add(part.start, hit.end, 'repeated_connector', '가까운 문장에서 같은 접속 표현으로 시작합니다.');
      }
    }

    if (paragraph.length < 5) continue;
    const lengths = paragraph.map(part => [...graphemes.segment(part.text)].length);
    const mean = lengths.reduce((sum, length) => sum + length, 0) / lengths.length;
    const variance = lengths.reduce((sum, length) => sum + (length - mean) ** 2, 0) / lengths.length;
    if (Math.sqrt(variance) / mean <= 0.15) {
      for (const part of paragraph) patternHits.add(part.index);
      add(paragraph[0].start, paragraph.at(-1).end, 'uniform_sentence_lengths', '문장 길이가 비슷하게 이어집니다. 내용에 맞게 문장을 나누거나 이어 보세요.');
    }
  }
}

/** Local, uncalibrated writing feedback. A fact contributes only when confirmed and present in the draft. */
export function scoreText(text, { kind = 'self_intro', facts = [] } = {}) {
  const parts = splitSentences(text);
  const emptyAxes = { pattern: null, cliche: null, specificity_deficit: null };
  const result = {
    total: null, axes: emptyAxes, highlights: [], questions: [], factIds: [],
    abstain: true, calibrated: false, confidence: 'low', version: 'ko-rules-3',
  };
  if (!parts.length || !['self_intro', 'career_desc'].includes(kind)) return result;

  const offsets = pointOffsets(text);
  const add = (start, end, rule, reason) => result.highlights.push({
    start: offsets[start], end: offsets[end], rule, reason,
  });
  const patternHits = new Set();
  const clicheHits = new Set();
  for (const [index, part] of parts.entries()) {
    for (const match of part.text.matchAll(stockPhrases)) {
      add(part.start + match.index, part.start + match.index + match[0].length,
        'cliche_phrase', '자주 쓰이는 표현입니다. 연결되는 행동이나 근거를 확인하세요.');
      clicheHits.add(index);
    }
    const through = part.prose ? [...part.text.matchAll(throughPhrase)] : [];
    const lastThrough = through.at(-1);
    if (through.length > 1 && objectParticle.test(part.text.slice(lastThrough.index + lastThrough[0].length))) {
      add(part.start + through[0].index, part.start + lastThrough.index + lastThrough[0].length,
        'nested_through', '수단을 나타내는 표현이 한 문장에 겹칩니다. 수행한 일을 동사로 직접 써 보세요.');
      clicheHits.add(index);
    }
    if (kind === 'self_intro' && [...part.text.matchAll(formatSymbols)].length >= 3) {
      patternHits.add(index);
      add(part.start, part.end, 'symbol_density', '한 문장에 열거 기호가 여러 번 나타납니다.');
    }
  }
  for (let start = 0; start < parts.length;) {
    const ending = endingOf(parts[start]);
    let end = start + 1;
    while (ending && end < parts.length && parts[end].paragraph === parts[start].paragraph && endingOf(parts[end]) === ending) end++;
    if (end - start >= 3) {
      for (let i = start; i < end; i++) patternHits.add(i);
      add(parts[start].start, parts[end - 1].end, 'repeated_ending', '세 문장 이상이 같은 종결 표현으로 끝납니다.');
    }
    start = end;
  }

  const supported = coveredAxes(parts, facts);
  result.factIds = facts.map(fact => fact.id).filter(id => supported.factIds.has(id));
  const missing = specificity.filter(({ key }) => !supported.axes.has(key));
  result.questions = missing.map(({ question }) => question);
  result.abstain = countText(text.trim(), { normalize: 'NFC' }).chars < 300;
  if (!result.abstain) markParagraphStyle(parts, add, patternHits, clicheHits);
  const pattern = 30 * patternHits.size / parts.length;
  const cliche = 30 * clicheHits.size / parts.length;
  const deficit = 40 * missing.length / specificity.length;
  result.axes = {
    pattern: Math.round(pattern * 10) / 10, cliche: Math.round(cliche * 10) / 10, specificity_deficit: deficit,
  };
  result.total = Math.round(pattern + cliche + deficit);
  result.highlights.sort((a, b) => a.start - b.start || a.end - b.end);
  result.confidence = result.abstain ? 'low' : 'unassessed';
  return result;
}

// Each set bit marks a BMP scalar that encodes to two bytes in strict CP949.
// Generated from Python 3.12's cp949 encoder for U+0080..U+FFFF. ASCII uses one byte.
// ICU builds differ in whether TextDecoder('euc-kr') supports the CP949 extensions.
const CP949_BITMAP =
  'AAAAAAAAAAAAAAAAAAAAAAAAAACSZd/3QACBwUAAgUEAAAIAwAAOgQcODADAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAIAAAS8AAAAAAAAAAAAAAAAAAAAAAAAAAAAA/v/7A/7/+wMAAAAAAAACAP//////////AgAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAIDNjAA0IAAAAAAAAEIAeAAAAABAAAAAAAAAAAAAACAJIAEYIAAAAABh4/wP/AwAA/wMAAAAA' +
  'AAAUAAAAAACNiQJkoV8wMAAABAAzDAAAzAAAAiAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAA/3/w/wcAAPD//z8AAAD///8DAAAP8P////////8PAAAAAAAAAAAEAPsDzDDDyQMAAAAAAGDAAFAAAAAA' +
  'BQAAALs3AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/87AAAAAAD+////////////DwD+////////////fwAAAAAAAAD+////////////' +
  '/38AAAAAAAAAAAAAAAAAAP///x8AAAAAAAAAAP///48AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB//////////' +
  '/4dJOQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAiy9yQwAgBAss6EDjACjIQERZN0l2eUAE' +
  'kyzwozgAxQgC7gMAAIBQNcjhIx4AgknEWq1CKQDAYIAcRpqkA8AqBUQqRtbaPQAIiIMgFCAAcAEhIAIDADCsQCCGYkSgIACK' +
  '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' +
  'DQEAFQAAAAAAQKCAQAFQAQQgAIAEAAgEEAAAAAGQBEogAACADABCCEEwjCoOCYXABinEQAAIEAAGgDCyAgE4IYAADQMgBEAJ' +
  'EgAAgBAEBIDKiEgAAgYEJAEABAAIABABDVXIqSgkUgwAADFITWIvAqAwKEF7BQXSlKhEGMJswkUXQNEuARkIAgLCABVAkJEg' +
  'AQRNBAAAAAAAAAAAAAAAAAAAAAAAAICAQhUgBAIMAAYEFABgh5/ZuZ8FClRdJBA4sCVIAAAAAAAAAAAAUAiZACAEAAIIAQhE' +
  'QJgAKAqBCAAAhAFAAAQhAJQHAIIBAFAAgiQAAAAcAAABPASAAAgASSgCPPjAhgjLMGIAoAQAAAAAAAAYSKEHACRAEgBALIUi' +
  'b6mz5g9AJlGGbDtyC+KktZ+FIgJMhSMBAgQAQAIhICAEACQCgCAEAAB+BAAEFqABgCoEEADYMgCB+oMxiAQgAAAgh0AAABCE' +
  'IQKASHQAAAApAEoRAADIAgCQBAAQBAAREAABxVfJAAAALRAIAEAgUAAQUASIMAEACAACQBIAQAAQAAABIAggARAABggAAACg' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAJih4BOCECGIAEcBAGAAAAAAAAEAJEBIgVOAH4HATpIWBsMBuIBYII' +
  '83pgGgyHxQrBAEpSgAAFIhQBQlAGIpAEAKgAAAEpAABACAgQAABIiG8VjwEAIAELQHAQRaCIAAAAAAAAAIECAJAAAJgG4BBw' +
  'CBYJQQEBAAAgOpYAAAAAAAAAQCIgcRoCAgAnogAgAoACwQACAAjBACkgoIwkBgAAAAAAAAABAAEAABgBIEAAAAAAAASABAIQ' +
  'PoAQBACAAAAAQAKAAEgAAAACQAAQAQAAACAlACAABAiAAoAAAAAAAAAAAAAAAAAAAAAAAKACWAAAAgAIQAEACAAAAiADEAQA' +
  'AAAAAACCEAAQAIAAAAAEBwAAAEQAAAAAAAAAAAAAIKIAAIygIAAwSAhgElkAARAAgEEIAAEAAAgATASAghSAAAAgIRAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/////////////////////////////////////////////////////' +
  '////////////////////////////////////////////////////////////////////////////////////////////////' +
  '////////////////////////////////////////////////////////////////////////////////////////////////' +
  '////////////////////////////////////////////////////////////////////////////////////////////////' +
  '////////////////////////////////////////////////////////////////////////////////////////////////' +
  '////////////////////////////////////////////////////////////////////////////////////////////////' +
  '////////////////////////////////////////////////////////////////////////////////////////////////' +
  '////////////////////////////////////////////////////////////////////////////////////////////////' +
  '////////////////////////////////////////////////////////////////////////////////////////////////' +
  '////////////////////////////////////////////////////////////////////////////////////////////////' +
  '////////////////////////////////////////////////////////////////////////////////////////////////' +
  '////////////////////////////////////////////////////////////////////////////////////////////////' +
  '////////////////////////////////////////////////////////////////////////////////////////////////' +
  '////////////////////////////////////////////////////////////////////////////////////////////////' +
  '////////////////////////////////////////////////////////////////////////////////////////////////' +
  '////////////////////////////////////////////////////////////////////////////////////////////////' +
  '////////////////////////////////////////////////////////////////////////////////////////////////' +
  '////////////////////////////////////////////////////////////////////////////////////////////////' +
  '////////////////////////////////////////////////////////////////////////////////////////////////' +
  '////////////////////////////////////////////////////////////////////////////////DwAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////////////////////////////' +
  '////////////DwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/v////////////9/AAAAAAAAAAAAAAAAAAAAAG8AAAA=';
