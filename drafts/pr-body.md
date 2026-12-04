# 비 마이 에이전트 빌더용 MCP 서버

`2026 비 마이 에이전트(Be My Agent)` 빌더에서 CareerProof를 MCP 도구로 쓰기 위한 **Streamable HTTP 서버**를 추가합니다. 데스크톱·웹 앱(`Dockerfile`, 8765)은 그대로 두고, 별도 이미지(`Dockerfile.mcp`, 8000)로만 배포합니다.

## 왜 이 구조인가

- 빌더는 Git 저장소 + `Dockerfile`로 컨테이너를 빌드하고 `https://{slug}.{도메인}/mcp`로 노출합니다. 컨테이너 포트 기본값은 8000이고 8080은 플랫폼 예약입니다.
- 공모전 빌더에서는 운영자 제공 모델이 Agent 단에서 호출되므로, MCP 서버는 **BYOK 키 없이 결정적으로** 동작해야 합니다. 그래서 심사·문체·매칭을 규칙 기반으로 구현하고, LLM이 필요한 `committee_review`는 "결정적 사전 점검"으로 명시했습니다.
- 심사 배점 30점이 재실행 일관성이라 세션·로컬 파일·캐시에 의존하지 않습니다. 같은 입력은 같은 바이트의 결과를 냅니다.

## 노출 도구 (5개)

| 도구 | 입력 | 출력 |
|---|---|---|
| `extract_resume_evidence` | `text` 또는 `documentBase64`+`filename`(PDF/DOCX/HWPX/TXT ≤5MiB) | 섹션별 사실 후보(`verified:false`), 출처, 프로필 |
| `import_job_posting` | `url`(사람인·원티드·잡코리아·현대·SK·카카오뱅크) / `html` / `text` | 제목·회사·마감일, 요건 `r1…`(직무 `role` 포함) |
| `match_requirements` | `facts` 또는 `resumeText`, `requirements` | 요건별 `met/partial/missing/unknown`, 근거 인용, 부족 용어 |
| `committee_review` | `answers`, `requirements`, `organization`, `formatRules` | 5역할·15기준 100점, L1~L4, 인용과 수정안 |
| `style_check` | `text`, `kind`, `facts`, `limits` | 100점(패턴·상투·구체성), 구간 위치, 글자·바이트·줄 수 |

## 변경 파일

- `backend/mcp_server.py` — 표준 라이브러리만 쓰는 JSON-RPC 전송. `POST /mcp`(JSON 또는 SSE 응답), 선택적 `Mcp-Session-Id`, `GET /health`, 405 GET 스트림, SIGTERM 정상 종료, 8MiB 본문 제한.
- `backend/mcp_tools.py` — 한국어 도구 이름·설명, 엄격한 JSON Schema와 검증기. 도구 오류는 `isError` 결과로 돌려주고 전송은 유지합니다.
- `backend/fact_ledger.py` — 이력서 텍스트/문서 → 사실 후보. 브라우저 가져오기(`resume-import.js`)의 섹션·기간·항목 휴리스틱을 옮겼고, 확인 전 후보임을 `verified:false`로 고정합니다.
- `backend/requirement_match.py` — 요건-사실 어휘 매칭, 요건별 근거 인용, 부족 용어와 "주장하지 말 것" 권고. `또는` 대안 처리, 학력 요건은 `unknown`으로 분리.
- `backend/rubric_review.py` — `frontend/rubric.json`의 5역할·15기준·100점을 텍스트 신호(역할·수치·제약·검증·협업·성장 표현)로 채점. L4 미만 감점에는 원문 부분 문자열 인용이 붙습니다. `engine: deterministic-rubric-1`.
- `backend/style_rules.py` — `frontend/analysis.js`의 `countText`/`scoreText`(ko-rules-3) 포팅. 30/30/40 축, 규칙 이름, 오프셋을 유지하고, ICU 문장 분할·문자소 계산의 차이는 결과 `warnings`에 적습니다.
- `Dockerfile.mcp` — `python:3.12-slim-bookworm` + `poppler-utils`, `USER 65534`, `EXPOSE 8000`, `/health` 헬스체크. pip 설치 없음(표준 라이브러리 + pdftotext).
- `scripts/mcp_smoke.py` — 실행 중인 서버에 핸드셰이크→도구 5개→결정성까지 확인.
- `tests/test_mcp_tools.py`, `tests/test_mcp_http.py` — 37개 테스트(도구 목록, 각 도구 스모크, DOCX 업로드, SSE/JSON 응답, 배치, 오류 코드, 405/413, 반복 호출 바이트 동일성).
- `docs/mcp-server.md`, `README.md` — 도구 계약, 빌더 입력값(Git URL·브랜치·`Dockerfile.mcp`·포트 8000·env/secret 없음), 한계, CI 작업 스니펫.

## 검증

```
python -m unittest discover -s tests -p "test_*.py"     # 170 tests OK (skipped 9)
python scripts/mcp_smoke.py --url http://127.0.0.1:8000/mcp
```

- 로컬에서 `backend/` + `frontend/rubric.json`만 복사한 디렉터리(=이미지 내용)에서 서버를 띄워 `/health`, `tools/list`, `tools/call` 응답을 확인했습니다.
- `Dockerfile.mcp`는 이 환경에 Docker가 없어 이미지 빌드 자체는 확인하지 못했습니다. 빌더와 같은 조건의 빌드·실행은 `.github/workflows/verify.yml`의 `mcp` 작업으로 확인하도록 스니펫을 문서에 넣었습니다. **이 PR에는 워크플로 변경이 없습니다** — 저장소의 GitHub App 연결에 `workflows` 쓰기 권한이 없어 push가 거부되었기 때문입니다. 저장소 소유자가 스니펫을 추가하거나 App 권한을 열면 CI에서 이미지까지 검증됩니다.

## 다음 단계 (머지 후)

1. 빌더 `리소스 → MCP Server 생성 → Git`: Git URL `https://github.com/KIMJINWOO0548/CareerProof`, 브랜치 `main`, Dockerfile `Dockerfile.mcp`, 포트 `8000`, 환경변수·시크릿 없음.
2. 배포 후 `GET https://{slug}.{도메인}/health` 확인.
3. Agent에 `MCP 도구` 카드 연결 + 지시문에 도구 사용 순서 명시(문서 참고).
