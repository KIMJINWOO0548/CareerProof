"""Read a PDF from stdin for the bounded local preview process."""

import io
import sys
from itertools import islice

from .evidence import FILE_LIMIT, PDF_FALLBACK_UNAVAILABLE, PDF_PAGE_LIMIT, TEXT_LIMIT


def main():
    try:
        from pypdf import PdfReader, overwrite_configuration
    except ImportError:
        return PDF_FALLBACK_UNAVAILABLE

    content = sys.stdin.buffer.read(FILE_LIMIT + 1)
    if len(content) > FILE_LIMIT:
        return 1
    overwrite_configuration(
        jbig2dec_binary=None,
        stream_decoding_work_maximum_length=64 * 1024 * 1024,
    )
    reader = PdfReader(io.BytesIO(content))
    if reader.is_encrypted:
        return 1

    # The extra character lets the parent mark the preview as truncated.
    remaining = TEXT_LIMIT + 1
    output = sys.stdout.buffer
    output.write(f"{len(reader.pages)}\n".encode("ascii"))
    for page in islice(reader.pages, PDF_PAGE_LIMIT):
        text = page.extract_text().replace("\x00", "").replace("\f", "\n").strip()
        output.write(text[:remaining].encode("utf-8", errors="replace"))
        remaining -= len(text)
        if remaining <= 0:
            break
        output.write(b"\f")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
