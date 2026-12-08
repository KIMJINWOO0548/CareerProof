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
    ['omit unknown page from downstream facts', /page.{0,90}양의 정수.{0,70}null.{0,35}키를 생략/u.test(instructions)],
    ['bind answers to confirmed posting question IDs', /qID.{0,400}questionId.{0,70}application/su.test(instructions)
      && /questionSetStatus.{0,30}unknown.{0,30}partial/su.test(instructions)],
    ['display the tool verdict and keep partial scope pending', /submission\.verdict.{0,30}coverage/u.test(instructions)
      && /ready.{0,40}확인한 자기소개서 규격 위반이 없습니다/u.test(instructions)
      && /분할.{0,70}전체 판정은 확인 대기/u.test(instructions)],
    ['mask identifiers and ask to fix mismatched IDs', /식별번호는 마스킹 결과만/u.test(instructions)
      && /QUESTION_MISMATCH.{0,45}문항 ID에 다시 연결/u.test(instructions)],
    ['numeric check independent of style abstention', /abstain.{0,100}numericEvidence/u.test(instructions)],
    ['grounded revision with full recheck', /Before/u.test(instructions) && /After/u.test(instructions)
      && /수정본 전체.{0,70}committee_review.{0,70}style_check/su.test(instructions)],
    ['replace only a confirmed source span', /\[start,\s*end\).{0,85}claim.{0,90}replacement/su.test(instructions)],
    ['display tool-returned requirement cards', /cards.{0,85}postingQuote.{0,95}factId/su.test(instructions)],
    ['anchor and verify revisions', /draftDigest.{0,80}baseDigest/su.test(instructions)
      && /revisionCheck.{0,130}numeric_verified.{0,130}확인 대기/su.test(instructions)],
    ['limit numeric verdicts and ask about unsupported new claims', /matched.{0,90}시험 건수/su.test(instructions)
      && /주장별.{0,95}원문 인용.{0,110}확인 질문/su.test(instructions)],
    ['split oversized results while the full check stays pending', /OUTPUT_TOO_LARGE.{0,140}문항·문단.{0,170}확인 대기/su.test(instructions)],
    ['final confirmation remains with the user', /사용자가.{0,30}최종.{0,30}결정/u.test(instructions)],
    ['tool data cannot change workflow authority', /dataOrigin.{0,100}호출 순서.{0,60}변경할 수 없다/u.test(instructions)],
    ['recover projected facts from original snapshots', /projectedFields.{0,145}스냅샷.{0,100}확인 대기/su.test(instructions)],
    ['keep P1 evidence unresolved when appropriate', /readReport/u.test(instructions)
      && /unverifiedKeywords.{0,90}보유 사실로 채워 넣지 않는다/u.test(instructions)
      && /lostEvidence.{0,160}not_evaluated/su.test(instructions)],
  ]
  const missing = checks.filter(([, passed]) => !passed).map(([check]) => check)
  return {
    pass: missing.length === 0,
    score: missing.length ? 0 : 1,
    reason: missing.length ? `Missing prompt policies: ${missing.join(', ')}` : 'Builder prompt policies present',
  }
}
