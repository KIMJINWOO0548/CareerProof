"""Atomic local storage for the workspaces restored by the desktop app."""

import json
import os
import re
from datetime import datetime
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock

SESSION_LIMIT = 32 * 1024 * 1024
PROJECT_LIMIT = 128
BASE_PROFILE_FACT_LIMIT = 500
SESSION_FORMAT = "careerproof-desktop-session"
SESSION_PAGES = {
    "writer",
    "facts",
    "research",
    "committee",
    "export",
    "resume",
    "applications",
    "studio",
}
TEMP_PREFIX = ".workspaces-"
TEMP_SUFFIX = ".tmp"


class DesktopStateError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def _valid_edit_time(value):
    """Accept only the millisecond UTC format produced by Date.toISOString()."""
    if not isinstance(value, str) or len(value) != 24 or not value.endswith("Z"):
        return False
    try:
        parsed = datetime.fromisoformat(value[:-1])
    except ValueError:
        return False
    return parsed.isoformat(timespec="milliseconds") + "Z" == value


def validate_session(session):
    """Check the desktop envelope. The editor validates workspace internals."""
    error = DesktopStateError(422, "저장할 데스크톱 프로젝트 형식을 확인하세요.")
    required = {"format", "version", "projects", "selected"}
    if (
        not isinstance(session, dict)
        or not required <= session.keys() <= required | {"baseProfile"}
        or session["format"] != SESSION_FORMAT
        or type(session["version"]) is not int
        or session["version"] not in (1, 2)
    ):
        raise error
    projects, selected = session["projects"], session["selected"]
    if not isinstance(projects, list) or len(projects) > PROJECT_LIMIT:
        raise error
    if projects and (type(selected) is not int or not 0 <= selected < len(projects)):
        raise error
    if not projects and selected is not None:
        raise error
    if "baseProfile" in session:
        profile = session["baseProfile"]
        if (
            not isinstance(profile, dict)
            or set(profile) != {"format", "version", "resume", "facts"}
            or profile["format"] != "careerproof-base-profile"
            or type(profile["version"]) is not int
            or profile["version"] != 1
            or (
                profile["resume"] is not None
                and not isinstance(profile["resume"], dict)
            )
            or not isinstance(profile["facts"], list)
            or len(profile["facts"]) > BASE_PROFILE_FACT_LIMIT
            or any(
                not isinstance(fact, dict) or fact.get("verified") is not True
                for fact in profile["facts"]
            )
        ):
            raise error
    project_keys = {"workspace", "drafts", "activeId", "page"}
    extras = {"studioStep", "studioReviewed", "lastEditedAt"}
    if session["version"] == 2:
        extras.add("resumeDraft")
    for item in projects:
        if (
            not isinstance(item, dict)
            or not project_keys <= item.keys() <= project_keys | extras
            or not isinstance(item["workspace"], dict)
            or (session["version"] == 1 and item["workspace"].get("version") == 2)
            or not isinstance(item["drafts"], list)
            or not isinstance(item["page"], str)
            or item["page"] not in SESSION_PAGES
            or (item["activeId"] is not None and not isinstance(item["activeId"], str))
            or (
                "studioStep" in item
                and (
                    type(item["studioStep"]) is not int
                    or not 1 <= item["studioStep"] <= 6
                )
            )
            or ("studioReviewed" in item and item["studioReviewed"] is not True)
            or ("lastEditedAt" in item and not _valid_edit_time(item["lastEditedAt"]))
        ):
            raise error
        if "resumeDraft" in item:
            draft = item["resumeDraft"]
            if (
                not isinstance(draft, dict)
                or set(draft) != {"baseResumeSha256", "fields"}
                or not isinstance(draft["baseResumeSha256"], str)
                or not re.fullmatch(r"[a-f0-9]{64}", draft["baseResumeSha256"])
                or not isinstance(draft["fields"], dict)
            ):
                raise error


def reject_nonfinite(value):
    raise ValueError(value)


def encode_session(value):
    return json.dumps(
        value, ensure_ascii=False, allow_nan=False, separators=(",", ":")
    ).encode("utf-8")


class DesktopState:
    def __init__(self, path):
        self.path = Path(path)
        self.lock = Lock()
        self.closed = False

    def _load_locked(self):
        if self.closed:
            raise DesktopStateError(503, "데스크톱 저장소가 닫혔습니다.")
        try:
            with self.path.open("rb") as source:
                raw = source.read(SESSION_LIMIT + 1)
            if len(raw) > SESSION_LIMIT:
                raise ValueError("Session data exceeds the limit")
            current = json.loads(raw.decode("utf-8"), parse_constant=reject_nonfinite)
            validate_session(current)
            return encode_session(current)
        except FileNotFoundError:
            return None
        except (OSError, ValueError, RecursionError, DesktopStateError) as error:
            raise DesktopStateError(
                503,
                "기존 데스크톱 프로젝트 파일을 읽지 못했습니다. 원본 파일은 보존됩니다.",
            ) from error

    def load(self):
        with self.lock:
            return self._load_locked() or b"null"

    def save(self, session):
        validate_session(session)
        try:
            payload = encode_session(session)
        except (ValueError, RecursionError) as error:
            raise DesktopStateError(
                422, "프로젝트 내용을 JSON으로 변환하지 못했습니다."
            ) from error
        if len(payload) > SESSION_LIMIT:
            raise DesktopStateError(
                413, "데스크톱 프로젝트의 전체 저장 한도는 32MiB입니다."
            )
        with self.lock:
            self._load_locked()
            temporary = None
            try:
                with NamedTemporaryFile(
                    dir=self.path.parent,
                    prefix=TEMP_PREFIX,
                    suffix=TEMP_SUFFIX,
                    delete=False,
                ) as stream:
                    temporary = Path(stream.name)
                    stream.write(payload)
                    stream.flush()
                    os.fsync(stream.fileno())
                os.replace(temporary, self.path)
            except OSError as error:
                raise DesktopStateError(
                    503, "데스크톱 프로젝트를 저장하지 못했습니다."
                ) from error
            finally:
                if temporary:
                    try:
                        temporary.unlink(missing_ok=True)
                    except OSError:
                        pass

    def erase(self):
        with self.lock:
            try:
                self.path.unlink(missing_ok=True)
                for temporary in self.path.parent.glob(f"{TEMP_PREFIX}*{TEMP_SUFFIX}"):
                    temporary.unlink(missing_ok=True)
            except OSError as error:
                raise DesktopStateError(
                    503, "데스크톱 프로젝트 파일을 지우지 못했습니다."
                ) from error

    def close(self):
        with self.lock:
            self.closed = True
