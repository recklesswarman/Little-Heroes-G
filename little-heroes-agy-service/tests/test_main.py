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
    DevelopmentalReportResponse,
)
from agents.parent_intelligence import PillarScore  # noqa: E402
from schemas import RexAgentResponse  # noqa: E402
from triggers import ProactiveTriggerResult  # noqa: E402


client = TestClient(main.app)


@pytest.fixture(autouse=True)
def _stub_auth(monkeypatch):
    """Stub Firebase ID token and household membership checks for offline route tests."""
    main.rate_limiter.reset()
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
        main.rate_limiter.reset()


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
            "householdId": "hh_test",
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["should_notify"] is True
    assert body["trigger_type"] == "bedtime_checkin"


def test_linked_anonymous_kid_device_succeeds(monkeypatch):
    import auth as agy_auth

    main.app.dependency_overrides.pop(main.require_authenticated_uid, None)
    monkeypatch.setattr(agy_auth, "ensure_firebase", lambda: None)
    monkeypatch.setattr(
        agy_auth.firebase_auth,
        "verify_id_token",
        lambda token: {
            "uid": "anon_kid_device_uid",
            "firebase": {"sign_in_provider": "anonymous"},
        },
    )
    stub = AsyncMock(
        return_value=BattleCoachResponse(
            coach_text="Scrub those molars!",
            suggested_move="foam_blast",
            target_quadrant=1,
            urgency="normal",
        )
    )
    monkeypatch.setattr(main, "get_battle_coach_advice", stub)

    res = client.post(
        "/api/rex/battle-coach",
        headers={"Authorization": "Bearer anon-kid-id-token"},
        json={"bossId": "sugar_bandit_king", "householdId": "hh_test"},
    )
    assert res.status_code == 200
    stub.assert_awaited_once()


def test_unlinked_anonymous_token_rejected_without_membership(monkeypatch):
    import auth as agy_auth

    main.app.dependency_overrides.pop(main.require_authenticated_uid, None)
    monkeypatch.setattr(agy_auth, "ensure_firebase", lambda: None)
    monkeypatch.setattr(
        agy_auth.firebase_auth,
        "verify_id_token",
        lambda token: {
            "uid": "anon_canary_uid_12345",
            "firebase": {"sign_in_provider": "anonymous"},
        },
    )
    monkeypatch.setattr(
        main, "authorize_household_access", agy_auth.authorize_household_access
    )
    monkeypatch.setattr(agy_auth, "verify_household_membership", lambda hh, uid: False)
    stub = AsyncMock()
    monkeypatch.setattr(main, "get_battle_coach_advice", stub)

    res_missing = client.post(
        "/api/rex/battle-coach",
        headers={"Authorization": "Bearer anon-canary-id-token"},
        json={"bossId": "sugar_bandit_king"},
    )
    assert res_missing.status_code == 400

    res_non_member = client.post(
        "/api/rex/battle-coach",
        headers={"Authorization": "Bearer anon-canary-id-token"},
        json={"bossId": "sugar_bandit_king", "householdId": "FAM_1234"},
    )
    assert res_non_member.status_code == 403
    stub.assert_not_awaited()


def test_missing_household_id_rejected_with_400(monkeypatch):
    import auth as agy_auth

    monkeypatch.setattr(
        main, "authorize_household_access", agy_auth.authorize_household_access
    )
    stub = AsyncMock()
    monkeypatch.setattr(main, "get_battle_coach_advice", stub)

    res = client.post(
        "/api/rex/battle-coach",
        json={"bossId": "sugar_bandit_king"},
    )
    assert res.status_code == 400
    stub.assert_not_awaited()


def test_battle_coach_burst_returns_429(monkeypatch):
    from rate_limit import SlidingWindowRateLimiter

    stub = AsyncMock(
        return_value=BattleCoachResponse(
            coach_text="Scrub those molars!",
            suggested_move="foam_blast",
            target_quadrant=1,
            urgency="normal",
        )
    )
    monkeypatch.setattr(main, "get_battle_coach_advice", stub)
    monkeypatch.setattr(
        main,
        "rate_limiter",
        SlidingWindowRateLimiter(max_requests=4, window_seconds=60.0, max_keys=32),
    )

    codes = [
        client.post(
            "/api/rex/battle-coach",
            json={"bossId": "sugar_bandit_king", "householdId": "hh_test"},
        ).status_code
        for _ in range(6)
    ]
    assert codes == [200, 200, 200, 200, 429, 429]
    assert stub.await_count == 4


def test_reply_check_replaces_blocked_words_and_topics():
    import main
    from schemas import RexAgentResponse

    state = {"hero": {"name": "Leo"}, "parentRules": {"avoidTopics": ["spiders"]}}
    for text in ("A spider waves at you!", "Let us shoot the zombie!"):
        checked = main.check_reply(
            RexAgentResponse(reply=text, story_chapter=None), state, "rex"
        )
        assert "cozy and fun, Leo" in checked.reply
    fine = RexAgentResponse(reply="Great job, Leo!")
    assert main.check_reply(fine, state, "rex") is fine
