# CareerProof P3~P5 구현 계획

> 구현은 Superpowers의 `subagent-driven-development` 또는 `executing-plans`를 사용해 체크리스트 순서로 진행한다.

**목표** 이력서 편집과 공고 갱신에서 작성·확정 이력을 보존하고, 이후 공고·PDF 입력과 지원 기록 관리를 개선한다.

**구조** P3는 프로젝트 편집 상태와 제출용 저장본을 분리하고, 공고 버전은 같다고 검증된 기존 문항을 참조한다. P4는 현재 입력 경로에 섹션 분류와 페이지 진단을 추가한다. P5는 파일 쓰기를 확인한 뒤에만 프로젝트를 닫고, 일정 수정과 완료·신규 등록을 별도 동작으로 처리한다.

**기술** 브라우저 JavaScript와 Node 테스트, Python 로컬 서버, Windows .NET·WebView2, 기존 Poppler·pypdf 경로를 사용한다.

**명세** [P3~P5 후속 고도화 설계](../specs/2026-12-02-careerproof-post-p2-design.md)

## 공통 계약과 통합 순서

- 기존 V1 작업 공간·백업·프로젝트 파일을 읽는다. 새 필드가 들어갈 때만 해당 형식을 V2로 쓴다. 세션과 백업은 한 프로젝트라도 V2 작업 파일이나 `resumeDraft`를 포함하면 V2로 쓴다. 새 리더는 선택한 파일 전체를 검증한 뒤에만 반영한다.
- 작업 공간 128개·32MiB, 단일 프로젝트 8MiB 한도를 유지한다. PDF는 5MiB·최대 30쪽·100,000자 한도를 유지한다. 공고 매칭은 기존 충족 탐지 12/20·10/20을 유지하고, 각 60건 자료에서 잘못된 충족 1/40 이하를 검증한다.
- P3 이력서 초안과 공고 분류 로직은 각각 검증한다. `app.js`와 공통 직렬화의 통합은 P3-1 뒤 P3-2 순서로 진행한다. P4-1은 같은 공고 갱신 회귀가 마련된 뒤 진행한다. P4-2는 독립적으로 검증할 수 있다. P5에서는 일정 이력이 있는 프로젝트로 최종 보관·복원 검수를 한다.
- 이하 새 테스트 파일·함수는 구현 시 추가할 계약이다. 각 작업에서 실패를 먼저 관찰하고 같은 명령으로 통과를 확인한다.

## 우선 검수할 예외

| 상황 | 기대 결과 | 검증 작업 |
|---|---|---|
| 회사명 없이 경력 설명만 입력하거나 빈 경력 행을 추가 | 작성 중 필드와 행 순서까지 복원한다. | P3-1 이력서 초안 형식 |
| 선행 자동 저장 대기 중과 수동 저장 요청 도중에 각각 새 입력 | 성공한 저장본을 기준으로 더 최근 초안을 남긴다. | P3-1 이력서 저장과 제출 확인 |
| 중복된 원문 문항을 파서가 하나로 합치거나 직무 배열 순서가 바뀜 | 중복 항목은 자동 연결을 보류하고, 순서만 바뀐 유일 직무는 그대로 연결한다. | P3-2 갱신 후보 |
| PDF 마지막 쪽이 실제 빈 쪽이거나 추출기 구분자만 남음 | 실제 쪽은 유지하고 여분의 쪽 표시는 만들지 않는다. | P4-2 페이지 진단 |
| 보관 파일 쓰기는 성공했지만 세션 저장이 503으로 실패 | 보관 파일과 열린 프로젝트를 모두 유지한다. | P5-1 보관 및 닫기 |

## P3-1 · 이력서 초안 형식과 저장

### 이력서 초안 형식

**변경 파일** `frontend/resume.js`, `frontend/workspace-archive.js`, `frontend/app.js`의 세션 직렬화, `backend/desktop_state.py`. 검증은 `tests/resume.test.mjs`, `tests/workspace-archive.test.mjs`, `tests/test_desktop_backend.py`에 추가한다.

