"""
tests/test_auth_and_security.py
───────────────────────────────
Verifies Firebase ID token authentication, householdId format validation,
Firestore household membership checks, and uid-scoped anonymous persistence.

Uses FastAPI's TestClient when httpx is available, and falls back to a
lightweight in-process ASGI runner so the real FastAPI app (routing,
Depends, Header, UploadFile streaming, HTTPException) is always exercised
even in minimal environments without httpx/firebase_admin/google-antigravity.
"""

from __future__ import annotations

import asyncio
import json
import os
import sys
import tempfile
import types as pytypes
import unittest
from typing import Any
from pathlib import Path
from unittest.mock import AsyncMock, patch

SERVICE_DIR = Path(__file__).resolve().parent.parent
if str(SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(SERVICE_DIR))


def _install_optional_stubs() -> None:
    """Stub optional third-party modules if not installed in the test environment."""
    if "dotenv" not in sys.modules:
        try:
            import dotenv  # noqa: F401
        except ImportError:
            dotenv_mod: Any = pytypes.ModuleType("dotenv")
            dotenv_mod.load_dotenv = lambda *a, **kw: False
            sys.modules["dotenv"] = dotenv_mod

    if "firebase_admin" not in sys.modules:
        try:
            import firebase_admin  # noqa: F401
        except ImportError:
            fb_mod: Any = pytypes.ModuleType("firebase_admin")
            fb_mod._apps = {}
            fb_mod.initialize_app = lambda *a, **kw: fb_mod._apps.setdefault(
                "default", object()
            )
            fb_auth: Any = pytypes.ModuleType("firebase_admin.auth")
            fb_auth.verify_id_token = lambda token: {"uid": "stub_uid"}
            fb_cred: Any = pytypes.ModuleType("firebase_admin.credentials")
            fb_cred.Certificate = lambda path: object()
            fb_fs: Any = pytypes.ModuleType("firebase_admin.firestore")
            fb_fs.client = lambda: None
            fb_mod.auth = fb_auth
            fb_mod.credentials = fb_cred
            fb_mod.firestore = fb_fs
            sys.modules["firebase_admin"] = fb_mod
            sys.modules["firebase_admin.auth"] = fb_auth
            sys.modules["firebase_admin.credentials"] = fb_cred
            sys.modules["firebase_admin.firestore"] = fb_fs

    if "google.antigravity" not in sys.modules:
        try:
            import google.antigravity  # noqa: F401
        except ImportError:
            google_pkg: Any = sys.modules.setdefault(
                "google", pytypes.ModuleType("google")
            )
            agy_mod: Any = pytypes.ModuleType("google.antigravity")
            agy_types: Any = pytypes.ModuleType("google.antigravity.types")

            class _DummyMeta(type):
                def __getattr__(cls, name):
                    return name

            class _Dummy(metaclass=_DummyMeta):
                def __init__(self, *args, **kwargs):
                    self.args = args
                    self.kwargs = kwargs

            class _StopReason:
                MAX_MODEL_CALLS_EXCEEDED = "MAX_MODEL_CALLS_EXCEEDED"
                MAX_TOOL_CALLS_EXCEEDED = "MAX_TOOL_CALLS_EXCEEDED"
                MAX_INPUT_TOKENS_EXCEEDED = "MAX_INPUT_TOKENS_EXCEEDED"
                MAX_OUTPUT_TOKENS_EXCEEDED = "MAX_OUTPUT_TOKENS_EXCEEDED"
                MAX_TOTAL_TOKENS_EXCEEDED = "MAX_TOTAL_TOKENS_EXCEEDED"
                STOP = "STOP"

            class _LocalAgentConfig:
                def __init__(self, **kwargs):
                    self.__dict__.update(kwargs)

            class _StubResponse:
                def __init__(self, data=None, text="Rawr!"):
                    self.stop_reason = _StopReason.STOP
                    self._data = data or {
                        "reply": "Rawr! Hi Little Hero!",
                        "emotion": "happy",
                        "voice_tone": "playful",
                    }
                    self._text = text

                async def structured_output(self):
                    return self._data

                async def text(self):
                    return self._text

            class _StubAgent:
                def __init__(self, config):
                    self.config = config
                    self.conversation_id = (
                        getattr(config, "conversation_id", None) or "conv-new-123"
                    )

                async def __aenter__(self):
                    return self

                async def __aexit__(self, exc_type, exc, tb):
                    return False

                async def chat(self, prompt):
                    await asyncio.sleep(0.005)
                    return _StubResponse()

            agy_types.CapabilitiesConfig = _Dummy
            agy_types.BudgetConfig = _Dummy
            agy_types.SubagentConfig = _Dummy
            agy_types.SubagentCapabilities = _Dummy
            agy_types.Audio = _Dummy
            agy_types.StopReason = _StopReason
            agy_types.__getattr__ = lambda _name: _Dummy

            agy_mod.Agent = _StubAgent
            agy_mod.LocalAgentConfig = _LocalAgentConfig
            agy_mod.SubagentDefinition = _Dummy
            agy_mod.ToolContext = _Dummy
            agy_mod.types = agy_types
            google_pkg.antigravity = agy_mod
            sys.modules["google.antigravity"] = agy_mod
            sys.modules["google.antigravity.types"] = agy_types


_install_optional_stubs()

import auth as agy_auth  # noqa: E402
import main as agy_main  # noqa: E402
from persistence import firestore_store  # noqa: E402
from agents import (  # noqa: E402
    BattleCoachResponse,
    DevelopmentalReportResponse,
)
from agents.parent_intelligence import PillarScore  # noqa: E402
from schemas import RexAgentResponse  # noqa: E402
from triggers import ProactiveTriggerResult  # noqa: E402


class _SimpleResponse:
    def __init__(self, status_code: int, headers: dict[str, str], body: bytes):
        self.status_code = status_code
        self.headers = headers
        self.content = body

    def json(self):
        return json.loads(self.content.decode("utf-8"))


