# CareerProof 빌더용 MCP 서버

2026 비 마이 에이전트의 Claude 5.5 Agent에서 이력서 사실 추출, 공고 구조화, 요건 매칭, 위원회 심사, 문체 점검을 연결한다. MCP 서버는 모델 키 없이 전달받은 공고 텍스트·HTML·텍스트 PDF를 구조화하고, URL은 원문의 출처로 유지한다.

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
| 도구 카드 주소 | `https://<빌더 호스트>/mcp` |
| Agent | Claude 5.5, 파일 업로드 활성화, CareerProof MCP 카드 |
| 시스템 지시문 | [빌더 시스템 지시문](bemyagent-builder-prompt.md)의 전문 |

빌더의 공개 호스트가 정해지면 `FASTMCP_HTTP_ALLOWED_HOSTS`에 해당 호스트를 JSON 문자열 배열로 설정한다. 빌더가 Origin을 보내는 경우 `FASTMCP_HTTP_ALLOWED_ORIGINS`에 사용을 허용한 전체 Origin을 JSON 문자열 배열로 지정한다. 값은 인그레스에서 서버에 실제로 전달하는 Host·Origin과 맞춘다. 원본 바이트 바인딩을 확인하고 PDF에는 `filename`과 `documentBase64`를 넘긴다. 바인딩이 없으면 업로드에서 제공한 원문 텍스트 또는 사용자가 확인한 원문을 `text`로 전달한다. [배포 설계](specs/bemyagent-mcp-design.md)

2026-12-06 v0.2.0 검수 반려에 대응해 MCP는 입력·추출 결과·최종 출력의 알려진 지시 주입 신호를 검사한다. `UNSAFE_CONTENT`면 신뢰할 수 있는 원문을 다시 받아 해당 단계부터 실행한다. PDF는 Poppler의 단어 좌표로 극소 글자를 보류하며, 실제 표시 색상과 겹침 여부는 빌더에서 별도로 검증한다. 배포 인수 때 Agent의 도구 결과 검사 Guardrail 적용 여부와 새 릴리즈의 AI 안전성 검사 결과를 확인한다. [반려된 릴리즈](https://builder.be-myagent.ai/resources/mcp-servers/hosted/3d646bdd-0ae9-49d3-a0c6-753548c08e07/releases/465c05d7-28e3-4545-a439-dc9929ce270e)

`v0.2.2` 후보 응답은 `dataOrigin`과 변환된 발췌의 `projectedFields`를 반환한다. 표시 발췌는 최대 160자이며 초안 좌표와 digest는 원문 기준이다. 빌더는 원문과 재연결한 사실·요건만 후속 도구에 전달한다. `readReport`, `keywordCoverage`·`unverifiedKeywords`, `revisionCheck.lostEvidence`는 별도로 표시한다. [안전성 보완 및 P1 설계](specs/bemyagent-mcp-safety-design.md)

`v0.2.5`는 표시 발췌를 80자로 줄이고, `committee_review`의 정규 JSON을 5,500 Unicode 코드포인트로 제한한다. `CAREERPROOF_COMPACT_QUOTES=1`인 서버는 표시용 인용을 줄인 출력 스키마를 제공하고 근거 ID와 좌표를 보존한다. 기본값 `0`은 표시용 인용을 제공한다. 새 서버에 연결할 때 도구 카드를 다시 검색하고, 텍스트 사실의 `page: null`을 후속 도구에 전달한다. [v0.2.5 설계](specs/bemyagent-mcp-v025-design.md)

지원 건 응답의 `submission.formatVerdict`는 규격 결과이고, `submission.claimCoverage`는 시험 건수와 백분율 주장 대조 범위다. 확인된 사실의 대상·주체·기간·단위가 일치할 때 수치 불일치와 대체값을 반환한다. 텍스트 공고의 `questions[].sources[].sourceRef`는 NFC·LF 정규화 본문의 코드포인트 범위다. 발췌가 잘렸다면 처음 도구에 사용한 전체 텍스트를 `application.postingText`로 보내 동일 스냅샷의 문항 근거를 확인한다. [추가 고도화 설계](specs/bemyagent-mcp-next-quality-design.md)

채용 폼 대조는 `committee_review`의 선택 입력 `formCheck`로 실행한다. `baseline`으로 사용자가 선택한 답안과 확인된 근거를 등록한 뒤, 그 응답의 비교 키와 같은 기준 자료를 `compare`로 전달한다. `entries`에는 복사한 문항 값만 넣는다. 전체 제공 범위와 문항별 결과는 `formComparison`, 기준 답안의 규격과 점수는 기존 `submission`과 `total`에 있다. [최종 입력 대조 설계와 재현 사례](specs/bemyagent-final-entry-verification-design.md)

### Playground 인수

한 번의 요청에 업로드 승인을 받은 이력서 사본, 공개 공고 상세 URL, 검토할 문항과 초안을 넣는다. 사용자가 직접 원문에서 대조한 사실을 명확히 지정한 경우 그 사실만 확인된 근거로 전달한다. 공고 본문을 읽지 못하면 같은 대화의 다음 메시지에 복사 본문이나 브라우저 인쇄 PDF를 보낸다. 기존 공고 URL과 확인된 사실 ID를 사용해 `import_job_posting`부터 이어 간다. 첨부 PDF에서 정확한 원문만 받을 수 있으면 `text`를 사용한다. 원본 쪽 정보가 없으면 `page`를 생략한다.

빌더에서 실행 ID, 도구 호출 순서, 자료 전달 방식, Before/After와 재검증 결과를 확인한다. 새 카드에서는 `match_requirements`의 `cards`와 `coverage`를 읽고, 이전 초안의 `draftDigest`를 수정안 검사의 `baseDigest`로 사용한다. `style_check.revisionCheck`에서 수치 교체와 원문 인용의 검사 결과를 각각 확인한다. 근거가 부족하거나 기준 초안이 달라지면 사용자 확인으로 이어간다. 실자료는 내부 품질 점검에 사용하고, 공유할 재현 기록에는 합성 자료를 사용한다. [운영 인수 설계](specs/bemyagent-release-acceptance-design.md) · [Playground 후속 설계](specs/bemyagent-playground-followup-design.md) · [고도화 설계](specs/bemyagent-mcp-advanced-design.md)

## 이미지와 인수

```sh
docker build -f Dockerfile.mcp -t careerproof-mcp:review .
docker run --rm --read-only --cap-drop ALL --security-opt no-new-privileges --memory 512m --cpus 2 -p 127.0.0.1:8000:8000 careerproof-mcp:review
```

기존 8765 작업대의 Docker Compose와 함께 실행할 수 있다. 인수 시 가상 PDF의 실제 쪽수, 공고 원문과 직무별 요건 ID, 300자 미만 점수 보류, 같은 인자의 정규 결과를 확인한다. `promptfoo eval -c tests/promptfoo/bemyagent.yaml --no-cache --no-write`는 저장소 지시문의 필수 규칙과 고정 호출 기록의 기대 분기를 오프라인에서 대조한다. 실제 모델의 파일 전달, 도구 호출 선택, 수정안 품질은 Playground에서 확인한다. [구현 계획](superpowers/plans/2026-12-04-bemyagent-mcp-implementation.md)
