import assert from "node:assert/strict";
import test from "node:test";
import { interviewView } from "../frontend/studio-interview.js";

test("영어 재생은 기기 음성만 쓰고, 평가와 마스킹한 연습 답변은 세션에만 둔다", (t) => {
  const voices = [{ lang: "en-US", localService: false }];
  const speech = Object.assign(new EventTarget(), {
    getVoices: () => voices,
    speak(line) {
      this.line = line;
    },
    cancel() {
      this.line = null;
    },
  });
  globalThis.window = {
    speechSynthesis: speech,
    SpeechSynthesisUtterance: class {
      constructor(text) {
        this.text = text;
      }
    },
  };
  t.after(() => {
    delete globalThis.window;
  });
  const buttons = [0, 1, 2].map((speak) => ({ dataset: { speak } }));
  const field = {};
  const assessment = { replaceChildren() {} };
  const note = {};
  const evaluate = {};
  const host = {
    querySelectorAll: (selector) => (selector === "[data-speak]" ? buttons : [note]),
    querySelector: (selector) =>
      ({
        textarea: field,
        "[data-assessment]": assessment,
        "[data-evaluate]": evaluate,
        "[data-voice-note]": note,
      })[selector] ?? {},
  };
  const root = { querySelector: (selector) => (selector === "[data-practice]" ? host : {}) };
  const text = "회귀 테스트 12건을 수행했습니다.";
  const workspace = { facts: [{ id: "a", text, verified: true }] };
  const session = { mode: "english" };
  const cleanup = interviewView({
    root,
    session,
    workspace,
    questions: [{ id: "q", title: "경험", revisions: [] }],
    draftOf: () => ({ text, factIds: ["a"] }),
    escape: String,
    progress() {},
    signature: () => "q",
  });
  assert.match(root.innerHTML, /세션에서만/u);
  assert.equal(host.innerHTML.match(/aria-label="[^"]*문장 재생"/gu)?.length, 3);
  assert.ok(buttons.every((b) => b.disabled));
  assert.equal(note.hidden, false);
  voices.push({ lang: "en-GB", localService: true });
  speech.dispatchEvent(new Event("voiceschanged"));
  assert.ok(buttons.every((b) => !b.disabled));
  buttons[1].onclick();
  assert.equal(speech.line.voice, voices[1]);
  assert.equal(speech.line.text, "The record shows 12 tests.");
  speech.line.onerror({ error: "synthesis-failed" });
  assert.equal(note.hidden, false);
  assert.match(note.textContent, /다시/u);
  field.value = "I ran 112 tests. person@example.org";
  field.oninput({});
  evaluate.onclick();
  assert.match(assessment.innerHTML, /근거 일치.*구체성.*길이.*질문 의도/u);
  assert.match(assessment.innerHTML, /꼬리질문[\s\S]*112 tests/u);
  assert.doesNotMatch(assessment.innerHTML, /person@example/u);
  assert.deepEqual([...session.practice.values()], ["I ran 112 tests. [이메일]"]);
  assert.doesNotMatch(JSON.stringify(workspace), /112|example/u);
  cleanup();
  assert.equal(speech.line, null);
  workspace.facts[0].verified = false;
  const close = interviewView({
    root,
    session,
    workspace,
    questions: [{ id: "q", title: "경험", revisions: [] }],
    draftOf: () => ({ text, factIds: ["a"] }),
    escape: String,
  });
  assert.match(host.innerHTML, /연결 근거가 없어/u);
  assert.doesNotMatch(host.innerHTML, /data-speak|12 tests/u);
  assert.equal(field.value, "");
  close();
});
