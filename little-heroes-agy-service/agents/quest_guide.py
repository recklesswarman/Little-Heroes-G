"""
agents/quest_guide.py
────────────────────
Quest Guide Specialist Agent — navigates the World Adventure Map and Path of Valor.

Roles:
  • Guides the hero to their next unlocked waypoint on the Path of Valor
  • Suggests side quests based on child's current level and unlocked biomes
  • Encourages completing real-life chores that unlock magical shrines and toy box rewards
  • Operates autonomously as a subagent under Rex
"""

from __future__ import annotations

from google.antigravity import types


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
