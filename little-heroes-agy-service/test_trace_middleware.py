"""Unit tests for FastAPI W3C trace middleware and structured JSON logging in main.py."""

from __future__ import annotations

import asyncio
import contextlib
import io
import json
import os
import sys
import types
import unittest
from pathlib import Path

SERVICE_DIR = Path(__file__).resolve().parent
if str(SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(SERVICE_DIR))


def _install_stubs():
    """Stub optional runtime modules and agents/triggers so main.py can be tested without external SDKs."""
    from pydantic import BaseModel

    if "dotenv" not in sys.modules:
        try:
            __import__("dotenv")
        except ModuleNotFoundError:
            dotenv_mod = types.ModuleType("dotenv")
            dotenv_mod.load_dotenv = lambda *args, **kwargs: None
            sys.modules["dotenv"] = dotenv_mod

    if "uvicorn" not in sys.modules:
        try:
            __import__("uvicorn")
        except ModuleNotFoundError:
            uvicorn_mod = types.ModuleType("uvicorn")
            uvicorn_mod.run = lambda *args, **kwargs: None
            sys.modules["uvicorn"] = uvicorn_mod

    agents_mod = types.ModuleType("agents")

    class _DummyModel(BaseModel):
        ok: bool = True

    async def _chat_with_rex(**kwargs):
        raise RuntimeError("simulated gemini failure")

    async def _chat_with_rex_audio(**kwargs):
        raise RuntimeError("simulated audio failure")

    async def _noop(**kwargs):
        return _DummyModel()

    agents_mod.chat_with_rex = _chat_with_rex
    agents_mod.chat_with_rex_audio = _chat_with_rex_audio
    agents_mod.FALLBACK_REPLY = "fallback"
    agents_mod.get_battle_coach_advice = _noop
    agents_mod.BattleCoachResponse = _DummyModel
    agents_mod.get_quest_guidance = _noop
    agents_mod.QuestGuideResponse = _DummyModel
    agents_mod.generate_bedtime_chapter = _noop
    agents_mod.BedtimeChapterResponse = _DummyModel
    agents_mod.generate_developmental_report = _noop
    agents_mod.DevelopmentalReportResponse = _DummyModel

    triggers_mod = types.ModuleType("triggers")
    triggers_mod.evaluate_proactive_trigger = _noop
    triggers_mod.ProactiveTriggerResult = _DummyModel

    sys.modules["agents"] = agents_mod
    sys.modules["triggers"] = triggers_mod


_install_stubs()
import main  # noqa: E402


async def _call_asgi(
    app,
    method: str,
    path: str,
    headers: dict[str, str] | None = None,
    body: bytes = b"",
):
    raw_headers = [
        (k.lower().encode("latin-1"), v.encode("latin-1"))
        for k, v in (headers or {}).items()
    ]
    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": method,
        "scheme": "http",
        "path": path,
        "raw_path": path.encode("ascii"),
        "query_string": b"",
        "headers": raw_headers,
        "client": ("127.0.0.1", 12345),
        "server": ("testserver", 80),
    }
    sent = False

    async def receive():
        nonlocal sent
        if not sent:
            sent = True
            return {"type": "http.request", "body": body, "more_body": False}
        return {"type": "http.disconnect"}

    status_code = 0
    resp_headers: dict[str, str] = {}
    chunks: list[bytes] = []

    async def send(message):
        nonlocal status_code
        if message["type"] == "http.response.start":
            status_code = message["status"]
            for k, v in message.get("headers", []):
                resp_headers[k.decode("latin-1").lower()] = v.decode("latin-1")
        elif message["type"] == "http.response.body":
            chunks.append(message.get("body", b""))

    stdout_buf = io.StringIO()
    stderr_buf = io.StringIO()
    with contextlib.redirect_stdout(stdout_buf), contextlib.redirect_stderr(stderr_buf):
        await app(scope, receive, send)

    return (
        status_code,
        resp_headers,
        b"".join(chunks),
        stdout_buf.getvalue(),
        stderr_buf.getvalue(),
    )


