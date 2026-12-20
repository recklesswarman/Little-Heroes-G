"""
agents/parent_intelligence.py
─────────────────────────────
Parent Intelligence Agent — synthesizes holistic 4-Pillar Developmental Growth Reports.

Analyzes multi-day task logs, hygiene battles, learning game scores, dance party routines,
and pet companion interactions to produce:
  • Executive Summary for parents
  • 4-Pillar Mastery Assessments:
      1. Daily Routine Mastery & Independence
      2. Cognitive Focus & Learning Agility
      3. Hygiene Defense & Physical Health
      4. Emotional Resilience & Companion Empathy
  • Standout Strengths & Recommended Micro-Challenges for next week
  • Milestone Badges unlocked
"""

from __future__ import annotations

import json
import logging
import os
import re

from typing import Any, Optional
from pydantic import BaseModel, Field

from agents.telemetry import is_budget_stop_reason, log_agy_usage, start_timer

from google.antigravity import Agent, LocalAgentConfig, types
from schemas import AgentUnavailableError

logger = logging.getLogger("little_heroes_agy.parent_intelligence")

_FOCUS_HABIT_SLUG_RE = re.compile(r"^[a-z_]{2,32}$")
_INTEREST_CLEAN_RE = re.compile(r"[^A-Za-z0-9 &'-]")
_ALLOWED_READING_LEVELS = {"pre_reader", "early", "independent"}
_ALLOWED_DIFFICULTIES = {"easy", "medium", "hard"}


def _safe_int(value: Any, default: int = 0) -> int:
    try:
        n = int(float(value))
        return max(0, n)
    except (TypeError, ValueError):
        return default


