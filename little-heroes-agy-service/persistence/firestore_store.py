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

import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

import firebase_admin
from firebase_admin import credentials, firestore

# ── Firebase Admin initialisation (idempotent) ─────────────────────────────
_admin_initialised = False
_HERO_ID_PATTERN = re.compile(r"[A-Za-z0-9_-]{1,128}")
_HOUSEHOLD_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{4,32}$")
_UID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,128}$")


def validate_hero_id(hero_id: str) -> str:
    if not isinstance(hero_id, str) or not _HERO_ID_PATTERN.fullmatch(hero_id):
        raise ValueError("Invalid hero ID")
    return hero_id


def validate_household_id(household_id: str) -> str:
    if not isinstance(household_id, str) or not _HOUSEHOLD_ID_PATTERN.fullmatch(household_id):
        raise ValueError("Invalid household ID")
    return household_id


def validate_uid(uid: str) -> str:
    if not isinstance(uid, str) or not _UID_PATTERN.fullmatch(uid):
        raise ValueError("Invalid user ID")
    return uid


def ensure_firebase():
    global _admin_initialised
    if _admin_initialised or getattr(firebase_admin, "_apps", None):
        _admin_initialised = True
        return
    cred_path = os.environ.get("GOOGLE_APPLICATION_CREDENTIALS")
    if cred_path and Path(cred_path).exists():
        cred = credentials.Certificate(cred_path)
        firebase_admin.initialize_app(cred)
    else:
        # Cloud Run / GCE: use Application Default Credentials
        firebase_admin.initialize_app()
    _admin_initialised = True


_ensure_firebase = ensure_firebase


def verify_household_membership(household_id: str, uid: str) -> bool:
    """Return True iff households/{household_id}/members/{uid} exists in Firestore."""
    household_id = validate_household_id(household_id)
    uid = validate_uid(uid)
    ensure_firebase()
    db = firestore.client()
    member_doc = (
        db.collection("households")
        .document(household_id)
        .collection("members")
        .document(uid)
        .get()
    )
    return bool(getattr(member_doc, "exists", False))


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
    return (
        db.collection("users")
        .document(uid)
        .collection("heroes")
        .document(hero_id)
    )


def _resolve_safe_subpath(base_dir: str, *parts: str) -> Path:
    """Resolve a subpath under base_dir, rejecting any traversal outside base_dir."""
    base_path = os.path.realpath(base_dir)
    candidate = os.path.normpath(os.path.join(base_path, *parts))
    if not candidate.startswith(base_path + os.sep):
        raise ValueError("Invalid local storage path")
    return Path(candidate)


def _local_hero_dir(save_dir_base: str, hero_id: str, household_id: Optional[str], uid: Optional[str]) -> Path:
    hero_id = validate_hero_id(hero_id)
    if household_id is not None:
        household_id = validate_household_id(household_id)
        return _resolve_safe_subpath(save_dir_base, "households", household_id, hero_id)
    uid = validate_uid(uid or "")
    return _resolve_safe_subpath(save_dir_base, "users", uid, hero_id)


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
        ensure_firebase()
        db = firestore.client()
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
        print(f"[persistence] Firestore read failed, using local fallback: {type(exc).__name__}")

    # 2. Local file fallback
    local_path = _local_hero_dir(save_dir_base, hero_id, household_id, uid) / "conversation_id.txt"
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
        ensure_firebase()
        db = firestore.client()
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
        print(f"[persistence] Firestore write failed, using local fallback: {type(exc).__name__}")

    # 2. Local file fallback (always write for offline support)
    local_dir = _local_hero_dir(save_dir_base, hero_id, household_id, uid)
    local_dir.mkdir(parents=True, exist_ok=True)
    (local_dir / "conversation_id.txt").write_text(conversation_id)


def load_rex_memory(
    hero_id: str,
    household_id: Optional[str],
    uid: Optional[str] = None,
) -> dict:
    """Load all long-term Rex facts for this hero from Firestore."""
    hero_id = validate_hero_id(hero_id)
    if household_id is not None:
        household_id = validate_household_id(household_id)
    else:
        uid = validate_uid(uid or "")
    try:
        ensure_firebase()
        db = firestore.client()
        docs = (
            _hero_doc_ref(db, hero_id, household_id, uid)
            .collection("rexMemory")
            .stream()
        )
        return {doc.id: doc.to_dict().get("value", "") for doc in docs}
    except Exception as exc:
        print(f"[persistence] Rex memory read failed: {type(exc).__name__}")
        local_path = (
            _local_hero_dir(os.environ.get("AGY_SAVE_DIR", "/tmp/agents"), hero_id, household_id, uid)
            / "rex_memory.json"
        )
        if local_path.exists():
            try:
                return json.loads(local_path.read_text())
            except Exception:
                pass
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
        ensure_firebase()
        db = firestore.client()
        doc_ref = (
            _hero_doc_ref(db, hero_id, household_id, uid)
            .collection("rexMemory")
            .document(key)
        )
        doc_ref.set({"value": value, "updatedAt": datetime.now(timezone.utc)}, merge=True)
    except Exception as exc:
        print(f"[persistence] Rex fact save failed: {type(exc).__name__}")

    # Local file fallback (offline / demo resilience)
    try:
        local_dir = _local_hero_dir(
            os.environ.get("AGY_SAVE_DIR", "/tmp/agents"), hero_id, household_id, uid
        )
        local_dir.mkdir(parents=True, exist_ok=True)
        local_file = local_dir / "rex_memory.json"
        mem = {}
        if local_file.exists():
            try:
                mem = json.loads(local_file.read_text())
            except Exception:
                pass
        mem[key] = value
        local_file.write_text(json.dumps(mem))
    except Exception as exc:
        print(f"[persistence] Local memory write failed: {type(exc).__name__}")
