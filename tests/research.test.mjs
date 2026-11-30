import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseJobDescription, termsIn, matchRequirements, prioritizedActions, portfolioCandidates, researchContext, emptyResearch } from "../frontend/research.js";
import { createWorkspace, addFact, confirmFact, addQuestion, saveRevision, approveRevision, setResearch, backupWorkspace, restoreWorkspace } from "../frontend/workspace.js";

const project = () => createWorkspace({ company: "예시회사", role: "SW 개발" });

test("새 독립 공고 평가의 충족 탐지와 오탐 상한을 유지한다", () => {
  const benchmark = fileURLToPath(new URL("../scripts/benchmark-matching.mjs", import.meta.url));
  for (const [name, minimum] of [["precision", 12], ["confirmation", 10]]) {
    const fixture = fileURLToPath(new URL(`./fixtures/matching-independent-${name}-2026-11-30.json`, import.meta.url));
    const report = JSON.parse(execFileSync(process.execPath, [benchmark, "--fixture", fixture], { encoding: "utf8" }));
    assert.equal(report.cases, 60);
    assert.equal(report.perClass.covered.support, 20);
    assert.equal(report.unsupportedFalselyCovered.denominator, 40);
    assert.ok(report.confusionMatrix.values.covered.covered >= minimum, `${name}: 충족 요건을 최소 ${minimum}건 찾아야 합니다.`);
    assert.ok(report.unsupportedFalselyCovered.numerator <= 1, `${name}: 근거 부족 요건의 오탐은 최대 1건입니다.`);
  }
});

test("한국어 공고 조건, 문항 제한과 코드포인트 원문을 보존하고 중복을 제거한다", () => {
  const jd = "😀 채용 안내\n자격요건\n- C++20 개발 경험\n- C++20 개발 경험\n우대사항\n- WPF 및 C# 경험\n지원 문항\n1. 지원 동기를 설명하세요. (공백 제외 1,000자, 3000바이트, 5줄 이내)\n2. 역할을 기술하세요. (2000 bytes)";
  const parsed = parseJobDescription(jd);
  assert.equal(parsed.requirements.length, 2);
  assert.equal(parsed.requirements[1].priority, "preferred");
  assert.deepEqual(parsed.requirements[0].terms, ["C++"]);
  assert.equal(parsed.questions.length, 2);
  assert.equal(parsed.questions[0].limit, 1000);
  assert.equal(parsed.questions[0].rule.maxBytes, 3000);
  assert.equal(parsed.questions[0].rule.maxLines, 5);
  assert.equal(parsed.questions[0].rule.includeSpaces, false);
  assert.equal(parsed.questions[1].inferredCharLimit, true);
  for (const row of [...parsed.requirements, ...parsed.questions]) assert.equal([...jd].slice(row.span.start, row.span.end).join(""), row.span.quote);
});

test("기술어 동의어는 구분하되 유사 부분 문자열을 기술로 오인하지 않는다", () => {
  assert.deepEqual(termsIn("cpp C++20 csharp C# WPF Windows Presentation Foundation"), ["C++", "C#", "WPF"]);
  assert.deepEqual(termsIn("acpp compiler scsharp helpfulreact"), []);
});

test("고정 기술어 평가에서 언급 20건을 유지하고 동음이의어 12건을 제외한다", () => {
  const cases = JSON.parse(readFileSync(new URL("./fixtures/keyword-reference.json", import.meta.url), "utf8")).cases;
  const failures = cases.filter(row => termsIn(row.text).includes(row.term) !== row.present);
  assert.deepEqual(failures.map(row => row.id), []);
});

test("기술어 표기와 별칭을 늘리고 유사 기술과 영상 확장자를 구분한다", () => {
  for (const [term, canonical, alias, unrelated] of [
    ["Redis", "Redis", "레디스", "Rediscover"],
    ["PostgreSQL", "PostgreSQL", "포스트그레SQL", "SQL Server"],
    ["Docker", "Docker", "도커", "Dockerless"],
    ["Spring", "Spring Framework", "스프링 프레임워크", "spring semester"],
    ["Spring Boot", "Spring Boot", "스프링 부트", "Spring Batch"],
    ["Kafka", "Apache Kafka", "카프카", "Kafkastore"],
    ["FastAPI", "FastAPI", "패스트 API", "a fast API response"],
    ["LLM", "LLM", "대규모 언어 모델", "LLMonitor"],
    ["RAG", "RAG", "검색 증강 생성", "a rag cloth"],
    ["TypeScript", "TypeScript", "src/main.ts의 타입 정의", "동영상 segment.ts 자르기"],
    ["SQL", "SQL", "구조화 질의 언어", "MongoDB 문서형 데이터베이스"],
  ]) {
    assert.ok(termsIn(canonical).includes(term), canonical);
    assert.ok(termsIn(alias).includes(term), alias);
    assert.ok(!termsIn(unrelated).includes(term), unrelated);
  }
});

