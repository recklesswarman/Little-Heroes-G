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
from fastapi import FastAPI, HTTPException, Request, UploadFile, File, Form
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from agents import (
    chat_with_rex,
    chat_with_rex_audio,
    FALLBACK_REPLY,
    get_battle_coach_advice,
    BattleCoachResponse,
    get_quest_guidance,
    QuestGuideResponse,
    generate_bedtime_chapter,
    BedtimeChapterResponse,
    generate_developmental_report,
    DevelopmentalReportResponse,
)
from persistence.firestore_store import _ensure_firebase
from schemas import AgentUnavailableError
from triggers import evaluate_proactive_trigger, ProactiveTriggerResult

logger = logging.getLogger("little_heroes_agy")

load_dotenv()

app = FastAPI(
    title="Little Heroes AGY Rex Multi-Agent Service",
    description="Persistent AI Companions and Multi-Agent Orchestration powered by Google Antigravity SDK",
    version="2.0.0",
)

# ── Trace Context & Structured JSON Logging ──────────────────────────────────

_TRACE_CTX: contextvars.ContextVar[dict[str, str]] = contextvars.ContextVar("trace_ctx", default={})
_W3C_TRACEPARENT_RE = re.compile(r"^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$")
_CLOUD_TRACE_RE = re.compile(r"^([0-9a-f]{32})(?:/(\d{1,20}))?(?:;o=([01]))?$", re.IGNORECASE)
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
    if tp_match and tp_match.group(1) != _ZERO_TRACE_ID and tp_match.group(2) != _ZERO_SPAN_ID:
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
    payload: dict[str, Any] = {
        "severity": level,
        "event": event,
    }
    if ctx:
        payload["traceId"] = ctx["traceId"]
        payload["spanId"] = ctx["spanId"]
        payload["requestId"] = ctx["requestId"]
        payload["logging.googleapis.com/trace"] = ctx["gcpTrace"]
    payload.update(fields)
    stream = sys.stderr if level in ("ERROR", "WARNING") else sys.stdout
    print(json.dumps(payload, default=str), file=stream, flush=True)
    return payload


@app.middleware("http")
async def trace_middleware(request: Request, call_next):
    ctx = parse_trace_context(request.headers)
    token = _TRACE_CTX.set(ctx)
    start = time.perf_counter()
    try:
        response = await call_next(request)
        duration_ms = max(0, round((time.perf_counter() - start) * 1000))
        response.headers["X-Request-Id"] = ctx["requestId"]
        response.headers["traceparent"] = ctx["traceparent"]
        severity = "ERROR" if response.status_code >= 500 else ("WARNING" if response.status_code >= 400 else "INFO")
        log_json(
            severity,
            "http_request",
            method=request.method,
            path=request.url.path,
            status=response.status_code,
            durationMs=duration_ms,
        )
        return response
    except Exception as exc:
        duration_ms = max(0, round((time.perf_counter() - start) * 1000))
        log_json(
            "ERROR",
            "http_request_error",
            method=request.method,
            path=request.url.path,
            status=500,
            durationMs=duration_ms,
            errorType=type(exc).__name__,
            errorMessage=str(exc)[:512],
        )
        raise
    finally:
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
    heroName: Optional[str] = Field(None, description="The child's real name (e.g. Leo).")
    childName: Optional[str] = Field(None, description="Alias for heroName.")
    householdId: Optional[str] = Field(None, description="Firestore household doc ID.")
    petId: Optional[str] = Field("rex", description="Active pet ID for voice selection.")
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


class ParentReportRequest(BaseModel):
    childName: str = "The Little Heroes Household"
    weekLabel: str = "This Week"
    metricsSummary: dict[str, Any] = Field(default_factory=dict)


class ProactiveCheckinRequest(BaseModel):
    triggerType: str = Field("bedtime_checkin", description="'bedtime_checkin' | 'morning_streak' | 'weekly_recap'")
    heroName: str = "Little Hero"
    streak: int = 1
    brushedEveningToday: bool = False
    brushedMorningToday: bool = False
    completedQuestsCount: int = 0
    bossesDefeatedCount: int = 0


# ── Global Exception Handlers ────────────────────────────────────────────────

