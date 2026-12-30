"""
main.py
───────
Little Heroes AGY Microservice — FastAPI entry point.

Endpoints:
  POST /api/rex/chat          — child speaks to Rex (persistent memory, app-aware, structured response)
  POST /api/rex/battle-coach  — tactical brushing tips & villain counter-moves during boss battles
  POST /api/rex/parent-report — synthesizes weekly 4-Pillar Developmental Growth Reports
  POST /api/rex/proactive     — evaluates time-based/event-based proactive nudges
  GET  /health                — Cloud Run health check
"""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
import contextvars
import json
import logging
import os
import re
import secrets
import sys
import time
import traceback
import uuid
from typing import Any

import uvicorn
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool
from pydantic import BaseModel, Field

from logging_config import (
    SERVICE_NAME,
    build_uvicorn_log_config,
    configure_logging,
    redact_fields,
    request_id_var,
    span_id_var,
    trace_id_var,
    trace_var,
)

from agents.kid_words import unfit_reason
from agents.pet_catalog import (
    extract_hero_personalization,
    resolve_companion,
    sanitize_child_name,
)
from agents import (
    chat_with_rex,
    get_battle_coach_advice,
    BattleCoachResponse,
    generate_developmental_report,
    DevelopmentalReportResponse,
)
from auth import (
    _VERIFIED_TOKEN_CLAIMS,
    _id_tag,
    authorize_household_access,
    require_authenticated_uid,
    verify_bearer_token_optional,
)
from persistence import shutdown_persistence_executor, validate_hero_id
from persistence.firestore_store import _ensure_firebase
from rate_limit import SlidingWindowRateLimiter
from schemas import AgentUnavailableError
from triggers import evaluate_proactive_trigger, ProactiveTriggerResult

logger = logging.getLogger("little_heroes_agy")

load_dotenv()
configure_logging()
logger = logging.getLogger("little_heroes.main")


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    try:
        yield
    finally:
        await asyncio.to_thread(shutdown_persistence_executor, True)


app = FastAPI(
    title="Little Heroes AGY Rex Multi-Agent Service",
    description="Persistent AI Companions and Multi-Agent Orchestration powered by Google Antigravity SDK",
    version="2.0.0",
    lifespan=_lifespan,
)

# ── Trace Context & Structured JSON Logging ──────────────────────────────────

_TRACE_CTX: contextvars.ContextVar[dict[str, str]] = contextvars.ContextVar(
    "trace_ctx", default={}
)
_W3C_TRACEPARENT_RE = re.compile(r"^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$")
_CLOUD_TRACE_RE = re.compile(
    r"^([0-9a-f]{32})(?:/(\d{1,20}))?(?:;o=([01]))?$", re.IGNORECASE
)
_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,128}$")
_ZERO_TRACE_ID = "0" * 32
_ZERO_SPAN_ID = "0" * 16


def _format_gcp_trace(trace_id: str) -> str:
    project = (
        os.environ.get("GOOGLE_CLOUD_PROJECT")
        or os.environ.get("GCLOUD_PROJECT")
        or os.environ.get("GCP_PROJECT")
        or ""
    ).strip()
    return f"projects/{project}/traces/{trace_id}" if project else trace_id


