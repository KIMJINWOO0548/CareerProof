"""Copy the required Windows PDF runtime and its notices from verified Conda archives."""

import json
import shutil
import sys
import tarfile
import zipfile
from pathlib import Path, PurePosixPath
from urllib.parse import urlsplit


def copy_members(archive, directory, select):
    extracted = set()
    for member in archive:
        if not member.isfile() or not select(member.name):
            continue
        relative = PurePosixPath(member.name)
        if (
            relative.is_absolute()
            or ".." in relative.parts
            or any(char in member.name for char in "\\:")
        ):
            raise ValueError(f"Invalid package path: {member.name}")
        destination = directory.joinpath(*relative.parts)
        destination.parent.mkdir(parents=True, exist_ok=True)
        with archive.extractfile(member) as source, destination.open("xb") as output:
            shutil.copyfileobj(source, output)
        extracted.add(member.name)
    return extracted


def install_package(path, package, runtime, notices):
    required = {f"Library/bin/{name}" for name in package["runtime"]}
    with zipfile.ZipFile(path) as conda:
        with (
            conda.open(f"pkg-{path.stem}.tar.zst") as compressed,
            tarfile.open(fileobj=compressed, mode="r|zst") as payload,
        ):
            files = copy_members(
                payload,
                runtime,
                lambda name: (
                    name in required
                    or (package.get("data") and name.startswith("share/poppler/"))
                ),
            )
        if not files or required - files:
            raise ValueError(f"Required Poppler files are missing from {path.name}.")
        with (
            conda.open(f"info-{path.stem}.tar.zst") as compressed,
            tarfile.open(fileobj=compressed, mode="r|zst") as metadata,
        ):
            copy_members(
                metadata,
                notices / path.stem,
                lambda name: (
                    name.startswith(("info/licenses/", "info/recipe/"))
                    or name in {"info/about.json", "info/hash_input.json"}
                ),
            )


def bundle(manifest, cache, output):
    runtime = output / "runtime" / "poppler"
    notices = output / "licenses" / "Poppler"
    for package in manifest["packages"]:
        path = cache / PurePosixPath(package["file"]).name
        install_package(path, package, runtime, notices)

    sources = notices / "source"
    sources.mkdir()
    for package in manifest["sources"]:
        path = cache / PurePosixPath(urlsplit(package["url"]).path).name
        shutil.copyfile(path, sources / path.name)
        required = set(package.get("licenses", ()))
        if required:
            with tarfile.open(path, mode="r|*") as source:
                files = copy_members(source, sources, required.__contains__)
            if required - files:
                raise ValueError(
                    f"Required license files are missing from {path.name}."
                )


if __name__ == "__main__":
    manifest_path, cache_path, output_path = map(Path, sys.argv[1:])
    bundle(
        json.loads(manifest_path.read_text(encoding="utf-8")), cache_path, output_path
    )
