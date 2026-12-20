"""Offline unit tests for the Little Heroes AGY FastAPI microservice (main.py).

All external Antigravity and Firestore calls are stubbed so CI runs offline
without production credentials or AI quota.
"""

from __future__ import annotations

import sys
from pathlib import Path
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

SERVICE_ROOT = Path(__file__).resolve().parent.parent
if str(SERVICE_ROOT) not in sys.path:
    sys.path.insert(0, str(SERVICE_ROOT))

import main  # noqa: E402
from agents import (  # noqa: E402
    BattleCoachResponse,
    BedtimeChapterResponse,
    DevelopmentalReportResponse,
    QuestGuideResponse,
)
from agents.parent_intelligence import PillarScore  # noqa: E402
from schemas import RexAgentResponse  # noqa: E402
from triggers import ProactiveTriggerResult  # noqa: E402


client = TestClient(main.app)


@pytest.fixture(autouse=True)
def _stub_auth(monkeypatch):
    """Stub Firebase ID token and household membership checks for offline route tests."""
    main.app.dependency_overrides[main.require_authenticated_uid] = lambda: (
        "test_uid_123"
    )
    monkeypatch.setattr(
        main,
        "authorize_household_access",
        lambda household_id, uid: household_id,
    )
    try:
        yield
    finally:
        main.app.dependency_overrides.pop(main.require_authenticated_uid, None)


def test_health_endpoints():
    for path in ("/health", "/api/rex/health"):
        res = client.get(path)
        assert res.status_code == 200
        assert res.json() == {
            "status": "ok",
            "service": "little-heroes-rex-agy",
            "version": "2.0.0",
        }


