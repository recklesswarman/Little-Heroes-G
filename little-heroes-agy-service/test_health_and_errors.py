"""
Tests for little-heroes-agy-service health/readiness probes, global error handling,
and 503 propagation across specialist agents and proactive triggers.
"""

from __future__ import annotations

import os
import sys
import time
import types
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

SERVICE_DIR = Path(__file__).resolve().parent
if str(SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(SERVICE_DIR))


def _install_stub_modules():
    """Install lightweight stubs for google.antigravity and firebase_admin if not installed."""
    if "google.antigravity" not in sys.modules:
        google_mod = sys.modules.setdefault("google", types.ModuleType("google"))
        agy_mod = types.ModuleType("google.antigravity")
        agy_types = types.ModuleType("google.antigravity.types")

        class _StubObj:
            def __init__(self, *args, **kwargs):
                self.args = args
                self.kwargs = kwargs

        class _AgentBehavior:
            AUTONOMOUS = "AUTONOMOUS"

        agy_types.SubagentConfig = _StubObj
        agy_types.SubagentCapabilities = _StubObj
        agy_types.AgentBehavior = _AgentBehavior
        agy_types.BudgetConfig = _StubObj
        agy_types.CapabilitiesConfig = _StubObj
        agy_types.CompactionConfig = _StubObj

        class _StubAgent:
            def __init__(self, config):
                self.config = config

            async def __aenter__(self):
                return self

            async def __aexit__(self, exc_type, exc, tb):
                return False

            async def chat(self, *args, **kwargs):
                raise RuntimeError("stub agent failure")

        agy_mod.Agent = _StubAgent
        agy_mod.LocalAgentConfig = _StubObj
        agy_mod.ToolContext = _StubObj
        agy_mod.types = agy_types
        agy_mod.__getattr__ = lambda _name: _StubObj
        agy_types.__getattr__ = lambda _name: _StubObj
        google_mod.antigravity = agy_mod
        sys.modules["google.antigravity"] = agy_mod
        sys.modules["google.antigravity.types"] = agy_types

    if "firebase_admin" not in sys.modules:
        fb_mod = types.ModuleType("firebase_admin")
        fb_mod.initialize_app = MagicMock()
        fb_creds = types.ModuleType("firebase_admin.credentials")
        fb_creds.Certificate = MagicMock()
        fb_firestore = types.ModuleType("firebase_admin.firestore")
        fb_firestore.client = MagicMock()
        fb_auth = types.ModuleType("firebase_admin.auth")
        fb_auth.verify_id_token = MagicMock(return_value={"uid": "test_uid"})
        fb_mod.credentials = fb_creds
        fb_mod.firestore = fb_firestore
        fb_mod.auth = fb_auth
        sys.modules["firebase_admin.auth"] = fb_auth
        sys.modules["firebase_admin"] = fb_mod
        sys.modules["firebase_admin.credentials"] = fb_creds
        sys.modules["firebase_admin.firestore"] = fb_firestore


_install_stub_modules()

from fastapi.testclient import TestClient  # noqa: E402
import main as agy_main  # noqa: E402


