"""
persistence/firestore_store.py
──────────────────────────────
Loads and saves each child's AGY conversation_id from/to Firestore.

Firestore path per hero:
  households/{householdId}/heroes/{heroId}/rexAgent/state
    {
      conversationId: "abc-123",
      lastActive: Timestamp,
      totalTurns: 42
    }

If no householdId is known (anonymous / offline), falls back to a local
JSON file at {save_dir_base}/{heroId}/conversation_id.txt so the app
still works without Firestore connectivity.
"""

from __future__ import annotations

import asyncio
import contextlib
import contextvars
import functools
import itertools
import json
import logging
import os

import re
import tempfile
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Optional, TypeVar

import firebase_admin
from firebase_admin import credentials, firestore

logger = logging.getLogger(__name__)

# ── Firebase Admin initialisation (idempotent, thread-safe) ────────────────
_firebase_lock = threading.Lock()
_path_locks_guard = threading.Lock()
_path_locks: dict[str, tuple[threading.Lock, int]] = {}
_executor_lock = threading.Lock()
_admin_initialised = False
_firestore_client = None
_PERSISTENCE_EXECUTOR: Optional[ThreadPoolExecutor] = None
PERSISTENCE_MAX_WORKERS = max(1, int(os.environ.get("PERSISTENCE_MAX_WORKERS", "16")))
REX_MEMORY_MAX_FACTS = max(1, int(os.environ.get("REX_MEMORY_MAX_FACTS", "30")))
_HERO_ID_PATTERN = re.compile(r"[A-Za-z0-9_-]{1,128}")
_HOUSEHOLD_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{4,32}$")
_UID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,128}$")
_T = TypeVar("_T")


def validate_hero_id(hero_id: str) -> str:
    if not isinstance(hero_id, str) or not _HERO_ID_PATTERN.fullmatch(hero_id):
        raise ValueError("Invalid hero ID")
    return hero_id


def validate_household_id(household_id: str) -> str:
    if not isinstance(household_id, str) or not _HOUSEHOLD_ID_PATTERN.fullmatch(
        household_id
    ):
        raise ValueError("Invalid household ID")
    return household_id


def validate_uid(uid: str) -> str:
    if not isinstance(uid, str) or not _UID_PATTERN.fullmatch(uid):
        raise ValueError("Invalid user ID")
    return uid


def _ensure_firebase_locked() -> None:
    global _admin_initialised
    if _admin_initialised or getattr(firebase_admin, "_apps", None):
        _admin_initialised = True
        return
    apps = getattr(firebase_admin, "_apps", None)
    if not (isinstance(apps, dict) and apps):
        cred_path = os.environ.get("GOOGLE_APPLICATION_CREDENTIALS")
        if cred_path and Path(cred_path).exists():
            cred = credentials.Certificate(cred_path)
            firebase_admin.initialize_app(cred)
        else:
            # Cloud Run / GCE: use Application Default Credentials
            firebase_admin.initialize_app()
    _admin_initialised = True


def ensure_firebase() -> None:
    if _admin_initialised:
        return
    with _firebase_lock:
        _ensure_firebase_locked()


_ensure_firebase = ensure_firebase


def _get_firestore_client():
    global _firestore_client
    if _firestore_client is not None:
        return _firestore_client
    with _firebase_lock:
        if _firestore_client is not None:
            return _firestore_client
        _ensure_firebase_locked()
        _firestore_client = firestore.client()
        return _firestore_client


_HOUSEHOLD_REVOCATION_FIELD_PATHS = ["revokedUids"]


