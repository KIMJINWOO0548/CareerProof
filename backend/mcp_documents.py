"""Read bounded builder attachments entirely in memory."""

import io
import re
import subprocess
import threading
import zipfile
import zlib
from collections import Counter, defaultdict
from itertools import pairwise
from math import isfinite
from pathlib import PurePosixPath
from xml.etree import ElementTree

from .mcp_content_guard import reject_unsafe_text
from .mcp_contract import ToolFailure, normalize_text
from .mcp_privacy import reject_identifiers

FILE_LIMIT = 5 * 1024**2
TEXT_LIMIT = 100_000
PDF_PAGE_LIMIT = 30
PDF_BBOX_LIMIT = 10 * 1024**2
PDF_MIN_WORD_SIDE = 2.0  # Points at Poppler's default 72 dpi.
PDF_THIN_TEXT_CHARS = 20
PDF_COLUMN_GAP = re.compile(r"\S {4,}\S")
ZIP_MEMBER_LIMIT = 1_000
ZIP_EXPANSION_LIMIT = 20 * 1024**2
DOCUMENT_FIELD = "arguments.documentBase64"
XML_SECTION = re.compile(r"Contents/section(\d{1,4})\.xml")


def _poppler(command, content, stdout_limit):
    """Bound both pipes while the child stays in the worker's process group."""
    try:
        process = subprocess.Popen(
            command,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except OSError:
        raise ToolFailure("UNAVAILABLE", retryable=True) from None

    output = {}
    clipped = threading.Event()

    def read(name, pipe, limit):
        output[name] = pipe.read(limit + 1)
        if len(output[name]) > limit:
            clipped.set()
            process.kill()

    def send():
        try:
            with process.stdin:
                process.stdin.write(content)
        except OSError:
            pass

    with process:
        threads = [
            threading.Thread(
                target=read, args=("stdout", process.stdout, stdout_limit)
            ),
            threading.Thread(target=read, args=("stderr", process.stderr, 16_384)),
            threading.Thread(target=send),
        ]
        for thread in threads:
            thread.start()
        try:
            status = process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            process.kill()
            raise ToolFailure("TIMEOUT", retryable=True) from None
        finally:
            for thread in threads:
                thread.join()
    if clipped.is_set():
        raise ToolFailure("LIMIT_EXCEEDED", DOCUMENT_FIELD)
    return status, output["stdout"], output["stderr"]


def _geometry_signals(rows):
    aligned = Counter()
    for words in rows.values():
        words.sort()
        # A wide gap recurring in separate rows is consistent with a column.
        aligned.update(
            {
                round(left / 6)
                for (_, right), (left, _) in pairwise(words)
                if left - right >= 24
            }
        )
    columns = sum(count >= 3 for count in aligned.values())
    return {"columns": bool(columns), "table": columns >= 2}


def _check_pdf_text_geometry(content, geometry=None):
    """Hold PDFs with substantive text in unusually small word boxes."""
    status, bounds, _ = _poppler(
        ["pdftotext", "-enc", "UTF-8", "-bbox", "-", "-"], content, PDF_BBOX_LIMIT
    )
    if status:
        raise ToolFailure("INVALID_FILE", DOCUMENT_FIELD)
    try:
        page = 1
        rows = defaultdict(list)
        for _, node in ElementTree.iterparse(io.BytesIO(bounds), events=("end",)):
            tag = node.tag.rsplit("}", 1)[-1]
            if tag == "page":
                if geometry is not None and rows:
                    geometry[page] = _geometry_signals(rows)
                    rows.clear()
                page += 1
            elif tag == "word":
                substantive = sum(char.isalnum() for char in node.text or "") >= 3
                if not substantive and geometry is None:
                    node.clear()
                    continue
                left, top, right, bottom = (
                    float(node.attrib[key]) for key in ("xMin", "yMin", "xMax", "yMax")
                )
                if not all(map(isfinite, (left, top, right, bottom))):
                    raise ValueError
                if substantive and min(right - left, bottom - top) < PDF_MIN_WORD_SIDE:
                    raise ToolFailure(
                        "UNSAFE_CONTENT",
                        DOCUMENT_FIELD,
                        f"PDF {page}쪽에 판독하기 어려운 글자가 있습니다. 확인 가능한 원문이 필요합니다.",
                    )
                if geometry is not None:
                    rows[round(top / 3)].append((left, right))
            node.clear()
    except (ElementTree.ParseError, KeyError, ValueError):
        raise ToolFailure("INVALID_FILE", DOCUMENT_FIELD) from None


def _pdf_pages(content, *, layout=False, geometry=None):
    status, metadata, errors = _poppler(["pdfinfo", "-"], content, 32_768)
    if b"incorrect password" in errors.lower() or re.search(
        rb"^Encrypted:[ \t]+yes\b", metadata, re.MULTILINE
    ):
        raise ToolFailure("ENCRYPTED_FILE", DOCUMENT_FIELD)
    match = re.search(rb"^Pages:[ \t]+(\d+)\s*$", metadata, re.MULTILINE)
    if status or match is None or len(match[1]) > 10:
        raise ToolFailure("INVALID_FILE", DOCUMENT_FIELD)
    page_count = int(match[1])
    if page_count > PDF_PAGE_LIMIT:
        raise ToolFailure("LIMIT_EXCEEDED", DOCUMENT_FIELD)
    if page_count == 0:
        raise ToolFailure("NO_TEXT", DOCUMENT_FIELD)
    command = ["pdftotext", "-enc", "UTF-8", "-eol", "unix"]
    if layout:
        command.append("-layout")
    status, raw, _ = _poppler(
        [*command, "-", "-"], content, TEXT_LIMIT * 4 + PDF_PAGE_LIMIT
    )
    if status:
        raise ToolFailure("INVALID_FILE", DOCUMENT_FIELD)
    try:
        pages = raw.decode("utf-8").split("\f")
    except UnicodeError:
        raise ToolFailure("INVALID_FILE", DOCUMENT_FIELD) from None
    if pages[-1] == "":
        pages.pop()
    if len(pages) != page_count:
        raise ToolFailure("INVALID_FILE", DOCUMENT_FIELD)
    if any(page.strip() for page in pages):
        _check_pdf_text_geometry(content, geometry)
    return list(enumerate(pages, 1))


class _Paragraphs:
    """Extract p/t text nodes with no retained XML tree."""

    def __init__(self, remaining):
        self.remaining = remaining
        self.depth = 0
        self.active = []
        self.text_depth = None
        self.paragraphs = []

    def new_paragraph(self):
        paragraph = []
        if self.paragraphs:
            self.remaining -= 1
        self.paragraphs.append(paragraph)
        return paragraph

    def start(self, tag, attributes):
        self.depth += 1
        local = tag.rsplit("}", 1)[-1]
        if local == "p":
            self.active.append((self.depth, self.new_paragraph()))
        if local == "t" and self.active:
            self.text_depth = self.depth
        if self.remaining < 0:
            raise ToolFailure("LIMIT_EXCEEDED", DOCUMENT_FIELD)

    def data(self, text):
        if self.depth == self.text_depth:
            depth, paragraph = self.active[-1]
            if paragraph is not self.paragraphs[-1]:
                paragraph = self.new_paragraph()
                self.active[-1] = (depth, paragraph)
            self.remaining -= len(text)
            if self.remaining < 0:
                raise ToolFailure("LIMIT_EXCEEDED", DOCUMENT_FIELD)
            paragraph.append(text)

    def end(self, tag):
        if self.depth == self.text_depth:
            self.text_depth = None
        if self.active and self.depth == self.active[-1][0]:
            self.active.pop()
        self.depth -= 1

    def doctype(self, name, public_id, system_id):
        raise ValueError

    def close(self):
        return "\n".join("".join(paragraph) for paragraph in self.paragraphs)


def _xml_pages(content, kind):
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            members = archive.infolist()
            if (
                len(members) > ZIP_MEMBER_LIMIT
                or sum(member.file_size for member in members) > ZIP_EXPANSION_LIMIT
            ):
                raise ToolFailure("LIMIT_EXCEEDED", DOCUMENT_FIELD)
            names = (
                ["word/document.xml"]
                if kind == ".docx"
                else sorted(
                    (
                        name
                        for name in archive.namelist()
                        if XML_SECTION.fullmatch(name)
                    ),
                    key=lambda name: int(XML_SECTION.fullmatch(name)[1]),
                )
            )
            if not names or len(members) != len(set(archive.namelist())):
                raise ValueError
            if any(member.flag_bits & 1 for member in members):
                raise ToolFailure("ENCRYPTED_FILE", DOCUMENT_FIELD)
            for name in names:
                archive.getinfo(name)

            remaining = ZIP_EXPANSION_LIMIT
            text_remaining = TEXT_LIMIT
            text = {}
            targets = set(names)
            for member in members:
                parser = None
                if member.filename in targets:
                    paragraphs = _Paragraphs(text_remaining)
                    parser = ElementTree.XMLParser(target=paragraphs)
                with archive.open(member) as stream:
                    while chunk := stream.read(min(65536, remaining + 1)):
                        remaining -= len(chunk)
                        if remaining < 0:
                            raise ToolFailure("LIMIT_EXCEEDED", DOCUMENT_FIELD)
                        if parser is not None:
                            parser.feed(chunk)
                if parser is not None:
                    text[member.filename] = parser.close()
                    text_remaining = paragraphs.remaining
            return [(None, text[name]) for name in names]
    except (
        ElementTree.ParseError,
        EOFError,
        KeyError,
        OSError,
        RuntimeError,
        ValueError,
        zipfile.BadZipFile,
        zlib.error,
    ):
        raise ToolFailure("INVALID_FILE", DOCUMENT_FIELD) from None


def read_pages(
    filename: str, content: bytes, *, pdf_layout: bool = False, geometry=None
) -> list[tuple[int | None, str]]:
    if (
        not filename
        or len(filename) > 255
        or any(character in filename for character in ":/\\\x00")
    ):
        raise ToolFailure("INVALID_FILE", "arguments.filename")
    kind = PurePosixPath(filename).suffix.lower()
    if kind not in {".pdf", ".txt", ".docx", ".hwpx"}:
        raise ToolFailure("INVALID_FILE", "arguments.filename")
    if len(content) > FILE_LIMIT:
        raise ToolFailure("LIMIT_EXCEEDED", DOCUMENT_FIELD)
    if not content:
        raise ToolFailure("INVALID_FILE", DOCUMENT_FIELD)

    if kind == ".pdf" and content.startswith(b"%PDF-"):
        pages = _pdf_pages(content, layout=pdf_layout, geometry=geometry)
    elif kind in {".docx", ".hwpx"} and content.startswith(b"PK\x03\x04"):
        pages = _xml_pages(content, kind)
    elif kind == ".txt" and not content.startswith((b"%PDF-", b"PK\x03\x04")):
        try:
            text = content.decode("utf-8-sig")
            if "\x00" in text:
                raise ValueError
        except ValueError:
            raise ToolFailure("INVALID_FILE", DOCUMENT_FIELD) from None
        pages = [(None, text)]
    else:
        raise ToolFailure("INVALID_FILE", DOCUMENT_FIELD)

    pages = [
        (number, normalize_text(page).strip("\n" if pdf_layout else None))
        for number, page in pages
    ]
    total = sum(len(page) for _, page in pages)
    if total > TEXT_LIMIT:
        raise ToolFailure("LIMIT_EXCEEDED", DOCUMENT_FIELD)
    if not any(page.strip() for _, page in pages):
        raise ToolFailure("NO_TEXT", DOCUMENT_FIELD)
    extracted = "\n".join(page for _, page in pages)
    reject_unsafe_text(extracted, DOCUMENT_FIELD)
    reject_identifiers(extracted, DOCUMENT_FIELD)
    return pages


def _read_signal(value):
    if value is None:
        return "not_evaluated"
    return "suspected" if value else "not_detected"


def _combined_signal(signals):
    if "suspected" in signals:
        return "suspected"
    if signals and all(signal == "not_detected" for signal in signals):
        return "not_detected"
    return "not_evaluated"


def _glyph_ratio(replacements, nonblank):
    return round(replacements / nonblank, 6) if nonblank else None


def read_report(
    source_kind,
    pages,
    *,
    geometry=None,
    omitted=(),
    partial=(),
    parsed=None,
    html_table=None,
):
    """Report what the parser received and which PDF pages reached the engine."""
    geometry = geometry or {}
    entries, warnings = [], []
    extracted = nonblank = replacements = parsed_pages = 0
    for page, text in pages:
        chars = sum(not char.isspace() for char in text)
        glyphs = text.count("\ufffd")
        extracted += len(text)
        nonblank += chars
        replacements += glyphs
        if page is None:
            continue

        columns = page in omitted or geometry.get(page, {}).get("columns")
        layout = {
            "columns": _read_signal(columns),
            "table": _read_signal(geometry.get(page, {}).get("table")),
        }
        scan = _read_signal(chars < PDF_THIN_TEXT_CHARS)
        if not chars:
            status = "no_text"
            warnings.append({"code": "NO_TEXT_LAYER", "page": page})
        elif page in omitted:
            status = "layout_uncertain"
        else:
            if parsed is None or page in parsed:
                parsed_pages += 1
            status = (
                "partial"
                if page in partial
                else "layout_uncertain"
                if columns
                else "read"
            )
        if page in omitted or page in partial:
            warnings.append({"code": "EXTRACTION_PARTIAL", "page": page})
        elif status == "layout_uncertain":
            warnings.append({"code": "LAYOUT_UNCERTAIN", "page": page})
        if chars and scan == "suspected":
            warnings.append({"code": "THIN_TEXT_LAYER", "page": page})
        if glyphs and glyphs * 20 >= chars:
            warnings.append({"code": "REPLACEMENT_GLYPHS", "page": page})
        entries.append(
            {
                "page": page,
                "extractedChars": len(text),
                "replacementGlyphRatio": _glyph_ratio(glyphs, chars),
                "layout": layout,
                "scan": scan,
                "status": status,
            }
        )
    if replacements and replacements * 20 >= nonblank:
        warnings.append({"code": "REPLACEMENT_GLYPHS"})
    summary_layout = {
        kind: _combined_signal([entry["layout"][kind] for entry in entries])
        for kind in ("columns", "table")
    }
    if html_table is not None:
        summary_layout["table"] = _read_signal(html_table)
    return {
        "sourceKind": source_kind,
        "pageCount": len(entries) if source_kind == "pdf" else None,
        "extractedChars": extracted,
        "parsedPageCount": parsed_pages if source_kind == "pdf" else None,
        "replacementGlyphRatio": _glyph_ratio(replacements, nonblank),
        "layout": summary_layout,
        "scan": _combined_signal([entry["scan"] for entry in entries]),
        "pages": entries,
        "warnings": warnings,
    }