def parse_trace_context(headers: Any) -> dict[str, str]:
    raw_tp = (headers.get("traceparent") or "").strip()
    raw_gcp = (headers.get("x-cloud-trace-context") or "").strip()
    raw_req_id = (headers.get("x-request-id") or "").strip()

    tp_match = _W3C_TRACEPARENT_RE.match(raw_tp)
    if (
        tp_match
        and tp_match.group(1) != _ZERO_TRACE_ID
        and tp_match.group(2) != _ZERO_SPAN_ID
    ):
        trace_id = tp_match.group(1)
        span_id = tp_match.group(2)
        traceparent = raw_tp
    else:
        gcp_match = _CLOUD_TRACE_RE.match(raw_gcp)
        if gcp_match and gcp_match.group(1).lower() != _ZERO_TRACE_ID:
            trace_id = gcp_match.group(1).lower()
            span_raw = gcp_match.group(2)
            span_id = ""
            if span_raw:
                try:
                    val = int(span_raw)
                    if val > 0:
                        span_id = f"{val & 0xFFFFFFFFFFFFFFFF:016x}"
                except ValueError:
                    span_id = ""
            if not span_id or span_id == _ZERO_SPAN_ID:
                span_id = secrets.token_hex(8)
            flags = "00" if gcp_match.group(3) == "0" else "01"
            traceparent = f"00-{trace_id}-{span_id}-{flags}"
        else:
            trace_id = secrets.token_hex(16)
            span_id = secrets.token_hex(8)
            traceparent = f"00-{trace_id}-{span_id}-01"

    request_id = raw_req_id if _REQUEST_ID_RE.match(raw_req_id) else str(uuid.uuid4())
    return {
        "traceId": trace_id,
        "spanId": span_id,
        "traceparent": traceparent,
        "requestId": request_id,
        "gcpTrace": _format_gcp_trace(trace_id),
    }


def log_json(severity: str, event: str, **fields: Any) -> dict[str, Any]:
    ctx = _TRACE_CTX.get()
    level = severity.upper()
    duration_ms = fields.get("durationMs")
    payload: dict[str, Any] = {
        "severity": level,
        "message": str(fields.get("message") or event),
        "service": SERVICE_NAME,
        "event": event,
        "requestId": ctx["requestId"] if ctx else None,
        "status": fields.get("status"),
        "latencyMs": fields.get("latencyMs", duration_ms),
    }
    if ctx:
        payload["traceId"] = ctx["traceId"]
        payload["spanId"] = ctx["spanId"]
        payload["logging.googleapis.com/trace"] = ctx["gcpTrace"]
    payload.update(redact_fields(fields))
    stream = sys.stderr if level in ("ERROR", "WARNING") else sys.stdout
    stream.write(json.dumps(payload, default=str) + "\n")
    stream.flush()
    return payload


_RATE_LIMIT_EXEMPT_PATHS = frozenset(
    {"/health", "/api/rex/health", "/ready", "/api/rex/ready"}
)
rate_limiter = SlidingWindowRateLimiter.from_env()


def _extract_client_ip(request: Request) -> str:
    xff = (request.headers.get("x-forwarded-for") or "").strip()
    if xff:
        # Cloud Run / Google Frontend appends the real client IP; use the
        # rightmost non-empty entry so callers cannot bypass limits by
        # prepending arbitrary spoofed IPs.
        parts = [p.strip() for p in xff.split(",") if p.strip()]
        if parts:
            return parts[-1]
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


async def rate_limit_middleware(request: Request, call_next):
    if request.method == "OPTIONS" or request.url.path in _RATE_LIMIT_EXEMPT_PATHS:
        return await call_next(request)

    authorization = request.headers.get("authorization")
    token: str | None = None
    decoded: dict[str, Any] | None = None
    uid: str | None = None
    if authorization:
        token, decoded, uid = await run_in_threadpool(
            verify_bearer_token_optional, authorization
        )

    claims_token = (
        _VERIFIED_TOKEN_CLAIMS.set((token, decoded))
        if token is not None and decoded is not None
        else None
    )
    try:
        if uid:
            limit_key = f"uid:{uid}"
            key_type = "uid"
            key_tag = _id_tag("uid_", uid)
        else:
            client_ip = _extract_client_ip(request)
            limit_key = f"ip:{client_ip}"
            key_type = "ip"
            key_tag = _id_tag("ip_", client_ip)

        allowed, retry_after = rate_limiter.check(limit_key)
        if not allowed:
            log_json(
                "WARNING",
                "rate_limit_exceeded",
                message="Rate limit exceeded",
                category="security",
                outcome="denied",
                reason="rate_limit_exceeded",
                method=request.method,
                path=request.url.path,
                status=429,
                rateLimitKeyType=key_type,
                rateLimitKeyTag=key_tag,
                retryAfterSeconds=retry_after,
            )
            return JSONResponse(
                status_code=429,
                content={
                    "detail": "Too many requests. Please slow down and try again shortly."
                },
                headers={"Retry-After": str(retry_after)},
            )
        return await call_next(request)
    finally:
        if claims_token is not None:
            _VERIFIED_TOKEN_CLAIMS.reset(claims_token)