def verify_household_membership(household_id: str, uid: str) -> bool:
    """Return True iff households/{household_id}/members/{uid} exists and uid is not revoked."""
    household_id = validate_household_id(household_id)
    uid = validate_uid(uid)
    db = _get_firestore_client()
    household_ref = db.collection("households").document(household_id)
    member_ref = household_ref.collection("members").document(uid)
    get_all = getattr(db, "get_all", None)
    if callable(get_all):
        docs = list(
            get_all(
                [member_ref, household_ref],
                field_paths=list(_HOUSEHOLD_REVOCATION_FIELD_PATHS),
            )
        )
        member_doc = None
        household_doc = None
        member_path = getattr(member_ref, "path", None)
        household_path = getattr(household_ref, "path", None)
        for doc in docs:
            doc_ref = getattr(doc, "reference", None)
            doc_path = getattr(doc_ref, "path", None)
            if doc_ref is member_ref or (member_path and doc_path == member_path):
                member_doc = doc
            elif doc_ref is household_ref or (
                household_path and doc_path == household_path
            ):
                household_doc = doc
        # get_all returns snapshots in no fixed order, so never guess by position:
        # fail closed unless both were matched by reference.
        if household_doc is None or not bool(getattr(member_doc, "exists", False)):
            return False
    else:
        member_doc = member_ref.get()
        if not bool(getattr(member_doc, "exists", False)):
            return False
        try:
            household_doc = household_ref.get(
                field_paths=list(_HOUSEHOLD_REVOCATION_FIELD_PATHS)
            )
        except TypeError:
            household_doc = household_ref.get()
    if household_doc is not None and bool(getattr(household_doc, "exists", False)):
        data = household_doc.to_dict() or {}
        revoked_uids = data.get("revokedUids")
        if isinstance(revoked_uids, list) and uid in revoked_uids:
            return False
    return True


def _hero_doc_ref(db, hero_id: str, household_id: Optional[str], uid: Optional[str]):
    """Resolve the hero document reference scoped to household or authenticated uid."""
    if household_id is not None:
        household_id = validate_household_id(household_id)
        return (
            db.collection("households")
            .document(household_id)
            .collection("heroes")
            .document(hero_id)
        )
    uid = validate_uid(uid or "")
    return db.collection("users").document(uid).collection("heroes").document(hero_id)


def _resolve_safe_subpath(base_dir: str, *parts: str) -> Path:
    """Resolve a subpath under base_dir, rejecting any traversal outside base_dir."""
    base_path = os.path.realpath(base_dir)
    candidate = os.path.normpath(os.path.join(base_path, *parts))
    if not candidate.startswith(base_path + os.sep):
        raise ValueError("Invalid local storage path")
    return Path(candidate)


def _local_hero_dir(
    save_dir_base: str, hero_id: str, household_id: Optional[str], uid: Optional[str]
) -> Path:
    hero_id = validate_hero_id(hero_id)
    if household_id is not None:
        household_id = validate_household_id(household_id)
        return _resolve_safe_subpath(save_dir_base, "households", household_id, hero_id)
    uid = validate_uid(uid or "")
    return _resolve_safe_subpath(save_dir_base, "users", uid, hero_id)


@contextlib.contextmanager
def _acquire_path_lock(target_path: Path):
    """Acquire a reference-counted per-path lock so different heroes write in parallel."""
    key = os.path.normpath(os.path.abspath(str(target_path)))
    with _path_locks_guard:
        entry = _path_locks.get(key)
        if entry is None:
            lock = threading.Lock()
            _path_locks[key] = (lock, 1)
        else:
            lock, count = entry
            _path_locks[key] = (lock, count + 1)
    lock.acquire()
    try:
        yield
    finally:
        lock.release()
        with _path_locks_guard:
            cur_lock, count = _path_locks[key]
            if count <= 1:
                del _path_locks[key]
            else:
                _path_locks[key] = (cur_lock, count - 1)


def _atomic_write_text(target_path: Path, content: str) -> None:
    """Atomically replace target_path using a sibling temp file."""
    target_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path: Optional[str] = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=str(target_path.parent),
            prefix=f".{target_path.name}.",
            suffix=".tmp",
            delete=False,
        ) as tmp_file:
            tmp_path = tmp_file.name
            tmp_file.write(content)
            tmp_file.flush()
        os.replace(tmp_path, target_path)
    except BaseException:
        if tmp_path:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
        raise