def _sanitize_text(value: Any, max_len: int = 40) -> str:
    if not isinstance(value, str):
        return ""
    cleaned = re.sub(r"[\x00-\x1f\x7f]+", " ", value)
    cleaned = _INTEREST_CLEAN_RE.sub("", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned[:max_len].strip()


def _sanitize_interests(items: Any) -> list[str]:
    if not isinstance(items, list):
        return []
    seen: set[str] = set()
    out: list[str] = []
    for item in items:
        clean = _sanitize_text(item, 24)
        if not clean:
            continue
        key = clean.lower()
        if key in seen:
            continue
        seen.add(key)
        out.append(clean)
        if len(out) >= 8:
            break
    return out


def _sanitize_focus_habits(items: Any) -> list[str]:
    if not isinstance(items, list):
        return []
    seen: set[str] = set()
    out: list[str] = []
    for item in items:
        if not isinstance(item, str):
            continue
        slug = item.strip().lower()
        if not _FOCUS_HABIT_SLUG_RE.match(slug) or slug in seen:
            continue
        seen.add(slug)
        out.append(slug)
        if len(out) >= 6:
            break
    return out


def _sanitize_heroes(heroes: Optional[list[dict[str, Any]]]) -> list[dict[str, Any]]:
    if not isinstance(heroes, list):
        return []
    sanitized: list[dict[str, Any]] = []
    for raw in heroes[:10]:
        if not isinstance(raw, dict):
            continue
        reading_level = str(raw.get("readingLevel") or "early").strip().lower()
        if reading_level not in _ALLOWED_READING_LEVELS:
            reading_level = "early"
        difficulty = (
            str(raw.get("gameDifficulty") or raw.get("difficulty") or "medium")
            .strip()
            .lower()
        )
        if difficulty not in _ALLOWED_DIFFICULTIES:
            difficulty = "medium"
        sanitized.append(
            {
                "name": _sanitize_text(raw.get("name"), 40) or "Little Hero",
                "level": max(1, _safe_int(raw.get("level"), 1)),
                "points": _safe_int(raw.get("points"), 0),
                "coins": _safe_int(raw.get("coins"), 0),
                "streak": _safe_int(raw.get("streak"), 0),
                "gameDifficulty": difficulty,
                "readingLevel": reading_level,
                "interests": _sanitize_interests(raw.get("interests")),
                "focusHabits": _sanitize_focus_habits(raw.get("focusHabits")),
            }
        )
    return sanitized


def _sanitize_metrics_summary(
    metrics_summary: Optional[dict[str, Any]],
) -> dict[str, Any]:
    raw = metrics_summary if isinstance(metrics_summary, dict) else {}
    subjects_raw = raw.get("uniqueSubjects")
    unique_subjects: list[str] = []
    if isinstance(subjects_raw, list):
        seen: set[str] = set()
        for subj in subjects_raw:
            clean = _sanitize_text(subj, 32)
            if clean and clean.lower() not in seen:
                seen.add(clean.lower())
                unique_subjects.append(clean)
            if len(unique_subjects) >= 12:
                break

    return {
        "totalChores": _safe_int(raw.get("totalChores"), 0),
        "approvedChores": _safe_int(raw.get("approvedChores"), 0),
        "activeDays": _safe_int(raw.get("activeDays"), 0),
        "readingSessions": _safe_int(raw.get("readingSessions"), 0),
        "brushSessions": _safe_int(raw.get("brushSessions"), 0),
        "morningRoutines": _safe_int(raw.get("morningRoutines"), 0),
        "hygieneBattles": _safe_int(raw.get("hygieneBattles"), 0),
        "totalGames": _safe_int(raw.get("totalGames"), 0),
        "totalGameStars": _safe_int(raw.get("totalGameStars"), 0),
        "uniqueSubjects": unique_subjects,
        "totalMovementMinutes": _safe_int(raw.get("totalMovementMinutes"), 0),
        "totalMovementSessions": _safe_int(raw.get("totalMovementSessions"), 0),
        "feverBursts": _safe_int(raw.get("feverBursts"), 0),
        "totalExpeditions": _safe_int(raw.get("totalExpeditions"), 0),
        "bedtimeStories": _safe_int(raw.get("bedtimeStories"), 0),
        "pictureBooksOpened": _safe_int(raw.get("pictureBooksOpened"), 0),
        "arcadeSessions": _safe_int(raw.get("arcadeSessions"), 0),
        "pointsEarned": _safe_int(raw.get("pointsEarned"), 0),
        "streak": _safe_int(raw.get("streak"), 0),
        "pendingChores": _safe_int(raw.get("pendingChores"), 0),
        "petJoy": _safe_int(raw.get("petJoy"), 0),
        "petHygiene": _safe_int(raw.get("petHygiene"), 0),
    }


class PillarScore(BaseModel):
    title: str
    score: int = Field(ge=0, le=100, description="Mastery score 0-100")
    status: str = Field(description="'Thriving' | 'Developing' | 'Needs Focus'")
    key_achievement: str
    actionable_tip: str


class DevelopmentalReportResponse(BaseModel):
    child_or_household_name: str
    week_label: str
    executive_summary: str = Field(
        description="Warm, affirming 2-3 sentence overview for parents highlighting growth."
    )
    routine_mastery_pillar: PillarScore
    cognitive_pillar: PillarScore
    hygiene_pillar: PillarScore
    emotional_pillar: PillarScore
    standout_milestone: str
    coach_recommendation_for_next_week: str
    habit_focus_areas: list[str] = Field(
        default_factory=list,
        description="1-3 gentle focus habit slugs or labels for next week (e.g. 'brushing_teeth', 'bedtime_rest').",
    )
    recommended_reward: str = Field(
        default="",
        description="A fun, non-screen real-life family reward or bonding activity tailored to the child's interests.",
    )


PARENT_INTELLIGENCE_PROMPT = """\
You are the Parent Intelligence & Child Development specialist for Little Heroes Adventures.
You review children's activity metrics across four foundational pillars of early childhood growth:
1. Daily Routine Mastery & Independence (chores, bedtime/morning routines, task completion)
2. Cognitive Focus & Learning Agility (adventure learning games, phonics, math mountain, picture books, Starlight Arcade)
3. Hygiene Defense & Physical Health (toothbrush battles, cadence, gross motor dance sessions, fever bursts)
4. Emotional Resilience & Companion Empathy (pet feeding, bath time, expeditions, bedtime stories, gentle morals)

Voice & Tone:
- Professional, uplifting, constructive, and deeply encouraging to parents.
- Tailor coaching notes, habit_focus_areas, and recommended_reward to each child's saved interests, reading level, focus habits, and game difficulty when provided.
- Ground every summary strictly in the provided 7-day metrics (never invent completed activities when counts are zero).
- Focus on effort and consistency over perfection.
- Provide specific, actionable parenting tips for the upcoming week.
"""


async def generate_developmental_report(
    child_name: str,
    week_label: str,
    metrics_summary: dict[str, Any],
    heroes: Optional[list[dict[str, Any]]] = None,
) -> DevelopmentalReportResponse:
    """Synthesizes a 4-pillar developmental report via AGY."""
    use_vertex = os.environ.get("USE_VERTEX", "false").lower() in (
        "true",
        "1",
    ) or not os.environ.get("GEMINI_API_KEY")
    model_name = os.environ.get(
        "GEMINI_MODEL",
        "gemini-2.5-flash" if use_vertex else "gemini-3.8-flash",
    )
    auth_kwargs = (
        {
            "vertex": True,
            "project": os.environ.get(
                "GOOGLE_CLOUD_PROJECT",
                os.environ.get("PROJECT_ID", "little-heroes-quest-8842"),
            ),
            "location": os.environ.get("GOOGLE_CLOUD_LOCATION", "us-central1"),
        }
        if use_vertex
        else {"api_key": os.environ.get("GEMINI_API_KEY")}
    )

    config = LocalAgentConfig(
        model=model_name,
        system_instructions=PARENT_INTELLIGENCE_PROMPT,
        response_schema=DevelopmentalReportResponse,
        budget_config=types.BudgetConfig(
            max_model_calls=3,
            max_input_tokens=15_000,
            max_output_tokens=2_000,
            max_total_tokens=18_000,
        ),
        **auth_kwargs,
    )

    safe_metrics = _sanitize_metrics_summary(metrics_summary)
    safe_heroes = _sanitize_heroes(heroes)
    heroes_section = (
        f"\nChild Personalization Profiles:\n{json.dumps(safe_heroes, indent=2)}\n"
        if safe_heroes
        else ""
    )

    prompt = f"""
Household/Child: {_sanitize_text(child_name, 60) or "The Little Heroes Household"}
Week: {_sanitize_text(week_label, 40) or "This Week"}
{heroes_section}
7-Day Activity Metrics:
{json.dumps(safe_metrics, indent=2)}

Please synthesize the 4-Pillar Developmental Growth Report for this family, including habit_focus_areas and a non-screen recommended_reward.
"""

    elapsed = start_timer()
    usage_logged = False
    try:
        async with Agent(config) as agent:
            resp = await agent.chat(prompt)
            latency_ms = elapsed()
            budget_exceeded = is_budget_stop_reason(getattr(resp, "stop_reason", None))
            data = await resp.structured_output() if not budget_exceeded else None
            if data and not budget_exceeded:
                log_agy_usage(
                    resp,
                    feature="parent_intelligence_agy",
                    model_name=model_name,
                    latency_ms=latency_ms,
                    budget_exceeded=False,
                    fallback_used=False,
                    outcome="ok",
                    target_logger=logger,
                )
                usage_logged = True
                return DevelopmentalReportResponse(**data)
            log_agy_usage(
                resp,
                feature="parent_intelligence_agy",
                model_name=model_name,
                latency_ms=latency_ms,
                budget_exceeded=budget_exceeded,
                fallback_used=True,
                outcome="budget_exceeded"
                if budget_exceeded
                else "empty_structured_output",
                target_logger=logger,
            )
            usage_logged = True
            raise RuntimeError(
                "ParentIntelligence agent exceeded token budget"
                if budget_exceeded
                else "ParentIntelligence agent returned empty structured output"
            )
    except AgentUnavailableError:
        raise
    except Exception as exc:
        if not usage_logged:
            log_agy_usage(
                None,
                feature="parent_intelligence_agy",
                model_name=model_name,
                latency_ms=elapsed(),
                budget_exceeded=False,
                fallback_used=True,
                outcome="error",
                error_code=type(exc).__name__,
                target_logger=logger,
            )
        logger.warning(
            "ParentIntelligence agent unavailable",
            extra={"event": "parent_intelligence_unavailable", "error": str(exc)[:300]},
        )
        raise AgentUnavailableError(
            f"ParentIntelligence agent unavailable: {exc}"
        ) from exc