@app.middleware("http")
async def trace_middleware(request: Request, call_next):
    ctx = parse_trace_context(request.headers)
    token = _TRACE_CTX.set(ctx)
    req_token = request_id_var.set(ctx["requestId"])
    trace_token = trace_var.set(ctx["gcpTrace"])
    trace_id_token = trace_id_var.set(ctx["traceId"])
    span_id_token = span_id_var.set(ctx["spanId"])
    start = time.perf_counter()
    try:
        response = await rate_limit_middleware(request, call_next)
        duration_ms = max(0, round((time.perf_counter() - start) * 1000))
        response.headers["X-Request-Id"] = ctx["requestId"]
        response.headers["traceparent"] = ctx["traceparent"]
        severity = (
            "ERROR"
            if response.status_code >= 500
            else ("WARNING" if response.status_code >= 400 else "INFO")
        )
        log_json(
            severity,
            "http_request",
            message=f"{request.method} {request.url.path} {response.status_code}",
            method=request.method,
            path=request.url.path,
            status=response.status_code,
            durationMs=duration_ms,
            latencyMs=duration_ms,
        )
        return response
    except Exception as exc:
        duration_ms = max(0, round((time.perf_counter() - start) * 1000))
        log_json(
            "ERROR",
            "http_request_error",
            message=f"{request.method} {request.url.path} 500",
            method=request.method,
            path=request.url.path,
            status=500,
            durationMs=duration_ms,
            latencyMs=duration_ms,
            errorType=type(exc).__name__,
            errorMessage=str(exc)[:512],
        )
        raise
    finally:
        span_id_var.reset(span_id_token)
        trace_id_var.reset(trace_id_token)
        trace_var.reset(trace_token)
        request_id_var.reset(req_token)
        _TRACE_CTX.reset(token)


# ── CORS ──────────────────────────────────────────────────────────────────────
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://localhost:4173",
        "https://little-heroes-quest-8842.web.app",
        "https://little-heroes-quest-8842.firebaseapp.com",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Request-Id", "traceparent"],
)


# ── Request / Response Models ────────────────────────────────────────────────


class RexChatRequest(BaseModel):
    message: str = Field(..., description="The child's spoken or typed message.")
    heroId: str | None = Field(None, description="Unique hero profile ID.")
    childId: str | None = Field(None, description="Alias for heroId.")
    hero_id: str | None = Field(None, description="Snake-case alias for heroId.")
    child_id: str | None = Field(None, description="Snake-case alias for childId.")
    heroName: str | None = Field(None, description="The child's real name (e.g. Leo).")
    childName: str | None = Field(None, description="Alias for heroName.")
    householdId: str | None = Field(None, description="Firestore household doc ID.")
    petId: str | None = Field("rex", description="Active pet ID for voice selection.")
    appState: dict[str, Any] = Field(
        default_factory=dict,
        description="Live snapshot of the hero's app state from the JS frontend.",
    )


class RexChatResponse(BaseModel):
    reply: str
    emotion: str
    voiceTone: str
    suggestedAction: str | None = None
    storyChapter: str | None = None
    parentNote: str | None = None
    habitAwarded: str | None = None
    userTranscript: str | None = None


class BattleCoachBossMeta(BaseModel):
    name: str | None = None
    title: str | None = None
    shieldName: str | None = None
    attackName: str | None = None
    weakness: str | None = None
    description: str | None = None
    isCustom: bool = False


class BattleCoachHeroContext(BaseModel):
    gameDifficulty: str | None = None
    readingLevel: str | None = None
    interests: list[str] | None = None
    focusHabits: list[str] | None = None
    tone: str | None = None
    avoidTopics: list[str] | None = None