def get_persistence_executor() -> ThreadPoolExecutor:
    """Return the shared bounded ThreadPoolExecutor for persistence I/O."""
    global _PERSISTENCE_EXECUTOR
    if _PERSISTENCE_EXECUTOR is None:
        with _executor_lock:
            if _PERSISTENCE_EXECUTOR is None:
                _PERSISTENCE_EXECUTOR = ThreadPoolExecutor(
                    max_workers=PERSISTENCE_MAX_WORKERS,
                    thread_name_prefix="persistence-io",
                )
    return _PERSISTENCE_EXECUTOR


def shutdown_persistence_executor(wait: bool = True) -> None:
    """Flush and shut down the shared persistence executor on graceful shutdown."""
    global _PERSISTENCE_EXECUTOR
    with _executor_lock:
        executor = _PERSISTENCE_EXECUTOR
        _PERSISTENCE_EXECUTOR = None
    if executor is not None:
        executor.shutdown(wait=wait)


async def run_in_persistence_executor(
    func: Callable[..., _T],
    *args: Any,
    **kwargs: Any,
) -> _T:
    """Execute a blocking persistence or disk helper on the bounded worker pool."""
    loop = asyncio.get_running_loop()
    ctx = contextvars.copy_context()
    call = (
        functools.partial(func, *args, **kwargs)
        if kwargs
        else functools.partial(func, *args)
    )
    return await loop.run_in_executor(get_persistence_executor(), ctx.run, call)


# ── Public API ──────────────────────────────────────────────────────────────


def load_conversation_id(
    hero_id: str,
    household_id: Optional[str],
    save_dir_base: str,
    uid: Optional[str] = None,
) -> Optional[str]:
    """Return the persisted AGY conversation_id for this hero, or None."""
    hero_id = validate_hero_id(hero_id)
    if household_id is not None:
        household_id = validate_household_id(household_id)
    else:
        uid = validate_uid(uid or "")
    # 1. Try Firestore first
    try:
        db = _get_firestore_client()
        doc = (
            _hero_doc_ref(db, hero_id, household_id, uid)
            .collection("rexAgent")
            .document("state")
            .get()
        )
        if doc.exists:
            data = doc.to_dict()
            return data.get("conversationId")
    except Exception as exc:
        logger.warning(
            "Firestore read failed, using local fallback",
            extra={
                "event": "persistence_firestore_read_error",
                "errorType": type(exc).__name__,
            },
        )

    # 2. Local file fallback
    local_path = (
        _local_hero_dir(save_dir_base, hero_id, household_id, uid)
        / "conversation_id.txt"
    )
    if local_path.exists():
        return local_path.read_text().strip() or None

    return None


def save_conversation_id(
    hero_id: str,
    household_id: Optional[str],
    conversation_id: str,
    save_dir_base: str,
    total_turns: int = 0,
    uid: Optional[str] = None,
) -> None:
    """Persist the AGY conversation_id for this hero."""
    hero_id = validate_hero_id(hero_id)
    if household_id is not None:
        household_id = validate_household_id(household_id)
    else:
        uid = validate_uid(uid or "")
    # 1. Firestore
    try:
        db = _get_firestore_client()
        doc_ref = (
            _hero_doc_ref(db, hero_id, household_id, uid)
            .collection("rexAgent")
            .document("state")
        )
        doc_ref.set(
            {
                "conversationId": conversation_id,
                "lastActive": datetime.now(timezone.utc),
                "totalTurns": total_turns,
            },
            merge=True,
        )
    except Exception as exc:
        logger.warning(
            "Firestore write failed, using local fallback",
            extra={
                "event": "persistence_firestore_write_error",
                "errorType": type(exc).__name__,
            },
        )

    # 2. Local file fallback (always write for offline support)
    local_file = (
        _local_hero_dir(save_dir_base, hero_id, household_id, uid)
        / "conversation_id.txt"
    )
    with _acquire_path_lock(local_file):
        _atomic_write_text(local_file, conversation_id)


