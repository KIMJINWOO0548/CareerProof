import assert from "node:assert/strict";
import test from "node:test";
import { mountResumePicker } from "../frontend/onboarding.js";

function setup() {
  const classes = new Set();
  const picker = Object.assign(new EventTarget(), {
    classList: {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)),
    },
    contains: (node) => node === picker,
  });
  const resume = Object.assign(new EventTarget(), {
    files: [],
    focus() {
      this.focused = true;
    },
  });
  Object.defineProperty(resume, "value", {
    set(value) {
      if (value === "") this.files = [];
    },
  });
  const remove = Object.assign(new EventTarget(), { hidden: true });
  const title = { textContent: "이력서 파일 선택 또는 여기로 끌어 놓기" };
  const detail = { textContent: "PDF · 최대 5 MiB" };
  const error = { hidden: true };
  const controls = {
    ".resume-picker": picker,
    "[data-selected-file]": title,
    "[data-file-detail]": detail,
    "[data-file-error]": error,
    "[data-remove-resume]": remove,
  };
  const changes = [];
  mountResumePicker({ elements: { resume }, querySelector: (selector) => controls[selector] }, () =>
    changes.push(resume.files[0]),
  );
  function drag(type, ...files) {
    const event = Object.assign(new Event(type, { cancelable: true }), { dataTransfer: { files } });
    picker.dispatchEvent(event);
    if (type !== "dragleave") assert.equal(event.defaultPrevented, true);
  }
  return { resume, remove, title, detail, error, classes, changes, drag };
}

const pdf = { name: "지원서-010-1234-5678.PDF", type: "application/pdf", size: 1536 * 1024 };

test("PDF 드롭은 기본 열기를 막고, 파일명은 가리고, 크기와 제거 동작을 제공한다", () => {
  const { resume, remove, title, detail, error, classes, changes, drag } = setup();
  drag("dragover");
  assert.ok(classes.has("is-dragging"));
  drag("dragleave");
  assert.ok(!classes.has("is-dragging"));
  drag("dragenter");
  drag("drop", pdf);
  assert.ok(!classes.has("is-dragging"));
  assert.equal(resume.files[0], pdf);
  assert.doesNotMatch(title.textContent, /1234/);
  assert.match(title.textContent, /전화번호/);
  assert.match(detail.textContent, /1.5 MiB/);
  assert.equal(remove.hidden, false);
  assert.equal(error.hidden, true);
  assert.deepEqual(changes, [pdf]);
  remove.dispatchEvent(new Event("click"));
  assert.equal(remove.hidden, true);
  assert.deepEqual(changes, [pdf, undefined]);
  assert.equal(resume.focused, true);
  assert.match(detail.textContent, /최대 5 MiB/);
});

test("잘못된 형식, 빈 파일, 초과 파일, 여러 파일은 기존 PDF와 분석 결과를 유지한다", () => {
  const { resume, error, changes, drag } = setup();
  resume.files = [pdf];
  resume.dispatchEvent(new Event("change"));
  for (const [files, expected] of [
    [[{ ...pdf, name: "개인정보.docx" }], /PDF/],
    [[{ ...pdf, type: "text/plain" }], /PDF/],
    [[{ ...pdf, size: 0 }], /비어/],
    [[{ ...pdf, size: 5242881 }], /5 MiB/],
    [[pdf, pdf], /하나/],
  ]) {
    drag("drop", ...files);
    assert.equal(error.hidden, false);
    assert.match(error.textContent, expected);
    assert.equal(resume.files[0], pdf);
    assert.deepEqual(changes, [pdf]);
  }
  drag("drop", { ...pdf, name: "수정.pdf", size: 5242880, type: "" });
  assert.equal(error.hidden, true);
  assert.equal(changes.length, 2);
});

test("선택 창에서 다른 형식을 고르면 마지막으로 선택한 유효 PDF를 복원한다", (t) => {
  const original = globalThis.DataTransfer;
  globalThis.DataTransfer = class {
    files = [];
    items = { add: (file) => this.files.push(file) };
  };
  t.after(() => {
    if (original) globalThis.DataTransfer = original;
    else delete globalThis.DataTransfer;
  });
  const { resume, changes, title, error, drag } = setup();
  drag("drop", pdf);
  const previous = title.textContent;
  resume.files = [{ ...pdf, name: "new.txt" }];
  resume.dispatchEvent(new Event("change"));
  assert.match(error.textContent, /PDF/);
  assert.equal(resume.files[0], pdf);
  assert.equal(title.textContent, previous);
  assert.deepEqual(changes, [pdf]);
});
