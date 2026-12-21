"""
agents/pet_catalog.py
─────────────────────
Canonical 24-pet companion registry and hero personalization sanitizers for the
AGY Python microservice. Mirrors src/data/petsData.js and shared/heroPersonalization.js.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Optional

_DATA_PATH = Path(__file__).resolve().parent.parent / "data" / "pet_companions.json"

VALID_DIFFICULTIES = ("easy", "medium", "hard")
VALID_READING_LEVELS = ("pre_reader", "early", "independent")
VALID_TONES = ("energetic", "gentle", "focused")

MAX_CHILD_NAME_LENGTH = 30
MAX_HERO_INTERESTS = 8
MAX_HERO_INTEREST_LENGTH = 24
MAX_HERO_FOCUS_HABITS = 6
MAX_AVOID_TOPICS = 20
MAX_AVOID_TOPIC_LENGTH = 40

_CTRL_RE = re.compile(r"[\x00-\x1f\x7f]")
_CHILD_NAME_STRIP_RE = re.compile(r"[^A-Za-z0-9 '\-.]")
_SAFE_LABEL_STRIP_RE = re.compile(r"[^A-Za-z0-9 &'\-]")
_FOCUS_HABIT_RE = re.compile(r"^[a-z_]{2,32}$")
_WHITESPACE_RE = re.compile(r"\s+")


def _load_pet_catalog() -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]]]:
    with open(_DATA_PATH, "r", encoding="utf-8") as fh:
        raw = json.load(fh)
    companions = list(raw.get("companions") or [])
    legacy = list(raw.get("legacy") or [])
    lookup: dict[str, dict[str, Any]] = {}
    for entry in [*companions, *legacy]:
        keys = [entry.get("id"), entry.get("key"), *(entry.get("aliases") or [])]
        for k in keys:
            norm = str(k or "").strip().lower()
            if norm:
                lookup[norm] = entry
    return companions, lookup


CANONICAL_PET_COMPANIONS, PET_COMPANION_LOOKUP = _load_pet_catalog()


def resolve_pet_companion(pet_id: Optional[str]) -> dict[str, Any]:
    """Resolve any built-in pet ID ('1'..'24'), string key, or legacy alias."""
    if pet_id is not None:
        norm = str(pet_id).strip().lower()
        if norm and norm in PET_COMPANION_LOOKUP:
            return PET_COMPANION_LOOKUP[norm]
    return PET_COMPANION_LOOKUP["rex"]


def sanitize_child_name(raw: Any, fallback: str = "Little Hero") -> str:
    if not isinstance(raw, str):
        return fallback
    cleaned = _CTRL_RE.sub(" ", raw)
    cleaned = _CHILD_NAME_STRIP_RE.sub("", cleaned)
    cleaned = _WHITESPACE_RE.sub(" ", cleaned).strip()[:MAX_CHILD_NAME_LENGTH].strip()
    return cleaned or fallback


def sanitize_game_difficulty(raw: Any, fallback: str = "medium") -> str:
    norm = raw.strip().lower() if isinstance(raw, str) else ""
    return norm if norm in VALID_DIFFICULTIES else fallback


def difficulty_to_reading_level(difficulty: str) -> str:
    norm = sanitize_game_difficulty(difficulty)
    if norm == "easy":
        return "pre_reader"
    if norm == "hard":
        return "independent"
    return "early"


def reading_level_to_difficulty(reading_level: str) -> str:
    norm = reading_level.strip().lower() if isinstance(reading_level, str) else ""
    if norm == "pre_reader":
        return "easy"
    if norm == "independent":
        return "hard"
    return "medium"


def sanitize_reading_level(raw: Any, fallback: str = "early") -> str:
    norm = raw.strip().lower() if isinstance(raw, str) else ""
    return norm if norm in VALID_READING_LEVELS else fallback


def sanitize_tone(raw: Any) -> str:
    norm = raw.strip().lower() if isinstance(raw, str) else ""
    return norm if norm in VALID_TONES else ""


def sanitize_interests(items: Any) -> list[str]:
    if not isinstance(items, list):
        return []
    seen: set[str] = set()
    out: list[str] = []
    for item in items:
        if not isinstance(item, str):
            continue
        cleaned = _CTRL_RE.sub(" ", item)
        cleaned = _SAFE_LABEL_STRIP_RE.sub("", cleaned)
        cleaned = (
            _WHITESPACE_RE.sub(" ", cleaned).strip()[:MAX_HERO_INTEREST_LENGTH].strip()
        )
        if not cleaned:
            continue
        key = cleaned.lower()
        if key in seen:
            continue
        seen.add(key)
        out.append(cleaned)
        if len(out) >= MAX_HERO_INTERESTS:
            break
    return out


def sanitize_focus_habits(items: Any) -> list[str]:
    if not isinstance(items, list):
        return []
    seen: set[str] = set()
    out: list[str] = []
    for item in items:
        if not isinstance(item, str):
            continue
        slug = item.strip().lower()
        if not _FOCUS_HABIT_RE.match(slug) or slug in seen:
            continue
        seen.add(slug)
        out.append(slug)
        if len(out) >= MAX_HERO_FOCUS_HABITS:
            break
    return out


def sanitize_avoid_topics(items: Any) -> list[str]:
    if not isinstance(items, list):
        return []
    seen: set[str] = set()
    out: list[str] = []
    for item in items:
        if not isinstance(item, str):
            continue
        cleaned = _CTRL_RE.sub(" ", item)
        cleaned = _SAFE_LABEL_STRIP_RE.sub("", cleaned)
        cleaned = (
            _WHITESPACE_RE.sub(" ", cleaned).strip()[:MAX_AVOID_TOPIC_LENGTH].strip()
        )
        if not cleaned:
            continue
        key = cleaned.lower()
        if key in seen:
            continue
        seen.add(key)
        out.append(cleaned)
        if len(out) >= MAX_AVOID_TOPICS:
            break
    return out


def extract_hero_personalization(app_state: Optional[dict[str, Any]]) -> dict[str, Any]:
    """Extract and sanitize hero personalization and parent rules from app_state."""
    state: dict[str, Any] = app_state if isinstance(app_state, dict) else {}
    raw_hero_ctx = state.get("heroContext")
    hero_ctx: dict[str, Any] = raw_hero_ctx if isinstance(raw_hero_ctx, dict) else {}
    raw_hero = state.get("hero")
    hero: dict[str, Any] = raw_hero if isinstance(raw_hero, dict) else {}
    raw_parent_rules = state.get("parentRules")
    parent_rules: dict[str, Any] = (
        raw_parent_rules if isinstance(raw_parent_rules, dict) else {}
    )

    raw_reading = hero_ctx.get("readingLevel") or hero.get("readingLevel")
    raw_diff = hero_ctx.get("gameDifficulty") or hero.get("gameDifficulty")

    has_reading = (
        isinstance(raw_reading, str)
        and raw_reading.strip().lower() in VALID_READING_LEVELS
    )
    has_diff = (
        isinstance(raw_diff, str) and raw_diff.strip().lower() in VALID_DIFFICULTIES
    )

    if has_reading:
        reading_level = sanitize_reading_level(raw_reading)
        game_difficulty = (
            sanitize_game_difficulty(raw_diff)
            if has_diff
            else reading_level_to_difficulty(reading_level)
        )
    elif has_diff:
        game_difficulty = sanitize_game_difficulty(raw_diff)
        reading_level = difficulty_to_reading_level(game_difficulty)
    else:
        game_difficulty = "medium"
        reading_level = "early"

    raw_interests = (
        hero_ctx.get("interests")
        if hero_ctx.get("interests") is not None
        else hero.get("interests")
    )
    raw_focus = (
        hero_ctx.get("focusHabits")
        if hero_ctx.get("focusHabits") is not None
        else (
            parent_rules.get("focusHabits")
            if parent_rules.get("focusHabits") is not None
            else (
                hero.get("focusHabits")
                if hero.get("focusHabits") is not None
                else parent_rules.get("focusAreas")
            )
        )
    )
    raw_tone = hero_ctx.get("tone") or parent_rules.get("tone")
    raw_avoid = (
        hero_ctx.get("avoidTopics")
        if hero_ctx.get("avoidTopics") is not None
        else (
            parent_rules.get("avoidTopics")
            if parent_rules.get("avoidTopics") is not None
            else parent_rules.get("restrictedTopics")
        )
    )

    return {
        "childName": sanitize_child_name(
            hero_ctx.get("childName") or hero.get("name"), "Little Hero"
        ),
        "gameDifficulty": game_difficulty,
        "readingLevel": reading_level,
        "interests": sanitize_interests(raw_interests),
        "focusHabits": sanitize_focus_habits(raw_focus),
        "tone": sanitize_tone(raw_tone),
        "avoidTopics": sanitize_avoid_topics(raw_avoid),
    }
