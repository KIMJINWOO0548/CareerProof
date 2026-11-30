"""Project navigation and keyboard commands for the CareerProof design study."""

import tkinter as tk
from tkinter import font

if __package__:
    from .desktop_icons import icon
else:
    from desktop_icons import icon


SIDEBAR = "#EDECF1"
SIDEBAR_TEXT = "#282433"
MUTED = "#686373"
HOVER = "#E5E2EB"
SELECTED = "#DED9EE"
VIOLET = "#5943A5"
PAPER = "#FDFCF9"
INK = "#211F2B"
FAINT = "#676474"
LINE = "#E0DEE6"


class WorkspaceShell:
    def __init__(self, root, on_write, on_evidence, on_tools, on_history):
        self.root = root
        installed = set(font.families(root))
        self.family = next(
            (
                f
                for f in (
                    "Malgun Gothic",
                    "맑은 고딕",
                    "Apple SD Gothic Neo",
                    "Noto Sans CJK KR",
                )
                if f in installed
            ),
            font.nametofont("TkDefaultFont").actual("family"),
        )
        self.routes = (
            ("write", "문항 작성", "notebook-pen", on_write),
            ("evidence", "연결 근거", "layers", on_evidence),
            ("tools", "작성 도구", "wand-sparkles", on_tools),
            ("history", "버전 이력", "history", on_history),
        )
        self.selection = "write"
        self.auto_compact = False
        self.user_compact = False
        self.compact = None
        self.palette = None
        self.tip = None
        self.tip_timer = None
        self.mod = (
            "Command" if root.tk.call("tk", "windowingsystem") == "aqua" else "Control"
        )
        self.key_label = "⌘ K" if self.mod == "Command" else "Ctrl K"

        self.base = tk.Frame(root, bg=PAPER)
        self.base.pack(fill="both", expand=True)
        self.sidebar = tk.Frame(self.base, bg=SIDEBAR, width=198)
        self.sidebar.pack(side="left", fill="y")
        self.sidebar.pack_propagate(False)
        main = tk.Frame(self.base, bg=PAPER)
        main.pack(side="left", fill="both", expand=True)

        self.brand = tk.Frame(self.sidebar, bg=SIDEBAR, height=57)
        self.brand.pack(fill="x")
        self.brand.pack_propagate(False)
        self.mark = tk.Label(
            self.brand, image=icon(root, "layers", VIOLET, 24), bg=SIDEBAR
        )
        self.mark.pack(side="left", padx=(18, 8))
        self.wordmark = self.label(
            self.brand, "CareerProof", 14, SIDEBAR_TEXT, bold=True
        )
        self.wordmark.pack(side="left")
        tk.Frame(self.sidebar, bg="#D7D4DF", height=1).pack(fill="x", padx=16)

        self.project = tk.Frame(self.sidebar, bg=SIDEBAR, height=79)
        self.project.pack(fill="x")
        self.project.pack_propagate(False)
        self.project_icon = tk.Label(
            self.project,
            bg="#E0DCE8",
            image=icon(root, "folder", "#5C526E", 18),
            padx=7,
            pady=7,
        )
        self.project_icon.pack(side="left", padx=(16, 9))
        self.project_text = tk.Frame(self.project, bg=SIDEBAR)
        self.project_text.pack(side="left")
        self.label(self.project_text, "지원 프로젝트", 8, MUTED).pack(anchor="w")
        self.label(self.project_text, "가상정밀", 11, SIDEBAR_TEXT, bold=True).pack(
            anchor="w"
        )

        self.nav = tk.Frame(self.sidebar, bg=SIDEBAR)
        self.nav.pack(fill="x", padx=8)
        self.nav_buttons = {}
        self.indicators = {}
        for name, title, symbol, callback in self.routes:
            row = tk.Frame(self.nav, bg=SIDEBAR, height=38)
            row.pack(fill="x", pady=1)
            row.pack_propagate(False)
            indicator = tk.Frame(row, width=3, bg=SIDEBAR)
            indicator.pack(side="left", fill="y", pady=8)
            self.indicators[name] = indicator
            button = self.flat_button(row, title, symbol, callback)
            button.pack(side="left", fill="both", expand=True)
            self.nav_buttons[name] = button
            button.bind("<Enter>", lambda e, key=name: self.hover(key, True), add="+")
            button.bind("<Leave>", lambda e, key=name: self.hover(key, False), add="+")
        self.quick = self.flat_button(
            self.sidebar, "빠른 이동", "search", self.open_commands
        )
        self.quick.pack(side="bottom", fill="x", padx=10, pady=(0, 16))
        self.quick_key = self.label(self.quick, self.key_label, 8, MUTED)
        self.quick_key.place(relx=1, rely=0.5, x=-8, anchor="e")
        self.quick_key.bind("<Button-1>", lambda e: self.open_commands())

        bar = tk.Frame(main, bg=PAPER, height=57)
        bar.pack(fill="x")
        bar.pack_propagate(False)
        self.collapse = tk.Button(
            bar,
            image=icon(root, "panel-left", FAINT, 17),
            text="탐색 폭 전환",
            command=self.toggle_nav,
            bg=PAPER,
            activebackground="#EBE9F0",
            relief="flat",
            bd=0,
            highlightthickness=1,
            highlightbackground=PAPER,
            highlightcolor="#6755B7",
            padx=5,
            pady=4,
            cursor="hand2",
        )
        self.collapse.pack(side="left", padx=(15, 11))
        self.crumb = self.label(bar, "장비 제어 소프트웨어 개발", 10, FAINT)
        self.crumb.pack(side="left")
        self.divider = tk.Label(
            bar, bg=PAPER, image=icon(root, "chevron-right", "#918B9B", 14)
        )
        self.divider.pack(side="left", padx=6)
        self.doc_crumb = self.label(bar, "자기소개서", 10, INK, bold=True)
        self.doc_crumb.pack(side="left")
        self.rev = tk.Button(
            bar,
            text="v1",
            image=icon(root, "history", FAINT, 16),
            compound="left",
            command=on_history,
            font=(self.family, 10),
            bg=PAPER,
            fg=FAINT,
            activebackground="#EBE9F0",
            relief="flat",
            bd=0,
            highlightbackground=PAPER,
            highlightcolor="#6755B7",
            padx=7,
            pady=3,
            cursor="hand2",
        )
        self.rev.pack(side="right", padx=15)
        tk.Frame(main, bg=LINE, height=1).pack(fill="x")
        self.content = tk.Frame(main, bg=PAPER)
        self.content.pack(fill="both", expand=True)
        root.bind(f"<{self.mod}-k>", self.open_commands, add="+")
        self.set_compact(False)

    def label(self, parent, text, size, color, bold=False):
        return tk.Label(
            parent,
            text=text,
            bg=parent.cget("bg"),
            fg=color,
            bd=0,
            font=(self.family, size, "bold" if bold else "normal"),
            anchor="w",
        )

    def flat_button(self, parent, title, symbol, callback):
        button = tk.Button(
            parent,
            text=title,
            image=icon(self.root, symbol, MUTED, 17),
            compound="left",
            command=callback,
            font=(self.family, 10),
            anchor="w",
            padx=10,
            pady=6,
            fg=MUTED,
            bg=SIDEBAR,
            activebackground=HOVER,
            activeforeground=SIDEBAR_TEXT,
            bd=0,
            relief="flat",
            highlightthickness=1,
            highlightbackground=SIDEBAR,
            highlightcolor=VIOLET,
            cursor="hand2",
        )
        button.bind("<Return>", lambda e: button.invoke())
        button.bind("<Enter>", lambda e: self.queue_tip(button, title))
        button.bind("<Leave>", lambda e: self.clear_tip())
        button.bind("<ButtonPress-1>", lambda e: self.clear_tip())
        return button

    def clear_tip(self):
        if self.tip_timer:
            self.root.after_cancel(self.tip_timer)
            self.tip_timer = None
        if self.tip:
            self.tip.destroy()
            self.tip = None

    def queue_tip(self, button, title):
        self.clear_tip()
        if not self.compact:
            return

        def show():
            self.tip_timer = None
            self.tip = tk.Toplevel(self.root, bg=SIDEBAR)
            self.tip.overrideredirect(True)
            self.tip.geometry(
                f"+{button.winfo_rootx() + button.winfo_width() + 4}+{button.winfo_rooty() + 4}"
            )
            self.label(self.tip, title, 9, SIDEBAR_TEXT).pack(padx=8, pady=4)

        self.tip_timer = self.root.after(450, show)

    def hover(self, key, active):
        if key != self.selection:
            self.nav_buttons[key].configure(bg=HOVER if active else SIDEBAR)

    def set_selection(self, name):
        self.selection = name
        for key, _, symbol, _ in self.routes:
            selected = key == name
            self.nav_buttons[key].configure(
                bg=SELECTED if selected else SIDEBAR,
                highlightbackground=SELECTED if selected else SIDEBAR,
                fg=SIDEBAR_TEXT if selected else MUTED,
                image=icon(self.root, symbol, VIOLET if selected else MUTED, 17),
            )
            self.indicators[key].configure(bg=VIOLET if selected else SIDEBAR)

    def set_revision(self, value):
        self.rev.configure(text="  " + value)

    def toggle_nav(self):
        if self.auto_compact:
            self.open_commands()
        else:
            self.user_compact = not self.user_compact
            self.set_compact(False)

    def set_compact(self, narrow):
        self.auto_compact = narrow
        compact = narrow or self.user_compact
        if self.compact == compact:
            return
        self.clear_tip()
        self.compact = compact
        self.sidebar.configure(width=56 if compact else 192)
        buttons = [*self.nav_buttons.values(), self.quick]
        for button in buttons:
            button.configure(
                compound="none" if compact else "left",
                anchor="center" if compact else "w",
                padx=3 if compact else 10,
            )
        self.mark.pack_configure(padx=(16, 0) if compact else (18, 8))
        self.project_icon.pack_configure(padx=(11, 0) if compact else (16, 9))
        if compact:
            self.wordmark.pack_forget()
            self.project_text.pack_forget()
            self.quick_key.place_forget()
            self.crumb.pack_forget()
            self.divider.pack_forget()
        else:
            self.wordmark.pack(side="left")
            self.project_text.pack(side="left")
            self.quick_key.place(relx=1, rely=0.5, x=-8, anchor="e")
            self.crumb.pack(side="left", before=self.doc_crumb)
            self.divider.pack(side="left", padx=6, before=self.doc_crumb)
        self.set_selection(self.selection)

    def open_commands(self, _event=None):
        if self.palette and self.palette.winfo_exists():
            self.palette.lift()
            self.search.focus_set()
            return "break"
        win = self.palette = tk.Toplevel(self.root, bg=PAPER)
        win.title("빠른 이동")
        win.transient(self.root)
        win.resizable(False, False)
        width = min(440, self.root.winfo_width() - 24)
        x = self.root.winfo_rootx() + (self.root.winfo_width() - width) // 2
        y = self.root.winfo_rooty() + 75
        win.geometry(f"{width}x260+{max(x, 0)}+{max(y, 0)}")
        before = self.root.focus_get()
        query = tk.StringVar(master=win)
        searchbar = tk.Frame(win, bg=PAPER)
        searchbar.pack(fill="x", padx=20, pady=(17, 12))
        tk.Label(searchbar, image=icon(self.root, "search", FAINT, 18), bg=PAPER).pack(
            side="left"
        )
        self.search = tk.Entry(
            searchbar,
            textvariable=query,
            font=(self.family, 12),
            bg=PAPER,
            fg=INK,
            relief="flat",
            insertbackground=INK,
            width=1,
        )
        self.search.pack(side="left", fill="x", expand=True, padx=9)
        tk.Frame(win, bg=LINE, height=1).pack(fill="x")
        choices = tk.Listbox(
            win,
            font=(self.family, 11),
            bg=PAPER,
            fg=INK,
            activestyle="none",
            selectbackground="#E7E3F5",
            selectforeground=INK,
            relief="flat",
            highlightthickness=0,
            exportselection=False,
        )
        choices.pack(fill="both", expand=True, padx=18, pady=(10, 3))
        feedback = self.label(win, "", 9, FAINT)
        feedback.pack(anchor="w", padx=18, pady=(0, 10))
        matches = []

        def filter_rows(*_):
            matches[:] = [
                row
                for row in self.routes
                if query.get().strip().casefold() in row[1].casefold()
            ]
            choices.delete(0, "end")
            for row in matches:
                choices.insert("end", row[1])
            if matches:
                choices.selection_set(0)
            feedback.configure(
                text="방향키로 이동 · Enter로 열기"
                if matches
                else "일치하는 항목이 없습니다."
            )

        def close(_=None):
            win.destroy()
            self.palette = None
            if before and before.winfo_exists():
                before.focus_set()
            return "break"

        def choose(_=None):
            if choices.curselection():
                target = matches[choices.curselection()[0]][3]
                close()
                target()
            return "break"

        def move(delta):
            if matches:
                index = (choices.curselection()[0] + delta) % len(matches)
                choices.selection_clear(0, "end")
                choices.selection_set(index)
                choices.see(index)
            return "break"

        query.trace_add("write", filter_rows)
        filter_rows()
        win.protocol("WM_DELETE_WINDOW", close)
        win.bind("<Escape>", close)
        win.bind("<Return>", choose)
        self.search.bind("<Down>", lambda e: move(1))
        self.search.bind("<Up>", lambda e: move(-1))
        choices.bind("<Double-Button-1>", choose)
        win.grab_set()
        self.search.focus_set()
        return "break"
