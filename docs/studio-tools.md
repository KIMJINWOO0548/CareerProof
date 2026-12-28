# 지원서 작성용 MCP 도구

## 편집 화면에서 초안 만들기

기본 로컬 방식과 MCP `generate_draft`는 네트워크 없이 동작한다. 스튜디오의 **초안 작성 → 초안 방식**에서 OpenAI API 키를 입력하고 사용을 켜면 문항 생성과 문장 수정에만 개인 키를 쓴다. 편집 화면을 떠나거나 키를 삭제하면 로컬로 돌아간다. 키는 이 화면의 메모리에만 두며 프로젝트, 자동 저장, 백업, CareerProof 서버에 전달하지 않는다.

생성 버튼을 누르면 OpenAI의 `https://api.openai.com/v1/chat/completions`로 직접 요청한다. 키는 인증 헤더에만 쓰인다. 모델은 `gpt-4.1-mini-2025-04-14`이며 API 사용료가 발생할 수 있다. 전송 범위는 마스킹한 문항, 분량, 필수·우대 요건, 선택한 확인 경험의 문장과 ID다. 문장 수정에는 해당 문장과 연결된 선택 경험만 보낸다. 원문에서 민감한 내용과 기밀은 미리 지워야 한다.

응답은 `{ sentences: [{ text, factIds }], warnings: [] }` 형식으로 제한한다. 선택 밖 ID, 잘린 응답, 형식 오류는 폐기한 뒤 로컬 방식을 제안한다. 새 수치나 원문과 연결할 수 없는 표현은 강조하고 승인할 수 없게 한다. 표현이 달라진 경우에도 의미를 기계적으로 확인할 수 있는 일부 어미와 연결 표현만 인정한다. 제안은 승인 후 편집본에 반영된다. 답변 확정은 별도 동작이다.

## 도구 계약

[stdio 브리지](../scripts/careerproof_mcp.py)의 `tools/list`에서 각 도구의 `inputSchema`와 `outputSchema`를 읽을 수 있다. [계약과 검증 코드](../scripts/proof_tools.py)가 입력과 응답을 모두 검사한다. 응답은 `structuredContent`와 같은 JSON을 담은 텍스트다. 기존 연결 코드로 작성 과제를 읽고 제출하는 세 도구는 별도 흐름으로 동작한다.

| 도구 | 입력 필드 | 반환값 |
| --- | --- | --- |
| `parse_posting` | `text` | 요건별 `level`과 문항별 `title`, `limit`. 글자 수 제한이 미확인이면 `null` |
| `generate_draft` | `question`, `limit`, 근거 선택 | `text`, `sentences`의 문장별 `text`와 `factIds`, `warnings` |
| `review_draft` | `question`, `limit`, `text`, `posting`, 근거 선택 | `score`, `pass`, `fit`, `requirements`, `specificity`, `writing`, `risk`, `issues`, `feedback` |
| `interview_questions` | `question`, `text`, `posting`, `mode`, 근거 선택 | 질문별 의도, 근거 ID, 답변 뼈대와 예시 문장 |
| `evaluate_answer` | `question`, `text`, `answer`, `mode`, 근거 선택 | `score`, 근거 일치·구체성·길이·질문 의도 점수, `feedback`, `followups` |
| `company_brief` | `company`, `role`, `posting`, `source`, `checkedOn`, 근거 선택 | `items`에 종류, 내용, 출처, 확인일과 근거 ID |

근거 선택은 `facts` 배열과 `selectedIds` 배열로 전달한다. `verified`는 호출자가 원문을 확인했다는 표시다. 확인되지 않은 ID, 없는 ID, 중복 ID를 선택하면 호출이 실패한다. 다음은 `generate_draft`의 인자 예시다.

```json
{
  "question": "개발 경험을 설명해 주세요.",
  "limit": 500,
  "facts": [
    { "id": "f1", "text": "회귀 테스트 12건을 수행했습니다.", "verified": true }
  ],
  "selectedIds": ["f1"]
}
```

- `posting`은 공고 본문이다. 공개 URL 조회와 PDF 해석은 앱에서 진행한다. 새 도구는 전달받은 입력을 로컬 Node 프로세스로만 처리하며 프로젝트를 읽거나 변경하지 않는다. 외부 MCP 클라이언트에 전달하기 전에 개인 정보와 민감한 자료를 먼저 제거한다.
- 초안은 확인한 경험을 항목 단위로 인용한다. 수식·정정 문장이 잘리지 않도록 분량을 넘는 항목과 정정 표시가 있는 항목은 보류한다. 전화번호·주민번호·이메일과 일부 표제형 개인 정보를 가린다. 자동 마스킹은 모든 이름이나 문맥을 식별하지 못한다.
- `review_draft`의 위치는 마스킹된 본문에서 UTF-16 단위로 잰다. 시작 위치를 포함하고 끝 위치는 제외한다. `suggestion`은 해당 구간에 대한 제안이며 사용자가 승인해야 반영된다. 빈 제안은 직접 확인해야 한다.
- `requirements`에는 필수·우대 요건별 원문(`text`), 구분(`level`), 점수 포함 여부(`scored`), 판정(`status`), 연결된 근거 ID(`factIds`), 이유(`reason`)를 반환한다. 필수가 있으면 필수만, 없으면 우대를 평가한다. `fit`은 충족(`covered`) 1점, 부분 충족(`partial`) 0.5점, 미충족(`missing`) 0점을 평균하여 100점으로 환산하고 반올림한다. 부분 점수는 답변과 연결된 확인 사실에서 실제 수행이 확인될 때만 준다. 계획·단순 언급·타인 수행·불일치 수치는 제외한다.
- 총점은 직무 적합성, 근거 구체성, 문장 완성도, 100에서 과장 위험도를 뺀 값을 같은 비중으로 평균해 반올림한다. 필수·우대 요건이 모두 미확인이면 `fit: null`과 `requirements: []`를 반환하고 나머지 세 항목만 평균한다. 빈 답변은 0점이다. 70점 이상, 점수에 포함된 요건 하나 이상 완전 충족, 근거 및 분량 경고 없음이 PASS 조건이다. 요건 미확인 시 PASS를 보류한다. 실제 채용 결과로 보정되지 않은 참고 점수다.
- 면접의 `mode`는 `job`, `followup`, `behavioral`, `english` 중 하나다. 평가할 때 `question`에는 면접 질문, `text`에는 해당 질문의 자소서 구간, `answer`에는 연습 답변을 넣는다. `selectedIds`는 해당 카드의 `factIds`로 제한한다.
- 기업 정보의 `source`는 공개 HTTPS 주소, `checkedOn`은 `YYYY-MM-DD`로 입력한다. 모르면 빈 문자열을 전달한다. 사용자 제공 자료의 진위를 별도로 인증하지 않는다.

[stdio 왕복 테스트](../tests/test_mcp_stdio.py)와 [계약 위반 테스트](../tests/test_mcp_contracts.py)에서 동작을 확인할 수 있다.
