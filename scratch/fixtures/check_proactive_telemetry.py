"""Unit tests for fail-safe fallback telemetry in triggers/proactive.py."""
from __future__ import annotations

import asyncio
import logging
import os
import sys
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
AGY_DIR = ROOT / "little-heroes-agy-service"
sys.path.insert(0, str(AGY_DIR))

# Provide a lightweight pydantic fallback only when pydantic is not installed
# (e.g., minimal CI Python environments). When pydantic IS installed, use it directly.
try:
    import pydantic  # noqa: F401
except ModuleNotFoundError:
    pydantic_mod = types.ModuleType("pydantic")

    def _Field(default=None, **kwargs):
        return default

    class _BaseModel:
        def __init__(self, **kwargs):
            for name, val in self.__class__.__dict__.items():
                if not name.startswith("_") and not callable(val):
                    setattr(self, name, val)
            for k, v in kwargs.items():
                setattr(self, k, v)

    pydantic_mod.BaseModel = _BaseModel
    pydantic_mod.Field = _Field
    sys.modules["pydantic"] = pydantic_mod


# Stub google.antigravity so triggers/proactive.py can be imported and tested offline.
_behavior = {"mode": "ok", "payload": None, "exc": None}


class _FakeResponse:
    async def structured_output(self):
        return _behavior["payload"]


class _FakeAgent:
    def __init__(self, config):
        self.config = config

    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc, tb):
        return False

    async def chat(self, prompt):
        if _behavior["mode"] == "raise":
            raise _behavior["exc"]
        return _FakeResponse()


class _FakeLocalAgentConfig:
    def __init__(self, **kwargs):
        self.kwargs = kwargs


class _FakeTypes:
    class BudgetConfig:
        def __init__(self, **kwargs):
            self.kwargs = kwargs


google_pkg = sys.modules.setdefault("google", types.ModuleType("google"))
antigravity_mod = types.ModuleType("google.antigravity")
antigravity_mod.Agent = _FakeAgent
antigravity_mod.LocalAgentConfig = _FakeLocalAgentConfig
antigravity_mod.types = _FakeTypes
sys.modules["google.antigravity"] = antigravity_mod
setattr(google_pkg, "antigravity", antigravity_mod)

from triggers.proactive import ProactiveTriggerResult, evaluate_proactive_trigger  # noqa: E402


class _ListHandler(logging.Handler):
    def __init__(self):
        super().__init__()
        self.records: list[logging.LogRecord] = []

    def emit(self, record: logging.LogRecord) -> None:
        self.records.append(record)


async def run_tests() -> None:
    os.environ["GEMINI_API_KEY"] = "test-key"
    os.environ["GEMINI_MODEL"] = "gemini-test-model"

    proactive_logger = logging.getLogger("triggers.proactive")
    handler = _ListHandler()
    proactive_logger.addHandler(handler)
    proactive_logger.setLevel(logging.WARNING)
    proactive_logger.propagate = False

    try:
        # 1. Bedtime check-in exception logs warning with exc_info, trigger_type, model_name and sets degraded=True
        handler.records.clear()
        _behavior.update(mode="raise", exc=RuntimeError("upstream timeout"), payload=None)
        res = await evaluate_proactive_trigger(
            trigger_type="bedtime_checkin",
            hero_name="LeoSecretName",
            streak=3,
            brushed_evening_today=False,
            brushed_morning_today=True,
        )
        assert isinstance(res, ProactiveTriggerResult)
        assert res.should_notify is True
        assert res.degraded is True
        assert res.fallback_reason == "exception:RuntimeError"
        fallback_records = [
            r
            for r in handler.records
            if getattr(r, "event", None) == "proactive_trigger_fallback"
        ]
        assert len(fallback_records) == 1
        rec = fallback_records[0]
        assert rec.levelno == logging.WARNING
        assert rec.exc_info is not None and rec.exc_info[0] is RuntimeError
        assert getattr(rec, "trigger_type", None) == "bedtime_checkin"
        assert getattr(rec, "model_name", None) == "gemini-test-model"
        assert "LeoSecretName" not in rec.getMessage()

        # 2. Bedtime check-in empty structured_output logs warning and sets degraded=True
        handler.records.clear()
        _behavior.update(mode="ok", exc=None, payload={})
        res = await evaluate_proactive_trigger(
            trigger_type="bedtime_checkin",
            hero_name="LeoSecretName",
            streak=3,
            brushed_evening_today=False,
            brushed_morning_today=True,
        )
        assert res.degraded is True
        assert res.fallback_reason == "empty_structured_output"
        fallback_records = [
            r
            for r in handler.records
            if getattr(r, "event", None) == "proactive_trigger_fallback"
        ]
        assert len(fallback_records) == 1
        rec = fallback_records[0]
        assert getattr(rec, "trigger_type", None) == "bedtime_checkin"
        assert getattr(rec, "model_name", None) == "gemini-test-model"
        assert getattr(rec, "reason", None) == "empty_structured_output"

        # 3. Morning streak exception logs warning with exc_info and sets degraded=True
        handler.records.clear()
        _behavior.update(mode="raise", exc=ValueError("bad schema"), payload=None)
        res = await evaluate_proactive_trigger(
            trigger_type="morning_streak",
            hero_name="MayaSecretName",
            streak=5,
            brushed_evening_today=True,
            brushed_morning_today=False,
        )
        assert res.degraded is True
        assert res.fallback_reason == "exception:ValueError"
        fallback_records = [
            r
            for r in handler.records
            if getattr(r, "event", None) == "proactive_trigger_fallback"
        ]
        assert len(fallback_records) == 1
        rec = fallback_records[0]
        assert rec.exc_info is not None and rec.exc_info[0] is ValueError
        assert getattr(rec, "trigger_type", None) == "morning_streak"
        assert getattr(rec, "model_name", None) == "gemini-test-model"
        assert "MayaSecretName" not in rec.getMessage()

        # 4. Morning streak empty structured_output logs warning and sets degraded=True
        handler.records.clear()
        _behavior.update(mode="ok", exc=None, payload=None)
        res = await evaluate_proactive_trigger(
            trigger_type="morning_streak",
            hero_name="MayaSecretName",
            streak=5,
            brushed_evening_today=True,
            brushed_morning_today=False,
        )
        assert res.degraded is True
        assert res.fallback_reason == "empty_structured_output"
        fallback_records = [
            r
            for r in handler.records
            if getattr(r, "event", None) == "proactive_trigger_fallback"
        ]
        assert len(fallback_records) == 1
        assert getattr(fallback_records[0], "trigger_type", None) == "morning_streak"

        # 5. Happy path returns degraded=False, fallback_reason=None, and emits no warnings
        handler.records.clear()
        _behavior.update(
            mode="ok",
            exc=None,
            payload={"reply": "Roar! Brush time!", "emotion": "excited", "voice_tone": "energetic"},
        )
        res = await evaluate_proactive_trigger(
            trigger_type="bedtime_checkin",
            hero_name="Leo",
            streak=3,
            brushed_evening_today=False,
            brushed_morning_today=True,
        )
        assert res.degraded is False
        assert res.fallback_reason is None
        assert res.rex_message.suggested_action == "launch:battle"
        assert len(handler.records) == 0

        print("  ✅ proactive.py fallback telemetry checks passed")
    finally:
        proactive_logger.removeHandler(handler)


if __name__ == "__main__":
    asyncio.run(run_tests())
