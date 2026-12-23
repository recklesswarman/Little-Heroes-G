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
_backfills_lock = threading.Lock()
_pending_backfills: set[Any] = set()
_admin_initialised = False
_firestore_client = None
_PERSISTENCE_EXECUTOR: Optional[ThreadPoolExecutor] = None
PERSISTENCE_MAX_WORKERS = max(1, int(os.environ.get("PERSISTENCE_MAX_WORKERS", "16")))
REX_MEMORY_MAX_FACTS = max(1, int(os.environ.get("REX_MEMORY_MAX_FACTS", "30")))
REX_MEMORY_SCHEMA_VERSION = 1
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


def _state_doc_ref(db, hero_id: str, household_id: Optional[str], uid: Optional[str]):
    """Resolve the rexAgent/state document reference scoped to household or uid."""
    return (
        _hero_doc_ref(db, hero_id, household_id, uid)
        .collection("rexAgent")
        .document("state")
    )


def _hero_state_lock_key(
    hero_id: str, household_id: Optional[str], uid: Optional[str]
) -> Path:
    """Return a synthetic lock key for serializing in-process non-transactional writes per hero."""
    scope = f"households/{household_id}" if household_id is not None else f"users/{uid}"
    return Path(f"/__firestore_state_lock__/{scope}/{hero_id}")


def _read_local_conversation_id(
    save_dir_base: str,
    hero_id: str,
    household_id: Optional[str],
    uid: Optional[str],
) -> Optional[str]:
    local_path = (
        _local_hero_dir(save_dir_base, hero_id, household_id, uid)
        / "conversation_id.txt"
    )
    if local_path.exists():
        return local_path.read_text().strip() or None
    return None


