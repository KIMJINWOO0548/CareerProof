"""CareerProof native design study. Run with python docs/ui/desktop_workbench.py."""

import os
import re
import tkinter as tk
from pathlib import Path
from tkinter import filedialog, font, messagebox, ttk

if __package__:
    from .desktop_comparison import match_passage, open_comparison
    from .desktop_icons import icon
    from .desktop_shell import WorkspaceShell
else:
    from desktop_comparison import match_passage, open_comparison
    from desktop_icons import icon
    from desktop_shell import WorkspaceShell


QUESTION = "장비 제어 과정에서 해결한 문제와 검증 방법을 기술하세요."
SOURCE = "가상 시험일지.md"
FACTS = (
    "C++ 장비 제어 모듈에서 연결이 끊긴 뒤 명령이 중복 전송되는 조건을 재현했습니다.",
    "로그에 명령 식별자를 남기고 재접속 시 이미 처리한 명령을 건너뛰도록 수정했습니다.",
    "수정 후 동일한 조건에서 회귀 테스트 12건을 수행해 중복 전송 여부를 확인했습니다.",
)
TITLES = ("명령 중복 전송 재현", "재접속 처리 방식 수정", "회귀 테스트 12건 수행")
PARAGRAPHS = (
    "장비와의 연결이 끊겼을 때 C++ 제어 모듈에서 같은 명령을 두 번 보내는 문제가 있었습니다. 연결을 끊고 다시 접속하는 과정을 반복해 중복 전송이 일어나는 조건을 재현했습니다.",
    "어떤 명령이 다시 전송되는지 구분하기 위해 로그에 명령 식별자를 남겼습니다. 재접속 처리에서는 이미 처리한 명령을 건너뛰도록 수정했습니다.",
    "수정한 모듈을 같은 조건에 놓고 회귀 테스트 12건을 수행했습니다. 각 기록에서 같은 명령이 다시 전송되는지 확인했습니다.",
)
SAMPLE = "\n".join(PARAGRAPHS)
ANCHORS = (
    "중복 전송이 일어나는 조건을 재현했습니다.",
    "이미 처리한 명령을 건너뛰도록 수정했습니다.",
    "회귀 테스트 12건",
)
NAVY, BLUE, PAPER = "#211F2B", "#5748BE", "#FDFCF9"
CANVAS, LINE, MUTED = "#F3F2F7", "#DFDDE6", "#666271"
GREEN, AMBER = "#236345", "#744900"
STAGES = {
    "saved": ("저장됨", "확정 검토 열기"),
    "dirty": ("저장 전", "편집본 저장"),
    "review": ("검토 중", "이 버전 확정"),
    "blocked": ("확정 보류", "수정할 문장으로 이동"),
    "correct": ("수정 중", "편집본 저장"),
    "approved": ("모의 확정 완료", "TXT로 내보내기"),
}