- [ ] **실패 테스트** `resume draft round-trips partial rows`에서 회사명이 비어 있고 설명이 채워진 행과 빈 행을 왕복시킨다. `merging V1 into a V2 session keeps the resume draft`에서 초안이 있는 세션에 이전 백업을 복원한다. 초안 값만 다른 두 프로젝트는 각각 보존되고, 초안이 같은 중복 파일은 건너뛰는지 확인한다. Python에서는 V1 허용, 올바른 V2 허용, 잘못된 초안을 담은 V2 저장 실패 후 기존 파일 동일을 각각 확인한다.
- [ ] **실행** `node --test tests/resume.test.mjs tests/workspace-archive.test.mjs`와 `python -m unittest discover -s tests -p 'test_desktop_backend.py'`를 실행한다. 기존 계약에서 초안 필드가 보존되지 않거나 새 형식이 거절되는 실패를 확인한다.
- [ ] **구현** 프로젝트 레코드에 선택 필드 `resumeDraft = { baseResumeSha256, fields }`를 추가한다. `resumeEditFields(saved)`는 저장본을 폼에 표시할 값으로 변환한다. `normalizeResumeDraft(input)`은 기존 필드 길이와 섹션별 행 수에 맞춰 초안의 구조만 검증한다. 빈 문자열과 부분 행은 유지한다. `resumeDigest(saved)`는 정규화한 저장본의 UTF-8 JSON SHA-256을 계산한다. 초안 비교에는 화면에 적용하는 기본 템플릿을 포함한다.
- [ ] **연결** `restoreSessionProject`, `restoreDesktopSession`, `restoredProject`, `captureDesktopSession`과 전체 백업 변환에 같은 필드를 연결한다. `projectIdentity`에 편집값과 기준 지문을 포함한다. 편집 세대는 런타임에만 둔다. 세션·백업 버전은 입력 파일의 버전과 관계없이 최종 목록을 기준으로 결정한다.
- [ ] **통과 확인** 같은 명령으로 새 테스트와 기존 V1·크기 한도 테스트가 통과해야 한다.

### 이력서 저장과 제출 확인

**변경 파일** `frontend/resume-ui.js`의 `mountResume`, `frontend/app.js`의 저장과 제출 모달, `frontend/application-ui.js`의 `buildSubmissionReview`. `tests/resume.test.mjs`, `tests/submission-review.test.mjs`를 확장한다.