def _read_local_rex_memory(
    hero_id: str,
    household_id: Optional[str],
    uid: Optional[str],
    max_facts: int,
    save_dir_base: Optional[str] = None,
) -> dict[str, Any]:
    base_dir = save_dir_base or os.environ.get("AGY_SAVE_DIR", "/tmp/agents")
    local_path = (
        _local_hero_dir(base_dir, hero_id, household_id, uid) / "rex_memory.json"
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


def _normalize_embedded_memory(raw_memory: Any) -> dict[str, dict[str, Any]]:
    """Normalize an embedded rexMemory map into {key: {'value': ..., 'updatedAt': ...}}."""
    if not isinstance(raw_memory, dict):
        return {}
    normalized: dict[str, dict[str, Any]] = {}
    for key, entry in raw_memory.items():
        if not isinstance(key, str) or not key:
            continue
        if isinstance(entry, dict):
            normalized[key] = {
                "value": entry.get("value", ""),
                "updatedAt": entry.get("updatedAt"),
            }
        else:
            normalized[key] = {
                "value": "" if entry is None else str(entry),
                "updatedAt": None,
            }
    return normalized


def _entry_timestamp_sort_key(entry: dict[str, Any]) -> tuple[int, float]:
    updated_at = entry.get("updatedAt")
    if isinstance(updated_at, datetime):
        dt = (
            updated_at
            if updated_at.tzinfo is not None
            else updated_at.replace(tzinfo=timezone.utc)
        )
        return (1, dt.timestamp())
    return (0, 0.0)


def _bound_memory_entries(
    entries: dict[str, dict[str, Any]], max_facts: int
) -> dict[str, dict[str, Any]]:
    """Bound embedded memory entries to max_facts, preserving child_name and evicting oldest non-name facts."""
    max_facts = max(1, int(max_facts))
    if len(entries) <= max_facts:
        return dict(entries)

    bounded: dict[str, dict[str, Any]] = {}
    if "child_name" in entries:
        bounded["child_name"] = entries["child_name"]

    remaining_slots = max_facts - len(bounded)
    if remaining_slots <= 0:
        return bounded

    non_name_items = [
        (idx, key, entry)
        for idx, (key, entry) in enumerate(entries.items())
        if key != "child_name"
    ]
    non_name_items.sort(
        key=lambda item: (_entry_timestamp_sort_key(item[2]), item[0]),
        reverse=True,
    )
    for _idx, key, entry in non_name_items[:remaining_slots]:
        bounded[key] = entry
    return bounded


def _extract_memory_values(
    entries: dict[str, dict[str, Any]], max_facts: int
) -> dict[str, Any]:
    """Project embedded memory entries into a bounded {key: value} dict ordered most-recent-first."""
    bounded = _bound_memory_entries(entries, max_facts)
    ordered_items = sorted(
        enumerate(bounded.items()),
        key=lambda item: (_entry_timestamp_sort_key(item[1][1]), item[0]),
        reverse=True,
    )
    return {key: entry.get("value", "") for _idx, (key, entry) in ordered_items}


def _load_legacy_rex_memory_entries(
    db,
    hero_id: str,
    household_id: Optional[str],
    uid: Optional[str],
    max_facts: int,
) -> dict[str, dict[str, Any]]:
    """Read legacy rexMemory subcollection documents once (ordered, unordered fallback, child_name)."""
    collection_ref = _hero_doc_ref(db, hero_id, household_id, uid).collection(
        "rexMemory"
    )
    direction = getattr(getattr(firestore, "Query", None), "DESCENDING", "DESCENDING")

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

    fallback_now = datetime.now(timezone.utc)
    entries: dict[str, dict[str, Any]] = {}
    for doc in docs:
        raw = doc.to_dict() or {}
        updated_at = raw.get("updatedAt")
        entries[doc.id] = {
            "value": raw.get("value", ""),
            "updatedAt": updated_at
            if isinstance(updated_at, datetime)
            else fallback_now,
        }

    if "child_name" not in entries:
        child_name_doc = collection_ref.document("child_name").get()
        if getattr(child_name_doc, "exists", False):
            raw_child = child_name_doc.to_dict() or {}
            child_name_val = raw_child.get("value", "")
            if child_name_val:
                updated_at = raw_child.get("updatedAt")
                if len(entries) >= max_facts:
                    oldest_key = next(reversed(entries))
                    del entries[oldest_key]
                entries["child_name"] = {
                    "value": child_name_val,
                    "updatedAt": updated_at
                    if isinstance(updated_at, datetime)
                    else fallback_now,
                }

    return _bound_memory_entries(entries, max_facts)


def _supports_transactions(db: Any) -> bool:
    return callable(getattr(db, "transaction", None)) and callable(
        getattr(firestore, "transactional", None)
    )


def _write_state_memory_payload(
    state_ref: Any,
    exists: bool,
    bounded_entries: dict[str, dict[str, Any]],
    txn: Any = None,
    mark_migrated: bool = True,
) -> None:
    payload: dict[str, Any] = {"rexMemory": bounded_entries}
    if mark_migrated:
        payload["memorySchemaVersion"] = REX_MEMORY_SCHEMA_VERSION
    if txn is not None:
        if exists:
            txn.update(state_ref, payload)
        else:
            txn.set(state_ref, payload, merge=True)
        return
    if exists and hasattr(state_ref, "update"):
        state_ref.update(payload)
    else:
        state_ref.set(payload, merge=True)


def _backfill_rex_memory_state(
    db: Any,
    hero_id: str,
    household_id: Optional[str],
    uid: Optional[str],
    legacy_entries: dict[str, dict[str, Any]],
    max_facts: int,
) -> None:
    """Asynchronously persist migrated rexMemory and memorySchemaVersion onto rexAgent/state."""
    try:
        state_ref = _state_doc_ref(db, hero_id, household_id, uid)

        def _apply(snap: Any, txn: Any = None) -> None:
            exists = bool(getattr(snap, "exists", False))
            existing_data = (snap.to_dict() or {}) if exists else {}
            existing_entries = _normalize_embedded_memory(
                existing_data.get("rexMemory")
            )
            if existing_data.get("memorySchemaVersion") is not None:
                missing_legacy = {
                    k: v for k, v in legacy_entries.items() if k not in existing_entries
                }
                if not missing_legacy:
                    return
                merged = dict(missing_legacy)
                merged.update(existing_entries)
            else:
                merged = dict(legacy_entries)
                merged.update(existing_entries)
            bounded = _bound_memory_entries(merged, max_facts)
            _write_state_memory_payload(state_ref, exists, bounded, txn=txn)

        if _supports_transactions(db):
            transaction = db.transaction()

            @firestore.transactional
            def _backfill_txn(txn):
                snap = state_ref.get(transaction=txn)
                _apply(snap, txn=txn)

            _backfill_txn(transaction)
        else:
            lock_key = _hero_state_lock_key(hero_id, household_id, uid)
            with _acquire_path_lock(lock_key):
                snap = state_ref.get()
                _apply(snap)
    except Exception as exc:
        logger.warning(
            "Rex memory backfill failed",
            extra={
                "event": "persistence_rex_memory_backfill_error",
                "errorType": type(exc).__name__,
            },
        )


def _schedule_memory_backfill(
    db: Any,
    hero_id: str,
    household_id: Optional[str],
    uid: Optional[str],
    legacy_entries: dict[str, dict[str, Any]],
    max_facts: int,
) -> None:
    """Schedule an asynchronous backfill onto the shared persistence executor."""
    try:
        ctx = contextvars.copy_context()
        fut = get_persistence_executor().submit(
            ctx.run,
            _backfill_rex_memory_state,
            db,
            hero_id,
            household_id,
            uid,
            dict(legacy_entries),
            max_facts,
        )
        with _backfills_lock:
            _pending_backfills.add(fut)

        def _cleanup(done_fut: Any) -> None:
            with _backfills_lock:
                _pending_backfills.discard(done_fut)

        fut.add_done_callback(_cleanup)
    except Exception as exc:
        logger.warning(
            "Failed to schedule Rex memory backfill",
            extra={
                "event": "persistence_rex_memory_backfill_schedule_error",
                "errorType": type(exc).__name__,
            },
        )


def _wait_for_pending_backfills(timeout: float = 5.0) -> None:
    """Wait for all scheduled in-flight memory backfills to finish (used in tests)."""
    with _backfills_lock:
        futures = list(_pending_backfills)
    for fut in futures:
        fut.result(timeout=timeout)


def _resolve_memory_from_state_doc(
    db: Any,
    hero_id: str,
    household_id: Optional[str],
    uid: Optional[str],
    state_data: Optional[dict[str, Any]],
    max_facts: int,
) -> dict[str, Any]:
    """Return bounded {key: value} memory from rexAgent/state, falling back once to legacy rexMemory."""
    if state_data is not None and state_data.get("memorySchemaVersion") is not None:
        entries = _normalize_embedded_memory(state_data.get("rexMemory"))
        return _extract_memory_values(entries, max_facts)

    legacy_entries = _load_legacy_rex_memory_entries(
        db, hero_id, household_id, uid, max_facts
    )
    if state_data is not None and isinstance(state_data.get("rexMemory"), dict):
        embedded = _normalize_embedded_memory(state_data.get("rexMemory"))
        merged = dict(legacy_entries)
        merged.update(embedded)
        bounded_entries = _bound_memory_entries(merged, max_facts)
    else:
        bounded_entries = legacy_entries

    _schedule_memory_backfill(
        db, hero_id, household_id, uid, bounded_entries, max_facts
    )
    return _extract_memory_values(bounded_entries, max_facts)


def load_rex_state(
    hero_id: str,
    household_id: Optional[str],
    save_dir_base: str,
    uid: Optional[str] = None,
) -> tuple[Optional[str], dict[str, Any]]:
    """Load both conversation_id and bounded Rex memory with a single rexAgent/state read."""
    hero_id = validate_hero_id(hero_id)
    if household_id is not None:
        household_id = validate_household_id(household_id)
    else:
        uid = validate_uid(uid or "")
    max_facts = max(1, int(REX_MEMORY_MAX_FACTS))

    try:
        db = _get_firestore_client()
        doc = _state_doc_ref(db, hero_id, household_id, uid).get()
        exists = bool(getattr(doc, "exists", False))
        state_data = (doc.to_dict() or {}) if exists else None

        if state_data is not None and "conversationId" in state_data:
            conversation_id = state_data.get("conversationId")
        else:
            conversation_id = _read_local_conversation_id(
                save_dir_base, hero_id, household_id, uid
            )

        rex_memory = _resolve_memory_from_state_doc(
            db, hero_id, household_id, uid, state_data, max_facts
        )
        return conversation_id, rex_memory
    except Exception as exc:
        logger.warning(
            "Firestore state read failed, using local fallback",
            extra={
                "event": "persistence_firestore_state_read_error",
                "errorType": type(exc).__name__,
            },
        )
        try:
            conversation_id = _read_local_conversation_id(
                save_dir_base, hero_id, household_id, uid
            )
        except Exception:
            conversation_id = None
        rex_memory = _read_local_rex_memory(
            hero_id, household_id, uid, max_facts, save_dir_base=save_dir_base
        )
        return conversation_id, rex_memory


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
        doc = _state_doc_ref(db, hero_id, household_id, uid).get()
        exists = bool(getattr(doc, "exists", False))
        state_data = (doc.to_dict() or {}) if exists else None
        return _resolve_memory_from_state_doc(
            db, hero_id, household_id, uid, state_data, max_facts
        )
    except Exception as exc:
        logger.warning(
            "Rex memory read failed",
            extra={
                "event": "persistence_rex_memory_read_error",
                "errorType": type(exc).__name__,
            },
        )
        return _read_local_rex_memory(hero_id, household_id, uid, max_facts)


def save_rex_fact(
    hero_id: str,
    household_id: Optional[str],
    key: str,
    value: str,
    uid: Optional[str] = None,
) -> None:
    """Store a single long-term Rex fact in rexAgent/state (bounded) with local fallback."""
    hero_id = validate_hero_id(hero_id)
    if household_id is not None:
        household_id = validate_household_id(household_id)
    else:
        uid = validate_uid(uid or "")
    max_facts = max(1, int(REX_MEMORY_MAX_FACTS))
    try:
        db = _get_firestore_client()
        state_ref = _state_doc_ref(db, hero_id, household_id, uid)

        def _apply_write(snap: Any, txn: Any = None) -> None:
            exists = bool(getattr(snap, "exists", False))
            existing_data = (snap.to_dict() or {}) if exists else {}
            entries = _normalize_embedded_memory(existing_data.get("rexMemory"))
            entries.pop(key, None)
            entries[key] = {"value": value, "updatedAt": datetime.now(timezone.utc)}
            bounded = _bound_memory_entries(entries, max_facts)
            # Only the legacy backfill may mark the doc migrated: marking it here,
            # before legacy rexMemory facts are merged in, would hide them for good.
            _write_state_memory_payload(
                state_ref, exists, bounded, txn=txn, mark_migrated=False
            )

        if _supports_transactions(db):
            transaction = db.transaction()

            @firestore.transactional
            def _save_txn(txn):
                snap = state_ref.get(transaction=txn)
                _apply_write(snap, txn=txn)

            _save_txn(transaction)
        else:
            lock_key = _hero_state_lock_key(hero_id, household_id, uid)
            with _acquire_path_lock(lock_key):
                snap = state_ref.get()
                _apply_write(snap)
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


async def load_rex_state_async(
    hero_id: str,
    household_id: Optional[str],
    save_dir_base: str,
    uid: Optional[str] = None,
) -> tuple[Optional[str], dict[str, Any]]:
    """Async wrapper for load_rex_state on the bounded persistence pool."""
    if uid is not None:
        return await run_in_persistence_executor(
            load_rex_state,
            hero_id,
            household_id,
            save_dir_base,
            uid=uid,
        )
    return await run_in_persistence_executor(
        load_rex_state,
        hero_id,
        household_id,
        save_dir_base,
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
