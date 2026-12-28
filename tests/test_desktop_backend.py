"""Offline tests for the desktop launcher/server contract."""

import copy
import http.client
import json
import os
import re
import subprocess
import sys
import threading
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from backend.__main__ import DESKTOP_HEADER, DESKTOP_WORKSPACES, LocalApp
from backend.desktop_state import DesktopState

TEST_SECRET = "f" * 64
SESSION = {
    "format": "careerproof-desktop-session",
    "version": 1,
    "selected": 0,
    "projects": [
        {
            "workspace": {"format": "careerproof-workspace", "company": "테스트 회사"},
            "drafts": [],
            "activeId": None,
            "page": "facts",
        },
    ],
}
BASE_PROFILE = {
    "format": "careerproof-base-profile",
    "version": 1,
    "resume": {"name": "가상 지원자"},
    "facts": [],
}


class DesktopHttpTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "workspaces.json"
        self.server = LocalApp(
            ("127.0.0.1", 0),
            desktop_secret=TEST_SECRET,
            desktop_state=DesktopState(self.path),
        )
        self.addCleanup(self.server.server_close)
        thread = threading.Thread(
            target=self.server.serve_forever, kwargs={"poll_interval": 0.02}
        )
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.server.shutdown)

    def request(self, method, route, body=None, token=TEST_SECRET, **extra_headers):
        netloc = f"127.0.0.1:{self.server.server_port}"
        headers = extra_headers
        if token is not None:
            headers[DESKTOP_HEADER] = token
        if body is not None:
            headers.setdefault("Origin", f"http://{netloc}")
            headers.setdefault("Content-Type", "application/json")
            headers.setdefault("X-CareerProof-Request", "1")
            body = json.dumps(body).encode()
        conn = http.client.HTTPConnection(netloc, timeout=3)
        try:
            conn.request(method, route, body=body, headers=headers)
            reply = conn.getresponse()
            return reply.status, reply.read(), reply.getheader("Set-Cookie")
        finally:
            conn.close()

    def test_desktop_assets_and_api_require_native_header(self):
        for route in ("/", "/app.js", DESKTOP_WORKSPACES, "/api/runs"):
            self.assertEqual(self.request("GET", route, token=None)[0], 403)
        self.assertEqual(self.request("GET", "/", token="틀린값".encode())[0], 403)
        self.assertEqual(self.request("GET", "/", token="a" * 64)[0], 403)
        code, body, _ = self.request("GET", "/")
        self.assertEqual(code, 200)
        self.assertIn(b"CareerProof", body)
        self.assertEqual(
            self.request("POST", DESKTOP_WORKSPACES, SESSION, token=None)[0], 403
        )
        self.assertEqual(
            self.request(
                "POST", DESKTOP_WORKSPACES, SESSION, Origin="https://example.invalid"
            )[0],
            403,
        )

    def test_desktop_serves_local_imports_reachable_from_app(self):
        pending = {"/app.js"}
        visited = set()
        while pending:
            route = pending.pop()
            visited.add(route)
            status, source, _ = self.request("GET", route)
            self.assertEqual(status, 200, route)
            for module in re.findall(
                r"""(?:\bfrom\s+|\bimport\s*\(?\s*)["']\./([^"']+\.js)["']""",
                source.decode("utf-8"),
            ):
                if f"/{module}" not in visited:
                    pending.add(f"/{module}")
        self.assertIn("/submission-pdf.js", visited)

    def test_session_round_trip_and_atomic_replace_failure(self):
        self.assertEqual(self.request("GET", DESKTOP_WORKSPACES)[:2], (200, b"null"))
        self.assertEqual(self.request("POST", DESKTOP_WORKSPACES, SESSION)[0], 200)
        self.assertEqual(
            json.loads(self.request("GET", DESKTOP_WORKSPACES)[1]), SESSION
        )
        original = self.path.read_bytes()
        with patch("backend.desktop_state.os.replace", side_effect=OSError):
            self.assertEqual(self.request("POST", DESKTOP_WORKSPACES, SESSION)[0], 503)
        self.assertEqual(self.path.read_bytes(), original)
        self.assertEqual(list(self.path.parent.iterdir()), [self.path])

    def test_studio_progress_round_trip_and_invalid_updates(self):
        session = copy.deepcopy(SESSION)
        project = session["projects"][0]
        project.update(
            page="studio",
            studioStep=6,
            studioReviewed=True,
            lastEditedAt="2026-12-02T12:34:56.789Z",
        )
        for version in (1, 2):
            session["version"] = version
            self.assertEqual(self.request("POST", DESKTOP_WORKSPACES, session)[0], 200)
            self.assertEqual(
                json.loads(self.request("GET", DESKTOP_WORKSPACES)[1]), session
            )
        original = self.path.read_bytes()
        for invalid in (
            {"studioStep": 0},
            {"studioStep": 7},
            {"studioStep": 1.5},
            {"studioStep": True},
            {"studioReviewed": 1},
            {"studioReviewed": False},
            {"lastEditedAt": None},
            {"lastEditedAt": "2026-02-30T00:00:00.000Z"},
            {"lastEditedAt": "2026-12-02T12:34:56+09:00"},
        ):
            with self.subTest(invalid=invalid):
                update = {**session, "projects": [{**project, **invalid}]}
                self.assertEqual(
                    self.request("POST", DESKTOP_WORKSPACES, update)[0], 422
                )
                self.assertEqual(self.path.read_bytes(), original)

    def test_resume_draft_v2_round_trip_preserves_original_on_invalid_write(self):
        version_two = copy.deepcopy(SESSION)
        version_two["version"] = 2
        version_two["projects"][0]["resumeDraft"] = {
            "baseResumeSha256": "a" * 64,
            "fields": {"name": "작성 중", "experience": [{"details": "부분 입력"}]},
        }
        self.assertEqual(self.request("POST", DESKTOP_WORKSPACES, version_two)[0], 200)
        self.assertEqual(
            json.loads(self.request("GET", DESKTOP_WORKSPACES)[1]), version_two
        )
        original = self.path.read_bytes()
        invalid = copy.deepcopy(version_two)
        invalid["version"] = 1
        self.assertEqual(self.request("POST", DESKTOP_WORKSPACES, invalid)[0], 422)
        invalid["version"] = 2
        invalid["projects"][0]["resumeDraft"]["fields"] = []
        self.assertEqual(self.request("POST", DESKTOP_WORKSPACES, invalid)[0], 422)
        self.assertEqual(self.path.read_bytes(), original)

    def test_existing_corruption_is_preserved(self):
        self.path.write_bytes(b"{truncated")
        self.assertEqual(self.request("GET", DESKTOP_WORKSPACES)[0], 503)
        self.assertEqual(self.request("POST", DESKTOP_WORKSPACES, SESSION)[0], 503)
        self.assertEqual(self.path.read_bytes(), b"{truncated")

    def test_keeps_resume_page_and_profile_in_local_session(self):
        session = json.loads(json.dumps(SESSION))
        project = session["projects"][0]
        project["page"] = "resume"
        project["workspace"]["resume"] = {"name": "가상 지원자"}
        self.assertEqual(self.request("POST", DESKTOP_WORKSPACES, session)[0], 200)
        self.assertEqual(
            json.loads(self.request("GET", DESKTOP_WORKSPACES)[1]), session
        )

    def test_keeps_base_profile_independently_of_projects(self):
        session = {
            **SESSION,
            "projects": [],
            "selected": None,
            "baseProfile": BASE_PROFILE,
        }
        self.assertEqual(self.request("POST", DESKTOP_WORKSPACES, session)[0], 200)
        self.assertEqual(
            json.loads(self.request("GET", DESKTOP_WORKSPACES)[1]), session
        )
        invalid = {**BASE_PROFILE, "facts": [{"verified": False}]}
        self.assertEqual(
            self.request(
                "POST", DESKTOP_WORKSPACES, {**session, "baseProfile": invalid}
            )[0],
            422,
        )
        self.assertEqual(
            json.loads(self.request("GET", DESKTOP_WORKSPACES)[1]), session
        )

    def test_restores_a_pipeline_with_more_than_sixteen_projects(self):
        session = json.loads(json.dumps(SESSION))
        original = session["projects"][0]
        session["projects"] = [
            {
                **original,
                "workspace": {"company": f"가상 회사 {i}"},
                "page": "applications",
            }
            for i in range(40)
        ]
        session["selected"] = 39
        self.assertEqual(self.request("POST", DESKTOP_WORKSPACES, session)[0], 200)
        self.assertEqual(
            json.loads(self.request("GET", DESKTOP_WORKSPACES)[1]), session
        )

    def test_desktop_privacy_erase_also_clears_saved_workspaces(self):
        code, _, cookie = self.request("POST", "/api/history/session", {})
        self.assertEqual(code, 200)
        self.assertTrue(cookie.startswith("cp_history_desktop="))
        cookie = cookie.split(";", 1)[0]
        session = {**SESSION, "baseProfile": BASE_PROFILE}
        self.assertEqual(self.request("POST", DESKTOP_WORKSPACES, session)[0], 200)
        interrupted_write = self.path.with_name(".workspaces-test.tmp")
        interrupted_write.write_bytes(b"partial write")
        self.assertEqual(
            self.request("POST", "/api/history/erase", {}, Cookie=cookie)[0], 422
        )
        confirmation = {"confirm": "erase-browser-workspace"}
        self.assertEqual(
            self.request("POST", "/api/history/erase", confirmation, Cookie=cookie)[0],
            200,
        )
        self.assertEqual(self.request("GET", DESKTOP_WORKSPACES)[:2], (200, b"null"))
        self.assertFalse(interrupted_write.exists())

    def test_cli_bridge_still_uses_a_short_lived_writing_code(self):
        _, _, cookie = self.request("POST", "/api/history/session", {})
        cookie = cookie.split(";", 1)[0]
        payload = {
            "question": "어떤 일을 하셨나요?",
            "facts": [{"id": "fact-1", "text": "테스트를 실행했습니다."}],
        }
        code, body, _ = self.request("POST", "/api/agent/start", payload, Cookie=cookie)
        self.assertEqual(code, 200, body)
        task = {"code": json.loads(body)["code"]}
        self.assertEqual(
            self.request("POST", "/api/agent/claim", task, token=None)[0], 200
        )
        self.assertEqual(
            self.request("POST", "/api/agent/read", {"code": "wrong"}, token=None)[0],
            404,
        )
        self.assertEqual(
            self.request("POST", "/api/agent/result", task, token=None, Cookie=cookie)[
                0
            ],
            403,
        )


class DesktopProcessTests(unittest.TestCase):
    def test_backend_ready_line_and_exit_on_host_pipe_eof(self):
        with TemporaryDirectory() as directory:
            process = subprocess.run(
                [sys.executable, "-B", "-m", "backend", "--port", "0", "--desktop"],
                env={
                    **os.environ,
                    "CAREERPROOF_DATA_DIR": directory,
                    "CAREERPROOF_CONTAINER": "1",
                },
                input=(TEST_SECRET + "\r\n").encode(),
                capture_output=True,
                check=False,
                timeout=10,
            )
            self.assertEqual(process.returncode, 0, process.stderr)
            self.assertRegex(
                process.stdout.decode(),
                r"^CareerProof http://127\.0\.0\.1:[1-9]\d+\r?\n$",
            )


if __name__ == "__main__":
    unittest.main()