def _bound_memory_dict(memory: dict[str, Any], max_facts: int) -> dict[str, Any]:
    """Ensure a memory dict has at most max_facts entries while preserving child_name."""
    if len(memory) <= max_facts:
        return memory
    bounded: dict[str, Any] = {}
    if "child_name" in memory:
        bounded["child_name"] = memory["child_name"]
    for key, value in memory.items():
        if len(bounded) >= max_facts:
            break
        if key == "child_name":
            continue
        bounded[key] = value
    return bounded


def load_rex_memory(
    hero_id: str,
    household_id: Optional[str],
    uid: Optional[str] = None,
) -> dict:
    """Load a bounded set of recent long-term Rex facts for this hero from Firestore."""
    hero_id = validate_hero_id(hero_id)
    if household_id is not None:
        household_id = validate_household_id(household_id)
    else:
        uid = validate_uid(uid or "")
    max_facts = max(1, int(REX_MEMORY_MAX_FACTS))
    try:
        db = _get_firestore_client()
        collection_ref = _hero_doc_ref(db, hero_id, household_id, uid).collection(
            "rexMemory"
        )
        direction = getattr(
            getattr(firestore, "Query", None), "DESCENDING", "DESCENDING"
        )

        docs: list[Any] = []
        if hasattr(collection_ref, "order_by") and hasattr(collection_ref, "limit"):
            try:
                docs = list(
                    collection_ref.order_by("updatedAt", direction=direction)
                    .limit(max_facts)
                    .stream()
                )
            except Exception as exc:
                logger.warning(
                    "Rex memory ordered query failed, falling back to unordered query",
                    extra={
                        "event": "persistence_rex_memory_ordered_query_error",
                        "errorType": type(exc).__name__,
                    },
                )
                docs = []

        if not docs:
            if hasattr(collection_ref, "limit"):
                docs = list(collection_ref.limit(max_facts).stream())
            else:
                docs = list(itertools.islice(collection_ref.stream(), max_facts))

        memory: dict[str, Any] = {
            doc.id: (doc.to_dict() or {}).get("value", "") for doc in docs
        }

        if "child_name" not in memory:
            child_name_doc = collection_ref.document("child_name").get()
            if getattr(child_name_doc, "exists", False):
                child_name_val = (child_name_doc.to_dict() or {}).get("value", "")
                if child_name_val:
                    if len(memory) >= max_facts:
                        oldest_key = next(reversed(memory))
                        del memory[oldest_key]
                    memory["child_name"] = child_name_val

        return memory
    except Exception as exc:
        logger.warning(
            "Rex memory read failed",
            extra={
                "event": "persistence_rex_memory_read_error",
                "errorType": type(exc).__name__,
            },
        )
        local_path = (
            _local_hero_dir(
                os.environ.get("AGY_SAVE_DIR", "/tmp/agents"),
                hero_id,
                household_id,
                uid,
            )
            / "rex_memory.json"
        )
        if local_path.exists():
            try:
                local_mem = json.loads(local_path.read_text())
                if isinstance(local_mem, dict):
                    return _bound_memory_dict(local_mem, max_facts)
                logger.warning(
                    "Local Rex memory fallback contained non-object JSON",
                    extra={
                        "event": "persistence_local_memory_read_error",
                        "errorType": type(local_mem).__name__,
                    },
                )
            except Exception as exc:
                logger.warning(
                    "Local Rex memory fallback read failed",
                    extra={
                        "event": "persistence_local_memory_read_error",
                        "errorType": type(exc).__name__,
                    },
                )
        return {}


