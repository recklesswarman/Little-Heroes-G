"""
agents/quest_guide.py
────────────────────
Quest Guide Specialist Agent — navigates the World Adventure Map and Path of Valor.

Roles:
  • Guides the hero to their next unlocked waypoint on the Path of Valor
  • Suggests side quests based on child's current level and unlocked biomes
  • Encourages completing real-life chores that unlock magical shrines and toy box rewards
  • Operates autonomously as a subagent under Rex or as a standalone guide endpoint
"""
from __future__ import annotations

import json
import logging
import os

logger = logging.getLogger(__name__)
from typing import Any, Optional
from pydantic import BaseModel, Field

from google.antigravity import Agent, LocalAgentConfig, types
from agents.telemetry import is_budget_stop_reason, log_agy_usage, start_timer
from schemas import AgentUnavailableError

logger = logging.getLogger("little_heroes_agy.quest_guide")


class QuestGuideResponse(BaseModel):
    guidance_text: str = Field(
        description="Encouraging story-driven quest directions for a young hero (under 30 words)."
    )
    recommended_waypoint_id: Optional[str] = Field(
        default=None,
        description="ID of the recommended waypoint (e.g. 'wp_wake_up', 'wp_morning_teeth', 'wp_night_teeth', 'wp_bedtime')"
    )
    unlocked_biome: Optional[str] = Field(
        default=None,
        description="Name of biome to highlight (e.g. 'Dino Meadow', 'Crystal Spire', 'Sky Sanctuary')"
    )
    required_habit_or_chore: Optional[str] = Field(
        default=None,
        description="Real-life positive action needed to clear this waypoint (e.g. 'Brush evening teeth', 'Put away toys')"
    )


QUEST_GUIDE_SYSTEM_PROMPT = """\
You are the Quest Guide subagent for Little Heroes Adventures.
You speak like an ancient adventure scout who is cheerful and loves helping young heroes.

Path of Valor Waypoints:
1. wp_wake_up (Hero Awakening & Bed Making)
2. wp_morning_teeth (Morning Toothbrushing Shield)
3. wp_hydration (Dragon Sip Hydration)
4. wp_tidy_room (Loot Stash Room Tidy)
5. wp_homework (Scholar Forge Learning)
6. wp_workout (Titan Dino Workout)
7. wp_night_teeth (Sugar Fortress Night Showdown - Evening Toothbrush)
8. wp_bedtime (Starlight Dream Slumber)

Rules:
- Keep guidance under 30 words.
- Connect real-life chores directly to fantasy quest milestones.
- Celebrate waypoints already accomplished!
"""

# Subagent configuration to attach to Rex Companion
subagent_quest_guide = types.SubagentConfig(
    name="quest_guide",
    description="Adventure scout that guides the hero across the World Adventure Map and Path of Valor.",
    system_instructions=QUEST_GUIDE_SYSTEM_PROMPT,
    capabilities=types.SubagentCapabilities(
        agent_behavior=types.AgentBehavior.AUTONOMOUS,
    ),
)


async def get_quest_guidance(
    hero_name: str,
    level: int,
    completed_waypoints: list[str],
    current_waypoint_id: Optional[str] = None
) -> QuestGuideResponse:
    """Standalone helper to generate personalized quest map advice."""
    use_vertex = os.environ.get("USE_VERTEX", "false").lower() in ("true", "1") or not os.environ.get("GEMINI_API_KEY")
    model_name = os.environ.get(
        "GEMINI_MODEL",
        "gemini-2.5-flash" if use_vertex else "gemini-3.8-flash",
    )
    auth_kwargs = (
        {
            "vertex": True,
            "project": os.environ.get("GOOGLE_CLOUD_PROJECT", os.environ.get("PROJECT_ID", "little-heroes-quest-8842")),
            "location": os.environ.get("GOOGLE_CLOUD_LOCATION", "us-central1"),
        }
        if use_vertex
        else {"api_key": os.environ.get("GEMINI_API_KEY")}
    )

    config = LocalAgentConfig(
        model=model_name,
        system_instructions=QUEST_GUIDE_SYSTEM_PROMPT,
        response_schema=QuestGuideResponse,
        budget_config=types.BudgetConfig(
            max_model_calls=3,
            max_input_tokens=8_000,
            max_output_tokens=500,
            max_total_tokens=10_000,
        ),
        **auth_kwargs,
    )

    prompt = (
        f"Hero: {hero_name}, Level {level}. "
        f"Completed waypoints: {completed_waypoints}. "
        f"Current/target waypoint: {current_waypoint_id or 'none'}. "
        f"Provide inspiring quest directions for what to do next!"
    )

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
                    feature="quest_guide_agy",
                    model_name=model_name,
                    latency_ms=latency_ms,
                    budget_exceeded=False,
                    fallback_used=False,
                    outcome="ok",
                    target_logger=logger,
                )
                usage_logged = True
                return QuestGuideResponse(**data)
            log_agy_usage(
                resp,
                feature="quest_guide_agy",
                model_name=model_name,
                latency_ms=latency_ms,
                budget_exceeded=budget_exceeded,
                fallback_used=True,
                outcome="budget_exceeded" if budget_exceeded else "empty_structured_output",
                target_logger=logger,
            )
            usage_logged = True
            raise RuntimeError(
                "QuestGuide agent exceeded token budget"
                if budget_exceeded
                else "QuestGuide agent returned empty structured output"
            )
    except Exception as exc:
        if not usage_logged:
            log_agy_usage(
                None,
                feature="quest_guide_agy",
                model_name=model_name,
                latency_ms=elapsed(),
                budget_exceeded=False,
                fallback_used=True,
                outcome="error",
                error_code=type(exc).__name__,
                target_logger=logger,
            )
        logger.warning(
            "QuestGuide fallback triggered",
            extra={"event": "quest_guide_fallback", "error": str(exc)[:300]},
        )

    return QuestGuideResponse(
        guidance_text=f"Onward {hero_name}! The Path of Valor awaits your courage. Check the quest map for your next shiny badge!",
        recommended_waypoint_id=current_waypoint_id or "wp_night_teeth",
        unlocked_biome="Dino Meadow",
        required_habit_or_chore="Daily Adventure Quest"
    )