test("공고 글머리표의 이어진 조건은 문항·우대·정확한 출처와 함께 보존한다", () => {
  const jd = "😀 공고\r\n필수\r\n- PostgreSQL 인덱스 튜닝 경험\r\n  2년 이상\r\n우대사항\r\n- Redis 경험\r\n지원 문항\r\n1. 역할을 기술하세요. (500자)";
  const parsed = parseJobDescription(jd);
  assert.deepEqual(parsed.requirements.map(row => [row.text, row.priority]), [["PostgreSQL 인덱스 튜닝 경험\n2년 이상", "required"], ["Redis 경험", "preferred"]]);
  assert.equal(parsed.questions[0].limit, 500);
  for (const row of parsed.requirements) assert.equal([...jd].slice(row.span.start, row.span.end).join(""), row.span.quote);
  const ws = project();
  setResearch(ws, { ...emptyResearch(), jdText: jd });
  assert.deepEqual(researchContext(ws).requirements, parsed.requirements.map(row => row.text));
});

test("검증된 명사형 수행은 인용하고 계획·타인·부정·미확인 구절은 추천하지 않는다", () => {
  const ws = project();
  const rows = [
    ["😀 주문 API의 PostgreSQL 인덱스 튜닝으로 지연 감소", true],
    ["지연 감소를 위한 PostgreSQL 인덱스 튜닝 예정", true],
    ["동료가 PostgreSQL 인덱스 튜닝으로 지연 감소", true],
    ["PostgreSQL 인덱스 튜닝을 하지 않았습니다", true],
    ["PostgreSQL 인덱스 튜닝 완료", false],
    ["React 전환을 위한 신규 모듈 개발 계획", true],
  ];
  const facts = rows.map(([text, verified]) => {
    const fact = addFact(ws, { text, source: "작업 기록" });
    return verified ? confirmFact(ws, fact.id) : fact;
  });
  const jd = parseJobDescription("필수\nPostgreSQL 인덱스 튜닝 경험\nReact 개발 경험");
  const [postgres, react] = matchRequirements(ws, jd.requirements);
  assert.deepEqual([postgres.status, react.status], ["covered", "weak"]);
  assert.deepEqual(postgres.recommended.map(row => row.factId), [facts[0].id]);
  assert.equal(postgres.matches.length, 5);
  assert.deepEqual(react.recommended, []);
  for (const match of postgres.matches) {
    const fact = facts.find(row => row.id === match.factId);
    assert.equal([...fact.text].slice(match.span.start, match.span.end).join(""), match.span.quote);
  }
});

test("같이 사용하는 조건과 기술별 경험을 구분하고 대안 요건을 처리한다", () => {
  const ws = project();
  for (const text of ["React로 UI를 개발했습니다.", "TypeScript로 서버 도구를 개발했습니다."]) {
    confirmFact(ws, addFact(ws, { text, source: "작업 기록" }).id);
  }
  const jd = parseJobDescription("필수\nReact와 TypeScript로 UI를 개발한 경험\nReact 및 TypeScript 개발 경험\nReact 또는 Vue로 UI를 개발한 경험");
  const rows = matchRequirements(ws, jd.requirements);
  assert.deepEqual(rows.map(row => row.status), ["weak", "covered", "covered"]);
  assert.equal(rows[0].recommended.length, 1);
});

test("사용 대상을 명시한 결합 요건은 기술별 개발 기록을 합쳐 충족하지 않는다", () => {
  const ws = project();
  for (const text of ["React로 견적 입력 화면을 개발했습니다.", "TypeScript로 내부 배치 도구를 개발했습니다."]) {
    confirmFact(ws, addFact(ws, { text, source: "작업 기록" }).id);
  }
  const jd = parseJobDescription("필수\nReact와 TypeScript를 사용해 UI를 개발한 경험");
  assert.equal(matchRequirements(ws, jd.requirements)[0].status, "weak");
  const fact = addFact(ws, { text: "React와 TypeScript를 함께 사용해 견적 화면을 개발했습니다.", source: "구현 기록" });
  confirmFact(ws, fact.id);
  assert.equal(matchRequirements(ws, jd.requirements)[0].status, "covered");
});

test("기술별 개발 요건은 한쪽의 개발과 다른 쪽의 테스트만으로 충족하지 않는다", () => {
  const ws = project();
  for (const text of ["WPF로 공정 상태 화면을 개발했습니다.", "C# 모듈의 회귀 테스트를 수행했습니다."]) {
    confirmFact(ws, addFact(ws, { text, source: "작업 기록" }).id);
  }
  const jd = parseJobDescription("필수\nWPF 및 C# 개발 경험");
  assert.equal(matchRequirements(ws, jd.requirements)[0].status, "weak");
  confirmFact(ws, addFact(ws, { text: "C#으로 제어 명령 모듈을 구현했습니다.", source: "구현 기록" }).id);
  assert.equal(matchRequirements(ws, jd.requirements)[0].status, "covered");
});

test("완료로 언급된 타인 수행·운영 문서·가능성 평가를 본인 운영으로 세지 않는다", () => {
  const req = parseJobDescription("필수\nKubernetes 운영 경험").requirements;
  for (const [text, expected] of [
    ["인프라 담당자가 Kubernetes를 운영했고 저는 온보딩 위키를 작성했습니다.", "weak"],
    ["Kubernetes 운영 절차를 팀 문서로 정리했습니다.", "weak"],
    ["Kubernetes 워크로드를 운영할 수 있다고 판단했습니다.", "weak"],
    ["Kubernetes에서 알람을 설정하고 서비스 워크로드를 운영했습니다.", "covered"],
  ]) {
    const ws = project();
    confirmFact(ws, addFact(ws, { text, source: "운영 기록" }).id);
    assert.equal(matchRequirements(ws, req)[0].status, expected, text);
  }
});

