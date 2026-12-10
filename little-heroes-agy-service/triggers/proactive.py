"""
triggers/proactive.py
─────────────────────
Proactive Trigger Agent for Little Heroes Adventures.

Executes autonomous time-based and event-based checks:
  1. Bedtime Check-In: Reminds the child to brush if evening brushing hasn't occurred by curfew.
  2. Morning Streak Reminder: Greets the child with their active streak and encourages a morning win.
  3. Weekly Adventure Recap: Generates a story summary of the week's accomplishments every Sunday.

Called by:
  • Periodic Cloud Scheduler jobs hitting /api/rex/proactive
  • App foreground check on client launch
"""
from __future__ import annotations

import os
import json
import logging
from typing import Any, Optional
from pydantic import BaseModel, Field

from google.antigravity import Agent, LocalAgentConfig, types
from schemas import AgentUnavailableError, RexAgentResponse

logger = logging.getLogger("little_heroes_agy.proactive")


class ProactiveTriggerResult(BaseModel):
    should_notify: bool = Field(description="Whether a notification/dialog should be presented.")
    trigger_type: str = Field(description="'bedtime_checkin' | 'morning_streak' | 'weekly_recap'")
    rex_message: RexAgentResponse = Field(description="Structured Rex message to deliver.")


PROACTIVE_SYSTEM_PROMPT = """\
You are Rex the Dino in Proactive Companion Mode for Little Heroes Adventures.
You generate gentle, uplifting, and toddler-friendly check-in messages.
Never sound scolding or guilt-inducing. Always sound excited and loving! 🦖✨

- For Bedtime Check-In: Remind them that bedtime brushing protects their teeth against the Sugar Bandit King, keeping their warrior teeth shiny for tomorrow's quests.
- For Morning Streak: Celebrate their active streak and encourage them to power up with their morning routine!
- For Weekly Recap: Celebrate all the quests, pet care, and dance sessions they achieved this week.
"""


async def evaluate_proactive_trigger(
    trigger_type: str,
    hero_name: str,
    streak: int,
    brushed_evening_today: bool,
    brushed_morning_today: bool,
    completed_quests_count: int = 0,
    bosses_defeated_count: int = 0
) -> ProactiveTriggerResult:
    """Evaluates whether to trigger a proactive nudge and generates the Rex response."""
    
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

    # ── Bedtime Check-in ─────────────────────────────────────────────
    if trigger_type == "bedtime_checkin":
        if brushed_evening_today:
            # Already brushed — no nudge needed!
            return ProactiveTriggerResult(
                should_notify=False,
                trigger_type=trigger_type,
                rex_message=RexAgentResponse(
                    reply=f"Sleep tight, {hero_name}! Your teeth are gleaming bright! 🌙⭐",
                    emotion="sleepy",
                    voice_tone="whisper"
                )
            )

        # Evening brush pending
        config = LocalAgentConfig(
            model=model_name,
            system_instructions=PROACTIVE_SYSTEM_PROMPT,
            response_schema=RexAgentResponse,
            budget_config=types.BudgetConfig(max_model_calls=2, max_output_tokens=300),
            **auth_kwargs,
        )
        prompt = f"Bedtime check-in for {hero_name}. Evening teeth not brushed yet. Give a loving 1-sentence prompt to do the Sugar Fortress night battle before cozy bedtime!"
        try:
            async with Agent(config) as agent:
                resp = await agent.chat(prompt)
                data = await resp.structured_output()
                if data:
                    res = RexAgentResponse(**data)
                    res.suggested_action = "launch:battle"
                    return ProactiveTriggerResult(should_notify=True, trigger_type=trigger_type, rex_message=res)
                raise RuntimeError("Proactive bedtime_checkin agent returned empty structured output")
        except Exception as exc:
            logger.error(json.dumps({
                "level": "error",
                "component": "proactive",
                "trigger_type": trigger_type,
                "error": str(exc)[:300],
            }))
            raise AgentUnavailableError(f"Proactive bedtime_checkin failed: {exc}") from exc

    # ── Morning Streak ───────────────────────────────────────────────
    elif trigger_type == "morning_streak":
        config = LocalAgentConfig(
            model=model_name,
            system_instructions=PROACTIVE_SYSTEM_PROMPT,
            response_schema=RexAgentResponse,
            budget_config=types.BudgetConfig(max_model_calls=2, max_output_tokens=300),
            **auth_kwargs,
        )
        prompt = f"Morning greeting for {hero_name}. Current streak is {streak} days! Encourage them to start the day strong with their morning routine!"
        try:
            async with Agent(config) as agent:
                resp = await agent.chat(prompt)
                data = await resp.structured_output()
                if data:
                    res = RexAgentResponse(**data)
                    res.suggested_action = "navigate:quest_map"
                    return ProactiveTriggerResult(should_notify=True, trigger_type=trigger_type, rex_message=res)
                raise RuntimeError("Proactive morning_streak agent returned empty structured output")
        except Exception as exc:
            logger.error(json.dumps({
                "level": "error",
                "component": "proactive",
                "trigger_type": trigger_type,
                "error": str(exc)[:300],
            }))
            raise AgentUnavailableError(f"Proactive morning_streak failed: {exc}") from exc

    # ── Weekly Recap ─────────────────────────────────────────────────
    else:
        return ProactiveTriggerResult(
            should_notify=True,
            trigger_type="weekly_recap",
            rex_message=RexAgentResponse(
                reply=f"What an epic week, {hero_name}! You completed {completed_quests_count} quests and protected the kingdom! Rex is so proud of you! 🏆✨",
                emotion="proud",
                voice_tone="energetic",
                suggested_action="navigate:hero_hq"
            )
        )