class BattleCoachActivePet(BaseModel):
    id: str | None = None
    name: str | None = None
    shortName: str | None = None
    species: str | None = None
    archetype: str | None = None
    backstory: str | None = None
    assignedHabit: str | None = None
    customVoiceLines: list[str] | None = None
    isCustom: bool = False


class BattleCoachRequest(BaseModel):
    bossId: str
    bossHpPercent: float = 100.0
    currentQuadrant: int = 1
    cadenceScore: float = 85.0
    equippedWeapon: str = "laser_toothbrush"
    heroName: str | None = "Little Hero"
    childName: str | None = None
    householdId: str | None = Field(
        None, description="Firestore household doc ID (required)."
    )
    petId: str | None = None
    activePet: BattleCoachActivePet | None = None
    heroContext: BattleCoachHeroContext | None = None
    bossMeta: BattleCoachBossMeta | None = None


class ParentReportHero(BaseModel):
    name: str = "Little Hero"
    level: int = 1
    points: int = 0
    coins: int = 0
    streak: int = 0
    gameDifficulty: str = "medium"
    readingLevel: str = "early"
    interests: list[str] = Field(default_factory=list)
    focusHabits: list[str] = Field(default_factory=list)


class ParentReportRequest(BaseModel):
    childName: str = "The Little Heroes Household"
    weekLabel: str = "This Week"
    metricsSummary: dict[str, Any] = Field(default_factory=dict)
    heroes: list[ParentReportHero] = Field(default_factory=list)
    avoidTopics: list[str] = Field(default_factory=list)
    householdId: str | None = Field(
        None, description="Firestore household doc ID (required)."
    )


class ProactiveCheckinRequest(BaseModel):
    triggerType: str = Field(
        "bedtime_checkin",
        description="'bedtime_checkin' | 'morning_streak' | 'weekly_recap'",
    )
    heroName: str = "Little Hero"
    streak: int = 1
    brushedEveningToday: bool = False
    brushedMorningToday: bool = False
    completedQuestsCount: int = 0
    bossesDefeatedCount: int = 0
    householdId: str | None = Field(
        None, description="Firestore household doc ID (required)."
    )
    petId: str | None = Field(
        None, description="Optional active pet companion ID or key."
    )
    activePet: BattleCoachActivePet | None = Field(
        None, description="Optional sanitized custom active pet metadata."
    )
    heroContext: dict[str, Any] | None = Field(
        None,
        description="Optional sanitized hero personalization and parent-rules context.",
    )


# ── Global Exception Handlers ────────────────────────────────────────────────


@app.exception_handler(AgentUnavailableError)
async def agent_unavailable_handler(request: Request, exc: AgentUnavailableError):
    log_json(
        "ERROR",
        "agent_unavailable",
        method=request.method,
        path=request.url.path,
        status=503,
        errorType=type(exc).__name__,
        errorMessage=str(exc)[:300],
    )
    # Model and quota text stays in the logs; the child's screen gets a plain message.
    return JSONResponse(
        status_code=503, content={"detail": "AI agent service unavailable"}
    )


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    log_json(
        "ERROR",
        "unhandled_exception",
        method=request.method,
        path=request.url.path,
        status=500,
        errorType=type(exc).__name__,
        errorMessage=str(exc)[:300],
        traceback=traceback.format_exc()[-1024:],
    )
    return JSONResponse(
        status_code=500,
        content={
            "error": "Internal server error",
            "detail": "An unexpected error occurred.",
        },
    )


# ── Readiness Helpers ────────────────────────────────────────────────────────

READINESS_TIMEOUT_SECONDS = 2.5


def _check_firestore_sync() -> None:
    from firebase_admin import firestore as fb_firestore

    _ensure_firebase()
    db = fb_firestore.client()
    # Lightweight read to verify active Firestore connectivity/credentials
    db.collection("_health").document("ping").get(timeout=2.0)


# ── Routes ───────────────────────────────────────────────────────────────────


