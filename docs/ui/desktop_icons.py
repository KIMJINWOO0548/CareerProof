"""Themeable Lucide images for the native workbench."""

import json
import struct
import tkinter as tk
import zlib
from base64 import b64decode
from functools import cache
from pathlib import Path

_MIN_SIZE = 14
_MAX_SIZE = 24
_ATLAS = Path(__file__).with_name("assets") / "lucide-alpha.json"


@cache
def _atlas() -> dict[str, str]:
    return json.loads(_ATLAS.read_text(encoding="utf-8"))


@cache
def _alpha(name: str) -> bytes:
    return zlib.decompress(b64decode(_atlas()[name]))


def _chunk(kind: bytes, data: bytes) -> bytes:
    return (
        struct.pack(">I", len(data))
        + kind
        + data
        + struct.pack(">I", zlib.crc32(kind + data))
    )


def _png(name: str, size: int, rgb: bytes) -> bytes:
    start = sum(width * width for width in range(_MIN_SIZE, size))
    alpha = _alpha(name)[start : start + size * size]
    pixels = bytearray((rgb + b"\0") * (size * size))
    pixels[3::4] = alpha
    stride = size * 4
    scanlines = b"".join(
        b"\0" + pixels[row : row + stride] for row in range(0, len(pixels), stride)
    )
    return (
        b"\x89PNG\r\n\x1a\n"
        + _chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
        + _chunk(b"IDAT", zlib.compress(scanlines))
        + _chunk(b"IEND", b"")
    )


def icon(widget: tk.Misc, name: str, color: str, size: int = 16) -> tk.PhotoImage:
    """Return a Lucide icon sized from 14 to 24 pixels and tinted with a Tk color."""
    if not _MIN_SIZE <= size <= _MAX_SIZE:
        raise ValueError(f"Icon size must be between {_MIN_SIZE} and {_MAX_SIZE}")

    rgb = bytes(channel >> 8 for channel in widget.winfo_rgb(color))
    key = name, size, rgb
    root = widget._root()
    images = getattr(root, "_careerproof_icons", None)
    if images is None:
        images = root._careerproof_icons = {}
    if key not in images:
        images[key] = tk.PhotoImage(
            master=root, data=_png(name, size, rgb), format="png"
        )
    return images[key]
