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
from typing import Any, Optional
from pydantic import BaseModel, Field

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

    try:
        async with Agent(config) as agent:
            resp = await agent.chat(prompt)
            data = await resp.structured_output()
            if data:
                return DevelopmentalReportResponse(**data)
            raise RuntimeError("ParentIntelligence agent returned empty structured output")
    except Exception as exc:
        logger.error(json.dumps({
            "level": "error",
            "component": "parent_intelligence",
            "error": str(exc)[:300],
        }))
        raise AgentUnavailableError(f"ParentIntelligence failed: {exc}") from exc
