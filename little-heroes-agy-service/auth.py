"""
auth.py
───────
Shared FastAPI authentication and household authorization helpers for the
Little Heroes AGY microservice.
"""

from __future__ import annotations

import hashlib
import logging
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


def _id_tag(prefix: str, value: Optional[str]) -> Optional[str]:
    if not value:
        return None
    digest = hashlib.sha256(f"little-heroes-log:{value}".encode("utf-8")).hexdigest()[:10]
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


def require_authenticated_uid(
    authorization: Optional[str] = Header(default=None),
) -> str:
    """FastAPI dependency: verify Firebase ID token and return the caller's uid."""
    token = _extract_bearer_token(authorization)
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
        return validate_uid(uid or "")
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


def authorize_household_access(household_id: Optional[str], uid: str) -> Optional[str]:
    """Validate householdId format and verify caller membership before Firestore access."""
    if household_id is None:
        return None
    try:
        validated = validate_household_id(household_id)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid householdId")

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
    return validated