test("서비스의 사용 대상과 수동 작업 여부를 확인한다", () => {
  for (const [jd, partial, full] of [
    ["Redis 세션 저장소 운영 경험", "Redis로 상품 목록 캐시를 운영했습니다.",
      "Redis를 고객 로그인 세션 저장소로 운영했습니다."],
    ["Docker 이미지 빌드와 배포 자동화 경험", "Docker 이미지를 빌드하고 운영 서버에 수동 배포했습니다.",
      "Docker 이미지를 빌드하고 CI에서 배포를 자동화했습니다."],
  ]) {
    const req = parseJobDescription("필수\n" + jd).requirements;
    for (const [text, expected] of [[partial, "weak"], [full, "covered"]]) {
      const ws = project();
      confirmFact(ws, addFact(ws, { text, source: "작업 기록" }).id);
      assert.equal(matchRequirements(ws, req)[0].status, expected, text);
    }
  }
});

test("서비스나 지표의 구현을 일반적인 화면·조회·전송과 구분한다", () => {
  for (const [jd, partial, full] of [
    ["React 모달을 닫은 뒤 트리거 버튼으로 포커스를 복원하는 기능 개발 경험",
      "React 편집 모달을 구현하고 검증했습니다.",
      "React 다이얼로그를 닫을 때 열기 버튼으로 포커스를 돌려주는 기능을 구현했습니다."],
    ["SQL로 가입 코호트의 재방문율 산출 경험",
      "SQL 방문 조회로 원시 행을 추출했습니다.",
      "SQL에서 가입 주차를 코호트로 묶고 주차별 재방문율을 계산했습니다."],
    ["FastAPI SSE로 진행 상태를 스트리밍한 경험",
      "FastAPI 상태 확인 API에서 JSON 응답을 구현했습니다. SSE는 도입하지 않았습니다.",
      "FastAPI 서버 전송 이벤트로 빌드 상태를 스트리밍하도록 구현했습니다."],
    ["C# WPF 화면 개발 경험",
      "C# WPF 화면은 외주 업체에서 구현했다. 저는 해당 WPF 화면을 테스트했습니다.",
      "C#으로 WPF 화면의 경보 목록 코드를 작성했습니다."],
  ]) {
    const req = parseJobDescription("필수\n" + jd).requirements;
    for (const [text, expected] of [[partial, "weak"], [full, "covered"]]) {
      const ws = project();
      confirmFact(ws, addFact(ws, { text, source: "작업 기록" }).id);
      assert.equal(matchRequirements(ws, req)[0].status, expected, text);
    }
  }
});

test("클라이언트 기술 목록의 쉼표와 한 절에 이어진 처리 방법을 보존한다", () => {
  for (const [jd, text] of [
    ["C#/.NET 환경에서 WPF 화면 개발한 경험",
      "검사팀이 쓰는 클라이언트에서 C#과 .NET 8, WPF로 설비 화면을 직접 구현했습니다."],
    ["Kafka 데이터 소비 시 중복 처리 방지 경험",
      "Kafka 소비자에서 배송 ID를 처리 키로 저장하고, 같은 ID가 재전달되면 알림을 다시 보내지 않도록 분기했습니다."],
  ]) {
    const ws = project();
    confirmFact(ws, addFact(ws, { text, source: "구현 기록" }).id);
    const [row] = matchRequirements(ws, parseJobDescription("필수\n" + jd).requirements);
    assert.equal(row.status, "covered", text);
  }
});

test("운영 롤링 업데이트와 HTTP 이벤트 응답을 직접 서술한 사례는 충족으로 유지한다", () => {
  for (const [jd, facts] of [
    ["Docker로 패키징한 서비스를 운영 Kubernetes에서 롤링 업데이트한 경험",
      ["알림 작업용 Docker 이미지를 빌드했다.", "동일한 이미지를 운영 Kubernetes의 Deployment에 적용해 파드를 순차 교체했다."]],
    ["FastAPI SSE로 작업 이벤트를 전송하는 엔드포인트 구현 경험",
      ["FastAPI로 GET /sync/{id}/events를 만들었다. 상태가 바뀔 때 text/event-stream 응답으로 이벤트를 보냈다."]],
  ]) {
    const ws = project();
    for (const text of facts) confirmFact(ws, addFact(ws, { text, source: "구현 기록" }).id);
    assert.equal(matchRequirements(ws, parseJobDescription("필수\n" + jd).requirements)[0].status, "covered", jd);
  }
});

test("집계는 조회와 구별하고 업로드와 함수는 실행 연결을 확인한다", () => {
  for (const [jd, partial, full] of [
    ["SQL로 주간 배송 건수를 집계한 경험",
      ["SQL로 배송 원시 목록을 조회했습니다.", "주간 배송 집계는 스프레드시트에서 계산했습니다."],
      ["SQL로 배송 데이터를 주별 GROUP BY로 묶고 COUNT로 배송 건수를 집계했습니다."]],
    ["AWS S3 업로드 이벤트에서 Lambda로 미리보기 생성 연동 경험",
      ["AWS S3에 원본 이미지 업로드를 구현했습니다.", "주기적으로 실행하는 Lambda 미리보기 생성 함수를 작성했습니다."],
      ["AWS S3 업로드 이벤트 알림에서 Lambda를 호출해 미리보기 파일을 생성하는 흐름을 구현했습니다."]],
  ]) {
    const req = parseJobDescription("필수\n" + jd).requirements;
    for (const [facts, expected] of [[partial, "weak"], [full, "covered"]]) {
      const ws = project();
      for (const text of facts) confirmFact(ws, addFact(ws, { text, source: "구현 기록" }).id);
      assert.equal(matchRequirements(ws, req)[0].status, expected, jd);
    }
  }
});

