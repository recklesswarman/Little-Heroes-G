"""
Tests for offloading Firestore I/O and local fallback disk I/O onto bounded
worker threads in little-heroes-agy-service.
"""

from __future__ import annotations

import asyncio
import inspect
import json
import os
import socket
import sys
import tempfile
import threading
import time
import types as pytypes
import unittest
from typing import Any
from pathlib import Path
from unittest import mock

# Ensure little-heroes-agy-service root is importable
SERVICE_DIR = Path(__file__).resolve().parent.parent
if str(SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(SERVICE_DIR))


def _install_test_stubs() -> None:
    """Install lightweight stubs for optional cloud/SDK packages when absent."""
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
            fb_mod.initialize_app = lambda *a, **kw: None
            auth_mod: Any = pytypes.ModuleType("firebase_admin.auth")
            auth_mod.verify_id_token = lambda token: {"uid": "stub_uid"}
            cred_mod: Any = pytypes.ModuleType("firebase_admin.credentials")
            cred_mod.Certificate = lambda path: ("cert", path)
            fs_mod: Any = pytypes.ModuleType("firebase_admin.firestore")
            fs_mod.client = lambda: None
            fb_mod.auth = auth_mod
            fb_mod.credentials = cred_mod
            fb_mod.firestore = fs_mod
            sys.modules["firebase_admin"] = fb_mod
            sys.modules["firebase_admin.auth"] = auth_mod
            sys.modules["firebase_admin.credentials"] = cred_mod
            sys.modules["firebase_admin.firestore"] = fs_mod

    if "google.antigravity" not in sys.modules:
        try:
            import google.antigravity  # noqa: F401
        except ImportError:
            google_mod: Any = sys.modules.get("google") or pytypes.ModuleType("google")
            agy_mod: Any = pytypes.ModuleType("google.antigravity")

            class _StopReason:
                MAX_MODEL_CALLS_EXCEEDED = "MAX_MODEL_CALLS_EXCEEDED"
                MAX_TOOL_CALLS_EXCEEDED = "MAX_TOOL_CALLS_EXCEEDED"
                MAX_INPUT_TOKENS_EXCEEDED = "MAX_INPUT_TOKENS_EXCEEDED"
                MAX_OUTPUT_TOKENS_EXCEEDED = "MAX_OUTPUT_TOKENS_EXCEEDED"
                MAX_TOTAL_TOKENS_EXCEEDED = "MAX_TOTAL_TOKENS_EXCEEDED"
                STOP = "STOP"

            class _Audio:
                def __init__(self, data: bytes, mime_type: str):
                    self.data = data
                    self.mime_type = mime_type

            class _CapabilitiesConfig:
                def __init__(self, **kwargs):
                    self.__dict__.update(kwargs)

            class _BudgetConfig:
                def __init__(self, **kwargs):
                    self.__dict__.update(kwargs)

            class _SubagentConfig:
                def __init__(self, **kwargs):
                    self.__dict__.update(kwargs)

            class _SubagentCapabilities:
                def __init__(self, **kwargs):
                    self.__dict__.update(kwargs)

            class _AgentBehavior:
                AUTONOMOUS = "AUTONOMOUS"

            agy_types = pytypes.SimpleNamespace(
                StopReason=_StopReason,
                Audio=_Audio,
                CapabilitiesConfig=_CapabilitiesConfig,
                BudgetConfig=_BudgetConfig,
                SubagentConfig=_SubagentConfig,
                SubagentCapabilities=_SubagentCapabilities,
                AgentBehavior=_AgentBehavior,
            )

            class _LocalAgentConfig:
                def __init__(self, **kwargs):
                    self.__dict__.update(kwargs)

            class _ToolContext:
                def __init__(self, conversation_id: str = "conv-default"):
                    self.conversation_id = conversation_id
                    self._state: dict[str, Any] = {}

                def get_state(self, key, default=None):
                    return self._state.get(key, default)

                def set_state(self, key, value):
                    self._state[key] = value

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
                    self.conversation_id = config.conversation_id or "conv-new-123"

                async def __aenter__(self):
                    return self

                async def __aexit__(self, exc_type, exc, tb):
                    return False

                async def chat(self, prompt):
                    await asyncio.sleep(0.005)
                    return _StubResponse()

            agy_mod.Agent = _StubAgent
            agy_mod.LocalAgentConfig = _LocalAgentConfig
            agy_mod.ToolContext = _ToolContext
            agy_mod.types = agy_types
            google_mod.antigravity = agy_mod
            sys.modules["google"] = google_mod
            sys.modules["google.antigravity"] = agy_mod


_install_test_stubs()

import uvicorn  # noqa: E402
from persistence import (  # noqa: E402
    firestore_store,
    get_persistence_executor,
    load_conversation_id,
    load_rex_memory,
    save_conversation_id,
    save_rex_fact,
)
from agents import rex_companion  # noqa: E402
from tools import memory_tools, request_state  # noqa: E402
import main as agy_main  # noqa: E402


class _MockRexResponse:
    def __init__(self, data=None, text="Rawr!"):
        self.stop_reason = getattr(rex_companion.types.StopReason, "STOP", "STOP")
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


class _MockRexAgent:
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
        return _MockRexResponse()


class _FakeDocSnapshot:
    def __init__(self, doc_id: str, data: dict | None):
        self.id = doc_id
        self._data = data
        self.exists = data is not None

    def to_dict(self):
        return dict(self._data or {})


class _FakeDocumentRef:
    def __init__(
        self,
        store: dict,
        path: str,
        lock: threading.Lock,
        reads: list[tuple[str, str]],
    ):
        self._store = store
        self._path = path
        self._lock = lock
        self._reads = reads

    def collection(self, name: str) -> "_FakeCollectionRef":
        return _FakeCollectionRef(
            self._store, f"{self._path}/{name}", self._lock, self._reads
        )

    def get(self) -> _FakeDocSnapshot:
        with self._lock:
            self._reads.append(("get", self._path))
            doc_id = self._path.rsplit("/", 1)[-1]
            data = self._store.get(self._path)
            return _FakeDocSnapshot(doc_id, dict(data) if data is not None else None)

    def set(self, data: dict, merge: bool = False) -> None:
        with self._lock:
            if merge and self._path in self._store:
                self._store[self._path].update(data)
            else:
                self._store[self._path] = dict(data)

    def update(self, data: dict) -> None:
        with self._lock:
            if self._path not in self._store:
                raise KeyError(f"Document does not exist: {self._path}")
            self._store[self._path].update(data)


class _FakeQuery:
    def __init__(
        self,
        store: dict,
        path: str,
        lock: threading.Lock,
        reads: list[tuple[str, str]],
        *,
        order_field: str | None = None,
        direction: str = "ASCENDING",
        limit_n: int | None = None,
    ):
        self._store = store
        self._path = path
        self._lock = lock
        self._reads = reads
        self._order_field = order_field
        self._direction = direction
        self._limit_n = limit_n

    def order_by(self, field: str, direction: str = "ASCENDING") -> "_FakeQuery":
        return _FakeQuery(
            self._store,
            self._path,
            self._lock,
            self._reads,
            order_field=field,
            direction=direction,
            limit_n=self._limit_n,
        )

    def limit(self, n: int) -> "_FakeQuery":
        return _FakeQuery(
            self._store,
            self._path,
            self._lock,
            self._reads,
            order_field=self._order_field,
            direction=self._direction,
            limit_n=n,
        )

    def stream(self):
        with self._lock:
            self._reads.append(("stream", self._path))
            prefix = f"{self._path}/"
            items: list[tuple[str, dict]] = []
            for key, value in list(self._store.items()):
                if key.startswith(prefix):
                    remainder = key[len(prefix) :]
                    if "/" not in remainder:
                        items.append((remainder, dict(value)))

        if self._order_field is not None:
            # Mirror Firestore semantics: order_by excludes documents lacking the ordered field.
            items = [
                (doc_id, data) for doc_id, data in items if self._order_field in data
            ]
            reverse = str(self._direction).upper() == "DESCENDING"
            items.sort(key=lambda pair: pair[1][self._order_field], reverse=reverse)

        if self._limit_n is not None:
            items = items[: self._limit_n]

        for doc_id, data in items:
            yield _FakeDocSnapshot(doc_id, data)


