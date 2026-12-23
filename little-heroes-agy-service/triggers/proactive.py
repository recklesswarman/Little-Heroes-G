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
import os
from pathlib import Path
from typing import Any, Optional
from pydantic import BaseModel, Field

from google.antigravity import Agent, LocalAgentConfig, types
from schemas import RexAgentResponse

try:
    from agents.telemetry import (
        is_budget_stop_reason,
        log_agy_usage,
        start_timer,
    )
except Exception:  # pragma: no cover - standalone import without agents package deps
    _telemetry_path = Path(__file__).resolve().parent.parent / "agents" / "telemetry.py"
    _telemetry_spec = importlib.util.spec_from_file_location(
        "_proactive_telemetry", _telemetry_path
    )
    if _telemetry_spec is None or _telemetry_spec.loader is None:
        raise
    _telemetry_mod = importlib.util.module_from_spec(_telemetry_spec)
    _telemetry_spec.loader.exec_module(_telemetry_mod)
    is_budget_stop_reason = _telemetry_mod.is_budget_stop_reason
    log_agy_usage = _telemetry_mod.log_agy_usage
    start_timer = _telemetry_mod.start_timer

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
        config = LocalAgentConfig(
            model=model_name,
            system_instructions=PROACTIVE_SYSTEM_PROMPT,
            response_schema=RexAgentResponse,
            budget_config=types.BudgetConfig(max_model_calls=2, max_output_tokens=300),
            **auth_kwargs,
        )
        prompt = f"Bedtime check-in for {hero_name}. Evening teeth not brushed yet. Give a loving 1-sentence prompt to do the Sugar Fortress night battle before cozy bedtime!"
        feature_name = "proactive_bedtime_checkin_agy"
        fallback_reason = "empty_structured_output"
        elapsed = start_timer()
        usage_logged = False
        resp: Any = None
        try:
            async with Agent(config) as agent:
                resp = await agent.chat(prompt)
                latency_ms = elapsed()
                budget_exceeded = is_budget_stop_reason(
                    getattr(resp, "stop_reason", None)
                )
                data = await resp.structured_output() if not budget_exceeded else None
                if data and not budget_exceeded:
                    res = RexAgentResponse(**data)
                    res.suggested_action = "launch:battle"
                    log_agy_usage(
                        resp,
                        feature=feature_name,
                        model_name=model_name,
                        latency_ms=latency_ms,
                        budget_exceeded=False,
                        fallback_used=False,
                        outcome="ok",
                    )
                    usage_logged = True
                    return ProactiveTriggerResult(
                        should_notify=True, trigger_type=trigger_type, rex_message=res
                    )
                fallback_reason = (
                    "budget_exceeded" if budget_exceeded else "empty_structured_output"
                )
                log_agy_usage(
                    resp,
                    feature=feature_name,
                    model_name=model_name,
                    latency_ms=latency_ms,
                    budget_exceeded=budget_exceeded,
                    fallback_used=True,
                    outcome=fallback_reason,
                )
                usage_logged = True
                logger.warning(
                    "Proactive trigger returned empty structured output; using fallback (trigger_type=%s, model_name=%s)",
                    trigger_type,
                    model_name,
                    extra={
                        "event": "proactive_trigger_fallback",
                        "reason": fallback_reason,
                        "trigger_type": trigger_type,
                        "model_name": model_name,
                    },
                )
        except Exception as exc:
            fallback_reason = f"exception:{type(exc).__name__}"
            if not usage_logged:
                log_agy_usage(
                    resp,
                    feature=feature_name,
                    model_name=model_name,
                    latency_ms=elapsed(),
                    budget_exceeded=False,
                    fallback_used=True,
                    outcome="error",
                    error_code=type(exc).__name__,
                )
            logger.warning(
                "Proactive trigger AI generation failed; using fallback (trigger_type=%s, model_name=%s)",
                trigger_type,
                model_name,
                exc_info=True,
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
            rex_message=RexAgentResponse(
                reply=f"Rawr! Time for our evening brush battle, {hero_name}! Let's protect our pearly whites before bedtime! 🪥🌙",
                emotion="curious",
                voice_tone="energetic",
                suggested_action="launch:battle",
            ),
            degraded=True,
            fallback_reason=fallback_reason,
        )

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
        feature_name = "proactive_morning_streak_agy"
        fallback_reason = "empty_structured_output"
        elapsed = start_timer()
        usage_logged = False
        resp = None
        try:
            async with Agent(config) as agent:
                resp = await agent.chat(prompt)
                latency_ms = elapsed()
                budget_exceeded = is_budget_stop_reason(
                    getattr(resp, "stop_reason", None)
                )
                data = await resp.structured_output() if not budget_exceeded else None
                if data and not budget_exceeded:
                    res = RexAgentResponse(**data)
                    res.suggested_action = "navigate:quest_map"
                    log_agy_usage(
                        resp,
                        feature=feature_name,
                        model_name=model_name,
                        latency_ms=latency_ms,
                        budget_exceeded=False,
                        fallback_used=False,
                        outcome="ok",
                    )
                    usage_logged = True
                    return ProactiveTriggerResult(
                        should_notify=True, trigger_type=trigger_type, rex_message=res
                    )
                fallback_reason = (
                    "budget_exceeded" if budget_exceeded else "empty_structured_output"
                )
                log_agy_usage(
                    resp,
                    feature=feature_name,
                    model_name=model_name,
                    latency_ms=latency_ms,
                    budget_exceeded=budget_exceeded,
                    fallback_used=True,
                    outcome=fallback_reason,
                )
                usage_logged = True
                logger.warning(
                    "Proactive trigger returned empty structured output; using fallback (trigger_type=%s, model_name=%s)",
                    trigger_type,
                    model_name,
                    extra={
                        "event": "proactive_trigger_fallback",
                        "reason": fallback_reason,
                        "trigger_type": trigger_type,
                        "model_name": model_name,
                    },
                )
        except Exception as exc:
            fallback_reason = f"exception:{type(exc).__name__}"
            if not usage_logged:
                log_agy_usage(
                    resp,
                    feature=feature_name,
                    model_name=model_name,
                    latency_ms=elapsed(),
                    budget_exceeded=False,
                    fallback_used=True,
                    outcome="error",
                    error_code=type(exc).__name__,
                )
            logger.warning(
                "Proactive trigger AI generation failed; using fallback (trigger_type=%s, model_name=%s)",
                trigger_type,
                model_name,
                exc_info=True,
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
            rex_message=RexAgentResponse(
                reply=f"Good morning Little Hero! You're on an awesome {streak}-day streak! Let's conquer today's adventure! 🦖☀️",
                emotion="excited",
                voice_tone="energetic",
                suggested_action="navigate:quest_map",
            ),
            degraded=True,
            fallback_reason=fallback_reason,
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
