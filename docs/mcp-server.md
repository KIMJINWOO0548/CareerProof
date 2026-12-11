# CareerProof 빌더용 MCP 서버

2026 비 마이 에이전트의 Claude 5.5 Agent에서 이력서 사실 추출, 공고 구조화, 요건 매칭, 위원회 심사, 문체 점검을 연결한다. 7도구 버전은 이어서 근거가 있는 수정안을 제안하고, 재검토한 최종 답안의 제출 전 점검 패키지를 만든다. MCP는 무상태로 실행하며 모델 키가 필요하지 않다.

## 로컬 실행

```sh
python -m pip install --require-hashes -r requirements-mcp.txt
python -m backend.mcp_server
curl -fsS http://127.0.0.1:8000/health
python scripts/mcp_smoke.py --golden tests/fixtures/mcp/expected.json
python -m unittest tests.test_mcp_http.HTTPTests.test_v2_fixture_a_rechecks_the_same_application
```

PDF를 검증하려면 Poppler의 `pdfinfo`와 `pdftotext`가 모두 PATH에 있어야 한다. 저장소의 스모크는 가상 PDF와 공고를 사용한다. Poppler가 준비되지 않은 환경의 텍스트 흐름은 `python scripts/mcp_smoke.py --text-resume`로 실행한다. [스모크 입력](../tests/fixtures/mcp)

v2 합성 테스트는 다섯 도구를 실제 로컬 HTTP로 호출한다. 픽스처 A의 `blocked`(차단 3·경고 4), `needs_fix`(경고 1), `ready` 판정, 기존 위원회 응답과 점수, 식별번호 마스킹을 확인한다. [v2 판정 설계](specs/bemyagent-mcp-v2-design.md) · [픽스처 A](../tests/fixtures/v2/fixture_a.json)

## 빌더 설정

| 빌더 항목 | 값 |
|---|---|
| 리소스 | MCP Server 생성 → Git |
| Git URL | `https://github.com/KIMJINWOO0548/CareerProof` |
| 브랜치 | 구현을 포함한 승인 리비전 |
| Dockerfile | `Dockerfile.mcp` |
| 컨테이너 포트 | `8000` |
| 상태 확인 | `GET /health` |
| PDF 준비 상태 | `GET /ready`에서 Poppler 실행 파일 두 개가 있으면 200, 미설치 시 503 |
| 도구 카드 주소 | `https://<빌더 호스트>/mcp` |
| Agent | Claude 5.5, 파일 업로드 활성화, CareerProof MCP 카드 |
| 시스템 지시문 | [빌더 시스템 지시문](bemyagent-builder-prompt.md)의 전문 |

공개 Ingress에는 실제 전달되는 도메인만 등록한다. 예를 들어 로컬 인수용 가상 도메인은 `FASTMCP_HTTP_ALLOWED_HOSTS='["careerproof.test"]'`다. 모든 인터페이스로 바인딩하면서 목록을 비워 두면 서버가 시작 경고를 남긴다. MCP 주소의 끝은 `/mcp`이고 POST 요청에는 `Accept: application/json, text/event-stream`을 사용한다. 429 응답의 `Retry-After`는 초 단위다. 도구는 순차 호출할 수 있다. 운영 인수 기록은 실제 빌더가 발급한 주소에서 얻어야 한다.

문항 규격의 `ready`는 명시된 형식 검사 결과다. 지원자 경험 전체의 사실 확인 여부는 `claimCoverage`와 확인된 사실 범위를 함께 읽는다. `verified`는 사용자의 확인 상태다. 텍스트 원본을 제공하는 선택 경로는 그 스냅샷에서 사실을 다시 추출해 일치 여부를 검사한다. 대시 없는 생년월일 형식 식별번호도 검사하며, 지원 건의 답변 본문은 제출 감사에서 마스킹한 뒤 원문 위치를 표시한다. 개인 이메일·국내 휴대전화 번호가 인용에 남으면 반환을 보류한다. 주소의 자동 판독은 지원 범위 밖이다.

빌더의 공개 호스트가 정해지면 `FASTMCP_HTTP_ALLOWED_HOSTS`에 해당 호스트를 JSON 문자열 배열로 설정한다. 빌더가 Origin을 보내는 경우 `FASTMCP_HTTP_ALLOWED_ORIGINS`에 사용을 허용한 전체 Origin을 JSON 문자열 배열로 지정한다. 값은 인그레스에서 서버에 실제로 전달하는 Host·Origin과 맞춘다. 원본 바이트 바인딩을 확인하고 PDF에는 `filename`과 `documentBase64`를 넘긴다. 바인딩이 없으면 업로드에서 제공한 원문 텍스트 또는 사용자가 확인한 원문을 `text`로 전달한다. [배포 설계](specs/bemyagent-mcp-design.md)