class _FakeCollectionRef:
    def __init__(
        self,
        store: dict,
        path: str,
        lock: threading.Lock,
        reads: list[tuple[str, str]],
    ):
        self._store = store
        self._path = path
        self._lock = lock
        self._reads = reads

    def document(self, doc_id: str) -> _FakeDocumentRef:
        return _FakeDocumentRef(
            self._store, f"{self._path}/{doc_id}", self._lock, self._reads
        )

    def order_by(self, field: str, direction: str = "ASCENDING") -> _FakeQuery:
        return _FakeQuery(
            self._store,
            self._path,
            self._lock,
            self._reads,
            order_field=field,
            direction=direction,
        )

    def limit(self, n: int) -> _FakeQuery:
        return _FakeQuery(self._store, self._path, self._lock, self._reads, limit_n=n)

    def stream(self):
        return _FakeQuery(self._store, self._path, self._lock, self._reads).stream()


class _FakeFirestoreClient:
    def __init__(self):
        self.store: dict[str, dict] = {}
        self._lock = threading.Lock()
        self.reads: list[tuple[str, str]] = []

    @property
    def read_count(self) -> int:
        with self._lock:
            return len(self.reads)

    def reset_reads(self) -> None:
        with self._lock:
            self.reads.clear()

    def collection(self, name: str) -> _FakeCollectionRef:
        return _FakeCollectionRef(self.store, name, self._lock, self.reads)


class _FakeToolContext:
    def __init__(self, conversation_id: str):
        self.conversation_id = conversation_id
        self._state: dict = {}

    def get_state(self, key, default=None):
        return self._state.get(key, default)

    def set_state(self, key, value):
        self._state[key] = value


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


async def _http_request(
    port: int,
    method: str,
    path: str,
    body: dict | None = None,
    extra_headers: dict[str, str] | None = None,
) -> tuple[int, str, float]:
    """Minimal asyncio HTTP/1.1 client using stdlib sockets (no httpx dependency)."""
    start = time.perf_counter()
    reader, writer = await asyncio.open_connection("127.0.0.1", port)
    try:
        payload = json.dumps(body).encode("utf-8") if body is not None else b""
        headers = [
            f"{method} {path} HTTP/1.1",
            f"Host: 127.0.0.1:{port}",
            "Connection: close",
        ]
        for k, v in (extra_headers or {}).items():
            headers.append(f"{k}: {v}")
        if body is not None:
            headers.append("Content-Type: application/json")
            headers.append(f"Content-Length: {len(payload)}")
        raw_req = ("\r\n".join(headers) + "\r\n\r\n").encode("utf-8") + payload
        writer.write(raw_req)
        await writer.drain()
        raw_resp = await reader.read()
    finally:
        writer.close()
        await writer.wait_closed()

    elapsed_ms = (time.perf_counter() - start) * 1000.0
    header_bytes, _, body_bytes = raw_resp.partition(b"\r\n\r\n")
    status_line = header_bytes.split(b"\r\n", 1)[0].decode("utf-8", errors="replace")
    status_code = int(status_line.split(" ")[1])
    return status_code, body_bytes.decode("utf-8", errors="replace"), elapsed_ms


def _percentile(values: list[float], pct: float) -> float:
    ordered = sorted(values)
    idx = max(0, min(len(ordered) - 1, int(round((pct / 100.0) * (len(ordered) - 1)))))
    return ordered[idx]


