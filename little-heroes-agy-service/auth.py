"""
auth.py
───────
Shared FastAPI authentication and household authorization helpers for the
Little Heroes AGY microservice.
"""

from __future__ import annotations

import logging
from typing import Optional

from fastapi import Header, HTTPException
from firebase_admin import auth as firebase_auth

from persistence import (
    ensure_firebase,
    validate_household_id,
    validate_uid,
    verify_household_membership,
)

logger = logging.getLogger(__name__)


def _extract_bearer_token(authorization: Optional[str]) -> str:
    if not authorization or not isinstance(authorization, str):
        raise HTTPException(
            status_code=401,
            detail="Missing Authorization header",
            headers={"WWW-Authenticate": "Bearer"},
        )
    parts = authorization.strip().split(None, 1)
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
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
        logger.warning(
            "Firebase ID token verification failed",
            extra={
                "event": "auth_token_verification_failed",
                "errorType": type(exc).__name__,
            },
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
        raise HTTPException(
            status_code=403,
            detail="Forbidden: caller is not a member of this household",
        )
    return validated