test("대안 하나를 만족해도 경험과 경험을 나눈 별도 요건은 유지한다", () => {
  const req = parseJobDescription("필수\nReact 또는 Vue로 화면을 구현한 경험과 TypeScript 사용 경험").requirements;
  const ws = project();
  confirmFact(ws, addFact(ws, { text: "React로 상품 상세 화면을 구현했습니다.", source: "구현 기록" }).id);
  assert.equal(matchRequirements(ws, req)[0].status, "weak");
  confirmFact(ws, addFact(ws, { text: "TypeScript로 폼 규칙을 작성했습니다.", source: "구현 기록" }).id);
  assert.equal(matchRequirements(ws, req)[0].status, "covered");
});

test("지원하지 않는 세부 방식은 일반 개발 경험으로 충족시키지 않는다", () => {
  const ws = project();
  confirmFact(ws, addFact(ws, { text: "Java 상품 카탈로그 API를 개발했습니다.", source: "구현 기록" }).id);
  const req = parseJobDescription("필수\nJava로 토너먼트 잠금 방식의 동시 접근을 구현한 경험").requirements;
  const [row] = matchRequirements(ws, req);
  assert.equal(row.status, "weak");
  assert.equal(row.conditionReview, true);
});

test("동일 사실 안에서 명시적으로 가리킨 핸들러에 후속 행동을 연결한다", () => {
  const req = parseJobDescription("필수\nFastAPI WebSocket 종료 시 세션 정리 구현 경험").requirements;
  const first = "FastAPI WebSocket에서 들어온 연결을 관리하는 핸들러를 만들었습니다.";
  const second = "해당 핸들러에서 연결이 끊기면 사용자 세션을 명단에서 제거하도록 수정했습니다.";
  for (const [facts, expected] of [[[first + " " + second], "covered"], [[first, second], "weak"]]) {
    const ws = project();
    for (const text of facts) confirmFact(ws, addFact(ws, { text, source: "구현 기록" }).id);
    assert.equal(matchRequirements(ws, req)[0].status, expected);
  }
});

test("계획된 세부 범위를 완료로 바꾸지 않고 다른 대안의 실제 근거는 유지한다", () => {
  const ws = project();
  for (const text of ["React에서 상품 목록 UI를 개발했습니다.", "React에서 배송지 필터링은 후속 버전에 도입할 계획입니다."]) {
    confirmFact(ws, addFact(ws, { text, source: "구현 기록" }).id);
  }
  const req = parseJobDescription("필수\nReact로 배송지 필터링 화면을 구현한 경험 또는 Vue 화면 개발 경험").requirements;
  const [initial] = matchRequirements(ws, req);
  assert.equal(initial.status, "weak");
  assert.match(initial.reason, /필터링/);
  confirmFact(ws, addFact(ws, { text: "Vue로 주문 상세 화면을 개발했습니다.", source: "구현 기록" }).id);
  assert.equal(matchRequirements(ws, req)[0].status, "covered");
});

test("완료 시점, UI 활성 조건과 검증 시나리오를 실제 작업과 대조한다", () => {
  for (const [jd, partial, full] of [
    ["React 낙관적 업데이트와 실패 처리 시 롤백 구현 경험",
      "React에서 저장 성공 응답을 받은 후에만 목록을 삭제하도록 구현했습니다.",
      "React 목록은 응답 전에 갱신하는 낙관적 업데이트를 구현했고 실패 시 이전 값으로 롤백하도록 했습니다."],
    ["WPF MVVM 저장 명령을 입력 검증 결과에 따라 활성화한 경험",
      "MVVM 방식으로 조회용 WPF 뷰모델을 만들고 버튼 클릭 후에 입력값을 확인했습니다.",
      "WPF MVVM 저장 버튼에서 CanExecute로 유효성 검사 결과에 따라 명령을 활성화하도록 구현했습니다."],
    ["PostgreSQL Row-Level Security로 조직별 행 조회 제한을 적용한 경험",
      "PostgreSQL에서 애플리케이션 쿼리의 WHERE 조건으로 부서 조회를 제한했습니다.",
      "PostgreSQL 행 수준 보안 정책으로 부서가 같은 행만 조회하도록 설정했습니다."],
    ["Java JUnit으로 타임아웃 뒤의 상태 전이를 검증한 경험",
      "Java JUnit에서 정상 응답 뒤 상태가 완료로 바뀌는지 테스트했습니다.",
      "Java JUnit에서 타임아웃을 발생시키고 상태가 보류로 전이되는지 검증했습니다."],
  ]) {
    const req = parseJobDescription("필수\n" + jd).requirements;
    for (const [text, expected] of [[partial, "weak"], [full, "covered"]]) {
      const ws = project();
      confirmFact(ws, addFact(ws, { text, source: "구현 기록" }).id);
      assert.equal(matchRequirements(ws, req)[0].status, expected, jd);
    }
  }
});