class TestAgyHealthAndErrors(unittest.TestCase):
    def _reset_ready_cache(self):
        agy_main._READY_CACHE["at"] = 0.0
        agy_main._READY_CACHE["response"] = None

    def setUp(self):
        # These tests are about errors and health, not sign-in (tests/test_auth_and_security.py covers that).
        agy_main.rate_limiter.reset()
        agy_main.app.dependency_overrides[agy_main.require_authenticated_uid] = lambda: (
            "test_uid"
        )
        hh_patch = patch.object(
            agy_main,
            "authorize_household_access",
            side_effect=lambda household_id, uid: household_id or "hh_test",
        )
        hh_patch.start()
        self.addCleanup(hh_patch.stop)
        self.addCleanup(agy_main.app.dependency_overrides.clear)
        self.addCleanup(agy_main.rate_limiter.reset)
        self._reset_ready_cache()
        self.addCleanup(self._reset_ready_cache)
        self.client = TestClient(agy_main.app, raise_server_exceptions=False)

    def test_liveness_health_routes(self):
        for route in ("/health", "/api/rex/health"):
            res = self.client.get(route)
            self.assertEqual(res.status_code, 200)
            self.assertEqual(res.json()["status"], "ok")

    def test_ready_returns_200_when_gemini_and_firestore_ok(self):
        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}, clear=False),
            patch.object(agy_main, "_check_firestore_sync", return_value=None),
        ):
            for route in ("/ready", "/api/rex/ready"):
                res = self.client.get(route)
                self.assertEqual(res.status_code, 200)
                body = res.json()
                self.assertEqual(body["status"], "ok")
                self.assertTrue(body["checks"]["gemini"]["ok"])
                self.assertTrue(body["checks"]["firestore"]["ok"])

    def test_ready_returns_503_when_gemini_missing(self):
        env = {
            k: v
            for k, v in os.environ.items()
            if k not in ("GEMINI_API_KEY", "USE_VERTEX")
        }
        with (
            patch.dict(os.environ, env, clear=True),
            patch.object(agy_main, "_check_firestore_sync", return_value=None),
        ):
            res = self.client.get("/ready")
            self.assertEqual(res.status_code, 503)
            body = res.json()
            self.assertEqual(body["status"], "degraded")
            self.assertFalse(body["checks"]["gemini"]["ok"])

    def test_ready_returns_503_when_firestore_fails_or_times_out(self):
        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}, clear=False),
            patch.object(
                agy_main,
                "_check_firestore_sync",
                side_effect=RuntimeError("firestore unreachable"),
            ),
        ):
            res = self.client.get("/api/rex/ready")
            self.assertEqual(res.status_code, 503)
            body = res.json()
            self.assertEqual(body["status"], "degraded")
            self.assertFalse(body["checks"]["firestore"]["ok"])

        def _slow():
            time.sleep(0.2)

        self._reset_ready_cache()
        import io
        import json

        stderr_buf = io.StringIO()
        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}, clear=False),
            patch.object(agy_main, "READINESS_TIMEOUT_SECONDS", 0.02),
            patch.object(agy_main, "_check_firestore_sync", side_effect=_slow),
            patch.object(agy_main.sys, "stderr", stderr_buf),
        ):
            res = self.client.get(
                "/ready",
                headers={
                    "X-Request-Id": "req-ready-timeout-1",
                    "X-Cloud-Trace-Context": "4bf92f3577b34da6a3ce929d0e0e4736/1;o=1",
                },
            )
            self.assertEqual(res.status_code, 503)
            self.assertEqual(
                res.json()["checks"]["firestore"], {"ok": False, "error": "timeout"}
            )

        timeout_logs = [
            json.loads(line)
            for line in stderr_buf.getvalue().splitlines()
            if line.strip()
            and json.loads(line).get("event") == "readiness_firestore_timeout"
        ]
        self.assertEqual(len(timeout_logs), 1)
        self.assertEqual(timeout_logs[0]["severity"], "WARNING")
        self.assertEqual(timeout_logs[0]["timeoutSeconds"], 0.02)
        self.assertEqual(timeout_logs[0]["requestId"], "req-ready-timeout-1")
        self.assertIn(
            "4bf92f3577b34da6a3ce929d0e0e4736",
            timeout_logs[0].get("logging.googleapis.com/trace", ""),
        )

    def test_global_exception_handler_returns_500_json_for_unguarded_routes(self):
        with patch.object(
            agy_main,
            "get_battle_coach_advice",
            new=AsyncMock(side_effect=ValueError("unexpected bug")),
        ):
            res = self.client.post(
                "/api/rex/battle-coach",
                json={"bossId": "sugar_bandit", "heroName": "Leo"},
            )
            self.assertEqual(res.status_code, 500)
            body = res.json()
            self.assertEqual(body["error"], "Internal server error")

    def test_specialist_agents_return_friendly_fallbacks_and_proactive_reports_degraded_on_error(
        self,
    ):
        # Kid-facing specialist agents use the stubbed Agent which raises RuntimeError ->
        # friendly HTTP 200 fallbacks so a brief model outage never shows the child an error.
        cases = [
            (
                "/api/rex/battle-coach",
                {"bossId": "sugar_bandit", "heroName": "Leo"},
                "coach_text",
            ),
        ]
        for path, payload, expected_key in cases:
            with self.subTest(path=path):
                res = self.client.post(path, json=payload)
                self.assertEqual(
                    res.status_code,
                    200,
                    f"Expected 200 fallback for {path}, got {res.status_code}: {res.text}",
                )
                self.assertIn(expected_key, res.json())

        # Parent developmental reports fail closed with HTTP 503 (AgentUnavailableError)
        # instead of returning hardcoded synthetic fallback scores.
        with self.subTest(path="/api/rex/parent-report"):
            res = self.client.post(
                "/api/rex/parent-report",
                json={"childName": "Leo", "weekLabel": "This Week"},
            )
            self.assertEqual(
                res.status_code,
                503,
                f"Expected 503 for /api/rex/parent-report, got {res.status_code}: {res.text}",
            )
            self.assertEqual(res.json()["detail"], "AI agent service unavailable")

        # Explicit AgentUnavailableError is still mapped to HTTP 503 by the global handler.
        with patch.object(
            agy_main,
            "get_battle_coach_advice",
            new=AsyncMock(side_effect=agy_main.AgentUnavailableError("quota exceeded")),
        ):
            res = self.client.post(
                "/api/rex/battle-coach",
                json={"bossId": "sugar_bandit", "heroName": "Leo"},
            )
            self.assertEqual(res.status_code, 503)
            self.assertEqual(res.json()["detail"], "AI agent service unavailable")

        # Proactive triggers use explicit degraded telemetry (degraded=True + fallback_reason)
        # verified by scratch/verify_fail_closed_safety_telemetry.mjs.
        proactive_cases = [
            {
                "triggerType": "bedtime_checkin",
                "heroName": "Leo",
                "brushedEveningToday": False,
            },
            {"triggerType": "morning_streak", "heroName": "Leo", "streak": 4},
        ]
        for payload in proactive_cases:
            with self.subTest(
                path="/api/rex/proactive", trigger=payload["triggerType"]
            ):
                res = self.client.post("/api/rex/proactive", json=payload)
                self.assertEqual(res.status_code, 200)
                body = res.json()
                self.assertTrue(body["degraded"])
                self.assertEqual(body["fallback_reason"], "exception:RuntimeError")


if __name__ == "__main__":
    unittest.main()