- [ ] **실패 테스트** 가상 프로젝트 A·B에 이름, 템플릿, 부분 행을 다르게 입력한다. 페이지를 오가면 두 편집본이 보존돼야 한다. 저장 요청 A를 앞선 자동 저장 뒤에 대기시킨 뒤 B를 입력하고, A의 POST 도중 C를 입력한다. 요청 본문에는 새 저장본 A와 그 기준으로 보존한 초안 B가 있어야 한다. 응답 뒤에는 A와 C가 남아야 한다. 503 응답에서는 이전 저장본과 C를 유지해야 한다.
- [ ] **구현** `mountResume(stage, saved, { draft, onDraftChange, onSave })`로 연결한다. 입력·템플릿·행 추가/삭제·PDF 선택 병합은 동일한 초안 통지 경로를 사용한다. 화면을 떠난 뒤 도착한 PDF 가져오기 결과는 닫힌 편집기에 적용하지 않는다. 폼을 열 때 초안의 raw 값을 쓰고, 저장·인쇄 단계에서 기존 정규화와 유효성 검사에 넘긴다. 값을 원래대로 되돌리면 초안 상태를 정리한다. `trackChanges`는 이력서 초안이 있는 프로젝트를 종료 보호에 포함한다.
- [ ] **저장 연결** 저장 버튼에서 대상 프로젝트와 편집 세대를 즉시 캡처한다. `resumeDigest(saved)`의 비동기 지문 계산을 마친 뒤 동기식 `applyDesktopSave(prepare)`에 후보를 전달한다. `prepare` 실행 시 대상과 기준을 다시 검사하고, 더 최근 초안은 새 저장본의 지문과 함께 같은 세션에 넣는다. 성공 응답 뒤에는 저장한 세대만 정리하고, POST 중 생긴 초안은 지문을 갱신해 후속 자동 저장에 포함한다. 실패하면 메모리의 저장본과 초안을 유지한다. 저장본 지문이 다를 때에는 사용자가 차이를 확인한 뒤 저장하게 한다.
- [ ] **제출 연결** `buildSubmissionReview`에 `readResumeDraft`와 `onEditResume`을 전달한다. 다른 프로젝트의 지원 현황에서 진입하면 해당 프로젝트의 이력서를 연다. 초안과 다른 저장 항목을 보여주고 `저장본으로 계속`을 확인한다. 초안이 저장본 검토 후 달라졌으면 다시 검토한다. 제출 모달의 인쇄와 기록은 `workspace.resume`을 사용한다. 편집기의 초안 인쇄는 화면에서 표시한다.
- [ ] **통과 확인** `node --test tests/resume.test.mjs tests/submission-review.test.mjs tests/workspace-archive.test.mjs` 통과 뒤 격리 브라우저에서 A/B 전환, 데스크톱 재시작, 백업, 503과 요청 대기를 확인한다. 과거 제출본은 직렬화한 값이 이전과 같아야 한다.

## P3-2 · 공고 갱신 후보와 저장

### 공고 갱신 후보

**변경 파일** `frontend/role-scope.js`의 범위 판정, `frontend/workspace.js`의 `planRoleChange`·`projectForRole`·`validateRoleHistory`, `frontend/research.js`의 원문 출현 확인. `tests/role-switch.test.mjs`, `tests/research-scope.test.mjs`에 사례를 추가한다.

- [ ] **실패 테스트** `same posting refresh carries unchanged approvals`에서 같은 Wanted 상세 URL의 영업직무 근무지만 바꾼다. AI 문항 ID·확정 리비전 ID·근거가 각각 같아야 한다. 직무 순서 변경, 원문에 반복된 문항·요건, 추정 한도의 확인 상태 변경, 분량 규칙 변경, 서로 다른 공고 URL을 별도로 시험한다. 마감만 변경했고 기존 지원 마감은 사용자가 확정한 경우도 둔다.
- [ ] **실행** `node --test tests/role-switch.test.mjs tests/research-scope.test.mjs`에서 같은 공고 갱신 시 문항 ID나 확정 포인터가 바뀌는 실패를 확인한다.
- [ ] **구현** `samePosting`은 기존 동일 버전 비교에 사용한다. `planRoleChange`의 `kind`에 `same-posting-update`를 추가한다. 백엔드가 정규화한 상세 URL, 양쪽의 유일한 선택 직무와 프로젝트 직무가 일치할 때 판정한다. 회사나 공고 식별자가 충돌하거나 URL이 없으면 이어쓰기 후보를 만들지 않는다. 마감 값 비교는 본문 버전 비교와 별도로 계산한다. 범위가 없는 단일 직무는 같은 상세 URL에서 마감과 공고 내용을 비교하되, 기존 단일 직무 문항의 범위를 임의로 생성하지 않는다.
- [ ] **소속 연결** 공고 버전에 선택 필드 `questionLinks: [{ questionId, roleIndex }]`를 둔다. 원래 `question.roleScope`는 그대로 둔다. `roleIndex`가 null이면 공통 문항이다. `activeQuestions`, 갱신 미리보기, 자동 문항 생성이 같은 소속 판정을 사용한다. 출처·직무 범위가 다른 참조나 중복 소속은 복원 검증에서 거절한다.
- [ ] **비교 연결** 원문 중복을 확인한 뒤 정규화 제목·종류·한도·전체 분량 규칙·한도 확인 상태·범위가 일대일로 일치할 때만 문항을 이어 쓴다. 수동 근거는 신·구 원문의 범위·구분·문구가 일대일로 같고 사실이 확인 상태일 때만 새 버전에 연결한다. 이전에 열었던 정확한 버전으로 돌아갈 때는 그 버전의 문항과 저장된 근거를 사용한다.
- [ ] **통과 확인** 같은 명령에서 P0 직무 왕복, 다른 공고 분기, 중복 문항 미생성, 이전 스냅샷 동일을 확인한다.

