# CareerProof · 2026 비 마이 에이전트 빌더 배포 설계 v1

**상태** 설계 리뷰 대기 · 2026-12-04

**배포 단위** 빌더 Agent 한 개와 독립 MCP 이미지 한 개

**완료 조건** 빌더가 첨부한 이력서와 고정된 채용 공고로 다섯 도구를 연결한다. 새 컨테이너에서도 같은 입력의 도구 결과가 일치하며, 동시에 8765 작업대의 컨테이너 스모크 테스트가 통과한다.

## 1. 출발점과 설계 결정

현재 작업 트리의 기준 커밋은 `67d4999`이다. 웹·데스크톱은 Python 3.12 백엔드를 8765에서 실행한다. 로컬 stdio MCP 브리지는 연결 코드로 작성 작업을 읽고 초안을 돌려보낸다. 빌더의 원격 서버는 별도 진입점과 배포 수명을 갖는다. [작업대 안내](../../README.md) · [로컬 브리지](../../scripts/careerproof_mcp.py) · [기존 컨테이너](../../compose.yaml)

비교 기준은 `feat/bemyagent-mcp-server@6f72ac7`이다. 이 브랜치는 이미 8000번 Streamable HTTP, 파일 추출, 규칙 기반 도구, 컨테이너와 스모크 테스트의 참조 구현을 제공한다. 아래 계약은 빌더 배포 시 공개할 v1 제안이다. 브랜치 호출자를 이관할 때는 아래 표의 필드와 입력 형식을 맞춰야 한다. [브랜치 운영 문서](https://github.com/KIMJINWOO0548/CareerProof/blob/6f72ac7dde279c6897b18ea5b0d9cd07c36cb8e8/docs/mcp-server.md) · [도구 구현](https://github.com/KIMJINWOO0548/CareerProof/blob/6f72ac7dde279c6897b18ea5b0d9cd07c36cb8e8/backend/mcp_tools.py)

| 리뷰할 결정 | 브랜치에서 확인한 동작 | 빌더 배포 계약과 이유 |
|---|---|---|
| 공고 입력 | URL만 주면 외부 사이트를 실시간 조회 | 텍스트·HTML·PDF 중 한 스냅샷을 받는다. 선택적 `url`은 출처 표시에만 쓴다. 게시물 수정·삭제 후에도 재현할 수 있다. |
| 도구 연결 | 공고가 요건 객체를 반환하지만 매칭·심사는 문자열 배열을 받는다. 매칭은 입력 순서로 ID를 다시 붙인다. | 세 도구가 같은 `Requirement`를 사용한다. 직무 필터링 후에도 `r7`은 `r7`로 남는다. 기존 브랜치 호출 예시의 문자열 배열은 빌더 계약으로 이관할 때 변환해야 한다. |
| 전송 및 스키마 | 표준 라이브러리 디스패처와 입력 스키마, 초기화 시 선택적 세션 ID | Python FastMCP가 전송을 맡고 입출력 스키마를 함께 공표한다. 무상태 HTTP와 JSON 응답을 사용한다. 초기화 때 세션 ID를 발급하지 않는다. |
| 결과 크기와 사실 출처 | 원장·진단의 상세 필드가 많고 텍스트 응답만 잘릴 수 있다. | 아래 스키마로 공개 필드를 한정한다. 사실에 출처와 쪽수를 붙인다. 제한을 넘으면 온전한 오류 하나를 반환한다. |
| 심사와 문체의 해석 | Python 브랜치에 규칙 엔진 두 개가 있다. 데스크톱 심사는 모델을 호출할 수 있다. | MCP는 규칙 엔진과 고정 루브릭을 사용한다. 위원회 점수가 높으면 관찰된 신호가 많고, 문체 점수가 높으면 보완 신호가 많다. |

### 호출 경계

| 구성 요소 | 받는 값 | 책임 |
|---|---|---|
| 빌더 Agent | 사용자 메시지, 파일 업로드, 선택한 공고·답변 | 모델 설정은 **Claude 5.5**, 파일 업로드와 MCP 도구 카드를 활성화한다. 원본 전달, 사용자 사실 확인, 도구 선택, 한국어 설명을 담당한다. |
| 빌더의 HTTPS 연결 | `https://<배포 호스트>/mcp` | 매 호출의 JSON-RPC 인자에 필요한 데이터를 완전히 담는다. 외부 TLS는 빌더 배포 경계에서 종료한다. |
| MCP 컨테이너 | `0.0.0.0:8000/mcp`, `GET /health` | 단일 Python 프로세스 진입점에서 입력을 검증하고 결정적 함수를 실행한다. 규칙·루브릭은 이미지의 읽기 전용 자산이다. |
| 기존 작업대 | `127.0.0.1:8765`와 전용 이력 볼륨 | 웹·Windows 사용자 작업을 처리한다. 빌더 요청의 호출 경로에는 8765, 로컬 브리지, 이력 볼륨이 없다. |

**재사용 경계.** 현재 `backend/evidence.py`의 문서 판독과 `backend/job_posting.py`의 오프라인 공고 파싱을 입력 전용 어댑터로 감싼다. 참조 브랜치의 `fact_ledger.py`, `requirement_match.py`, `rubric_review.py`, `style_rules.py`를 도메인 기준으로 삼는다. 웹 작업대의 자동 저장, 키 관리, 네트워크 공고 수집, `backend/committee.py:review_application`, Node 작성 워커는 MCP 진입점의 의존성에서 제외한다. Python 문장 분할과 글자 수는 브라우저 ICU와 차이가 날 수 있으므로 빌더의 기준 출력은 고정 Linux 이미지에서 생성한다. [문서 판독](../../backend/evidence.py) · [공고 파서](../../backend/job_posting.py) · [데스크톱 위원회](../../backend/committee.py) · [공통 루브릭](../../frontend/rubric.json)

## 2. 무상태 실행과 재현성

- 한 호출은 `도구 이름 + arguments + 고정 이미지 digest`로 완결된다. 컨테이너에 BYOK, 모델 호출, DB, 디스크·메모리 세션, 원문 캐시, 시간·난수 기반 ID를 두지 않는다. A의 호출 결과를 B가 ID만으로 조회할 수 없다. 다음 도구에는 객체 전체를 전달한다.
- 비교 단위는 성공한 `structuredContent`와 대응하는 `content[0].text`이다. 동일한 검증 오류에도 고정 코드·문구를 쓴다. JSON은 UTF-8, 키 사전순, 공백 없는 구분자, 한글 원문, 유한한 수로 직렬화한다. 배열 순서는 계약의 일부다. 호출 ID, HTTP 날짜, 응답 시간, 전송 실패는 도메인 결과에 넣지 않는다.
- 도구 인자로 넘어온 텍스트를 기준으로 CRLF/CR을 LF로 바꾸고 NFC로 정규화해 파싱한다. 원문 인용과 위치를 반환하는 심사·문체 도구는 **수신한 답변 원문**의 슬라이스를 사용한다. 정규화 사본으로 검사하면 원문 위치 맵을 유지한다. 비어 있거나 공백만 있는 필수 원문, 중복 ID, 고립 서로게이트를 거부한다.
- 사실 ID는 `f-<문서 SHA-256의 소문자 hex>-<1부터 시작하는 순번>`이다. 텍스트는 정규화한 UTF-8 바이트, 파일은 디코딩한 원본 바이트를 해시한다. 페이지·행·문장 순으로 순번을 부여하고 같은 페이지·섹션·원문이 중복이면 첫 항목을 쓴다. 여러 원장을 합칠 때 빌더는 같은 ID·내용을 한 번만 넣고, 같은 ID에 다른 내용이 있으면 출처를 확인한다. 서버가 받는 한 배열 안의 ID는 유일해야 한다. 공고 ID는 원문 등장 순서대로 `r1…`를 부여한다.
- 태그·상대 날짜·요건의 규칙은 이미지에 고정한다. 마감일은 원문에 명시된 유효한 절대 날짜만 ISO 날짜로 낸다. `D-3`, 상시, 연도 미상은 `null`과 경고다. 오늘 날짜, URL의 현재 내용, OS 로캘, 집합 순회 순서가 결과에 개입하지 않는다.
- 결과 재현을 원하는 사용자는 같은 원본 파일·공고 스냅샷·답변·확인한 사실 목록을 다시 입력할 수 있다. 빌더가 문장을 재작성하거나 OCR을 다시 하면 입력이 달라진다. 재실행 비교에서는 그 단계에서 확정한 텍스트와 인자를 고정하고 도구의 ID·점수·인용·순서를 비교한다. 재실행 시의 기준 보고서는 도구 카드의 정규 JSON이다. Agent가 덧붙이는 설명과 새 초안은 생성 결과이므로 문장 단위 일치를 보장할 수 없다. 빌더 인수 시험에서는 카드가 실제 반환값을 그대로 표시하는지도 확인한다.

## 3. 전송·오류·자원 예산

빌더 호환 기준으로 버전이 지정된 **MCP 2025-06-18**을 먼저 시험한다(참조 브랜치의 초기화 예시). 서버가 지원하는 버전을 협상하고 이 프로필의 실제 빌더 연결을 배포 조건으로 삼는다. `initialize`(protocolVersion, capabilities, clientInfo) → `notifications/initialized` → `tools/list` → `tools/call` 순이다. 후속 요청에는 협상한 `MCP-Protocol-Version`을 보낸다. 세션 쿠키·`Mcp-Session-Id`·고정 인스턴스가 필요 없다. [전송 규약](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports) · [도구 규약](https://modelcontextprotocol.io/specification/2025-06-18/server/tools) · [FastMCP HTTP](https://gofastmcp.com/docs/deployment/http)

| 요청 | 응답 계약 |
|---|---|
| `POST /mcp` | 단일 JSON-RPC 2.0, UTF-8 JSON. 요청 `Content-Type: application/json`, `Accept: application/json, text/event-stream`. RPC 요청 응답은 JSON, 수락한 알림은 HTTP 202와 빈 본문. |
| `tools/list` | §4의 다섯 이름과 한국어 description, 완결된 inputSchema/outputSchema. 모두 readOnlyHint=true, destructiveHint=false, idempotentHint=true, openWorldHint=false. |
| `GET /mcp`, `DELETE /mcp` | 405. 서버 주도 이벤트 스트림 및 삭제할 세션이 없다. |
| `GET /health` | 정상 시 200, JSON `{"status":"ok"}`. 이미지 시작 시 루브릭 적재 실패는 프로세스를 실패시켜 감지한다. |
| 전송 거부 | 본문 초과 413, 미지원 미디어 415, 잘못된 Origin 403. 인그레스와 앱에서 Host 및 제공된 Origin을 빌더의 허용 목록과 대조한다. 서비스 간 호출은 Origin 생략 가능. |
| 프로토콜 오류 | 깨진 JSON -32700, 잘못된 RPC 메시지 -32600, 미지원 메서드 -32601, 알 수 없는 도구 또는 잘못된 호출 봉투 -32602. JSON-RPC `error`를 반환한다. |
| 알려진 도구의 실패 | 실행 인자·업무 검증 오류와 실행 제한은 HTTP 200, JSON-RPC `result.isError=true`. 성공 스키마용 structuredContent를 생략하고 content의 text에 아래 오류 JSON을 담는다. SDK 경계의 스키마 검증도 같은 응답이 되는지 실제 HTTP로 시험한다. |

성공은 `result.isError=false`, `result.structuredContent=<출력 객체>`, `result.content=[{"type":"text","text":"<동일 객체의 JSON>"}]`이다. 오류 예를 들면 content의 첫 text를 디코딩한 값은 다음과 같다.

```json
{"code":"SNAPSHOT_REQUIRED","field":"arguments.url","message":"공고 본문을 text 또는 html로 함께 보내 주세요.","retryable":false}
```

모든 오류는 이 네 필드만 갖는다. `field`는 점 표기 경로 또는 호출 전체를 뜻하는 빈 문자열이다. 입력값, 경로, 스택, 이력서 인용은 오류와 로그에 넣지 않는다. 진단 로그는 도구명·완료 상태·소요 시간만 기록한다.

문서·공고·초안·전달된 사실의 문자열은 역할 표기와 지시 변경 문구 등 정해진 신호를 검사한다. 첨부는 판독 텍스트를, HTML은 표시 대상으로 추출된 텍스트와 채택한 구조화 공고 필드를 검사한다. 응답 직전에도 출력 객체의 문자열 전체를 검사한다. `UNSAFE_CONTENT`는 성공 객체 없이 반환하는 비재시도 오류다. 필드 위치와 고정 안내를 전달하고 의심 문구는 전달하지 않는다. 정상 인용은 기존 출처 필드와 좌표를 보존한다. 이 검사는 알려진 텍스트 신호와 추출 단계에 적용되며 모든 문맥이나 PDF의 실제 렌더링을 판별할 수 없다.

| 도구 | 하드 타임아웃 | 입력·도메인 한도 | 주요 오류 코드와 복구 |
|---|---:|---|---|
| extract_resume_evidence | 10초 | 텍스트 100,000자 또는 PDF/DOCX/HWPX/TXT 1개. 원본 5 MiB, PDF 30쪽, 추출문 100,000자, 후보 120개 | INVALID_FILE(확장자·시그니처·엄격 base64), ENCRYPTED_FILE, NO_TEXT(텍스트 제공), LIMIT_EXCEEDED(페이지·섹션 분할) |
| import_job_posting | 텍스트·HTML 3초, PDF 10초 | 텍스트·PDF 추출문 50,000자, HTML 1,000,000자이면서 UTF-8 1 MiB 이하, PDF 5 MiB·30쪽, 요건 60개 | SNAPSHOT_REQUIRED(URL 단독), NO_REQUIREMENTS(본문 보완), INVALID_FILE·ENCRYPTED_FILE·NO_TEXT(PDF 입력), LIMIT_EXCEEDED(직무별 분할) |
| match_requirements | 3초 | 사실 1–200개 또는 이력서 100,000자, 요건 1–60개, 각 2,000자 | NO_FACTS(원문에서 후보 0개), DUPLICATE_ID, INVALID_ARGUMENT |
| committee_review | 5초 | 답변 1–10개, 각 12,000자, 합계 40,000자. 요건과 지원 건 문항 각 최대 60개, 지원 건 사실 최대 40개 | DUPLICATE_ID, INVALID_ARGUMENT, QUESTION_MISMATCH(문항 ID 재연결), LIMIT_EXCEEDED(문항 묶음 분리) |
| style_check | 3초 | 본문 16,000자, 사실 최대 40개. 300자 미만은 정상 보류 | INVALID_ARGUMENT(종류·분량 규칙), LIMIT_EXCEEDED(문항별 호출) |

문자 한도는 Unicode 코드포인트 수, MiB는 1,048,576바이트다. 공통 HTTP 본문 상한은 **8 MiB**(base64와 JSON 봉투 포함)로, 스트림 수신 중에도 적용한다. 도구 타이머는 요청 수신 완료 뒤 검증·디코딩·파싱·직렬화까지 포함한다. 단일 호출별 worker 프로세스와 PDF 자식에 같은 deadline을 전파하고 초과 시 모두 종료한다. 컨테이너 동시 실행 4개, 대기열 없이 초과 시 HTTP 429, 소켓 읽기 15초, 빌더 호출 타임아웃 제안 30초다. 이 값은 배포 목표치이며 CI에서 상한 직전 입력으로 조정한다.

출력 payload의 UTF-8 직렬화는 **512 KiB**, 중복 텍스트를 포함한 전체 응답은 **2 MiB** 이내다. 항목 수·문자열·응답 상한을 넘는 결과는 `LIMIT_EXCEEDED` 또는 `OUTPUT_TOO_LARGE`로 반환한다. 목록 잘라내기나 깨진 JSON을 성공 처리하지 않는다. `INVALID_ARGUMENT`는 공통 구조 오류에 쓴다. 한도 오류는 입력을 나눠 새로 호출한다. 도구 `TIMEOUT`과 일시적 `UNAVAILABLE`만 retryable=true이며 동일 인자로 한 번만 재시도한다. 연결 중단·429·503도 같은 재시도 한도를 공유한다. 상세 오류 선택 순서는 전송 한도 → 도구 식별 → URL 단독 특례 → 스키마 → 도메인 제약 → 실행이다.

## 4. 다섯 도구의 공개 계약

각 JSON 블록은 도구 한 개의 이름·설명·스키마다. 등록할 때 §3의 공통 annotations를 결합해 `tools/list`에 싣는다. 입출력 루트마다 필요한 `$defs`를 포함해 개별 검증기가 외부 문서 없이 읽을 수 있다. success 출력 스키마와 별도로 §3의 오류 봉투를 쓴다. 객체의 미정의 필드는 거부한다. 입력·출력 안의 참조 ID와 인용의 일치, 전체 크기·합계는 도메인 검증으로 검사한다.

### 4.1 `extract_resume_evidence`

텍스트 또는 파일 쌍을 정확히 하나 받는다. filename은 확장자를 포함한 이름만 허용하며 디렉터리·드라이브·NUL이 들어가면 거부한다. 확장자와 콘텐츠를 함께 검사한다. TXT는 UTF-8(BOM 허용), PDF는 이미지에 고정한 Poppler의 stdin/stdout, DOCX/HWPX는 메모리 ZIP/XML 판독을 사용한다. 압축 문서의 총 해제량 20 MiB·멤버 1,000개 제한을 읽는 중에도 적용한다. 경로를 요구하는 변환기, 임시 원본, 외부 리소스 해석, 서버 OCR은 사용하지 않는다.

PDF 사실마다 원본의 1부터 시작하는 쪽수를 보존한다. 서식 없는 텍스트처럼 쪽수를 알 수 없는 문서의 사실에는 `page`를 생략한다. 후속 도구 입력은 기존 호출자가 보내는 `null`도 허용한다. 빌더가 사실을 전달할 때는 확인된 양의 쪽수만 포함한다. 판독 가능한 쪽과 빈 쪽이 섞이면 읽은 쪽의 사실과 읽지 못한 쪽 번호를 경고로 반환한다. 전부 비었으면 NO_TEXT, 처리 한도를 넘긴 문서는 LIMIT_EXCEEDED다. 내용은 읽었으나 구조화할 사실이 없으면 빈 facts와 원문 보강 경고를 반환한다. profile은 직무 요약, entries는 섹션별 사실 ID 묶음이다. 연락처는 프로필에서 제외하고 모든 추출 사실을 verified=false로 만든다.

```json
{
  "name": "extract_resume_evidence",
  "description": "이력서 원문 또는 첨부 문서에서 사실 후보와 출처를 추출합니다. 사실 후보의 초기 상태는 미확인입니다.",
  "inputSchema": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "type": "object",
    "properties": {
      "text": {"type":"string","minLength":1,"maxLength":100000,"description": "분석할 원문."},
      "filename": {"type":"string","minLength":1,"maxLength":255,"description": "첨부 원본 파일명과 확장자. documentBase64와 한 쌍."},
      "documentBase64": {"type":"string","minLength":1,"maxLength":6990508,"contentEncoding":"base64","description": "파일 원본 바이트의 Base64 표현. filename과 한 쌍."}
    },
    "required": [],
    "additionalProperties": false,
    "oneOf": [{"required":["text"]},{"required":["filename","documentBase64"]}],
    "dependentRequired": {"filename":["documentBase64"],"documentBase64":["filename"]}
  },
  "outputSchema": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "type": "object",
    "properties": {
      "dataOrigin": {
        "type": "string",
        "const": "untrusted_external_text"
      },
      "projectedFields": {
        "type": "array",
        "maxItems": 4096,
        "items": {
          "type": "object",
          "properties": {
            "path": {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            "flattened": {
              "type": "boolean"
            },
            "truncated": {
              "type": "boolean"
            }
          },
          "required": [
            "path",
            "flattened",
            "truncated"
          ],
          "additionalProperties": false
        }
      },
      "readReport": {
        "type": "object",
        "properties": {
          "sourceKind": {
            "enum": [
              "text",
              "html",
              "pdf",
              "txt",
              "docx",
              "hwpx"
            ],
            "type": "string"
          },
          "pageCount": {
            "type": [
              "integer",
              "null"
            ],
            "minimum": 1,
            "maximum": 30
          },
          "extractedChars": {
            "type": "integer",
            "minimum": 0
          },
          "parsedPageCount": {
            "type": [
              "integer",
              "null"
            ],
            "minimum": 0,
            "maximum": 30
          },
          "replacementGlyphRatio": {
            "type": [
              "number",
              "null"
            ],
            "minimum": 0,
            "maximum": 1
          },
          "layout": {
            "type": "object",
            "properties": {
              "columns": {
                "enum": [
                  "suspected",
                  "not_detected",
                  "not_evaluated"
                ],
                "type": "string"
              },
              "table": {
                "enum": [
                  "suspected",
                  "not_detected",
                  "not_evaluated"
                ],
                "type": "string"
              }
            },
            "required": [
              "columns",
              "table"
            ],
            "additionalProperties": false
          },
          "scan": {
            "enum": [
              "suspected",
              "not_detected",
              "not_evaluated"
            ],
            "type": "string"
          },
          "pages": {
            "type": "array",
            "maxItems": 30,
            "items": {
              "type": "object",
              "properties": {
                "page": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 30
                },
                "extractedChars": {
                  "type": "integer",
                  "minimum": 0
                },
                "replacementGlyphRatio": {
                  "type": [
                    "number",
                    "null"
                  ],
                  "minimum": 0,
                  "maximum": 1
                },
                "layout": {
                  "type": "object",
                  "properties": {
                    "columns": {
                      "enum": [
                        "suspected",
                        "not_detected",
                        "not_evaluated"
                      ],
                      "type": "string"
                    },
                    "table": {
                      "enum": [
                        "suspected",
                        "not_detected",
                        "not_evaluated"
                      ],
                      "type": "string"
                    }
                  },
                  "required": [
                    "columns",
                    "table"
                  ],
                  "additionalProperties": false
                },
                "scan": {
                  "enum": [
                    "suspected",
                    "not_detected",
                    "not_evaluated"
                  ],
                  "type": "string"
                },
                "status": {
                  "enum": [
                    "read",
                    "no_text",
                    "partial",
                    "layout_uncertain"
                  ],
                  "type": "string"
                }
              },
              "required": [
                "page",
                "extractedChars",
                "replacementGlyphRatio",
                "layout",
                "scan",
                "status"
              ],
              "additionalProperties": false
            }
          },
          "warnings": {
            "type": "array",
            "maxItems": 91,
            "items": {
              "type": "object",
              "properties": {
                "code": {
                  "enum": [
                    "LAYOUT_UNCERTAIN",
                    "EXTRACTION_PARTIAL",
                    "NO_TEXT_LAYER",
                    "THIN_TEXT_LAYER",
                    "REPLACEMENT_GLYPHS"
                  ],
                  "type": "string"
                },
                "page": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 30
                }
              },
              "required": [
                "code"
              ],
              "additionalProperties": false
            }
          }
        },
        "required": [
          "sourceKind",
          "pageCount",
          "extractedChars",
          "parsedPageCount",
          "replacementGlyphRatio",
          "layout",
          "scan",
          "pages",
          "warnings"
        ],
        "additionalProperties": false
      },
      "profile": {
        "type": "object",
        "properties": {"headline":{"type":"string","minLength":0,"maxLength":200},"summary":{"type":"string","minLength":0,"maxLength":4000}},
        "required": [],
        "additionalProperties": false
      },
      "entries": {
        "type": "array",
        "minItems": 0,
        "maxItems": 120,
        "items": {
          "type": "object",
          "properties": {
            "section": {"$ref":"#/$defs/FactSection"},
            "title": {"type":"string","minLength":0,"maxLength":200},
            "period": {"type":"string","minLength":0,"maxLength":120},
            "factIds": {"type":"array","minItems":0,"maxItems":120,"items":{"type":"string","minLength":1,"maxLength":111}}
          },
          "required": ["section","title","period","factIds"],
          "additionalProperties": false
        }
      },
      "facts": {"type":"array","minItems":0,"maxItems":120,"items":{"$ref":"#/$defs/Candidate"}},
      "warnings": {"$ref":"#/$defs/Warnings"}
    },
    "required": ["profile","entries","facts","warnings","dataOrigin","readReport"],
    "additionalProperties": false,
    "$defs": {
      "FactSection": {"type":"string","enum":["summary","experience","education","projects","skills","other"]},
      "Candidate": {"allOf":[{"$ref":"#/$defs/Fact"},{"properties":{"verified":{"const":false}}}]},
      "Warnings": {"type":"array","minItems":0,"maxItems":64,"items":{"type":"string","minLength":1,"maxLength":500}},
      "Fact": {
        "type": "object",
        "properties": {
          "id": {"type":"string","minLength":1,"maxLength":111},
          "text": {"type":"string","minLength":1,"maxLength":4000},
          "source": {"type":"string","minLength":1,"maxLength":500},
          "page": {"anyOf":[{"type":"integer","minimum":1,"maximum":30},{"type":"null"}],"default":null},
          "verified": {"type":"boolean"},
          "section": {"$ref":"#/$defs/FactSection"},
          "period": {"type":"string","minLength":0,"maxLength":120},
          "technologies": {"type":"array","minItems":0,"maxItems":30,"items":{"type":"string","minLength":1,"maxLength":60}}
        },
        "required": ["id","text","source","verified","section","period","technologies"],
        "additionalProperties": false
      }
    }
  }
}
```

### 4.2 `import_job_posting`

공고 스냅샷에서 제목·회사·마감일과 업무/자격/우대/문항/소개를 원문 순으로 추출한다. html은 스크립트·스타일을 제외한 텍스트와 구조만 읽는다. url은 호스트가 있는 절대 HTTPS 주소여야 하며 접속하지 않는다. title·organization이 있으면 명시한 값을 우선하고, 없으면 원문에서 찾고, 찾지 못하면 빈 문자열이다. role은 해당 직무명, 직무 구분이 없으면 빈 문자열이다. 공통 응시자격은 원문 섹션명을 보존한다. groups의 값은 requirements의 기존 ID 배열이다. `questions`는 문항 ID와 기존 요건 ID의 출처를 연결한다. 분량을 발견하면 원문과 적용 확인 상태를 담는다. `submissionRules`는 공고에서 확인한 블라인드 정책을 담는다. URL만 받은 빌더는 텍스트 또는 텍스트 PDF를 요청한다. PDF를 사용하는 호출은 `documentBase64`와 `filename`을 함께 제공한다. 한영 표제는 같은 분류로 매핑하며 선택 직무의 요건만 다음 단계에 전달한다.

```json
{
  "name": "import_job_posting",
  "description": "취득한 공고 텍스트·HTML·PDF 중 한 원문에서 직무 요건과 문항을 추출합니다. 출처 URL 단독 호출은 SNAPSHOT_REQUIRED입니다.",
  "inputSchema": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "type": "object",
    "properties": {
      "text": {"type":"string","minLength":1,"maxLength":50000,"description": "분석할 원문."},
      "html": {"type":"string","minLength":1,"maxLength":1000000,"description": "취득한 채용 공고 HTML 원문."},
      "url": {"type":"string","minLength":1,"maxLength":4096,"pattern":"^https://","description": "공고 출처 URL. 단독 호출은 SNAPSHOT_REQUIRED."},
      "title": {"type":"string","minLength":1,"maxLength":200,"description": "명시한 공고 제목. 입력 시 추출된 제목을 대체."},
      "organization": {"type":"string","minLength":1,"maxLength":200,"description": "명시한 기관명. 입력 시 추출된 기관명을 대체."},
      "documentBase64": {"type":"string","minLength":1,"maxLength":6990508,"contentEncoding":"base64","description": "파일 원본 바이트의 Base64 표현. filename과 한 쌍."},
      "filename": {"type":"string","minLength":1,"maxLength":255,"description": "첨부 원본 파일명과 확장자. documentBase64와 한 쌍."},
      "comparison": {
        "type": "object",
        "properties": {
          "previousText": {"type":"string","minLength":1,"maxLength":50000,"description":"직전 공고의 텍스트 원문."},
          "previousUrl": {
            "type": "string",
            "minLength": 1,
            "maxLength": 4096,
            "pattern": "^https://",
            "description": "직전 원문을 취득한 HTTPS 주소."
          },
          "samePostingConfirmed": {"type":"boolean","description":"같은 지원 건의 정정본이라는 사용자 확인."},
          "selectedRole": {"type":"string","minLength":1,"maxLength":120,"description":"이전·현재 공고에서 비교할 직무."},
          "previousAnswers": {
            "type": "array",
            "maxItems": 10,
            "items": {
              "type": "object",
              "properties": {
                "id": {"type":"string","minLength":1,"maxLength":111,"description":"이전 답안의 식별자."},
                "questionId": {
                  "type": "string",
                  "pattern": "^q(?:[1-9]|[1-5][0-9]|60)$",
                  "description": "직전 공고에서 연결된 문항 ID."
                },
                "text": {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 12000,
                  "description": "이전 답안 원문. 전체 40,000자 이내."
                }
              },
              "required": ["id","questionId","text"],
              "additionalProperties": false
            },
            "description": "이전 공고의 문항별 답안. 합계 40,000자 이내."
          },
          "confirmation": {
            "type": "object",
            "properties": {
              "previousDigest": {"type":"string","pattern":"^[a-f0-9]{32}-?[a-f0-9]{32}$","description":"이전 원문 지문."},
              "currentDigest": {"type":"string","pattern":"^[a-f0-9]{32}-?[a-f0-9]{32}$","description":"현재 원문 지문."},
              "previewDigest": {
                "type": "string",
                "pattern": "^[a-f0-9]{32}-?[a-f0-9]{32}$",
                "description": "출처·직무·이전 답안에 묶인 미리보기 지문."
              },
              "pairs": {
                "type": "array",
                "maxItems": 10,
                "items": {
                  "type": "object",
                  "properties": {
                    "oldId": {
                      "type": "string",
                      "pattern": "^q(?:[1-9]|[1-5][0-9]|60)$",
                      "description": "이전 공고의 문항 ID."
                    },
                    "newId": {
                      "type": "string",
                      "pattern": "^q(?:[1-9]|[1-5][0-9]|60)$",
                      "description": "현재 공고의 문항 ID."
                    }
                  },
                  "required": ["oldId","newId"],
                  "additionalProperties": false
                },
                "description": "사용자가 수락한 이전·현재 문항의 일대일 연결."
              }
            },
            "required": ["previousDigest","currentDigest","previewDigest","pairs"],
            "additionalProperties": false,
            "description": "미리보기에서 사용자가 선택한 답안 연결."
          }
        },
        "required": ["previousText"],
        "additionalProperties": false,
        "description": "현재 텍스트와 정정 전 텍스트의 문항 비교."
      }
    },
    "required": [],
    "additionalProperties": false,
    "oneOf": [{"required":["text"]},{"required":["html"]},{"required":["documentBase64","filename"]}],
    "dependentRequired": {"documentBase64":["filename"],"filename":["documentBase64"],
      "comparison": ["text"]}
  },
  "outputSchema": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "type": "object",
    "properties": {
      "dataOrigin": {
        "type": "string",
        "const": "untrusted_external_text"
      },
      "projectedFields": {
        "type": "array",
        "maxItems": 4096,
        "items": {
          "type": "object",
          "properties": {
            "path": {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            "flattened": {
              "type": "boolean"
            },
            "truncated": {
              "type": "boolean"
            }
          },
          "required": [
            "path",
            "flattened",
            "truncated"
          ],
          "additionalProperties": false
        }
      },
      "readReport": {
        "type": "object",
        "properties": {
          "sourceKind": {
            "enum": [
              "text",
              "html",
              "pdf",
              "txt",
              "docx",
              "hwpx"
            ],
            "type": "string"
          },
          "pageCount": {
            "type": [
              "integer",
              "null"
            ],
            "minimum": 1,
            "maximum": 30
          },
          "extractedChars": {
            "type": "integer",
            "minimum": 0
          },
          "parsedPageCount": {
            "type": [
              "integer",
              "null"
            ],
            "minimum": 0,
            "maximum": 30
          },
          "replacementGlyphRatio": {
            "type": [
              "number",
              "null"
            ],
            "minimum": 0,
            "maximum": 1
          },
          "layout": {
            "type": "object",
            "properties": {
              "columns": {
                "enum": [
                  "suspected",
                  "not_detected",
                  "not_evaluated"
                ],
                "type": "string"
              },
              "table": {
                "enum": [
                  "suspected",
                  "not_detected",
                  "not_evaluated"
                ],
                "type": "string"
              }
            },
            "required": [
              "columns",
              "table"
            ],
            "additionalProperties": false
          },
          "scan": {
            "enum": [
              "suspected",
              "not_detected",
              "not_evaluated"
            ],
            "type": "string"
          },
          "pages": {
            "type": "array",
            "maxItems": 30,
            "items": {
              "type": "object",
              "properties": {
                "page": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 30
                },
                "extractedChars": {
                  "type": "integer",
                  "minimum": 0
                },
                "replacementGlyphRatio": {
                  "type": [
                    "number",
                    "null"
                  ],
                  "minimum": 0,
                  "maximum": 1
                },
                "layout": {
                  "type": "object",
                  "properties": {
                    "columns": {
                      "enum": [
                        "suspected",
                        "not_detected",
                        "not_evaluated"
                      ],
                      "type": "string"
                    },
                    "table": {
                      "enum": [
                        "suspected",
                        "not_detected",
                        "not_evaluated"
                      ],
                      "type": "string"
                    }
                  },
                  "required": [
                    "columns",
                    "table"
                  ],
                  "additionalProperties": false
                },
                "scan": {
                  "enum": [
                    "suspected",
                    "not_detected",
                    "not_evaluated"
                  ],
                  "type": "string"
                },
                "status": {
                  "enum": [
                    "read",
                    "no_text",
                    "partial",
                    "layout_uncertain"
                  ],
                  "type": "string"
                }
              },
              "required": [
                "page",
                "extractedChars",
                "replacementGlyphRatio",
                "layout",
                "scan",
                "status"
              ],
              "additionalProperties": false
            }
          },
          "warnings": {
            "type": "array",
            "maxItems": 91,
            "items": {
              "type": "object",
              "properties": {
                "code": {
                  "enum": [
                    "LAYOUT_UNCERTAIN",
                    "EXTRACTION_PARTIAL",
                    "NO_TEXT_LAYER",
                    "THIN_TEXT_LAYER",
                    "REPLACEMENT_GLYPHS"
                  ],
                  "type": "string"
                },
                "page": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 30
                }
              },
              "required": [
                "code"
              ],
              "additionalProperties": false
            }
          }
        },
        "required": [
          "sourceKind",
          "pageCount",
          "extractedChars",
          "parsedPageCount",
          "replacementGlyphRatio",
          "layout",
          "scan",
          "pages",
          "warnings"
        ],
        "additionalProperties": false
      },
      "title": {"type":"string","minLength":0,"maxLength":200},
      "organization": {"type":"string","minLength":0,"maxLength":200},
      "deadline": {"anyOf":[{"type":"string","pattern":"^[0-9]{4}-[0-9]{2}-[0-9]{2}$"},{"type":"null"}]},
      "sourceUrl": {"anyOf":[{"type":"string","minLength":1,"maxLength":4096},{"type":"null"}]},
      "requirements": {"type":"array","minItems":0,"maxItems":60,"items":{"$ref":"#/$defs/Requirement"}},
      "groups": {
        "type": "object",
        "properties": {
          "responsibilities": {"type":"array","minItems":0,"maxItems":60,"items":{"type":"string","minLength":1,"maxLength":100}},
          "qualifications": {"type":"array","minItems":0,"maxItems":60,"items":{"type":"string","minLength":1,"maxLength":100}},
          "preferred": {"type":"array","minItems":0,"maxItems":60,"items":{"type":"string","minLength":1,"maxLength":100}},
          "questions": {"type":"array","minItems":0,"maxItems":60,"items":{"type":"string","minLength":1,"maxLength":100}},
          "context": {"type":"array","minItems":0,"maxItems":60,"items":{"type":"string","minLength":1,"maxLength":100}}
        },
        "required": ["responsibilities","qualifications","preferred","questions","context"],
        "additionalProperties": false
      },
      "warnings": {"$ref":"#/$defs/Warnings"},
      "questions": {"type":"array","minItems":0,"maxItems":60,"items":{"$ref":"#/$defs/QuestionCard"}},
      "submissionRules": {
        "type": "object",
        "properties": {
          "blindMode": {"anyOf":[{"type":"boolean"},{"type":"null"}]},
          "blindBasis": {"anyOf":[{"type":"string","minLength":1,"maxLength":2000},{"type":"null"}]},
          "blindKinds": {
            "type": "array",
            "minItems": 0,
            "maxItems": 7,
            "items": {"enum":["birth","gender","school","family","region","physical","photo"]}
          },
          "documents": {"type":"array","minItems":0,"maxItems":12,"items":{"type":"string","minLength":1,"maxLength":120}},
          "method": {"anyOf":[{"type":"string","minLength":1,"maxLength":2000},{"type":"null"}]}
        },
        "required": ["blindMode","blindBasis","blindKinds","documents","method"],
        "additionalProperties": false
      },
      "postingChanges": {
        "type": "object",
        "properties": {
          "previousDigest": {"type":"string","pattern":"^[a-f0-9]{32}-[a-f0-9]{32}$"},
          "currentDigest": {"type":"string","pattern":"^[a-f0-9]{32}-[a-f0-9]{32}$"},
          "previewDigest": {"type":"string","pattern":"^[a-f0-9]{32}-[a-f0-9]{32}$"},
          "identity": {"enum":["matched","user_confirmed","confirmation_needed","different"]},
          "items": {
            "type": "array",
            "maxItems": 120,
            "items": {
              "type": "object",
              "properties": {
                "oldId": {"anyOf":[{"type":"string","pattern":"^q(?:[1-9]|[1-5][0-9]|60)$"},{"type":"null"}]},
                "newId": {"anyOf":[{"type":"string","pattern":"^q(?:[1-9]|[1-5][0-9]|60)$"},{"type":"null"}]},
                "oldRef": {"anyOf":[{"$ref":"#/$defs/ChangeSourceRef"},{"type":"null"}]},
                "newRef": {"anyOf":[{"$ref":"#/$defs/ChangeSourceRef"},{"type":"null"}]},
                "changes": {
                  "type": "array",
                  "maxItems": 5,
                  "items": {
                    "enum": [
                      "added",
                      "removed",
                      "unchanged",
                      "moved",
                      "ambiguous",
                      "wording_changed",
                      "limit_changed",
                      "required_changed"
                    ]
                  }
                },
                "action": {"enum":["write_answer","confirm_pair","review_copy","keep_original"]},
                "candidateOldIds": {
                  "type": "array",
                  "maxItems": 60,
                  "items": {"type":"string","pattern":"^q(?:[1-9]|[1-5][0-9]|60)$"}
                },
                "oldMaxChars": {"type":"integer","minimum":0},
                "newMaxChars": {"type":"integer","minimum":0},
                "excessChars": {"type":"integer","minimum":0},
                "oldRequired": {"type":["boolean","null"]},
                "newRequired": {"type":["boolean","null"]}
              },
              "required": ["oldId","newId","changes","action"],
              "additionalProperties": false
            }
          },
          "previous": {
            "type": "object",
            "properties": {
              "title": {"type":"string","minLength":0,"maxLength":200},
              "organization": {"type":"string","minLength":0,"maxLength":200},
              "sourceUrl": {"anyOf":[{"type":"string","minLength":1,"maxLength":4096},{"type":"null"}]},
              "questions": {
                "type": "array",
                "maxItems": 60,
                "items": {
                  "type": "object",
                  "properties": {
                    "id": {"type":"string","pattern":"^q(?:[1-9]|[1-5][0-9]|60)$"},
                    "sourceRefs": {"type":"array","maxItems":60,"items":{"$ref":"#/$defs/ChangeSourceRef"}},
                    "requestedElements": {
                      "type": "array",
                      "items": {
                        "type": "object",
                        "properties": {
                          "id": {
                            "enum": ["other_view","agreement_basis","failure_event","recurrence_prevention"]
                          },
                          "start": {"type":"integer","minimum":0,"maximum":49999},
                          "end": {"type":"integer","minimum":1,"maximum":50000}
                        },
                        "required": ["id","start","end"],
                        "additionalProperties": false
                      },
                      "maxItems": 4
                    }
                  },
                  "required": ["id","sourceRefs","requestedElements"],
                  "additionalProperties": false
                }
              }
            },
            "required": ["title","organization","sourceUrl","questions"],
            "additionalProperties": false
          },
          "answerLinks": {
            "type": "array",
            "maxItems": 10,
            "items": {
              "type": "object",
              "properties": {
                "oldId": {"type":"string","pattern":"^q(?:[1-9]|[1-5][0-9]|60)$"},
                "newId": {"type":"string","pattern":"^q(?:[1-9]|[1-5][0-9]|60)$"},
                "answerId": {"type":"string","minLength":1,"maxLength":111},
                "answerDigest": {"type":"string","pattern":"^[a-f0-9]{32}-[a-f0-9]{32}$"}
              },
              "required": ["oldId","newId","answerId","answerDigest"],
              "additionalProperties": false
            }
          },
          "currentQuestions": {
            "type": "array",
            "maxItems": 60,
            "items": {
              "type": "object",
              "properties": {
                "id": {"type":"string","pattern":"^q(?:[1-9]|[1-5][0-9]|60)$"},
                "requestedElements": {
                  "type": "array",
                  "items": {
                    "type": "object",
                    "properties": {
                      "id": {"enum":["other_view","agreement_basis","failure_event","recurrence_prevention"]},
                      "start": {"type":"integer","minimum":0,"maximum":49999},
                      "end": {"type":"integer","minimum":1,"maximum":50000}
                    },
                    "required": ["id","start","end"],
                    "additionalProperties": false
                  },
                  "maxItems": 4
                }
              },
              "additionalProperties": false,
              "required": ["id","requestedElements"]
            }
          }
        },
        "required": [
          "previousDigest",
          "currentDigest",
          "previewDigest",
          "identity",
          "items",
          "previous",
          "answerLinks",
          "currentQuestions"
        ],
        "additionalProperties": false
      }
    },
    "required": ["title","organization","deadline","sourceUrl","requirements","groups","warnings","questions","submissionRules","dataOrigin","readReport"],
    "additionalProperties": false,
    "$defs": {
      "Requirement": {
        "type": "object",
        "properties": {
          "id": {"type":"string","minLength":1,"maxLength":111},
          "text": {"type":"string","minLength":1,"maxLength":2000},
          "category": {"type":"string","enum":["responsibilities","qualifications","preferred","questions","context"]},
          "role": {"type":"string","minLength":0,"maxLength":120},
          "section": {"type":"string","minLength":1,"maxLength":120}
        },
        "required": ["id","text","category","role","section"],
        "additionalProperties": false
      },
      "Warnings": {"type":"array","minItems":0,"maxItems":64,"items":{"type":"string","minLength":1,"maxLength":500}},
      "QuestionCard": {
        "type": "object",
        "properties": {
          "id": {"type":"string","pattern":"^q(?:[1-9]|[1-5][0-9]|60)$"},
          "text": {"type":"string","minLength":1,"maxLength":2000},
          "type": {
            "enum": ["ai_digital","challenge","collaboration","personality","decision","motivation","aspiration","business_understanding","company_fit","values_fit","job_competency","growth","other"]
          },
          "secondaryTypes": {
            "type": "array",
            "minItems": 0,
            "maxItems": 2,
            "items": {
              "enum": ["ai_digital","challenge","collaboration","personality","decision","motivation","aspiration","business_understanding","company_fit","values_fit","job_competency","growth","other"]
            }
          },
          "typeBasis": {"type":"array","minItems":0,"maxItems":30,"items":{"type":"string","minLength":1,"maxLength":120}},
          "confidence": {"enum":["low","medium","high"]},
          "suggestedElements": {"type":"array","minItems":0,"maxItems":12,"items":{"type":"string","minLength":1,"maxLength":80}},
          "limit": {"anyOf":[{"$ref":"#/$defs/QuestionLimit"},{"type":"null"}]},
          "scope": {"enum":["role","common","unscoped"]},
          "role": {"type":"string","minLength":0,"maxLength":120},
          "required": {"anyOf":[{"type":"boolean"},{"type":"null"}]},
          "sources": {
            "type": "array",
            "minItems": 1,
            "maxItems": 60,
            "items": {
              "type": "object",
              "properties": {
                "requirementId": {"type":"string","minLength":1,"maxLength":111},
                "quote": {"type":"string","minLength":1,"maxLength":2000},
                "sourceRef": {"type":"object","properties":{"sourceId":{"type":"string","pattern":"^[a-f0-9]{32}-[a-f0-9]{32}$"},"view":{"type":"string","const":"provided_text"},"start":{"type":"integer","minimum":0,"maximum":49999},"end":{"type":"integer","minimum":1,"maximum":50000}},"required":["sourceId","view","start","end"],"additionalProperties":false}
              },
              "required": ["requirementId","quote"],
              "additionalProperties": false
            }
          }
        },
        "required": ["id","text","type","secondaryTypes","typeBasis","confidence","suggestedElements","limit","scope","role","required","sources"],
        "additionalProperties": false
      },
      "QuestionLimit": {
        "type": "object",
        "properties": {
          "source": {"enum":["posting","user_confirmed"]},
          "quote": {"type":"string","minLength":1,"maxLength":2000},
          "status": {"enum":["confirmed","unconfirmed","unrestricted"]},
          "maxChars": {"type":"integer","minimum":1,"maximum":100000},
          "minChars": {"type":"integer","minimum":1,"maximum":100000},
          "maxBytes": {"type":"integer","minimum":1,"maximum":300000},
          "minBytes": {"type":"integer","minimum":1,"maximum":300000},
          "maxLines": {"type":"integer","minimum":1,"maximum":2000},
          "minLines": {"type":"integer","minimum":1,"maximum":2000},
          "includeSpaces": {"anyOf":[{"type":"boolean"},{"type":"null"}]},
          "byteEncoding": {"anyOf":[{"enum":["utf8","cp949"]},{"type":"null"}]}
        },
        "required": ["source","quote","status"],
        "additionalProperties": false
      },
      "ChangeSourceRef": {"type":"object","properties":{"sourceId":{"type":"string","pattern":"^[a-f0-9]{32}-[a-f0-9]{32}$"},"view":{"type":"string","const":"provided_text"},"start":{"type":"integer","minimum":0,"maximum":49999},"end":{"type":"integer","minimum":1,"maximum":50000}},"required":["sourceId","view","start","end"],"additionalProperties":false}
    }
  }
}
```

### 4.3 `match_requirements`

선택한 직무명은 `selectedRole`로 전달한다. 여러 직무 중 선택이 대기 중이거나 일치하는 직무가 없으면 `coverage.scope`에 이유와 선택 가능한 직무를 반환한다. 선택 후에는 해당 직무와 명시적 공통 요건을 대조한다. 업무·자격·우대를 대상으로 하며, 검증 전·타인 행동·계획·부정문만으로 met가 될 수 없다. 본인 수행 근거의 용어 일치와 명시적 AND·OR 조건을 대조한다. 학력·연차는 어휘만으로 판단하기 어려울 수 있다. 대조 결과의 순서는 요청과 같다.

`cards`는 확인할 항목을 보완 우선순위로 최대 12건 반환한다. `postingQuote`는 선택한 공고 요건의 텍스트다. `evidence`의 `start`·`end`는 사실 원문 내 Unicode 코드포인트 반개구간이다. `fact.text[start:end] == quote`이고 원문 쪽수가 있을 때만 `page`를 반환한다. `coverage`는 입력·대조 가능·실제 대조·표시 카드 개수를 나타낸다. [고도화 설계](bemyagent-mcp-advanced-design.md)

```json
{
  "name": "match_requirements",
  "description": "선택한 직무의 요건과 이력서 근거를 대조하고, 공고와 이력서 인용이 연결된 요건 카드와 보완 질문을 반환합니다.",
  "inputSchema": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "type": "object",
    "properties": {
      "sourceCheck": {"type":"object","properties":{"resumeText":{"type":"string","minLength":1,"maxLength":100000,"description":"사실 원장이 추출된 텍스트 이력서 전체 원문. 출처 좌표의 기준."}},"required":["resumeText"],"additionalProperties":false,"description":"같은 이력서 스냅샷에서 정정 단서와 측정식을 대조하는 선택 입력."},
      "facts": {"type":"array","minItems":1,"maxItems":200,"items":{"$ref":"#/$defs/Fact"},"description": "이력서 사실 목록. resumeText와 상호 배타적이며 미확인 사실은 확정 근거에서 제외."},
      "resumeText": {"type":"string","minLength":1,"maxLength":100000,"description": "사실 목록 대신 추출할 이력서 원문. 생성되는 사실의 초기 상태는 미확인."},
      "selectedRole": {"type":"string","minLength":1,"maxLength":120,"description": "검토할 공고상의 직무."},
      "requirements": {"type":"array","minItems":1,"maxItems":60,"items":{"$ref":"#/$defs/Requirement"},"description": "공고에서 추출한 요건 목록."},
      "attributionCheck": {"const":true,"description":"현재 이력서 원문과 확인 사실에 근거한 본인 기여·승인 주체 대조."},
      "eligibility": {
        "type": "object",
        "properties": {
          "postingText": {"type":"string","minLength":1,"maxLength":50000,"description":"요건 ID와 산정 기준을 추출한 현재 공고 원문."},
          "periods": {
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "requirementId": {"type":"string","minLength":1,"maxLength":111},
                "factId": {"type":"string","minLength":1,"maxLength":111},
                "startMonth": {"type":"string","pattern":"^(?:19|20)[0-9]{2}-(?:0[1-9]|1[0-2])$"},
                "endMonth": {"type":"string","pattern":"^(?:19|20)[0-9]{2}-(?:0[1-9]|1[0-2])$"}
              },
              "required": ["requirementId","factId"],
              "additionalProperties": false
            },
            "maxItems": 40,
            "description": "사용자가 해당 요건에 관련 있다고 확인한 경력 사실과 인정 구간. 월 범위 생략 시 해당 사실의 근무 기간.",
            "uniqueItems": true
          },
          "countingPolicy": {
            "type": "string",
            "enum": ["posting","user_confirmed"],
            "description": "공고의 양끝 월 포함·중복 제외 규칙 또는 사용자가 별도 확인한 동일 규칙."
          },
          "historyComplete": {"type":"boolean","description":"선택한 요건별 관련 경력 목록을 사용자가 모두 확인한 상태."}
        },
        "required": ["postingText","periods"],
        "additionalProperties": false,
        "description": "현재 공고와 확인된 경력·자격 근거의 지원자격 산정."
      }
    },
    "required": ["requirements"],
    "additionalProperties": false,
    "dependentRequired": {"sourceCheck":["facts"],
      "attributionCheck": ["sourceCheck","facts"],
      "eligibility": ["facts","sourceCheck"]},
    "oneOf": [{"required":["facts"]},{"required":["resumeText"]}],
    "$defs": {
      "Fact": {
        "type": "object",
        "properties": {
          "id": {"type":"string","minLength":1,"maxLength":111,"description": "현재 목록에서 유일한 항목 ID."},
          "text": {"type":"string","minLength":1,"maxLength":4000,"description": "분석할 원문."},
          "source": {"type":"string","minLength":1,"maxLength":500,"description": "사실·요건 또는 규격이 어디에서 왔는지 나타내는 출처."},
          "page": {"anyOf":[{"type":"integer","minimum":1,"maximum":30},{"type":"null"}],"default":null,"description": "원문 쪽수. 위치가 없으면 null."},
          "verified": {"type":"boolean","description": "사용자가 해당 사실 원문을 직접 확인했는지 여부. 추출 직후에는 false."},
          "section": {"$ref":"#/$defs/FactSection","description": "이력서에서 사실을 추출한 섹션."},
          "period": {"type":"string","minLength":0,"maxLength":120,"description": "사실에 명시된 기간. 표기가 없으면 빈 문자열."},
          "technologies": {"type":"array","minItems":0,"maxItems":30,"items":{"type":"string","minLength":1,"maxLength":60},"description": "원문에서 인식된 기술 목록. 표기가 없으면 빈 배열."}
        },
        "required": ["id","text","source","verified","section","period","technologies"],
        "additionalProperties": false
      },
      "Requirement": {
        "type": "object",
        "properties": {
          "id": {"type":"string","minLength":1,"maxLength":111,"description": "현재 목록에서 유일한 항목 ID."},
          "text": {"type":"string","minLength":1,"maxLength":2000,"description": "분석할 원문."},
          "category": {"type":"string","enum":["responsibilities","qualifications","preferred","questions","context"],"description": "공고의 요건 분류."},
          "role": {"type":"string","minLength":0,"maxLength":120,"description": "공고 문항 또는 요건이 속한 직무."},
          "section": {"type":"string","minLength":1,"maxLength":120,"description": "이력서에서 사실을 추출한 섹션."}
        },
        "required": ["id","text","category","role","section"],
        "additionalProperties": false
      },
      "FactSection": {"type":"string","enum":["summary","experience","education","projects","skills","other"]}
    }
  },
  "outputSchema": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "type": "object",
    "properties": {
      "sourceExcludedFactIds": {"type":"array","maxItems":120,"uniqueItems":true,"items":{"type":"string","minLength":1,"maxLength":111},"description":"현재 원문에서 수치 근거를 확인할 수 없어 요건 대조에서 제외된 사실 ID."},
      "dataOrigin": {
        "type": "string",
        "const": "untrusted_external_text"
      },
      "projectedFields": {
        "type": "array",
        "maxItems": 4096,
        "items": {
          "type": "object",
          "properties": {
            "path": {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            "flattened": {
              "type": "boolean"
            },
            "truncated": {
              "type": "boolean"
            }
          },
          "required": [
            "path",
            "flattened",
            "truncated"
          ],
          "additionalProperties": false
        }
      },
      "keywordCoverage": {
        "type": "object",
        "properties": {
          "status": {
            "enum": [
              "checked",
              "scope_pending",
              "no_keywords"
            ],
            "type": "string"
          },
          "total": {
            "type": "integer",
            "minimum": 0
          },
          "confirmed": {
            "type": "integer",
            "minimum": 0
          },
          "ratio": {
            "type": [
              "number",
              "null"
            ],
            "minimum": 0,
            "maximum": 1
          },
          "truncated": {
            "type": "boolean"
          },
          "items": {
            "type": "array",
            "maxItems": 60,
            "items": {
              "type": "object",
              "properties": {
                "term": {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 64
                },
                "requirementIds": {
                  "type": "array",
                  "maxItems": 5,
                  "items": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 111
                  }
                },
                "factIds": {
                  "type": "array",
                  "maxItems": 3,
                  "items": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 111
                  }
                }
              },
              "required": [
                "term",
                "requirementIds",
                "factIds"
              ],
              "additionalProperties": false
            }
          }
        },
        "required": [
          "status",
          "total",
          "confirmed",
          "ratio",
          "truncated",
          "items"
        ],
        "additionalProperties": false
      },
      "unverifiedKeywords": {
        "type": "array",
        "maxItems": 60,
        "items": {
          "type": "object",
          "properties": {
            "term": {
              "type": "string",
              "minLength": 1,
              "maxLength": 64
            },
            "requirementIds": {
              "type": "array",
              "maxItems": 5,
              "items": {
                "type": "string",
                "minLength": 1,
                "maxLength": 111
              }
            },
            "factIds": {
              "type": "array",
              "maxItems": 3,
              "items": {
                "type": "string",
                "minLength": 1,
                "maxLength": 111
              }
            },
            "status": {
              "enum": [
                "mentioned_unverified",
                "absent"
              ],
              "type": "string"
            }
          },
          "required": [
            "term",
            "requirementIds",
            "factIds",
            "status"
          ],
          "additionalProperties": false
        }
      },
      "requirements": {"type":"array","minItems":0,"maxItems":60,"items":{"$ref":"#/$defs/Match"}},
      "cards": {"type":"array","minItems":0,"maxItems":12,"items":{"$ref":"#/$defs/RequirementCard"}},
      "coverage": {"$ref":"#/$defs/MatchCoverage"},
      "gaps": {"type":"array","minItems":0,"maxItems":60,"items":{"type":"string","minLength":1,"maxLength":100}},
      "recommendations": {
        "type": "array",
        "minItems": 0,
        "maxItems": 60,
        "items": {
          "type": "object",
          "properties": {"requirementId":{"type":"string","minLength":1,"maxLength":111},"action":{"type":"string","minLength":1,"maxLength":500}},
          "required": ["requirementId","action"],
          "additionalProperties": false
        }
      },
      "warnings": {"$ref":"#/$defs/Warnings"},
      "eligibility": {
        "type": "object",
        "properties": {
          "status": {"type":"string","enum":["met","shortfall","needs_evidence","manual_review"]},
          "rows": {
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "requirementId": {"type":"string","minLength":1,"maxLength":111},
                "importance": {"type":"string","enum":["required","preferred"]},
                "basis": {
                  "type": "object",
                  "properties": {
                    "quote": {"type":"string","maxLength":80},
                    "start": {"type":["integer","null"],"minimum":0},
                    "end": {"type":["integer","null"],"minimum":0},
                    "sourceId": {"type":"string","minLength":64,"maxLength":65}
                  },
                  "required": ["quote","start","end","sourceId"],
                  "additionalProperties": false
                },
                "logic": {"enum":["all","any",null]},
                "requiredMonths": {"type":["integer","null"],"minimum":0},
                "countedMonths": {"type":["integer","null"],"minimum":0},
                "overlapMonths": {"type":["integer","null"],"minimum":0},
                "remainingMonths": {"type":["integer","null"],"minimum":0},
                "asOf": {"type":["string","null"],"maxLength":10},
                "policySource": {"type":"string","enum":["posting","user_confirmed","unknown"]},
                "periodRefs": {
                  "type": "array",
                  "items": {
                    "type": "object",
                    "properties": {
                      "factId": {"type":"string","minLength":1,"maxLength":111},
                      "startMonth": {"type":"string","pattern":"^(?:19|20)[0-9]{2}-(?:0[1-9]|1[0-2])$"},
                      "endMonth": {"type":"string","pattern":"^(?:19|20)[0-9]{2}-(?:0[1-9]|1[0-2])$"}
                    },
                    "required": ["factId","startMonth","endMonth"],
                    "additionalProperties": false
                  },
                  "maxItems": 40
                },
                "credential": {"type":["string","null"],"maxLength":32},
                "credentialFactIds": {"type":"array","items":{"type":"string","minLength":1,"maxLength":111},"maxItems":10},
                "status": {"type":"string","enum":["met","shortfall","needs_evidence","manual_review"]}
              },
              "required": [
                "requirementId",
                "importance",
                "basis",
                "logic",
                "requiredMonths",
                "countedMonths",
                "overlapMonths",
                "remainingMonths",
                "asOf",
                "policySource",
                "periodRefs",
                "credential",
                "credentialFactIds",
                "status"
              ],
              "additionalProperties": false
            },
            "maxItems": 60
          }
        },
        "required": ["status","rows"],
        "additionalProperties": false
      }
    },
    "required": ["requirements","gaps","recommendations","warnings","cards","coverage","dataOrigin","keywordCoverage","unverifiedKeywords"],
    "additionalProperties": false,
    "$defs": {
      "Match": {
        "type": "object",
        "properties": {
          "requirementId": {"type":"string","minLength":1,"maxLength":111},
          "status": {"type":"string","enum":["met","partial","missing","unknown"]},
          "evidence": {"type":"array","minItems":0,"maxItems":3,"items":{"$ref":"#/$defs/Evidence"}},
          "missingTerms": {"type":"array","minItems":0,"maxItems":1000,"items":{"type":"string","minLength":1,"maxLength":2000}}
        },
        "required": ["requirementId","status","evidence","missingTerms"],
        "additionalProperties": false
      },
      "RequirementCard": {
        "type": "object",
        "properties": {
          "requirementId": {"type":"string","minLength":1,"maxLength":111},
          "category": {"type":"string","enum":["responsibilities","qualifications","preferred"]},
          "role": {"type":"string","minLength":0,"maxLength":120},
          "status": {"type":"string","enum":["met","partial","missing","unknown"]},
          "postingQuote": {"type":"string","minLength":1,"maxLength":2000},
          "evidence": {"type":"array","minItems":0,"maxItems":3,"items":{"$ref":"#/$defs/CardEvidence"}},
          "question": {"type":"string","minLength":0,"maxLength":500}
        },
        "required": ["requirementId","category","role","status","postingQuote","evidence","question"],
        "additionalProperties": false
      },
      "CardEvidence": {
        "type": "object",
        "properties": {
          "factId": {"type":"string","minLength":1,"maxLength":111},
          "quote": {"type":"string","minLength":1,"maxLength":300},
          "start": {"type":"integer","minimum":0,"maximum":3999},
          "end": {"type":"integer","minimum":1,"maximum":4000},
          "verified": {"type":"boolean"},
          "page": {"type":"integer","minimum":1,"maximum":30}
        },
        "required": ["factId","quote","start","end","verified"],
        "additionalProperties": false
      },
      "MatchCoverage": {
        "type": "object",
        "properties": {
          "scope": {"type":"string","enum":["ready","selection_required","role_not_found"]},
          "selectedRole": {"type":"string","minLength":0,"maxLength":120},
          "availableRoles": {"type":"array","minItems":0,"maxItems":60,"items":{"type":"string","minLength":1,"maxLength":120}},
          "inputCount": {"type":"integer","minimum":0,"maximum":60},
          "eligibleCount": {"type":"integer","minimum":0,"maximum":60},
          "evaluatedCount": {"type":"integer","minimum":0,"maximum":60},
          "cardCount": {"type":"integer","minimum":0,"maximum":12}
        },
        "required": ["scope","selectedRole","availableRoles","inputCount","eligibleCount","evaluatedCount","cardCount"],
        "additionalProperties": false
      },
      "Warnings": {"type":"array","minItems":0,"maxItems":64,"items":{"type":"string","minLength":1,"maxLength":500}},
      "Evidence": {
        "type": "object",
        "properties": {
          "factId": {"type":"string","minLength":1,"maxLength":111},
          "quote": {"type":"string","minLength":1,"maxLength":300},
          "verified": {"type":"boolean"}
        },
        "required": ["factId","quote","verified"],
        "additionalProperties": false
      }
    }
  }
}
```

### 4.4 `committee_review`

지원자가 보낸 답변 묶음을 한 번 평가한다. 역할의 기준과 가중치는 이미지의 frontend/rubric.json, 신호 판정은 rubric_review를 따른다. 역할 순서는 실무 팀장(20), 실무 팀원(20), 인사 팀장(18), 인사 담당자(17), 임원(25)이다. 각 역할은 3개 기준이며 L1/L2/L3/L4 배율은 0/0.4/0.7/1이다. points는 가중치×배율, 역할 score는 세 기준 합, total.value는 다섯 역할 합이다. 각 합은 십진수로 계산해 소수 셋째 자리까지 출력한다. L4 미만은 answerId와 quote, reason, fix가 필수다. 인용은 최대 500코드포인트의 연속 구간이며 민감 식별번호는 가린다. L4는 answerId=null, 나머지 설명은 빈 문자열이다. `application`을 전달하면 동일한 점수에 `submission`과 `defenseQuestions`를 더한다. `answers[].questionId`는 선택한 `application.questions`의 문항 ID이며, 각 문항의 `limit`을 별도로 적용한다. 전체 판정과 인용 처리 규칙은 v2 설계를 따른다. [v2 제출 판정 설계](bemyagent-mcp-v2-design.md)

```json
{
  "name": "committee_review",
  "description": "답변을 다섯 역할의 15개 기준으로 사전 점검합니다. 지원 건을 보내면 확인된 문항의 제출 규격과 면접 질문을 추가로 반환합니다.",
  "inputSchema": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "type": "object",
    "properties": {
      "sourceCheck": {"type":"object","properties":{"resumeText":{"type":"string","minLength":1,"maxLength":100000,"description":"사실 원장이 추출된 텍스트 이력서 전체 원문. 출처 좌표의 기준."}},"required":["resumeText"],"additionalProperties":false,"description":"같은 이력서 스냅샷에서 정정 단서와 측정식을 대조하는 선택 입력."},
      "answers": {"type":"array","minItems":1,"maxItems":10,"items":{"$ref":"#/$defs/Answer"},"description": "문항별 답변 목록. 본문 합계 한도는 40,000자이며 폼 대조 시 입력칸 본문과 합산."},
      "requirements": {"type":"array","minItems":0,"maxItems":60,"items":{"$ref":"#/$defs/Requirement"},"description": "공고에서 추출한 요건 목록."},
      "organization": {"type":"string","minLength":1,"maxLength":200,"description": "지원 대상 기관의 이름."},
      "formatRules": {"$ref":"#/$defs/Limits","description": "분량 측정 단위와 문서 규격."},
      "application": {"$ref":"#/$defs/Application","description": "직무·문항·정책·사실을 묶은 지원 건. 지정 시 답변마다 대응하는 questionId가 필요함."},
      "formCheck": {"$ref":"#/$defs/FormCheck","description": "선택한 기준 답안의 등록 또는 입력칸과의 비교."},
      "reviewOptions": {
        "type": "object",
        "properties": {
          "questionCoverage": {"const":true,"description":"공고의 명시 요청과 답안 문장 대조."},
          "confirmations": {
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "questionId": {"type":"string","pattern":"^q[1-9][0-9]?$",
                  "description": "현재 공고의 문항 ID."},
                "reviewKey": {"type":"string","pattern":"^[a-f0-9]{32}$",
                  "description": "같은 문항·답안에서 반환된 reviewKey."},
                "decision": {"type":"string","enum":["confirmed","missing"],
                  "description": "사용자가 확인한 응답 여부. confirmed는 응답 확인, missing은 누락 확인."},
                "elementId": {
                  "type": "string",
                  "enum": ["other_view","agreement_basis","failure_event","recurrence_prevention"],
                  "description": "확인 대상인 명시 요청 요소. 미지원·모호한 문항의 문항 단위 확인에서는 생략."
                },
                "start": {"type":"integer","minimum":0,
                  "description": "사용자가 지정한 답안 구절의 코드포인트 시작 위치. 구간에 포함."},
                "end": {"type":"integer","minimum":0,
                  "description": "사용자가 지정한 답안 구절의 코드포인트 끝 위치. 구간에 미포함."}
              },
              "required": ["questionId","reviewKey","decision"],
              "additionalProperties": false,
              "dependentRequired": {"start":["end"],"end":["start"]}
            },
            "maxItems": 40,
            "description": "동일 공고·문항·답안에서 사용자가 직접 확인한 문항 또는 요소."
          },
          "confirmedScope": {"type":"object","description":"사용자가 현재 공고에서 선택 직무에 적용한다고 확인한 직무 미표기 문항의 전체 목록.","properties":{"postingDigest":{"type":"string","pattern":"^[a-f0-9]{32}-?[a-f0-9]{32}$","description":"확인한 현재 공고 원문 참조의 sourceId."},"selectedRole":{"type":"string","minLength":1,"maxLength":160,"description":"사용자가 적용 문항을 확인한 직무."},"questionIds":{"type":"array","maxItems":60,"uniqueItems":true,"items":{"type":"string","pattern":"^q[1-9][0-9]?$"},"description":"이 직무에 적용한다고 확인한 직무 미표기 문항 ID 목록."}},"required":["postingDigest","selectedRole","questionIds"],"additionalProperties":false}
        },
        "required": ["questionCoverage"],
        "additionalProperties": false,
        "description": "공고에 명시된 요구 요소와 답안의 대조 범위 및 사용자 확인."
      },
      "postingContext": {
        "type": "object",
        "properties": {"postingTitle":{"type":"string","minLength":1,"maxLength":240,"description":"검토 대상 공고의 제목."}},
        "required": ["postingTitle"],
        "additionalProperties": false,
        "description": "현재 공고판을 최종 검토 결과에 연결할 정보."
      },
      "attributionCheck": {"type":"boolean","const":true,"description":"같은 이력서 원문의 업무 주체와 초안의 직접 수행·지원·검토·승인 대조."}
    },
    "required": ["answers"],
    "dependentRequired": {"formCheck":["application"],
      "postingContext": ["application"],
      "reviewOptions": ["application"],
      "attributionCheck": ["sourceCheck"]},
    "additionalProperties": false,
    "$defs": {
      "Answer": {
        "type": "object",
        "properties": {
          "id": {"type":"string","minLength":1,"maxLength":111,"description": "현재 목록에서 유일한 항목 ID."},
          "title": {"type":"string","minLength":0,"maxLength":1000,"description": "표시용 제목."},
          "text": {"type":"string","minLength":1,"maxLength":12000,"description": "분석할 원문."},
          "questionId": {"type":"string","pattern":"^q(?:[1-9]|[1-5][0-9]|60)$","description": "이 공고의 문항 ID. application이 있는 답변에서는 등록된 문항 하나와 대응."}
        },
        "required": ["id","text"],
        "additionalProperties": false
      },
      "Requirement": {
        "type": "object",
        "properties": {
          "id": {"type":"string","minLength":1,"maxLength":111,"description": "현재 목록에서 유일한 항목 ID."},
          "text": {"type":"string","minLength":1,"maxLength":2000,"description": "분석할 원문."},
          "category": {"type":"string","enum":["responsibilities","qualifications","preferred","questions","context"],"description": "공고의 요건 분류."},
          "role": {"type":"string","minLength":0,"maxLength":120,"description": "공고 문항 또는 요건이 속한 직무."},
          "section": {"type":"string","minLength":1,"maxLength":120,"description": "이력서에서 사실을 추출한 섹션."}
        },
        "required": ["id","text","category","role","section"],
        "additionalProperties": false
      },
      "Limits": {
        "type": "object",
        "properties": {
          "maxChars": {"type":"integer","minimum":1,"maximum":100000,"description": "최대 글자 수."},
          "maxBytes": {"type":"integer","minimum":1,"maximum":300000,"description": "최대 바이트 수."},
          "maxLines": {"type":"integer","minimum":1,"maximum":2000,"description": "최대 줄 수."},
          "byteEncoding": {"type":"string","enum":["utf8","cp949"],"description": "바이트 분량 계측에 적용할 문자 인코딩."},
          "includeSpaces": {"type":"boolean","description": "분량 계산의 공백 포함 여부."}
        },
        "required": [],
        "additionalProperties": false
      },
      "Application": {
        "type": "object",
        "properties": {
          "selectedRole": {"anyOf":[{"type":"string","minLength":0,"maxLength":120},{"type":"null"}],"description": "검토할 공고상의 직무."},
          "questionSetStatus": {"enum":["confirmed","partial","unknown"],"description": "해당 직무의 문항 목록 확인 상태."},
          "questions": {"type":"array","minItems":0,"maxItems":60,"items":{"$ref":"#/$defs/ApplicationQuestion"},"description": "선택한 직무에 적용되는 공고 문항."},
          "policy": {"$ref":"#/$defs/ApplicationPolicy","description": "지원 대상 기관의 제출·블라인드 정책."},
          "postingText": {"type":"string","minLength":1,"maxLength":50000,"description": "공고 문항 및 제한을 다시 대조할 동일한 공고 텍스트."},
          "facts": {"type":"array","minItems":0,"maxItems":40,"items":{"$ref":"#/$defs/Fact"},"description": "이력서 사실 원장. verified는 사용자의 원문 확인 상태."},
          "resumeText": {"type":"string","minLength":1,"maxLength":100000,"description":"사실 ID와 본문을 재대조할 동일한 텍스트 이력서."}
        },
        "required": ["selectedRole","questionSetStatus","questions","policy"],
        "additionalProperties": false
      },
      "ApplicationQuestion": {
        "type": "object",
        "properties": {
          "id": {"type":"string","pattern":"^q(?:[1-9]|[1-5][0-9]|60)$","description": "현재 목록에서 유일한 항목 ID."},
          "text": {"type":"string","minLength":1,"maxLength":2000,"description": "분석할 원문."},
          "type": {
            "enum": ["ai_digital","challenge","collaboration","personality","decision","motivation","aspiration","business_understanding","company_fit","values_fit","job_competency","growth","other"],
            "description": "공고 문항 유형."
          },
          "secondaryTypes": {
            "type": "array",
            "minItems": 0,
            "maxItems": 2,
            "items": {
              "enum": ["ai_digital","challenge","collaboration","personality","decision","motivation","aspiration","business_understanding","company_fit","values_fit","job_competency","growth","other"]
            },
            "description": "해당 문항의 보조 유형."
          },
          "typeBasis": {"type":"array","minItems":0,"maxItems":30,"items":{"type":"string","minLength":1,"maxLength":120},"description": "문항 유형 분류에 쓰인 표현."},
          "confidence": {"enum":["low","medium","high"],"description": "공고 문항 유형 추론의 신뢰 수준."},
          "suggestedElements": {"type":"array","minItems":0,"maxItems":12,"items":{"type":"string","minLength":1,"maxLength":80},"description": "문항 유형에 대응하는 답변 요소."},
          "limit": {"anyOf":[{"$ref":"#/$defs/QuestionLimit"},{"type":"null"}],"description": "해당 문항의 분량과 산정 기준."},
          "scope": {"enum":["role","common","unscoped"],"description": "문항 또는 요건의 직무 적용 범위."},
          "role": {"type":"string","minLength":0,"maxLength":120,"description": "공고 문항 또는 요건이 속한 직무."},
          "required": {"anyOf":[{"type":"boolean"},{"type":"null"}],"description": "필수 문항 여부. 확인할 수 없으면 null."},
          "sources": {
            "type": "array",
            "minItems": 1,
            "maxItems": 60,
            "items": {
              "type": "object",
              "properties": {
                "requirementId": {"type":"string","minLength":1,"maxLength":111,"description": "공고 스냅샷 안의 요건 ID."},
                "quote": {"type":"string","minLength":1,"maxLength":2000,"description": "사실·요건·정책의 원문 발췌."},
                "sourceRef": {"type":"object","properties":{"sourceId":{"type":"string","pattern":"^[a-f0-9]{32}-?[a-f0-9]{32}$","description": "정규화한 공고 원문 스냅샷 참조."},"view":{"type":"string","const":"provided_text","description": "참조 좌표가 적용되는 원문 표현."},"start":{"type":"integer","minimum":0,"maximum":49999,"description": "Unicode 코드포인트 기준 시작 위치. 구간에 포함."},"end":{"type":"integer","minimum":1,"maximum":50000,"description": "Unicode 코드포인트 기준 끝 위치. 구간에 미포함."}},"required":["sourceId","view","start","end"],"additionalProperties":false,"description": "원문 스냅샷과 그 안의 정확한 범위."}
              },
              "required": ["requirementId","quote"],
              "additionalProperties": false
            },
            "description": "공고에서 문항을 찾은 출처 목록."
          },
          "requiredSource": {"enum":["posting","user_confirmed"],"description": "필수 여부의 근거 출처."}
        },
        "required": ["id","text","type","secondaryTypes","typeBasis","confidence","suggestedElements","limit","scope","role","required","sources"],
        "additionalProperties": false
      },
      "ApplicationPolicy": {
        "type": "object",
        "properties": {
          "blindMode": {"anyOf":[{"type":"boolean"},{"type":"null"}],"description": "블라인드 정책 적용 여부."},
          "blindKinds": {
            "type": "array",
            "minItems": 0,
            "maxItems": 7,
            "items": {"enum":["birth","gender","school","family","region","physical","photo"]},
            "description": "블라인드 기준에 포함된 정보 유형."
          },
          "source": {"anyOf":[{"enum":["posting","user_confirmed"]},{"type":"null"}],"description": "사실·요건 또는 규격이 어디에서 왔는지 나타내는 출처."},
          "quote": {"anyOf":[{"type":"string","minLength":1,"maxLength":2000},{"type":"null"}],"description": "사실·요건·정책의 원문 발췌."},
          "organizationAliases": {"type":"array","minItems":0,"maxItems":10,"items":{"type":"string","minLength":1,"maxLength":200},"description": "동일 기관으로 확인된 다른 표기."}
        },
        "required": ["blindMode","blindKinds","source","quote"],
        "additionalProperties": false
      },
      "QuestionLimit": {
        "type": "object",
        "properties": {
          "source": {"enum":["posting","user_confirmed"],"description": "사실·요건 또는 규격이 어디에서 왔는지 나타내는 출처."},
          "quote": {"type":"string","minLength":1,"maxLength":2000,"description": "사실·요건·정책의 원문 발췌."},
          "status": {"enum":["confirmed","unconfirmed","unrestricted"],"description": "공고 규격의 확인 상태."},
          "maxChars": {"type":"integer","minimum":1,"maximum":100000,"description": "최대 글자 수."},
          "minChars": {"type":"integer","minimum":1,"maximum":100000,"description": "최소 글자 수."},
          "maxBytes": {"type":"integer","minimum":1,"maximum":300000,"description": "최대 바이트 수."},
          "minBytes": {"type":"integer","minimum":1,"maximum":300000,"description": "최소 바이트 수."},
          "maxLines": {"type":"integer","minimum":1,"maximum":2000,"description": "최대 줄 수."},
          "minLines": {"type":"integer","minimum":1,"maximum":2000,"description": "최소 줄 수."},
          "includeSpaces": {"anyOf":[{"type":"boolean"},{"type":"null"}],"description": "분량 계산의 공백 포함 여부."},
          "byteEncoding": {"anyOf":[{"enum":["utf8","cp949"]},{"type":"null"}],"description": "바이트 분량 계측에 적용할 문자 인코딩."}
        },
        "required": ["source","quote","status"],
        "additionalProperties": false
      },
      "Fact": {
        "type": "object",
        "properties": {
          "id": {"type":"string","minLength":1,"maxLength":111,"description": "현재 목록에서 유일한 항목 ID."},
          "text": {"type":"string","minLength":1,"maxLength":4000,"description": "분석할 원문."},
          "source": {"type":"string","minLength":1,"maxLength":500,"description": "사실·요건 또는 규격이 어디에서 왔는지 나타내는 출처."},
          "page": {"anyOf":[{"type":"integer","minimum":1,"maximum":30},{"type":"null"}],"default":null,"description": "원문 쪽수. 위치가 없으면 null."},
          "verified": {"type":"boolean","description": "사용자가 해당 사실 원문을 직접 확인했는지 여부. 추출 직후에는 false."},
          "section": {"$ref":"#/$defs/FactSection","description": "이력서에서 사실을 추출한 섹션."},
          "period": {"type":"string","minLength":0,"maxLength":120,"description": "사실에 명시된 기간. 표기가 없으면 빈 문자열."},
          "technologies": {"type":"array","minItems":0,"maxItems":30,"items":{"type":"string","minLength":1,"maxLength":60},"description": "원문에서 인식된 기술 목록. 표기가 없으면 빈 배열."}
        },
        "required": ["id","text","source","verified","section","period","technologies"],
        "additionalProperties": false
      },
      "FactSection": {"type":"string","enum":["summary","experience","education","projects","skills","other"]},
      "FormDigest": {"type":"string","minLength":64,"maxLength":65,"pattern":"^[a-f0-9]{32}-?[a-f0-9]{32}$"},
      "FormCheck": {
                     "type": "object",
                     "properties": {
                       "mode": {"enum":["baseline","compare"],"description": "기준 답안 등록 또는 현재 입력칸 대조 방식."},
                       "baseReviewedDigest": {"$ref":"#/$defs/FormDigest","description": "기준 지원 건의 위원회 검토 참조."},
                       "selectionDigest": {"$ref":"#/$defs/FormDigest","description": "유지할 사실과 문항 선택 목록의 참조."},
                       "ruleVersion": {"type":"string","minLength":1,"maxLength":80,"description": "기준 등록 때의 비교 규칙 버전."},
                       "keep": {"type":"array","maxItems":30,"items":{"$ref":"#/$defs/FormKeep"},"description": "특정 문항에서 유지할 사실 ID와 원문 구간."},
                       "entries": {
                         "type": "array",
                         "maxItems": 10,
                         "items": {
                           "type": "object",
                           "properties": {
                             "questionId": {"type":"string","pattern":"^q(?:[1-9]|[1-5][0-9]|60)$","description": "이 공고의 문항 ID. application이 있는 답변에서는 등록된 문항 하나와 대응."},
                             "value": {"type":"string","minLength":0,"maxLength":16000,"description": "입력칸에서 복사한 원문. 빈 문자열은 명시적으로 빈 입력칸."}
                           },
                           "required": ["questionId","value"],
                           "additionalProperties": false
                         },
                         "description": "실제 채용 폼에서 복사한 문항별 값."
                       },
                       "blankQuestionIds": {
                         "type": "array",
                         "maxItems": 10,
                         "items": {"type":"string","pattern":"^q(?:[1-9]|[1-5][0-9]|60)$"},
                         "uniqueItems": true,
                         "description": "기준 등록 시 비워 두기로 확인된 선택 문항 ID."
                       }
                     },
                     "required": ["mode","keep"],
                     "additionalProperties": false,
                     "if": {"properties":{"mode":{"const":"baseline"}}},
                     "then": {
                       "properties": {"baseReviewedDigest":false,"selectionDigest":false,"ruleVersion":false,"entries":false}
                     },
                     "else": {"required":["baseReviewedDigest","selectionDigest","ruleVersion","entries"]}
                   },
      "FormKeep": {
                    "type": "object",
                    "properties": {
                      "questionId": {"type":"string","pattern":"^q(?:[1-9]|[1-5][0-9]|60)$","description": "이 공고의 문항 ID. application이 있는 답변에서는 등록된 문항 하나와 대응."},
                      "answerId": {"type":"string","minLength":1,"maxLength":111,"description": "대상 답변의 고유 ID."},
                      "factId": {"type":"string","minLength":1,"maxLength":111,"description": "이력서 사실 ID."},
                      "start": {"type":"integer","minimum":0,"maximum":16000,"description": "Unicode 코드포인트 기준 시작 위치. 구간에 포함."},
                      "end": {"type":"integer","minimum":0,"maximum":16000,"description": "Unicode 코드포인트 기준 끝 위치. 구간에 미포함."}
                    },
                    "required": ["questionId","answerId","factId","start","end"],
                    "additionalProperties": false
                  }
    }
  },
  "outputSchema": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "type": "object",
    "properties": {
      "sourceAssessment": {"$ref":"#/$defs/SourceAssessment"},
      "dataOrigin": {
        "type": "string",
        "const": "untrusted_external_text"
      },
      "projectedFields": {
        "type": "array",
        "maxItems": 4096,
        "items": {
          "type": "object",
          "properties": {
            "path": {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            "flattened": {
              "type": "boolean"
            },
            "truncated": {
              "type": "boolean"
            }
          },
          "required": [
            "path",
            "flattened",
            "truncated"
          ],
          "additionalProperties": false
        }
      },
      "engine": {"const":"deterministic-rubric-1"},
      "total": {
        "type": "object",
        "properties": {"value":{"type":"number","minimum":0,"maximum":100},"max":{"const":100}},
        "required": ["value","max"],
        "additionalProperties": false
      },
      "personas": {"type":"array","minItems":5,"maxItems":5,"items":{"$ref":"#/$defs/Persona"}},
      "warnings": {"$ref":"#/$defs/Warnings"},
      "contract": {"const":"application-review-2"},
      "features": {"type":"array","minItems":2,"maxItems":2,"items":{"enum":["submission-1","defense-1"]}},
      "submission": {"$ref":"#/$defs/Submission"},
      "formComparison": {"$ref":"#/$defs/FormComparison"},
      "defenseQuestions": {"type":"array","minItems":0,"maxItems":5,"items":{"$ref":"#/$defs/DefenseQuestion"}},
      "questionCoverage": {
        "type": "object",
        "properties": {
          "status": {"type":"string","enum":["review_required","checked"]},
          "unresolvedCount": {"type":"integer","minimum":0},
          "totalQuestions": {"type":"integer","minimum":0},
          "omittedQuestions": {"type":"integer","minimum":0},
          "items": {
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "questionId": {"type":"string","pattern":"^q[1-9][0-9]?$"},
                "answerId": {"type":["string","null"],"maxLength":128},
                "status": {"type":"string","enum":["addressed","needs_input","ambiguous","not_assessed"]},
                "reviewKey": {"type":"string","pattern":"^[a-f0-9]{32}$"},
                "manualStatus": {"type":"string","enum":["unconfirmed","confirmed","missing"]},
                "totalElements": {"type":"integer","minimum":0},
                "omittedElements": {"type":"integer","minimum":0},
                "elements": {
                  "type": "array",
                  "items": {
                    "type": "object",
                    "properties": {
                      "id": {
                        "type": "string",
                        "enum": ["other_view","agreement_basis","failure_event","recurrence_prevention"]
                      },
                      "status": {"type":"string","enum":["addressed","needs_input","ambiguous","not_assessed"]},
                      "request": {
                        "type": "object",
                        "properties": {
                          "start": {"type":"integer","minimum":0},
                          "end": {"type":"integer","minimum":0},
                          "quote": {"type":"string","minLength":1,"maxLength":80}
                        },
                        "required": ["start","end"],
                        "additionalProperties": false
                      },
                      "answer": {
                        "anyOf": [
                          {"type":"null"},
                          {
                            "type": "object",
                            "properties": {
                              "start": {"type":"integer","minimum":0},
                              "end": {"type":"integer","minimum":0},
                              "quote": {"type":"string","minLength":1,"maxLength":80}
                            },
                            "required": ["start","end"],
                            "additionalProperties": false
                          }
                        ]
                      },
                      "manualStatus": {"type":"string","enum":["unconfirmed","confirmed","missing"]}
                    },
                    "required": ["id","status","request","answer","manualStatus"],
                    "additionalProperties": false
                  },
                  "maxItems": 4
                }
              },
              "required": [
                "questionId",
                "answerId",
                "status",
                "reviewKey",
                "manualStatus",
                "totalElements",
                "omittedElements",
                "elements"
              ],
              "additionalProperties": false
            },
            "maxItems": 3
          },
          "swapCandidates": {
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "questionIds": {"type":"array","items":{"type":"string","pattern":"^q[1-9][0-9]?$"},"maxItems":2},
                "answerIds": {"type":"array","items":{"type":"string","minLength":1,"maxLength":128},"maxItems":2},
                "lengthsAfter": {"type":"array","items":{"type":"integer","minimum":0},"maxItems":2},
                "missingAfter": {"type":"array","items":{"type":"integer","minimum":0},"maxItems":2},
                "evidence": {
                  "type": "array",
                  "maxItems": 8,
                  "items": {
                    "type": "object",
                    "properties": {
                      "questionId": {"type":"string","pattern":"^q[1-9][0-9]?$"},
                      "elementId": {
                        "type": "string",
                        "enum": ["other_view","agreement_basis","failure_event","recurrence_prevention"]
                      },
                      "answerId": {"type":"string","maxLength":128},
                      "start": {"type":"integer","minimum":0},
                      "end": {"type":"integer","minimum":0}
                    },
                    "required": ["questionId","elementId","answerId","start","end"],
                    "additionalProperties": false
                  }
                }
              },
              "required": ["questionIds","answerIds","lengthsAfter","missingAfter","evidence"],
              "additionalProperties": false
            },
            "maxItems": 5
          },
          "totalSwaps": {"type":"integer","minimum":0}
        },
        "required": [
          "status",
          "unresolvedCount",
          "totalQuestions",
          "omittedQuestions",
          "items",
          "swapCandidates",
          "totalSwaps"
        ],
        "additionalProperties": false
      },
      "attributionAssessment": {
        "type": "object",
        "properties": {
          "status": {"type":"string","enum":["no_claims","checked","review_required"]},
          "ruleVersion": {"type":"string","const":"attribution-1"},
          "counts": {
            "type": "object",
            "properties": {
              "supported": {"type":"integer","minimum":0},
              "actor_conflict": {"type":"integer","minimum":0},
              "evidence_needed": {"type":"integer","minimum":0},
              "manual_review": {"type":"integer","minimum":0}
            },
            "required": ["supported","actor_conflict","evidence_needed","manual_review"],
            "additionalProperties": false
          },
          "items": {"type":"array","items":{"$ref":"#/$defs/AttributionItem"},"maxItems":12},
          "omittedItems": {"type":"integer","minimum":0}
        },
        "required": ["status","ruleVersion","counts","items","omittedItems"],
        "additionalProperties": false
      }
    },
    "required": ["engine","total","personas","warnings","dataOrigin"],
    "additionalProperties": false,
    "$defs": {
      "ResumeSpan": {"type":"object","properties":{"start":{"type":"integer","minimum":0,"maximum":99999},"end":{"type":"integer","minimum":1,"maximum":100000}},"required":["start","end"],"additionalProperties":false,"description":"이력서 원문 Unicode 코드포인트 반개구간."},
      "SourceClaimSpan": {"type":"object","properties":{"start":{"type":"integer","minimum":0,"maximum":15999},"end":{"type":"integer","minimum":1,"maximum":16000}},"required":["start","end"],"additionalProperties":false,"description":"수신한 답변 원문 Unicode 코드포인트 반개구간."},
      "SourceRef": {"type":"object","properties":{"factId":{"type":"string","minLength":1,"maxLength":111},"role":{"enum":["claim","correction","measurement"]},"sourceSpan":{"$ref":"#/$defs/ResumeSpan"}},"required":["role","sourceSpan"],"additionalProperties":false,"if":{"properties":{"role":{"enum":["claim","measurement"]}}},"then":{"required":["factId"]}},
      "LatencyCalculation": {"type":"object","properties":{"operation":{"const":"latency_decrease_percent"},"before":{"type":"string","minLength":1,"maxLength":80,"pattern":"^[0-9]+(?:\\.[0-9]+)?$"},"after":{"type":"string","minLength":1,"maxLength":80,"pattern":"^[0-9]+(?:\\.[0-9]+)?$"},"unit":{"const":"ms"},"computedPercent":{"type":"string","minLength":1,"maxLength":80,"pattern":"^[0-9]+(?:\\.[0-9]+)?$"}},"required":["operation","before","after","unit","computedPercent"],"additionalProperties":false},
      "AssessedClaim": {
        "type": "object",
        "properties": {
          "answerId": {"type":"string","minLength":1,"maxLength":111},
          "questionId": {"type":"string","minLength":1,"maxLength":111},
          "claimSpan": {"$ref":"#/$defs/SourceClaimSpan"},
          "status": {"enum":["supported","contradicted","source_conflict","indeterminate","not_assessed"]},
          "reasonCode": {"type":"string","minLength":1,"maxLength":64,"pattern":"^[A-Z][A-Z0-9_]*$"},
          "action": {"enum":["keep","confirm_source","propose_value"]},
          "refs": {"type":"array","maxItems":4,"items":{"$ref":"#/$defs/SourceRef"}},
          "replacement": {"type":"string","minLength":1,"maxLength":80},
          "calculation": {"$ref":"#/$defs/LatencyCalculation"}
        },
        "required": ["answerId","claimSpan","status","reasonCode","action","refs"],
        "additionalProperties": false,
        "allOf": [
          {"if":{"properties":{"action":{"const":"keep"}}},"then":{"properties":{"status":{"const":"supported"},"refs":{"minItems":1,"contains":{"properties":{"role":{"enum":["claim","measurement"]}},"required":["factId"]}}}}},
          {"if":{"properties":{"action":{"const":"confirm_source"}}},"then":{"properties":{"status":{"enum":["contradicted","source_conflict","indeterminate","not_assessed"]}}}},
          {"if":{"properties":{"action":{"const":"propose_value"}}},"then":{"properties":{"status":{"const":"contradicted"},"refs":{"minItems":1,"contains":{"properties":{"role":{"enum":["claim","measurement"]}},"required":["factId"]}}},"required":["replacement"]},"else":{"not":{"required":["replacement"]}}}
        ]
      },
      "SourceAssessment": {"type":"object","properties":{"ruleVersion":{"const":"source-check-1"},"scope":{"const":"resume_text"},"counts":{"type":"object","properties":{"supported":{"type":"integer","minimum":0},"contradicted":{"type":"integer","minimum":0},"source_conflict":{"type":"integer","minimum":0},"indeterminate":{"type":"integer","minimum":0},"not_assessed":{"type":"integer","minimum":0}},"required":["supported","contradicted","source_conflict","indeterminate","not_assessed"],"additionalProperties":false},"items":{"type":"array","maxItems":3,"items":{"$ref":"#/$defs/AssessedClaim"}},"omittedItems":{"type":"integer","minimum":0}},"required":["ruleVersion","scope","counts","items","omittedItems"],"additionalProperties":false,"description":"원문 위치와 연결된 주장별 판정 및 전체 상태별 건수."},
      "Persona": {
        "type": "object",
        "properties": {
          "id": {"type":"string","enum":["tech","peer","hr","editor","exec"]},
          "score": {"type":"number","minimum":0,"maximum":25},
          "criteria": {"type":"array","minItems":3,"maxItems":3,"items":{"$ref":"#/$defs/Criterion"}}
        },
        "required": ["id","score","criteria"],
        "additionalProperties": false
      },
      "Warnings": {"type":"array","minItems":0,"maxItems":64,"items":{"type":"string","minLength":1,"maxLength":500}},
      "Criterion": {
        "type": "object",
        "properties": {
          "id": {"type":"string","minLength":1,"maxLength":111},
          "level": {"type":"string","enum":["L1","L2","L3","L4"]},
          "weight": {"type":"integer","minimum":1,"maximum":100},
          "points": {"type":"number","minimum":0,"maximum":100},
          "answerId": {"anyOf":[{"type":"string","minLength":1,"maxLength":111},{"type":"null"}]},
          "quote": {"type":"string","minLength":0,"maxLength":500},
          "reason": {"type":"string","minLength":0,"maxLength":500},
          "fix": {"type":"string","minLength":0,"maxLength":500}
        },
        "required": ["id","level","weight","points","answerId","quote","reason","fix"],
        "additionalProperties": false
      },
      "Submission": {
        "type": "object",
        "properties": {
          "verdict": {"enum":["blocked","needs_fix","ready"]},
          "formatVerdict": {"enum":["blocked","needs_fix","ready"]},
          "claimCoverage": {
            "type": "object",
            "properties": {
              "status": {
                "enum": [
                  "no_claims",
                  "matched",
                  "mismatch",
                  "review_required"
                ]
              },
              "checked": {
                "type": "integer",
                "minimum": 0
              },
              "matched": {
                "type": "integer",
                "minimum": 0
              },
              "mismatches": {
                "type": "integer",
                "minimum": 0
              },
              "pending": {
                "type": "integer",
                "minimum": 0
              },
              "checks": {
                "type": "array",
                "maxItems": 3,
                "items": {
                  "type": "object",
                  "properties": {
                    "answerId": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 111
                    },
                    "questionId": {
                      "type": "string",
                      "pattern": "^q(?:[1-9]|[1-5][0-9]|60)$"
                    },
                    "kind": {
                      "enum": ["test_count","percentage","duration","metric"]
                    },
                    "claim": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 80
                    },
                    "start": {
                      "type": "integer",
                      "minimum": 0,
                      "maximum": 11999
                    },
                    "end": {
                      "type": "integer",
                      "minimum": 1,
                      "maximum": 12000
                    },
                    "status": {
                      "enum": [
                        "matched",
                        "mismatch",
                        "review_required"
                      ]
                    },
                    "code": {
                      "enum": [
                        null,
                        "NUMERIC_MISMATCH",
                        "NUMERIC_EVIDENCE_REQUIRED",
                        "NUMERIC_SCOPE_AMBIGUOUS"
                      ]
                    },
                    "evidence": {
                      "type": "array",
                      "maxItems": 3,
                      "items": {
                        "type": "object",
                        "properties": {
                          "factId": {
                            "type": "string",
                            "minLength": 1,
                            "maxLength": 111
                          },
                          "quantity": {
                            "type": "string",
                            "minLength": 1,
                            "maxLength": 80
                          },
                          "page": {
                            "type": "integer",
                            "minimum": 1,
                            "maximum": 30
                          }
                        },
                        "required": [
                          "factId",
                          "quantity"
                        ],
                        "additionalProperties": false
                      }
                    },
                    "replacement": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 80
                    }
                  },
                  "required": [
                    "answerId",
                    "questionId",
                    "kind",
                    "claim",
                    "start",
                    "end",
                    "status",
                    "code",
                    "evidence"
                  ],
                  "additionalProperties": false
                }
              },
              "omittedChecks": {
                "type": "integer",
                "minimum": 0
              }
            },
            "required": [
              "status",
              "checked",
              "matched",
              "mismatches",
              "pending",
              "checks",
              "omittedChecks"
            ],
            "additionalProperties": false
          },
          "counts": {
            "type": "object",
            "properties": {
              "blocking": {"type":"integer","minimum":0},
              "warnings": {"type":"integer","minimum":0},
              "passedChecks": {"type":"integer","minimum":0,"maximum":12}
            },
            "required": ["blocking","warnings","passedChecks"],
            "additionalProperties": false
          },
          "coverage": {
            "type": "object",
            "properties": {
              "questionSetStatus": {"enum":["confirmed","partial","unknown"]},
              "requiredMapping": {"enum":["confirmed","unknown"]},
              "formatPolicy": {"enum":["confirmed","unknown"]},
              "blindPolicy": {"enum":["confirmed","unknown"]},
              "targetQuestionIds": {"type":"array","minItems":0,"maxItems":60,"items":{"type":"string","pattern":"^q(?:[1-9]|[1-5][0-9]|60)$"}},
              "checkedQuestionIds": {"type":"array","minItems":0,"maxItems":10,"items":{"type":"string","pattern":"^q(?:[1-9]|[1-5][0-9]|60)$"}}
            },
            "required": ["questionSetStatus","requiredMapping","formatPolicy","blindPolicy","targetQuestionIds","checkedQuestionIds"],
            "additionalProperties": false
          },
          "checks": {"type":"array","minItems":0,"maxItems":12,"items":{"$ref":"#/$defs/SubmissionCheck"}},
          "reviewedDigest": {"type":"string","pattern":"^[a-f0-9]{32}-[a-f0-9]{32}$"},
          "exportSourceDigest": {"type":"string","pattern":"^[a-f0-9]{32}$"},
          "exportBinding": {"type":"string","pattern":"^[a-f0-9]{32}$"},
          "exportFactsDigest": {"type":"string","pattern":"^[a-f0-9]{32}$"},
          "exportLimits": {"type":"object","maxProperties":10,"propertyNames":{"pattern":"^q(?:[1-9]|[1-5][0-9]|60)$"},"additionalProperties":{"type":"object","properties":{"maxChars":{"type":"integer","minimum":1,"maximum":100000,"description":"최대 글자 수."},"maxBytes":{"type":"integer","minimum":1,"maximum":300000,"description":"최대 바이트 수."},"maxLines":{"type":"integer","minimum":1,"maximum":2000,"description":"최대 줄 수."},"byteEncoding":{"type":"string","enum":["utf8","cp949"],"description":"바이트 분량 계측에 적용할 문자 인코딩."},"includeSpaces":{"type":"boolean","description":"분량 계산의 공백 포함 여부."},"minChars":{"type":"integer","minimum":0,"maximum":100000,"description":"최대 글자 수."},"minBytes":{"type":"integer","minimum":0,"maximum":300000,"description":"최대 바이트 수."},"minLines":{"type":"integer","minimum":0,"maximum":2000,"description":"최대 줄 수."}},"required":[],"additionalProperties":false}},
          "postingReview": {
            "type": "object",
            "properties": {
              "inventoryStatus": {
                "type": "string",
                "enum": ["confirmed","unverified"],
                "description": "현재 선택 직무의 원문 문항 목록·규격 확인 상태."
              },
              "contextDigest": {
                "type": ["string","null"],
                "pattern": "^[0-9a-f]{32}$",
                "description": "검토한 공고 원문·제목·지원 대상의 지문."
              },
              "questionCoverageStatus": {"type":"string","enum":["checked","review_required"],"description":"문항의 명시 요청 대조 결과."},
              "unresolvedCount": {"type":"integer","minimum":0,"maximum":60,"description":"사용자 확인이 필요한 문항 수."}
            },
            "required": ["inventoryStatus","contextDigest"],
            "additionalProperties": false,
            "description": "현재 공고판과 검토 범위를 연결하는 값.",
            "dependentRequired": {"questionCoverageStatus":["unresolvedCount"],"unresolvedCount":["questionCoverageStatus"]}
          },
          "attributionReview": {
            "type": "object",
            "properties": {
              "ruleVersion": {"type":"string","const":"attribution-1"},
              "status": {"type":"string","enum":["no_claims","checked","review_required"]},
              "unresolvedCount": {"type":"integer","minimum":0}
            },
            "required": ["ruleVersion","status","unresolvedCount"],
            "additionalProperties": false
          }
        },
        "required": ["verdict","counts","coverage","checks","reviewedDigest","formatVerdict","claimCoverage"],
        "additionalProperties": false
      },
      "SubmissionCheck": {
        "type": "object",
        "properties": {
          "id": {"enum":["char_limit","missing_question","resident_id","blind_info","organization","duplicate","numeric_evidence"]},
          "status": {"enum":["pass","warn","fail","unknown","not_applicable"]},
          "findings": {"type":"array","minItems":0,"maxItems":10,"items":{"$ref":"#/$defs/SubmissionFinding"}},
          "omittedFindings": {"type":"integer","minimum":0}
        },
        "required": ["id","status","findings","omittedFindings"],
        "additionalProperties": false
      },
      "SubmissionFinding": {
        "type": "object",
        "properties": {
          "severity": {"enum":["blocking","warning"]},
          "detail": {"type":"string","minLength":1,"maxLength":500},
          "fix": {"type":"string","minLength":1,"maxLength":500},
          "answerId": {"type":"string","minLength":1,"maxLength":111},
          "questionId": {"type":"string","pattern":"^q(?:[1-9]|[1-5][0-9]|60)$"},
          "start": {"type":"integer","minimum":0,"maximum":12000},
          "end": {"type":"integer","minimum":0,"maximum":12000},
          "quote": {"type":"string","minLength":1,"maxLength":500},
          "redacted": {"type":"boolean"},
          "factIds": {"type":"array","minItems":0,"maxItems":40,"items":{"type":"string","minLength":1,"maxLength":111}},
          "requirementIds": {"type":"array","minItems":0,"maxItems":60,"items":{"type":"string","minLength":1,"maxLength":111}},
          "sourceQuote": {"type":"string","minLength":1,"maxLength":500},
          "related": {
            "type": "object",
            "properties": {
              "answerId": {"type":"string","minLength":1,"maxLength":111},
              "questionId": {"type":"string","pattern":"^q(?:[1-9]|[1-5][0-9]|60)$"},
              "start": {"type":"integer","minimum":0,"maximum":12000},
              "end": {"type":"integer","minimum":0,"maximum":12000},
              "quote": {"type":"string","minLength":1,"maxLength":500}
            },
            "required": ["answerId","questionId","start","end","quote"],
            "additionalProperties": false
          }
        },
        "required": ["severity","detail","fix"],
        "additionalProperties": false
      },
      "DefenseQuestion": {
        "type": "object",
        "properties": {
          "question": {"type":"string","minLength":1,"maxLength":500},
          "why": {"type":"string","minLength":1,"maxLength":500},
          "answerId": {"type":"string","minLength":1,"maxLength":111},
          "start": {"type":"integer","minimum":0,"maximum":12000},
          "end": {"type":"integer","minimum":0,"maximum":12000},
          "quote": {"type":"string","minLength":1,"maxLength":500},
          "criterionId": {"type":"string","minLength":1,"maxLength":111},
          "factIds": {"type":"array","minItems":0,"maxItems":40,"items":{"type":"string","minLength":1,"maxLength":111}},
          "redacted": {"type":"boolean"}
        },
        "required": ["question","why","answerId","quote","start","end"],
        "additionalProperties": false
      },
      "FormDigest": {"type":"string","minLength":65,"maxLength":65,"pattern":"^[a-f0-9]{32}-[a-f0-9]{32}$"},
      "FormSpan": {
                    "type": "object",
                    "properties": {
                      "start": {"type":"integer","minimum":0,"maximum":16000},
                      "end": {"type":"integer","minimum":0,"maximum":16000}
                    },
                    "required": ["start","end"],
                    "additionalProperties": false
                  },
      "FormComparison": {
                          "type": "object",
                          "properties": {
                            "status": {"enum":["baseline","stale","partial","changed","identical"]},
                            "baseReviewedDigest": {"$ref":"#/$defs/FormDigest"},
                            "selectionDigest": {"$ref":"#/$defs/FormDigest"},
                            "ruleVersion": {"type":"string","minLength":1,"maxLength":80},
                            "counts": {
                              "type": "object",
                              "properties": {
                                "target": {"type":"integer","minimum":0},
                                "provided": {"type":"integer","minimum":0},
                                "changed": {"type":"integer","minimum":0},
                                "identical": {"type":"integer","minimum":0},
                                "unconfirmedEvidence": {"type":"integer","minimum":0}
                              },
                              "required": ["target","provided","changed","identical","unconfirmedEvidence"],
                              "additionalProperties": false
                            },
                            "items": {"type":"array","maxItems":3,"items":{"$ref":"#/$defs/FormItem"}},
                            "omittedItems": {"type":"integer","minimum":0}
                          },
                          "required": [
                            "status",
                            "baseReviewedDigest",
                            "selectionDigest",
                            "ruleVersion",
                            "counts",
                            "items",
                            "omittedItems"
                          ],
                          "additionalProperties": false
                        },
      "FormItem": {
                    "type": "object",
                    "properties": {
                      "questionId": {"type":"string","pattern":"^q(?:[1-9]|[1-5][0-9]|60)$"},
                      "status": {
                        "enum": [
                          "not_provided",
                          "empty",
                          "changed",
                          "representation_changed",
                          "truncated",
                          "swapped",
                          "unmapped"
                        ]
                      },
                      "answerId": {"type":"string","minLength":1,"maxLength":111},
                      "otherQuestionId": {"type":"string","pattern":"^q(?:[1-9]|[1-5][0-9]|60)$"},
                      "baselineSpan": {"$ref":"#/$defs/FormSpan"},
                      "currentSpan": {"$ref":"#/$defs/FormSpan"},
                      "evidence": {"type":"array","maxItems":3,"items":{"$ref":"#/$defs/FormEvidence"}},
                      "claimChanges": {"type":"array","maxItems":3,"items":{"$ref":"#/$defs/FormClaimChange"}},
                      "format": {
                        "type": "object",
                        "properties": {
                          "baseline": {"enum":["pass","blocked","unknown"]},
                          "current": {"enum":["pass","blocked","unknown"]}
                        },
                        "required": ["baseline","current"],
                        "additionalProperties": false
                      }
                    },
                    "required": ["questionId","status"],
                    "additionalProperties": false
                  },
      "FormEvidence": {
                        "type": "object",
                        "properties": {
                          "factId": {"type":"string","minLength":1,"maxLength":111},
                          "status": {"enum":["matched","review_required","mismatch","not_provided"]},
                          "baselineSpan": {"$ref":"#/$defs/FormSpan"},
                          "currentSpan": {"$ref":"#/$defs/FormSpan"},
                          "replacement": {"type":"string","minLength":1,"maxLength":80}
                        },
                        "required": ["factId","status","baselineSpan"],
                        "additionalProperties": false
                      },
      "FormClaimChange": {
                           "type": "object",
                           "properties": {
                             "status": {"enum":["withdrawn","corrected"]},
                             "baselineSpan": {"$ref":"#/$defs/FormSpan"},
                             "currentSpan": {"$ref":"#/$defs/FormSpan"},
                             "factId": {"type":"string","minLength":1,"maxLength":111}
                           },
                           "required": ["status","baselineSpan"],
                           "additionalProperties": false
                         },
      "AttributionItem": {"type":"object","properties":{"answerId":{"type":"string","minLength":1,"maxLength":111},"claimSpan":{"$ref":"#/$defs/SourceClaimSpan"},"draftActor":{"type":"string","enum":["self","unclear","operations_lead","development_lead","team_lead","responsible_person","administrator","assignee","colleague"]},"action":{"type":"string","enum":["deployment_approval","deployment_review","log_analysis_support","log_analysis_lead","log_review"]},"status":{"type":"string","enum":["supported","actor_conflict","evidence_needed","manual_review"]},"refs":{"type":"array","items":{"type":"object","properties":{"factId":{"type":"string","minLength":1,"maxLength":111},"sourceSpan":{"$ref":"#/$defs/ResumeSpan"},"actor":{"type":"string","enum":["self","unclear","operations_lead","development_lead","team_lead","responsible_person","administrator","assignee","colleague"]},"action":{"type":"string","enum":["deployment_approval","deployment_review","log_analysis_support","log_analysis_lead","log_review"]}},"required":["factId","sourceSpan","actor","action"],"additionalProperties":false},"maxItems":3},"question":{"type":["string","null"],"maxLength":120}},"required":["answerId","claimSpan","draftActor","action","status","refs","question"],"additionalProperties":false}
    },
    "dependentRequired": {
      "contract": ["features","submission","defenseQuestions"],
      "features": ["contract","submission","defenseQuestions"],
      "submission": ["contract","features","defenseQuestions"],
      "defenseQuestions": ["contract","features","submission"],
      "formComparison": ["submission"]
    }
  }
}
```

### 4.5 `style_check`

kind의 기본값은 self_intro다. 분석은 Python 이식본의 pattern(0~30)·cliche(0~30)·specificity_deficit(0~40)을 사용한다. total은 반올림한 정수이며 값이 클수록 점검할 신호가 많다. 구체성의 사실 대조에는 verified=true인 항목만 쓰고 확인된 사실이 없을 때는 그 한계를 warnings에 표시한다. NFC·앞뒤 공백 제거 후 브랜치의 글자 단위로 300자 미만이면 abstain=true, total·axes=null, highlights=[]이며 counts와 보완 질문은 제공한다. AI 작성 여부를 판정하는 척도로 사용하지 않는다.

highlights의 start/end는 입력 원문의 0 기반 Unicode 코드포인트 반개구간이다. `text[start:end] == quote`여야 한다. 위치·끝·규칙명 오름차순으로 정렬한다. counts는 LF 통일·NFC 후 브랜치의 결합문자 단위 근사 계산을 따른다. 기본은 공백 포함·LF 1자·UTF-8이다. includeSpaces=false는 ASCII 공백만 제외한다. CP949로 표현할 수 없는 문자가 있으면 bytes=null, status=unencodable이며 경고를 준다. 나머지는 한도 초과 over, 100% full, 90% 이상 near, 그 밖은 ok다. 같은 분량 규칙을 위원회에도 적용한다. `numericEvidence`는 문체 점수 보류와 독립적으로 계산한다. 확인된 같은 범위의 시험 횟수가 하나로 좁혀질 때 일치 또는 `replacement`가 있는 불일치를 반환한다. 명시된 기간이 같다고 확인할 수 없거나 근거가 부족하면 추가 확인을 요청한다. 수치 근거의 `page`는 원문 쪽수가 있는 경우에만 반환한다. [Playground 후속 설계](bemyagent-playground-followup-design.md)

`draftDigest`는 현재 `text`를 정규화하기 전의 UTF-8 SHA-256이다. 수정안을 검증할 때는 `text`에 전체 수정본을, `revision.baseText`와 `baseDigest`에 검사한 기준 초안을 보낸다. `revision.edits`의 근거·요건 ID는 같은 요청에서 찾을 수 있어야 한다. 해시, 문장 범위, 수정본 재구성 결과가 맞지 않으면 `revisionCheck.status=stale`이다. `numeric_verified`는 범위가 맞는 시험 건수 교체를, `source_quote`는 확인 원문과 일치하는 문장을 나타낸다. 수치나 근거에 충돌이 있으면 사용자의 확인이 필요하다. `checked`는 전달된 수정 항목의 결과를 뜻하며 최종 적용은 사용자가 결정한다. [고도화 설계](bemyagent-mcp-advanced-design.md)

```json
{
  "name": "style_check",
  "description": "한국어 초안의 문체와 분량, 확인된 시험 횟수를 대조합니다. 수정본과 이전 초안이 들어오면 변경 위치와 근거를 검증합니다. 확인된 분량 한도와 줄일 수 있는 범위를 계산합니다.",
  "inputSchema": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "type": "object",
    "properties": {
      "sourceCheck": {"type":"object","properties":{"resumeText":{"type":"string","minLength":1,"maxLength":100000,"description":"사실 원장이 추출된 텍스트 이력서 전체 원문. 출처 좌표의 기준."}},"required":["resumeText"],"additionalProperties":false,"description":"같은 이력서 스냅샷에서 정정 단서와 측정식을 대조하는 선택 입력."},
      "text": {"type":"string","minLength":1,"maxLength":16000,"description": "분석할 원문."},
      "kind": {"type":"string","description":"문서 유형 코드. self_intro는 자기소개서, career_desc는 경력기술서입니다. 생략 시 기본값은 self_intro입니다.","enum":["self_intro","career_desc"]},
      "facts": {"type":"array","minItems":0,"maxItems":40,"items":{"$ref":"#/$defs/Fact"},"description": "이력서 사실 원장. verified는 사용자의 원문 확인 상태."},
      "limits": {"$ref":"#/$defs/Limits","description": "답변의 글자·바이트·줄 수 측정 기준."},
      "revision": {"$ref":"#/$defs/Revision","description": "기준 초안과 변경 구간의 재검증 정보."},
      "resumeText": {"type":"string","minLength":1,"maxLength":100000,"description":"사실 ID와 본문을 재대조할 동일한 텍스트 이력서."},
      "reviewOptions": {
        "type": "object",
        "properties": {
          "questionCoverage": {"const":true,"description":"공고의 명시 요청과 답안 문장 대조."},
          "confirmations": {
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "questionId": {"type":"string","pattern":"^q[1-9][0-9]?$",
                  "description": "사용자가 검토한 문항 ID."},
                "reviewKey": {"type":"string","pattern":"^[a-f0-9]{32}$",
                  "description": "동일한 공고·직무·문항·답안에 대한 최근 대조 결과 행의 지문."},
                "decision": {"type":"string","enum":["confirmed","missing"],
                  "description": "confirmed는 사용자가 확인한 응답, missing은 사용자가 확인한 누락."},
                "elementId": {
                  "type": "string",
                  "enum": ["other_view","agreement_basis","failure_event","recurrence_prevention"],
                  "description": "확인 대상 요청 요소 ID. 문항 전체의 수동 검토 시 생략."
                },
                "start": {"type":"integer","minimum":0,
                  "description": "사용자가 직접 지정한 답안 구절의 원문 코드포인트 시작 위치."},
                "end": {"type":"integer","minimum":0,
                  "description": "사용자가 직접 지정한 답안 구절의 원문 코드포인트 종료 위치. 끝 위치는 제외."}
              },
              "required": ["questionId","reviewKey","decision"],
              "additionalProperties": false,
              "dependentRequired": {"start":["end"],"end":["start"]}
            },
            "maxItems": 40,
            "description": "현재 공고·문항·답안의 검토 지문에 연결한 사용자의 명시적 확인."
          },
          "postingText": {"type":"string","minLength":1,"maxLength":50000,"description":"현재 문항 원문과 좌표를 다시 확인할 공고 본문."},
          "focusQuestionId": {"type":"string","pattern":"^q[1-9][0-9]?$",
            "description": "현재 공고에서 상세 조회할 문항 ID."},
          "focusElementIds": {
            "type": "array",
            "items": {
              "type": "string",
              "enum": ["other_view","agreement_basis","failure_event","recurrence_prevention"]
            },
            "maxItems": 4,
            "minItems": 1,
            "uniqueItems": true,
            "description": "상세에 표시할 요청 요소 ID 목록."
          },
          "answerId": {"type":"string","minLength":1,"maxLength":128,
            "description": "검토할 답안 ID. 위원회와 같은 답안 식별자."},
          "selectedRole": {"type":"string","minLength":1,"maxLength":160,
            "description": "직무별 문항에 연결된 현재 선택 직무."},
          "confirmedScope": {"type":"object","description":"사용자가 현재 공고에서 선택 직무에 적용한다고 확인한 직무 미표기 문항의 전체 목록.","properties":{"postingDigest":{"type":"string","pattern":"^[a-f0-9]{32}-?[a-f0-9]{32}$","description":"확인한 현재 공고 원문 참조의 sourceId."},"selectedRole":{"type":"string","minLength":1,"maxLength":160,"description":"사용자가 적용 문항을 확인한 직무."},"questionIds":{"type":"array","maxItems":60,"uniqueItems":true,"items":{"type":"string","pattern":"^q[1-9][0-9]?$"},"description":"이 직무에 적용한다고 확인한 직무 미표기 문항 ID 목록."}},"required":["postingDigest","selectedRole","questionIds"],"additionalProperties":false}
        },
        "required": ["questionCoverage","postingText","focusQuestionId","answerId"],
        "additionalProperties": false,
        "description": "현재 공고의 선택 문항에 대한 요청별 답안 대조와 사용자 확인."
      },
      "attributionCheck": {"type":"boolean","const":true,"description":"같은 이력서 원문의 업무 주체와 초안의 직접 수행·지원·검토·승인 대조."}
    },
    "required": ["text"],
    "additionalProperties": false,
    "$defs": {
      "Fact": {
        "type": "object",
        "properties": {
          "id": {"type":"string","minLength":1,"maxLength":111,"description": "현재 목록에서 유일한 항목 ID."},
          "text": {"type":"string","minLength":1,"maxLength":4000,"description": "분석할 원문."},
          "source": {"type":"string","minLength":1,"maxLength":500,"description": "사실·요건 또는 규격이 어디에서 왔는지 나타내는 출처."},
          "page": {"anyOf":[{"type":"integer","minimum":1,"maximum":30},{"type":"null"}],"default":null,"description": "원문 쪽수. 위치가 없으면 null."},
          "verified": {"type":"boolean","description": "사용자가 해당 사실 원문을 직접 확인했는지 여부. 추출 직후에는 false."},
          "section": {"$ref":"#/$defs/FactSection","description": "이력서에서 사실을 추출한 섹션."},
          "period": {"type":"string","minLength":0,"maxLength":120,"description": "사실에 명시된 기간. 표기가 없으면 빈 문자열."},
          "technologies": {"type":"array","minItems":0,"maxItems":30,"items":{"type":"string","minLength":1,"maxLength":60},"description": "원문에서 인식된 기술 목록. 표기가 없으면 빈 배열."}
        },
        "required": ["id","text","source","verified","section","period","technologies"],
        "additionalProperties": false
      },
      "Limits": {
        "type": "object",
        "properties": {
          "maxChars": {"type":"integer","minimum":1,"maximum":100000,"description": "최대 글자 수."},
          "maxBytes": {"type":"integer","minimum":1,"maximum":300000,"description": "최대 바이트 수."},
          "maxLines": {"type":"integer","minimum":1,"maximum":2000,"description": "최대 줄 수."},
          "byteEncoding": {"type":"string","enum":["utf8","cp949"],"description": "바이트 분량 계측에 적용할 문자 인코딩."},
          "includeSpaces": {"type":"boolean","description": "분량 계산의 공백 포함 여부."}
        },
        "required": [],
        "additionalProperties": false
      },
      "FactSection": {"type":"string","enum":["summary","experience","education","projects","skills","other"]},
      "Revision": {
        "type": "object",
        "properties": {
          "answerId": {"type":"string","minLength":1,"maxLength":111,"description": "대상 답변의 고유 ID."},
          "baseText": {"type":"string","minLength":1,"maxLength":16000,"description": "수정하기 전의 정확한 초안."},
          "baseDigest": {"type":"string","pattern":"^[a-f0-9]{32}-?[a-f0-9]{32}$","minLength":64,"maxLength":65,"description": "수정 전 초안의 SHA-256 참조."},
          "requirements": {"type":"array","minItems":0,"maxItems":60,"items":{"$ref":"#/$defs/Requirement"},"description": "공고에서 추출한 요건 목록."},
          "edits": {"type":"array","minItems":1,"maxItems":3,"items":{"$ref":"#/$defs/RevisionEdit"},"description": "기준 초안에 대한 개별 변경 구간."}
        },
        "required": ["answerId","baseText","baseDigest","requirements","edits"],
        "additionalProperties": false
      },
      "RevisionEdit": {
        "type": "object",
        "properties": {
          "start": {"type":"integer","minimum":0,"maximum":16000,"description": "Unicode 코드포인트 기준 시작 위치. 구간에 포함."},
          "end": {"type":"integer","minimum":0,"maximum":16000,"description": "Unicode 코드포인트 기준 끝 위치. 구간에 미포함."},
          "before": {"type":"string","minLength":0,"maxLength":16000,"description": "수정 전 원문의 해당 구간."},
          "after": {"type":"string","minLength":0,"maxLength":16000,"description": "수정 후 해당 구간의 실제 문자열."},
          "factIds": {"type":"array","minItems":0,"maxItems":40,"items":{"type":"string","minLength":1,"maxLength":111},"uniqueItems":true,"description": "연결된 이력서 사실 ID 목록."},
          "requirementIds": {"type":"array","minItems":0,"maxItems":60,"items":{"type":"string","minLength":1,"maxLength":111},"uniqueItems":true,"description": "연결된 공고 요건 ID 목록."}
        },
        "required": ["start","end","before","after","factIds","requirementIds"],
        "additionalProperties": false
      },
      "Requirement": {
        "type": "object",
        "properties": {
          "id": {"type":"string","minLength":1,"maxLength":111,"description": "현재 목록에서 유일한 항목 ID."},
          "text": {"type":"string","minLength":1,"maxLength":2000,"description": "분석할 원문."},
          "category": {"type":"string","enum":["responsibilities","qualifications","preferred","questions","context"],"description": "공고의 요건 분류."},
          "role": {"type":"string","minLength":0,"maxLength":120,"description": "공고 문항 또는 요건이 속한 직무."},
          "section": {"type":"string","minLength":1,"maxLength":120,"description": "이력서에서 사실을 추출한 섹션."}
        },
        "required": ["id","text","category","role","section"],
        "additionalProperties": false
      }
    },
    "dependentRequired": {"attributionCheck":["sourceCheck"]}
  },
  "outputSchema": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "type": "object",
    "properties": {
      "sourceAssessment": {"$ref":"#/$defs/SourceAssessment"},
      "dataOrigin": {
        "type": "string",
        "const": "untrusted_external_text"
      },
      "projectedFields": {
        "type": "array",
        "maxItems": 4096,
        "items": {
          "type": "object",
          "properties": {
            "path": {
              "type": "string",
              "minLength": 1,
              "maxLength": 256
            },
            "flattened": {
              "type": "boolean"
            },
            "truncated": {
              "type": "boolean"
            }
          },
          "required": [
            "path",
            "flattened",
            "truncated"
          ],
          "additionalProperties": false
        }
      },
      "version": {"const":"ko-rules-3-py"},
      "draftDigest": {"type":"string","pattern":"^[a-f0-9]{32}-[a-f0-9]{32}$","minLength":65,"maxLength":65},
      "revisionCheck": {"$ref":"#/$defs/RevisionCheck"},
      "abstain": {"type":"boolean"},
      "total": {"anyOf":[{"type":"integer","minimum":0,"maximum":100},{"type":"null"}]},
      "axes": {
        "anyOf": [{"type":"object","properties":{"pattern":{"type":"number","minimum":0,"maximum":30},"cliche":{"type":"number","minimum":0,"maximum":30},"specificity_deficit":{"type":"number","minimum":0,"maximum":40}},"required":["pattern","cliche","specificity_deficit"],"additionalProperties":false},{"type":"null"}]
      },
      "highlights": {"type":"array","minItems":0,"maxItems":1024,"items":{"$ref":"#/$defs/Highlight"}},
      "questions": {"type":"array","minItems":0,"maxItems":20,"items":{"type":"string","minLength":1,"maxLength":500}},
      "counts": {"$ref":"#/$defs/Counts"},
      "warnings": {"$ref":"#/$defs/Warnings"},
      "numericEvidence": {
        "type": "object",
        "properties": {
          "status": {"type":"string","enum":["mismatch","review_required","matched","no_claims"]},
          "checks": {
            "type": "array",
            "minItems": 0,
            "maxItems": 16000,
            "items": {
              "type": "object",
              "properties": {
                "claim": {"type":"string","minLength":1,"maxLength":16000},
                "start": {"type":"integer","minimum":0,"maximum":16000},
                "end": {"type":"integer","minimum":1,"maximum":16000},
                "status": {"type":"string","enum":["matched","mismatch","review_required"]},
                "code": {
                  "anyOf": [{"type":"string","enum":["NUMERIC_MISMATCH","NUMERIC_EVIDENCE_REQUIRED","NUMERIC_SCOPE_AMBIGUOUS"]},{"type":"null"}]
                },
                "evidence": {
                  "type": "array",
                  "minItems": 0,
                  "maxItems": 40,
                  "items": {
                    "type": "object",
                    "properties": {
                      "factId": {"type":"string","minLength":1,"maxLength":111},
                      "quote": {"type":"string","minLength":1,"maxLength":4000},
                      "quantity": {"type":"string","minLength":1,"maxLength":4000},
                      "page": {"type":"integer","minimum":1,"maximum":30}
                    },
                    "required": ["factId","quote","quantity"],
                    "additionalProperties": false
                  }
                },
                "replacement": {"type":"string","minLength":1,"maxLength":4000}
              },
              "required": ["claim","start","end","status","code","evidence"],
              "additionalProperties": false
            }
          }
        },
        "required": ["status","checks"],
        "additionalProperties": false
      },
      "lengthPlan": {"$ref":"#/$defs/LengthPlan"},
      "questionCoverage": {
        "type": "object",
        "properties": {
          "status": {"type":"string","enum":["review_required","checked"]},
          "unresolvedCount": {"type":"integer","minimum":0},
          "totalQuestions": {"type":"integer","minimum":0},
          "omittedQuestions": {"type":"integer","minimum":0},
          "items": {
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "questionId": {"type":"string","pattern":"^q[1-9][0-9]?$"},
                "answerId": {"type":["string","null"],"maxLength":128},
                "status": {"type":"string","enum":["addressed","needs_input","ambiguous","not_assessed"]},
                "reviewKey": {"type":"string","pattern":"^[a-f0-9]{32}$"},
                "manualStatus": {"type":"string","enum":["unconfirmed","confirmed","missing"]},
                "totalElements": {"type":"integer","minimum":0},
                "omittedElements": {"type":"integer","minimum":0},
                "elements": {
                  "type": "array",
                  "items": {
                    "type": "object",
                    "properties": {
                      "id": {
                        "type": "string",
                        "enum": ["other_view","agreement_basis","failure_event","recurrence_prevention"]
                      },
                      "status": {"type":"string","enum":["addressed","needs_input","ambiguous","not_assessed"]},
                      "request": {
                        "type": "object",
                        "properties": {
                          "start": {"type":"integer","minimum":0},
                          "end": {"type":"integer","minimum":0},
                          "quote": {"type":"string","minLength":1,"maxLength":80}
                        },
                        "required": ["start","end"],
                        "additionalProperties": false
                      },
                      "answer": {
                        "anyOf": [
                          {"type":"null"},
                          {
                            "type": "object",
                            "properties": {
                              "start": {"type":"integer","minimum":0},
                              "end": {"type":"integer","minimum":0},
                              "quote": {"type":"string","minLength":1,"maxLength":80}
                            },
                            "required": ["start","end"],
                            "additionalProperties": false
                          }
                        ]
                      },
                      "manualStatus": {"type":"string","enum":["unconfirmed","confirmed","missing"]}
                    },
                    "required": ["id","status","request","answer","manualStatus"],
                    "additionalProperties": false
                  },
                  "maxItems": 4
                }
              },
              "required": [
                "questionId",
                "answerId",
                "status",
                "reviewKey",
                "manualStatus",
                "totalElements",
                "omittedElements",
                "elements"
              ],
              "additionalProperties": false
            },
            "maxItems": 3
          },
          "swapCandidates": {
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "questionIds": {"type":"array","items":{"type":"string","pattern":"^q[1-9][0-9]?$"},"maxItems":2},
                "answerIds": {"type":"array","items":{"type":"string","minLength":1,"maxLength":128},"maxItems":2},
                "lengthsAfter": {"type":"array","items":{"type":"integer","minimum":0},"maxItems":2},
                "missingAfter": {"type":"array","items":{"type":"integer","minimum":0},"maxItems":2},
                "evidence": {
                  "type": "array",
                  "maxItems": 8,
                  "items": {
                    "type": "object",
                    "properties": {
                      "questionId": {"type":"string","pattern":"^q[1-9][0-9]?$"},
                      "elementId": {
                        "type": "string",
                        "enum": ["other_view","agreement_basis","failure_event","recurrence_prevention"]
                      },
                      "answerId": {"type":"string","maxLength":128},
                      "start": {"type":"integer","minimum":0},
                      "end": {"type":"integer","minimum":0}
                    },
                    "required": ["questionId","elementId","answerId","start","end"],
                    "additionalProperties": false
                  }
                }
              },
              "required": ["questionIds","answerIds","lengthsAfter","missingAfter","evidence"],
              "additionalProperties": false
            },
            "maxItems": 5
          },
          "totalSwaps": {"type":"integer","minimum":0}
        },
        "required": [
          "status",
          "unresolvedCount",
          "totalQuestions",
          "omittedQuestions",
          "items",
          "swapCandidates",
          "totalSwaps"
        ],
        "additionalProperties": false
      },
      "attributionAssessment": {
        "type": "object",
        "properties": {
          "status": {"type":"string","enum":["no_claims","checked","review_required"]},
          "ruleVersion": {"type":"string","const":"attribution-1"},
          "counts": {
            "type": "object",
            "properties": {
              "supported": {"type":"integer","minimum":0},
              "actor_conflict": {"type":"integer","minimum":0},
              "evidence_needed": {"type":"integer","minimum":0},
              "manual_review": {"type":"integer","minimum":0}
            },
            "required": ["supported","actor_conflict","evidence_needed","manual_review"],
            "additionalProperties": false
          },
          "items": {"type":"array","items":{"$ref":"#/$defs/AttributionItem"},"maxItems":12},
          "omittedItems": {"type":"integer","minimum":0}
        },
        "required": ["status","ruleVersion","counts","items","omittedItems"],
        "additionalProperties": false
      }
    },
    "required": ["version","abstain","total","axes","highlights","questions","counts","warnings","numericEvidence","draftDigest","lengthPlan","dataOrigin"],
    "additionalProperties": false,
    "if": {
      "properties": {"abstain":{"const":true}}
    },
    "then": {
      "properties": {"total":{"type":"null"},"axes":{"type":"null"},"highlights":{"maxItems":0}}
    },
    "else": {
      "properties": {"total":{"type":"integer"},"axes":{"type":"object"}}
    },
    "$defs": {
      "ResumeSpan": {"type":"object","properties":{"start":{"type":"integer","minimum":0,"maximum":99999},"end":{"type":"integer","minimum":1,"maximum":100000}},"required":["start","end"],"additionalProperties":false,"description":"이력서 원문 Unicode 코드포인트 반개구간."},
      "SourceClaimSpan": {"type":"object","properties":{"start":{"type":"integer","minimum":0,"maximum":15999},"end":{"type":"integer","minimum":1,"maximum":16000}},"required":["start","end"],"additionalProperties":false,"description":"수신한 답변 원문 Unicode 코드포인트 반개구간."},
      "SourceRef": {"type":"object","properties":{"factId":{"type":"string","minLength":1,"maxLength":111},"role":{"enum":["claim","correction","measurement"]},"sourceSpan":{"$ref":"#/$defs/ResumeSpan"}},"required":["role","sourceSpan"],"additionalProperties":false,"if":{"properties":{"role":{"enum":["claim","measurement"]}}},"then":{"required":["factId"]}},
      "LatencyCalculation": {"type":"object","properties":{"operation":{"const":"latency_decrease_percent"},"before":{"type":"string","minLength":1,"maxLength":80,"pattern":"^[0-9]+(?:\\.[0-9]+)?$"},"after":{"type":"string","minLength":1,"maxLength":80,"pattern":"^[0-9]+(?:\\.[0-9]+)?$"},"unit":{"const":"ms"},"computedPercent":{"type":"string","minLength":1,"maxLength":80,"pattern":"^[0-9]+(?:\\.[0-9]+)?$"}},"required":["operation","before","after","unit","computedPercent"],"additionalProperties":false},
      "AssessedClaim": {
        "type": "object",
        "properties": {
          "answerId": {"type":"string","minLength":1,"maxLength":111},
          "questionId": {"type":"string","minLength":1,"maxLength":111},
          "claimSpan": {"$ref":"#/$defs/SourceClaimSpan"},
          "status": {"enum":["supported","contradicted","source_conflict","indeterminate","not_assessed"]},
          "reasonCode": {"type":"string","minLength":1,"maxLength":64,"pattern":"^[A-Z][A-Z0-9_]*$"},
          "action": {"enum":["keep","confirm_source","propose_value"]},
          "refs": {"type":"array","maxItems":4,"items":{"$ref":"#/$defs/SourceRef"}},
          "replacement": {"type":"string","minLength":1,"maxLength":80},
          "calculation": {"$ref":"#/$defs/LatencyCalculation"}
        },
        "required": ["answerId","claimSpan","status","reasonCode","action","refs"],
        "additionalProperties": false,
        "allOf": [
          {"if":{"properties":{"action":{"const":"keep"}}},"then":{"properties":{"status":{"const":"supported"},"refs":{"minItems":1,"contains":{"properties":{"role":{"enum":["claim","measurement"]}},"required":["factId"]}}}}},
          {"if":{"properties":{"action":{"const":"confirm_source"}}},"then":{"properties":{"status":{"enum":["contradicted","source_conflict","indeterminate","not_assessed"]}}}},
          {"if":{"properties":{"action":{"const":"propose_value"}}},"then":{"properties":{"status":{"const":"contradicted"},"refs":{"minItems":1,"contains":{"properties":{"role":{"enum":["claim","measurement"]}},"required":["factId"]}}},"required":["replacement"]},"else":{"not":{"required":["replacement"]}}}
        ]
      },
      "SourceAssessment": {"type":"object","properties":{"ruleVersion":{"const":"source-check-1"},"scope":{"const":"resume_text"},"counts":{"type":"object","properties":{"supported":{"type":"integer","minimum":0},"contradicted":{"type":"integer","minimum":0},"source_conflict":{"type":"integer","minimum":0},"indeterminate":{"type":"integer","minimum":0},"not_assessed":{"type":"integer","minimum":0}},"required":["supported","contradicted","source_conflict","indeterminate","not_assessed"],"additionalProperties":false},"items":{"type":"array","maxItems":3,"items":{"$ref":"#/$defs/AssessedClaim"}},"omittedItems":{"type":"integer","minimum":0}},"required":["ruleVersion","scope","counts","items","omittedItems"],"additionalProperties":false,"description":"원문 위치와 연결된 주장별 판정 및 전체 상태별 건수."},
      "RevisionCheck": {
        "type": "object",
        "properties": {
          "evidenceRetention": {
            "type": "object",
            "properties": {
              "status": {
                "enum": [
                  "retained",
                  "lost",
                  "review_required",
                  "not_evaluated"
                ],
                "type": "string"
              },
              "evaluatedCount": {
                "type": "integer",
                "minimum": 0,
                "maximum": 40
              },
              "unresolvedCount": {
                "type": "integer",
                "minimum": 0,
                "maximum": 40
              },
              "truncated": {
                "type": "boolean"
              }
            },
            "required": [
              "status",
              "evaluatedCount",
              "unresolvedCount",
              "truncated"
            ],
            "additionalProperties": false
          },
          "lostEvidence": {
            "type": "array",
            "maxItems": 40,
            "items": {
              "type": "object",
              "properties": {
                "factId": {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 111
                },
                "kind": {
                  "enum": [
                    "numeric",
                    "action"
                  ],
                  "type": "string"
                },
                "baseStart": {
                  "type": "integer",
                  "minimum": 0,
                  "maximum": 16000
                },
                "baseEnd": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 16000
                },
                "code": {
                  "enum": [
                    "NUMERIC_EVIDENCE_LOST",
                    "ACTION_EVIDENCE_LOST"
                  ],
                  "type": "string"
                },
                "quote": {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 160
                }
              },
              "required": [
                "factId",
                "kind",
                "baseStart",
                "baseEnd",
                "code",
                "quote"
              ],
              "additionalProperties": false
            }
          },
          "answerId": {"type":"string","minLength":1,"maxLength":111},
          "status": {"type":"string","enum":["checked","review_required","stale"]},
          "edits": {"type":"array","minItems":1,"maxItems":3,"items":{"$ref":"#/$defs/RevisionFinding"}}
        },
        "required": ["answerId","status","edits","evidenceRetention","lostEvidence"],
        "additionalProperties": false
      },
      "RevisionFinding": {
        "type": "object",
        "properties": {
          "start": {"type":"integer","minimum":0,"maximum":16000},
          "end": {"type":"integer","minimum":0,"maximum":16000},
          "status": {"type":"string","enum":["numeric_verified","source_quote","review_required"]},
          "code": {
            "anyOf": [{"type":"string","enum":["BASE_DIGEST_MISMATCH","BEFORE_MISMATCH","CANDIDATE_MISMATCH","UNCONFIRMED_EVIDENCE","CLAIM_REVIEW_REQUIRED"]},{"type":"null"}]
          },
          "factIds": {"type":"array","minItems":0,"maxItems":40,"items":{"type":"string","minLength":1,"maxLength":111},"uniqueItems":true},
          "requirementIds": {"type":"array","minItems":0,"maxItems":60,"items":{"type":"string","minLength":1,"maxLength":111},"uniqueItems":true}
        },
        "required": ["start","end","status","code","factIds","requirementIds"],
        "additionalProperties": false
      },
      "Highlight": {
        "type": "object",
        "properties": {
          "start": {"type":"integer","minimum":0,"maximum":16000},
          "end": {"type":"integer","minimum":1,"maximum":16000},
          "quote": {"type":"string","minLength":1,"maxLength":16000},
          "rule": {"type":"string","minLength":1,"maxLength":80},
          "reason": {"type":"string","minLength":1,"maxLength":500}
        },
        "required": ["start","end","quote","rule","reason"],
        "additionalProperties": false
      },
      "Counts": {
        "type": "object",
        "properties": {
          "chars": {"type":"integer","minimum":0,"maximum":32000},
          "bytes": {"anyOf":[{"type":"integer","minimum":0,"maximum":64000},{"type":"null"}]},
          "lines": {"type":"integer","minimum":1,"maximum":16001},
          "status": {"type":"string","enum":["ok","near","full","over","unencodable"]}
        },
        "required": ["chars","bytes","lines","status"],
        "additionalProperties": false
      },
      "Warnings": {"type":"array","minItems":0,"maxItems":64,"items":{"type":"string","minLength":1,"maxLength":500}},
      "LengthPlan": {
        "type": "object",
        "properties": {
          "revisionDelta": {
            "type": "object",
            "properties": {
              "status": {
                "enum": [
                  "shorter",
                  "unchanged",
                  "longer",
                  "unknown"
                ],
                "type": "string"
              },
              "primaryUnit": {
                "enum": [
                  "chars",
                  "bytes",
                  "lines"
                ],
                "type": "string"
              },
              "chars": {
                "type": [
                  "integer",
                  "null"
                ]
              },
              "bytes": {
                "type": [
                  "integer",
                  "null"
                ]
              },
              "lines": {
                "type": [
                  "integer",
                  "null"
                ]
              }
            },
            "required": [
              "status",
              "primaryUnit",
              "chars",
              "bytes",
              "lines"
            ],
            "additionalProperties": false
          },
          "status": {"enum":["unknown","ok","near","full","over","unencodable"]},
          "includeSpaces": {"type":"boolean"},
          "byteEncoding": {"enum":["utf8","cp949"]},
          "measures": {
            "type": "array",
            "minItems": 3,
            "maxItems": 3,
            "items": {
              "type": "object",
              "properties": {
                "unit": {"enum":["chars","bytes","lines"]},
                "value": {"anyOf":[{"type":"integer","minimum":0},{"type":"null"}]},
                "limit": {"anyOf":[{"type":"integer","minimum":1},{"type":"null"}]},
                "remaining": {"anyOf":[{"type":"integer","minimum":0},{"type":"null"}]},
                "overBy": {"anyOf":[{"type":"integer","minimum":0},{"type":"null"}]}
              },
              "required": ["unit","value","limit","remaining","overBy"],
              "additionalProperties": false
            }
          },
          "trimCandidates": {
            "type": "array",
            "minItems": 0,
            "maxItems": 3,
            "items": {
              "type": "object",
              "properties": {
                "start": {"type":"integer","minimum":0,"maximum":16000},
                "end": {"type":"integer","minimum":0,"maximum":16000},
                "quote": {"type":"string","minLength":1,"maxLength":16000},
                "reason": {"type":"string","minLength":1,"maxLength":500},
                "saved": {
                  "type": "object",
                  "properties": {"chars":{"type":"integer"},"bytes":{"anyOf":[{"type":"integer"},{"type":"null"}]},"lines":{"type":"integer"}},
                  "required": ["chars","bytes","lines"],
                  "additionalProperties": false
                }
              },
              "required": ["start","end","quote","reason","saved"],
              "additionalProperties": false
            }
          }
        },
        "required": ["status","includeSpaces","byteEncoding","measures","trimCandidates"],
        "additionalProperties": false
      },
      "AttributionItem": {"type":"object","properties":{"answerId":{"type":"string","minLength":1,"maxLength":111},"claimSpan":{"$ref":"#/$defs/SourceClaimSpan"},"draftActor":{"type":"string","enum":["self","unclear","operations_lead","development_lead","team_lead","responsible_person","administrator","assignee","colleague"]},"action":{"type":"string","enum":["deployment_approval","deployment_review","log_analysis_support","log_analysis_lead","log_review"]},"status":{"type":"string","enum":["supported","actor_conflict","evidence_needed","manual_review"]},"refs":{"type":"array","items":{"type":"object","properties":{"factId":{"type":"string","minLength":1,"maxLength":111},"sourceSpan":{"$ref":"#/$defs/ResumeSpan"},"actor":{"type":"string","enum":["self","unclear","operations_lead","development_lead","team_lead","responsible_person","administrator","assignee","colleague"]},"action":{"type":"string","enum":["deployment_approval","deployment_review","log_analysis_support","log_analysis_lead","log_review"]}},"required":["factId","sourceSpan","actor","action"],"additionalProperties":false},"maxItems":3},"question":{"type":["string","null"],"maxLength":120}},"required":["answerId","claimSpan","draftActor","action","status","refs","question"],"additionalProperties":false}
    }
  }
}
```

## 5. 빌더 설정과 시스템 프롬프트 초안

빌더의 ‘리소스 → MCP Server 생성 → Git’에 CareerProof 저장소를 연결한다. 설계 반영 후 리뷰 빌드는 해당 커밋이 있는 브랜치, 정식 빌드는 병합된 `main`의 승인 커밋을 사용한다. Dockerfile 경로 `Dockerfile.mcp`, 컨테이너 포트 `8000`, 상태 확인 경로 `/health`, 도구 카드 주소 `https://<빌더가 발급한 호스트>/mcp`를 지정한다. 애플리케이션 시크릿과 사용자 API 키는 필요 없다. Agent 설정에는 **Claude 5.5**, 파일 업로드, CareerProof MCP 카드 하나를 지정한다. 파일 전달 방식과 MCP 버전은 실제 빌더에서 §7의 인수 시나리오로 확인한다.

빌더 편집기에 적용할 지시문과 도구 호출 순서는 운영 프롬프트를 따른다. [빌더 시스템 프롬프트](../bemyagent-builder-prompt.md) · [운영 인수 및 실자료 검증](bemyagent-release-acceptance-design.md)

**연결 예시.** 두 직무의 공고에서 지원자가 두 번째 직무를 선택해 `r7`만 남았다고 하자. 빌더는 `requirements.filter(선택한 직무 또는 공통)`의 객체를 매칭·위원회에 넣는다. 도구 간 연결은 아래와 같다. 아래 이름은 한 대화의 반환값을 가리키며 서버 측 핸들이 아니다.

| 단계 | 이번 호출의 arguments | 인수 시 확인할 값 |
|---|---|---|
| 원장 | `{"text":"프로젝트\n- Python으로 정산 시간을 측정했습니다."}` | 후보가 생기면 source가 있고 verified=false |
| 공고 | `{"text":"자격요건\n- Python 개발 경험"}` 또는 고정된 여러 직무 공고 원문 | 원문 순서의 요건 객체와 관련 groups의 ID |
| 매칭 | `{facts: 원장.facts, requirements: 선택한요건}` | 선택한 ID만 반환. 미확인 사실 하나로 met가 생기지 않음 |
| 위원회 | `{answers: [{id: "a1", text: 초안}], requirements: 선택한요건}` | 감점 인용이 해당 답변의 부분 문자열 |
| 문체 | `{text: 초안, facts: 확인한관련사실, kind: "self_intro"}` | 동일 초안의 위치, 보류 여부와 분량. UTF-8/CP949 설정을 명시한 경우 해당 바이트 수 |

## 6. Dockerfile.mcp와 기존 8765의 공존

| 항목 | 빌더 이미지 설계 | 기존 작업대 기준 |
|---|---|---|
| 빌드·실행 | 루트 `Dockerfile.mcp`, `python -m backend.mcp_server`, 8000 | 기본 `Dockerfile`, `python -m backend`, 8765 |
| 의존성 | Python 3.12 slim, standalone `fastmcp` 및 전이 의존성 해시 잠금, 버전 고정 Poppler, 고정 루브릭 | Node 22·프런트엔드·데스크톱 API 및 작성 워커 |
| 상태 | UID/GID 65534, 읽기 전용 루트, 원본 stdin 전달, 불변 코드·규칙만 복사, 앱 데이터 볼륨 0개 | compose의 `careerproof-history:/var/lib/careerproof` |
| 상태 확인 | 컨테이너 안에서 30초마다 `GET http://127.0.0.1:8000/health`, 제한 2초, 연속 실패 3회 unhealthy | 기존 `scripts/container_smoke.py`로 작업대·워커·문서 미리보기 확인 |

빌드 시 Python 베이스 digest와 apt 스냅샷·poppler-utils 버전을 고정하고, MCP 전용 잠금 파일로 `pip install --require-hashes`를 실행한다. 앱 레이어에는 MCP 모듈의 import 의존성 및 `frontend/rubric.json`을 포함한다. `PYTHONDONTWRITEBYTECODE=1`, `LANG=C.UTF-8`, `TZ=UTC`를 이미지에 지정한다. 잠금 버전의 FastMCP로 `http_app(path="/mcp", stateless_http=True, json_response=True)`를 만들고 동일 앱에 `GET /health`를 등록한다. 포트와 바인딩은 이미지 기본값으로 둔다. 빌드 후 CI 산출물에 커밋·규칙 버전·최종 이미지 digest를 기록한다. [참조 Dockerfile.mcp](https://github.com/KIMJINWOO0548/CareerProof/blob/6f72ac7dde279c6897b18ea5b0d9cd07c36cb8e8/Dockerfile.mcp) · [기존 Dockerfile](../../Dockerfile)

리뷰 후 로컬·CI에서 사용할 공존 명령은 다음과 같다. 두 빌드의 태그·컨테이너명·호스트 포트가 분리된다.

```sh
docker compose up -d --build
docker build -f Dockerfile.mcp -t careerproof-mcp:review .
docker run -d --name careerproof-mcp-review --read-only --cap-drop ALL --security-opt no-new-privileges --memory 512m --cpus 2 -p 127.0.0.1:8000:8000 careerproof-mcp:review
curl -fsS http://127.0.0.1:8000/health
python scripts/mcp_smoke.py --url http://127.0.0.1:8000/mcp
python scripts/container_smoke.py
```

## 7. CI와 빌더 인수 기준

기존 Verify의 Ubuntu/Windows 테스트 행렬, Node 평가, 8765 compose 스모크를 기준선으로 사용한다. 아래 명령·fixture·MCP 전용 job은 리뷰 후 구현할 검증 명세다. 테스트 데이터는 가상 지원자와 저장한 공고 원문을 쓴다. [기존 워크플로](../../.github/workflows/verify.yml) · [브랜치 스모크](https://github.com/KIMJINWOO0548/CareerProof/blob/6f72ac7dde279c6897b18ea5b0d9cd07c36cb8e8/scripts/mcp_smoke.py)

| 검증 대상 | 실행과 합격 기준 |
|---|---|
| 스키마·도메인 | 잠긴 MCP 의존성을 테스트 환경에 설치한다. `python -m unittest tests.test_mcp_tools tests.test_mcp_http -v` 및 전체 discovery, `ruff check`, `ruff format --check` 실행. tools/list가 다섯 이름과 본문의 독립 Draft 2020-12 스키마를 공표하고, 실제 성공 결과가 각각의 outputSchema에 맞는다. 정상 흐름에서는 upstream 객체를 그대로 후속 입력에 넣는다. |
| 오류·한도 | 빈 값, null, 알 수 없는 키, XOR 양쪽 모두, 파일명 누락, 잘못된 base64, 5 MiB 및 +1바이트, PDF 30/31쪽·빈 쪽·스캔·암호화, 손상 ZIP, HTML UTF-8 1 MiB 경계, URL 단독, 전체 RPC 8 MiB 초과, 도구 출력 상한을 검사한다. 답변 합계 40,000/40,001, 299/300자, emoji+한글 분해형+CRLF, CP949 불가 문자, 강제 deadline과 자식 종료까지 각 응답 계층·코드가 맞아야 한다. |
| 근거 보존 | 복수 직무에서 선택한 `r7`과 공통 요건 ID가 재번호 부여 없이 이어진다. 미확인·부정·계획·타인 사례 단독은 met가 되지 않는다. verified 전환은 사용자 확인을 입력으로 반영한 호출에서만 나타난다. 역할 5개·기준 15개·가중치 합 100, 모든 감점의 인용/답변 ID와 모든 문체 슬라이스를 대조한다. |
| 재현성·격리 | 각 도구의 전체 성공 결과와 입력 오류를 golden JSON으로 승인한다. 같은 fixture를 한 인스턴스에서 연속 3회, 재시작 후, 두 복제본에 교차 호출해 정규 JSON 바이트가 모두 같아야 한다. 서로 다른 지원자의 호출을 섞고 네트워크 송신을 차단해도 같은 결과여야 한다. 본문 없는 ID 재조회는 실패하고, 로그·볼륨에서 fixture 표식이 검출되지 않아야 한다. |
| MCP 전송·공존 | 새 Ubuntu `mcp` job에서 §6의 두 이미지를 같은 러너에 띄운다. 상태 확인을 최대 30초 재시도하고 만료 시 실패한다. `scripts/mcp-smoke.hurl`에 health·initialize·notifications/initialized·list·call·405·413·Origin 검사를 담아 `hurl --test`로 실행한다. SDK 클라이언트로도 다섯 도구를 호출해 헤더, 세션 ID 부재, 성공/실패 봉투를 확인한다. 8000을 정지한 뒤에도 8765 스모크가 통과하고, 8765 정지 뒤 8000 재기동만으로 파이프라인이 완주해야 한다. 실패 시 본문을 뺀 로그를 수집하고 always 단계에서 해당 러너의 테스트 컨테이너를 정리한다. |
| 이미지·프롬프트 | Dockerfile 변경은 `hadolint Dockerfile.mcp`, CI 변경은 `actionlint`로 점검한다. 프롬프트 비교는 `promptfoo eval`에 고정된 도구 응답을 주고 호출 순서·근거 ID 보존·오류 후 행동을 검사한다. 실제 Claude 사용 여부와 별개로 서버 테스트는 사용자 키 없이 실행한다. |
| 실제 빌더 | 승인 대상 커밋의 이미지로 가상 이력서 PDF+공고 원문+답변 하나를 입력한다. 모델 선택, 파일 바인딩 또는 정확한 원문 대체, 도구 5개 검색·호출, PDF 출처, 점수 보류, 사용자 확인 경계를 점검한다. 이어서 스캔 PDF와 URL 단독을 각각 입력해 텍스트 요청으로 끝나는지 확인한다. 같은 도구 인자로 재실행한 결과와 이미지 digest를 대조한다. |

**리뷰에서 결정할 항목.** URL 단독 입력을 원문 요청으로 돌리는 UX, 첨부 바이트를 빌더에서 바인딩할 수 없을 때의 원문 대체, 공유 요건 객체로의 계약 변경, 2 vCPU·512 MiB 기준의 시간·크기 예산을 승인 대상으로 둔다. 설계 승인 다음 단계는 가상 PDF 한 건으로 빌더 연결과 파일 전달 방식을 먼저 실측하는 것이다.
