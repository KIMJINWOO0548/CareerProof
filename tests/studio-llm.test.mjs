import assert from "node:assert/strict";
import test from "node:test";
import { annotate, generateDraft } from "../frontend/proof-draft.js";
import { composeDraft } from "../frontend/studio-llm.js";

const fact = { id: "sensor", verified: true, text: "센서 시험 12건을 수행했습니다.", source: "비공개 문서" };
const other = { id: "db", verified: true, text: "색인 13개를 추가했습니다." };
const input = {
  question: "제어 경험을 설명하세요. sample@example.org",
  requirements: ["장비 제어 경험", "문의 010-9999-0000"],
  limit: 500,
  facts: [fact, other, { id: "pending", verified: false, text: "미확인 경험" }],
  selectedIds: [fact.id],
};
const sentence = (text = fact.text, factIds = [fact.id]) => ({ text, factIds });
const draft = (...sentences) => ({ sentences, warnings: [] });
const mockResponse = (data, finish_reason = "stop") => ({
  ok: true,
  json: async () => ({
    choices: [{ finish_reason, message: { content: typeof data === "string" ? data : JSON.stringify(data) } }],
  }),
});
const mock = (data) => ({ apiKey: "memory-only", fetchImpl: async () => mockResponse(data) });

test("어미와 연결 표현을 다듬어도 원문을 추적하되 부정·수치·수행 주체 변경은 차단한다", async () => {
  const original = "센서 시험 12건을 수행하고 결과를 기록하였습니다.";
  const edited = "센서 시험 12건을 수행했으며 결과를 기록했습니다.";
  const options = { ...input, facts: [{ ...fact, text: original }] };
  const result = await composeDraft(options, mock(draft(sentence(edited))));
  assert.equal(result.canApprove, true);
  assert.deepEqual(annotate(result.text, options.facts)[0].factIds, ["sensor"]);
  for (const text of [
    edited.replace("12건", "12회"),
    `팀이 ${edited}`,
    edited.replace("기록했습니다", "기록하지 않았습니다"),
  ]) {
    assert.equal((await composeDraft(options, mock(draft(sentence(text))))).canApprove, false);
  }
});

test("한 기록의 연속된 두 수행을 한 문장으로 묶되 중간 조건을 생략하거나 인과를 더하지 않는다", async () => {
  const options = { ...input, facts: [{ ...fact, text: "작동 조건을 재현했습니다. 센서 시험 12건을 수행했습니다." }] };
  const combined = "작동 조건을 재현했고, 센서 시험 12건을 수행했습니다.";
  const result = await composeDraft(options, mock(draft(sentence(combined))));
  assert.equal(result.canApprove, true);
  assert.deepEqual(annotate(result.text, options.facts)[0].factIds, ["sensor"]);
  for (const text of [combined.replace("했고,", "한 덕분에"), combined.replace("12건", "13건")]) {
    assert.equal((await composeDraft(options, mock(draft(sentence(text))))).canApprove, false);
  }
  const qualified = [{ ...fact, text: options.facts[0].text.replace(". ", ". 담당자는 동료였습니다. ") }];
  assert.ok(annotate(combined, qualified)[0].reason);
});

test("BYOK requests are opt-in, strict and scoped to masked, selected evidence", async () => {
  let sent;
  const stages = [];
  const result = await composeDraft(input, {
    apiKey: "memory-only",
    onStage: (label) => stages.push(label),
    fetchImpl: async (url, options) => {
      sent = { url, ...options };
      return mockResponse(draft(sentence()));
    },
  });
  assert.equal(sent.url, "https://api.openai.com/v1/chat/completions");
  assert.equal(sent.credentials, "omit");
  assert.equal(sent.referrerPolicy, "no-referrer");
  assert.equal(sent.redirect, "error");
  assert.equal(sent.cache, "no-store");
  assert.equal(sent.headers.Authorization, "Bearer memory-only");
  assert.doesNotMatch(sent.body, /memory-only|sample@|9999|색인|미확인 경험|비공개 문서/);
  const request = JSON.parse(sent.body);
  assert.equal(request.store, false);
  assert.equal(request.response_format.type, "json_schema");
  assert.equal(request.response_format.json_schema.strict, true);
  assert.match(request.messages[0].content, /제공된 경험 밖의 사실·수치·기술·역할을 만들지 마라/);
  const payload = JSON.parse(request.messages[1].content);
  assert.deepEqual(payload.facts, [{ id: fact.id, text: fact.text }]);
  assert.equal(payload.limit, input.limit);
  assert.match(payload.question, /제어 경험/);
  assert.equal(payload.requirements[0], input.requirements[0]);
  assert.deepEqual(stages, ["경험 매칭 중…", "문장 구성 중…", "근거 검증 중…"]);
  assert.equal(result.mode, "llm");
  assert.equal(result.text, fact.text);
  assert.deepEqual(result.sentences[0].factIds, [fact.id]);
  assert.equal(result.canApprove, true);
  assert.doesNotMatch(JSON.stringify(result), /memory-only/);
});