def save_rex_fact(
    hero_id: str,
    household_id: Optional[str],
    key: str,
    value: str,
    uid: Optional[str] = None,
) -> None:
    """Store a single long-term Rex fact for this hero in Firestore."""
    hero_id = validate_hero_id(hero_id)
    if household_id is not None:
        household_id = validate_household_id(household_id)
    else:
        uid = validate_uid(uid or "")
    try:
        db = _get_firestore_client()
        doc_ref = (
            _hero_doc_ref(db, hero_id, household_id, uid)
            .collection("rexMemory")
            .document(key)
        )
        doc_ref.set(
            {"value": value, "updatedAt": datetime.now(timezone.utc)}, merge=True
        )
    except Exception as exc:
        logger.warning(
            "Rex fact save failed",
            extra={
                "event": "persistence_rex_fact_save_error",
                "errorType": type(exc).__name__,
            },
        )

    # Local file fallback (offline / demo resilience)
    try:
        local_file = (
            _local_hero_dir(
                os.environ.get("AGY_SAVE_DIR", "/tmp/agents"),
                hero_id,
                household_id,
                uid,
            )
            / "rex_memory.json"
        )
        with _acquire_path_lock(local_file):
            mem: dict[str, Any] = {}
            if local_file.exists():
                try:
                    loaded = json.loads(local_file.read_text())
                    if isinstance(loaded, dict):
                        mem = loaded
                    else:
                        logger.warning(
                            "Local Rex memory file contained non-object JSON; resetting",
                            extra={
                                "event": "persistence_local_memory_decode_error",
                                "errorType": type(loaded).__name__,
                            },
                        )
                except Exception as exc:
                    logger.warning(
                        "Local Rex memory file decode failed; resetting",
                        extra={
                            "event": "persistence_local_memory_decode_error",
                            "errorType": type(exc).__name__,
                        },
                    )
            mem[key] = value
            _atomic_write_text(local_file, json.dumps(mem))
    except Exception as exc:
        logger.warning(
            "Local memory write failed",
            extra={
                "event": "persistence_local_memory_write_error",
                "errorType": type(exc).__name__,
            },
        )


# ── Async wrappers (bounded worker thread pool) ─────────────────────────────


async def load_conversation_id_async(
    hero_id: str,
    household_id: Optional[str],
    save_dir_base: str,
    uid: Optional[str] = None,
) -> Optional[str]:
    """Async wrapper for load_conversation_id on the bounded persistence pool."""
    if uid is not None:
        return await run_in_persistence_executor(
            load_conversation_id,
            hero_id,
            household_id,
            save_dir_base,
            uid=uid,
        )
    return await run_in_persistence_executor(
        load_conversation_id,
        hero_id,
        household_id,
        save_dir_base,
    )


async def save_conversation_id_async(
    hero_id: str,
    household_id: Optional[str],
    conversation_id: str,
    save_dir_base: str,
    total_turns: int = 0,
    uid: Optional[str] = None,
) -> None:
    """Async wrapper for save_conversation_id on the bounded persistence pool."""
    if uid is not None:
        await run_in_persistence_executor(
            save_conversation_id,
            hero_id,
            household_id,
            conversation_id,
            save_dir_base,
            total_turns,
            uid=uid,
        )
        return
    await run_in_persistence_executor(
        save_conversation_id,
        hero_id,
        household_id,
        conversation_id,
        save_dir_base,
        total_turns,
    )


async def load_rex_memory_async(
    hero_id: str,
    household_id: Optional[str],
    uid: Optional[str] = None,
) -> dict:
    """Async wrapper for load_rex_memory on the bounded persistence pool."""
    if uid is not None:
        return await run_in_persistence_executor(
            load_rex_memory,
            hero_id,
            household_id,
            uid=uid,
        )
    return await run_in_persistence_executor(
        load_rex_memory,
        hero_id,
        household_id,
    )


async def save_rex_fact_async(
    hero_id: str,
    household_id: Optional[str],
    key: str,
    value: str,
    uid: Optional[str] = None,
) -> None:
    """Async wrapper for save_rex_fact on the bounded persistence pool."""
    if uid is not None:
        await run_in_persistence_executor(
            save_rex_fact,
            hero_id,
            household_id,
            key,
            value,
            uid=uid,
        )
        return
    await run_in_persistence_executor(
        save_rex_fact,
        hero_id,
        household_id,
        key,
        value,
    )