class TraceMiddlewareTests(unittest.TestCase):
    VALID_TP = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"
    VALID_TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736"
    VALID_REQ_ID = "req-agy-test-001"

    def setUp(self):
        import main as agy_main

        # Tracing is the point here, not sign-in (tests/test_auth_and_security.py covers that).
        agy_main.app.dependency_overrides[agy_main.require_authenticated_uid] = lambda: (
            "test_uid"
        )
        self.addCleanup(agy_main.app.dependency_overrides.clear)
        self._orig_project = os.environ.get("GOOGLE_CLOUD_PROJECT")
        os.environ["GOOGLE_CLOUD_PROJECT"] = "little-heroes-quest-8842"

    def tearDown(self):
        if self._orig_project is None:
            os.environ.pop("GOOGLE_CLOUD_PROJECT", None)
        else:
            os.environ["GOOGLE_CLOUD_PROJECT"] = self._orig_project

    def test_valid_traceparent_and_request_id_echoed_and_logged(self):
        status, headers, body, stdout_text, _ = asyncio.run(
            _call_asgi(
                main.app,
                "GET",
                "/health",
                headers={
                    "traceparent": self.VALID_TP,
                    "X-Request-Id": self.VALID_REQ_ID,
                },
            )
        )
        self.assertEqual(status, 200)
        self.assertEqual(headers.get("traceparent"), self.VALID_TP)
        self.assertEqual(headers.get("x-request-id"), self.VALID_REQ_ID)
        self.assertEqual(json.loads(body)["status"], "ok")

        lines = [
            json.loads(line)
            for line in stdout_text.strip().splitlines()
            if line.strip()
        ]
        req_log = next(entry for entry in lines if entry["event"] == "http_request")
        self.assertEqual(req_log["traceId"], self.VALID_TRACE_ID)
        self.assertEqual(req_log["requestId"], self.VALID_REQ_ID)
        self.assertEqual(
            req_log["logging.googleapis.com/trace"],
            f"projects/little-heroes-quest-8842/traces/{self.VALID_TRACE_ID}",
        )
        self.assertIsInstance(req_log["durationMs"], int)

    def test_missing_and_injected_headers_generate_safe_w3c_ids(self):
        status, headers, _, _, _ = asyncio.run(
            _call_asgi(
                main.app,
                "GET",
                "/health",
                headers={
                    "traceparent": "bad\r\nX-Injected: 1",
                    "X-Request-Id": "bad id\r\n",
                },
            )
        )
        self.assertEqual(status, 200)
        self.assertRegex(
            headers["traceparent"], r"^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$"
        )
        self.assertRegex(headers["x-request-id"], r"^[A-Za-z0-9._-]{1,128}$")

    def test_cloud_trace_context_fallback(self):
        ctx = main.parse_trace_context(
            {"x-cloud-trace-context": f"{self.VALID_TRACE_ID}/999;o=1"}
        )
        self.assertEqual(ctx["traceId"], self.VALID_TRACE_ID)
        self.assertRegex(ctx["traceparent"], r"^00-[0-9a-f]{32}-[0-9a-f]{16}-01$")

    def test_rex_chat_error_emits_correlated_json_and_preserves_503(self):
        payload = json.dumps({"message": "Hi Rex", "heroName": "Leo"}).encode("utf-8")
        status, headers, body, _, stderr_text = asyncio.run(
            _call_asgi(
                main.app,
                "POST",
                "/api/rex/chat",
                headers={
                    "Content-Type": "application/json",
                    "traceparent": self.VALID_TP,
                    "X-Request-Id": self.VALID_REQ_ID,
                },
                body=payload,
            )
        )
        self.assertEqual(status, 503)
        self.assertEqual(headers.get("x-request-id"), self.VALID_REQ_ID)
        self.assertIn("Rex companion service unavailable", json.loads(body)["detail"])

        err_logs = [
            json.loads(line)
            for line in stderr_text.strip().splitlines()
            if line.strip()
        ]
        chat_err = next(
            entry for entry in err_logs if entry["event"] == "rex_chat_error"
        )
        self.assertEqual(chat_err["severity"], "ERROR")
        self.assertEqual(chat_err["traceId"], self.VALID_TRACE_ID)
        self.assertEqual(chat_err["requestId"], self.VALID_REQ_ID)
        self.assertEqual(
            chat_err["logging.googleapis.com/trace"],
            f"projects/little-heroes-quest-8842/traces/{self.VALID_TRACE_ID}",
        )
        self.assertIn("simulated gemini failure", chat_err["errorMessage"])

    def test_rex_audio_error_emits_correlated_json_and_preserves_canned_reply(self):
        boundary = "----TestBoundary123"
        secret_audio = b"CHILD_AUDIO_BYTES_DO_NOT_LOG"
        multipart_body = (
            (
                f"--{boundary}\r\n"
                f'Content-Disposition: form-data; name="audio"; filename="clip.webm"\r\n'
                f"Content-Type: audio/webm\r\n\r\n"
            ).encode("utf-8")
            + secret_audio
            + (
                f"\r\n--{boundary}\r\n"
                f'Content-Disposition: form-data; name="heroName"\r\n\r\n'
                f"Nova\r\n--{boundary}--\r\n"
            ).encode("utf-8")
        )

        status, headers, body, _, stderr_text = asyncio.run(
            _call_asgi(
                main.app,
                "POST",
                "/api/rex/audio",
                headers={
                    "Content-Type": f"multipart/form-data; boundary={boundary}",
                    "traceparent": self.VALID_TP,
                    "X-Request-Id": self.VALID_REQ_ID,
                },
                body=multipart_body,
            )
        )
        self.assertEqual(status, 200)
        self.assertEqual(headers.get("x-request-id"), self.VALID_REQ_ID)
        data = json.loads(body)
        self.assertIn("Rex heard your super voice, Nova", data["reply"])
        self.assertEqual(data["userTranscript"], "[Spoken voice]")

        err_logs = [
            json.loads(line)
            for line in stderr_text.strip().splitlines()
            if line.strip()
        ]
        audio_err = next(
            entry for entry in err_logs if entry["event"] == "rex_audio_error"
        )
        self.assertEqual(audio_err["traceId"], self.VALID_TRACE_ID)
        self.assertEqual(audio_err["requestId"], self.VALID_REQ_ID)
        self.assertNotIn("CHILD_AUDIO_BYTES_DO_NOT_LOG", stderr_text)


if __name__ == "__main__":
    unittest.main()
