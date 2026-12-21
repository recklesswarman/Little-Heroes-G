"""
auth.py
───────
Shared FastAPI authentication and household authorization helpers for the
Little Heroes AGY microservice.
"""

from __future__ import annotations

import contextvars
import hashlib
import logging
import os
import threading
import time
from collections import OrderedDict
from typing import Any, Optional

from fastapi import Header, HTTPException
from firebase_admin import auth as firebase_auth

from persistence import (
    ensure_firebase,
    validate_household_id,
    validate_uid,
    verify_household_membership,
)

logger = logging.getLogger(__name__)

# Request-scoped cache populated by rate-limit middleware so Firebase ID tokens
# are not verified twice in the same request.
_VERIFIED_TOKEN_CLAIMS: contextvars.ContextVar[Optional[tuple[str, dict[str, Any]]]] = (
    contextvars.ContextVar("agy_verified_token_claims", default=None)
)


# Household codes that were once handed out as a shared default to unrelated
# families. Keep in sync with src/utils/householdHeuristics.js and
# functions-ledger/src/auth.ts.
_RETIRED_SHARED_HOUSEHOLD_CODES = frozenset({"HERO-8842"})


def _id_tag(prefix: str, value: Optional[str]) -> Optional[str]:
    if not value:
        return None
    digest = hashlib.sha256(f"little-heroes-log:{value}".encode("utf-8")).hexdigest()[
        :10
    ]
    return f"{prefix}{digest}"


def _log_security_warning(
    message: str,
    *,
    event: str,
    status: int,
    reason: str,
    uid: Optional[str] = None,
    household_id: Optional[str] = None,
    extra: Optional[dict[str, Any]] = None,
) -> None:
    payload: dict[str, Any] = {
        "category": "security",
        "event": event,
        "outcome": "denied",
        "status": status,
        "reason": reason,
    }
    if uid:
        payload["actorUidTag"] = _id_tag("uid_", uid)
    if household_id:
        payload["householdTag"] = _id_tag("hh_", household_id)
    if extra:
        payload.update(extra)
    try:
        logger.warning(message, extra=payload)
    except Exception:
        # Best-effort: logging must never disrupt request handling.
        pass