test("자동 트리거, 누락 검증, 세션 저장, 역할 제어와 스키마 호환성을 구분한다", () => {
  const cases = [
    ["GitHub Actions 푸시마다 테스트를 실행한 경험",
      "GitHub Actions에서 워크플로를 수동 실행하도록 구성했습니다.",
      "GitHub Actions에 on: push를 추가해 푸시마다 테스트를 실행했습니다."],
    ["Python으로 JSON의 필수 필드 누락을 검증한 경험",
      "Python JSON 파일의 필드명을 출력하는 코드를 작성했습니다.",
      "Python으로 필수 필드가 누락되면 오류를 반환하는 검증 로직을 구현했습니다."],
    ["Redis 세션 스토어와 만료 시간을 설정한 경험",
      "Redis 상품 API 응답 캐시의 만료 시간을 설정했습니다.",
      "Redis 세션 스토어를 구성하고 로그인 세션에 TTL을 설정했습니다."],
    ["FastAPI에서 JWT를 검증하고 역할에 따라 관리 API 접근을 제어한 경험",
      "FastAPI에서 JWT 토큰 검증을 구현했습니다.",
      "FastAPI에서 JWT 토큰 검증을 하고 역할 권한을 검사해 관리 API 접근을 제어하도록 구현했습니다."],
    ["GraphQL 스키마 변경을 CI에서 검사해 기존 클라이언트와의 호환성을 보장한 경험",
      "GraphQL 스키마의 문법을 검사하는 CI 단계를 추가했습니다.",
      "GraphQL CI에서 이전 스키마와 비교해 호환성이 깨지는 변경을 차단했습니다."],
  ];
  for (const [jd, partial, full] of cases) {
    const req = parseJobDescription("필수\n" + jd).requirements;
    for (const [text, expected] of [[partial, "weak"], [full, "covered"]]) {
      const ws = project();
      confirmFact(ws, addFact(ws, { text, source: "구현 기록" }).id);
      assert.equal(matchRequirements(ws, req)[0].status, expected, jd);
    }
  }
});

test("완료된 테스트는 개발 수행과 구별하고 기술 목록은 주변 개발 행동에 붙이지 않는다", () => {
  const ws = project();
  for (const text of ["React 컴포넌트 회귀 테스트를 수행했습니다.", "Vue는 관심 기술로 언급했고 TypeScript 화면을 구현했습니다."]) {
    confirmFact(ws, addFact(ws, { text, source: "작업 기록" }).id);
  }
  const jd = parseJobDescription("필수\nReact 개발 경험\nReact 테스트 경험\nVue 개발 경험");
  const rows = matchRequirements(ws, jd.requirements);
  assert.deepEqual(rows.map(row => row.status), ["weak", "covered", "weak"]);
  assert.deepEqual(rows.map(row => row.recommended.length), [0, 1, 0]);
});

test("함께 쓰는 기술의 근거는 명시된 동일 작업을 연결하고 공통 출처만으로 합치지 않는다", () => {
  const wsp = project();
  const ws = project();
  for (const [workspace, texts] of [
    [wsp, ["주문 요약 서비스에 React UI를 개발했습니다.", "주문 요약 서비스에 TypeScript 코드를 구현했습니다."]],
    [ws, ["주문 요약 서비스에 React UI를 개발했습니다.", "배송 추적 서비스에 TypeScript 코드를 구현했습니다."]],
  ]) {
    for (const text of texts) confirmFact(workspace, addFact(workspace, { text, source: "공통 경험 보고서" }).id);
  }
  const jd = parseJobDescription("필수\nReact와 TypeScript로 UI를 개발한 경험");
  assert.equal(matchRequirements(wsp, jd.requirements)[0].status, "covered");
  assert.equal(matchRequirements(ws, jd.requirements)[0].status, "weak");
});

test("확장된 기술의 버전 범위는 기술 언급과 별도로 본다", () => {
  const ws = project();
  confirmFact(ws, addFact(ws, { text: "Redis 6 캐시를 설정했습니다. PostgreSQL 13에서 조회 인덱스를 구현했습니다.", source: "작업 기록" }).id);
  const jd = parseJobDescription("필수\nRedis 7 이상 경험\nPostgreSQL v16+ 경험");
  assert.deepEqual(matchRequirements(ws, jd.requirements).map(row => [row.status, row.conditionReview]), [["weak", true], ["weak", true]]);
});