class TestFirestoreStoreThreadSafetyAndContracts(unittest.TestCase):
    def setUp(self):
        self._orig_init = firestore_store._admin_initialised
        self._orig_client = firestore_store._firestore_client
        firestore_store._admin_initialised = False
        firestore_store._firestore_client = None

    def tearDown(self):
        firestore_store._admin_initialised = self._orig_init
        firestore_store._firestore_client = self._orig_client

    def test_sync_helper_signatures_preserved(self):
        self.assertEqual(
            list(inspect.signature(load_conversation_id).parameters.keys()),
            ["hero_id", "household_id", "save_dir_base", "uid"],
        )
        self.assertEqual(
            list(inspect.signature(save_conversation_id).parameters.keys()),
            [
                "hero_id",
                "household_id",
                "conversation_id",
                "save_dir_base",
                "total_turns",
                "uid",
            ],
        )
        self.assertEqual(
            list(inspect.signature(load_rex_memory).parameters.keys()),
            ["hero_id", "household_id", "uid"],
        )
        self.assertEqual(
            list(inspect.signature(save_rex_fact).parameters.keys()),
            ["hero_id", "household_id", "key", "value", "uid"],
        )

    def test_persistence_executor_is_bounded_singleton(self):
        exec1 = get_persistence_executor()
        exec2 = get_persistence_executor()
        self.assertIs(exec1, exec2)
        self.assertEqual(exec1._max_workers, firestore_store.PERSISTENCE_MAX_WORKERS)
        self.assertGreaterEqual(exec1._max_workers, 1)
        self.assertLessEqual(exec1._max_workers, 32)

    def test_ensure_firebase_and_client_reuse_across_concurrent_threads(self):
        init_calls = 0
        client_calls = 0
        count_lock = threading.Lock()
        shared_client = _FakeFirestoreClient()

        def fake_initialize_app(*args, **kwargs):
            nonlocal init_calls
            time.sleep(0.03)
            with count_lock:
                init_calls += 1
                if init_calls > 1:
                    raise ValueError("The default Firebase app already exists.")

        def fake_firestore_client():
            nonlocal client_calls
            time.sleep(0.02)
            with count_lock:
                client_calls += 1
            return shared_client

        num_threads = 20
        barrier = threading.Barrier(num_threads)
        results = []
        errors = []

        def worker():
            try:
                barrier.wait(timeout=5.0)
                firestore_store._ensure_firebase()
                client = firestore_store._get_firestore_client()
                results.append(client)
            except Exception as exc:  # noqa: BLE001
                errors.append(exc)

        with (
            mock.patch.object(firestore_store.firebase_admin, "_apps", {}, create=True),
            mock.patch.object(
                firestore_store.firebase_admin,
                "initialize_app",
                side_effect=fake_initialize_app,
            ),
            mock.patch.object(
                firestore_store.firestore, "client", side_effect=fake_firestore_client
            ),
        ):
            threads = [threading.Thread(target=worker) for _ in range(num_threads)]
            for t in threads:
                t.start()
            for t in threads:
                t.join(timeout=10.0)

        self.assertEqual(errors, [])
        self.assertEqual(init_calls, 1)
        self.assertEqual(client_calls, 1)
        self.assertEqual(len(results), num_threads)
        self.assertTrue(all(c is shared_client for c in results))

    def test_concurrent_save_rex_fact_and_conversation_id_no_lost_keys(self):
        num_threads = 24
        barrier = threading.Barrier(num_threads)
        errors = []

        with tempfile.TemporaryDirectory() as tmpdir:

            def worker(idx: int):
                try:
                    barrier.wait(timeout=5.0)
                    save_rex_fact(
                        "hero_concurrent", "hh_1", f"fact_{idx}", f"val_{idx}"
                    )
                    save_conversation_id(
                        "hero_concurrent", "hh_1", f"conv_{idx}", tmpdir
                    )
                except Exception as exc:  # noqa: BLE001
                    errors.append(exc)

            with (
                mock.patch.dict(os.environ, {"AGY_SAVE_DIR": tmpdir}),
                mock.patch.object(
                    firestore_store,
                    "_get_firestore_client",
                    side_effect=RuntimeError("offline"),
                ),
            ):
                threads = [
                    threading.Thread(target=worker, args=(i,))
                    for i in range(num_threads)
                ]
                for t in threads:
                    t.start()
                for t in threads:
                    t.join(timeout=10.0)

            self.assertEqual(errors, [])

            hero_dir = Path(tmpdir) / "households" / "hh_1" / "hero_concurrent"
            mem_file = hero_dir / "rex_memory.json"
            conv_file = hero_dir / "conversation_id.txt"

            saved_mem = json.loads(mem_file.read_text(encoding="utf-8"))
            self.assertEqual(len(saved_mem), num_threads)
            for idx in range(num_threads):
                self.assertEqual(saved_mem.get(f"fact_{idx}"), f"val_{idx}")

            saved_conv = conv_file.read_text(encoding="utf-8").strip()
            self.assertTrue(saved_conv.startswith("conv_"))

            # Ensure atomic replace left no temporary files behind
            stray_tmps = list(hero_dir.glob("*.tmp"))
            self.assertEqual(stray_tmps, [])

    def test_firestore_collection_paths_and_fallback_behavior(self):
        fake_db = _FakeFirestoreClient()
        with tempfile.TemporaryDirectory() as tmpdir:
            with (
                mock.patch.dict(os.environ, {"AGY_SAVE_DIR": tmpdir}),
                mock.patch.object(
                    firestore_store, "_get_firestore_client", return_value=fake_db
                ),
            ):
                save_conversation_id(
                    "hero_7", "hh_42", "conv-hh", tmpdir, total_turns=3
                )
                save_rex_fact("hero_7", "hh_42", "favorite_dino", "T-Rex")
                self.assertEqual(
                    load_conversation_id("hero_7", "hh_42", tmpdir),
                    "conv-hh",
                )
                self.assertEqual(
                    load_rex_memory("hero_7", "hh_42"),
                    {"favorite_dino": "T-Rex"},
                )

                save_conversation_id(
                    "hero_7", None, "conv-solo", tmpdir, uid="uid_solo"
                )
                save_rex_fact("hero_7", None, "bedtime", "8pm", uid="uid_solo")
                self.assertEqual(
                    load_conversation_id("hero_7", None, tmpdir, uid="uid_solo"),
                    "conv-solo",
                )
                self.assertEqual(
                    load_rex_memory("hero_7", None, uid="uid_solo"),
                    {"bedtime": "8pm"},
                )
                firestore_store._wait_for_pending_backfills()

        hh_state = fake_db.store.get("households/hh_42/heroes/hero_7/rexAgent/state")
        self.assertIsNotNone(hh_state)
        assert hh_state is not None
        self.assertEqual(hh_state.get("conversationId"), "conv-hh")
        self.assertEqual(
            hh_state.get("memorySchemaVersion"),
            firestore_store.REX_MEMORY_SCHEMA_VERSION,
        )
        self.assertEqual(
            hh_state.get("rexMemory", {}).get("favorite_dino", {}).get("value"),
            "T-Rex",
        )

        solo_state = fake_db.store.get("users/uid_solo/heroes/hero_7/rexAgent/state")
        self.assertIsNotNone(solo_state)
        assert solo_state is not None
        self.assertEqual(solo_state.get("conversationId"), "conv-solo")
        self.assertEqual(
            solo_state.get("memorySchemaVersion"),
            firestore_store.REX_MEMORY_SCHEMA_VERSION,
        )
        self.assertEqual(
            solo_state.get("rexMemory", {}).get("bedtime", {}).get("value"),
            "8pm",
        )

    def test_save_before_backfill_does_not_hide_legacy_memory(self):
        fake_db = _FakeFirestoreClient()
        fake_db.store["households/hh_42/heroes/hero_9/rexMemory/child_name"] = {
            "value": "Maya"
        }
        with mock.patch.object(
            firestore_store, "_get_firestore_client", return_value=fake_db
        ):
            save_rex_fact("hero_9", "hh_42", "favorite_dino", "T-Rex")
            self.assertEqual(
                load_rex_memory("hero_9", "hh_42"),
                {"child_name": "Maya", "favorite_dino": "T-Rex"},
            )
            firestore_store._wait_for_pending_backfills()

        state = fake_db.store["households/hh_42/heroes/hero_9/rexAgent/state"]
        self.assertEqual(
            state["memorySchemaVersion"], firestore_store.REX_MEMORY_SCHEMA_VERSION
        )
        self.assertEqual(set(state["rexMemory"]), {"child_name", "favorite_dino"})

    def test_load_rex_memory_bounds_100_facts_and_preserves_child_name(self):
        from datetime import datetime, timedelta, timezone

        fake_db = _FakeFirestoreClient()
        base_time = datetime(2026, 1, 1, tzinfo=timezone.utc)
        prefix = "households/hh_bound/heroes/hero_bound/rexMemory"
        # Seed child_name with the oldest timestamp so it falls outside the top-N ordered query.
        fake_db.store[f"{prefix}/child_name"] = {
            "value": "Leo",
            "updatedAt": base_time,
        }
        for idx in range(1, 100):
            fake_db.store[f"{prefix}/fact_{idx:03d}"] = {
                "value": f"val_{idx}",
                "updatedAt": base_time + timedelta(minutes=idx),
            }

        with mock.patch.object(
            firestore_store, "_get_firestore_client", return_value=fake_db
        ):
            mem = load_rex_memory("hero_bound", "hh_bound")

        self.assertLessEqual(len(mem), firestore_store.REX_MEMORY_MAX_FACTS)
        self.assertEqual(len(mem), firestore_store.REX_MEMORY_MAX_FACTS)
        self.assertEqual(mem.get("child_name"), "Leo")
        # Most recent facts are retained
        self.assertEqual(mem.get("fact_099"), "val_99")
        # Oldest non-name facts are excluded
        self.assertNotIn("fact_001", mem)

    def test_load_rex_memory_falls_back_to_unordered_limit_for_legacy_docs(self):
        fake_db = _FakeFirestoreClient()
        prefix = "households/hh_legacy/heroes/hero_legacy/rexMemory"
        # Legacy documents lack updatedAt
        for idx in range(50):
            fake_db.store[f"{prefix}/legacy_{idx:03d}"] = {"value": f"legacy_val_{idx}"}
        fake_db.store[f"{prefix}/child_name"] = {"value": "Maya"}

        with mock.patch.object(
            firestore_store, "_get_firestore_client", return_value=fake_db
        ):
            mem = load_rex_memory("hero_legacy", "hh_legacy")

        self.assertLessEqual(len(mem), firestore_store.REX_MEMORY_MAX_FACTS)
        self.assertEqual(len(mem), firestore_store.REX_MEMORY_MAX_FACTS)
        self.assertEqual(mem.get("child_name"), "Maya")

    def test_per_hero_path_locks_parallel_different_heroes_and_atomic_same_hero(self):
        # 1. Different heroes writing local fallback files must NOT block each other.
        parallel_barrier = threading.Barrier(2, timeout=2.0)
        orig_atomic_write = firestore_store._atomic_write_text
        different_hero_errors: list[Exception] = []

        def barrier_atomic_write(target_path: Path, content: str) -> None:
            parallel_barrier.wait()
            orig_atomic_write(target_path, content)

        with tempfile.TemporaryDirectory() as tmpdir:
            with (
                mock.patch.dict(os.environ, {"AGY_SAVE_DIR": tmpdir}),
                mock.patch.object(
                    firestore_store,
                    "_get_firestore_client",
                    side_effect=RuntimeError("offline"),
                ),
                mock.patch.object(
                    firestore_store,
                    "_atomic_write_text",
                    side_effect=barrier_atomic_write,
                ),
            ):

                def write_hero(hid: str):
                    try:
                        save_rex_fact(hid, "hh_par", "pet", f"dino_{hid}")
                    except Exception as exc:  # noqa: BLE001
                        different_hero_errors.append(exc)

                t1 = threading.Thread(target=write_hero, args=("hero_alpha",))
                t2 = threading.Thread(target=write_hero, args=("hero_beta",))
                t1.start()
                t2.start()
                t1.join(timeout=5.0)
                t2.join(timeout=5.0)

            self.assertEqual(different_hero_errors, [])
            alpha_file = (
                Path(tmpdir)
                / "households"
                / "hh_par"
                / "hero_alpha"
                / "rex_memory.json"
            )
            beta_file = (
                Path(tmpdir) / "households" / "hh_par" / "hero_beta" / "rex_memory.json"
            )
            self.assertEqual(
                json.loads(alpha_file.read_text(encoding="utf-8")),
                {"pet": "dino_hero_alpha"},
            )
            self.assertEqual(
                json.loads(beta_file.read_text(encoding="utf-8")),
                {"pet": "dino_hero_beta"},
            )

            # 2. Same-hero concurrent writes must preserve all keys with no stray .tmp files.
            num_writers = 16
            same_barrier = threading.Barrier(num_writers, timeout=5.0)
            same_hero_errors: list[Exception] = []

            def write_same_hero(idx: int):
                try:
                    same_barrier.wait()
                    save_rex_fact("hero_same", "hh_par", f"k_{idx}", f"v_{idx}")
                except Exception as exc:  # noqa: BLE001
                    same_hero_errors.append(exc)

            with (
                mock.patch.dict(os.environ, {"AGY_SAVE_DIR": tmpdir}),
                mock.patch.object(
                    firestore_store,
                    "_get_firestore_client",
                    side_effect=RuntimeError("offline"),
                ),
            ):
                threads = [
                    threading.Thread(target=write_same_hero, args=(i,))
                    for i in range(num_writers)
                ]
                for t in threads:
                    t.start()
                for t in threads:
                    t.join(timeout=10.0)

            self.assertEqual(same_hero_errors, [])
            same_dir = Path(tmpdir) / "households" / "hh_par" / "hero_same"
            saved = json.loads(
                (same_dir / "rex_memory.json").read_text(encoding="utf-8")
            )
            self.assertEqual(len(saved), num_writers)
            for idx in range(num_writers):
                self.assertEqual(saved.get(f"k_{idx}"), f"v_{idx}")
            self.assertEqual(list(same_dir.glob("*.tmp")), [])

    def test_concurrent_firestore_save_conversation_id_and_save_rex_fact_no_lost_updates(
        self,
    ):
        fake_db = _FakeFirestoreClient()
        num_facts = 20
        barrier = threading.Barrier(num_facts + 1, timeout=5.0)
        errors: list[Exception] = []

        with tempfile.TemporaryDirectory() as tmpdir:

            def fact_worker(idx: int):
                try:
                    barrier.wait()
                    save_rex_fact(
                        "hero_sync_fs", "hh_sync_fs", f"fact_{idx}", f"val_{idx}"
                    )
                except Exception as exc:  # noqa: BLE001
                    errors.append(exc)

            def conv_worker():
                try:
                    barrier.wait()
                    save_conversation_id(
                        "hero_sync_fs", "hh_sync_fs", "conv-preserved", tmpdir
                    )
                except Exception as exc:  # noqa: BLE001
                    errors.append(exc)

            with (
                mock.patch.dict(os.environ, {"AGY_SAVE_DIR": tmpdir}),
                mock.patch.object(
                    firestore_store, "_get_firestore_client", return_value=fake_db
                ),
            ):
                threads = [
                    threading.Thread(target=fact_worker, args=(i,))
                    for i in range(num_facts)
                ]
                threads.append(threading.Thread(target=conv_worker))
                for t in threads:
                    t.start()
                for t in threads:
                    t.join(timeout=10.0)

                self.assertEqual(errors, [])
                conv_id, mem = firestore_store.load_rex_state(
                    "hero_sync_fs", "hh_sync_fs", tmpdir
                )
                self.assertEqual(conv_id, "conv-preserved")
                self.assertEqual(len(mem), num_facts)
                for idx in range(num_facts):
                    self.assertEqual(mem.get(f"fact_{idx}"), f"val_{idx}")

    def test_save_rex_fact_bounds_embedded_map_and_preserves_child_name(self):
        fake_db = _FakeFirestoreClient()
        with tempfile.TemporaryDirectory() as tmpdir:
            with (
                mock.patch.dict(os.environ, {"AGY_SAVE_DIR": tmpdir}),
                mock.patch.object(
                    firestore_store, "_get_firestore_client", return_value=fake_db
                ),
            ):
                save_rex_fact("hero_cap", "hh_cap", "child_name", "Leo")
                for idx in range(1, 51):
                    save_rex_fact("hero_cap", "hh_cap", f"fact_{idx:03d}", f"val_{idx}")

                state_doc = fake_db.store[
                    "households/hh_cap/heroes/hero_cap/rexAgent/state"
                ]
                embedded = state_doc["rexMemory"]
                self.assertEqual(len(embedded), firestore_store.REX_MEMORY_MAX_FACTS)
                self.assertEqual(embedded["child_name"]["value"], "Leo")
                self.assertIn("fact_050", embedded)
                self.assertNotIn("fact_001", embedded)