2026-12-06 v0.2.0 검수 반려에 대응해 MCP는 입력·추출 결과·최종 출력의 알려진 지시 주입 신호를 검사한다. `UNSAFE_CONTENT`면 신뢰할 수 있는 원문을 다시 받아 해당 단계부터 실행한다. PDF는 Poppler의 단어 좌표로 극소 글자를 보류하며, 실제 표시 색상과 겹침 여부는 빌더에서 별도로 검증한다. 배포 인수 때 Agent의 도구 결과 검사 Guardrail 적용 여부와 새 릴리즈의 AI 안전성 검사 결과를 확인한다. [반려된 릴리즈](https://builder.be-myagent.ai/resources/mcp-servers/hosted/3d646bdd-0ae9-49d3-a0c6-753548c08e07/releases/465c05d7-28e3-4545-a439-dc9929ce270e)

`v0.2.2` 후보 응답은 `dataOrigin`과 변환된 발췌의 `projectedFields`를 반환한다. 표시 발췌는 최대 160자이며 초안 좌표와 digest는 원문 기준이다. 빌더는 원문과 재연결한 사실·요건만 후속 도구에 전달한다. `readReport`, `keywordCoverage`·`unverifiedKeywords`, `revisionCheck.lostEvidence`는 별도로 표시한다. [안전성 보완 및 P1 설계](specs/bemyagent-mcp-safety-design.md)

`v0.2.5`는 표시 발췌를 80자로 줄이고, `committee_review`의 정규 JSON을 5,500 Unicode 코드포인트로 제한한다. `CAREERPROOF_COMPACT_QUOTES=1`인 서버는 표시용 인용을 줄인 출력 스키마를 제공하고 근거 ID와 좌표를 보존한다. 기본값 `0`은 표시용 인용을 제공한다. 새 서버에 연결할 때 도구 카드를 다시 검색하고, 텍스트 사실의 `page: null`을 후속 도구에 전달한다. [v0.2.5 설계](specs/bemyagent-mcp-v025-design.md)

지원 건 응답의 `submission.formatVerdict`는 규격 결과이고, `submission.claimCoverage`는 시험 건수와 백분율 주장 대조 범위다. 확인된 사실의 대상·주체·기간·단위가 일치할 때 수치 불일치와 대체값을 반환한다. 텍스트 공고의 `questions[].sources[].sourceRef`는 NFC·LF 정규화 본문의 코드포인트 범위다. 발췌가 잘렸다면 처음 도구에 사용한 전체 텍스트를 `application.postingText`로 보내 동일 스냅샷의 문항 근거를 확인한다. [추가 고도화 설계](specs/bemyagent-mcp-next-quality-design.md)

채용 폼 대조는 `committee_review`의 선택 입력 `formCheck`로 실행한다. `baseline`으로 사용자가 선택한 답안과 확인된 근거를 등록한 뒤, 그 응답의 비교 키와 같은 기준 자료를 `compare`로 전달한다. `entries`에는 복사한 문항 값만 넣는다. 전체 제공 범위와 문항별 결과는 `formComparison`, 기준 답안의 규격과 점수는 기존 `submission`과 `total`에 있다. [최종 입력 대조 설계와 재현 사례](specs/bemyagent-final-entry-verification-design.md)

### 원문에 적힌 성과 수치 대조

텍스트 이력서 전체를 `extract_resume_evidence`에 전달하고 지원자가 확인한 사실 ID를 선택한다. 동일한 원문을 `sourceCheck: {"resumeText": "…"}`로 문체 검사·위원회·요건 매칭·수정 제안·출고에 전달할 수 있다. 위원회의 사실 목록은 `application.facts`에 둔다. PDF에서 새로 확보한 텍스트는 새 원장으로 추출하고, 그 원장에서 사실을 다시 확인한다.

예를 들어 초안은 “결제 API의 평균 응답 시간을 25% 줄였습니다”이고 확인한 원문에는 500ms에서 400ms로 줄였다고 적혀 있다. 같은 API·측정 조건의 감소율은 20%다. 이 경우에만 근거 위치와 함께 `propose_value`가 가능하다. 같은 원문의 요약에 25%라고 적혀 있거나 원래 성과를 철회한 문장이 이어지면 `confirm_source`와 원문 위치를 표시한다. 원문·규칙이 바뀐 폼 기준과 출고본은 다시 검토한다.

`sourceAssessment.counts`는 상태별 전체 건수다. `items`는 우선순위가 높은 최대 세 건이며, `omittedItems`는 나머지 건수다. `sourceSpan`과 `claimSpan`은 각각 원본 이력서와 답안의 Unicode 코드포인트 반개구간이다. `not_assessed`는 해당 규칙 범위 밖의 수치다. 기존 점수·규격·폼 복사 일치와 함께 이 값을 별도로 읽는다. 요건 카드의 `sourceExcludedFactIds`는 원문에서 근거로 확정할 수 없어 제외한 사실들이다.

### CI 재현 증빙

`Verify`의 `careerproof-mcp-build` 아티팩트에는 두 파일이 있다. `careerproof-mcp-release.json`은 커밋, 이미지 다이제스트, 빌더 프롬프트의 Git 객체 ID와 실행 프로필을 기록한다. `careerproof-mcp-replay.json`은 합성 픽스처 A의 실제 도구 호출 순서, 두 실행의 응답 SHA-256, 위원회 단계별 차단·경고 개수를 담는다. `sourceCases`에는 철회·재계산·일치·원문 충돌을 담은 합성 사례 네 건의 판정과 문체 검사 응답 해시가 있다. 빌더에서 발급한 주소와 Playground 실행 ID는 운영 인수 때 별도로 기록한다.

### Playground 인수

한 번의 요청에 업로드 승인을 받은 이력서 사본, 공개 공고 상세 URL, 검토할 문항과 초안을 넣는다. 사용자가 직접 원문에서 대조한 사실을 명확히 지정한 경우 그 사실만 확인된 근거로 전달한다. 공고 본문을 읽지 못하면 같은 대화의 다음 메시지에 복사 본문이나 브라우저 인쇄 PDF를 보낸다. 기존 공고 URL과 확인된 사실 ID를 사용해 `import_job_posting`부터 이어 간다. 첨부 PDF에서 정확한 원문만 받을 수 있으면 `text`를 사용한다. 원본 쪽 정보가 없으면 `page`를 생략한다.

빌더에서 실행 ID, 도구 호출 순서, 자료 전달 방식, Before/After와 재검증 결과를 확인한다. 새 카드에서는 `match_requirements`의 `cards`와 `coverage`를 읽고, 이전 초안의 `draftDigest`를 수정안 검사의 `baseDigest`로 사용한다. `style_check.revisionCheck`에서 수치 교체와 원문 인용의 검사 결과를 각각 확인한다. 근거가 부족하거나 기준 초안이 달라지면 사용자 확인으로 이어간다. 실자료는 내부 품질 점검에 사용하고, 공유할 재현 기록에는 합성 자료를 사용한다. [운영 인수 설계](specs/bemyagent-release-acceptance-design.md) · [Playground 후속 설계](specs/bemyagent-playground-followup-design.md) · [고도화 설계](specs/bemyagent-mcp-advanced-design.md)

## 이미지와 인수

```sh
docker build -f Dockerfile.mcp -t careerproof-mcp:review .
docker run --rm --read-only --cap-drop ALL --security-opt no-new-privileges --memory 512m --cpus 2 -p 127.0.0.1:8000:8000 careerproof-mcp:review
```

기존 8765 작업대의 Docker Compose와 함께 실행할 수 있다. 인수 시 가상 PDF의 실제 쪽수, 공고 원문과 직무별 요건 ID, 300자 미만 점수 보류, 같은 인자의 정규 결과를 확인한다. `promptfoo eval -c tests/promptfoo/bemyagent.yaml --no-cache --no-write`는 저장소 지시문의 필수 규칙과 고정 호출 기록의 기대 분기를 오프라인에서 대조한다. 실제 모델의 파일 전달, 도구 호출 선택, 수정안 품질은 Playground에서 확인한다. [구현 계획](superpowers/plans/2026-12-04-bemyagent-mcp-implementation.md)

## 검토 후 수정과 최종본 출고

### 정정 공고와 문항별 답안 재검토

공고 첫머리에 문항이 추가되면 새 판의 `q1`은 전혀 다른 질문일 수 있다. `import_job_posting`의 `text`에 현재 판, `comparison.previousText`에 직전 판, `comparison.previousAnswers`에 당시의 `id, questionId, text`를 전달한다. `postingChanges.items`는 양쪽 문항과 한도 변경을 보여 준다. 사용자가 확인한 쌍만 `comparison.confirmation.pairs`에 담고 미리보기의 세 지문을 함께 전달한다. `answerLinks`를 받은 답안만 새 문항에 복사한다.

현재 공고 전문과 문항을 담은 `committee_review` 호출에 `postingContext.postingTitle`과 `reviewOptions.questionCoverage=true`를 추가하면 갈등·합의 및 실패·재발 방지 문항의 명시 요청을 답안과 대조한다. 카드는 원문 구간, 수동 확인이 필요한 요소, 양방향 대응이 유일한 자리 교환 후보를 반환한다. 승인한 이동·보완을 반영한 뒤 다시 검토한다. `export_submission_pack`에는 현재 공고 전문을 `postingContext.postingText`로 보낸다. 현재 공고와 검토본의 연결은 `postingContextStatus`, 문항 검토 범위는 `questionCoverageStatus`, 최종 판단은 `finalVerdict`에 표시된다. [빌더 호출 순서](bemyagent-builder-prompt.md)

| 도구 | 필수 입력 | 선택 입력 | 결과 |
|---|---|---|---|
| `propose_verified_patches` | `answerId, text, facts` | `questionId, findings, styleIssues, limit, resumeText, sourceCheck, attributionCheck, selection` | 원문에 적용할 수 있는 후보 최대 5개. 선택 모드에서는 `selectionResult`에 미리본 사본, 원문 및 수정본 좌표, 수락 기록을 단계별로 반환한다. |
| `export_submission_pack` | `postingTitle, companyName, selectedRole, answers, submission` | `facts, defenseQuestions, resumeText, sourceCheck, attributionCheck, postingContext, acceptedSelections` | 최종 판정, 문항별 분량, 수정 요약, 면접 준비표, 마크다운 요약. 선택 기록을 보낸 경우 현재 남은 후보와 재현된 수락 건수를 구별한다. |

`match_requirements.eligibility`는 원문에서 확인한 경력 하한과 자격증 조건을 대조한다. 같은 달을 두 경력에 넣으면 한 번만 산입한다. 예를 들어 각각 18개월인 두 경력이 12개월 겹치면 인정 기간은 24개월이다. 산정 방법, 재직 중인 경력의 기준일, 해석할 수 없는 필수 조항은 확인 대상으로 남긴다.

`attributionCheck`의 첫 규칙은 로그 분석 지원·주도·검토와 배포 검토·승인에 적용된다. 담당자가 불명확하거나 업무·시점이 다르면 확인할 범위를 반환한다. `no_claims`는 해당 규칙으로 검사할 주장을 찾지 못했다는 뜻이다. [지원자 확인과 사본 재검토 절차](bemyagent-builder-prompt.md)

수정 도구는 `facts`에서 확인된 사실만 사용한다. `findings`는 `committee_review.submission.checks[].findings[]`의 개별 지적, `styleIssues`는 `style_check.highlights[]`의 개별 문체 지적을 받는다. 문항·답변과 원문 인용이 같은 위치에서만 연결한다. 수치 대조로 확인된 25% → 20% 같은 교정, 독립된 블라인드 라벨, 확인된 사실 문장을 유지한 상투어 삭제 등을 제안한다. `reasonType=missing_evidence`와 단일 확인 사실 ID가 지정된 경우에는 근거 확인용 자리표시 문장을 그 사실의 원문으로 교체할 수 있다. `start/end`는 받은 초안의 Unicode 코드포인트 반개구간이다. 각 후보의 `before`가 최신 원문과 정확히 일치할 때만 사용자가 적용한다. 인용이 투영 과정에서 변형될 후보는 생략된다.

최종본으로 `committee_review`를 다시 호출한 후 해당 `submission`을 출고 도구에 전달한다. `answers`는 위원회의 `id, questionId, text`를 유지한다. 위원회가 확인한 글자·바이트·줄 제한을 자동으로 사용하며, `answers[].limits`에 새 한도를 주면 재검토 대상으로 표시한다. `utf8Bytes`는 붙여넣은 원문의 실제 UTF-8 바이트 수다. `remaining`은 각 공고 한도에서 해당 공백·인코딩 규칙으로 측정한 사용량을 뺀 값이다. 한도가 없으면 해당 단위는 `null`이다. CP949 인코딩 불가와 한도 위반은 `BLOCKED`다.

`reviewStatus=current`는 답안·문항·회사·직무·위원회의 결론과 선택적으로 다시 제공한 사실 원장이 검토값에 연결됐다는 뜻이다. 변경 시 `stale`, 연결 키가 없는 이전 검토 결과는 `unbound`이며 두 경우 모두 `READY`를 보류한다. 연결 키는 결정론적인 변경 감지값이다. `patchSummary`는 현재 최종 원문에 아직 남은 제안 건수를 사유별로 보여 준다. 지원자가 이전에 몇 건을 적용했는지는 입력에서 알 수 없다. 면접 자료에는 수치가 어긋난 문항과 감점 기준을 먼저 싣고, 해당 답변 구간에서 다시 확인한 사실 ID와 답변 뼈대를 연결한다. 최종 마크다운은 사용자가 복사해 검토할 수 있는 문항별 본문을 포함하며 실제 채용 사이트 제출은 지원자가 진행한다. [버전별 JSON 계약](../backend/mcp_contracts.json) · [검증 사례](../tests/test_mcp_submission_pack.py)