test("조인, 프로파일링, 지연 측정과 컨테이너 빌드·배포의 원문 근거를 각각 확인한다", () => {
  const jd = parseJobDescription("필수\nSQL JOIN 쿼리 작성 경험\nFastAPI 프로파일링과 응답 지연 측정 경험\nDocker 이미지 빌드·배포 경험");
  const examples = [
    ["SQL로 단일 테이블 조회를 실행했습니다.", "SQL JOIN 쿼리 작성 안내서를 확인했습니다.", "SQL로 주문과 주소를 LEFT JOIN하는 조회 쿼리를 작성했습니다."],
    ["FastAPI로 상품 조회 API를 구현했습니다.", "FastAPI 프로파일러 설명서를 확인하고 테스트 요청의 응답 지연을 측정했습니다.", "FastAPI 요청을 py-spy로 프로파일링하고 p95 응답 지연을 175ms로 측정했습니다."],
    ["Docker 이미지를 빌드했습니다.", "Docker로 빌드·배포 절차를 설명하는 문서를 작성했습니다.", "Docker 이미지를 빌드하고 테스트 환경에 배포했습니다."],
  ];
  for (const [index, [partial, documentOnly, full]] of examples.entries()) {
    for (const [text, expected] of [[partial, "weak"], [documentOnly, "weak"], [full, "covered"]]) {
      const ws = project();
      confirmFact(ws, addFact(ws, { text, source: "작업 기록" }).id);
      const [row] = matchRequirements(ws, [jd.requirements[index]]);
      assert.equal(row.status, expected, text);
    }
  }
});

test("구현 문서를 확인하거나 기술을 검토한 기록은 구현 근거가 될 수 없다", () => {
  const ws = project();
  confirmFact(ws, addFact(ws, { text: "Redis 캐시 구현 문서를 확인하고 적용 방안을 검토했습니다.", source: "작업 기록" }).id);
  const [row] = matchRequirements(ws, parseJobDescription("필수\nRedis 캐시 구현 경험").requirements);
  assert.equal(row.status, "weak");
  assert.deepEqual(row.recommended, []);
});

test("함께 요구한 행동은 각각 확인하고 부정·계획·수동 수행으로 대체하지 않는다", () => {
  const cases = [
    ["Kafka 메시지 순서 보장 및 중복 방지 경험", "Kafka 파티션에서 메시지 순서를 보장했습니다. 중복 방지를 적용하지 않았습니다.",
      "Kafka 이벤트에 주문 키를 적용해 메시지 순서를 유지하고 멱등성 키로 중복 처리를 막았습니다."],
    ["GitHub Actions 의존성 취약점 검사 자동화 경험", "GitHub Actions에서 테스트를 자동화하고 의존성 취약점 검사는 수동으로 실행했습니다.",
      "GitHub Actions 워크플로에서 의존성 취약점 스캔을 자동화했습니다."],
    ["JWT 서명과 만료를 모두 검증한 경험", "JWT 서명을 검증했지만 토큰 만료는 확인하지 않았습니다.",
      "JWT의 서명과 만료를 모두 검증했습니다."],
    ["OAuth 2.0 로그인과 토큰 갱신 구현 경험", "OAuth 2.0 로그인 흐름을 구현했습니다. 토큰 갱신은 추후 작업으로 계획했습니다.",
      "OAuth 2.0 로그인 흐름을 구현하고 refresh token으로 액세스 토큰을 갱신했습니다."],
  ];
  for (const [jd, partial, full] of cases) {
    const requirement = parseJobDescription("필수\n" + jd).requirements;
    for (const [text, expected] of [[partial, "weak"], [full, "covered"]]) {
      const ws = project();
      confirmFact(ws, addFact(ws, { text, source: "작업 기록" }).id);
      assert.equal(matchRequirements(ws, requirement)[0].status, expected, text);
    }
  }
});

test("대안 요건은 각자의 범위와 버전을 확인하고 공통 서술어는 두 대안에 적용한다", () => {
  const ws = project();
  confirmFact(ws, addFact(ws, { text: "Redis 캐시를 적용했습니다. Docker 이미지를 빌드했습니다.", source: "작업 기록" }).id);
  const jd = parseJobDescription("필수\nRedis 캐시 적용 또는 Kafka 메시지 순서 보장\nRedis 7 이상 또는 Docker 이미지 빌드 경험\nRedis 또는 Memcached로 캐시 구현 경험");
  assert.deepEqual(matchRequirements(ws, jd.requirements).map(row => row.status), ["covered", "covered", "weak"]);
  confirmFact(ws, addFact(ws, { text: "Memcached 상품 상세 캐시를 구현했습니다.", source: "작업 기록" }).id);
  assert.equal(matchRequirements(ws, jd.requirements)[2].status, "covered");
});

test("권한 검사, 배치 재처리와 드라이버 구현은 인접 작업과 구별한다", () => {
  const cases = [
    ["OAuth 2.0 역할별 권한 검사 구현 경험", "OAuth 2.0 로그인과 액세스 토큰 발급을 구현했습니다.",
      "OAuth 2.0 스코프를 확인해 API 역할별 권한을 검사하는 미들웨어를 구현했습니다."],
    ["Spring Batch로 실패 레코드 재처리를 구현한 경험", "Spring Batch로 월간 집계 배치를 개발했습니다.",
      "Spring Batch 수집 작업에서 실패 레코드 재처리를 구현했습니다."],
    ["USB 장치 드라이버 개발 경험", "USB 장치 드라이버가 노출한 API로 데이터를 표시하는 앱을 개발했습니다.",
      "USB 장치 드라이버 모듈을 직접 개발했습니다."],
  ];
  for (const [jd, partial, full] of cases) {
    const requirement = parseJobDescription("필수\n" + jd).requirements;
    for (const [text, expected] of [[partial, "weak"], [full, "covered"]]) {
      const ws = project();
      confirmFact(ws, addFact(ws, { text, source: "작업 기록" }).id);
      assert.equal(matchRequirements(ws, requirement)[0].status, expected, text);
    }
  }
});

