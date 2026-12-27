const sentences = new Intl.Segmenter("ko", { granularity: "sentence" });

function documentParts(text) {
  return text.match(/[^\n]*\n|[^\n]+$/gu)?.flatMap(line =>
    Array.from(sentences.segment(line), item => item.segment)) ?? [];
}

/** Find the contiguous changed section while keeping nearby sentences in place. */
export function proposalChanges(text, proposed) {
  const current = documentParts(text);
  const next = documentParts(proposed);
  let prefix = 0;
  let suffix = 0;
  const commonLength = Math.min(current.length, next.length);
  while (prefix < commonLength && current[prefix] === next[prefix]) prefix++;
  while (suffix < commonLength - prefix && current.at(-suffix - 1) === next.at(-suffix - 1)) suffix++;
  return {
    prefix: current.slice(0, prefix).join(""),
    before: current.slice(prefix, current.length - suffix).join(""),
    after: next.slice(prefix, next.length - suffix).join(""),
    suffix: suffix ? current.slice(-suffix).join("") : "",
  };
}

export function mountWriterProposal(stage, { draft, onAccept, onReject, onCompare }) {
  const host = stage.querySelector("#writer-proposal");
  const documentView = stage.querySelector(".writer-document");
  const editor = stage.querySelector("#answer");
  let proposal;
  let text;
  let comparing = false;
  let locked;
  let savedScroll = 0;

  function element(tag, className, value) {
    const node = document.createElement(tag);
    node.className = className;
    if (value !== undefined) node.textContent = value;
    return node;
  }

  function action(label, className, callback) {
    const button = element("button", "btn " + className, label);
    button.type = "button";
    button.addEventListener("click", callback);
    return button;
  }

  function directionIcon() {
    const svgNamespace = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNamespace, "svg");
    for (const [attribute, value] of [
      ["width", "16"], ["height", "16"], ["viewBox", "0 0 24 24"],
      ["fill", "none"], ["stroke", "currentColor"], ["stroke-width", "1.6"],
      ["stroke-linecap", "round"], ["stroke-linejoin", "round"], ["aria-hidden", "true"],
    ]) svg.setAttribute(attribute, value);
    const path = document.createElementNS(svgNamespace, "path");
    path.setAttribute("d", "M5 12h14 M12 5l7 7-7 7");
    svg.append(path);
    return svg;
  }

  function show(mode) {
    const restoreScroll = documentView.hidden;
    comparing = mode;
    if (comparing && !restoreScroll) savedScroll = editor.scrollTop;
    documentView.hidden = comparing;
    host.hidden = !proposal;
    host.classList.toggle("is-comparing", comparing);
    onCompare?.(comparing);
    host.replaceChildren();
    if (!documentView.hidden && restoreScroll) editor.scrollTop = savedScroll;
    if (!proposal) return;

    if (!comparing) {
      const open = action("수정 제안 비교", "secondary", () => {
        show(true);
        host.querySelector(".proposal-comparison")?.focus();
      });
      host.append(open);
      return;
    }

    const changes = proposalChanges(text, proposal.text);
    const preview = element("article", "proposal-comparison");
    preview.tabIndex = -1;
    preview.setAttribute("aria-label", "수정 제안 비교");
    if (changes.prefix) preview.append(element("p", "proposal-context", changes.prefix.trimEnd()));
    const diff = element("section", "proposal-change");
    const title = element("h3", "visually-hidden", "변경 구간");
    diff.setAttribute("aria-label", "변경 구간");
    diff.append(title);

    if (changes.before || changes.after) {
      const columns = element("div", "proposal-columns");
      for (const [kind, label, value, fallback] of [
        ["before", "현재 문구", changes.before, "기존 문구 없음"],
        ["after", "제안 문구", changes.after, "이 구간을 삭제합니다."],
      ]) {
        const column = element("div", "proposal-side " + kind);
        const heading = element("h4", "proposal-side-label", label);
        const body = element("p", "proposal-side-text", value.trim() ? value : value ? "공백 또는 줄바꿈" : fallback);
        column.append(heading, body);
        columns.append(column);
        if (kind === "before") columns.append(directionIcon());
      }
      diff.append(columns);
    } else {
      diff.append(element("p", "proposal-context", "본문 변경 없이 연결 근거를 적용할 수 있습니다."));
    }

    const actions = element("div", "proposal-actions");
    if (proposal.context) actions.append(element("small", "proposal-origin", proposal.context));
    const edit = action("본문 편집", "ghost", () => {
      show(false);
      editor.focus({ preventScroll: true });
    });
    const shortcut = element("kbd", "proposal-key", "Esc");
    shortcut.setAttribute("aria-hidden", "true");
    edit.append(shortcut);
    const reject = action("제안 거절", "secondary", () => {
      if (draft.proposal === proposal) onReject();
    });
    const accept = action("제안 적용", "primary", () => {
      if (draft.proposal === proposal && draft.text === text && !editor.readOnly) onAccept();
    });
    accept.disabled = editor.readOnly;
    actions.append(edit, reject, accept);
    diff.append(actions);
    preview.append(diff);
    if (changes.suffix) preview.append(element("p", "proposal-context", changes.suffix.trimStart()));

    preview.addEventListener("keydown", event => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      show(false);
      host.querySelector("button")?.focus();
    });
    host.append(preview);
  }

  function update() {
    const next = draft.proposal;
    if (proposal === next && text === draft.text && locked === editor.readOnly) return;
    const view = next && (next !== proposal || comparing);
    const focused = host.contains(document.activeElement);
    proposal = next;
    text = draft.text;
    locked = editor.readOnly;
    show(Boolean(view));
    if (focused && view) host.querySelector(".proposal-comparison").focus({ preventScroll: true });
  }

  update();
  return {
    update,
    showEditor() { if (comparing) show(false); },
  };
}