class TestRexCompanionAndMemoryToolsAsync(unittest.IsolatedAsyncioTestCase):
    async def test_chat_with_rex_loads_pre_turn_state_off_event_loop_in_single_slot(
        self,
    ):
        loop_thread_id = threading.get_ident()
        worker_threads: list[int] = []

        def fake_load_state(hero_id, household_id, save_dir_base):
            worker_threads.append(threading.get_ident())
            return "conv-parallel", {"favorite_color": "green"}

        with (
            mock.patch.object(
                firestore_store, "load_rex_state", side_effect=fake_load_state
            ),
            mock.patch.object(
                rex_companion,
                "_run_rex_turn",
                new=mock.AsyncMock(return_value=rex_companion.FALLBACK_REPLY),
            ) as mock_run,
        ):
            await rex_companion.chat_with_rex("Hi Rex!", "hero_1", "hh_1", {})

        self.assertEqual(len(worker_threads), 1)
        self.assertNotEqual(worker_threads[0], loop_thread_id)
        mock_run.assert_awaited_once()
        kwargs = mock_run.call_args.kwargs
        self.assertEqual(kwargs["conversation_id"], "conv-parallel")
        self.assertEqual(kwargs["rex_memory"], {"favorite_color": "green"})

    async def test_pre_turn_failure_isolation_and_local_fallback(self):
        with mock.patch.object(
            firestore_store,
            "load_rex_state",
            side_effect=RuntimeError("state boom"),
        ):
            conv_id, mem = await rex_companion._load_pre_turn_state("hero_1", "hh_1")
        self.assertIsNone(conv_id)
        self.assertEqual(mem, {})

        with tempfile.TemporaryDirectory() as tmpdir:
            hero_dir = Path(tmpdir) / "households" / "hh_fb" / "hero_fb"
            hero_dir.mkdir(parents=True, exist_ok=True)
            (hero_dir / "conversation_id.txt").write_text(
                "conv-local", encoding="utf-8"
            )
            (hero_dir / "rex_memory.json").write_text(
                json.dumps({"snack": "apples"}), encoding="utf-8"
            )
            with (
                mock.patch.object(rex_companion, "AGY_SAVE_DIR_BASE", tmpdir),
                mock.patch.object(
                    firestore_store,
                    "_get_firestore_client",
                    side_effect=RuntimeError("firestore offline"),
                ),
            ):
                conv_id, mem = await rex_companion._load_pre_turn_state(
                    "hero_fb", "hh_fb"
                )
            self.assertEqual(conv_id, "conv-local")
            self.assertEqual(mem, {"snack": "apples"})

    async def test_pre_turn_state_single_rpc_for_initialized_empty_and_100_facts_hero(
        self,
    ):
        from datetime import datetime, timedelta, timezone

        fake_db = _FakeFirestoreClient()
        # 1. Initialized hero with 0 facts
        fake_db.store["households/hh_rpc/heroes/hero_empty/rexAgent/state"] = {
            "conversationId": "conv-empty",
            "memorySchemaVersion": firestore_store.REX_MEMORY_SCHEMA_VERSION,
            "rexMemory": {},
        }
        # 2. Hero with 100 facts (bounded on write via save_rex_fact) + child_name
        base_time = datetime(2026, 1, 1, tzinfo=timezone.utc)
        embedded_100: dict[str, dict[str, Any]] = {
            "child_name": {"value": "Leo", "updatedAt": base_time}
        }
        for idx in range(1, 101):
            embedded_100[f"fact_{idx:03d}"] = {
                "value": f"val_{idx}",
                "updatedAt": base_time + timedelta(minutes=idx),
            }
        bounded_100 = firestore_store._bound_memory_entries(
            embedded_100, firestore_store.REX_MEMORY_MAX_FACTS
        )
        fake_db.store["households/hh_rpc/heroes/hero_100/rexAgent/state"] = {
            "conversationId": "conv-100",
            "memorySchemaVersion": firestore_store.REX_MEMORY_SCHEMA_VERSION,
            "rexMemory": bounded_100,
        }

        with tempfile.TemporaryDirectory() as tmpdir:
            with (
                mock.patch.object(rex_companion, "AGY_SAVE_DIR_BASE", tmpdir),
                mock.patch.object(
                    firestore_store, "_get_firestore_client", return_value=fake_db
                ),
            ):
                fake_db.reset_reads()
                conv_empty, mem_empty = await rex_companion._load_pre_turn_state(
                    "hero_empty", "hh_rpc"
                )
                self.assertEqual(conv_empty, "conv-empty")
                self.assertEqual(mem_empty, {})
                self.assertEqual(
                    fake_db.read_count,
                    1,
                    f"Expected 1 Firestore RPC for empty initialized hero, got {fake_db.reads}",
                )

                fake_db.reset_reads()
                conv_100, mem_100 = await rex_companion._load_pre_turn_state(
                    "hero_100", "hh_rpc"
                )
                self.assertEqual(conv_100, "conv-100")
                self.assertEqual(len(mem_100), firestore_store.REX_MEMORY_MAX_FACTS)
                self.assertEqual(mem_100.get("child_name"), "Leo")
                self.assertEqual(mem_100.get("fact_100"), "val_100")
                self.assertNotIn("fact_001", mem_100)
                self.assertEqual(
                    fake_db.read_count,
                    1,
                    f"Expected 1 Firestore RPC for 100-fact hero, got {fake_db.reads}",
                )

                # Regression check: load_rex_memory also executes exactly 1 RPC for migrated heroes
                fake_db.reset_reads()
                mem_direct = load_rex_memory("hero_100", "hh_rpc")
                self.assertEqual(mem_direct.get("child_name"), "Leo")
                self.assertEqual(
                    fake_db.read_count,
                    1,
                    f"Expected 1 Firestore RPC in load_rex_memory, got {fake_db.reads}",
                )

    async def test_legacy_hero_without_updated_at_migrates_and_uses_single_rpc_on_turn_2(
        self,
    ):
        fake_db = _FakeFirestoreClient()
        prefix = "households/hh_mig/heroes/hero_mig/rexMemory"
        for idx in range(50):
            fake_db.store[f"{prefix}/legacy_{idx:03d}"] = {"value": f"legacy_val_{idx}"}
        fake_db.store[f"{prefix}/child_name"] = {"value": "Maya"}

        with tempfile.TemporaryDirectory() as tmpdir:
            with (
                mock.patch.object(rex_companion, "AGY_SAVE_DIR_BASE", tmpdir),
                mock.patch.object(
                    firestore_store, "_get_firestore_client", return_value=fake_db
                ),
            ):
                # Turn 1: falls back once to legacy subcollection and schedules async backfill
                conv1, mem1 = await rex_companion._load_pre_turn_state(
                    "hero_mig", "hh_mig"
                )
                self.assertIsNone(conv1)
                self.assertEqual(len(mem1), firestore_store.REX_MEMORY_MAX_FACTS)
                self.assertEqual(mem1.get("child_name"), "Maya")

                # Wait for async backfill to persist migrated map into rexAgent/state
                await asyncio.to_thread(firestore_store._wait_for_pending_backfills)
                state_doc = fake_db.store.get(
                    "households/hh_mig/heroes/hero_mig/rexAgent/state"
                )
                self.assertIsNotNone(state_doc)
                assert state_doc is not None
                self.assertEqual(
                    state_doc.get("memorySchemaVersion"),
                    firestore_store.REX_MEMORY_SCHEMA_VERSION,
                )
                self.assertEqual(
                    len(state_doc.get("rexMemory", {})),
                    firestore_store.REX_MEMORY_MAX_FACTS,
                )

                # Turn 2: executes exactly 1 Firestore read
                fake_db.reset_reads()
                conv2, mem2 = await rex_companion._load_pre_turn_state(
                    "hero_mig", "hh_mig"
                )
                self.assertIsNone(conv2)
                self.assertEqual(len(mem2), firestore_store.REX_MEMORY_MAX_FACTS)
                self.assertEqual(mem2.get("child_name"), "Maya")
                self.assertEqual(
                    fake_db.read_count,
                    1,
                    f"Expected 1 Firestore RPC on Turn 2 after backfill, got {fake_db.reads}",
                )

    async def test_run_rex_turn_offloads_dir_creation_and_post_turn_saves_and_child_name(
        self,
    ):
        loop_thread_id = threading.get_ident()
        observed_threads: dict[str, int] = {}
        saved_facts: list[tuple] = []
        save_conv_done = threading.Event()
        save_fact_done = threading.Event()

        orig_ensure = rex_companion._ensure_agent_dirs

        def tracked_ensure(hero_id: str, household_id=None, uid=None):
            observed_threads["dirs"] = threading.get_ident()
            return orig_ensure(hero_id, household_id=household_id, uid=uid)

        def tracked_save_conv(
            hero_id, household_id, conversation_id, save_dir_base, total_turns=0
        ):
            observed_threads["save_conv"] = threading.get_ident()
            save_conv_done.set()

        def tracked_save_fact(hero_id, household_id, key, value):
            observed_threads["save_fact"] = threading.get_ident()
            saved_facts.append((hero_id, household_id, key, value))
            save_fact_done.set()

        with tempfile.TemporaryDirectory() as tmpdir:
            with (
                mock.patch.object(rex_companion, "Agent", _MockRexAgent),
                mock.patch.object(rex_companion, "AGY_SAVE_DIR_BASE", tmpdir),
                mock.patch.object(
                    rex_companion, "_ensure_agent_dirs", side_effect=tracked_ensure
                ),
                mock.patch.object(
                    firestore_store,
                    "save_conversation_id",
                    side_effect=tracked_save_conv,
                ),
                mock.patch.object(
                    firestore_store, "save_rex_fact", side_effect=tracked_save_fact
                ),
            ):
                res = await rex_companion._run_rex_turn(
                    message="Hello!",
                    hero_id="hero_leo",
                    household_id="hh_9",
                    app_state={"hero": {"name": "Leo"}},
                    rex_memory={},
                    conversation_id=None,
                )
                self.assertTrue(await asyncio.to_thread(save_conv_done.wait, 2.0))
                self.assertTrue(await asyncio.to_thread(save_fact_done.wait, 2.0))

        self.assertEqual(res.emotion, "happy")
        self.assertEqual(
            set(observed_threads.keys()), {"dirs", "save_conv", "save_fact"}
        )
        for op, tid in observed_threads.items():
            self.assertNotEqual(tid, loop_thread_id, f"{op} ran on event loop thread!")
        self.assertEqual(saved_facts, [("hero_leo", "hh_9", "child_name", "Leo")])

    def test_context_preamble_caps_fact_count_and_character_length(self):
        huge_memory = {f"fact_{i:03d}": "x" * 200 for i in range(100)}
        huge_memory["child_name"] = "Leo"
        with (
            mock.patch.object(rex_companion, "REX_PREAMBLE_MAX_FACTS", 10),
            mock.patch.object(rex_companion, "REX_PREAMBLE_MAX_CHARS", 250),
        ):
            preamble = rex_companion._context_preamble(
                {"hero": {"name": "Leo"}}, huge_memory
            )

        self.assertIn("child_name=Leo", preamble)
        marker = "remembered facts: "
        self.assertIn(marker, preamble)
        facts_section = preamble.split(marker, 1)[1].split("]", 1)[0]
        self.assertLessEqual(len(facts_section), 250)
        self.assertLessEqual(len(facts_section.split("; ")), 10)

    async def test_run_rex_turn_skips_save_conversation_id_when_unchanged(self):
        save_conv_calls: list[tuple] = []

        def tracked_save_conv(*args, **kwargs):
            save_conv_calls.append((args, kwargs))

        with tempfile.TemporaryDirectory() as tmpdir:
            with (
                mock.patch.object(rex_companion, "Agent", _MockRexAgent),
                mock.patch.object(rex_companion, "AGY_SAVE_DIR_BASE", tmpdir),
                mock.patch.object(
                    firestore_store,
                    "save_conversation_id",
                    side_effect=tracked_save_conv,
                ),
            ):
                res = await rex_companion._run_rex_turn(
                    message="Still chatting!",
                    hero_id="hero_steady",
                    household_id="hh_steady",
                    app_state={"hero": {"name": "Leo"}},
                    rex_memory={"child_name": "Leo"},
                    conversation_id=f"conv-existing-{'0' * 32}",
                )
                # Yield briefly to ensure no background save was scheduled
                await asyncio.sleep(0.05)

        self.assertEqual(res.emotion, "happy")
        self.assertEqual(save_conv_calls, [])

    async def test_run_rex_turn_returns_without_waiting_for_slow_post_turn_writes(self):
        chat_finished_at: list[float] = []
        conv_done = threading.Event()
        fact_done = threading.Event()

        class _TimedMockAgent(_MockRexAgent):
            async def chat(self, prompt):
                resp = await super().chat(prompt)
                chat_finished_at.append(time.perf_counter())
                return resp

        def slow_save_conv(*args, **kwargs):
            time.sleep(0.15)
            conv_done.set()

        def slow_save_fact(*args, **kwargs):
            time.sleep(0.15)
            fact_done.set()

        with tempfile.TemporaryDirectory() as tmpdir:
            with (
                mock.patch.object(rex_companion, "Agent", _TimedMockAgent),
                mock.patch.object(rex_companion, "AGY_SAVE_DIR_BASE", tmpdir),
                mock.patch.object(
                    firestore_store, "save_conversation_id", side_effect=slow_save_conv
                ),
                mock.patch.object(
                    firestore_store, "save_rex_fact", side_effect=slow_save_fact
                ),
            ):
                res = await rex_companion._run_rex_turn(
                    message="Hi Rex!",
                    hero_id="hero_fast",
                    household_id="hh_fast",
                    app_state={"hero": {"name": "Leo"}},
                    rex_memory={},
                    conversation_id=None,
                )
                after_chat_ms = (time.perf_counter() - chat_finished_at[0]) * 1000.0
                self.assertEqual(res.emotion, "happy")
                self.assertLess(
                    after_chat_ms,
                    50.0,
                    f"_run_rex_turn blocked for {after_chat_ms:.1f}ms after agent.chat completed",
                )
                self.assertTrue(await asyncio.to_thread(conv_done.wait, 2.0))
                self.assertTrue(await asyncio.to_thread(fact_done.wait, 2.0))

    async def test_ensure_agent_dirs_parallel_on_first_turn_and_cached_on_warm_turns(
        self,
    ):
        barrier = threading.Barrier(2, timeout=2.0)
        makedirs_calls = 0
        orig_makedirs = os.makedirs

        def counted_makedirs(path, exist_ok=False):
            nonlocal makedirs_calls
            makedirs_calls += 1
            return orig_makedirs(path, exist_ok=exist_ok)

        orig_ensure = rex_companion._ensure_agent_dirs
        first_turn = True

        def barrier_ensure(hero_id: str, household_id=None, uid=None):
            if first_turn:
                barrier.wait()
            return orig_ensure(hero_id, household_id=household_id, uid=uid)

        def barrier_load_state(hero_id, household_id, save_dir_base):
            if first_turn:
                barrier.wait()
            return "conv-cached", {"child_name": "Leo"}

        with tempfile.TemporaryDirectory() as tmpdir:
            with (
                mock.patch.object(rex_companion, "AGY_SAVE_DIR_BASE", tmpdir),
                mock.patch.object(
                    rex_companion, "_ensure_agent_dirs", side_effect=barrier_ensure
                ),
                mock.patch.object(
                    rex_companion.os, "makedirs", side_effect=counted_makedirs
                ),
                mock.patch.object(
                    firestore_store,
                    "load_rex_state",
                    side_effect=barrier_load_state,
                ),
            ):
                # First turn: load_rex_state and _ensure_agent_dirs run in parallel
                conv_id, mem = await rex_companion._load_pre_turn_state(
                    "hero_warm", "hh_warm"
                )
                self.assertEqual(conv_id, "conv-cached")
                self.assertEqual(mem, {"child_name": "Leo"})
                first_turn_makedirs_calls = makedirs_calls
                self.assertGreaterEqual(first_turn_makedirs_calls, 2)

                # Subsequent turn for the same hero: hits in-process cache and skips os.makedirs
                first_turn = False
                conv_id2, mem2 = await rex_companion._load_pre_turn_state(
                    "hero_warm", "hh_warm"
                )
                self.assertEqual(conv_id2, "conv-cached")
                self.assertEqual(mem2, {"child_name": "Leo"})
                self.assertEqual(makedirs_calls, first_turn_makedirs_calls)

    async def test_fastapi_lifespan_flushes_pending_persistence_tasks(self):
        task_finished = threading.Event()

        def pending_write():
            time.sleep(0.1)
            task_finished.set()

        async with agy_main._lifespan(agy_main.app):
            get_persistence_executor().submit(pending_write)
            self.assertFalse(task_finished.is_set())

        # Lifespan shutdown must have waited for the pending persistence task to finish.
        self.assertTrue(task_finished.is_set())
        # Executor can be lazily recreated cleanly after shutdown.
        self.assertIsNotNone(get_persistence_executor())

    async def test_remember_rex_fact_non_blocking_in_running_loop(self):
        loop_thread_id = threading.get_ident()
        done_event = threading.Event()
        recorded = []

        def slow_save_fact(hero_id, household_id, key, value):
            time.sleep(0.15)
            recorded.append((threading.get_ident(), hero_id, household_id, key, value))
            done_event.set()

        ctx = _FakeToolContext("conv-tool-1")
        request_state.seed(
            "conv-tool-1", hero_id="hero_1", household_id="hh_1", rex_memory={}
        )
        try:
            with mock.patch.object(
                memory_tools, "save_rex_fact", side_effect=slow_save_fact
            ):
                start = time.perf_counter()
                reply = memory_tools.remember_rex_fact("favorite_color", "blue", ctx)
                elapsed_ms = (time.perf_counter() - start) * 1000.0

                self.assertIn("favorite_color = blue", reply)
                self.assertLess(
                    elapsed_ms, 50.0, "remember_rex_fact blocked the event loop"
                )
                self.assertEqual(
                    ctx.get_state("rex_memory"), {"favorite_color": "blue"}
                )
                completed = await asyncio.to_thread(done_event.wait, 2.0)
                self.assertTrue(completed, "Background save_rex_fact did not run")
            self.assertEqual(len(recorded), 1)
            self.assertNotEqual(recorded[0][0], loop_thread_id)
            self.assertEqual(
                recorded[0][1:], ("hero_1", "hh_1", "favorite_color", "blue")
            )
        finally:
            request_state.clear("conv-tool-1")

    async def test_remember_rex_fact_errors_are_non_fatal(self):
        err_called = threading.Event()

        def failing_save(*args, **kwargs):
            err_called.set()
            raise RuntimeError("firestore down")

        ctx = _FakeToolContext("conv-tool-err")
        request_state.seed(
            "conv-tool-err", hero_id="hero_1", household_id="hh_1", rex_memory={}
        )
        try:
            with mock.patch.object(
                memory_tools, "save_rex_fact", side_effect=failing_save
            ):
                reply = memory_tools.remember_rex_fact("pet", "Rex", ctx)
                self.assertIn("pet = Rex", reply)
                self.assertEqual(ctx.get_state("rex_memory"), {"pet": "Rex"})
                self.assertTrue(await asyncio.to_thread(err_called.wait, 2.0))
        finally:
            request_state.clear("conv-tool-err")

    def test_ensure_agent_dirs_enforces_path_containment(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            base_real = os.path.realpath(tmpdir)
            with mock.patch.object(rex_companion, "AGY_SAVE_DIR_BASE", tmpdir):
                save_dir, app_data_dir = rex_companion._ensure_agent_dirs("hero_safe-1")
                self.assertEqual(
                    save_dir, os.path.join(base_real, "hero_safe-1", "sessions")
                )
                self.assertEqual(
                    app_data_dir, os.path.join(base_real, "hero_safe-1", "artifacts")
                )
                self.assertTrue(os.path.isdir(save_dir))
                self.assertTrue(os.path.isdir(app_data_dir))
                self.assertEqual(
                    rex_companion._resolve_agent_dirs("hero_safe-1"),
                    (save_dir, app_data_dir),
                )

                for bad_id in ("../escape", "..", "/etc/passwd", "hero/sub"):
                    with self.assertRaises(ValueError):
                        rex_companion._ensure_agent_dirs(bad_id)
                    with self.assertRaises(ValueError):
                        rex_companion._resolve_agent_dirs(bad_id)

                # Defense in depth: even if validate_hero_id is bypassed, path containment blocks traversal.
                with mock.patch.object(
                    rex_companion, "validate_hero_id", side_effect=lambda x: x
                ):
                    for traversal in (
                        "../escape",
                        "../" + os.path.basename(base_real) + "_evil",
                        "/tmp/outside",
                    ):
                        with self.assertRaises(ValueError):
                            rex_companion._ensure_agent_dirs(traversal)
                        with self.assertRaises(ValueError):
                            rex_companion._resolve_agent_dirs(traversal)


class TestRememberRexFactSyncFallback(unittest.TestCase):
    def test_remember_rex_fact_runs_synchronously_outside_event_loop(self):
        calls = []

        def fake_save(hero_id, household_id, key, value):
            calls.append((hero_id, household_id, key, value))

        ctx = _FakeToolContext("conv-sync")
        request_state.seed(
            "conv-sync", hero_id="hero_sync", household_id="hh_sync", rex_memory={}
        )
        try:
            with mock.patch.object(
                memory_tools, "save_rex_fact", side_effect=fake_save
            ):
                reply = memory_tools.remember_rex_fact("food", "pizza", ctx)
            self.assertIn("food = pizza", reply)
            self.assertEqual(ctx.get_state("rex_memory"), {"food": "pizza"})
            self.assertEqual(calls, [("hero_sync", "hh_sync", "food", "pizza")])
        finally:
            request_state.clear("conv-sync")


class TestConcurrencyBenchmarkAndHealthRegression(unittest.IsolatedAsyncioTestCase):
    async def _run_benchmark_against_live_uvicorn(
        self,
        *,
        firestore_delay_s: float = 0.15,
        num_chats: int = 10,
        block_event_loop: bool = False,
    ) -> tuple[list[int], list[float], float]:
        port = _find_free_port()
        config = uvicorn.Config(
            agy_main.app,
            host="127.0.0.1",
            port=port,
            log_level="error",
            lifespan="off",
        )
        server = uvicorn.Server(config)
        setattr(server, "install_signal_handlers", lambda: None)

        def _serve_in_own_loop():
            asyncio.run(server.serve())

        server_thread = threading.Thread(target=_serve_in_own_loop, daemon=True)
        server_thread.start()

        # Wait until server starts listening
        for _ in range(200):
            if server.started:
                break
            await asyncio.sleep(0.01)
        self.assertTrue(server.started, "Uvicorn server failed to start")

        # Warm up single-worker FastAPI routing before measuring steady-state p95
        warm_status, _, _ = await _http_request(port, "GET", "/health")
        self.assertEqual(warm_status, 200)

        def slow_load_state(hero_id, household_id, save_dir_base, uid=None):
            time.sleep(firestore_delay_s)
            return f"conv-{hero_id}-{'0' * 32}", {"child_name": "Leo"}

        def slow_save_conv(
            hero_id,
            household_id,
            conversation_id,
            save_dir_base,
            total_turns=0,
            uid=None,
        ):
            time.sleep(firestore_delay_s)

        async def blocking_load_state(hero_id, household_id, save_dir_base, uid=None):
            return slow_load_state(hero_id, household_id, save_dir_base, uid=uid)

        with tempfile.TemporaryDirectory() as tmpdir:
            patches: list[Any] = [
                mock.patch.object(rex_companion, "Agent", _MockRexAgent),
                mock.patch.object(rex_companion, "AGY_SAVE_DIR_BASE", tmpdir),
                mock.patch.object(
                    agy_main,
                    "authorize_household_access",
                    side_effect=lambda hh, _u: hh,
                ),
                mock.patch(
                    "auth.firebase_auth.verify_id_token",
                    return_value={"uid": "uid_bench"},
                ),
                mock.patch("auth.ensure_firebase", return_value=None),
                mock.patch.object(
                    firestore_store, "load_rex_state", side_effect=slow_load_state
                ),
                mock.patch.object(
                    firestore_store, "save_conversation_id", side_effect=slow_save_conv
                ),
            ]
            if block_event_loop:
                patches.extend(
                    [
                        mock.patch.object(
                            rex_companion,
                            "load_rex_state_async",
                            side_effect=blocking_load_state,
                        ),
                    ]
                )

            for p in patches:
                p.start()
            try:
                health_latencies: list[float] = []
                chat_statuses: list[int] = []
                stop_probes = asyncio.Event()

                async def probe_health():
                    while not stop_probes.is_set():
                        status, _, elapsed_ms = await _http_request(
                            port, "GET", "/health"
                        )
                        self.assertEqual(status, 200)
                        health_latencies.append(elapsed_ms)
                        await asyncio.sleep(0.015)

                async def send_chat(i: int):
                    status, body, _ = await _http_request(
                        port,
                        "POST",
                        "/api/rex/chat",
                        {
                            "message": f"Hi Rex {i}",
                            "heroId": f"hero_{i}",
                            "heroName": "Leo",
                            "householdId": "hh_bench",
                        },
                        extra_headers={"Authorization": "Bearer bench-token"},
                    )
                    chat_statuses.append(status)
                    return body

                probe_task = asyncio.create_task(probe_health())
                t0 = time.perf_counter()
                await asyncio.gather(*(send_chat(i) for i in range(num_chats)))
                batch_elapsed_s = time.perf_counter() - t0
                stop_probes.set()
                await probe_task
            finally:
                for p in reversed(patches):
                    p.stop()
                server.should_exit = True
                await asyncio.to_thread(server_thread.join, 5.0)

        return chat_statuses, health_latencies, batch_elapsed_s

    async def test_concurrent_chat_benchmark_keeps_health_p95_under_20ms(self):
        (
            chat_statuses,
            health_latencies,
            batch_elapsed_s,
        ) = await self._run_benchmark_against_live_uvicorn(
            firestore_delay_s=0.15,
            num_chats=10,
            block_event_loop=False,
        )

        self.assertEqual(chat_statuses, [200] * 10)
        self.assertGreaterEqual(len(health_latencies), 5)
        health_p95 = _percentile(health_latencies, 95)

        # Health probes must stay responsive (well below the 150ms Firestore RPC delay,
        # with headroom for shared CI runner CPU jitter) during concurrent chats.
        self.assertLess(
            health_p95,
            75.0,
            f"/health p95 latency was {health_p95:.2f}ms (expected < 75ms)",
        )
        # 10 concurrent chats with 150ms pre-turn parallel reads + 150ms post-turn save
        # should finish in ~0.35-0.7s, far below sequential 10 * 3 * 0.15s = 4.5s
        self.assertLess(
            batch_elapsed_s,
            1.5,
            f"10 concurrent chats took {batch_elapsed_s:.2f}s (expected parallel scaling)",
        )

    async def test_regression_sync_persistence_on_event_loop_fails_health_check(self):
        (
            chat_statuses,
            health_latencies,
            batch_elapsed_s,
        ) = await self._run_benchmark_against_live_uvicorn(
            firestore_delay_s=0.15,
            num_chats=4,
            block_event_loop=True,
        )

        self.assertEqual(chat_statuses, [200] * 4)
        self.assertGreaterEqual(len(health_latencies), 1)
        health_p95 = _percentile(health_latencies, 95)

        # Confirm reverting to sync calls on the event loop visibly stalls /health (> 75ms)
        self.assertGreater(
            health_p95,
            75.0,
            f"Expected blocking regression to stall /health (>75ms), got {health_p95:.2f}ms",
        )
        # And total batch time degrades linearly with C * T_Firestore (1 combined pre-turn read; steady-state skips conv_id write)
        self.assertGreater(batch_elapsed_s, 0.55)


class TestPersistenceContextPropagationAndFallbackWarnings(
    unittest.IsolatedAsyncioTestCase
):
    async def test_async_wrappers_and_background_writes_preserve_contextvars_in_worker_threads(
        self,
    ):
        import io
        import logging

        from logging_config import (
            CloudLoggingJsonFormatter,
            request_id_var,
            trace_var,
        )
        from persistence import (
            load_conversation_id_async,
            load_rex_memory_async,
            save_conversation_id_async,
            save_rex_fact_async,
        )

        main_tid = threading.get_ident()
        seen_threads: list[int] = []

        stream = io.StringIO()
        handler = logging.StreamHandler(stream)
        handler.setFormatter(CloudLoggingJsonFormatter())

        fs_logger = firestore_store.logger
        orig_handlers = list(fs_logger.handlers)
        orig_level = fs_logger.level
        orig_propagate = fs_logger.propagate
        fs_logger.handlers = [handler]
        fs_logger.setLevel(logging.WARNING)
        fs_logger.propagate = False

        def _failing_client():
            seen_threads.append(threading.get_ident())
            raise RuntimeError("simulated firestore failure")

        req_id = "req-persist-ctx-42"
        trace_val = "projects/test-proj/traces/4bf92f3577b34da6a3ce929d0e0e4736"
        req_tok = request_id_var.set(req_id)
        trace_tok = trace_var.set(trace_val)

        try:
            with (
                tempfile.TemporaryDirectory() as tmpdir,
                mock.patch.dict(os.environ, {"AGY_SAVE_DIR": tmpdir}, clear=False),
                mock.patch.object(
                    firestore_store,
                    "_get_firestore_client",
                    side_effect=_failing_client,
                ),
            ):
                # 1-4. All four async wrappers delegate to run_in_persistence_executor
                await load_conversation_id_async("hero_ctx", "hh_ctx", tmpdir)
                await save_conversation_id_async(
                    "hero_ctx", "hh_ctx", "conv_1", tmpdir, total_turns=1
                )
                await load_rex_memory_async("hero_ctx", "hh_ctx")
                await save_rex_fact_async("hero_ctx", "hh_ctx", "pet", "dino")

                # 5. memory_tools.remember_rex_fact background executor submission
                tool_done = threading.Event()
                orig_save_rex_fact = memory_tools.save_rex_fact

                def _wrapped_tool_save(*args, **kwargs):
                    try:
                        return orig_save_rex_fact(*args, **kwargs)
                    finally:
                        tool_done.set()

                class _DummyToolContext:
                    def __init__(self) -> None:
                        self.conversation_id = "conv-ctx-test"
                        self._state: dict[str, Any] = {}

                    def get_state(self, key: str, default: Any = None) -> Any:
                        return self._state.get(key, default)

                    def set_state(self, key: str, value: Any) -> None:
                        self._state[key] = value

                tool_ctx: Any = _DummyToolContext()
                request_state.seed(
                    tool_ctx.conversation_id,
                    hero_id="hero_ctx",
                    household_id="hh_ctx",
                    rex_memory={},
                )
                try:
                    with mock.patch.object(
                        memory_tools, "save_rex_fact", side_effect=_wrapped_tool_save
                    ):
                        memory_tools.remember_rex_fact("color", "green", tool_ctx)
                        self.assertTrue(
                            await asyncio.to_thread(tool_done.wait, 5.0),
                            "Timed out waiting for memory_tools background write",
                        )
                finally:
                    request_state.clear(tool_ctx.conversation_id)

                # 6. rex_companion._submit_background_write submission
                bg_done = threading.Event()
                bg_observed: dict[str, Any] = {}

                def _bg_job():
                    bg_observed["tid"] = threading.get_ident()
                    bg_observed["requestId"] = request_id_var.get()
                    bg_observed["trace"] = trace_var.get()
                    firestore_store.logger.warning(
                        "Background write probe",
                        extra={"event": "bg_write_probe"},
                    )
                    bg_done.set()

                rex_companion._submit_background_write(
                    _bg_job,
                    error_message="bg error",
                    error_event="bg_error",
                )
                self.assertTrue(
                    await asyncio.to_thread(bg_done.wait, 5.0),
                    "Timed out waiting for _submit_background_write",
                )
        finally:
            trace_var.reset(trace_tok)
            request_id_var.reset(req_tok)
            fs_logger.handlers = orig_handlers
            fs_logger.setLevel(orig_level)
            fs_logger.propagate = orig_propagate

        self.assertTrue(seen_threads, "Expected Firestore calls on worker threads")
        self.assertTrue(
            all(tid != main_tid for tid in seen_threads),
            f"Expected worker threads distinct from main thread {main_tid}, got {seen_threads}",
        )
        self.assertNotEqual(bg_observed["tid"], main_tid)
        self.assertEqual(bg_observed["requestId"], req_id)
        self.assertEqual(bg_observed["trace"], trace_val)

        records = [
            json.loads(line) for line in stream.getvalue().splitlines() if line.strip()
        ]
        events = [rec["event"] for rec in records]
        for expected_event in (
            "persistence_firestore_read_error",
            "persistence_firestore_write_error",
            "persistence_rex_memory_read_error",
            "persistence_rex_fact_save_error",
            "bg_write_probe",
        ):
            self.assertIn(expected_event, events)

        for rec in records:
            self.assertEqual(rec["requestId"], req_id)
            self.assertEqual(rec.get("logging.googleapis.com/trace"), trace_val)

    def test_load_rex_memory_ordered_query_failure_logs_warning_and_falls_back(self):
        import io
        import logging

        from logging_config import CloudLoggingJsonFormatter

        stream = io.StringIO()
        handler = logging.StreamHandler(stream)
        handler.setFormatter(CloudLoggingJsonFormatter())

        fs_logger = firestore_store.logger
        orig_handlers = list(fs_logger.handlers)
        orig_level = fs_logger.level
        orig_propagate = fs_logger.propagate
        fs_logger.handlers = [handler]
        fs_logger.setLevel(logging.WARNING)
        fs_logger.propagate = False

        class _FailingOrderedQuery:
            def limit(self, _n):
                return self

            def stream(self):
                raise RuntimeError("missing composite index")

        class _FallbackLimitQuery:
            def stream(self):
                return [_FakeDocSnapshot("favorite_color", {"value": "blue"})]

        class _CollectionWithFailingOrderBy:
            def order_by(self, _field, direction=None):
                return _FailingOrderedQuery()

            def limit(self, _n):
                return _FallbackLimitQuery()

            def document(self, doc_id):
                return mock.MagicMock(
                    get=lambda: _FakeDocSnapshot(doc_id, {"value": "Leo"})
                )

        fake_db = mock.MagicMock()
        (
            fake_db.collection.return_value.document.return_value.collection.return_value.document.return_value.collection.return_value
        ) = _CollectionWithFailingOrderBy()

        try:
            with mock.patch.object(
                firestore_store, "_get_firestore_client", return_value=fake_db
            ):
                memory = load_rex_memory("hero_ord", "hh_ord")
        finally:
            fs_logger.handlers = orig_handlers
            fs_logger.setLevel(orig_level)
            fs_logger.propagate = orig_propagate

        self.assertEqual(memory, {"favorite_color": "blue", "child_name": "Leo"})
        records = [
            json.loads(line) for line in stream.getvalue().splitlines() if line.strip()
        ]
        ordered_warnings = [
            rec
            for rec in records
            if rec.get("event") == "persistence_rex_memory_ordered_query_error"
        ]
        self.assertEqual(len(ordered_warnings), 1)
        self.assertEqual(ordered_warnings[0]["severity"], "WARNING")
        self.assertEqual(ordered_warnings[0]["errorType"], "RuntimeError")

    def test_corrupt_local_rex_memory_json_emits_warnings_and_falls_back_safely(self):
        import io
        import logging

        from logging_config import CloudLoggingJsonFormatter

        stream = io.StringIO()
        handler = logging.StreamHandler(stream)
        handler.setFormatter(CloudLoggingJsonFormatter())

        fs_logger = firestore_store.logger
        orig_handlers = list(fs_logger.handlers)
        orig_level = fs_logger.level
        orig_propagate = fs_logger.propagate
        fs_logger.handlers = [handler]
        fs_logger.setLevel(logging.WARNING)
        fs_logger.propagate = False

        try:
            with (
                tempfile.TemporaryDirectory() as tmpdir,
                mock.patch.dict(os.environ, {"AGY_SAVE_DIR": tmpdir}, clear=False),
                mock.patch.object(
                    firestore_store,
                    "_get_firestore_client",
                    side_effect=RuntimeError("offline"),
                ),
            ):
                local_file = (
                    Path(tmpdir)
                    / "households"
                    / "hh_corrupt"
                    / "hero_c"
                    / "rex_memory.json"
                )
                local_file.parent.mkdir(parents=True, exist_ok=True)
                local_file.write_text("{not valid json", encoding="utf-8")

                loaded = load_rex_memory("hero_c", "hh_corrupt")
                self.assertEqual(loaded, {})

                save_rex_fact("hero_c", "hh_corrupt", "snack", "apples")
                repaired = json.loads(local_file.read_text(encoding="utf-8"))
                self.assertEqual(repaired, {"snack": "apples"})
        finally:
            fs_logger.handlers = orig_handlers
            fs_logger.setLevel(orig_level)
            fs_logger.propagate = orig_propagate

        records = [
            json.loads(line) for line in stream.getvalue().splitlines() if line.strip()
        ]
        read_warns = [
            rec
            for rec in records
            if rec.get("event") == "persistence_local_memory_read_error"
        ]
        decode_warns = [
            rec
            for rec in records
            if rec.get("event") == "persistence_local_memory_decode_error"
        ]
        self.assertEqual(len(read_warns), 1)
        self.assertEqual(read_warns[0]["severity"], "WARNING")
        self.assertEqual(read_warns[0]["errorType"], "JSONDecodeError")
        self.assertEqual(len(decode_warns), 1)
        self.assertEqual(decode_warns[0]["severity"], "WARNING")
        self.assertEqual(decode_warns[0]["errorType"], "JSONDecodeError")


if __name__ == "__main__":
    unittest.main()