### 공고 갱신 저장과 화면

**변경 파일** `frontend/workspace.js`의 적용 함수, `frontend/app.js`의 `reviewRoleChange`, `frontend/research-ui.js`의 공고 적용 경로. `tests/role-switch.test.mjs`와 `tests/submission-review.test.mjs`에서 검수한다.

- [ ] **실패 테스트** 오래된 미리보기와 503 응답에서 현재 연구 자료, 문항, 활성 선택이 그대로인지 확인한다. 취소 후에도 원문과 기존 제출 기록이 같다. 해당 프로젝트에 제출 기록이 있는 상태에서 같은 직무 갱신과 다른 직무 선택을 각각 재현한다.
- [ ] **구현** `prepareRoleChange(workspace, plan, options?)`가 검증된 `{ workspace: candidate, publish }`를 반환하게 한다. 기존 동기식 `applyRoleChange`는 준비와 반영을 한 번에 호출한다. 브라우저에서는 명시 확인 뒤 반영하고, 데스크톱에서는 `applyDesktopSave`로 후보가 들어간 세션을 먼저 저장한다. 실제 프로젝트 객체와 계획은 성공한 뒤 갱신한다. 실패 시 편집 화면과 계획을 다시 사용할 수 있게 한다.
- [ ] **화면 연결** 같은 공고 갱신 미리보기에서 유지·새로 추가·검토 필요·보관 문항을 표시한다. 마감 후보는 지원 현황에서 적용한다. 제출 기록을 가진 프로젝트의 같은 직무 갱신만 사용자 확인 후 현재 프로젝트에 반영하고, 다른 직무는 기존 분기로 안내한다. 저장 중에는 중복 적용과 닫기를 막고 오류를 미리보기 안에 표시한다.
- [ ] **통과 확인** `node --test tests/role-switch.test.mjs tests/submission-review.test.mjs tests/onboarding.test.mjs` 뒤 실제 공고 가져오기 UI와 격리한 데스크톱 저장 경로에서 503→재시도, 구버전 복귀, 직무별 제출 제외를 확인한다.

## P4 · 자료 가져오기

### P4-1 공고 섹션과 매칭 분모

**변경 파일** `frontend/research.js`, `frontend/research-ui.js`, `frontend/onboarding.js`, 작업 파일 복원에서 수동 연결을 검증하는 `frontend/workspace.js`. 검증은 `tests/research.test.mjs`, `tests/research-scope.test.mjs`, `tests/onboarding.test.mjs`에 추가한다.

- [ ] **테스트 자료와 기준선** 한영 제목, 공통/직무별 자격, 담당업무와 자격에 같은 문구가 있는 원문을 만든다. `duties and application instructions are not required qualifications`에서 필수 분모를 실제 자격요건 개수로 확인한다. 규칙을 고치기 전에 새 독립 60건의 정답을 고정하고 현재 버전으로 먼저 실행한다.
- [ ] **구현** 직무 분리와 `parseJobDescription`이 공유하는 제목 분류기를 둔다. 기존 `requirements`는 필수·우대만 반환하고, 인용 위치가 있는 `duties`와 `applicationGuidance` 목록을 추가한다. 재분류한 기존 수동 연결은 `inactiveRequirementLinks`에 보관하고, 현재 요건 판정·추천·새 제출에 쓰는 경로는 활성 연결만 읽게 한다. 현행 제목 없는 원문과 이전 제출 기록도 비교한다.
- [ ] **통과 확인** `node --test tests/research.test.mjs tests/research-scope.test.mjs tests/onboarding.test.mjs tests/submission-review.test.mjs`를 실행한다. 다음 세 명령에서 충족 탐지 12/20·10/20과 새 기준선 이상을 확인하고, 각 `unsupportedFalselyCovered`의 분모 40과 분자 1 이하를 확인한다.

  ```powershell
  node scripts/benchmark-matching.mjs --fixture tests/fixtures/matching-independent-precision-2026-11-30.json
  node scripts/benchmark-matching.mjs --fixture tests/fixtures/matching-independent-confirmation-2026-11-30.json
  node scripts/benchmark-matching.mjs --fixture tests/fixtures/matching-post-p2-holdout.json
  ```