class Workbench:
    def __init__(self, root):
        self.root = root
        root.title("CareerProof · 가상정밀 자기소개서")
        screen_w, screen_h = root.winfo_screenwidth(), root.winfo_screenheight()
        width, height = min(1340, screen_w - 42), min(850, screen_h - 100)
        root.geometry(
            f"{width}x{height}+{(screen_w - width) // 2}+{max(12, (screen_h - height - 70) // 2)}"
        )
        root.minsize(480, 400)
        self.stage = "saved"
        self.version = "v1"
        self.revisions = [SAMPLE]
        self.approved_version = None
        self.approved_versions = set()
        self.approved_text = None
        self.selected = None
        self.narrow = None
        self.exports = ""
        self.tools_window = None
        fonts = set(font.families(root))
        self.family = next(
            (
                f
                for f in (
                    "맑은 고딕",
                    "Malgun Gothic",
                    "Apple SD Gothic Neo",
                    "Noto Sans CJK KR",
                )
                if f in fonts
            ),
            font.nametofont("TkDefaultFont").actual("family"),
        )
        self.configure_styles()
        self.make_menu()
        self.shell = WorkspaceShell(
            root,
            self.go_write,
            lambda: self.go_panel("evidence"),
            lambda: self.go_panel("tools"),
            self.history,
        )
        shell = self.shell.content
        self.canvas = tk.Canvas(shell, bg=PAPER, highlightthickness=0, takefocus=False)
        bar = ttk.Scrollbar(shell, orient="vertical", command=self.canvas.yview)
        self.canvas.configure(yscrollcommand=bar.set)
        self.scrollbar = bar
        self.canvas.pack(fill="both", expand=True)
        self.page = tk.Frame(self.canvas, bg=PAPER)
        self.page_id = self.canvas.create_window(0, 0, anchor="nw", window=self.page)
        self.page.bind(
            "<Configure>",
            lambda _: self.canvas.configure(scrollregion=self.canvas.bbox("all")),
        )
        self.body = tk.Frame(self.page, bg=LINE)
        self.body.pack(fill="both", expand=True)
        self.sheet = tk.Frame(self.body, bg=PAPER, padx=44, pady=32)
        self.rail = tk.Frame(self.body, bg=CANVAS, padx=22, pady=32)
        self.make_sheet()
        self.make_rail()
        root.bind("<Configure>", self.root_resize, add="+")
        self.answer.bind("<Configure>", lambda _: self.root.after_idle(self.fit_page))
        self.canvas.bind("<Configure>", self.resize)
        root.bind_all("<MouseWheel>", self.wheel, add="+")
        for event, delta in (("<Button-4>", -2), ("<Button-5>", 2)):
            root.bind_all(event, lambda e, d=delta: self.scroll(e, d), add="+")
        root.bind_all("<FocusIn>", self.keep_visible, add="+")
        self.sample("saved")

    def configure_styles(self):
        style = ttk.Style(self.root)
        style.theme_use("clam")
        style.configure(".", font=(self.family, 10))
        for name, background, foreground in (
            ("Action.TButton", BLUE, PAPER),
            ("Source.TButton", CANVAS, NAVY),
            ("Quiet.TButton", PAPER, MUTED),
        ):
            style.layout(
                name,
                [
                    (
                        "Button.padding",
                        {
                            "sticky": "nswe",
                            "children": [
                                (
                                    "Button.focus",
                                    {
                                        "sticky": "nswe",
                                        "children": [
                                            ("Button.label", {"sticky": "nswe"})
                                        ],
                                    },
                                )
                            ],
                        },
                    )
                ],
            )
            style.configure(
                name,
                background=background,
                foreground=foreground,
                anchor="w",
                font=(
                    self.family,
                    10,
                    "bold" if name.startswith("Action") else "normal",
                ),
                padding=(11, 7),
                focuscolor=foreground,
            )
        style.map(
            "Action.TButton",
            background=[("disabled", "#E0DDE8"), ("active", "#47379E")],
            foreground=[("disabled", "#514C59")],
        )
        style.map(
            "Source.TButton",
            background=[("selected", "#E4DFF7"), ("active", "#EBE8F1")],
            foreground=[("selected", BLUE)],
        )

    def make_menu(self):
        menu = tk.Menu(self.root)
        sample = tk.Menu(menu, tearoff=False)
        self.mod = (
            "Command"
            if self.root.tk.call("tk", "windowingsystem") == "aqua"
            else "Control"
        )
        key = "⌘" if self.mod == "Command" else "Ctrl+"
        self.file_menu = tk.Menu(menu, tearoff=False)
        self.file_menu.add_command(
            label="편집본 저장 (메모리)", command=self.save_draft, accelerator=key + "S"
        )
        self.file_menu.add_command(label="확정본 TXT 내보내기…", command=self.export)
        menu.add_cascade(label="파일", menu=self.file_menu)
        self.root.bind(f"<{self.mod}-s>", lambda _: self.save_draft())
        for title, action, letter in (
            ("저장된 v1부터 다시 보기", lambda: self.sample("saved"), "r"),
            ("13건이 적힌 검토 예시 열기", lambda: self.sample("blocked"), "b"),
        ):
            sample.add_command(
                label=title, command=action, accelerator=key + letter.upper()
            )
            self.root.bind(
                f"<{self.mod}-{letter}>", lambda _, callback=action: callback()
            )
        menu.add_cascade(label="예시", menu=sample)
        self.root.config(menu=menu)

    def label(self, parent, text, size, color=NAVY, bold=False, **kwargs):
        return tk.Label(
            parent,
            text=text,
            bg=parent.cget("bg"),
            fg=color,
            font=(self.family, size, "bold" if bold else "normal"),
            anchor="w",
            justify="left",
            **kwargs,
        )

    def make_sheet(self):
        self.heading = self.label(self.sheet, "", 10, MUTED)
        self.heading.pack(anchor="w")
        self.question = self.label(self.sheet, QUESTION, 20, bold=True)
        self.question.pack(fill="x", pady=(11, 23))
        self.question_width = font.Font(
            root=self.root, font=self.question.cget("font")
        ).measure(QUESTION)
        self.answer_label = self.label(self.sheet, "내 답변", 9, MUTED)
        self.answer_label.pack(anchor="w", pady=(0, 4))
        self.answer = tk.Text(
            self.sheet,
            wrap="word",
            undo=True,
            maxundo=100,
            height=8,
            width=1,
            bg=PAPER,
            fg=NAVY,
            font=(self.family, 12),
            relief="flat",
            highlightthickness=1,
            highlightbackground=PAPER,
            highlightcolor=BLUE,
            padx=4,
            insertbackground=BLUE,
            selectbackground="#DCD5F6",
            selectforeground=NAVY,
            pady=10,
            spacing2=5,
            spacing3=15,
            takefocus=True,
        )
        for key, operation in (
            (f"<{self.mod}-z>", "undo"),
            (f"<{self.mod}-Shift-Z>", "redo"),
            (f"<{self.mod}-y>", "redo"),
        ):
            self.answer.bind(key, lambda _, op=operation: self.edit_history(op))
        self.answer.bind("<<Modified>>", self.modified)
        self.answer.pack(fill="both", expand=True, pady=(4, 3))
        self.answer.tag_configure("linked", background="#E8E3FA", foreground="#382A79")
        self.answer.tag_configure(
            "issue", foreground=AMBER, background="#ffe9bb", underline=True
        )
        self.answer.bind("<Tab>", lambda _: self.move_focus(False))
        self.answer.bind("<Shift-Tab>", lambda _: self.move_focus(True))
        self.answer.bind("<ISO_Left_Tab>", lambda _: self.move_focus(True))
        count = tk.Frame(self.sheet, bg=PAPER)
        count.pack(fill="x")
        self.to_sources = ttk.Button(
            count,
            text="근거로 이동",
            style="Quiet.TButton",
            command=lambda: self.go_panel("evidence"),
        )
        self.usage = self.label(count, "", 9, MUTED)
        self.usage.pack(side="right")
        tk.Frame(self.sheet, height=1, bg=LINE).pack(fill="x", pady=(12, 0))
        strip = tk.Frame(self.sheet, bg=PAPER)
        strip.pack(fill="x", pady=(12, 0))
        self.status = self.label(strip, "", 10, BLUE, bold=True)
        self.status.pack(side="left")
        self.action = ttk.Button(strip, style="Action.TButton", command=self.advance)
        self.action.pack(side="right")
        self.back = ttk.Button(
            strip, text="편집으로", style="Quiet.TButton", command=self.resume_editing
        )
        self.hint = self.label(self.sheet, "", 9, MUTED)
        self.hint.pack(fill="x", pady=(7, 0))

    def resume_editing(self):
        if self.stage in ("review", "approved"):
            self.stage = "saved"
            self.exports = ""
            self.render()
            self.answer.focus_set()

    def edit_history(self, operation):
        if self.stage in ("saved", "dirty", "correct"):
            try:
                if operation == "undo":
                    self.answer.edit_undo()
                else:
                    self.answer.edit_redo()
            except tk.TclError:
                pass  # No earlier/later edit in this sample.
        return "break"

    def move_focus(self, backward):
        target = self.answer.tk_focusPrev() if backward else self.answer.tk_focusNext()
        target.focus_set()
        return "break"

    def root_resize(self, event):
        if event.widget == self.root:
            self.shell.set_compact(event.width < 1100)

    def go_write(self):
        self.shell.set_selection("write")
        self.answer.focus_set()
        self.canvas.yview_moveto(0)

    def go_panel(self, kind):
        self.shell.set_selection(kind)
        self.show_panel(kind)
        widget = self.refs[self.selected or 0] if kind == "evidence" else self.tool
        widget.focus_set()
        if self.narrow:
            self.root.after_idle(lambda: self.canvas.yview_moveto(1))

    def show_panel(self, kind):
        for name, panel in self.panels.items():
            if name == kind:
                panel.pack(fill="both", expand=True)
            else:
                panel.pack_forget()
            self.tabs[name].state(["selected" if name == kind else "!selected"])
        self.root.after_idle(self.fit_page)

    def make_rail(self):
        switches = tk.Frame(self.rail, bg=CANVAS)
        switches.pack(fill="x")
        self.tabs = {}
        for name, title, glyph in (
            ("evidence", "근거", "layers"),
            ("tools", "작성 도구", "wand-sparkles"),
        ):
            button = ttk.Button(
                switches,
                text=title,
                image=icon(switches, glyph, BLUE),
                compound="left",
                style="Source.TButton",
                command=lambda n=name: self.go_panel(n),
            )
            button.pack(side="left", padx=(0, 4))
            self.tabs[name] = button
        tk.Frame(self.rail, height=1, bg=LINE).pack(fill="x", pady=(12, 18))
        self.to_answer = ttk.Button(
            self.rail,
            text="본문으로 이동",
            style="Source.TButton",
            command=self.go_write,
        )
        self.panels = {key: tk.Frame(self.rail, bg=CANVAS) for key in self.tabs}
        evidence = self.panels["evidence"]
        self.compare_button = ttk.Button(
            evidence,
            text="  문장·근거 비교표 열기",
            image=icon(evidence, "book-open", BLUE),
            compound="left",
            style="Source.TButton",
            command=self.open_comparison,
        )
        self.compare_button.pack(fill="x", pady=(0, 17))
        self.label(evidence, "연결된 기록", 13, bold=True).pack(anchor="w", pady=(0, 9))
        self.refs = []
        for index, title in enumerate(TITLES):
            button = ttk.Button(
                evidence,
                text=f"{index + 1:02d}    {title}",
                style="Source.TButton",
                command=lambda n=index: self.select(n),
            )
            button.pack(fill="x", pady=1)
            self.refs.append(button)
        tk.Frame(evidence, height=1, bg=LINE).pack(fill="x", pady=(20, 18))
        self.label(
            evidence,
            "원문 발췌",
            10,
            bold=True,
            image=icon(evidence, "quote", BLUE),
            compound="left",
        ).pack(anchor="w")
        excerpt = tk.Frame(evidence, bg=CANVAS)
        excerpt.pack(fill="x", pady=(12, 8))
        tk.Frame(excerpt, width=2, bg=BLUE).pack(side="left", fill="y")
        self.quote = self.label(excerpt, "", 11)
        self.quote.pack(side="left", fill="x", expand=True, padx=(12, 0))
        self.citation = self.label(evidence, "", 9, MUTED)
        self.citation.pack(anchor="w", pady=(1, 10))
        self.link_state = self.label(evidence, "", 9, BLUE)
        self.link_state.pack(fill="x")
        self.retry = ttk.Button(
            evidence,
            text="수치 수정하기",
            style="Source.TButton",
            command=self.correct_number,
        )
        tools = self.panels["tools"]
        self.label(tools, "작성 작업", 13, bold=True).pack(anchor="w")
        self.label(tools, "자기소개서 초안 검토", 11).pack(anchor="w", pady=(8, 18))
        self.label(tools, "적용 스킬", 9, MUTED).pack(anchor="w")
        self.label(tools, "careerproof-resume", 11, bold=True).pack(
            anchor="w", pady=(4, 8)
        )
        self.tool = ttk.Button(
            tools,
            text="도구 입력 미리 보기",
            style="Source.TButton",
            command=self.open_tools,
        )
        self.tool.pack(anchor="w")
        self.label(tools, "로컬 미리 보기 · 외부 전송 없음", 9, MUTED).pack(
            anchor="w", pady=(10, 0)
        )
        self.show_panel("evidence")

    def open_comparison(self):
        def show_source(index):
            self.go_panel("evidence")
            self.select(index)
            self.refs[index].focus_set()
            if self.answer.tag_ranges("linked"):
                self.answer.see("linked.first")
            elif (
                index == 2
                and self.retry.winfo_manager()
                and self.answer.tag_ranges("issue")
            ):
                self.answer.see("issue.first")

        return open_comparison(
            self.root,
            text=self.current_text(),
            anchors=ANCHORS,
            titles=TITLES,
            facts=FACTS,
            source=SOURCE,
            initial=self.selected or 0,
            on_source=show_source,
        )

    def correct_number(self):
        if self.stage == "blocked":
            self.advance()
        self.go_write()
        if self.answer.tag_ranges("issue"):
            self.answer.see("issue.first")

    def resize(self, event):
        width = event.width
        self.canvas.itemconfigure(self.page_id, width=width)
        narrow = width < 820
        if narrow != self.narrow:
            self.narrow = narrow
            if narrow:
                self.to_sources.pack(side="left")
                self.to_answer.pack(
                    anchor="w",
                    before=self.panels[
                        next(k for k, v in self.panels.items() if v.winfo_manager())
                    ],
                )
            else:
                self.to_sources.pack_forget()
                self.to_answer.pack_forget()
            self.body.columnconfigure(0, weight=2, uniform="" if narrow else "cols")
            self.body.columnconfigure(
                1, weight=0 if narrow else 1, uniform="" if narrow else "cols"
            )
            self.body.rowconfigure(0, weight=1)
            self.sheet.configure(padx=24 if narrow else 45, pady=24 if narrow else 36)
            self.sheet.grid(
                row=0, column=0, sticky="nsew", padx=(0, 0 if narrow else 1)
            )
            self.rail.grid(
                row=1 if narrow else 0,
                column=0 if narrow else 1,
                sticky="nsew",
                pady=(1 if narrow else 0, 0),
            )
        writer = width if narrow else int(width * 2 / 3)
        line_width = writer - (58 if narrow else 100)
        self.question.configure(
            text=QUESTION
            if self.question_width <= line_width
            else QUESTION.replace("문제와 ", "문제와\n")
        )
        for label in (self.question, self.hint):
            label.configure(wraplength=max(170, writer - (58 if narrow else 100)))
        self.quote.configure(
            wraplength=max(175, (width if narrow else width // 3) - 52)
        )
        self.answer.configure(height=9 if narrow else 8)
        self.root.after_idle(self.fit_page)

    def fit_page(self):
        available = self.canvas.winfo_height()
        required = self.page.winfo_reqheight()
        self.canvas.itemconfigure(self.page_id, height=max(available, required))
        if required > available and not self.scrollbar.winfo_manager():
            self.scrollbar.pack(side="right", fill="y", before=self.canvas)
        elif required <= available and self.scrollbar.winfo_manager():
            self.scrollbar.pack_forget()

    def select(self, index):
        self.selected = index
        for n, button in enumerate(self.refs):
            button.state(["selected" if n == index else "!selected"])
        self.citation.configure(text=f"{SOURCE}   ·   기록 {index + 1:02d}")
        self.quote.configure(text=FACTS[index])
        self.refresh_link()

    def refresh_link(self):
        self.answer.tag_remove("linked", "1.0", "end")
        index = self.selected
        if index is None:
            return
        text = self.current_text()
        self.retry.pack_forget()
        passage = match_passage(text, ANCHORS[index])
        if passage.exact:
            start = text.index(passage.current)
            self.answer.tag_add(
                "linked", f"1.0+{start}c", f"1.0+{start + len(passage.current)}c"
            )
            self.link_state.configure(
                text="원문과 대조할 구절을 본문에 표시함", fg=BLUE
            )
        elif index == 2 and passage.status == "수치 다름":
            number = re.search(r"[0-9]+", passage.current)
            start = text.index(passage.current)
            number_span = (start + number.start(), start + number.end())
            self.link_state.configure(
                text=f"수치 불일치   답변 {number.group()}건 ↔ 원문 12건", fg=AMBER
            )
            if (
                self.stage in ("blocked", "correct")
                and self.issue(text)[1] == number_span
            ):
                self.retry.pack(anchor="w", pady=(6, 0))
        else:
            self.link_state.configure(
                text=passage.status + " · 직접 대조 필요", fg=MUTED
            )

    def sample(self, stage):
        sample = SAMPLE
        self.revisions = [sample]
        if stage == "blocked":
            self.revisions.append(sample.replace("12건", "13건"))
        self.version = f"v{len(self.revisions)}"
        self.approved_version = None
        self.approved_versions = set()
        self.approved_text = None
        self.exports = ""
        self.stage = stage
        self.answer.configure(state="normal")
        self.answer.delete("1.0", "end")
        self.answer.insert("1.0", self.revisions[-1])
        self.answer.edit_reset()
        self.answer.edit_modified(False)
        self.show_panel("evidence")
        self.select(2)
        self.render()
        self.canvas.yview_moveto(0)
        self.shell.set_selection("write")

    def current_text(self):
        return self.answer.get("1.0", "end-1c")

    def modified(self, _event):
        if not self.answer.edit_modified():
            return
        self.answer.edit_modified(False)
        if self.stage in ("saved", "dirty", "correct"):
            self.exports = ""
            self.stage = (
                "saved" if self.current_text() == self.revisions[-1] else "dirty"
            )
            self.render()

    def issue(self, text):
        if not text.strip():
            return "답변을 입력한 뒤 다시 검토하세요.", None
        if len(text) > 800:
            return (
                f"문항 한도를 {len(text) - 800}자 초과했습니다. 본문을 줄여 주세요.",
                None,
            )
        for number in re.finditer(r"\d+(?:[.,]\d+)*", text):
            if (
                number.group() != "12"
                or not re.search(r"회귀\s*테스트\s*$", text[: number.start()])
                or not re.match(r"\s*건", text[number.end() :])
            ):
                return (
                    f"답변의 수치 {number.group()}을 확인하세요. 기록 3의 수치는 회귀 테스트 12건입니다.",
                    number.span(),
                )
        return "", None

    def render(self):
        status, action = STAGES[self.stage]
        hint = ""
        draft = self.current_text()
        warning, span = self.issue(draft)
        problem = self.stage in ("blocked", "correct")
        editable = self.stage in ("saved", "dirty", "correct")
        self.heading.configure(
            text="  자기소개서    /    문항 1",
            image=icon(self.sheet, "file-text", MUTED),
            compound="left",
        )
        self.shell.set_revision(self.version)
        self.refresh_link()
        color = AMBER if problem else GREEN if self.stage == "approved" else BLUE
        version = f"{self.version}  ·  {status}"
        if self.approved_version and (
            self.approved_version != self.version or self.stage == "dirty"
        ):
            version += f"   /   확정본 {self.approved_version}"
        self.status.configure(text=version, fg=color)
        if self.stage in ("review", "approved"):
            self.back.pack(side="right", padx=(0, 6))
        else:
            self.back.pack_forget()
        if problem:
            hint = warning
            if self.stage == "correct":
                hint += " 본문에서 직접 수정하세요."
        elif self.stage == "review":
            hint = "아라비아 숫자와 글자 수를 확인했습니다. 사실과 기여 범위는 직접 대조하세요."
        elif (
            self.stage == "dirty"
            and warning
            and (not draft.strip() or len(draft) > 800)
        ):
            hint = warning
        self.hint.configure(text=self.exports or hint, fg=color if problem else MUTED)
        self.file_menu.entryconfigure(
            0,
            state="normal" if editable and draft != self.revisions[-1] else "disabled",
        )
        self.file_menu.entryconfigure(
            1, state="normal" if self.approved_text is not None else "disabled"
        )
        self.action.configure(text=action)
        self.action.state(["disabled"] if self.stage == "correct" else ["!disabled"])
        self.answer.configure(state="normal" if editable else "disabled")
        self.answer_label.configure(
            text="내 답변" if editable else "내 답변   ·   읽기 전용"
        )
        self.answer.tag_remove("issue", "1.0", "end")
        if problem and span:
            self.answer.tag_add("issue", f"1.0+{span[0]}c", f"1.0+{span[1]}c")
        self.usage.configure(
            text=f"{len(draft)} / 800자 · 공백 포함",
            fg=AMBER if len(draft) > 800 else MUTED,
        )
        self.root.after_idle(self.fit_page)

    def save_draft(self):
        if (
            self.stage in ("saved", "dirty", "correct")
            and self.current_text() != self.revisions[-1]
        ):
            self.advance()

    def advance(self):
        draft = self.current_text()
        if self.stage == "approved":
            self.export()
            return
        if self.stage in ("dirty", "correct", "saved") and draft != self.revisions[-1]:
            self.answer.edit_separator()
            self.revisions.append(draft)
            self.version = f"v{len(self.revisions)}"
            self.stage = "saved"
        elif self.stage == "saved":
            issue, span = self.issue(draft)
            self.stage = "blocked" if issue else "review"
            if span:
                self.select(2)
        elif self.stage == "review":
            self.approved_version = self.version
            self.approved_versions.add(self.version)
            self.approved_text = self.revisions[-1]
            self.stage = "approved"
        elif self.stage == "blocked":
            self.stage = "correct"
        self.render()
        if self.stage == "correct":
            self.answer.focus_set()
            if self.answer.tag_ranges("issue"):
                self.answer.tag_add("sel", "issue.first", "issue.last")
                self.answer.mark_set("insert", "issue.last")
                self.answer.see("issue.first")

    def export(self):
        if self.approved_text is None:
            return
        name = filedialog.asksaveasfilename(
            parent=self.root,
            title="확정 답변 내보내기",
            defaultextension=".txt",
            initialfile=f"가상정밀_자기소개서_{self.approved_version}.txt",
            filetypes=[("텍스트 문서", "*.txt")],
        )
        if not name:
            return
        try:
            Path(name).write_bytes(self.approved_text.encode("utf-8"))
        except OSError as error:
            messagebox.showerror("저장 실패", str(error), parent=self.root)
            return
        self.exports = f"TXT 저장 완료 · {os.path.basename(name)}"
        self.hint.configure(text=self.exports)

    def history(self):
        self.shell.set_selection("history")
        win = tk.Toplevel(self.root)
        win.title("문서 이력 · CareerProof")
        win.transient(self.root)
        win.configure(bg=PAPER, padx=22, pady=18)
        win.geometry("590x420")
        self.label(win, "문서 이력", 16, bold=True).pack(anchor="w", pady=(0, 14))
        chooser = ttk.Combobox(
            win,
            state="readonly",
            values=[
                f"v{n}   ·   "
                + ("확정본" if f"v{n}" in self.approved_versions else "저장본")
                for n in range(len(self.revisions), 0, -1)
            ],
        )
        chooser.pack(anchor="w")
        chooser.current(0)
        preview = tk.Text(
            win,
            width=1,
            height=1,
            wrap="word",
            bg=PAPER,
            fg=NAVY,
            relief="flat",
            font=(self.family, 12),
            spacing3=12,
        )
        preview.pack(fill="both", expand=True, pady=16)

        def read(_event=None):
            preview.config(state="normal")
            preview.delete("1.0", "end")
            preview.insert("1.0", self.revisions[-1 - chooser.current()])
            preview.config(state="disabled")

        def close():
            win.destroy()
            self.go_write()

        chooser.bind("<<ComboboxSelected>>", read)
        read()
        ttk.Button(win, text="닫기", command=close).pack(anchor="e")
        win.bind("<Escape>", lambda _: close())
        win.protocol("WM_DELETE_WINDOW", close)
        win.grab_set()
        chooser.focus_set()

    def open_tools(self):
        if self.tools_window and self.tools_window.winfo_exists():
            self.tools_window.lift()
            self.tools_window.focus_set()
            return
        win = tk.Toplevel(self.root)
        self.tools_window = win
        win.title("도구에 보낼 내용 · CareerProof")
        win.geometry("580x470")
        win.transient(self.root)
        win.grab_set()
        frame = tk.Frame(win, bg=PAPER, padx=18, pady=16)
        frame.pack(fill="both", expand=True)
        self.label(frame, "도구에 보낼 내용", 17, bold=True).pack(anchor="w")
        self.label(
            frame,
            "MCP·작성 스킬 입력 예시입니다. 외부 도구 호출은 실행하지 않습니다.",
            10,
            MUTED,
            wraplength=430,
        ).pack(anchor="w", pady=(4, 12))
        content = tk.Frame(frame, bg=PAPER)
        content.pack(fill="both", expand=True)
        text = tk.Text(
            content,
            font=(self.family, 11),
            bg=CANVAS,
            fg=NAVY,
            padx=10,
            pady=8,
            wrap="char",
            width=1,
            height=2,
            relief="flat",
            highlightthickness=1,
            highlightcolor=BLUE,
        )
        sb = ttk.Scrollbar(content, command=text.yview)
        sb.pack(side="right", fill="y")
        text.configure(yscrollcommand=sb.set)
        text.pack(fill="both", expand=True)
        text.insert(
            "end",
            f"작성 스킬 · 근거 기반 자기소개서 작성\n스킬 ID · careerproof-resume\n\n선택 문항 · Q-001 · 800자 이내\n{QUESTION}\n\n연결한 근거\n",
        )
        for n, fact in enumerate(FACTS, 1):
            text.insert("end", f"\nF-{n:03d} · 기록 {n}\n{fact}\n")
        text.insert("end", f"\n검토할 답변 · {self.version}\n{self.current_text()}")
        skill_path = (
            Path(__file__).resolve().parents[2] / "skills/careerproof-resume/SKILL.md"
        )
        try:
            skill = skill_path.read_text(encoding="utf-8")
            guidance = skill.split("## self_intro", 1)[1].split("## ", 1)[0].strip()
        except (OSError, IndexError):
            guidance = "자기소개서 지침 원문을 읽을 수 없습니다."
        text.insert("end", f"\n\n자기소개서 지침 · careerproof-resume\n{guidance}")
        text.configure(state="disabled")

        def close():
            win.destroy()
            self.tool.focus_set()

        button = ttk.Button(frame, text="닫기", command=close)
        button.pack(anchor="e", pady=(12, 0))

        def focus_close(_event):
            button.focus_set()
            return "break"

        text.bind("<Tab>", focus_close)
        text.bind("<Shift-Tab>", focus_close)
        text.bind("<ISO_Left_Tab>", focus_close)
        button.focus_set()
        win.bind("<Escape>", lambda _: close())
        win.protocol("WM_DELETE_WINDOW", close)

    def scroll(self, event, delta):
        if event.widget.winfo_toplevel() == self.root and event.widget != self.answer:
            self.canvas.yview_scroll(delta, "units")

    def wheel(self, event):
        self.scroll(event, -1 if event.delta > 0 else 1)

    def keep_visible(self, event):
        widget = event.widget
        if widget not in [
            self.answer,
            self.action,
            self.back,
            *self.refs,
            self.tool,
            self.to_sources,
            self.to_answer,
        ]:
            return
        top = widget.winfo_rooty() - self.canvas.winfo_rooty()
        bottom = top + widget.winfo_height() - self.canvas.winfo_height()
        delta = top - 5 if top < 0 else bottom + 5 if bottom > 0 else 0
        if delta:
            self.canvas.yview_moveto(
                (self.canvas.canvasy(0) + delta) / max(1, self.page.winfo_height())
            )


if __name__ == "__main__":
    window = tk.Tk()
    Workbench(window)
    window.mainloop()
