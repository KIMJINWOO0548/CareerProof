"""Run one CareerProof window on a private Windows desktop until the probe finishes."""

import ctypes as c
import os
import sys
from ctypes import wintypes as w
from pathlib import Path
from time import monotonic
from uuid import uuid4


class StartupInfo(c.Structure):
    _fields_ = [
        ("cb", w.DWORD),
        ("lpReserved", w.LPWSTR),
        ("lpDesktop", w.LPWSTR),
        ("lpTitle", w.LPWSTR),
        ("dwX", w.DWORD),
        ("dwY", w.DWORD),
        ("dwXSize", w.DWORD),
        ("dwYSize", w.DWORD),
        ("dwXCountChars", w.DWORD),
        ("dwYCountChars", w.DWORD),
        ("dwFillAttribute", w.DWORD),
        ("dwFlags", w.DWORD),
        ("wShowWindow", w.WORD),
        ("cbReserved2", w.WORD),
        ("lpReserved2", c.c_void_p),
        ("hStdInput", w.HANDLE),
        ("hStdOutput", w.HANDLE),
        ("hStdError", w.HANDLE),
    ]


class ProcessInfo(c.Structure):
    _fields_ = [
        ("process", w.HANDLE),
        ("thread", w.HANDLE),
        ("pid", w.DWORD),
        ("thread_id", w.DWORD),
    ]


kernel = c.WinDLL("kernel32", use_last_error=True)
user = c.WinDLL("user32", use_last_error=True)
enum_callback = c.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
user.CreateDesktopW.argtypes = [
    w.LPCWSTR,
    w.LPCWSTR,
    c.c_void_p,
    w.DWORD,
    w.DWORD,
    c.c_void_p,
]
user.CreateDesktopW.restype = w.HANDLE
user.CloseDesktop.argtypes = [w.HANDLE]
user.EnumDesktopWindows.argtypes = [w.HANDLE, enum_callback, w.LPARAM]
user.GetWindowThreadProcessId.argtypes = [w.HWND, c.POINTER(w.DWORD)]
user.IsWindowVisible.argtypes = [w.HWND]
user.GetWindowTextW.argtypes = [w.HWND, w.LPWSTR, c.c_int]
user.PostMessageW.argtypes = [w.HWND, w.UINT, w.WPARAM, w.LPARAM]
kernel.CreateProcessW.argtypes = [
    w.LPCWSTR,
    w.LPWSTR,
    c.c_void_p,
    c.c_void_p,
    w.BOOL,
    w.DWORD,
    c.c_void_p,
    w.LPCWSTR,
    c.POINTER(StartupInfo),
    c.POINTER(ProcessInfo),
]
kernel.WaitForSingleObject.argtypes = [w.HANDLE, w.DWORD]
kernel.WaitForSingleObject.restype = w.DWORD
kernel.GetExitCodeProcess.argtypes = [w.HANDLE, c.POINTER(w.DWORD)]
kernel.TerminateProcess.argtypes = [w.HANDLE, w.UINT]
kernel.CloseHandle.argtypes = [w.HANDLE]


def wait_for_workspace(desktop, app, company):
    # WinForms changes the window title only after the workspace-ready message.
    # Attaching CDP earlier can stall the first paint on a private desktop.
    windows = []

    @enum_callback
    def collect(window, _):
        pid = w.DWORD()
        user.GetWindowThreadProcessId(window, c.byref(pid))
        if pid.value == app.pid and user.IsWindowVisible(window):
            title = c.create_unicode_buffer(200)
            user.GetWindowTextW(window, title, len(title))
            if title.value == f"CareerProof · {company}":
                windows.append(window)
        return True

    deadline = monotonic() + 105
    while monotonic() < deadline:
        user.EnumDesktopWindows(desktop, collect, 0)
        if windows:
            return windows[0]
        if kernel.WaitForSingleObject(app.process, 250) == 0:
            raise RuntimeError("CareerProof exited before loading the seeded workspace")
    raise RuntimeError("WinForms did not show the seeded workspace in its title")


def close_window(window, app):
    if not user.PostMessageW(window, 0x0010, 0, 0):  # WM_CLOSE
        raise RuntimeError("CareerProof window is no longer available")
    if kernel.WaitForSingleObject(app.process, 30000) != 0:
        raise RuntimeError("CareerProof did not exit after WM_CLOSE")
    code = w.DWORD()
    if not kernel.GetExitCodeProcess(app.process, c.byref(code)) or code.value != 0:
        raise RuntimeError(f"CareerProof exit code {code.value}")


def main(folder):
    profile = Path(os.environ.get("CAREERPROOF_DATA_DIR", ""))
    if not profile.is_absolute() or not profile.name.startswith("CareerProof-Smoke-"):
        raise RuntimeError("Start this helper through scripts/verify-desktop.mjs")
    name = "CareerProofSmoke" + uuid4().hex
    desktop = user.CreateDesktopW(name, None, None, 0, 0x1FF, None)
    if not desktop:
        raise c.WinError(c.get_last_error())
    app = ProcessInfo()
    try:
        startup = StartupInfo(cb=c.sizeof(StartupInfo), lpDesktop=name)
        if not kernel.CreateProcessW(
            str(folder / "CareerProof.exe"),
            None,
            None,
            None,
            False,
            0,
            None,
            str(folder),
            c.byref(startup),
            c.byref(app),
        ):
            raise c.WinError(c.get_last_error())
        print(f"CareerProof.exe PID {app.pid}", file=sys.stderr, flush=True)
        window = wait_for_workspace(desktop, app, sys.argv[2])
        print("ready", flush=True)
        # EOF also releases this private instance if the Node test is interrupted.
        if sys.stdin.buffer.readline() == b"close\n":
            close_window(window, app)
    finally:
        if app.process:
            if kernel.WaitForSingleObject(app.process, 0) != 0:
                kernel.TerminateProcess(app.process, 1)
                kernel.WaitForSingleObject(app.process, 10000)
            kernel.CloseHandle(app.process)
            kernel.CloseHandle(app.thread)
        user.CloseDesktop(desktop)


if __name__ == "__main__":
    main(Path(sys.argv[1]).resolve(strict=True))