### P4-2 PDF 페이지 진단과 쪽별 보완

**변경 파일** `backend/evidence.py`, `backend/pdf_fallback.py`, `frontend/onboarding.js`, `frontend/resume-ui.js`와 `frontend/resume-import.js`. 검증은 `tests/test_evidence.py`, `tests/onboarding.test.mjs`, `tests/resume-import.test.mjs`, `scripts/workbench-smoke.hurl`에 추가한다.

- [ ] **실패 테스트** 실제 텍스트→이미지, 이미지→텍스트, 빈 마지막 쪽, 30쪽 전후와 텍스트 한도를 만든다. `/api/extract`의 기존 `pages`와 원본 쪽번호별 상태를 각각 검사한다. Poppler의 마지막 구분자 한 개와 pypdf가 내보낸 실제 빈 마지막 쪽을 구분한다. 쪽별 새 원문 입력은 기존 같은 쪽 입력을 한 번만 교체해야 한다.
- [ ] **구현** PDF 응답에 `pageDiagnostics = { pageCount, entries, pageLimitReached, textLimitReached }`를 선택적으로 추가한다. `pageCount`는 확인되지 않으면 null이다. `entries`의 `{ page, status }`에서 `status`는 `text`, `no_text`, `partial`, `text_limit` 가운데 하나다. 각 추출기의 구분자와 출력 중단 신호를 해석한 뒤 기존 `pages`를 만든다. 온보딩과 이력서 가져오기는 쪽별 원문 보완을 메모리에서 병합하고 후보에 원본 쪽번호와 입력 출처를 전달한다.
- [ ] **통과 확인** `python -m unittest discover -s tests -p 'test_evidence.py'`와 `node --test tests/onboarding.test.mjs tests/resume-import.test.mjs`를 실행한다. pypdf 의존성이 준비된 환경에서 관련 테스트가 건너뛰어지지 않는지 확인하고, Windows 번들의 Poppler에서도 같은 자료를 시험한다. 실제 브라우저에서 추출 요청 1회, 쪽번호 일치, 선택 없는 덮어쓰기와 자동 확인 0건을 확인한다.

## P5 · 지원 기록 수명 주기

### P5-1 파일 보관 후 닫기와 재열기

**변경 파일** `frontend/app.js`, `frontend/project-tree.js`, `frontend/workspace-archive.js`, `frontend/export-file.js`, `desktop/WorkbenchWindow.cs`. `tests/workspace-archive.test.mjs`와 `tests/test_desktop_backend.py`에서 목록 변경과 실패 처리를 검증한다.

