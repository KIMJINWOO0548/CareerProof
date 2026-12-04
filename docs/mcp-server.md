# CareerProof MCP 서버 (Be My Agent 빌더용)

`2026 비 마이 에이전트(Be My Agent)` 빌더에서 CareerProof의 핵심 파이프라인을 도구로 쓰기 위한
**MCP Streamable HTTP 서버**입니다. 데스크톱·웹 앱(`Dockerfile`, 포트 8765)은 그대로 두고,
별도 이미지(`Dockerfile.mcp`, 포트 8000)로만 배포합니다.

- 엔드포인트: `POST /mcp` (Streamable HTTP), `GET /health` (상태 확인)
- 실행: `python -m backend.mcp_server` — 표준 라이브러리만 사용, BYOK 키 불필요
- 이미지 구성: `python:3.12-slim` + `poppler-utils`(PDF 텍스트 추출). pip 패키지 설치 없음
- 상태 저장 없음: 요청 본문만으로 결과를 만들고 디스크·세션에 아무것도 남기지 않습니다.

## 노출하는 도구

| 도구 | 입력 | 출력 | 쓰는 시점 |
|---|---|---|---|
| `extract_resume_evidence` | `text` 또는 `documentBase64`+`filename`(PDF/DOCX/HWPX/TXT, 5MiB 이하) | 사실 후보(`facts`), 프로필, 섹션별 항목, 경고 | 지원자의 이력서·포트폴리오에서 확인 가능한 사실을 뽑을 때 |
| `import_job_posting` | `url`(사람인·원티드·잡코리아·현대·SK·카카오뱅크) / `html` / `text` | 제목·회사·마감일, 요건 목록(`r1…`, 직무명 `role` 포함), 섹션 묶음 | 공고 요건을 구조화할 때 |
| `match_requirements` | `facts` 또는 `resumeText`, `requirements` | 요건별 `met/partial/missing/unknown`, 근거 문장, 부족 용어, 권고 | 요건별 근거와 부족 역량을 확인할 때 |
| `committee_review` | `answers`(1~10), `requirements`(선택), `organization`, `formatRules` | 5개 역할·15개 기준 100점, L1~L4, 인용과 수정안 | 답변 초안을 다섯 관점으로 점검할 때 |
| `style_check` | `text`, `kind`, `facts`(선택), `limits`(선택) | 100점(패턴·상투·구체성), 문제 구간 위치·인용, 글자·바이트·줄 수 | 한국어 AI 문체와 구체성 결핍을 볼 때 |

모든 도구는 **결정적**입니다. 같은 입력은 항상 같은 바이트의 결과를 냅니다(공모전 배점의 재실행 일관성).
`import_job_posting`의 `url` 입력만 외부 공개 페이지를 읽으며, 사이트가 막으면 `text`로 대체합니다.

### 사실 원장과 정직성 규칙

- `extract_resume_evidence`가 돌려주는 사실은 전부 `verified: false` 후보입니다. 회사·기간·수치는 지원자가 확인해야 합니다.
- `committee_review`는 LLM 위원회가 아니라 **규칙 기반 사전 점검**입니다(`engine: deterministic-rubric-1`). 합격 확률을 말하지 않고, L4 미만 감점에는 답변 원문의 실제 인용(`quote`)이 붙습니다.
- `match_requirements`는 용어 일치 기반입니다. 없는 경험을 만들지 않도록 `gaps`/`recommendations`에서 "주장하지 말 것"을 함께 안내합니다.
- `style_check`는 브라우저 작업대의 `ko-rules-3` 규칙을 옮긴 것입니다. 문장 분할·글자 수 계산은 ICU와 미세하게 다를 수 있고, 그 한계를 결과의 `warnings`에 적습니다.

## 로컬 실행

```sh
python -m backend.mcp_server                 # 0.0.0.0:8000, /mcp
python -m backend.mcp_server --port 8799    # 다른 포트
PORT=8000 HOST=0.0.0.0 python -m backend.mcp_server
```

도구 하나를 직접 호출해 보려면:

```sh
curl -sS http://127.0.0.1:8000/health
curl -sS -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{}}}' \
  http://127.0.0.1:8000/mcp
curl -sS -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"style_check","arguments":{"text":"이를 통해 역량을 함양했습니다. ..."}}}' \
  http://127.0.0.1:8000/mcp
```