@app.get("/health")
@app.get("/api/rex/health")
async def health():
    return {"status": "ok", "service": "little-heroes-rex-agy", "version": "2.0.0"}


_READY_CACHE: dict[str, Any] = {"at": 0.0, "response": None}
_READY_TTL_SECONDS = 10.0


@app.get("/ready")
@app.get("/api/rex/ready")
async def ready():
    now = time.monotonic()
    cached = _READY_CACHE.get("response")
    if (
        cached is not None
        and now - float(_READY_CACHE.get("at") or 0.0) < _READY_TTL_SECONDS
    ):
        return cached
    response = await _compute_ready()
    _READY_CACHE["at"] = now
    _READY_CACHE["response"] = response
    return response


async def _compute_ready():
    gemini_ok = bool(os.environ.get("GEMINI_API_KEY", "").strip()) or (
        os.environ.get("USE_VERTEX", "false").lower() in ("true", "1")
    )
    checks: dict[str, Any] = {
        "gemini": {"ok": gemini_ok}
        if gemini_ok
        else {"ok": False, "error": "Gemini credentials not configured"},
    }

    try:
        await asyncio.wait_for(
            asyncio.to_thread(_check_firestore_sync), timeout=READINESS_TIMEOUT_SECONDS
        )
        checks["firestore"] = {"ok": True}
    except asyncio.TimeoutError:
        log_json(
            "WARNING",
            "readiness_firestore_timeout",
            timeoutSeconds=READINESS_TIMEOUT_SECONDS,
        )
        checks["firestore"] = {"ok": False, "error": "timeout"}
    except Exception as exc:
        log_json(
            "WARNING",
            "readiness_firestore_failed",
            errorType=type(exc).__name__,
            errorMessage=str(exc)[:300],
        )
        checks["firestore"] = {"ok": False, "error": "unavailable"}

    all_ok = all(item.get("ok") is True for item in checks.values())
    payload = {
        "status": "ok" if all_ok else "degraded",
        "service": "little-heroes-rex-agy",
        "checks": checks,
    }
    return JSONResponse(status_code=200 if all_ok else 503, content=payload)


def check_reply(result, app_state: dict, pet_id: str):
    """Instructions alone aren't enough: the finished reply passes the word list and the parent's topics."""
    topics = extract_hero_personalization(app_state)["avoidTopics"]
    reason = unfit_reason(result.reply, topics) or unfit_reason(
        result.story_chapter, topics
    )
    if not reason:
        return result
    log_json(
        "WARNING", "rex_reply_replaced", message="Rex reply replaced", reason=reason
    )
    pet = resolve_companion(pet_id)
    name = sanitize_child_name((app_state.get("hero") or {}).get("name"), "Little Hero")
    line = (
        f"{pet['shortName']} would love to talk about something cozy and fun, {name}!"
    )
    return result.model_copy(
        update={"reply": line, "story_chapter": None, "suggested_action": None}
    )


@app.post("/api/rex/chat", response_model=RexChatResponse)
async def rex_chat(
    req: RexChatRequest,
    uid: str = Depends(require_authenticated_uid),
):
    """Primary child-companion conversation with persistent memory per hero."""
    raw_hero_id = (
        req.heroId or req.childId or req.hero_id or req.child_id or "hero_guest"
    )
    try:
        hero_id = validate_hero_id(raw_hero_id)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid heroId")

    # A blocking Firestore read: keep it off the event loop.
    household_id = await run_in_threadpool(
        authorize_household_access, req.householdId, uid
    )

    kid_name = req.heroName or req.childName
    app_state = req.appState or {}
    if kid_name:
        if "hero" not in app_state:
            app_state["hero"] = {}
        app_state["hero"]["name"] = kid_name
    elif "hero" not in app_state or not app_state["hero"].get("name"):
        if "hero" not in app_state:
            app_state["hero"] = {}
        app_state["hero"]["name"] = "Little Hero"

    effective_pet_id = (
        req.petId or (app_state.get("activePet") or {}).get("id") or "rex"
    )

    try:
        result = await chat_with_rex(
            message=req.message,
            hero_id=hero_id,
            household_id=household_id,
            app_state=app_state,
            uid=uid,
            pet_id=effective_pet_id,
        )
        if result.parent_note and (
            "error" in result.parent_note.lower() or "402" in result.parent_note
        ):
            raise HTTPException(
                status_code=503,
                detail="Rex companion service unavailable",
            )
        result = check_reply(result, app_state, effective_pet_id)
        return RexChatResponse(
            reply=result.reply,
            emotion=result.emotion,
            voiceTone=result.voice_tone,
            suggestedAction=result.suggested_action,
            storyChapter=result.story_chapter,
            parentNote=result.parent_note,
            habitAwarded=result.habit_awarded,
        )
    except HTTPException:
        raise
    except Exception as exc:
        log_json(
            "ERROR",
            "rex_chat_error",
            message="Rex chat unhandled error",
            status=503,
            heroId=hero_id,
            errorType=type(exc).__name__,
        )
        raise HTTPException(
            status_code=503,
            detail="Rex companion service unavailable",
        )


