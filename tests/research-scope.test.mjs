import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { matchRequirements, parseJobDescription } from "../frontend/research.js";
import { addFact, confirmFact, createWorkspace } from "../frontend/workspace.js";

const cases = [
  ["같은 운영체제의 다른 프로그램을 작성한 기록은 지정된 기술의 증거가 아니다",
    "Linux에서 eBPF 프로그램을 직접 작성한 경험",
    ["Linux에서 Python 프로그램을 작성했습니다.", "Linux에서 eBPF 프로그램을 작성해야 한다고 제안했습니다."],
    "Linux에서 패킷 수를 세는 eBPF 프로그램을 작성했습니다."],
  ["기존 산출물 실행과 설명서 작성은 산출물 자체를 작성한 근거가 아니다",
    "Linux 환경에서 동기화 프로그램을 직접 작성한 경험",
    ["Linux에서 기존 동기화 프로그램을 실행했습니다.", "Linux 동기화 프로그램에 대한 설치 설명서를 작성했습니다."],
    "Linux에서 동기화 프로그램을 작성했습니다."],
  ["규칙 작성과 다른 운영 작업을 구분한다",
    "Grafana 경고 규칙을 직접 작성해 본 분",
    ["Grafana 경고 수를 조회했습니다.", "Grafana 기존 경고 규칙의 결과를 보고서로 작성했습니다.",
      "Grafana 로그 변환 규칙을 작성했습니다."],
    "Grafana에서 서버 부하 경고 규칙을 작성했습니다."],
  ["자동 보정은 같은 대상의 자동 처리 동작을 확인한다",
    "OpenCV에서 이미지의 밝기를 자동 보정해 본 경험",
    ["OpenCV로 이미지 밝기를 수동으로 보정했습니다.", "OpenCV로 색상 대비를 자동 보정했습니다.",
      "OpenCV로 사진 밝기를 자동 보정하는 도구를 실행했습니다."],
    "OpenCV에서 사진 밝기를 자동으로 보정했습니다."],
  ["수혜 조직과 수행 주체를 구분하고 도구의 동의어를 인식한다",
    "Rust로 명령줄 도구를 개발한 경험",
    ["다른 팀이 Rust로 명령줄 도구를 개발했습니다.", "Rust의 기존 CLI를 실행했습니다."],
    "Rust로 여러 팀의 기록을 합치는 CLI를 만들었습니다."],
  ["조직 소속을 표시한 직접 구현과 조직에 귀속된 업무를 구분한다",
    "Java로 환불 API 개발",
    ["다른 팀에서 Java로 환불 API를 구현했습니다.", "조직팀이 Java로 환불 API를 구현했습니다."],
    "결제팀에서 Java로 환불 API를 구현했습니다."],
  ["수행한 언어와 작성 서술어 사이에 도구가 있어도 모듈 구현 근거를 찾는다",
    "C++로 파일 수집 모듈 개발",
    ["파일 수집 모듈의 설계서를 C++로 작성했습니다.", "파일 수집 모듈을 C++로 작성할 예정입니다."],
    "파일 수집 모듈을 C++로 작성했습니다."],
  ["도구명 뒤의 조사와 서버 입력 검증 동작을 함께 확인한다",
    "SvelteKit의 서버 측 입력 검증 구현",
    ["SvelteKit으로 브라우저에서만 입력값 검사를 구현했습니다.", "SvelteKit 서버에서 목록 API를 구현했습니다."],
    "SvelteKit 서버에서 아이디 형식을 검사하는 검증 코드를 구현했습니다."],
  ["문제의 부정 표현은 뒤따르는 완료된 개선 작업과 구분한다",
    "Elasticsearch 검색 품질 개선",
    ["Elasticsearch에서 검색되지 않는 문제를 확인했습니다.", "Elasticsearch 검색 정확도를 개선하기 위해 분석기를 교체할 계획입니다."],
    "Elasticsearch에서 이름이 검색되지 않는 문제를 해결하기 위해 분석기에 동의어를 추가했습니다."],
  ["요청 추적은 도구 도입과 서로 다른 서비스 간 추적을 구분한다",
    "OpenTelemetry를 이용해 여러 서비스 간 요청을 추적해 본 경험",
    ["OpenTelemetry를 도입했습니다. 다른 서비스에서 요청 건수를 집계했습니다.",
      "OpenTelemetry를 적용했습니다. 동료가 여러 서비스의 요청을 동일한 trace ID로 추적했습니다."],
    "OpenTelemetry를 도입했습니다. 여러 서비스의 요청을 동일한 trace ID로 추적했습니다."],
  ["같은 사실에서 도입한 저장소의 스키마 설계 근거를 확인한다",
    "ClickHouse 테이블 설계 경험",
    ["ClickHouse를 사용했습니다. 별도의 서비스에서 테이블을 설계했습니다.",
      "ClickHouse를 사용했습니다. Snowflake에서 테이블을 설계했습니다.",
      "ClickHouse를 사용했습니다. PostgreSQL 테이블을 설계했습니다."],
    "기록 보관에 ClickHouse를 사용했습니다. 로그 테이블의 파티션 키를 설계했습니다."],
  ["서버의 다운로드 응답을 나누어 보내는 구현은 일반 파일 전송과 구별한다",
    "FastAPI 스트리밍 응답 구현",
    ["FastAPI로 다운로드 API를 개발했습니다. 전체 파일을 한번에 전송했습니다.",
      "FastAPI로 목록 API를 개발했습니다. 별도 서버에서 StreamingResponse로 파일을 분할 전송했습니다."],
    "FastAPI로 다운로드 API를 구현했습니다. StreamingResponse로 파일을 나눠 전송했습니다."],
  ["분석 지표를 계산한 기록과 파일을 읽기만 한 기록을 구별한다",
    "DuckDB로 여러 CSV 파일을 한 번에 분석한 경험",
    ["DuckDB로 여러 CSV 파일을 함께 읽고 파일명만 조회했습니다.",
      "DuckDB로 여러 Parquet 파일을 함께 읽고 고객별 이탈률을 계산했습니다.",
      "DuckDB로 한 CSV 파일을 읽고 고객별 이탈률을 산출했습니다."],
    "여러 CSV 파일을 DuckDB로 함께 읽고 고객별 이탈률을 계산했습니다."],
  ["데이터 쏠림 진단과 분산 처리를 통한 실제 완화를 구분한다",
    "Spark에서 데이터 쏠림 문제를 해결한 경험",
    ["Spark에서 특정 키로 데이터가 몰리는 현상을 발견했습니다.",
      "Spark에서 한 파티션에 데이터가 몰리는 현상을 발견했습니다. 키 분산을 검토 중입니다."],
    "Spark에서 한 파티션에 데이터가 몰리는 현상을 발견했습니다. 키를 분산해 처리 시간을 줄였습니다."],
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

test("이전 보류 60건을 회귀 검사하고 증거가 부족한 요건을 충족 처리하지 않는다", () => {
  const fixture = JSON.parse(readFileSync(new URL("./fixtures/matching-reserved-2026-12-13.json", import.meta.url), "utf8"));
  assert.equal(fixture.cases.length, 60);
  let detected = 0;
  for (const row of fixture.cases) {
    const workspace = createWorkspace({ company: "회귀 평가", role: "개발" });
    for (const text of row.facts) confirmFact(workspace, addFact(workspace, { text, source: "작업 기록" }).id);
    const [result] = matchRequirements(workspace, parseJobDescription(`필수\n${row.jd}`).requirements);
    if (row.expected === "covered") detected += Number(result.status === "covered");
    else assert.notEqual(result.status, "covered", row.id);
  }
  assert.ok(detected >= 15, `충족 탐지 ${detected}/20`);
});