- [ ] **실패 테스트** 128개 중 하나를 저장해 닫은 뒤 신규 프로젝트를 추가한다. 저장 취소, 다른 요청 ID·지문 응답, 파일 쓰기 직후 세션 503, Save As 중 최신 입력, 재시작과 재열기를 각각 시험한다. 503에서는 보관 파일과 기존 프로젝트가 둘 다 남아야 한다.
- [ ] **구현** 진행·완료 필터와 `보관하고 닫기`를 연결한다. `createWorkspaceArchive`로 기본 프로필 없는 1개 프로젝트 파일을 준비한다. Windows는 임시 파일에서 목적 파일로 반영한 뒤 `{ requestId, status, sha256? }`를 반환한다. `status`는 `saved`, `cancelled`, `failed`다. 쓰기 결과가 없는 경로에서는 선택된 파일을 다시 읽어 검증한다. 요청 ID와 정확한 파일 내용, 현재 프로젝트 내용이 일치했을 때 목록 제외 후보를 기존 세션 경로로 저장한다.
- [ ] **통과 확인** `node --test tests/workspace-archive.test.mjs`, `python -m unittest discover -s tests -p 'test_desktop_backend.py'` 및 Windows 빌드 후 실제 저장 창에서 성공과 취소를 검수한다. 재열기는 기존 작업 공간 복원으로 진행하고 이력서 초안·자소서 초안·공고·제출 기록·일정이 보존되는지 비교한다.

### P5-2 일정 수정·완료·추가

**변경 파일** `frontend/schedule.js`, `frontend/schedule-ui.js`, `frontend/application.js`, `frontend/application-ui.js`, 작업 파일 버전 판정. 검증은 `tests/schedule.test.mjs`, `tests/application.test.mjs`, `tests/workspace-archive.test.mjs`에 추가한다.

- [ ] **실패 테스트** 기존 V1 면접에서 시각을 수정해 UID가 같은지, 완료 뒤 생성한 과제는 다른 UID인지 검사한다. 완료 일정이 순위에서 빠지는지, 503에서 활성 일정과 이력이 바뀌지 않는지 검증한다.
- [ ] **구현** `completedActions`를 선택 필드로 두고 각 행에 기존 일정의 필드와 완료 시각을 보존한다. 일정 수정은 기존 ID를 사용한다. 완료는 예상한 현재 ID가 일치할 때 활성 일정을 이력에 한 번 추가하고 활성 필드를 지운다. 신설은 활성 일정이 비어 있을 때만 새 ID를 부여한다. 기존 UID 생성 함수와 종일·시간대·한글 제목 처리를 사용한다.
- [ ] **통과 확인** `node --test tests/schedule.test.mjs tests/application.test.mjs tests/workspace-archive.test.mjs`를 실행한다. 내보낸 파일을 독립 iCalendar 파서에서 다시 읽고, 완료된 일정이 포함된 P5-1 보관 파일을 재열기한다.

## 단계별 종료 검증

- [ ] **P3** 화면 전환·재기동·백업의 이력서 초안, 같은 공고 갱신 전후의 문항 ID와 확정본, 이전 제출 스냅샷, 503 재시도를 같이 검수한다.
- [ ] **P4** 실제 공고 원문 분류와 고정 60건 평가를 별도로 실행한다. Windows 번들 Poppler와 Python pypdf에서 PDF 경계를 각각 검증한다.
- [ ] **P5** 완료 일정이 있는 프로젝트의 저장·닫기·재열기, 128개 슬롯 회수, 실제 Windows 저장 창, iCalendar 재가져오기를 검수한다.
- [ ] **공통** `npm test`, `python -m unittest discover -s tests -p 'test_*.py'`, `dotnet build desktop/CareerProof.Desktop.csproj --configuration Release`를 실행한다. 격리한 로컬 데이터 경로에 서버를 띄운 뒤 `hurl --test --variable base_url=http://127.0.0.1:8765 scripts/workbench-smoke.hurl`를 실행한다.

## 구현 검수 기록

