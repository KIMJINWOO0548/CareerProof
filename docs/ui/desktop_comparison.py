"""Native comparison of answer passages and their source records."""

import re
import tkinter as tk
from dataclasses import dataclass
from tkinter import font, ttk

if __package__:
    from .desktop_icons import icon
else:
    from desktop_icons import icon

NAVY, BLUE, PAPER = "#211F2B", "#5748BE", "#FDFCF9"
CANVAS, LINE, MUTED = "#F3F2F7", "#DFDDE6", "#666271"
SELECTED, GREEN, AMBER = "#EBE7FA", "#236345", "#744900"


@dataclass(frozen=True)
class Passage:
    current: str
    status: str
    description: str
    exact: bool = False


def match_passage(text, anchor):
    """Find a unique linked phrase, or describe why it needs review."""
    start = text.find(anchor) if anchor else -1
    if start >= 0:
        if text.find(anchor, start + 1) >= 0:
            return Passage(
                anchor,
                "연결 위치 확인",
                "같은 문구가 여러 곳에 있습니다. 편집기에서 기록을 연결할 위치를 확인하세요.",
            )
        return Passage(
            anchor, "문구 일치", "연결된 문구가 답변에서 한 번 발견되었습니다.", True
        )

    # Only suggest a changed number when every surrounding character still agrees.
    if re.search(r"[0-9]", anchor):
        parts = re.split(r"[0-9]+", anchor)
        pattern = r"[0-9]+".join(re.escape(part) for part in parts)
        if not parts[0]:
            pattern = r"(?<![0-9])" + pattern
        if not parts[-1]:
            pattern += r"(?![0-9])"
        matches = list(re.finditer(pattern, text))
        if len(matches) == 1:
            return Passage(
                matches[0].group(),
                "수치 다름",
                "원문 수치와 답변 문구를 편집기에서 확인하세요.",
            )
        if matches:
            return Passage(
                "",
                "연결 위치 확인",
                "수치가 바뀐 후보가 여러 곳에 있습니다. 편집기에서 연결할 위치를 확인하세요.",
            )
    return Passage(
        "",
        "연결 위치 확인",
        "연결된 문구의 위치를 찾을 수 없습니다. 편집기에서 수정되었거나 삭제되었는지 확인하세요.",
    )