test("새 수치, 유효하지만 잘못된 ID, 비어 있는 ID, 부풀린 역할을 경고하고 승인을 차단한다", async () => {
  const cases = [
    [sentence("센서 시험 13건을 수행했습니다."), /수치/],
    [sentence(fact.text, [other.id]), /근거/],
    [sentence(fact.text, []), /근거/],
    [sentence("센서 시험 12건을 단독 주도했습니다."), /역할/],
  ];
  for (const [line, reason] of cases) {
    const result = await composeDraft({ ...input, selectedIds: [fact.id, other.id] }, mock(draft(line)));
    assert.equal(result.mode, "llm");
    assert.equal(result.canApprove, false);
    assert.match(result.sentences[0].reason, reason);
    assert.deepEqual(result.sentences[0].factIds, []);
  }
});

test("자유문, 응답 잘림, 잘못된 JSON, 미선택 ID는 응답 전체를 폐기하고 로컬로 복구한다", async () => {
  for (const data of [
    "자유 텍스트",
    "{}",
    { sentences: [sentence()] },
    { ...draft(sentence()), untrusted: true },
    draft(sentence(), sentence(other.text, [other.id])),
    draft(sentence("첫 문장입니다. 둘째 문장입니다.")),
  ]) {
    const result = await composeDraft(input, mock(data));
    assert.equal(result.mode, "local");
    assert.ok(result.fallbackReason);
    assert.equal(result.text, generateDraft(input).text);
    assert.doesNotMatch(JSON.stringify(result), /색인|자유 텍스트/);
  }
  const partial = await composeDraft(input, {
    apiKey: "memory-only",
    fetchImpl: async () => mockResponse(draft(sentence()), "length"),
  });
  assert.equal(partial.mode, "local");
  assert.ok(partial.fallbackReason);
});

test("선택되지 않았거나 검토 전인 근거, 정정 중인 자료, 개인정보는 전송하지 않는다", async () => {
  let called = false;
  const options = {
    apiKey: "memory-only",
    fetchImpl: async () => {
      called = true;
    },
  };
  await assert.rejects(composeDraft({ ...input, selectedIds: ["pending"] }, options), /확인/);
  const result = await composeDraft(
    {
      ...input,
      facts: [
        { ...fact, text: "테스트 80건을 수행했습니다. 8건으로 정정합니다." },
        { ...other, text: "성명: 가상인" },
      ],
      selectedIds: [fact.id, other.id],
    },
    options,
  );
  assert.equal(result.mode, "local");
  assert.equal(result.canApprove, false);
  assert.equal(called, false);
  const local = await composeDraft(input, { ...options, apiKey: " " });
  assert.equal(local.text, generateDraft(input).text);
  assert.equal(called, false);
});

test("다시 쓰기는 해당 문장의 근거로 한정하고 실패하면 원래의 로컬 변환을 사용한다", async () => {
  const [part] = annotate(fact.text, [fact]);
  const update = { ...input, selectedIds: [fact.id, other.id], sentence: part, mode: "short" };
  let body;
  const result = await composeDraft(update, {
    apiKey: "memory-only",
    fetchImpl: async (_, options) => {
      body = options.body;
      return mockResponse(draft(sentence(other.text, [other.id])));
    },
  });
  assert.doesNotMatch(body, /색인/);
  assert.equal(result.mode, "local");
  assert.equal(result.text, "센서 시험 12건을 수행했다.");
  assert.deepEqual(result.sentences[0].factIds, [fact.id]);
  const invalid = await composeDraft(update, mock(draft(sentence("시험 99건을 수행했다."))));
  assert.equal(invalid.canApprove, false);
  assert.match(invalid.sentences[0].reason, /수치/);
  const unchanged = await composeDraft(update, mock(draft(sentence())));
  assert.equal(unchanged.mode, "local");
  assert.equal(unchanged.text, result.text);
  const longer = await composeDraft(
    { ...update, mode: "long" },
    mock(draft(sentence("센서 시험 12건을 수행하였습니다."))),
  );
  assert.equal(longer.mode, "llm");
  assert.equal(longer.canApprove, true);
  await assert.rejects(composeDraft({ ...update, selectedIds: [other.id] }, mock(draft(sentence()))), /근거/);
});

test("공급자가 반환한 개인정보를 가리고 여러 문장 중 한 건만 잘못돼도 전체 승인을 막는다", async () => {
  const data = {
    sentences: [sentence(), sentence("contact@example.org에 보고했습니다.")],
    warnings: ["010-8888-7777"],
  };
  const result = await composeDraft(input, mock(data));
  assert.doesNotMatch(JSON.stringify(result), /contact@|8888/);
  assert.equal(result.sentences[0].reason, "");
  assert.match(result.sentences[1].reason, /개인정보/);
  assert.equal(result.canApprove, false);
  const over = await composeDraft({ ...input, limit: 4 }, mock(draft(sentence())));
  assert.equal(over.canApprove, false);
  assert.match(over.warnings.join(" "), /초과/);
});

test("취소는 폴백 없이 중단하고 공급자 오류 본문은 노출하지 않는다", async () => {
  const controller = new AbortController();
  const options = {
    apiKey: "memory-only",
    signal: controller.signal,
    fetchImpl: async (_, request) => {
      controller.abort();
      assert.equal(request.signal.aborted, true);
      return mockResponse(draft(sentence()));
    },
  };
  await assert.rejects(composeDraft(input, options), { name: "AbortError" });
  const error = await composeDraft(input, {
    apiKey: "memory-only",
    fetchImpl: async () => {
      throw new Error("sensitive detail");
    },
  });
  assert.equal(error.mode, "local");
  assert.ok(error.fallbackReason);
  assert.doesNotMatch(JSON.stringify(error), /sensitive|memory-only/);
});
