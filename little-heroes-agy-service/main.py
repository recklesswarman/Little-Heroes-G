"""
main.py
───────
Little Heroes AGY Microservice — FastAPI entry point.

Endpoints:
  POST /api/rex/chat          — child speaks to Rex (persistent memory, app-aware, structured response)
  POST /api/rex/battle-coach  — tactical brushing tips & villain counter-moves during boss battles
  POST /api/rex/quest-guide   — navigates Path of Valor & World Adventure Map waypoints
  POST /api/rex/bedtime-story — generates soothing 4-chapter bedtime stories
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
from typing import Any, Optional

import uvicorn
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Request, UploadFile, File, Form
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
    trace_var,
)

from agents import (
    chat_with_rex,
    chat_with_rex_audio,
    get_battle_coach_advice,
    BattleCoachResponse,
    get_quest_guidance,
    QuestGuideResponse,
    generate_bedtime_chapter,
    BedtimeChapterResponse,
    generate_developmental_report,
    DevelopmentalReportResponse,
)
from auth import authorize_household_access, require_authenticated_uid
from persistence import shutdown_persistence_executor, validate_hero_id
from persistence.firestore_store import _ensure_firebase
from schemas import AgentUnavailableError
from triggers import evaluate_proactive_trigger, ProactiveTriggerResult

logger = logging.getLogger("little_heroes_agy")

load_dotenv()
configure_logging()
logger = logging.getLogger("little_heroes.main")

MAX_AUDIO_UPLOAD_BYTES = 8 * 1024 * 1024
AUDIO_READ_CHUNK_BYTES = 64 * 1024


async def _read_bounded_upload(
    upload: UploadFile,
    max_bytes: int = MAX_AUDIO_UPLOAD_BYTES,
) -> bytes:
    """Read an UploadFile in fixed-size chunks, aborting with HTTP 413 if it exceeds max_bytes."""
    chunks: list[bytes] = []
    total = 0
    try:
        while True:
            chunk = await upload.read(AUDIO_READ_CHUNK_BYTES)
            if not chunk:
                break
            total += len(chunk)
            if total > max_bytes:
                raise HTTPException(
                    status_code=413,
                    detail="Audio upload exceeds maximum allowed size of 8 MB",
                )
            chunks.append(chunk)
        return b"".join(chunks)
    finally:
        await upload.close()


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


def get_trace_context() -> dict[str, str]:
    return _TRACE_CTX.get()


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


@app.middleware("http")
async def trace_middleware(request: Request, call_next):
    ctx = parse_trace_context(request.headers)
    token = _TRACE_CTX.set(ctx)
    req_token = request_id_var.set(ctx["requestId"])
    trace_token = trace_var.set(ctx["gcpTrace"])
    start = time.perf_counter()
    try:
        response = await call_next(request)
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
    heroId: Optional[str] = Field(None, description="Unique hero profile ID.")
    childId: Optional[str] = Field(None, description="Alias for heroId.")
    hero_id: Optional[str] = Field(None, description="Snake-case alias for heroId.")
    child_id: Optional[str] = Field(None, description="Snake-case alias for childId.")
    heroName: Optional[str] = Field(
        None, description="The child's real name (e.g. Leo)."
    )
    childName: Optional[str] = Field(None, description="Alias for heroName.")
    householdId: Optional[str] = Field(None, description="Firestore household doc ID.")
    petId: Optional[str] = Field(
        "rex", description="Active pet ID for voice selection."
    )
    appState: dict[str, Any] = Field(
        default_factory=dict,
        description="Live snapshot of the hero's app state from the JS frontend.",
    )


class RexChatResponse(BaseModel):
    reply: str
    emotion: str
    voiceTone: str
    suggestedAction: Optional[str] = None
    storyChapter: Optional[str] = None
    parentNote: Optional[str] = None
    habitAwarded: Optional[str] = None
    userTranscript: Optional[str] = None


class BattleCoachRequest(BaseModel):
    bossId: str
    bossHpPercent: float = 100.0
    currentQuadrant: int = 1
    cadenceScore: float = 85.0
    equippedWeapon: str = "laser_toothbrush"
    heroName: Optional[str] = "Little Hero"
    childName: Optional[str] = None


class QuestGuideRequest(BaseModel):
    heroName: str = "Little Hero"
    level: int = 1
    completedWaypoints: list[str] = Field(default_factory=list)
    currentWaypointId: Optional[str] = None


class BedtimeStoryRequest(BaseModel):
    heroName: str = "Little Hero"
    petName: str = "Rex"
    realmName: str = "Dino Star Meadow"
    moralName: str = "Patience & Deep Breaths"
    moralGuidance: str = "Taking slow breaths helps our minds feel peaceful"
    actNumber: int = 1
    previousChoice: Optional[str] = None
    customWish: Optional[str] = None
    pastTitles: list[str] = Field(default_factory=list)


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

    try:
        result = await chat_with_rex(
            message=req.message,
            hero_id=hero_id,
            household_id=household_id,
            app_state=app_state,
            uid=uid,
        )
        if result.parent_note and (
            "error" in result.parent_note.lower() or "402" in result.parent_note
        ):
            raise HTTPException(
                status_code=503,
                detail="Rex companion service unavailable",
            )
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


@app.post("/api/rex/audio", response_model=RexChatResponse)
async def rex_audio(
    audio: UploadFile = File(...),
    heroId: Optional[str] = Form(None),
    childId: Optional[str] = Form(None),
    heroName: Optional[str] = Form(None),
    childName: Optional[str] = Form(None),
    householdId: Optional[str] = Form(None),
    petId: Optional[str] = Form("rex"),
    appState: Optional[str] = Form(None),
    uid: str = Depends(require_authenticated_uid),
):
    """Multimodal audio endpoint: streams child's voice directly to Google Antigravity Rex agent."""
    raw_hero_id = heroId or childId or "hero_guest"
    try:
        hero_id = validate_hero_id(raw_hero_id)
    except ValueError:
        await audio.close()
        raise HTTPException(status_code=400, detail="Invalid heroId")

    try:
        household_id = await run_in_threadpool(
            authorize_household_access, householdId, uid
        )
    except HTTPException:
        await audio.close()
        raise

    kid_name = heroName or childName
    parsed_app_state = {}
    if appState:
        try:
            parsed_app_state = json.loads(appState)
        except Exception:
            parsed_app_state = {}

    if kid_name:
        if "hero" not in parsed_app_state:
            parsed_app_state["hero"] = {}
        parsed_app_state["hero"]["name"] = kid_name
    elif "hero" not in parsed_app_state or not parsed_app_state["hero"].get("name"):
        if "hero" not in parsed_app_state:
            parsed_app_state["hero"] = {}
        parsed_app_state["hero"]["name"] = "Little Hero"

    audio_bytes = await _read_bounded_upload(audio, MAX_AUDIO_UPLOAD_BYTES)
    mime_type = audio.content_type or "audio/webm"

    try:
        result = await chat_with_rex_audio(
            audio_bytes=audio_bytes,
            mime_type=mime_type,
            hero_id=hero_id,
            household_id=household_id,
            app_state=parsed_app_state,
            uid=uid,
        )
        return RexChatResponse(
            reply=result.reply,
            emotion=result.emotion,
            voiceTone=result.voice_tone,
            suggestedAction=result.suggested_action,
            storyChapter=result.story_chapter,
            parentNote=result.parent_note,
            habitAwarded=result.habit_awarded,
            userTranscript=result.user_transcript,
        )
    except HTTPException:
        raise
    except Exception as exc:
        log_json(
            "ERROR",
            "rex_audio_error",
            message="Rex audio unhandled error",
            status=200,
            heroId=hero_id,
            mimeType=mime_type,
            errorType=type(exc).__name__,
        )
        # Keep main's friendly fallback: a brief model outage must not show the child an error.
        effective_name = kid_name or "Little Hero"
        return RexChatResponse(
            reply=f"Rawr! Rex heard your super voice, {effective_name}! Let's have fun adventures together! 🦖✨",
            emotion="excited",
            voiceTone="energetic",
            userTranscript="[Spoken voice]",
        )