class _ASGIClient:
    """Minimal ASGI client used when httpx is not installed for starlette.testclient."""

    def __init__(self, app):
        self.app = app

    def request(
        self,
        method: str,
        path: str,
        *,
        headers: dict[str, str] | None = None,
        json_body=None,
        raw_body: bytes | None = None,
        content_type: str | None = None,
    ) -> _SimpleResponse:
        req_headers = {k.lower(): v for k, v in (headers or {}).items()}
        body = b""
        if json_body is not None:
            body = json.dumps(json_body).encode("utf-8")
            req_headers.setdefault("content-type", "application/json")
        elif raw_body is not None:
            body = raw_body
            if content_type:
                req_headers["content-type"] = content_type

        raw_headers = [
            (k.encode("latin-1"), v.encode("latin-1")) for k, v in req_headers.items()
        ]
        scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": method.upper(),
            "scheme": "http",
            "path": path,
            "raw_path": path.encode("ascii"),
            "query_string": b"",
            "headers": raw_headers,
            "client": ("127.0.0.1", 12345),
            "server": ("testserver", 80),
        }
        return asyncio.run(self._call(scope, body))

    async def _call(self, scope, body: bytes) -> _SimpleResponse:
        sent_body = False
        status_code = 500
        resp_headers: dict[str, str] = {}
        chunks: list[bytes] = []

        async def receive():
            nonlocal sent_body
            if not sent_body:
                sent_body = True
                return {"type": "http.request", "body": body, "more_body": False}
            return {"type": "http.disconnect"}

        async def send(message):
            nonlocal status_code
            if message["type"] == "http.response.start":
                status_code = message["status"]
                resp_headers.update(
                    {
                        k.decode("latin-1").lower(): v.decode("latin-1")
                        for k, v in message.get("headers", [])
                    }
                )
            elif message["type"] == "http.response.body":
                chunks.append(message.get("body", b""))

        await self.app(scope, receive, send)
        return _SimpleResponse(status_code, resp_headers, b"".join(chunks))

    def get(self, path: str, headers: dict[str, str] | None = None) -> _SimpleResponse:
        return self.request("GET", path, headers=headers)

    def post(
        self,
        path: str,
        *,
        headers: dict[str, str] | None = None,
        json=None,
        data: dict[str, str] | None = None,
        files: dict[str, tuple[str, bytes, str]] | None = None,
    ) -> _SimpleResponse:
        if files is not None:
            boundary = "----LittleHeroesTestBoundary"
            parts: list[bytes] = []
            for k, v in (data or {}).items():
                parts.append(
                    f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode(
                        "utf-8"
                    )
                )
            for field_name, (filename, content, mime) in files.items():
                parts.append(
                    (
                        f"--{boundary}\r\n"
                        f'Content-Disposition: form-data; name="{field_name}"; filename="{filename}"\r\n'
                        f"Content-Type: {mime}\r\n\r\n"
                    ).encode("utf-8")
                    + content
                    + b"\r\n"
                )
            parts.append(f"--{boundary}--\r\n".encode("utf-8"))
            return self.request(
                "POST",
                path,
                headers=headers,
                raw_body=b"".join(parts),
                content_type=f"multipart/form-data; boundary={boundary}",
            )
        return self.request("POST", path, headers=headers, json_body=json)


def _make_client():
    try:
        from fastapi.testclient import TestClient  # noqa: WPS433

        return TestClient(agy_main.app)
    except RuntimeError:
        return _ASGIClient(agy_main.app)


class _FakeDocSnap:
    def __init__(self, doc_id: str, data: dict | None):
        self.id = doc_id
        self._data = data
        self.exists = data is not None

    def to_dict(self):
        return dict(self._data) if self._data is not None else None


class _FakeDocRef:
    def __init__(
        self,
        store: dict[tuple[str, ...], dict],
        path: tuple[str, ...],
        reads: list[tuple[str, ...]],
    ):
        self._store = store
        self._path = path
        self._reads = reads

    def collection(self, name: str) -> "_FakeCollectionRef":
        return _FakeCollectionRef(self._store, self._path + (name,), self._reads)

    def get(self) -> _FakeDocSnap:
        self._reads.append(self._path)
        return _FakeDocSnap(self._path[-1], self._store.get(self._path))

    def set(self, data: dict, merge: bool = False) -> None:
        if merge and self._path in self._store:
            self._store[self._path].update(data)
        else:
            self._store[self._path] = dict(data)


class _FakeCollectionRef:
    def __init__(
        self,
        store: dict[tuple[str, ...], dict],
        path: tuple[str, ...],
        reads: list[tuple[str, ...]],
    ):
        self._store = store
        self._path = path
        self._reads = reads

    def document(self, doc_id: str) -> _FakeDocRef:
        return _FakeDocRef(self._store, self._path + (doc_id,), self._reads)

    def stream(self):
        self._reads.append(self._path)
        prefix_len = len(self._path)
        out = []
        for path, data in self._store.items():
            if len(path) == prefix_len + 1 and path[:prefix_len] == self._path:
                out.append(_FakeDocSnap(path[-1], data))
        return out


class _FakeFirestoreDB:
    def __init__(self, initial: dict[tuple[str, ...], dict] | None = None):
        self.store: dict[tuple[str, ...], dict] = dict(initial or {})
        self.reads: list[tuple[str, ...]] = []

    def collection(self, name: str) -> _FakeCollectionRef:
        return _FakeCollectionRef(self.store, (name,), self.reads)