@app.post("/api/rex/battle-coach", response_model=BattleCoachResponse)
async def battle_coach(
    req: BattleCoachRequest,
    uid: str = Depends(require_authenticated_uid),
):
    """Tactical toothbrushing advice and villain counter-moves during boss combat."""
    await run_in_threadpool(authorize_household_access, req.householdId, uid)
    hero_name = req.heroName or req.childName or "Little Hero"
    return await get_battle_coach_advice(
        boss_id=req.bossId,
        boss_hp_percent=req.bossHpPercent,
        current_quadrant=req.currentQuadrant,
        cadence_score=req.cadenceScore,
        equipped_weapon=req.equippedWeapon,
        hero_name=hero_name,
        pet_id=req.petId,
        active_pet=(
            req.activePet.model_dump(exclude_none=True) if req.activePet else None
        ),
        hero_context=(
            req.heroContext.model_dump(exclude_none=True) if req.heroContext else None
        ),
        boss_meta=(
            req.bossMeta.model_dump(exclude_none=True) if req.bossMeta else None
        ),
    )


@app.post("/api/rex/parent-report", response_model=DevelopmentalReportResponse)
async def parent_report(
    req: ParentReportRequest,
    uid: str = Depends(require_authenticated_uid),
):
    """Synthesizes a 4-Pillar Developmental Growth Report for the family."""
    await run_in_threadpool(authorize_household_access, req.householdId, uid)
    return await generate_developmental_report(
        child_name=req.childName,
        week_label=req.weekLabel,
        metrics_summary=req.metricsSummary,
        heroes=[h.model_dump() for h in req.heroes] if req.heroes else None,
        avoid_topics=req.avoidTopics,
    )


@app.post("/api/rex/proactive", response_model=ProactiveTriggerResult)
async def proactive_checkin(
    req: ProactiveCheckinRequest,
    uid: str = Depends(require_authenticated_uid),
):
    """Evaluates bedtime, morning streak, or weekly recap triggers."""
    await run_in_threadpool(authorize_household_access, req.householdId, uid)
    return await evaluate_proactive_trigger(
        trigger_type=req.triggerType,
        hero_name=req.heroName,
        streak=req.streak,
        brushed_evening_today=req.brushedEveningToday,
        brushed_morning_today=req.brushedMorningToday,
        completed_quests_count=req.completedQuestsCount,
        bosses_defeated_count=req.bossesDefeatedCount,
        pet_id=req.petId,
        hero_context=req.heroContext,
        active_pet=(
            req.activePet.model_dump(exclude_none=True) if req.activePet else None
        ),
    )


# ── Dev server ───────────────────────────────────────────────────────────────

if __name__ == "__main__":
    port = int(os.environ.get("PORT", 8080))
    is_dev = os.environ.get("ENVIRONMENT", "production") == "development"
    uvicorn.run(
        "main:app",
        host="0.0.0.0",
        port=port,
        reload=is_dev,
        log_config=build_uvicorn_log_config(),
        access_log=False,
    )