def _extract_bearer_token(authorization: Optional[str]) -> str:
    if not authorization or not isinstance(authorization, str):
        _log_security_warning(
            "Authentication rejected: missing Authorization header",
            event="auth_missing_header",
            status=401,
            reason="missing_authorization_header",
        )
        raise HTTPException(
            status_code=401,
            detail="Missing Authorization header",
            headers={"WWW-Authenticate": "Bearer"},
        )
    parts = authorization.strip().split(None, 1)
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
        _log_security_warning(
            "Authentication rejected: invalid Authorization header format",
            event="auth_invalid_header",
            status=401,
            reason="invalid_authorization_header",
        )
        raise HTTPException(
            status_code=401,
            detail="Invalid Authorization header format",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return parts[1].strip()


def verify_bearer_token_optional(
    authorization: Optional[str],
) -> tuple[Optional[str], Optional[dict[str, Any]], Optional[str]]:
    """Best-effort bearer token verification for rate-limit key extraction.

    Returns `(token, decoded_claims, validated_uid)` when a valid Bearer token
    is present, or `(None, None, None)` otherwise without raising.
    """
    if not authorization or not isinstance(authorization, str):
        return None, None, None
    parts = authorization.strip().split(None, 1)
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
        return None, None, None
    token = parts[1].strip()
    try:
        ensure_firebase()
        decoded = firebase_auth.verify_id_token(token)
    except Exception:
        return None, None, None
    if not isinstance(decoded, dict):
        return None, None, None
    uid = decoded.get("uid")
    try:
        validated_uid = validate_uid(uid or "")
    except ValueError:
        return None, None, None
    return token, decoded, validated_uid


def require_authenticated_uid(
    authorization: Optional[str] = Header(default=None),
) -> str:
    """FastAPI dependency: verify Firebase ID token and return uid.

    Anonymous Firebase tokens are permitted here because kids' devices and
    shared family tablets sign in anonymously and join a household via
    household code + parent invite. Callers must still pass
    `authorize_household_access` on every AI route, which blocks unlinked
    anonymous accounts and non-members before any Gemini call.
    """
    token = _extract_bearer_token(authorization)
    cached = _VERIFIED_TOKEN_CLAIMS.get()
    if cached is not None and cached[0] == token:
        decoded: Any = cached[1]
    else:
        try:
            ensure_firebase()
        except Exception as exc:
            logger.error(
                "Firebase Admin could not start, so tokens cannot be checked",
                extra={
                    "event": "auth_firebase_unavailable",
                    "errorType": type(exc).__name__,
                },
            )
            raise HTTPException(
                status_code=503, detail="Authentication is temporarily unavailable"
            )
        try:
            decoded = firebase_auth.verify_id_token(token)
        except HTTPException:
            raise
        except Exception as exc:
            _log_security_warning(
                "Firebase ID token verification failed",
                event="auth_token_verification_failed",
                status=401,
                reason="invalid_token",
                extra={"errorType": type(exc).__name__},
            )
            raise HTTPException(
                status_code=401,
                detail="Invalid or expired authentication token",
                headers={"WWW-Authenticate": "Bearer"},
            )

    uid = decoded.get("uid") if isinstance(decoded, dict) else None
    try:
        validated_uid = validate_uid(uid or "")
    except ValueError:
        _log_security_warning(
            "Authentication rejected: invalid token subject",
            event="auth_invalid_token_subject",
            status=401,
            reason="invalid_token_subject",
        )
        raise HTTPException(
            status_code=401,
            detail="Invalid authentication token subject",
            headers={"WWW-Authenticate": "Bearer"},
        )

    return validated_uid


def _env_non_negative_float(name: str, default: float) -> float:
    try:
        value = float(os.environ.get(name, "").strip() or default)
    except ValueError:
        return default
    return value if value >= 0 else default


# Short-lived, bounded cache of POSITIVE membership results so a chatty device
# does not pay two Firestore reads on every Rex request. Denials are never
# cached, and entries expire quickly so a revoked device loses access within
# the TTL. Set AGY_MEMBERSHIP_CACHE_TTL_SECONDS=0 to disable.
_MEMBERSHIP_CACHE_TTL_SECONDS = _env_non_negative_float(
    "AGY_MEMBERSHIP_CACHE_TTL_SECONDS", 60.0
)
_MEMBERSHIP_CACHE_MAX_ENTRIES = int(
    _env_non_negative_float("AGY_MEMBERSHIP_CACHE_MAX_ENTRIES", 2048)
)
_membership_cache: OrderedDict[tuple[str, str], float] = OrderedDict()
_membership_cache_lock = threading.Lock()


def _membership_cached(household_id: str, uid: str) -> bool:
    if _MEMBERSHIP_CACHE_TTL_SECONDS <= 0:
        return False
    key = (household_id, uid)
    now = time.monotonic()
    with _membership_cache_lock:
        expires = _membership_cache.get(key)
        if expires is None:
            return False
        if expires <= now:
            _membership_cache.pop(key, None)
            return False
        _membership_cache.move_to_end(key)
        return True


def _remember_membership(household_id: str, uid: str) -> None:
    if _MEMBERSHIP_CACHE_TTL_SECONDS <= 0 or _MEMBERSHIP_CACHE_MAX_ENTRIES <= 0:
        return
    key = (household_id, uid)
    with _membership_cache_lock:
        _membership_cache[key] = time.monotonic() + _MEMBERSHIP_CACHE_TTL_SECONDS
        _membership_cache.move_to_end(key)
        while len(_membership_cache) > _MEMBERSHIP_CACHE_MAX_ENTRIES:
            _membership_cache.popitem(last=False)


def clear_membership_cache() -> None:
    """Drop all cached membership results (used by tests)."""
    with _membership_cache_lock:
        _membership_cache.clear()


def authorize_household_access(household_id: Optional[str], uid: str) -> str:
    """Require householdId, validate format, reject retired codes, and verify caller membership."""
    if household_id is None:
        _log_security_warning(
            "Household access denied: missing householdId",
            event="auth_household_missing",
            status=400,
            reason="missing_household_id",
            uid=uid,
        )
        raise HTTPException(status_code=400, detail="Missing householdId")
    try:
        validated = validate_household_id(household_id)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid householdId")

    if validated.upper() in _RETIRED_SHARED_HOUSEHOLD_CODES:
        _log_security_warning(
            "Household access denied: retired shared household code",
            event="auth_household_retired",
            status=403,
            reason="retired_household_code",
            uid=uid,
            household_id=validated,
        )
        raise HTTPException(
            status_code=403,
            detail="Forbidden: this shared household code is retired",
        )

    if _membership_cached(validated, uid):
        return validated

    try:
        is_member = verify_household_membership(validated, uid)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid householdId")
    except Exception as exc:
        logger.warning(
            "Household membership check failed",
            extra={
                "event": "auth_household_membership_check_failed",
                "errorType": type(exc).__name__,
            },
        )
        raise HTTPException(
            status_code=503, detail="Unable to verify household membership"
        )

    if not is_member:
        _log_security_warning(
            "Household access denied: caller is not a member",
            event="auth_household_forbidden",
            status=403,
            reason="not_household_member",
            uid=uid,
            household_id=validated,
        )
        raise HTTPException(
            status_code=403,
            detail="Forbidden: caller is not a member of this household",
        )
    _remember_membership(validated, uid)
    return validated