@app.post("/api/rex/battle-coach", response_model=BattleCoachResponse)
async def battle_coach(
    req: BattleCoachRequest,
    _uid: str = Depends(require_authenticated_uid),
):
    """Tactical toothbrushing advice and villain counter-moves during boss combat."""
    hero_name = req.heroName or req.childName or "Little Hero"
    return await get_battle_coach_advice(
        boss_id=req.bossId,
        boss_hp_percent=req.bossHpPercent,
        current_quadrant=req.currentQuadrant,
        cadence_score=req.cadenceScore,
        equipped_weapon=req.equippedWeapon,
        hero_name=hero_name,
    )


@app.post("/api/rex/quest-guide", response_model=QuestGuideResponse)
async def quest_guide(
    req: QuestGuideRequest,
    _uid: str = Depends(require_authenticated_uid),
):
    """Navigates the child across the World Adventure Map and Path of Valor waypoints."""
    return await get_quest_guidance(
        hero_name=req.heroName,
        level=req.level,
        completed_waypoints=req.completedWaypoints,
        current_waypoint_id=req.currentWaypointId,
    )


@app.post("/api/rex/bedtime-story", response_model=BedtimeChapterResponse)
async def bedtime_story(
    req: BedtimeStoryRequest,
    _uid: str = Depends(require_authenticated_uid),
):
    """Generates a calming, personalized 4-chapter bedtime story chapter."""
    return await generate_bedtime_chapter(
        hero_name=req.heroName,
        pet_name=req.petName,
        realm_name=req.realmName,
        moral_name=req.moralName,
        moral_guidance=req.moralGuidance,
        act_number=req.actNumber,
        previous_choice=req.previousChoice,
        custom_wish=req.customWish,
        past_titles=req.pastTitles,
    )


@app.post("/api/rex/parent-report", response_model=DevelopmentalReportResponse)
async def parent_report(
    req: ParentReportRequest,
    _uid: str = Depends(require_authenticated_uid),
):
    """Synthesizes a 4-Pillar Developmental Growth Report for the family."""
    return await generate_developmental_report(
        child_name=req.childName,
        week_label=req.weekLabel,
        metrics_summary=req.metricsSummary,
        heroes=[h.model_dump() for h in req.heroes] if req.heroes else None,
    )


@app.post("/api/rex/proactive", response_model=ProactiveTriggerResult)
async def proactive_checkin(
    req: ProactiveCheckinRequest,
    _uid: str = Depends(require_authenticated_uid),
):
    """Evaluates bedtime, morning streak, or weekly recap triggers."""
    return await evaluate_proactive_trigger(
        trigger_type=req.triggerType,
        hero_name=req.heroName,
        streak=req.streak,
        brushed_evening_today=req.brushedEveningToday,
        brushed_morning_today=req.brushedMorningToday,
        completed_quests_count=req.completedQuestsCount,
        bosses_defeated_count=req.bossesDefeatedCount,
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