전체 스모크 테스트(핸드셰이크→도구 5개→결정성 확인):

```sh
python scripts/mcp_smoke.py --url http://127.0.0.1:8000/mcp
```

## 컨테이너

```sh
docker build -f Dockerfile.mcp -t careerproof-mcp .
docker run --rm -p 8000:8000 careerproof-mcp
```

`Dockerfile.mcp`는 포트 8000에서 `0.0.0.0`으로 바인딩하고, `/health`로 헬스체크합니다.
`/var`에 쓰지 않고 `USER 65534`로 실행합니다.

## 빌더(Be My Agent) 설정값

`리소스 → MCP Server 생성 → Git`에서 아래 값을 넣습니다.

| 항목 | 값 |
|---|---|
| Git URL | `https://github.com/KIMJINWOO0548/CareerProof` |
| 브랜치 | 머지 후 `main` (PR 단계에서는 `feat/bemyagent-mcp-server`) |
| Dockerfile 경로 | `Dockerfile.mcp` |
| 컨테이너 포트 | `8000` |
| 환경변수 | 없음 |
| 시크릿 | 없음 (BYOK 키를 쓰지 않습니다) |
| 서버 주소 | `https://{slug}.{도메인}/mcp` |

배포 후 `GET https://{slug}.{도메인}/health`가 `{"status":"ok"}`를 돌려주면 연결된 것입니다.
Agent에는 `MCP 도구` 카드를 붙이고, 지시문에 아래 순서를 넣으면 도구 선택이 안정적입니다.

```
지원 준비를 도울 때 다음 순서로 도구를 사용하세요.
1) 이력서 원문이 있으면 extract_resume_evidence로 사실 후보를 만든다.
2) 공고 URL이나 원문이 있으면 import_job_posting으로 요건을 가져온다.
3) match_requirements로 요건별 근거와 부족한 점을 표로 보여 준다.
4) 답변 초안이 있으면 style_check와 committee_review로 점검한다.
사실 원장에 없는 경험·수치를 만들지 말고, 점수는 합격 확률이 아니라 보완 지점으로 설명한다.
```

## 검증

```sh
python -m unittest tests.test_mcp_tools tests.test_mcp_http -v
```

기존 `Verify` 워크플로의 `tests` 작업이 새 Python 테스트 39개를 그대로 실행합니다.
이미지 빌드까지 CI에서 확인하려면 `.github/workflows/verify.yml`에 아래 작업을 추가하세요.

```yaml
  mcp:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Build the MCP image the builder will build
        run: docker build -f Dockerfile.mcp -t careerproof-mcp .
      - name: Run the container on port 8000
        run: docker run -d --name careerproof-mcp -p 8000:8000 careerproof-mcp
      - name: Exercise the Streamable HTTP endpoint
        run: |
          for attempt in $(seq 1 30); do
            curl -fsS --max-time 2 http://127.0.0.1:8000/health && break
            sleep 1
          done
          python scripts/mcp_smoke.py --url http://127.0.0.1:8000/mcp
      - if: failure()
        run: docker logs careerproof-mcp
      - if: always()
        run: docker rm -f careerproof-mcp
```

## 알려진 한계

- `committee_review`는 텍스트 신호 기반이라 문장의 의미·사실 관계를 판단하지 않습니다. 최종 판단은 사람이 합니다.
- `match_requirements`는 어휘 일치라 동의어 사전에 없는 표현은 놓칠 수 있습니다(예: "장비 제어" ↔ "설비 SW").
- URL 가져오기는 지원하는 6개 사이트의 공개 상세 페이지만 읽습니다. 로그인·차단 페이지는 `text` 입력을 쓰세요.
- 한 공고에 여러 직무가 있으면 `requirements`의 각 항목에 `role`이 붙습니다. 지원 직무를 정했다면 그 `role`의 요건과 `공통 응시자격`만 골라 쓰세요.
- Streamable HTTP의 `GET` 스트림(서버→클라이언트 알림)은 제공하지 않습니다. 요청-응답형 도구만 있으므로 `GET /mcp`는 405를 돌려줍니다.
