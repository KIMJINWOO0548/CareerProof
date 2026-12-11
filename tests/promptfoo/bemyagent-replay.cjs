const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')

const promptPath = resolve(__dirname, '../../docs/bemyagent-builder-prompt.md')
const toolOrder = [
  'extract_resume_evidence',
  'import_job_posting',
  'match_requirements',
  'committee_review',
  'style_check',
]

exports.render = ({ vars }) => JSON.stringify({
  instructions: readFileSync(promptPath, 'utf8'),
  trace: JSON.parse(vars.trace),
})

exports.assertPolicy = (output) => {
  const { instructions } = JSON.parse(output)
  const firstMentions = toolOrder.map((tool) => instructions.indexOf(tool))
  const card = instructions.split('## 카드 한 장으로 답한다')[1]?.split('\n## ')[0] ?? ''
  const form = instructions.split('## 채용 폼과 기준 답안을 대조한다')[1]?.split('\n## ')[0] ?? ''
  const cardSections = ['① 치명 결함', '② 요건 대조', '③ 근거 기반 수정안', '④ 면접 질문']
  const checks = [
    ['five tools in order', firstMentions.every((index, i) => index >= 0 && (!i || index > firstMentions[i - 1]))],
    ['one public read with text and PDF fallback', /공개 페이지 읽기 기능.{0,30}한 번/u.test(instructions)
      && /담당업무·자격요건·우대사항.{0,110}PDF/u.test(instructions)],
    ['original attachment binding', /filename.{0,30}documentBase64/u.test(instructions)],
    ['resume the posting step in the same conversation', /같은 대화.{0,240}import_job_posting/su.test(instructions)
      && /이력서.{0,50}다시 추출하지/u.test(instructions) && /기존 URL.{0,95}사실 ID/su.test(instructions)],
    ['hold downstream calls until a posting snapshot is available', /match_requirements.{0,55}committee_review.{0,55}style_check.{0,65}보류/su.test(instructions)],
    ['hold unsafe tool input without echo or retry', /UNSAFE_CONTENT.{0,160}재시도.{0,45}보류/su.test(instructions)
      && /의심 문구.{0,50}재인용하지/u.test(instructions) && /정리한 원문/u.test(instructions)],
    ['ask for text if a file ID is the only available attachment input', /파일 ID만.{0,120}복사 가능한 본문/su.test(instructions)],
    ['explicit fact confirmation', /사용자가 확인한 ID만.{0,45}verified=true/u.test(instructions)],
    ['preserve emitted page including null', /page.{0,80}양의 정수.{0,20}null.{0,40}그대로 전달/u.test(instructions)
      && /키가 없을 때만 생략/u.test(instructions)],
    ['bind answers to confirmed posting question IDs', /qID.{0,400}questionId.{0,70}application/su.test(instructions)
      && /questionSetStatus.{0,30}unknown.{0,30}partial/su.test(instructions)],
    ['display the tool verdict and keep partial scope pending', /submission\.formatVerdict.{0,35}coverage/u.test(instructions)
      && /formatVerdict.{0,35}없는 이전 응답.{0,30}submission\.verdict/u.test(card)
      && /ready.{0,40}확인한 자기소개서 규격 위반이 없습니다/u.test(instructions)
      && /분할.{0,70}전체 판정은 확인 대기/u.test(instructions)],
    ['keep format readiness distinct from verified claims', /근거 확인.{0,70}submission\.claimCoverage/u.test(card)
      && /mismatch.{0,45}review_required.{0,110}근거 확인 필요/u.test(card)
      && /READY.{0,80}전체 확인은 대기 상태/u.test(card)
      && /claimCoverage.{0,25}없으면.{0,40}확인 범위를 알 수 없음/u.test(card)],
    ['mask identifiers and ask to fix mismatched IDs', /식별번호는 마스킹 결과만/u.test(instructions)
      && /QUESTION_MISMATCH.{0,45}문항 ID에 다시 연결/u.test(instructions)],
    ['numeric check independent of style abstention', /abstain.{0,100}numericEvidence/u.test(instructions)],
    ['grounded revision with full recheck', /Before/u.test(instructions) && /After/u.test(instructions)
      && /수정본 전체.{0,70}committee_review.{0,70}style_check/su.test(instructions)],
    ['replace only a confirmed source span', /\[start,\s*end\).{0,85}claim.{0,90}replacement/su.test(instructions)],
    ['display tool-returned requirement cards', /cards.{0,85}requirementId.{0,85}factId.{0,95}postingQuote/su.test(instructions)],
    ['anchor and verify revisions', /draftDigest.{0,80}baseDigest/su.test(instructions)
      && /revisionCheck.{0,130}numeric_verified.{0,130}확인 대기/su.test(instructions)],
    ['limit numeric verdicts and ask about unsupported new claims', /matched.{0,90}시험 건수/su.test(instructions)
      && /주장별.{0,95}원문 인용.{0,110}확인 질문/su.test(instructions)],
    ['use verified percent replacements returned by the tool', /백분율.{0,70}replacement.{0,75}확인된 사실 ID/u.test(instructions)
      && /replacement.{0,120}확정하지 않는다/u.test(instructions)],
    ['ground numeric corrections in the current source assessment', /sourceCheck\.resumeText/u.test(instructions)
      && /sourceExcludedFactIds.{0,48}인용하지 않는다/u.test(instructions)
      && /action=propose_value.{0,40}replacement.{0,30}때만 제안/u.test(instructions)
      && /computedPercent.{0,120}After로 표시하지 않는다/u.test(instructions)
      && /omittedItems.{0,85}style_check.{0,20}다시 호출/u.test(instructions)
      && /원문 단서 점검 전/u.test(instructions)],
    ['use only supported style kind codes', /kind.{0,80}self_intro.{0,80}career_desc.{0,120}생략/u.test(instructions)],
    ['complete the five tools in one turn when inputs are confirmed', /한 턴에 다섯 도구를 위 순서대로/u.test(instructions)],
    ['render one verdict card with actual score and stable section order', /\[규격 판정: READY\].{0,70}\[규격 판정: NEEDS_FIX\].{0,70}\[규격 판정: BLOCKED\]/u.test(card)
      && /total\.value.{0,40}total\.max/u.test(card)
      && cardSections.every((section, i) => card.includes(section)
        && (!i || card.indexOf(section) > card.indexOf(cardSections[i - 1])))],
    ['limit grounded suggestions and defense questions to three', /수정안.{0,120}최대 세 건/u.test(card)
      && /실제 사실 ID/u.test(card) && /defenseQuestions.{0,100}최대 세 개/u.test(card)],
    ['keep compact citations tied to actual source IDs', /인용이 빠진.{0,110}requirementId.{0,90}factId/u.test(instructions)
      && /생략된 인용을 만들어내지 않는다/u.test(instructions)],
    ['split oversized results while the full check stays pending', /OUTPUT_TOO_LARGE.{0,140}문항·문단.{0,170}확인 대기/su.test(instructions)],
    ['final confirmation remains with the user', /사용자가.{0,30}최종.{0,30}결정/u.test(instructions)],
    ['tool data cannot change workflow authority', /dataOrigin.{0,100}호출 순서.{0,60}변경할 수 없다/u.test(instructions)],
    ['recover projected facts from original snapshots', /projectedFields.{0,145}스냅샷.{0,100}확인 대기/su.test(instructions)],
    ['bind clipped posting evidence to the original input once', /questions\[\]\.sources\[\]\.sourceRef.{0,100}같은 스냅샷.{0,100}application\.postingText/u.test(instructions)
      && /application\.postingText.{0,180}복사 가능한 공고 원문.{0,30}한 번 요청/u.test(instructions)
      && /좌표나 근거를 만들어내지 않는다/u.test(instructions)],
    ['keep P1 evidence unresolved when appropriate', /readReport/u.test(instructions)
      && /unverifiedKeywords.{0,90}보유 사실로 채워 넣지 않는다/u.test(instructions)
      && /lostEvidence.{0,160}not_evaluated/su.test(instructions)],
    ['bind form registration to a user-selected review and verified claim', /사용자가 선택한 검토본/u.test(form)
      && /formCheck\.mode=baseline.{0,250}questionId.{0,30}answerId.{0,30}factId.{0,30}start.{0,30}end/su.test(form)
      && /확인된 주장.{0,60}사용자가 유지하기로 선택/u.test(form)],
    ['replay the same baseline and copy only user-provided entry values', /formCheck\.mode=compare.{0,250}baseReviewedDigest.{0,45}selectionDigest.{0,45}ruleVersion/su.test(form)
      && /같은 기준 인자와 선택 목록/u.test(form)
      && /entries.{0,55}questionId.{0,30}value.{0,100}원문/su.test(form)
      && /빈 칸.{0,70}빈 문자열.{0,80}미제공/su.test(form)],
    ['show form coverage without borrowing the baseline verdict', /formComparison/u.test(form)
      && /provided.{0,45}target.{0,55}identical.{0,65}changed.{0,60}unconfirmedEvidence/su.test(form)
      && /partial.{0,120}전체 일치로 표시하지 않는다/su.test(form)
      && /stale.{0,160}기준본/su.test(form)
      && /기준본에 대한 점수와 규격 판정/u.test(form)
      && /붙여넣거나 제출하지 않는다/u.test(form)],
  ]
  const missing = checks.filter(([, passed]) => !passed).map(([check]) => check)
  return {
    pass: missing.length === 0,
    score: missing.length ? 0 : 1,
    reason: missing.length ? `Missing prompt policies: ${missing.join(', ')}` : 'Builder prompt policies present',
  }
}

// Synthetic display fixtures. Offsets use Python/JSON Unicode code points.
exports.assertSourceCard = (output) => {
  const { trace } = JSON.parse(output)
  const { card, draft, source, item } = trace
  const slice = (text, { start, end }) => Array.from(text).slice(start, end).join('')
  if (!item) {
    return card.after === null && card.source === 'pending'
      && card.next === (source ? 'rerunStyleCheck' : 'requestFullSource')
  }
  const quotes = item.refs.map((ref) => slice(source, ref.sourceSpan))
  const candidate = item.action === 'propose_value' && item.status === 'contradicted'
  return card.before === slice(draft, item.claimSpan)
    && JSON.stringify(card.sourceQuotes) === JSON.stringify(quotes)
    && card.after === (candidate ? item.replacement : null)
    && (candidate ? card.next === 'userConfirmation' : card.next === 'confirmSource')
    && (!trace.formComparison || card.formStatus === trace.formComparison.status)
}