def test_rex_chat_happy_path_and_aliases(monkeypatch):
    stub = AsyncMock(
        return_value=RexAgentResponse(
            reply="Rawr, Leo! Great job brushing!",
            emotion="proud",
            voice_tone="energetic",
            suggested_action="navigate:quest_map",
            parent_note="Leo kept his streak going!",
            habit_awarded="brush_morning",
        )
    )
    monkeypatch.setattr(main, "chat_with_rex", stub)

    res = client.post(
        "/api/rex/chat",
        json={
            "message": "I brushed my teeth!",
            "childId": "hero_leo",
            "childName": "Leo",
            "householdId": "hh_test",
            "appState": {"level": 3},
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["reply"] == "Rawr, Leo! Great job brushing!"
    assert body["emotion"] == "proud"
    assert body["voiceTone"] == "energetic"
    assert body["suggestedAction"] == "navigate:quest_map"
    assert body["parentNote"] == "Leo kept his streak going!"
    assert body["habitAwarded"] == "brush_morning"

    stub.assert_awaited_once()
    kwargs = stub.await_args.kwargs
    assert kwargs["hero_id"] == "hero_leo"
    assert kwargs["household_id"] == "hh_test"
    assert kwargs["app_state"]["hero"]["name"] == "Leo"


def test_rex_chat_validation_error_on_missing_message():
    res = client.post("/api/rex/chat", json={"heroName": "Leo"})
    assert res.status_code == 422


def test_rex_chat_returns_503_on_upstream_error_note(monkeypatch):
    stub = AsyncMock(
        return_value=RexAgentResponse(
            reply="Fallback",
            emotion="sleepy",
            voice_tone="gentle",
            parent_note="Upstream 402 billing error",
        )
    )
    monkeypatch.setattr(main, "chat_with_rex", stub)

    res = client.post("/api/rex/chat", json={"message": "Hi Rex"})
    assert res.status_code == 503
    assert "unavailable" in res.json()["detail"].lower()


def test_rex_chat_returns_503_on_unhandled_exception(monkeypatch):
    stub = AsyncMock(side_effect=RuntimeError("antigravity unreachable"))
    monkeypatch.setattr(main, "chat_with_rex", stub)

    res = client.post("/api/rex/chat", json={"message": "Hi Rex"})
    assert res.status_code == 503
    assert "unavailable" in res.json()["detail"].lower()
    assert "antigravity unreachable" not in res.json()["detail"]


def test_rex_audio_happy_path(monkeypatch):
    stub = AsyncMock(
        return_value=RexAgentResponse(
            reply="Rawr, Maya! Ready for adventure!",
            emotion="excited",
            voice_tone="energetic",
            user_transcript="Hi Rex let's play",
        )
    )
    monkeypatch.setattr(main, "chat_with_rex_audio", stub)

    res = client.post(
        "/api/rex/audio",
        files={"audio": ("clip.webm", b"fake-audio-bytes", "audio/webm")},
        data={
            "heroId": "hero_maya",
            "heroName": "Maya",
            "appState": '{"level": 2}',
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["reply"] == "Rawr, Maya! Ready for adventure!"
    assert body["userTranscript"] == "Hi Rex let's play"
    kwargs = stub.await_args.kwargs
    assert kwargs["audio_bytes"] == b"fake-audio-bytes"
    assert kwargs["hero_id"] == "hero_maya"
    assert kwargs["app_state"]["hero"]["name"] == "Maya"


def test_rex_audio_fallback_on_exception(monkeypatch):
    stub = AsyncMock(side_effect=RuntimeError("audio decode failed"))
    monkeypatch.setattr(main, "chat_with_rex_audio", stub)

    res = client.post(
        "/api/rex/audio",
        files={"audio": ("clip.webm", b"bad", "audio/webm")},
        data={"heroName": "Sam", "appState": "not-json"},
    )
    assert res.status_code == 200
    body = res.json()
    assert "Sam" in body["reply"]
    assert body["userTranscript"] == "[Spoken voice]"


def test_battle_coach_endpoint(monkeypatch):
    stub = AsyncMock(
        return_value=BattleCoachResponse(
            coach_text="Blast the Sugar Bandit with circular sweeps!",
            suggested_move="foam_blast",
            target_quadrant=2,
            urgency="normal",
        )
    )
    monkeypatch.setattr(main, "get_battle_coach_advice", stub)

    res = client.post(
        "/api/rex/battle-coach",
        json={
            "bossId": "sugar_bandit_king",
            "bossHpPercent": 45.0,
            "currentQuadrant": 2,
            "cadenceScore": 92.0,
            "heroName": "Leo",
        },
    )
    assert res.status_code == 200
    assert res.json()["suggested_move"] == "foam_blast"
    assert stub.await_args.kwargs["boss_id"] == "sugar_bandit_king"


def test_quest_guide_endpoint(monkeypatch):
    stub = AsyncMock(
        return_value=QuestGuideResponse(
            guidance_text="Head to Phonics Grove next, Leo!",
            recommended_waypoint_id="wp_phonics_grove",
            unlocked_biome="Dino Meadow",
            required_habit_or_chore="Practice reading",
        )
    )
    monkeypatch.setattr(main, "get_quest_guidance", stub)

    res = client.post(
        "/api/rex/quest-guide",
        json={
            "heroName": "Leo",
            "level": 4,
            "completedWaypoints": ["wp_morning_sun"],
        },
    )
    assert res.status_code == 200
    assert res.json()["recommended_waypoint_id"] == "wp_phonics_grove"


def test_bedtime_story_endpoint(monkeypatch):
    stub = AsyncMock(
        return_value=BedtimeChapterResponse(
            title="Chapter 1: Twilight Trail",
            text="The moonlit meadow glowed softly in emerald and warm amber.",
            prompt_question="The evening trail is quiet and welcoming.",
            suggestion_chips=["Starlight Lantern"],
            voice_pitch=0.98,
            speech_rate=0.88,
        )
    )
    monkeypatch.setattr(main, "generate_bedtime_chapter", stub)

    res = client.post(
        "/api/rex/bedtime-story",
        json={"heroName": "Leo", "petName": "Rex", "actNumber": 1},
    )
    assert res.status_code == 200
    assert res.json()["title"] == "Chapter 1: Twilight Trail"


def test_parent_report_endpoint(monkeypatch):
    pillar = PillarScore(
        title="Routine Mastery",
        score=88,
        status="Thriving",
        key_achievement="Completed 6 morning routines.",
        actionable_tip="Keep celebrating small wins.",
    )
    stub = AsyncMock(
        return_value=DevelopmentalReportResponse(
            child_or_household_name="Leo",
            week_label="Week 12",
            executive_summary="Leo had a wonderful week of steady habits.",
            routine_mastery_pillar=pillar,
            cognitive_pillar=pillar,
            hygiene_pillar=pillar,
            emotional_pillar=pillar,
            standout_milestone="7-day brushing streak",
            coach_recommendation_for_next_week="Try a new Phonics Grove quest.",
        )
    )
    monkeypatch.setattr(main, "generate_developmental_report", stub)

    res = client.post(
        "/api/rex/parent-report",
        json={
            "childName": "Leo",
            "weekLabel": "Week 12",
            "metricsSummary": {"quests": 5},
        },
    )
    assert res.status_code == 200
    assert res.json()["standout_milestone"] == "7-day brushing streak"


def test_proactive_checkin_endpoint(monkeypatch):
    stub = AsyncMock(
        return_value=ProactiveTriggerResult(
            should_notify=True,
            trigger_type="bedtime_checkin",
            rex_message=RexAgentResponse(
                reply="Time to brush before bedtime, Leo!",
                emotion="excited",
                voice_tone="warm",
            ),
        )
    )
    monkeypatch.setattr(main, "evaluate_proactive_trigger", stub)

    res = client.post(
        "/api/rex/proactive",
        json={
            "triggerType": "bedtime_checkin",
            "heroName": "Leo",
            "streak": 5,
            "brushedEveningToday": False,
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["should_notify"] is True
    assert body["trigger_type"] == "bedtime_checkin"