- **P3** 격리 브라우저에서 프로젝트 왕복과 재시작 후 부분 입력이 유지됐다. 저장 중 화면을 오간 뒤 중복 저장을 누르고 입력을 다시 바꿔도 최신 초안이 남았다. 같은 공고 갱신을 503으로 실패시킨 뒤 재시도했을 때 문항 ID, 기존 초안, 제출 스냅샷과 수동 마감일을 확인했다.
- **P4** 공고 원문에서 필수·우대·담당업무·지원 안내를 분리했다. 새 독립 합성 60건의 변경 전후 충족 탐지는 15/20, 잘못된 충족은 1/40이었다. Windows Poppler와 pypdf에서 혼합 PDF를 확인했고, 브라우저에서 추출 요청 한 번으로 원본 쪽번호를 유지하며 선택한 후보만 반영했다.
- **P5** 보관 파일 검증 후 세션 쓰기가 503으로 실패하면 프로젝트가 열린 상태로 남았고, 재시도 후 보관 파일로 다시 열 수 있었다. 완료된 일정과 새 일정의 파일을 독립 iCalendar 파서로 읽어 UID와 시간값을 대조했다.
- **자동 검증** JavaScript 274건, Python 142건, Hurl 30건 통과. Windows Release 빌드는 경고와 오류가 각각 0건이었다.

## Windows 배포본 재검수

`scripts/build-desktop.ps1`로 작업 트리에서 Windows x64 배포본을 새로 빌드했다. 아래 검수는 배포본 `CareerProof.exe`가 띄운 실제 WebView2와 번들 런타임을 사용했다. 프로젝트와 PDF는 격리한 가상 자료였다.

- **직무 전환과 제출** AI/데이터에서 영업지원으로 전환하면 영업지원 확정본만 내보내기에 표시됐다. 원래 직무로 돌아왔을 때 자소서 초안, 확정 리비전과 근거 연결이 유지됐고, 실제로 저장한 제출 스냅샷에는 AI/데이터 답변만 들어갔다.
- **공고 갱신** 합성 공고 응답으로 같은 URL을 갱신했다. 저장 요청에 503을 주입했을 때 기존 공고가 유지됐고, 재시도 후 수동 마감일과 제출 스냅샷이 그대로 남았다.
- **공고 HTML** `필수 자격요건` 제목 아래 문장이 필수 요건에서 빠지는 문제를 확인했다. 백엔드 HTML 파서와 프런트엔드 원문 분류를 수정한 뒤 배포본을 다시 빌드했다. 같은 HTML을 앱에 붙여넣어 필수·우대·담당업무·지원 안내에 각각 한 항목이 표시되는 것을 확인했다.
- **이력서 초안** 이름, 회사명을 채우기 전의 경력 행, 선택한 템플릿이 화면 전환과 앱 정상 종료·재실행 뒤에도 복원됐다. 저장된 이력서는 기존 값을 유지했다.
- **PDF 가져오기** 번들 Poppler가 텍스트·스캔·빈 쪽으로 구성한 PDF를 요청 한 번으로 진단했다. 스캔 쪽을 보완한 문장의 원본 쪽번호가 유지됐고 선택한 후보만 이력서 초안에 반영됐다.
- **PDF 출력** 이력서 3종을 앱의 인쇄 버튼과 Windows 저장 창을 거쳐 실제 PDF로 저장했다. 모던·2단·한국형 표형 모두 A4 2쪽이었다. 전체 6쪽에서 한글 렌더링, 여백, 페이지 잘림, 브라우저 머리글·꼬리글을 확인했다.
- **프로젝트 보관** Windows 저장 창을 취소하면 목록과 디스크의 프로젝트가 유지됐다. 지정 경로에 JSON을 저장하면 프로젝트가 닫혔다. 해당 파일을 앱에서 복원해 이력서·자소서 초안, 확정 리비전과 근거, 제출 스냅샷, 완료 일정을 원본과 대조했다.
- **일정** 지원 현황에서 일정을 등록한 뒤 시각을 바꾸고 완료했다. 수정 시 일정 ID가 유지됐고, 완료 이후에는 이력으로 이동했다. 새 일정에는 다른 ID가 붙었다.
- **파서 수정 후 자동 검증** JavaScript 275건, Python 143건 통과. 새 독립 합성 60건은 충족 탐지 15/20, 잘못된 충족 1/40이었다.
