import io
import tarfile
import tempfile
import unittest
from pathlib import Path

from scripts.bundle_poppler import copy_members


class WindowsPdfPackagingTests(unittest.TestCase):
    def test_selects_runtime_and_preserves_encoding_data_directories(self):
        runtime = {
            "Library/bin/pdftotext.exe": b"runtime",
            "share/poppler/cMap/Adobe-Korea1/Adobe-Korea1-UCS2": b"data",
        }
        payload = {
            **runtime,
            "Library/bin/pdfinfo.exe": b"unneeded",
            "other": b"unneeded",
        }
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp)
            with tarfile.open(fileobj=self.archive(payload)) as archive:
                extracted = copy_members(archive, output, lambda name: name in runtime)
            self.assertEqual(extracted, set(runtime))
            self.assertEqual(
                {
                    file.relative_to(output).as_posix(): file.read_bytes()
                    for file in output.rglob("*")
                    if file.is_file()
                },
                runtime,
            )

    def test_rejects_traversal_even_when_it_matches_a_selected_prefix(self):
        with (
            tempfile.TemporaryDirectory() as tmp,
            tarfile.open(
                fileobj=self.archive({"share/poppler/../../outside": b"bad"})
            ) as archive,
        ):
            with self.assertRaises(ValueError):
                copy_members(
                    archive,
                    Path(tmp) / "runtime",
                    lambda name: name.startswith("share/poppler/"),
                )
            self.assertEqual(list(Path(tmp).iterdir()), [])

    @staticmethod
    def archive(files):
        buffer = io.BytesIO()
        with tarfile.open(fileobj=buffer, mode="w") as archive:
            for name, data in files.items():
                entry = tarfile.TarInfo(name)
                entry.size = len(data)
                archive.addfile(entry, io.BytesIO(data))
        buffer.seek(0)
        return buffer