@app.exception_handler(AgentUnavailableError)
async def agent_unavailable_handler(request: Request, exc: AgentUnavailableError):
    logger.error(json.dumps({
        "level": "error",
        "event": "agent_unavailable",
        "method": request.method,
        "path": request.url.path,
        "error": str(exc)[:300],
    }))
    return JSONResponse(
        status_code=503,
        content={"detail": f"AI agent service unavailable: {str(exc)[:200]}"},
    )


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    traceback.print_exc()
    logger.error(json.dumps({
        "level": "error",
        "event": "unhandled_exception",
        "method": request.method,
        "path": request.url.path,
        "error": str(exc)[:300],
    }))
    return JSONResponse(
        status_code=500,
        content={"error": "Internal server error", "detail": "An unexpected error occurred."},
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


@app.get("/ready")
@app.get("/api/rex/ready")
async def ready():
    gemini_ok = bool(os.environ.get("GEMINI_API_KEY", "").strip()) or (
        os.environ.get("USE_VERTEX", "false").lower() in ("true", "1")
    )
    checks: dict[str, Any] = {
        "gemini": {"ok": gemini_ok} if gemini_ok else {"ok": False, "error": "Gemini credentials not configured"},
    }

    try:
        await asyncio.wait_for(asyncio.to_thread(_check_firestore_sync), timeout=READINESS_TIMEOUT_SECONDS)
        checks["firestore"] = {"ok": True}
    except asyncio.TimeoutError:
        checks["firestore"] = {"ok": False, "error": "timeout"}
    except Exception as exc:
        checks["firestore"] = {"ok": False, "error": str(exc)[:200]}

    all_ok = all(item.get("ok") is True for item in checks.values())
    payload = {
        "status": "ok" if all_ok else "degraded",
        "service": "little-heroes-rex-agy",
        "checks": checks,
    }
    return JSONResponse(status_code=200 if all_ok else 503, content=payload)


@app.post("/api/rex/chat", response_model=RexChatResponse)
async def rex_chat(req: RexChatRequest):
    """Primary child-companion conversation with persistent memory per hero."""
    hero_id = req.heroId or req.childId or req.hero_id or req.child_id or "hero_guest"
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
            household_id=req.householdId,
            app_state=app_state,
        )
        if result.parent_note and ("error" in result.parent_note.lower() or "402" in result.parent_note):
            raise HTTPException(
                status_code=503,
                detail=f"Rex companion service unavailable: {result.parent_note[:200]}",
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
            heroId=hero_id,
            errorType=type(exc).__name__,
            errorMessage=str(exc)[:512],
            traceback=traceback.format_exc()[-1024:],
        )
        raise HTTPException(
            status_code=503,
            detail=f"Rex companion service unavailable: {str(exc)[:200]}",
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
):
    """Multimodal audio endpoint: streams child's voice directly to Google Antigravity Rex agent."""
    hero_id = heroId or childId or "hero_guest"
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

    audio_bytes = await audio.read()
    mime_type = audio.content_type or "audio/webm"

    try:
        result = await chat_with_rex_audio(
            audio_bytes=audio_bytes,
            mime_type=mime_type,
            hero_id=hero_id,
            household_id=householdId,
            app_state=parsed_app_state,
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
            heroId=hero_id,
            mimeType=mime_type,
            errorType=type(exc).__name__,
            errorMessage=str(exc)[:512],
            traceback=traceback.format_exc()[-1024:],
        )
        raise HTTPException(
            status_code=503,
            detail=f"Rex audio service unavailable: {str(exc)[:200]}",
        )


@app.post("/api/rex/battle-coach", response_model=BattleCoachResponse)
async def battle_coach(req: BattleCoachRequest):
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
async def quest_guide(req: QuestGuideRequest):
    """Navigates the child across the World Adventure Map and Path of Valor waypoints."""
    return await get_quest_guidance(
        hero_name=req.heroName,
        level=req.level,
        completed_waypoints=req.completedWaypoints,
        current_waypoint_id=req.currentWaypointId,
    )


@app.post("/api/rex/bedtime-story", response_model=BedtimeChapterResponse)
async def bedtime_story(req: BedtimeStoryRequest):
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
async def parent_report(req: ParentReportRequest):
    """Synthesizes a 4-Pillar Developmental Growth Report for the family."""
    return await generate_developmental_report(
        child_name=req.childName,
        week_label=req.weekLabel,
        metrics_summary=req.metricsSummary,
    )


@app.post("/api/rex/proactive", response_model=ProactiveTriggerResult)
async def proactive_checkin(req: ProactiveCheckinRequest):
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
    uvicorn.run("main:app", host="0.0.0.0", port=port, reload=is_dev)