test("기술 명칭과 측정값의 소수점을 유지하고 SQL 실행 계획을 작업 계획으로 분류하지 않는다", () => {
  const ws = project();
  const texts = [
    "PostgreSQL 실행 계획을 검토해 쿼리의 응답을 1.8초에서 420ms로 낮췄습니다.",
    "인증 모듈에 OAuth 2.0과 JWT 로그인 처리를 구현했습니다.",
  ];
  for (const text of texts) confirmFact(ws, addFact(ws, { text, source: "작업 기록" }).id);
  const jd = parseJobDescription("필수\nPostgreSQL 실행 계획 분석 경험\nOAuth 2.0과 JWT로 로그인 구현 경험");
  const rows = matchRequirements(ws, jd.requirements);
  assert.deepEqual(rows.map(row => row.status), ["covered", "covered"]);
  assert.deepEqual(rows.map(row => row.recommended[0].span.quote), texts);
});

test("별도 평가 파일의 지문과 매칭 결과를 동일 벤치마크에서 기록한다", () => {
  const script = fileURLToPath(new URL("../scripts/benchmark-matching.mjs", import.meta.url));
  const fixture = fileURLToPath(new URL("./fixtures/matching-challenge.json", import.meta.url));
  const report = JSON.parse(execFileSync(process.execPath, [script, "--fixture", fixture], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
  assert.equal(report.cases, 24);
  assert.match(report.fixtureSha256, /^[a-f0-9]{64}$/u);
  assert.equal(report.unsupportedFalselyCovered.numerator, 0);
  assert.ok(report.perClass.covered.recall >= 0.5);
  assert.ok(report.macroF1 >= 0.60);
});

test("단순 기술 언급과 미확인 포트폴리오는 충족으로 세지 않고 누락 우선순위를 설명한다", () => {
  const ws = project(); setResearch(ws, { ...emptyResearch(), jdText: "자격요건\nC++ 개발 경험\nWPF 개발 경험\n우대사항\nPython 개발 경험", portfolio: { filename: "경험.md", kind: "md", pages: [{ page: 1, text: "WPF를 사용하여 화면을 개발했습니다." }] } });
  const mention = addFact(ws, { text: "C++", source: "기술 목록" }); confirmFact(ws, mention.id);
  let rows = matchRequirements(ws);
  assert.deepEqual(rows.map(row => row.status), ["weak", "weak", "missing"]);
  const fact = addFact(ws, { text: "cpp를 사용해 제어 모듈을 구현하고 테스트했습니다.", source: "프로젝트 보고서 3쪽" }); confirmFact(ws, fact.id);
  rows = matchRequirements(ws);
  assert.equal(rows[0].status, "covered");
  assert.equal(rows[1].status, "weak");
  assert.equal(prioritizedActions(rows)[0].requirementId, rows[1].id);
  assert.match(prioritizedActions(rows)[0].reason, /WPF/);
  assert.ok(rows[0].matches.some(match => match.span.quote === fact.text));
});

test("확정본의 새로운 기술어와 부정된 경험은 수행 증거로 격상하지 않는다", () => {
  const ws = project();
  const f = addFact(ws, { text: "C++ 제어 모듈을 구현했습니다.", source: "프로젝트" }); confirmFact(ws, f.id);
  const denied = addFact(ws, { text: "WPF 개발 경험은 없습니다.", source: "기록" }); confirmFact(ws, denied.id);
  const q = addQuestion(ws, { title: "경험", limit: 500 });
  const r = saveRevision(ws, q.id, { text: "WPF 화면을 개발했습니다.", factIds: [f.id], baseRevisionId: null }); approveRevision(ws, q.id, r.id);
  const rows = matchRequirements(ws, parseJobDescription("필수\nWPF 개발 경험").requirements);
  assert.equal(rows[0].status, "weak");
  assert.ok(!rows[0].matches.some(m => m.revisionId));
});

test("수행 근거는 기술별 같은 절에 있어야 하며 팀원의 수행과 구분한다", () => {
  const ws = project();
  const f = addFact(ws, { text: "팀원은 React 화면을 개발했고 저는 Python 수집기를 구현했습니다. WPF는 학습 중입니다.", source: "역할 기록" }); confirmFact(ws, f.id);
  const rows = matchRequirements(ws, parseJobDescription("필수\nReact 개발 경험\nPython 개발 경험\nWPF 개발 경험").requirements);
  assert.deepEqual(rows.map(row => row.status), ["weak", "covered", "weak"]);
  assert.deepEqual(rows[1].matches[0].strongTerms, ["Python"]);
});

test("한 기술의 부정을 다른 기술에 적용하거나 확정본으로 지우지 않는다", () => {
  const ws = project();
  const f = addFact(ws, { text: "WPF 개발 경험은 없지만 C++ 제어 모듈을 구현했습니다.", source: "원문 기록" }); confirmFact(ws, f.id);
  const q = addQuestion(ws, { title: "경험", limit: 500 });
  const r = saveRevision(ws, q.id, { text: "WPF 화면과 C++ 모듈을 구현했습니다.", factIds: [f.id], baseRevisionId: null }); approveRevision(ws, q.id, r.id);
  const rows = matchRequirements(ws, parseJobDescription("필수\nWPF 개발 경험\nC++ 개발 경험").requirements);
  assert.deepEqual(rows.map(row => row.status), ["weak", "covered"]);
  assert.ok(rows[0].matches.every(match => !match.strongTerms.includes("WPF")));
});

test("기술어 수행만으로 경력이나 업무 범위 조건까지 충족 처리하지 않는다", () => {
  const ws = project();
  const f = addFact(ws, { text: "C++ 제어 모듈을 구현했습니다.", source: "프로젝트" }); confirmFact(ws, f.id);
  const [row] = matchRequirements(ws, parseJobDescription("필수\nC++ 개발 경력 5년 이상").requirements);
  assert.equal(row.status, "weak");
  assert.equal(row.conditionReview, true);
  assert.deepEqual(row.missingTerms, []);
  assert.match(row.reason, /추가 조건은 직접 확인/);
});

test("선택용 포트폴리오 후보는 페이지·출처·범위가 있고 중복되지 않는다", () => {
  const data = { filename: "자료.pdf", kind: "pdf", pages: [{ page: 1, text: "😀 C++ 모듈을 구현했습니다.\n😀 C++ 모듈을 구현했습니다." }, { page: 3, text: "WPF 화면을 개발했습니다." }] };
  const rows = portfolioCandidates(data); assert.equal(rows.length, 2);
  assert.equal(rows[1].span.page, 3); assert.equal(rows[0].span.source, "자료.pdf");
  assert.equal([...data.pages[0].text].slice(rows[0].span.start, rows[0].span.end).join(""), rows[0].span.quote);
});

test("여러 확정본이 같은 기술 목록을 참조해도 중복 증거나 수행 근거가 생기지 않는다", () => {
  const ws = project();
  const fact = addFact(ws, { text: "C++", source: "기술 목록" }); confirmFact(ws, fact.id);
  for (let i = 0; i < 8; i++) {
    const q = addQuestion(ws, { title: `문항 ${i}`, limit: 100 });
    const r = saveRevision(ws, q.id, { text: "C++ 제어 모듈을 구현했습니다.", factIds: [fact.id], baseRevisionId: null });
    approveRevision(ws, q.id, r.id);
  }
  const [row] = matchRequirements(ws, parseJobDescription("필수\nC++ 개발 경험").requirements);
  assert.equal(row.status, "weak");
  assert.equal(row.matches.length, 9);
});

test("research 백업 왕복과 구버전 호환, 비밀·알 수 없는 필드 거절을 검증한다", () => {
  const ws = project(); assert.deepEqual(restoreWorkspace(backupWorkspace(ws)), ws);
  setResearch(ws, { ...emptyResearch(), jdText: "자격요건\nC++ 개발 경험", officialSources: [{ label: "공식 채용", url: "https://example.test/jobs", text: "제어 SW 개발" }] });
  assert.deepEqual(restoreWorkspace(backupWorkspace(ws)), ws);
  assert.throws(() => setResearch(ws, { ...ws.research, apiKey: "secret" }));
  assert.throws(() => setResearch(ws, { ...ws.research, portfolio: { filename: "a", kind: "txt", pages: [{ page: 1, text: "a", contentBase64: "secret" }] } }));
  assert.throws(() => setResearch(ws, { ...ws.research, officialSources: [{ label: "공식", url: "javascript:alert(1)", text: "원문" }] }));
  assert.throws(() => restoreWorkspace({ ...ws, extra: true }));
  assert.throws(() => setResearch(ws, { ...ws.research, jdText: "가".repeat(50001) }));
});

test("위원회 컨텍스트는 명시 공고·출처 및 확인된 사실만 포함한다", () => {
  const ws = project(); setResearch(ws, { ...emptyResearch(), jdText: "자격요건\nC# 개발 경험", portfolio: { filename: "미검토", kind: "txt", pages: [{ page: 1, text: "미검토 비밀 문장" }] } });
  const f = addFact(ws, { text: "C# 화면을 구현했습니다.", source: "자료 2쪽" }); confirmFact(ws, f.id);
  addFact(ws, { text: "미확인 사실", source: "미검토" });
  const context = researchContext(ws); assert.deepEqual(context.requirements, ["C# 개발 경험"]);
  assert.match(context.portfolio, /자료 2쪽/); assert.doesNotMatch(context.portfolio, /미검토|미확인/);
});

test("다른 용도의 API 개발은 검색과 인증 구현 요건을 충족하지 않는다", () => {
  const cases = [
    ["FastAPI로 재고 검색 API를 개발한 경험", "FastAPI로 재고 집계 API를 개발했습니다.", "weak"],
    ["FastAPI로 재고 검색 API를 개발한 경험", "FastAPI로 재고 검색 API를 개발했습니다.", "covered"],
    ["FastAPI 또는 Spring Boot로 인증 API 구현", "Spring Boot로 주문 알림 API를 구현했습니다.", "weak"],
    ["FastAPI 또는 Spring Boot로 인증 API 구현", "Spring Boot로 회원 인증 API를 구현했습니다.", "covered"],
  ];
  for (const [jd, text, expected] of cases) {
    const ws = project();
    const fact = addFact(ws, { text, source: "가상 기록" });
    confirmFact(ws, fact.id);
    const [row] = matchRequirements(ws, parseJobDescription("필수\n" + jd).requirements);
    assert.equal(row.status, expected, text);
  }
});
