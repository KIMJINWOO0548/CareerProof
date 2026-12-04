# CareerProof 빌더 MCP 구현 계획

> **구현 담당자**는 작업 단위별로 Superpowers의 `executing-plans` 또는 `subagent-driven-development` 절차를 사용한다. 체크박스는 구현 시 실행하고 검증할 작업이다.

**목표**는 Claude 5.5 빌더에서 이력서 PDF와 고정된 공고 본문을 받아, 출처를 잃지 않고 다섯 도구의 결과까지 재현하는 것이다.

**구조**는 빌더 → FastMCP의 `POST /mcp` → 호출별 Python 작업 프로세스 → 순수 도메인 함수다. HTTP 프로세스는 전송과 자원 제한을, 도메인 함수는 근거·요건·점수 계산을 담당한다. 결과와 다음 호출에 필요한 자료는 빌더가 전달한다.

**기술 기준**은 Python 3.12, standalone FastMCP, JSON Schema Draft 2020-12, 고정 버전 Poppler, Docker, unittest, Hurl이다. 공개 이름·한국어 설명·필드·오류·한도는 [배포 설계 v1](../../specs/bemyagent-mcp-design.md)을 따른다. 이 문서는 구현 설계 리뷰본이다.

## 기준 코드와 변경 범위

구현 출발점은 `bemyagent` 체크아웃의 `main@67d4999`와 현재 작업 파일이다. 참조 원본은 `feat/bemyagent-mcp-server@6f72ac7dde279c6897b18ea5b0d9cd07c36cb8e8`이다. 현재 작업 트리에는 문서 판독과 공고 파서에 진행 중인 변경이 있다. 기능 브랜치의 필요한 함수와 테스트 사례를 비교해 이식하고, 공유 파일 수정이 필요하면 기존 호출의 회귀 테스트를 함께 실행한다. [참조 브랜치 문서](https://github.com/KIMJINWOO0548/CareerProof/blob/6f72ac7dde279c6897b18ea5b0d9cd07c36cb8e8/docs/mcp-server.md) · [현재 문서 판독](../../../backend/evidence.py) · [현재 공고 파서](../../../backend/job_posting.py)

| 파일 또는 자산 | 구현 때 할 일 | 경계 |
|---|---|---|
| `backend/mcp_contracts.json`, `backend/mcp_tools.py` | 신설. 도구 5개의 이름·description·입출력 스키마·annotations, 검증기, 도메인 함수 등록 및 결과 변환 | 실행 중 Markdown을 파싱하지 않는다. 문서와 등록 계약의 일치는 테스트한다. |
| `backend/mcp_server.py`, `backend/mcp_worker.py` | 신설. FastMCP 등록·HTTP 제한·자식 수명 관리 / 한 호출의 디코딩·도메인 처리·결과 직렬화 | 워커의 import 경로는 HTTP 서버를 로드하지 않는다. 키·세션·이력·작업대 워커와 독립적이다. |
| `backend/fact_ledger.py`, `backend/mcp_documents.py` | 브랜치 원장의 섹션·문장 인식을 이식하고 문서의 실제 쪽과 제한 초과를 전달 | 기존 `extract_document`의 미리보기·임시 파일·자동 fallback 계약을 보존한다. |
| `backend/mcp_posting.py` | 현재 공고 파서의 오프라인 표제·HTML 파싱을 재사용해 요건 객체를 만든다 | URL은 반환할 출처다. 기존 작업대의 URL 수집은 `backend/job_posting.py`가 담당한다. |
| `backend/requirement_match.py`, `backend/rubric_review.py`, `backend/style_rules.py` | 참조 브랜치의 어휘·루브릭·문체 규칙을 이식하고 v1의 객체, 점수, 인용 계약을 적용 | 루브릭 원본은 [frontend/rubric.json](../../../frontend/rubric.json) 하나다. |
| `Dockerfile.mcp`, `requirements-mcp.in`, `requirements-mcp.txt` | 독립 이미지와 직접 의존성·해시 잠금 파일 신설 | 기본 Dockerfile과 8765 compose 서비스·데이터 볼륨을 그대로 이용하는 호출자는 종전 방식으로 실행한다. |
| `tests/test_mcp_tools.py`, `tests/test_mcp_http.py`, `tests/fixtures/mcp/` | 참조 테스트 중 유효한 사례를 이식하고, v1 계약·가상 원문·기준 출력을 추가 | 원문·점수의 기준 자료는 사람이 검토한다. 실패할 때 자동 갱신하지 않는다. |
| `scripts/mcp_smoke.py`, `scripts/mcp-smoke.hurl`, `.github/workflows/verify.yml` | SDK로 전체 호출 연결, HTTP 정적 사례, 두 컨테이너 공존 job 추가 | 기존 Ubuntu/Windows 테스트 행렬과 8765 container job의 역할을 유지한다. [현재 Verify](../../../.github/workflows/verify.yml) |
| `docs/mcp-server.md`, `tests/promptfoo/bemyagent.yaml` | 빌더 등록·시스템 지시문과 고정 응답 기반 프롬프트 평가 구성 | 실제 모델 선택과 첨부 전달 결과는 빌더 인수 기록에서 확인한다. |

## 공통 제약과 검토 초점

- `python -m backend.mcp_server`가 8000의 `/mcp`와 `/health`를 제공한다. 빌더의 기준 프로필은 MCP 2025-06-18이다. BYOK·사용자별 저장소·모델 호출·외부 공고 조회는 도메인 실행에 필요하지 않다.
- 재현성 단위는 같은 이미지 digest·도구명·인자의 정규 JSON 결과다. 한국어 원문, 키 사전순, 압축 구분자, UTF-8, 유한 수만 허용한다. 배열 순서와 중복 ID 처리도 고정한다. 요청 ID나 실행 시간은 평가 결과에서 제외한다.
- 도구별 deadline은 추출 10초, 공고 3초, 매칭 3초, 위원회 5초, 문체 3초다. 요청 8 MiB, 결과 payload 512 KiB, 전체 응답 2 MiB, 동시 실행 4개, 본문 읽기 15초, 빌더 호출 목표 30초를 적용한다. 배포 목표 자원은 2 vCPU와 512 MiB다.
- 검토할 경계 다섯 곳은 **정확히 30쪽인 PDF**(작업 2), **출처 URL만 달라진 동일 공고**(작업 3), **미확인 근거가 확인 근거보다 더 많이 겹치는 요건**(작업 4), **분해형 한글·CRLF가 포함된 인용**(작업 5), **시간 초과 후 살아 있는 PDF 자식 및 점유 슬롯**(작업 6)이다.

## 작업 순서

작업 1의 계약을 먼저 고정한다. 작업 2와 3은 병행할 수 있다. 작업 4는 양쪽 출력을 실제로 연결한다. 작업 5는 작업 1 뒤 고정 fixture로 독립 개발할 수 있다. 작업 6의 전송·자원 제한은 작업 1 직후 시작하되, 종료 조건은 실제 다섯 도구의 HTTP 호출이다. 작업 7에서 이미지와 빌더를 인수한다.

### 작업 1. 계약 등록과 오류 형식

**산출물**은 `backend/mcp_contracts.json`, `backend/mcp_tools.py`, 두 MCP 의존성 파일과 `tests/test_mcp_tools.py`의 `ContractTests`다.

- [ ] 배포 설계 §4의 JSON 블록 다섯 개를 읽는 테스트를 먼저 만든다. 다섯 이름이 정확히 한 번씩 있는지, 스키마 10개가 독립적으로 유효한지, 공통 annotations를 더한 등록 자료가 문서와 일치하는지 검사한다.
- [ ] `validate_input(name: str, arguments: dict) -> None`과 `encode_result(value: dict) -> bytes`를 구현한다. 검증 실패는 `ToolFailure(code, field, message, retryable)`로 전달한다. `Draft202012Validator`는 참조를 로컬에서만 해석하고, 검증 경로는 정해진 필드 순서로 선택한다. 검증 라이브러리의 오류 전문에는 원문이 있을 수 있으므로 미리 정의한 한국어 문구로 바꾼다.
- [ ] 스키마와 별도로 공백 본문·고립 서로게이트·중복 ID·합계 크기를 검사한다. URL 단독 입력은 필수 필드 누락 검사 전에 `SNAPSHOT_REQUIRED`로 분류한다. 확실한 초과는 `LIMIT_EXCEEDED`, 다른 자료형·배타 조건 위반은 `INVALID_ARGUMENT`다.
- [ ] 잠금 대상 SDK에 시험용 도구 하나를 등록해 명시한 input/output 스키마와 한국어 설명이 discovery에 그대로 나오는지 확인한다. 특히 잘못된 인자를 보냈을 때 사용자 원문이 노출되는 자동 오류를 점검한다. Python 3.12에서 이 계약과 실제 협상을 통과한 FastMCP/SDK 버전·전이 의존성을 해시로 고정한다.
- [ ] `python -m unittest tests.test_mcp_tools.ContractTests -v`로 빈 객체, null, XOR 양쪽, 잘못된 타입, 추가 필드, 중복 ID, 한국어 정규 JSON을 확인한다. 스키마 누락으로 실패하던 테스트가 모두 통과하면 다음 작업에서 이 계약을 사용한다.

### 작업 2. 실제 쪽수가 있는 이력서 사실 원장

**인터페이스**는 `mcp_documents.read_pages(filename: str, content: bytes) -> list[tuple[int | None, str]]`과 `fact_ledger.extract_resume_evidence(arguments: dict) -> dict`다. PDF의 빈 쪽도 페이지 목록에 남긴다. 순수 텍스트·DOCX·HWPX는 쪽수에 `None`을 쓴다.

- [ ] `EvidenceTests`에 텍스트, TXT(BOM), 두 쪽에 같은 문장이 있는 PDF, 중간 빈 쪽, 30/31쪽, 전부 빈 문서, 암호화·손상 문서를 넣는다. 참조 구현의 마지막 `[:120]` 때문에 121번째 후보가 조용히 사라지는 경우도 고정한다.
- [ ] 엄격 base64·파일명·확장자·시그니처를 검사한다. 원본은 최대 5 MiB, 추출문은 100,000자다. Linux 이미지의 고정 Poppler에서 `pdfinfo -`로 쪽수를 먼저 얻고 `pdftotext`에 원본을 stdin으로 새로 전달한다. 페이지 경계를 유지하며 stdout/stderr를 제한한다. 30쪽은 성공, 31쪽은 LIMIT_EXCEEDED, 전부 이미지면 NO_TEXT, 암호화면 ENCRYPTED_FILE이다. 원본을 경로로 쓰지 않는다.
- [ ] XML 문서는 메모리 안에서 읽는다. ZIP 항목 수 1,000개·총 해제량 20 MiB 제한을 메타데이터와 실제 읽은 바이트에 모두 적용한다. DOCX 본문과 HWPX 번호순 섹션의 단락 읽기 규칙은 기존 코드에서 재사용한다. 범용 미리보기의 초과분 자르기는 MCP 경로에 적용하지 않는다.
- [ ] `fact_ledger`의 섹션 상태를 페이지 사이에 유지하고 페이지·행·문장 순으로 후보를 만든다. NFC+LF 텍스트 바이트 또는 원본 파일 바이트의 SHA-256과 1부터 시작하는 순번으로 ID를 만든다. 같은 페이지·섹션·문장 중복은 첫 항목을 사용한다. 모든 후보는 verified=false, entries의 factIds는 실제 후보만 가리킨다. 121개는 LIMIT_EXCEEDED다.
- [ ] `python -m unittest tests.test_mcp_tools.EvidenceTests tests.test_evidence -v`로 텍스트 도메인과 기존 작업대 회귀를 검증한다. Poppler가 필요한 30/31쪽·암호화·빈 쪽 사례는 작업 7의 실제 이미지에서도 통과해야 한다.

### 작업 3. 고정 공고에서 직무별 요건 생성

**인터페이스**는 `mcp_posting.import_job_posting(arguments: dict) -> dict`다. 입력 text/html 중 하나에서 `Requirement` 배열과 ID별 그룹을 만든다.

- [ ] `PostingTests`의 fixture에 두 직무·공통 자격·지원 문항·중복 행, `C++ < C++20`처럼 꺾쇠가 있는 텍스트, 상대 마감일, 출처 URL만 다른 HTML 두 건을 넣는다.
- [ ] 텍스트는 줄과 표제 단위로, HTML은 `PostingMarkup`의 줄·직무·구조화 공고 정보로 읽는다. 기존 `extract_posting(document, source)`는 source 값에 따라 SK 전용 분기가 작동하고 재구성한 본문에 UTF-16 한도를 적용한다. 빌더는 원문 순서의 행을 수집해 공개 한도를 코드포인트·UTF-8 단위로 검사한다. 레거시 출력 블록으로 원래 순서를 재구성하지 않는다. HTML 입력 URL은 파서가 소비하지 않는다.
- [ ] 명시한 제목·회사명을 우선하고 유효한 절대 마감일만 ISO 날짜로 반환한다. 역할·섹션·텍스트가 같은 행을 원문 순으로 중복 제거한 뒤 `r1…`을 부여한다. 그룹에는 해당 ID를 적는다. 60개 초과와 요건 0개는 각각 LIMIT_EXCEEDED와 NO_REQUIREMENTS다.
- [ ] `python -m unittest tests.test_mcp_tools.PostingTests tests.test_job_posting -v`로 URL 단독 오류, 네트워크 차단 상태의 HTTP 출처, HTML 1 MiB 경계, 직무별 중복과 ID 순서를 확인한다. 같은 HTML은 `sourceUrl`을 제외한 결과가 모두 같아야 한다.

### 작업 4. 요건 ID와 검증 상태를 보존하는 매칭

**인터페이스**는 `requirement_match.match_requirements(arguments: dict) -> dict`다. 작업 2의 facts와 작업 3의 requirements를 그대로 받는다. resumeText 입력은 작업 2의 텍스트 추출 함수를 호출한다.

- [ ] `MatchingTests`에서 전체 요건 중 `r7`만 선택한다. 미확인 사실은 모든 단어가 겹치고 실제 본인 수행이 확인된 사실은 일부만 겹치는 사례를 둔다. 학위·연차, 부정·계획·타인의 경험, OR 동률도 함께 판정한다.
- [ ] 브랜치의 `words`, `_alternatives`, `_score_group`과 버전 고정 동의어를 사용한다. 각 대안에서 확인된 본인 수행 근거의 비율이 0.6 이상일 때 met, 어휘만 겹치면 partial, 겹침이 없으면 missing이다. 자격·연차 등 확인이 필요한 요건은 unknown을 우선한다. OR 동률은 앞 대안, met의 첫 인용은 판정을 성립시킨 사실이다. 나머지는 일치 용어 수 내림차순·사실 ID 오름차순으로 총 3건까지 고른다.
- [ ] 경고·gaps·recommendations는 원래 요건 순서를 따른다. `python -m unittest tests.test_mcp_tools.MatchingTests -v`에서 `requirementId == "r7"`, `quote in fact["text"]`, `verified` 일치와 후보만으로 met가 생기지 않음을 검사한다. `resumeText`의 결과와 같은 텍스트를 먼저 추출한 결과도 비교한다.

### 작업 5. 동일 답변 버전의 위원회·문체 점검

**인터페이스**는 `rubric_review.committee_review(arguments: dict) -> dict`, `style_rules.style_check(arguments: dict) -> dict`다. 두 함수가 공통 분량 계산 `style_rules.count_text(text, rule)`를 사용한다.

- [ ] `ReviewTests`와 `StyleTests`에 같은 답변 사본을 입력한다. 서로 다른 답변에 동일 인용이 있는 경우, 짧은 한국어, CRLF·분해형 한글·이모지, CP949 인코딩 불가 사례를 둔다. 테스트가 관찰하는 값은 수치뿐 아니라 원래 답변 ID·실제 인용 위치다.
- [ ] 위원회는 참조 `rubric_review.review`의 규칙과 읽기 전용 루브릭을 사용한다. answers의 원문과 ID를 함께 유지하고 requirements의 텍스트는 신호 계산 시에만 투영한다. 5개 역할×3개 기준, 배율 0/0.4/0.7/1을 십진수로 합산한다. L4 미만은 answerId·비어 있지 않은 원문 quote·reason·fix가 필요하다. L4의 answerId는 null, 설명은 빈 값이다. 모든 기준이 L2인 집계 fixture는 40/100이어야 한다.
- [ ] 문체는 참조 `style_rules.score_text`에서 문장별 신호를 가져온다. 원문 좌표로 분할하고, 정규화된 사본을 검색하는 규칙은 대응하는 원문 범위를 보관한다. 반복 인용을 전체 본문에서 다시 검색해 위치를 추정하지 않는다. 299자는 abstain=true·total/axes=null·빈 highlights, 300자는 평가 대상이다. 결과를 start/end/rule 순으로 정렬하고 `text[start:end] == quote`를 검사한다.
- [ ] CP949 불가 문자는 `bytes=null`, `status=unencodable`로 고정한다. 확인된 사실만 구체성 점수에 기여한다. `python -m unittest tests.test_mcp_tools.ReviewTests tests.test_mcp_tools.StyleTests -v`로 답변 10/11개, 개별 12,000자, 합계 40,000/40,001자, 문체 16,000자와 사실 40개 경계를 포함해 실행한다.

### 작업 6. 실제 MCP 전송, 자원 제한, 오류 복구

**인터페이스**는 `mcp_server.create_app()`이 반환하는 ASGI 앱, `mcp_worker`의 stdin 요청 한 개와 stdout 결과 한 개다. 워커 메시지의 입력은 도구명·arguments, 출력은 판별 가능한 성공 payload 또는 실패 네 필드다. RPC 요청 ID와 HTTP 헤더는 부모에만 있다.

1. **전송 경계.** FastMCP에 공개 `Tool`을 등록한다. 작업 1의 inputSchema를 `parameters`, outputSchema를 `output_schema`로 제공하고 `run(arguments)`에서 워커를 호출한다. 성공은 `ToolResult`의 구조화 데이터와 같은 객체를 정규 직렬화한 텍스트, 실패는 `is_error=True`와 정규 오류 텍스트로 반환한다. `http_app(path="/mcp", stateless_http=True, json_response=True)`의 lifespan을 최상위 앱이 실행한다. 시작할 때 루브릭과 스키마를 검증한다. [FastMCP 도구 API 기준 소스](https://github.com/PrefectHQ/fastmcp/blob/v4.2.6/fastmcp_slim/fastmcp/tools/base.py) · [HTTP 배포](https://gofastmcp.com/docs/deployment/http)
2. **HTTP와 RPC 구분.** 얇은 ASGI 계층에서 Host/Origin·메서드·미디어 타입·본문 한도를 적용한다. 본문은 Content-Length 사전검사와 실제 청크 누적으로 제한하고, 읽기는 첫 청크 대기부터 15초 이내에 끝낸다. 완성한 메시지만 SDK에 전달한다. GET/DELETE `/mcp`는 405, 수락한 알림은 202다. FastMCP v4.2.6의 미등록 도구 기본 처리는 설계의 -32602와 다르다. 잠근 버전에서도 차이가 있으면 유효한 `tools/call`의 미등록 이름만 전송 어댑터에서 -32602로 매핑한다. 알려진 이름의 인자 오류는 HTTP 200의 `isError=true`다. 초기화·버전 협상·나머지 RPC 처리는 SDK에 맡긴다. [버전별 처리 소스](https://github.com/PrefectHQ/fastmcp/blob/v4.2.6/fastmcp_slim/fastmcp/server/mixins/mcp_operations.py) · [MCP 전송 규약](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports)
3. **실행 예산.** 본문 수신 완료 시 단조 시계 기준 시각을 잡고 도구별 절대 deadline을 산출한다. HTTP 디스패치·입력 검증·자식 기동·파싱·결과 직렬화에 같은 예산을 쓴다. 단일 ASGI 서버 프로세스에서 실행 슬롯 4개를 관리한다. 다섯 번째 도구 호출은 대기 없이 429로 반환하고 health·초기화는 계속 응답한다. 워커는 `sys.executable -m backend.mcp_worker`로 띄우며 FastMCP나 모델 공급자 모듈을 import하지 않는다.
4. **회수와 출력.** Linux에서는 워커를 독립 프로세스 그룹으로 시작하고 Poppler도 그 그룹에 둔다. deadline·호출 취소·연결 종료·서버 종료 때 그룹을 종료하고 자식 회수를 마친 후 슬롯을 반납한다. 연결이 아직 열려 있는 시간 초과는 TIMEOUT으로 매핑한다. 성공 payload 512 KiB와 이중 표현을 포함한 실제 RPC 봉투 2 MiB를 응답 송신 전에 확인한다. 초과 시 완결된 OUTPUT_TOO_LARGE 한 건을 보낸다. 요청 원문·자식 stderr·검증 예외의 값은 로그로 전파하지 않는다.
5. **실 HTTP 합격 기준.** 아래 순서로 실패 사례부터 작성하고 동일 테스트를 다시 실행한다.

- [ ] `python -m unittest tests.test_mcp_http -v`에서 initialize → initialized → tools/list → 실제 5개 tools/call을 수행한다. 2025-06-18, 도구 description/schema, 세션 ID 부재, 성공 텍스트와 structuredContent의 동등성을 검사한다. GET/DELETE 405, 403/413/415, 잘못된 JSON·메서드·도구·인자 봉투를 각각 검사한다.
- [ ] 느린 본문은 15초 제한에 걸리고, 강제 지연 워커는 TIMEOUT으로 끝나며 직후 호출은 성공해야 한다. Linux 통합 테스트는 네 슬롯을 실제로 점유하고 다섯 번째 429, 시간 초과·연결 중단 뒤 워커와 PDF 자식 종료, 다음 네 호출의 재수락을 검사한다. Windows 행렬은 스키마와 도메인 계약을 검증한다.
- [ ] 다섯 도구에 대해 표식이 있는 합성 입력을 보내고 서버 표준출력·오류 응답에 원문이 유출되는지 검사한다. 출력 크기 제한은 한글과 JSON 이스케이프가 많은 문자열로 시험한다.

### 작업 7. 컨테이너 공존과 빌더 인수

**실행 환경**은 기존 Verify와 분리한 Ubuntu `mcp` job이다. 가상 PDF와 한 공고에 두 직무가 있는 fixture 하나를 로컬·CI·빌더 인수에 공통으로 쓴다.

- [ ] **첨부 전달을 먼저 확인한다.** 작업 1·2와 최소 HTTP 경로가 갖춰지면, 승인된 빌더 시험 환경에서 가상 PDF 한 건으로 바이트 바인딩을 확인한다. 서버가 계산한 파일 해시와 두 번째 쪽의 인용을 로컬 fixture와 비교한다. 바이트 바인딩이 없으면 빌더가 제공하는 동일 원문 텍스트 경로를 시험한다. 파일명·ID만 보이면 시스템 지시문이 텍스트를 요청해야 한다. 이 시점에 결정한 전달 방식과 제약을 최종 인수 기록에 남긴다.
- [ ] **이미지를 조립한다.** 참조 Dockerfile.mcp를 기준으로 Python·Poppler를 고정하고 MCP 잠금 파일로 의존성을 설치한다. 앱과 규칙은 읽기 전용, USER 65534, UTF-8·UTC, 데이터 볼륨 0개, 8000 노출, `/health` 검사다. [기존 Dockerfile](../../../Dockerfile)과 [compose](../../../compose.yaml)는 동시에 실행할 기존 앱의 기준이다.
- [ ] **CI를 연결한다.** Ubuntu/Windows 전체 unittest discovery가 새 테스트를 가져오므로 해당 테스트를 실행하는 행렬에 MCP 의존성을 설치한다. 이미지 전용 사례는 Ubuntu 컨테이너 단계에서 반드시 실행한다. `mcp` job에서 8765 compose와 `docker build -f Dockerfile.mcp -t careerproof-mcp:review .` 결과를 함께 실행한다. MCP에 읽기 전용, 2 CPU·512 MiB를 적용한다.
- [ ] **호출을 재생한다.** 상태 확인을 최대 30초 기다린 뒤 `hurl --test scripts/mcp-smoke.hurl`, `python scripts/mcp_smoke.py --url http://127.0.0.1:8000/mcp`, `python scripts/container_smoke.py`를 실행한다. SDK 스모크는 추출 → 공고 → r7 선택 → 매칭 → 위원회 → 문체를 수행한다. 8000만 정지한 뒤 8765를, 8765만 정지한 상태에서 재기동한 8000을 다시 시험한다.
- [ ] **결정성과 예산을 측정한다.** 각 도구의 합성 입력·기준 출력을 같은 이미지에서 연속 3회, 재시작, 복제본 두 개 교차 호출로 재생한다. 서로 다른 지원자의 호출을 섞고 런타임 외부 송신을 차단한 상태에서 성공 payload와 대응 텍스트·검증 오류가 바이트 단위로 일치해야 한다. 한도 직전 입력과 동시 4건의 실제 시간·최대 메모리를 기록한다. 초과한 경우 구현 비용과 원인을 확인하고 예산 변경은 리뷰 사항으로 남긴다.
- [ ] **기존 동작을 확인한다.** `python -m unittest discover -s tests -p "test_*.py"`, `npm test`, `node scripts/evaluate.mjs`, 변경된 Python 파일의 `ruff check`와 `ruff format --check`, `hadolint Dockerfile.mcp`, `actionlint`를 실행한다. 성공·실패 모두 테스트 컨테이너를 정리하고 실패 로그에는 도구명·상태·소요 시간만 보관한다.
- [ ] **빌더를 인수한다.** 배포 설계 §5의 시스템 프롬프트를 기준으로 고정 도구 응답을 사용한 `promptfoo eval -c tests/promptfoo/bemyagent.yaml`을 실행한다. 재생 시험은 기대 인자·오류 분기를 검증하고, 실제 빌더 시험은 Claude 5.5의 도구 선택을 검증한다. 정상 한 건 외에 스캔 PDF, URL 단독, 미확인 사실, 299자 원문을 넣어 사용자에게 표시된 질문·후보·점수 보류와 도구 카드 원문을 확인한다. 배포 승인 기록에는 커밋, 이미지 digest, 빌더에서 협상한 MCP 버전, 첨부 전달 방식, CI 결과를 적는다.

## 리뷰 후 착수 기준

| 확인할 결정 | 판정 방법 | 구현 시점 |
|---|---|---|
| SDK가 공개 스키마와 오류를 보존하는가 | 실제 tools/list의 스키마 10개 비교, 미등록 이름과 잘못된 인자 각각 1회 | 작업 1에서 SDK 고정, 작업 6에서 실제 응답 재확인 |
| 빌더가 PDF 원본을 전달하는가 | 파일 해시·실제 쪽수 대조. 텍스트 대체 경로는 쪽수 null로 표시 | 작업 2·최소 HTTP 직후 조기 확인, 작업 7에서 최종 인수 |
| 8000의 자원 예산이 실제 이미지에 맞는가 | 2 vCPU·512 MiB에서 한도 직전 입력, 4건 동시 호출과 즉시 429 측정 | 작업 6·7 |
| 8765 사용자가 영향을 받는가 | 기존 테스트·컨테이너 스모크와 양방향 독립 재기동 모두 통과 | 공통 함수 수정 때와 작업 7 |

구현을 시작할 때 첫 검토 단위는 작업 1의 공개 계약과 실제 FastMCP 등록 결과다. 빌더 접속이나 클라우드 배포는 별도 승인된 환경에서 실행하고, 그전에도 로컬 도메인·전송·컨테이너 검증을 진행할 수 있다.
