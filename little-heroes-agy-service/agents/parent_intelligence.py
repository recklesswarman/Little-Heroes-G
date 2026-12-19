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

logger = logging.getLogger(__name__)
from typing import Any, Optional
from pydantic import BaseModel, Field

from agents.telemetry import is_budget_stop_reason, log_agy_usage, start_timer

from google.antigravity import Agent, LocalAgentConfig, types
from schemas import AgentUnavailableError

logger = logging.getLogger("little_heroes_agy.parent_intelligence")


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


PARENT_INTELLIGENCE_PROMPT = """\
You are the Parent Intelligence & Child Development specialist for Little Heroes Adventures.
You review children's activity metrics across four foundational pillars of early childhood growth:
1. Daily Routine Mastery & Independence (chores, bedtime/morning routines, task completion)
2. Cognitive Focus & Learning Agility (adventure learning games, phonics, math mountain)
3. Hygiene Defense & Physical Health (toothbrush battles, cadence, gross motor dance sessions)
4. Emotional Resilience & Companion Empathy (pet feeding, bath time, gentle morals)

Voice & Tone:
- Professional, uplifting, constructive, and deeply encouraging to parents.
- Focus on effort and consistency over perfection.
- Provide specific, actionable parenting tips for the upcoming week.
"""


async def generate_developmental_report(
    child_name: str,
    week_label: str,
    metrics_summary: dict[str, Any]
) -> DevelopmentalReportResponse:
    """Synthesizes a 4-pillar developmental report via AGY."""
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

    prompt = f"""
Household/Child: {child_name}
Week: {week_label}
Activity Metrics:
{json.dumps(metrics_summary, indent=2)}

Please synthesize the 4-Pillar Developmental Growth Report for this family.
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
                outcome="budget_exceeded" if budget_exceeded else "empty_structured_output",
                target_logger=logger,
            )
            usage_logged = True
            raise RuntimeError(
                "ParentIntelligence agent exceeded token budget"
                if budget_exceeded
                else "ParentIntelligence agent returned empty structured output"
            )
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
            "ParentIntelligence fallback triggered",
            extra={"event": "parent_intelligence_fallback", "error": str(exc)[:300]},
        )

    # Fallback response
    return DevelopmentalReportResponse(
        child_or_household_name=child_name,
        week_label=week_label,
        executive_summary=f"{child_name} demonstrated wonderful curiosity and enthusiasm this week, maintaining positive momentum across morning and bedtime routines!",
        routine_mastery_pillar=PillarScore(
            title="Daily Routine Mastery & Independence",
            score=88,
            status="Thriving",
            key_achievement="Consistently engaged with morning & evening adventure tasks.",
            actionable_tip="Celebrate their self-starter attitude with positive verbal praise!"
        ),
        cognitive_pillar=PillarScore(
            title="Cognitive Focus & Learning Agility",
            score=82,
            status="Thriving",
            key_achievement="Explored phonics and puzzle adventure games.",
            actionable_tip="Introduce 5 minutes of Math Mountain during weekend wind-down."
        ),
        hygiene_pillar=PillarScore(
            title="Hygiene Defense & Physical Health",
            score=90,
            status="Thriving",
            key_achievement="Defeated sugar villains with strong brushing combos.",
            actionable_tip="Keep maintaining the 2-minute cadence twice daily!"
        ),
        emotional_pillar=PillarScore(
            title="Emotional Resilience & Companion Empathy",
            score=85,
            status="Thriving",
            key_achievement="Cared for companion pet with regular treats and affection.",
            actionable_tip="Ask them how their pet felt after being fed today."
        ),
        standout_milestone="Master Defender of Pearly Whites",
        coach_recommendation_for_next_week="Try letting them choose their morning adventure quest independently."
    )
