"""Check three real Windows printouts of tests/fixtures/print-qa.json locally."""

import argparse
import json
import subprocess
import sys
import unicodedata
from collections import Counter
from pathlib import Path
from xml.etree import ElementTree as ET

FIXTURE = Path(__file__).resolve().parents[1] / "tests/fixtures/print-qa.json"
# In this fixture, the education entry starts at the left edge, in the right
# column, or beside the date in the table. Detect a PDF saved under three names.
SCHOOL_POSITION = {"modern": (0, 0.2), "columns": (0.6, 1), "table": (0.2, 0.4)}


def compact(text):
    return "".join(unicodedata.normalize("NFKC", text).split())


def resume_fields(data):
    if isinstance(data, str):
        if data:
            yield data
    else:
        for child in data.values() if isinstance(data, dict) else data:
            yield from resume_fields(child)


def inspect_pages(root, template, fields):
    pages = root.findall(".//{*}page")
    if len(pages) != 2:
        raise ValueError(f"인쇄 결과가 2쪽이어야 합니다. 실제 {len(pages)}쪽")
    text = []
    school = False
    for number, page in enumerate(pages, 1):
        width, height = float(page.attrib["width"]), float(page.attrib["height"])
        if not (abs(width - 595.28) < 1.5 and abs(height - 841.89) < 1.5):
            raise ValueError(f"{number}쪽이 세로 A4가 아닙니다.")
        words = page.findall(".//{*}word")
        if not words:
            raise ValueError(f"{number}쪽에서 텍스트를 읽지 못했습니다.")
        for word in words:
            left, top, right, bottom = (
                float(word.attrib[key]) for key in ("xMin", "yMin", "xMax", "yMax")
            )
            # Poppler boxes include font ascenders and descenders. A 6 mm
            # guard band catches running headers and text crossing the sheet.
            edge = 6 * 72 / 25.4
            if not (
                edge <= left < right <= width - edge
                and edge <= top < bottom <= height - edge
            ):
                raise ValueError(f"{number}쪽에서 여백을 벗어난 텍스트가 있습니다.")
            token = compact(word.text or "")
            if "예시대학교" in token:
                low, high = SCHOOL_POSITION[template]
                school = low <= left / width < high
            text.append(token)
    body = "".join(text)
    if any(
        marker in body
        for marker in (
            "http://",
            "https://",
            "127.0.0.1",
            "CareerProof",
            "내보내기",
            "�",
        )
    ):
        raise ValueError("브라우저 머리글, 앱 문구 또는 깨진 문자가 보입니다.")
    if not school:
        raise ValueError("학력 위치가 선택한 템플릿과 다릅니다.")
    for value, count in Counter(map(compact, fields)).items():
        if body.count(value) < count:
            raise ValueError(f"빠지거나 바뀐 예제 문구가 있습니다. {value[:24]}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="Folder with three saved PDFs")
    args = parser.parse_args()
    runtime = Path(sys.executable).resolve().parent.parent
    tool = runtime / "poppler/Library/bin/pdftotext.exe"
    if not tool.is_file():
        parser.error("Windows 배포 폴더의 runtime/python/python.exe로 실행하세요.")
    project = json.loads(FIXTURE.read_text(encoding="utf-8"))["projects"][0]
    fields = list(resume_fields(project["workspace"]["resume"]))
    failed = False
    for name in SCHOOL_POSITION:
        path = (args.directory / f"{name}.pdf").resolve()
        try:
            # Preserve PDF stream order so the two-column text is not interleaved.
            with path.open("rb") as saved_pdf:
                result = subprocess.run(
                    [str(tool), "-raw", "-bbox", "-enc", "UTF-8", "-", "-"],
                    stdin=saved_pdf,
                    capture_output=True,
                    timeout=30,
                    check=True,
                )
            inspect_pages(ET.fromstring(result.stdout), name, fields)
        except (
            OSError,
            subprocess.SubprocessError,
            ET.ParseError,
            KeyError,
            ValueError,
        ) as error:
            print(f"FAIL {name}.pdf — {error}", file=sys.stderr)
            failed = True
        else:
            print(f"PASS {name}.pdf — A4 2쪽, 여백, 템플릿, 예제 값 {len(fields)}개")
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
