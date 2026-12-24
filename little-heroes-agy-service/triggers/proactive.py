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

import importlib.util
import logging
from pathlib import Path
import sys
from typing import Any, Optional
from pydantic import BaseModel, Field

from google.antigravity import Agent, LocalAgentConfig, types
from gemini_config import resolve_gemini_config
from schemas import RexAgentResponse

try:
    from agents.structured_runner import run_structured_agent
except Exception:  # pragma: no cover - standalone import without agents package deps
    _runner_spec = importlib.util.spec_from_file_location(
        "_proactive_structured_runner",
        Path(__file__).resolve().parent.parent / "agents" / "structured_runner.py",
    )
    if _runner_spec is None or _runner_spec.loader is None:
        raise
    _runner_mod = importlib.util.module_from_spec(_runner_spec)
    sys.modules["_proactive_structured_runner"] = _runner_mod
    _runner_spec.loader.exec_module(_runner_mod)
    run_structured_agent = _runner_mod.run_structured_agent

logger = logging.getLogger(__name__)


class ProactiveTriggerResult(BaseModel):
    should_notify: bool = Field(
        description="Whether a notification/dialog should be presented."
    )
    trigger_type: str = Field(
        description="'bedtime_checkin' | 'morning_streak' | 'weekly_recap'"
    )
    rex_message: RexAgentResponse = Field(
        description="Structured Rex message to deliver."
    )
    degraded: bool = Field(
        default=False,
        description="Whether a static fallback message was used instead of AI output.",
    )
    fallback_reason: Optional[str] = Field(
        default=None, description="Short reason code when degraded is True."
    )


PROACTIVE_SYSTEM_PROMPT = """\
You are Rex the Dino in Proactive Companion Mode for Little Heroes Adventures.
You generate gentle, uplifting, and toddler-friendly check-in messages.
Never sound scolding or guilt-inducing. Always sound excited and loving! 🦖✨

- For Bedtime Check-In: Remind them that bedtime brushing protects their teeth against the Sugar Bandit King, keeping their warrior teeth shiny for tomorrow's quests.
- For Morning Streak: Celebrate their active streak and encourage them to power up with their morning routine!
- For Weekly Recap: Celebrate all the quests, pet care, and dance sessions they achieved this week.
"""


async def _run_proactive_message(
    *,
    trigger_type: str,
    prompt: str,
    feature_name: str,
    suggested_action: str,
    fallback_message: RexAgentResponse,
    model_name: str,
    auth_kwargs: dict[str, Any],
) -> ProactiveTriggerResult:
    """Execute a proactive structured-output agent turn with degraded fallback."""
    config = LocalAgentConfig(
        model=model_name,
        system_instructions=PROACTIVE_SYSTEM_PROMPT,
        response_schema=RexAgentResponse,
        budget_config=types.BudgetConfig(max_model_calls=2, max_output_tokens=300),
        **auth_kwargs,
    )
    result = await run_structured_agent(
        config,
        prompt,
        RexAgentResponse,
        feature=feature_name,
        model_name=model_name,
        target_logger=logger,
        agent_cls=Agent,
    )
    if result.output is not None:
        result.output.suggested_action = suggested_action
        return ProactiveTriggerResult(
            should_notify=True, trigger_type=trigger_type, rex_message=result.output
        )

    fallback_reason = result.fallback_reason or "empty_structured_output"
    warning_msg = (
        "Proactive trigger AI generation failed; using fallback (trigger_type=%s, model_name=%s)"
        if result.exception is not None
        else "Proactive trigger returned empty structured output; using fallback (trigger_type=%s, model_name=%s)"
    )
    logger.warning(
        warning_msg,
        trigger_type,
        model_name,
        exc_info=result.exception,
        extra={
            "event": "proactive_trigger_fallback",
            "reason": fallback_reason,
            "trigger_type": trigger_type,
            "model_name": model_name,
        },
    )

    return ProactiveTriggerResult(
        should_notify=True,
        trigger_type=trigger_type,
        rex_message=fallback_message,
        degraded=True,
        fallback_reason=fallback_reason,
    )


async def evaluate_proactive_trigger(
    trigger_type: str,
    hero_name: str,
    streak: int,
    brushed_evening_today: bool,
    brushed_morning_today: bool,
    completed_quests_count: int = 0,
    bosses_defeated_count: int = 0,
) -> ProactiveTriggerResult:
    """Evaluates whether to trigger a proactive nudge and generates the Rex response."""

    _, model_name, auth_kwargs = resolve_gemini_config()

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
                    voice_tone="whisper",
                ),
            )

        # Evening brush pending
        return await _run_proactive_message(
            trigger_type=trigger_type,
            prompt=f"Bedtime check-in for {hero_name}. Evening teeth not brushed yet. Give a loving 1-sentence prompt to do the Sugar Fortress night battle before cozy bedtime!",
            feature_name="proactive_bedtime_checkin_agy",
            suggested_action="launch:battle",
            fallback_message=RexAgentResponse(
                reply=f"Rawr! Time for our evening brush battle, {hero_name}! Let's protect our pearly whites before bedtime! 🪥🌙",
                emotion="curious",
                voice_tone="energetic",
                suggested_action="launch:battle",
            ),
            model_name=model_name,
            auth_kwargs=auth_kwargs,
        )

    # ── Morning Streak ───────────────────────────────────────────────
    elif trigger_type == "morning_streak":
        return await _run_proactive_message(
            trigger_type=trigger_type,
            prompt=f"Morning greeting for {hero_name}. Current streak is {streak} days! Encourage them to start the day strong with their morning routine!",
            feature_name="proactive_morning_streak_agy",
            suggested_action="navigate:quest_map",
            fallback_message=RexAgentResponse(
                reply=f"Good morning Little Hero! You're on an awesome {streak}-day streak! Let's conquer today's adventure! 🦖☀️",
                emotion="excited",
                voice_tone="energetic",
                suggested_action="navigate:quest_map",
            ),
            model_name=model_name,
            auth_kwargs=auth_kwargs,
        )

    # ── Weekly Recap ─────────────────────────────────────────────────
    else:
        return ProactiveTriggerResult(
            should_notify=True,
            trigger_type="weekly_recap",
            rex_message=RexAgentResponse(
                reply=f"What an epic week, {hero_name}! You completed {completed_quests_count} quests and protected the kingdom! Rex is so proud of you! 🏆✨",
                emotion="proud",
                voice_tone="energetic",
                suggested_action="navigate:hero_hq",
            ),
        )
