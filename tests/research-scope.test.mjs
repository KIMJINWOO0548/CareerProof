import test from "node:test";
import assert from "node:assert/strict";
import { matchRequirements, parseJobDescription } from "../frontend/research.js";
import { addFact, confirmFact, createWorkspace } from "../frontend/workspace.js";

const cases = [
  ["커서 페이지네이션은 오프셋 페이지네이션과 구별한다",
    "FastAPI 커서 기반 페이지네이션 구현 경험",
    ["FastAPI에서 OFFSET과 LIMIT을 받는 페이지네이션을 구현했습니다."],
    "FastAPI에서 마지막 레코드 ID를 next_cursor로 넘기는 페이지네이션을 구현했습니다."],
  ["S3 사전 서명 직접 업로드는 다운로드와 서버 중계를 구별한다",
    "AWS S3 사전 서명 URL을 이용한 클라이언트 직접 업로드 구현 경험",
    ["AWS S3에서 사전 서명 URL로 이미지 다운로드 기능을 구현했습니다.",
      "AWS S3로 파일을 중계하는 서버 업로드 API를 구현했습니다."],
    "AWS S3 presigned PUT URL을 발급해 브라우저가 버킷에 직접 업로드하도록 구현했습니다."],
  ["웹소켓 메시지 처리는 연결 종료 시 자원 정리를 증명하지 않는다",
    "FastAPI WebSocket 연결 종료 시 세션 정리 구현 경험",
    ["FastAPI WebSocket에서 수신 메시지를 검사하고 채팅 룸에 전달하는 기능을 구현했습니다."],
    "FastAPI WebSocket 종료 이벤트에서 연결별 세션을 삭제하도록 구현했습니다."],
  ["복합 유일성은 테넌트 간 동일 값을 허용하는 근거가 필요하다",
    "PostgreSQL 테넌트별 복합 유일성 제약 구현 경험",
    ["PostgreSQL 회원 이메일에 전역 유니크 제약을 구현했습니다.",
      "PostgreSQL에서 tenant_id와 외부 키를 복합 조회하는 API를 구현했습니다."],
    "PostgreSQL에서 tenant_id와 username을 묶어 복합 UNIQUE 제약을 구현했습니다."],
  ["테넌트별 제한은 전역 IP 제한과 요청 건수 집계를 구별한다",
    "Redis 테넌트별 요청 속도 제한 구현 경험",
    ["Redis에서 IP 주소별 요청 한도를 적용하는 미들웨어를 구현했습니다.",
      "Redis에서 테넌트별 요청 건수를 집계하는 카운터를 구현했습니다."],
    "Redis에서 tenant_id별 요청 한도를 초과하면 429를 반환하는 미들웨어를 구현했습니다."],
  ["Airflow 작업 예약은 선행 작업 성공 조건을 증명하지 않는다",
    "Airflow DAG 선행 태스크 성공 시에만 후속 태스크를 실행하는 의존성 구현 경험",
    ["Airflow DAG에서 수집 태스크와 적재 태스크의 실행 시각을 따로 설정해 구현했습니다."],
    "Airflow DAG에서 all_success 트리거 규칙으로 선행 태스크가 성공해야 후속 태스크를 실행하도록 구현했습니다."],
  ["일반적인 인가 코드 흐름과 PKCE를 구별한다",
    "OAuth 2.0 PKCE 로그인 구현 경험",
    ["OAuth 2.0 로그인에서 인가 코드를 액세스 토큰으로 교환하는 흐름을 구현했습니다."],
    "OAuth 2.0 로그인에 code_challenge를 생성하고 토큰 교환 시 code_verifier를 전달하도록 구현했습니다."],
  ["CronJob 스케줄 설정과 중복 실행 방지 정책을 구별한다",
    "Kubernetes CronJob 동시 실행 정책 설정 경험",
    ["Kubernetes CronJob의 백업 스케줄을 설정했습니다."],
    "Kubernetes CronJob의 concurrencyPolicy를 Forbid로 설정했습니다."],
  ["트랜잭셔널 아웃박스와 Kafka 직접 발행을 구별한다",
    "Kafka 트랜잭셔널 아웃박스 구현 경험",
    ["Kafka로 주문 저장 직후 이벤트를 직접 발행하도록 구현했습니다."],
    "Kafka 발행을 위해 주문 변경과 이벤트를 같은 트랜잭션에서 아웃박스 테이블에 저장하도록 구현했습니다."],
  ["한 트랜잭션에 저장하는 동작은 작업별 독립 트랜잭션과 구별한다",
    "PostgreSQL에서 계정 변경과 감사 이벤트를 같은 트랜잭션에 저장하도록 구현한 경험",
    ["PostgreSQL에서 계정 변경을 먼저 커밋하고 감사 이벤트는 별도의 트랜잭션에 기록하도록 구현했습니다."],
    "PostgreSQL에서 계정 갱신과 감사를 위한 이벤트 삽입을 단일 DB 트랜잭션으로 묶도록 구현했습니다."],
  ["Lambda 동시 실행 상한은 미리 확보해 둔 실행 환경과 구별한다",
    "AWS Lambda 함수의 최대 동시 실행 수를 제한한 경험",
    ["AWS Lambda의 provisioned concurrency를 설정해 실행 환경 10개를 미리 준비했습니다.",
      "AWS Lambda에서 함수별 동시 실행 수를 대시보드에 표시하도록 설정했습니다."],
    "AWS Lambda 함수의 ReservedConcurrentExecutions를 10으로 설정했습니다."],
  ["Lambda 예약 동시성 요건은 실제 동시 처리 한도 적용 근거가 필요하다",
    "AWS Lambda reserved concurrency 설정 경험",
    ["AWS Lambda 함수의 프로비저닝된 동시성을 10으로 설정했습니다."],
    "AWS Lambda 함수가 동시에 최대 10건까지만 처리하도록 한도를 설정했습니다."],
  ["시간 기준 가격 조인과 전역 최신 가격 조인을 구별한다",
    "PostgreSQL 주문 시점의 유효 가격을 가져오는 조인 구현 경험",
    ["PostgreSQL에서 상품별 최신 가격 한 건을 주문에 조인해 구현했습니다."],
    "PostgreSQL에서 주문 시각을 유효 시작일과 종료일 사이로 제한하는 가격 조인을 구현했습니다."],
  ["준비 상태는 사활 확인과 별도의 DB 진단을 구별한다",
    "Kubernetes readiness probe에 PostgreSQL 연결 상태를 반영한 경험",
    ["Kubernetes liveness probe를 설정하고 PostgreSQL 연결 상태 진단을 구현했습니다.",
      "Kubernetes readiness probe는 HTTP 응답을 확인하고 PostgreSQL 연결은 별도 진단으로 설정했습니다."],
    "Kubernetes readiness probe가 PostgreSQL 연결 실패 시 503을 반환하도록 설정했습니다."],
  ["관리 코드에서 DLL을 호출한 행동과 일반적인 네이티브 작업을 구별한다",
    "C# P/Invoke로 네이티브 DLL 호출 구현 경험",
    ["C#에서 기존 관리형 SDK 래퍼의 메서드를 호출하는 앱을 구현했습니다."],
    "C#에 DllImport로 네이티브 DLL 함수의 시그니처를 선언해 호출하도록 구현했습니다."],
];

for (const [name, jd, insufficient, sufficient] of cases) {
  test(name, () => {
    const { requirements } = parseJobDescription(`필수\n${jd}`);
    for (const [text, expected] of [...insufficient.map(text => [text, "weak"]), [sufficient, "covered"]]) {
      const workspace = createWorkspace({ company: "예시 회사", role: "개발" });
      const fact = addFact(workspace, { text, source: "작업 기록" });
      confirmFact(workspace, fact.id);
      const [match] = matchRequirements(workspace, requirements);
      assert.equal(match.status, expected, text);
    }
  });
}