class _Comparison:
    def __init__(
        self, parent, text, anchors, titles, facts, source, initial, on_source
    ):
        self.records = tuple(zip(anchors, titles, facts, strict=True))
        self.passages = tuple(match_passage(text, row[0]) for row in self.records)
        self.source = source
        self.on_source = on_source
        self.selected = initial if initial is not None else 0
        if not 0 <= self.selected < len(self.records):
            self.selected = 0
        self.detail_open = False
        self.narrow = False
        self.rows = []

        self.window = window = tk.Toplevel(parent, background=PAPER)
        window.withdraw()
        window.title("CareerProof · 문장·근거 비교표")
        window.transient(parent)
        window.protocol("WM_DELETE_WINDOW", window.destroy)
        window.bind("<Escape>", self.escape)
        families = set(font.families(window))
        self.family = next(
            (
                name
                for name in (
                    "맑은 고딕",
                    "Malgun Gothic",
                    "Apple SD Gothic Neo",
                    "Noto Sans CJK KR",
                )
                if name in families
            ),
            font.nametofont("TkDefaultFont", root=window).actual("family"),
        )
        self.configure_styles()

        header = tk.Frame(window, background=PAPER, padx=22, pady=14)
        header.pack(fill="x")
        controls = tk.Frame(header, background=PAPER)
        controls.pack(side="right", anchor="n")
        heading = tk.Frame(header, background=PAPER)
        heading.pack(side="left", fill="x", expand=True)
        self.label(heading, "문장·근거 비교표", size=18, bold=True).pack(anchor="w")
        issues = sum(not passage.exact for passage in self.passages)
        self.note = self.label(
            heading,
            f"연결 기록 {len(self.records)}개 · 확인 필요 {issues}개",
            color=MUTED,
        )
        self.note.pack(fill="x", pady=(3, 0))

        ttk.Button(
            controls, text="닫기", style="Quiet.TButton", command=window.destroy
        ).pack(side="right")
        self.show_button = ttk.Button(
            controls,
            text="출처 보기",
            image=icon(window, "book-open", BLUE),
            compound="left",
            command=self.show_detail,
            style="Source.TButton",
        )
        if self.records:
            self.show_button.pack(side="right", padx=(0, 8))

        self.body = tk.Frame(window, background=LINE, padx=1, pady=1)
        self.body.pack(fill="both", expand=True, padx=22, pady=(0, 18))
        self.body.rowconfigure(0, weight=1)
        self.body.columnconfigure(0, weight=3)
        self.table = tk.Frame(self.body, background=PAPER)
        self.make_table()
        self.detail = tk.Frame(self.body, background=CANVAS, padx=16, pady=12)
        self.make_detail()

        window.bind("<Configure>", self.resize)
        self.table.bind("<Configure>", self.wrap_rows)
        self.paint_selection()
        self.place_window(parent)

    def configure_styles(self):
        style = ttk.Style(self.window)
        if style.configure("Action.TButton"):
            return
        style.theme_use("clam")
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
                            "sticky": "nsew",
                            "children": [
                                (
                                    "Button.focus",
                                    {
                                        "sticky": "nsew",
                                        "children": [
                                            ("Button.label", {"sticky": "nsew"}),
                                        ],
                                    },
                                ),
                            ],
                        },
                    ),
                ],
            )
            style.configure(
                name,
                background=background,
                foreground=foreground,
                padding=(10, 6),
                font=(self.family, 10),
                focuscolor=foreground,
            )
            style.map(
                name,
                background=[("active", "#47379E" if background == BLUE else SELECTED)],
            )

    def label(self, parent, text, *, bg=PAPER, color=NAVY, size=10, bold=False):
        return tk.Label(
            parent,
            text=text,
            bg=bg,
            fg=color,
            font=(self.family, size, "bold" if bold else "normal"),
            justify="left",
            anchor="w",
        )

    def make_table(self):
        headings = tk.Frame(self.table, background=CANVAS)
        headings.pack(fill="x")
        for column, (text, weight) in enumerate(
            (("참조", 0), ("답변 문구", 5), ("연결 기록", 3), ("연결 상태", 2))
        ):
            headings.columnconfigure(
                column,
                weight=weight,
                uniform="data" if weight else "",
                minsize=52 if not weight else 0,
            )
            self.label(headings, text, bg=CANVAS, bold=True).grid(
                row=0, column=column, sticky="nsew", padx=7, pady=9
            )
        if not self.records:
            self.label(self.table, "연결된 기록이 없습니다.", color=MUTED).pack(
                padx=12, pady=16
            )
        for index, ((_, title, _), passage) in enumerate(
            zip(self.records, self.passages)
        ):
            row = tk.Frame(self.table, background=PAPER)
            row.pack(fill="x")
            tk.Frame(self.table, background=LINE, height=1).pack(fill="x")
            row.rowconfigure(0, minsize=58)
            for column, weight in enumerate((0, 5, 3, 2)):
                row.columnconfigure(
                    column,
                    weight=weight,
                    uniform="data" if weight else "",
                    minsize=52 if not weight else 0,
                )
            button = tk.Button(
                row,
                text=f"[{index + 1}]",
                command=lambda i=index: self.open_row(i),
                font=(self.family, 10, "bold"),
                fg=BLUE,
                bg=PAPER,
                activeforeground=NAVY,
                activebackground=SELECTED,
                relief="flat",
                bd=0,
                highlightthickness=1,
                highlightcolor=BLUE,
                highlightbackground=PAPER,
                padx=7,
                takefocus=True,
            )
            button.grid(row=0, column=0, padx=7, sticky="nsew", pady=9)
            button.bind("<FocusIn>", lambda _, i=index: self.select(i))
            button.bind("<Return>", lambda _, i=index: self.open_row(i))
            button.bind("<Up>", lambda _, i=index: self.step(i, -1))
            button.bind("<Down>", lambda _, i=index: self.step(i, 1))
            cells = []
            for column, (value, color) in enumerate(
                (
                    (passage.current or "연결 문구를 찾을 수 없음", NAVY),
                    (title, NAVY),
                    (passage.status, GREEN if passage.exact else AMBER),
                ),
                1,
            ):
                label = self.label(row, value, color=color, bold=column == 3)
                label.grid(row=0, column=column, sticky="nsew", padx=7, pady=9)
                label.bind("<Button-1>", lambda _, i=index: self.open_row(i))
                cells.append(label)
            self.rows.append((row, button, cells))

    def make_detail(self):
        bar = tk.Frame(self.detail, background=CANVAS)
        bar.pack(fill="x")
        self.label(bar, "출처 상세", bg=CANVAS, bold=True, size=12).pack(side="left")
        self.back = ttk.Button(
            bar, text="표로 돌아가기", style="Source.TButton", command=self.close_detail
        )
        self.back.pack(side="right")
        content = tk.Frame(self.detail, background=CANVAS)
        content.pack(fill="both", expand=True, pady=12)
        self.quote = tk.Text(
            content,
            width=1,
            height=4,
            wrap="word",
            state="disabled",
            background=CANVAS,
            foreground=NAVY,
            font=(self.family, 10),
            relief="flat",
            padx=1,
            pady=2,
            highlightthickness=1,
            highlightcolor=BLUE,
            highlightbackground=CANVAS,
            takefocus=True,
            spacing3=4,
        )
        scroll = ttk.Scrollbar(content, orient="vertical", command=self.quote.yview)
        self.quote.pack(side="left", fill="both", expand=True)

        def show_scroll(first, last):
            if float(first) > 0 or float(last) < 1:
                if not scroll.winfo_manager():
                    scroll.pack(side="right", fill="y", before=self.quote)
            else:
                scroll.pack_forget()
            scroll.set(first, last)

        self.quote.configure(yscrollcommand=show_scroll)
        self.quote.tag_configure("title", font=(self.family, 13, "bold"))
        self.quote.tag_configure(
            "caption", foreground=MUTED, font=(self.family, 9, "bold")
        )
        self.quote.tag_configure("section", spacing1=10)
        self.quote.tag_configure("warning", foreground=AMBER, spacing1=10)
        self.quote.tag_configure(
            "comparison", foreground=AMBER, font=(self.family, 11, "bold"), spacing1=10
        )
        ttk.Button(
            self.detail,
            text="편집기에서 보기",
            style="Action.TButton",
            command=self.return_to_editor,
        ).pack(anchor="w")

    def select(self, index):
        self.selected = index
        self.paint_selection()
        if self.detail_open:
            self.update_detail()

    def open_row(self, index):
        self.select(index)
        self.show_detail()
        return "break"

    def step(self, index, delta):
        next_index = (index + delta) % len(self.rows)
        self.select(next_index)
        self.rows[next_index][1].focus_set()
        return "break"

    def paint_selection(self):
        for index, (row, button, cells) in enumerate(self.rows):
            bg = SELECTED if index == self.selected else PAPER
            row.configure(background=bg)
            button.configure(background=bg, highlightbackground=bg)
            for cell in cells:
                cell.configure(background=bg)

    def show_detail(self):
        if self.records:
            self.detail_open = True
            self.redraw()
            self.update_detail()
            self.back.focus_set()

    def update_detail(self):
        index = self.selected
        anchor, title, fact = self.records[index]
        passage = self.passages[index]
        self.quote.configure(state="normal")
        self.quote.delete("1.0", "end")
        self.quote.insert("end", f"[{index + 1}] {title}\n", "title")
        self.quote.insert("end", f"{self.source}\n", "caption")
        original_counts = re.findall(r"[0-9]+건", anchor)
        current_counts = re.findall(r"[0-9]+건", passage.current)
        numeric = (
            passage.status == "수치 다름"
            and len(original_counts) == len(current_counts) == 1
            and anchor in fact
        )
        if numeric:
            self.quote.insert(
                "end",
                f"현재 답변 {current_counts[0]}  /  원문 {original_counts[0]}\n",
                "comparison",
            )
        for caption, value in (
            ("기록 원문", fact),
            ("현재 답변 문구", passage.current or "위치를 특정할 수 없습니다."),
        ):
            self.quote.insert("end", f"{caption}\n", ("caption", "section"))
            self.quote.insert("end", f"{value}\n")
        if not passage.exact:
            self.quote.insert("end", passage.description, "warning")
        self.quote.configure(state="disabled")
        self.quote.yview_moveto(0)

    def close_detail(self):
        self.detail_open = False
        self.redraw()
        self.rows[self.selected][1].focus_set()

    def return_to_editor(self):
        self.window.destroy()
        self.on_source(self.selected)

    def escape(self, _event):
        if self.detail_open:
            self.close_detail()
        else:
            self.window.destroy()
        return "break"

    def resize(self, event):
        if event.widget is self.window:
            narrow = event.width < 910
            if narrow != self.narrow:
                self.narrow = narrow
                self.redraw()

    def wrap_rows(self, event):
        width = max(100, event.width - 48)
        for _, _, cells in self.rows:
            for label, weight in zip(cells, (5, 3, 2)):
                label.configure(wraplength=max(44, width * weight // 10 - 14))

    def redraw(self):
        self.body.columnconfigure(1, weight=0, minsize=0)
        self.detail.grid_remove()
        self.table.grid_remove()
        if not (self.narrow and self.detail_open):
            self.table.grid(row=0, column=0, sticky="nsew")
        if self.detail_open and self.narrow:
            self.detail.grid(row=0, column=0, sticky="nsew")
        elif self.detail_open:
            self.body.columnconfigure(1, weight=2, minsize=280)
            self.detail.grid(row=0, column=1, sticky="nsew", padx=(1, 0))
        if self.detail_open:
            self.show_button.pack_forget()
        elif self.records and not self.show_button.winfo_manager():
            self.show_button.pack(side="right", padx=(0, 8))

    def place_window(self, parent):
        parent.update_idletasks()
        screen_w = parent.winfo_screenwidth()
        screen_h = parent.winfo_screenheight()
        width, height = min(1040, screen_w - 40), min(470, screen_h - 100)
        left = parent.winfo_rootx() + (parent.winfo_width() - width) // 2
        top = parent.winfo_rooty() + (parent.winfo_height() - height) // 2
        left = max(0, min(left, screen_w - width - 16))
        top = max(0, min(top, screen_h - height - 75))
        self.window.geometry(f"{width}x{height}+{left}+{top}")
        self.window.minsize(min(450, width), min(375, height))
        self.narrow = width < 910
        self.redraw()
        self.window.deiconify()
        self.window.wait_visibility()
        self.window.grab_set()
        if self.rows:
            self.rows[self.selected][1].focus_set()


def open_comparison(
    parent, *, text, anchors, titles, facts, source, initial, on_source
):
    """Open a transient comparison over a snapshot of the answer and source text."""
    return _Comparison(
        parent, text, anchors, titles, facts, source, initial, on_source
    ).window