class AgyAuthAndSecurityTests(unittest.TestCase):
    def setUp(self):
        agy_main.rate_limiter.reset()
        agy_auth.clear_membership_cache()
        self.addCleanup(agy_auth.clear_membership_cache)
        self.client = _make_client()
        self.db = _FakeFirestoreDB(
            {
                ("households", "FAM_1234", "members", "uid_alice"): {"role": "parent"},
                ("households", "FAM_1234", "members", "uid_anon_kid"): {
                    "role": "device"
                },
                (
                    "households",
                    "FAM_1234",
                    "heroes",
                    "hero_1",
                    "rexMemory",
                    "favorite_color",
                ): {"value": "green"},
            }
        )
        self._orig_admin_init = firestore_store._admin_initialised
        self._orig_fs_client = firestore_store._firestore_client
        firestore_store._admin_initialised = True
        firestore_store._firestore_client = None

        self.valid_tokens = {
            "valid-alice-token": {
                "uid": "uid_alice",
                "firebase": {"sign_in_provider": "google.com"},
            },
            "valid-bob-token": {
                "uid": "uid_bob",
                "firebase": {"sign_in_provider": "password"},
            },
            "anon-canary-token": {
                "uid": "anon_canary_uid_12345",
                "firebase": {"sign_in_provider": "anonymous"},
            },
            "anon-kid-member-token": {
                "uid": "uid_anon_kid",
                "firebase": {"sign_in_provider": "anonymous"},
            },
        }

        def fake_verify(token: str):
            if token in self.valid_tokens:
                return self.valid_tokens[token]
            raise ValueError("Invalid token")

        self.verify_patch = patch.object(
            agy_auth.firebase_auth, "verify_id_token", side_effect=fake_verify
        )
        self.fs_patch = patch.object(
            firestore_store.firestore, "client", return_value=self.db
        )
        self.verify_patch.start()
        self.fs_patch.start()

    def tearDown(self):
        self.verify_patch.stop()
        self.fs_patch.stop()
        firestore_store._admin_initialised = self._orig_admin_init
        firestore_store._firestore_client = self._orig_fs_client

    def test_health_endpoints_remain_unauthenticated(self):
        for path in ("/health", "/api/rex/health"):
            res = self.client.get(path)
            self.assertEqual(res.status_code, 200, f"{path} should be unauthenticated")
            self.assertEqual(res.json()["status"], "ok")

    def test_all_four_post_routes_return_401_without_token_and_make_zero_calls(self):
        routes = [
            (
                "/api/rex/chat",
                {"message": "hi", "heroId": "hero_1", "householdId": "FAM_1234"},
            ),
            ("/api/rex/battle-coach", {"bossId": "plaque_monster"}),
            ("/api/rex/parent-report", {"childName": "Leo"}),
            ("/api/rex/proactive", {"triggerType": "bedtime_checkin"}),
        ]
        with (
            patch.object(agy_main, "chat_with_rex", new_callable=AsyncMock) as m_chat,
            patch.object(
                agy_main, "get_battle_coach_advice", new_callable=AsyncMock
            ) as m_battle,
            patch.object(
                agy_main, "generate_developmental_report", new_callable=AsyncMock
            ) as m_report,
            patch.object(
                agy_main, "evaluate_proactive_trigger", new_callable=AsyncMock
            ) as m_proactive,
        ):
            for path, payload in routes:
                res_missing = self.client.post(path, json=payload)
                self.assertEqual(
                    res_missing.status_code, 401, f"{path} without auth must return 401"
                )
                res_bad = self.client.post(
                    path,
                    json=payload,
                    headers={"Authorization": "Bearer invalid-token"},
                )
                self.assertEqual(
                    res_bad.status_code,
                    401,
                    f"{path} with invalid token must return 401",
                )

            self.assertEqual(
                self.db.reads,
                [],
                "Unauthenticated calls must make zero Firestore lookups",
            )
            for mock_fn in (m_chat, m_battle, m_report, m_proactive):
                mock_fn.assert_not_called()

    def test_firebase_admin_failure_is_503_not_a_bad_token(self):
        with patch.object(
            agy_auth, "ensure_firebase", side_effect=RuntimeError("no credentials")
        ):
            res = self.client.post(
                "/api/rex/chat",
                headers={"Authorization": "Bearer valid-alice-token"},
                json={"message": "hi", "heroId": "hero_1"},
            )
        self.assertEqual(
            res.status_code,
            503,
            "a broken Firebase setup is an outage, not a sign-in problem",
        )

    def test_membership_check_runs_off_the_event_loop(self):
        seen = {}

        def fake_membership(household_id, uid):
            try:
                asyncio.get_running_loop()
                seen["on_loop"] = True
            except RuntimeError:
                seen["on_loop"] = False
            return False

        with patch.object(
            agy_auth, "verify_household_membership", side_effect=fake_membership
        ):
            res = self.client.post(
                "/api/rex/chat",
                headers={"Authorization": "Bearer valid-bob-token"},
                json={"message": "hi", "heroId": "hero_1", "householdId": "FAM_1234"},
            )
        self.assertEqual(res.status_code, 403)
        self.assertIs(
            seen.get("on_loop"),
            False,
            "the Firestore read must not block the event loop",
        )

    def test_malformed_household_id_returns_400_before_firestore_lookup(self):
        bad_ids = [
            "abc",  # < 4 chars
            "a" * 33,  # > 32 chars
            "../other_household",
            "FAM_1234/heroes/x",
            "FAM 1234",
            "FAM$1234",
        ]
        headers = {"Authorization": "Bearer valid-alice-token"}
        with patch.object(agy_main, "chat_with_rex", new_callable=AsyncMock) as m_chat:
            # Empty string in JSON body must also return 400
            res_empty = self.client.post(
                "/api/rex/chat",
                headers=headers,
                json={"message": "hi", "heroId": "hero_1", "householdId": ""},
            )
            self.assertEqual(res_empty.status_code, 400)

            for bad_id in bad_ids:
                res = self.client.post(
                    "/api/rex/chat",
                    headers=headers,
                    json={"message": "hi", "heroId": "hero_1", "householdId": bad_id},
                )
                self.assertEqual(
                    res.status_code,
                    400,
                    f"Malformed householdId {bad_id!r} must return 400",
                )

            self.assertEqual(
                self.db.reads,
                [],
                "Malformed householdId must be rejected before Firestore lookup",
            )
            m_chat.assert_not_called()

    def test_non_member_household_returns_403_without_invoking_agent(self):
        headers = {"Authorization": "Bearer valid-bob-token"}
        with patch.object(agy_main, "chat_with_rex", new_callable=AsyncMock) as m_chat:
            res_chat = self.client.post(
                "/api/rex/chat",
                headers=headers,
                json={
                    "message": "steal memory",
                    "heroId": "hero_1",
                    "householdId": "FAM_1234",
                },
            )
            self.assertEqual(res_chat.status_code, 403)

            m_chat.assert_not_called()
            # Only membership lookup should have occurred, never rexMemory/rexAgent
            for read_path in self.db.reads:
                self.assertEqual(
                    read_path, ("households", "FAM_1234", "members", "uid_bob")
                )

    def test_member_household_succeeds_and_preserves_firestore_paths(self):
        headers = {"Authorization": "Bearer valid-alice-token"}
        reply = RexAgentResponse(
            reply="Rawr Leo!", emotion="excited", voice_tone="energetic"
        )
        with patch.object(
            agy_main, "chat_with_rex", new_callable=AsyncMock, return_value=reply
        ) as m_chat:
            res = self.client.post(
                "/api/rex/chat",
                headers=headers,
                json={"message": "hi", "heroId": "hero_1", "householdId": "FAM_1234"},
            )
            self.assertEqual(res.status_code, 200)
            self.assertEqual(res.json()["reply"], "Rawr Leo!")
            m_chat.assert_awaited_once()
            self.assertEqual(m_chat.call_args.kwargs["uid"], "uid_alice")
            self.assertEqual(m_chat.call_args.kwargs["household_id"], "FAM_1234")

        # Verify persistence preserves households/{householdId}/heroes/{heroId}/...
        with tempfile.TemporaryDirectory() as tmpdir:
            mem = firestore_store.load_rex_memory("hero_1", "FAM_1234", uid="uid_alice")
            self.assertEqual(mem, {"favorite_color": "green"})
            firestore_store.save_conversation_id(
                "hero_1", "FAM_1234", "conv-1", tmpdir, uid="uid_alice"
            )
            self.assertIn(
                ("households", "FAM_1234", "heroes", "hero_1", "rexAgent", "state"),
                self.db.store,
            )

    def test_omitted_household_scopes_memory_strictly_by_uid(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            firestore_store.save_rex_fact(
                "hero_1", None, "favorite_dino", "T-Rex", uid="uid_alice"
            )
            firestore_store.save_conversation_id(
                "hero_1", None, "conv-alice", tmpdir, uid="uid_alice"
            )

            state_key = ("users", "uid_alice", "heroes", "hero_1", "rexAgent", "state")
            # A save alone never marks the doc migrated; the first load's backfill does.
            self.assertNotIn("memorySchemaVersion", self.db.store[state_key])
            firestore_store.load_rex_memory("hero_1", None, uid="uid_alice")
            firestore_store._wait_for_pending_backfills()
            self.assertIn(state_key, self.db.store)
            state_doc = self.db.store[state_key]
            self.assertEqual(state_doc.get("conversationId"), "conv-alice")
            self.assertEqual(
                state_doc.get("memorySchemaVersion"),
                firestore_store.REX_MEMORY_SCHEMA_VERSION,
            )
            self.assertEqual(
                (state_doc.get("rexMemory") or {})
                .get("favorite_dino", {})
                .get("value"),
                "T-Rex",
            )
            # Global heroes/{heroId} must never be written
            for path in self.db.store:
                self.assertNotEqual(
                    path[0], "heroes", "Global heroes/ namespace must never be used"
                )

            # Another user (uid_bob) with the same hero_id sees empty memory
            self.assertEqual(
                firestore_store.load_rex_memory("hero_1", None, uid="uid_bob"), {}
            )
            self.assertEqual(
                firestore_store.load_rex_memory("hero_1", None, uid="uid_alice"),
                {"favorite_dino": "T-Rex"},
            )

    def test_other_three_authenticated_routes_succeed_with_valid_token(self):
        headers = {"Authorization": "Bearer valid-alice-token"}
        with (
            patch.object(
                agy_main,
                "get_battle_coach_advice",
                new_callable=AsyncMock,
                return_value=BattleCoachResponse(
                    coach_text="Scrub!",
                    suggested_move="scrub",
                    target_quadrant=1,
                    urgency="normal",
                ),
            ),
            patch.object(
                agy_main,
                "generate_developmental_report",
                new_callable=AsyncMock,
                return_value=DevelopmentalReportResponse(
                    child_or_household_name="Leo",
                    week_label="This Week",
                    executive_summary="Great week",
                    routine_mastery_pillar=PillarScore(
                        title="Routine",
                        score=92,
                        status="Thriving",
                        key_achievement="Bedtime",
                        actionable_tip="Nice job",
                    ),
                    cognitive_pillar=PillarScore(
                        title="Cognitive",
                        score=85,
                        status="Thriving",
                        key_achievement="Read",
                        actionable_tip="More books",
                    ),
                    hygiene_pillar=PillarScore(
                        title="Hygiene",
                        score=90,
                        status="Thriving",
                        key_achievement="Brushed",
                        actionable_tip="Keep going",
                    ),
                    emotional_pillar=PillarScore(
                        title="Emotional",
                        score=88,
                        status="Thriving",
                        key_achievement="Kindness",
                        actionable_tip="Keep caring",
                    ),
                    standout_milestone="7-day streak",
                    coach_recommendation_for_next_week="Celebrate",
                ),
            ),
            patch.object(
                agy_main,
                "evaluate_proactive_trigger",
                new_callable=AsyncMock,
                return_value=ProactiveTriggerResult(
                    should_notify=True,
                    trigger_type="bedtime_checkin",
                    rex_message=RexAgentResponse(
                        reply="Time to brush!",
                        emotion="excited",
                        voice_tone="energetic",
                    ),
                ),
            ),
        ):
            self.assertEqual(
                self.client.post(
                    "/api/rex/battle-coach",
                    headers=headers,
                    json={"bossId": "plaque", "householdId": "FAM_1234"},
                ).status_code,
                200,
            )
            self.assertEqual(
                self.client.post(
                    "/api/rex/parent-report",
                    headers=headers,
                    json={"childName": "Leo", "householdId": "FAM_1234"},
                ).status_code,
                200,
            )
            self.assertEqual(
                self.client.post(
                    "/api/rex/proactive",
                    headers=headers,
                    json={"triggerType": "bedtime_checkin", "householdId": "FAM_1234"},
                ).status_code,
                200,
            )

    def test_anonymous_household_member_succeeds_on_all_ai_routes(self):
        """Kids' devices sign in anonymously and join via household code."""
        headers = {"Authorization": "Bearer anon-kid-member-token"}
        with (
            patch.object(
                agy_main,
                "chat_with_rex",
                new_callable=AsyncMock,
                return_value=RexAgentResponse(
                    reply="Rawr Leo!", emotion="excited", voice_tone="energetic"
                ),
            ),
            patch.object(
                agy_main,
                "get_battle_coach_advice",
                new_callable=AsyncMock,
                return_value=BattleCoachResponse(
                    coach_text="Scrub!",
                    suggested_move="scrub",
                    target_quadrant=1,
                    urgency="normal",
                ),
            ),
            patch.object(
                agy_main,
                "generate_developmental_report",
                new_callable=AsyncMock,
                return_value=DevelopmentalReportResponse(
                    child_or_household_name="Leo",
                    week_label="This Week",
                    executive_summary="Great week",
                    routine_mastery_pillar=PillarScore(
                        title="Routine",
                        score=92,
                        status="Thriving",
                        key_achievement="Bedtime",
                        actionable_tip="Nice job",
                    ),
                    cognitive_pillar=PillarScore(
                        title="Cognitive",
                        score=85,
                        status="Thriving",
                        key_achievement="Read",
                        actionable_tip="More books",
                    ),
                    hygiene_pillar=PillarScore(
                        title="Hygiene",
                        score=90,
                        status="Thriving",
                        key_achievement="Brushed",
                        actionable_tip="Keep going",
                    ),
                    emotional_pillar=PillarScore(
                        title="Emotional",
                        score=88,
                        status="Thriving",
                        key_achievement="Kindness",
                        actionable_tip="Keep caring",
                    ),
                    standout_milestone="7-day streak",
                    coach_recommendation_for_next_week="Celebrate",
                ),
            ),
            patch.object(
                agy_main,
                "evaluate_proactive_trigger",
                new_callable=AsyncMock,
                return_value=ProactiveTriggerResult(
                    should_notify=True,
                    trigger_type="bedtime_checkin",
                    rex_message=RexAgentResponse(
                        reply="Time to brush!",
                        emotion="excited",
                        voice_tone="energetic",
                    ),
                ),
            ),
        ):
            routes = [
                (
                    "/api/rex/chat",
                    {"message": "hi", "heroId": "hero_1", "householdId": "FAM_1234"},
                ),
                (
                    "/api/rex/battle-coach",
                    {"bossId": "plaque", "householdId": "FAM_1234"},
                ),
                (
                    "/api/rex/parent-report",
                    {"childName": "Leo", "householdId": "FAM_1234"},
                ),
                (
                    "/api/rex/proactive",
                    {"triggerType": "bedtime_checkin", "householdId": "FAM_1234"},
                ),
            ]
            for path, payload in routes:
                res = self.client.post(path, headers=headers, json=payload)
                self.assertEqual(
                    res.status_code,
                    200,
                    f"{path} must allow anonymous kids' devices that are verified household members",
                )

    def test_unlinked_anonymous_caller_rejected_on_all_ai_routes(self):
        """Unlinked anonymous tokens are blocked by missing/non-member household checks."""
        headers = {"Authorization": "Bearer anon-canary-token"}
        missing_hh_routes = [
            ("/api/rex/chat", {"message": "hi", "heroId": "hero_1"}),
            ("/api/rex/battle-coach", {"bossId": "plaque_monster"}),
            ("/api/rex/parent-report", {"childName": "Leo"}),
            ("/api/rex/proactive", {"triggerType": "bedtime_checkin"}),
        ]
        foreign_hh_routes = [
            (
                "/api/rex/chat",
                {"message": "hi", "heroId": "hero_1", "householdId": "FAM_1234"},
            ),
            (
                "/api/rex/battle-coach",
                {"bossId": "plaque_monster", "householdId": "FAM_1234"},
            ),
            (
                "/api/rex/parent-report",
                {"childName": "Leo", "householdId": "FAM_1234"},
            ),
            (
                "/api/rex/proactive",
                {"triggerType": "bedtime_checkin", "householdId": "FAM_1234"},
            ),
        ]
        with (
            patch.object(agy_main, "chat_with_rex", new_callable=AsyncMock) as m_chat,
            patch.object(
                agy_main, "get_battle_coach_advice", new_callable=AsyncMock
            ) as m_battle,
            patch.object(
                agy_main, "generate_developmental_report", new_callable=AsyncMock
            ) as m_report,
            patch.object(
                agy_main, "evaluate_proactive_trigger", new_callable=AsyncMock
            ) as m_proactive,
        ):
            for path, payload in missing_hh_routes:
                res = self.client.post(path, headers=headers, json=payload)
                self.assertEqual(
                    res.status_code,
                    400,
                    f"{path} must reject unlinked anonymous caller without householdId with 400",
                )
            self.assertEqual(
                self.db.reads,
                [],
                "Missing householdId must be rejected before any Firestore lookup",
            )
            for path, payload in foreign_hh_routes:
                res = self.client.post(path, headers=headers, json=payload)
                self.assertEqual(
                    res.status_code,
                    403,
                    f"{path} must reject unlinked anonymous non-member with 403",
                )
            for mock_fn in (m_chat, m_battle, m_report, m_proactive):
                mock_fn.assert_not_called()

    def test_retired_shared_household_code_rejected_with_403(self):
        headers = {"Authorization": "Bearer anon-kid-member-token"}
        with patch.object(
            agy_main, "get_battle_coach_advice", new_callable=AsyncMock
        ) as m_battle:
            res = self.client.post(
                "/api/rex/battle-coach",
                headers=headers,
                json={"bossId": "plaque_monster", "householdId": "HERO-8842"},
            )
            self.assertEqual(res.status_code, 403)
            self.assertEqual(
                self.db.reads,
                [],
                "Retired shared household code must be rejected before Firestore lookup",
            )
            m_battle.assert_not_called()

    def test_confirmed_membership_is_cached_briefly_and_denials_are_not(self):
        member_path = ("households", "FAM_1234", "members", "uid_alice")
        agy_auth.authorize_household_access("FAM_1234", "uid_alice")
        agy_auth.authorize_household_access("FAM_1234", "uid_alice")
        self.assertEqual(
            self.db.reads.count(member_path),
            1,
            "A confirmed membership should not be re-read on every request",
        )
        bob_path = ("households", "FAM_1234", "members", "uid_bob")
        for _ in range(2):
            with self.assertRaises(agy_auth.HTTPException) as ctx:
                agy_auth.authorize_household_access("FAM_1234", "uid_bob")
            self.assertEqual(ctx.exception.status_code, 403)
        self.assertEqual(
            self.db.reads.count(bob_path), 2, "Denials must never be cached"
        )
        agy_auth.clear_membership_cache()
        agy_auth.authorize_household_access("FAM_1234", "uid_alice")
        self.assertEqual(self.db.reads.count(member_path), 2)

    def test_revoked_household_member_rejected_with_403(self):
        self.db.store[("households", "FAM_1234")] = {
            "revokedUids": ["uid_anon_kid"],
        }
        headers = {"Authorization": "Bearer anon-kid-member-token"}
        with patch.object(
            agy_main, "get_battle_coach_advice", new_callable=AsyncMock
        ) as m_battle:
            res = self.client.post(
                "/api/rex/battle-coach",
                headers=headers,
                json={"bossId": "plaque_monster", "householdId": "FAM_1234"},
            )
            self.assertEqual(res.status_code, 403)
            m_battle.assert_not_called()

    def test_missing_household_id_returns_400_on_all_ai_routes(self):
        headers = {"Authorization": "Bearer valid-alice-token"}
        routes = [
            ("/api/rex/chat", {"message": "hi", "heroId": "hero_1"}),
            ("/api/rex/battle-coach", {"bossId": "plaque_monster"}),
            ("/api/rex/parent-report", {"childName": "Leo"}),
            ("/api/rex/proactive", {"triggerType": "bedtime_checkin"}),
        ]
        with (
            patch.object(agy_main, "chat_with_rex", new_callable=AsyncMock) as m_chat,
            patch.object(
                agy_main, "get_battle_coach_advice", new_callable=AsyncMock
            ) as m_battle,
            patch.object(
                agy_main, "generate_developmental_report", new_callable=AsyncMock
            ) as m_report,
            patch.object(
                agy_main, "evaluate_proactive_trigger", new_callable=AsyncMock
            ) as m_proactive,
        ):
            for path, payload in routes:
                res = self.client.post(path, headers=headers, json=payload)
                self.assertEqual(
                    res.status_code,
                    400,
                    f"{path} missing householdId must return 400",
                )
            self.assertEqual(
                self.db.reads,
                [],
                "Missing householdId must be rejected before Firestore lookup",
            )
            for mock_fn in (m_chat, m_battle, m_report, m_proactive):
                mock_fn.assert_not_called()

    def test_non_member_returns_403_on_all_four_ai_routes(self):
        headers = {"Authorization": "Bearer valid-bob-token"}
        routes = [
            (
                "/api/rex/chat",
                {"message": "hi", "heroId": "hero_1", "householdId": "FAM_1234"},
            ),
            (
                "/api/rex/battle-coach",
                {"bossId": "plaque_monster", "householdId": "FAM_1234"},
            ),
            (
                "/api/rex/parent-report",
                {"childName": "Leo", "householdId": "FAM_1234"},
            ),
            (
                "/api/rex/proactive",
                {"triggerType": "bedtime_checkin", "householdId": "FAM_1234"},
            ),
        ]
        with (
            patch.object(agy_main, "chat_with_rex", new_callable=AsyncMock) as m_chat,
            patch.object(
                agy_main, "get_battle_coach_advice", new_callable=AsyncMock
            ) as m_battle,
            patch.object(
                agy_main, "generate_developmental_report", new_callable=AsyncMock
            ) as m_report,
            patch.object(
                agy_main, "evaluate_proactive_trigger", new_callable=AsyncMock
            ) as m_proactive,
        ):
            for path, payload in routes:
                res = self.client.post(path, headers=headers, json=payload)
                self.assertEqual(
                    res.status_code,
                    403,
                    f"{path} must reject non-member with 403",
                )
            for mock_fn in (m_chat, m_battle, m_report, m_proactive):
                mock_fn.assert_not_called()

    def test_rate_limiter_returns_429_on_burst_and_exempts_health_probes(self):
        from rate_limit import SlidingWindowRateLimiter

        tight_limiter = SlidingWindowRateLimiter(
            max_requests=3, window_seconds=60.0, max_keys=16
        )
        headers = {"Authorization": "Bearer valid-alice-token"}
        with (
            patch.object(agy_main, "rate_limiter", tight_limiter),
            patch.object(
                agy_main,
                "get_battle_coach_advice",
                new_callable=AsyncMock,
                return_value=BattleCoachResponse(
                    coach_text="Scrub!",
                    suggested_move="scrub",
                    target_quadrant=1,
                    urgency="normal",
                ),
            ) as m_battle,
        ):
            statuses = [
                self.client.post(
                    "/api/rex/battle-coach",
                    headers=headers,
                    json={"bossId": "plaque", "householdId": "FAM_1234"},
                ).status_code
                for _ in range(5)
            ]
            self.assertEqual(statuses, [200, 200, 200, 429, 429])
            self.assertEqual(m_battle.await_count, 3)

            # Health probes remain exempt even when caller is rate-limited
            for health_path in ("/health", "/api/rex/health"):
                self.assertEqual(
                    self.client.get(health_path, headers=headers).status_code, 200
                )

            # A different verified UID gets its own bucket (not blocked by alice)
            res_bob = self.client.post(
                "/api/rex/battle-coach",
                headers={"Authorization": "Bearer valid-bob-token"},
                json={"bossId": "plaque", "householdId": "FAM_1234"},
            )
            self.assertEqual(res_bob.status_code, 403)

    def test_rate_limiter_enforces_bounded_memory_under_high_cardinality(self):
        from rate_limit import SlidingWindowRateLimiter

        limiter = SlidingWindowRateLimiter(
            max_requests=5, window_seconds=60.0, max_keys=10
        )
        for idx in range(50):
            allowed, retry = limiter.check(f"ip:198.51.100.{idx}")
            self.assertTrue(allowed)
            self.assertEqual(retry, 0)
            self.assertLessEqual(len(limiter), 10)

    def test_local_storage_paths_reject_traversal(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            real_base = os.path.realpath(tmpdir)
            hh_dir = firestore_store._local_hero_dir(
                tmpdir, "hero_1", "FAM_1234", "uid_alice"
            )
            self.assertTrue(str(hh_dir).startswith(real_base + os.sep))
            user_dir = firestore_store._local_hero_dir(
                tmpdir, "hero_1", None, "uid_alice"
            )
            self.assertTrue(str(user_dir).startswith(real_base + os.sep))

            with self.assertRaises(ValueError):
                firestore_store._resolve_safe_subpath(tmpdir, "..", "escape")
            with self.assertRaises(ValueError):
                firestore_store._resolve_safe_subpath(tmpdir, "/etc/passwd")
            with self.assertRaises(ValueError):
                firestore_store._local_hero_dir(
                    tmpdir, "../escape", "FAM_1234", "uid_alice"
                )

    def test_auth_rejections_emit_structured_security_warning_logs_without_leaking_secrets(
        self,
    ):
        import logging
        import auth as agy_auth
        from fastapi import HTTPException
        from logging_config import CloudLoggingJsonFormatter

        formatter = CloudLoggingJsonFormatter(service="little-heroes-agy-service")
        records = []

        class _CaptureHandler(logging.Handler):
            def emit(self, record):
                records.append(json.loads(formatter.format(record)))

        handler = _CaptureHandler()
        auth_logger = logging.getLogger("auth")
        auth_logger.addHandler(handler)
        orig_level = auth_logger.level
        auth_logger.setLevel(logging.WARNING)
        try:
            raw_token = "secret-bearer-token-99999"
            raw_uid = "uid_sensitive_caller_42"
            raw_hh = "FAM_SECRET_99"

            # 1. Missing Authorization header -> 401
            with self.assertRaises(HTTPException) as ctx:
                agy_auth._extract_bearer_token(None)
            self.assertEqual(ctx.exception.status_code, 401)

            # 2. Invalid Authorization header format -> 401
            with self.assertRaises(HTTPException) as ctx:
                agy_auth._extract_bearer_token(f"Basic {raw_token}")
            self.assertEqual(ctx.exception.status_code, 401)

            # 3. Token verification failed -> 401
            with (
                patch.object(agy_auth, "ensure_firebase"),
                patch.object(
                    agy_auth.firebase_auth,
                    "verify_id_token",
                    side_effect=RuntimeError("expired"),
                ),
            ):
                with self.assertRaises(HTTPException) as ctx:
                    agy_auth.require_authenticated_uid(f"Bearer {raw_token}")
                self.assertEqual(ctx.exception.status_code, 401)

            # 4. Invalid token subject -> 401
            with (
                patch.object(agy_auth, "ensure_firebase"),
                patch.object(
                    agy_auth.firebase_auth, "verify_id_token", return_value={"uid": ""}
                ),
            ):
                with self.assertRaises(HTTPException) as ctx:
                    agy_auth.require_authenticated_uid(f"Bearer {raw_token}")
                self.assertEqual(ctx.exception.status_code, 401)

            # 5. Non-member household access -> 403
            with patch.object(
                agy_auth, "verify_household_membership", return_value=False
            ):
                with self.assertRaises(HTTPException) as ctx:
                    agy_auth.authorize_household_access(raw_hh, raw_uid)
                self.assertEqual(ctx.exception.status_code, 403)

            sec_logs = [r for r in records if r.get("category") == "security"]
            self.assertEqual(len(sec_logs), 5)
            reasons = [r.get("reason") for r in sec_logs]
            self.assertEqual(
                reasons,
                [
                    "missing_authorization_header",
                    "invalid_authorization_header",
                    "invalid_token",
                    "invalid_token_subject",
                    "not_household_member",
                ],
            )
            self.assertEqual(
                [r.get("status") for r in sec_logs], [401, 401, 401, 401, 403]
            )
            for entry in sec_logs:
                self.assertEqual(entry.get("severity"), "WARNING")
                serialized = json.dumps(entry)
                self.assertNotIn(raw_token, serialized)
                self.assertNotIn(raw_uid, serialized)
                self.assertNotIn(raw_hh, serialized)
            forbidden = sec_logs[-1]
            self.assertRegex(forbidden.get("actorUidTag", ""), r"^uid_[0-9a-f]{10}$")
            self.assertRegex(forbidden.get("householdTag", ""), r"^hh_[0-9a-f]{10}$")
        finally:
            auth_logger.removeHandler(handler)
            auth_logger.setLevel(orig_level)

    def test_verify_household_membership_batches_and_projects_revoked_uids_with_get_all(
        self,
    ):
        class _ProjectedSnap:
            def __init__(self, ref, data: dict | None):
                self.reference = ref
                self.id = ref.id
                self._data = data
                self.exists = data is not None

            def to_dict(self):
                return dict(self._data) if self._data is not None else None

        class _ProjectedDocRef:
            def __init__(self, path_parts: tuple[str, ...]):
                self._parts = path_parts
                self.path = "/".join(path_parts)
                self.id = path_parts[-1]

            def collection(self, name: str):
                return _ProjectedCollRef(self._parts + (name,))

            def get(self, field_paths=None):
                raise AssertionError(
                    "Should use db.get_all rather than sequential doc.get()"
                )

        class _ProjectedCollRef:
            def __init__(self, path_parts: tuple[str, ...]):
                self._parts = path_parts

            def document(self, doc_id: str):
                return _ProjectedDocRef(self._parts + (doc_id,))

        class _BatchFirestoreDB:
            def __init__(self, store: dict[str, dict], reverse_order: bool = False):
                self.store = store
                self.reverse_order = reverse_order
                self.get_all_calls: list[dict[str, Any]] = []

            def collection(self, name: str):
                return _ProjectedCollRef((name,))

            def get_all(self, references, field_paths=None):
                refs = list(references)
                snaps = []
                full_household_bytes = 0
                projected_household_bytes = 0
                projected_household_keys: list[str] = []
                for ref in refs:
                    raw = self.store.get(ref.path)
                    if raw is None:
                        snaps.append(_ProjectedSnap(ref, None))
                        continue
                    if field_paths is not None:
                        projected = {k: raw[k] for k in field_paths if k in raw}
                    else:
                        projected = dict(raw)
                    if len(ref._parts) == 2:
                        full_household_bytes = len(json.dumps(raw).encode("utf-8"))
                        projected_household_bytes = len(
                            json.dumps(projected).encode("utf-8")
                        )
                        projected_household_keys = list(projected.keys())
                    snaps.append(_ProjectedSnap(ref, projected))
                self.get_all_calls.append(
                    {
                        "paths": [r.path for r in refs],
                        "field_paths": field_paths,
                        "full_household_bytes": full_household_bytes,
                        "projected_household_bytes": projected_household_bytes,
                        "projected_household_keys": projected_household_keys,
                    }
                )
                if self.reverse_order:
                    snaps.reverse()
                return iter(snaps)

        heavy_household = {
            "revokedUids": ["uid_revoked"],
            "taskForest": {"payload": "x" * 40000},
            "habitIslands": {"payload": "y" * 40000},
            "taskCompletionLogs": [{"id": i, "note": "done" * 20} for i in range(120)],
            "expeditionHistory": [{"id": i, "log": "run" * 20} for i in range(80)],
        }
        store = {
            "households/FAM_PROJ1": heavy_household,
            "households/FAM_PROJ1/members/uid_ok": {"role": "device"},
            "households/FAM_PROJ1/members/uid_revoked": {"role": "device"},
            "households/FAM_NO_DOC/members/uid_ok": {"role": "parent"},
        }

        for reverse_order in (False, True):
            batch_db = _BatchFirestoreDB(store, reverse_order=reverse_order)
            with patch.object(
                firestore_store, "_get_firestore_client", return_value=batch_db
            ):
                self.assertTrue(
                    firestore_store.verify_household_membership("FAM_PROJ1", "uid_ok")
                )
                self.assertFalse(
                    firestore_store.verify_household_membership(
                        "FAM_PROJ1", "uid_revoked"
                    )
                )
                self.assertFalse(
                    firestore_store.verify_household_membership(
                        "FAM_PROJ1", "uid_outsider"
                    )
                )
                self.assertTrue(
                    firestore_store.verify_household_membership("FAM_NO_DOC", "uid_ok")
                )

            self.assertEqual(len(batch_db.get_all_calls), 4)
            for call in batch_db.get_all_calls:
                self.assertEqual(call["field_paths"], ["revokedUids"])
                self.assertEqual(len(call["paths"]), 2)
            first = batch_db.get_all_calls[0]
            self.assertEqual(
                first["paths"],
                ["households/FAM_PROJ1/members/uid_ok", "households/FAM_PROJ1"],
            )
            self.assertEqual(first["projected_household_keys"], ["revokedUids"])
            self.assertLess(first["projected_household_bytes"], 200)
            self.assertGreater(first["full_household_bytes"], 80000)

    def test_verify_household_membership_fallback_projects_field_paths_without_get_all(
        self,
    ):
        recorded_field_paths: list[tuple[str, Any]] = []

        class _FallbackDocRef:
            def __init__(self, store: dict[str, dict], parts: tuple[str, ...]):
                self._store = store
                self._parts = parts
                self.path = "/".join(parts)

            def collection(self, name: str):
                return _FallbackCollRef(self._store, self._parts + (name,))

            def get(self, field_paths=None):
                recorded_field_paths.append((self.path, field_paths))
                raw = self._store.get(self.path)
                if raw is None:
                    return _FakeDocSnap(self._parts[-1], None)
                data = (
                    {k: raw[k] for k in field_paths if k in raw}
                    if field_paths is not None
                    else dict(raw)
                )
                return _FakeDocSnap(self._parts[-1], data)

        class _FallbackCollRef:
            def __init__(self, store: dict[str, dict], parts: tuple[str, ...]):
                self._store = store
                self._parts = parts

            def document(self, doc_id: str):
                return _FallbackDocRef(self._store, self._parts + (doc_id,))

        class _FallbackDB:
            def __init__(self, store: dict[str, dict]):
                self._store = store

            def collection(self, name: str):
                return _FallbackCollRef(self._store, (name,))

        db = _FallbackDB(
            {
                "households/FAM_FB1": {
                    "revokedUids": ["uid_revoked"],
                    "taskForest": {"huge": "x" * 10000},
                },
                "households/FAM_FB1/members/uid_ok": {"role": "device"},
                "households/FAM_FB1/members/uid_revoked": {"role": "device"},
            }
        )
        with patch.object(firestore_store, "_get_firestore_client", return_value=db):
            self.assertTrue(
                firestore_store.verify_household_membership("FAM_FB1", "uid_ok")
            )
            self.assertFalse(
                firestore_store.verify_household_membership("FAM_FB1", "uid_revoked")
            )

        household_reads = [
            fp for path, fp in recorded_field_paths if path == "households/FAM_FB1"
        ]
        self.assertEqual(household_reads, [["revokedUids"], ["revokedUids"]])


if __name__ == "__main__":
    unittest.main()
