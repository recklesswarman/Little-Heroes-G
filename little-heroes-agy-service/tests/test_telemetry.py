"""Unit tests for unified Python AGY structured telemetry across all five agents."""

from __future__ import annotations

import asyncio
import enum
import importlib
import importlib.util
import io
import json
import logging
import os
import sys
import types
import unittest
from typing import Any

SERVICE_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if SERVICE_ROOT not in sys.path:
    sys.path.insert(0, SERVICE_ROOT)

from logging_config import CloudLoggingJsonFormatter  # noqa: E402

_telemetry_spec = importlib.util.spec_from_file_location(
    "agents_telemetry_standalone",
    os.path.join(SERVICE_ROOT, "agents", "telemetry.py"),
)
assert _telemetry_spec and _telemetry_spec.loader
_telemetry_mod = importlib.util.module_from_spec(_telemetry_spec)
_telemetry_spec.loader.exec_module(_telemetry_mod)
extract_agy_token_counts = _telemetry_mod.extract_agy_token_counts
is_budget_stop_reason = _telemetry_mod.is_budget_stop_reason
log_agy_usage = _telemetry_mod.log_agy_usage
start_timer = _telemetry_mod.start_timer


class _StopReason(enum.Enum):
    END_TURN = "END_TURN"
    MAX_MODEL_CALLS_EXCEEDED = "MAX_MODEL_CALLS_EXCEEDED"
    MAX_TOOL_CALLS_EXCEEDED = "MAX_TOOL_CALLS_EXCEEDED"
    MAX_INPUT_TOKENS_EXCEEDED = "MAX_INPUT_TOKENS_EXCEEDED"
    MAX_OUTPUT_TOKENS_EXCEEDED = "MAX_OUTPUT_TOKENS_EXCEEDED"
    MAX_TOTAL_TOKENS_EXCEEDED = "MAX_TOTAL_TOKENS_EXCEEDED"


class _FakeUsage:
    def __init__(self, p: int, c: int, t: int, tot: int):
        self.prompt_token_count = p
        self.candidates_token_count = c
        self.thoughts_token_count = t
        self.total_token_count = tot


class _FakeResponse:
    def __init__(self, stop_reason, usage, structured=None, text_val=""):
        self.stop_reason = stop_reason
        self.usage = usage
        self._structured = structured
        self._text_val = text_val

    async def structured_output(self):
        return self._structured

    async def text(self):
        return self._text_val


class TestAgyTelemetryHelper(unittest.TestCase):
    def test_start_timer_and_extract_counts(self):
        ticks = iter([10.0, 10.125])
        elapsed = start_timer(clock=lambda: next(ticks))
        self.assertEqual(elapsed(), 125)

        usage = extract_agy_token_counts(
            _FakeResponse(_StopReason.END_TURN, _FakeUsage(10, 20, 5, 35))
        )
        self.assertEqual(usage["promptTokenCount"], 10)
        self.assertEqual(usage["candidatesTokenCount"], 20)
        self.assertEqual(usage["thoughtsTokenCount"], 5)
        self.assertEqual(usage["totalTokenCount"], 35)

        self.assertTrue(is_budget_stop_reason(_StopReason.MAX_TOTAL_TOKENS_EXCEEDED))
        self.assertFalse(is_budget_stop_reason(_StopReason.END_TURN))

    def test_log_agy_usage_severity_elevation(self):
        stream = io.StringIO()
        handler = logging.StreamHandler(stream)
        handler.setFormatter(CloudLoggingJsonFormatter())
        test_logger = logging.getLogger("little_heroes.test_telemetry_helper")
        test_logger.handlers = [handler]
        test_logger.setLevel(logging.INFO)
        test_logger.propagate = False

        # Normal turn -> INFO
        log_agy_usage(
            _FakeResponse(_StopReason.END_TURN, _FakeUsage(50, 15, 0, 65)),
            feature="battle_coach_agy",
            model_name="gemini-3.8-flash",
            latency_ms=42.4,
            budget_exceeded=False,
            fallback_used=False,
            outcome="ok",
            target_logger=test_logger,
        )
        # Fallback turn -> WARNING
        log_agy_usage(
            _FakeResponse(_StopReason.END_TURN, _FakeUsage(50, 0, 0, 50)),
            feature="battle_coach_agy",
            model_name="gemini-3.8-flash",
            latency_ms=33,
            budget_exceeded=False,
            fallback_used=True,
            outcome="empty_structured_output",
            target_logger=test_logger,
        )
        # Budget breach -> WARNING
        log_agy_usage(
            _FakeResponse(
                _StopReason.MAX_TOTAL_TOKENS_EXCEEDED, _FakeUsage(900, 100, 0, 1000)
            ),
            feature="quest_guide_agy",
            model_name="gemini-3.8-flash",
            latency_ms=88,
            budget_exceeded=True,
            fallback_used=True,
            outcome="budget_exceeded",
            target_logger=test_logger,
        )

        lines = [
            json.loads(line) for line in stream.getvalue().splitlines() if line.strip()
        ]
        self.assertEqual(len(lines), 3)
        self.assertEqual(lines[0]["severity"], "INFO")
        self.assertEqual(lines[0]["event"], "gemini_usage")
        self.assertEqual(lines[0]["latencyMs"], 42)
        self.assertEqual(lines[0]["fallbackUsed"], False)

        self.assertEqual(lines[1]["severity"], "WARNING")
        self.assertEqual(lines[1]["fallbackUsed"], True)
        self.assertEqual(lines[1]["outcome"], "empty_structured_output")

        self.assertEqual(lines[2]["severity"], "WARNING")
        self.assertEqual(lines[2]["budgetExceeded"], True)
        self.assertEqual(lines[2]["stopReason"], "MAX_TOTAL_TOKENS_EXCEEDED")

    def test_formatter_emits_trace_id_span_id_and_preserves_redaction(self):
        from logging_config import (
            request_id_var,
            span_id_var,
            trace_id_var,
            trace_var,
        )

        stream = io.StringIO()
        handler = logging.StreamHandler(stream)
        handler.setFormatter(CloudLoggingJsonFormatter())
        test_logger = logging.getLogger("little_heroes.test_telemetry_trace_ctx")
        test_logger.handlers = [handler]
        test_logger.setLevel(logging.INFO)
        test_logger.propagate = False

        req_tok = request_id_var.set("req-py-123")
        trace_id_tok = trace_id_var.set("4bf92f3577b34da6a3ce929d0e0e4736")
        span_id_tok = span_id_var.set("00f067aa0ba902b7")
        trace_tok = trace_var.set(
            "projects/little-heroes-quest-8842/traces/4bf92f3577b34da6a3ce929d0e0e4736"
        )
        try:
            log_agy_usage(
                _FakeResponse(_StopReason.END_TURN, _FakeUsage(20, 10, 0, 30)),
                feature="parent_intelligence_agy",
                model_name="gemini-3.8-flash",
                latency_ms=15,
                outcome="ok",
                target_logger=test_logger,
            )
            test_logger.info(
                "Sensitive check",
                extra={"event": "audit", "prompt": "secret-prompt", "apiKey": "k-123"},
            )
        finally:
            trace_var.reset(trace_tok)
            span_id_var.reset(span_id_tok)
            trace_id_var.reset(trace_id_tok)
            request_id_var.reset(req_tok)

        lines = [
            json.loads(line) for line in stream.getvalue().splitlines() if line.strip()
        ]
        self.assertEqual(len(lines), 2)
        usage, audit = lines
        self.assertEqual(usage["event"], "gemini_usage")
        self.assertEqual(usage["requestId"], "req-py-123")
        self.assertEqual(usage["traceId"], "4bf92f3577b34da6a3ce929d0e0e4736")
        self.assertEqual(usage["spanId"], "00f067aa0ba902b7")
        self.assertEqual(
            usage["logging.googleapis.com/trace"],
            "projects/little-heroes-quest-8842/traces/4bf92f3577b34da6a3ce929d0e0e4736",
        )
        self.assertEqual(audit["traceId"], "4bf92f3577b34da6a3ce929d0e0e4736")
        self.assertEqual(audit["spanId"], "00f067aa0ba902b7")
        self.assertEqual(audit["prompt"], "[REDACTED]")
        self.assertEqual(audit["apiKey"], "[REDACTED]")


class TestAllFivePythonAgyAgentsTelemetry(unittest.TestCase):
    def setUp(self):
        self._saved_modules = {
            k: sys.modules.get(k)
            for k in (
                "google",
                "google.antigravity",
                "agents.battle_coach",
                "agents.bedtime_narrator",
                "agents.parent_intelligence",
                "agents.quest_guide",
                "agents.rex_companion",
                "triggers.proactive",
                "persistence",
                "tools",
                "schemas",
            )
        }
        self._telemetry_logger = logging.getLogger("little_heroes.agy.telemetry")
        self._saved_telemetry_handlers = list(self._telemetry_logger.handlers)
        self._saved_telemetry_level = self._telemetry_logger.level
        self._saved_telemetry_propagate = self._telemetry_logger.propagate
        self._responses: list[Any] = []
        self._stream = io.StringIO()
        self._handler = logging.StreamHandler(self._stream)
        self._handler.setFormatter(CloudLoggingJsonFormatter())

        responses_ref = self._responses

        class _FakeAgent:
            def __init__(self, cfg):
                self.conversation_id = "conv_test"

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def chat(self, prompt):
                nxt = responses_ref.pop(0)
                if isinstance(nxt, Exception):
                    raise nxt
                return nxt

        class _FakeConfig:
            def __init__(self, **kw):
                self.model = kw.get("model", "gemini-3.8-flash")

        class _FakeTypes:
            StopReason = _StopReason
            AgentBehavior = types.SimpleNamespace(AUTONOMOUS="AUTONOMOUS")

            def __getattr__(self, name):
                return lambda *a, **kw: kw

        google_mod = types.ModuleType("google")
        agy_mod = types.ModuleType("google.antigravity")
        agy_mod.Agent = _FakeAgent
        agy_mod.LocalAgentConfig = _FakeConfig
        agy_mod.types = _FakeTypes()
        google_mod.antigravity = agy_mod
        sys.modules["google"] = google_mod
        sys.modules["google.antigravity"] = agy_mod

        tools_mod = types.ModuleType("tools")
        tools_mod.ALL_REX_TOOLS = []
        tools_mod.get_dental_streaks = lambda *a, **k: {}
        tools_mod.get_battle_history = lambda *a, **k: []
        tools_mod.request_state = types.SimpleNamespace(
            seed=lambda *a, **k: None, clear=lambda *a, **k: None
        )
        sys.modules["tools"] = tools_mod

        async def _noop_async(*a, **k):
            return None

        async def _empty_dict_async(*a, **k):
            return {}

        async def _empty_state_async(*a, **k):
            return None, {}

        async def _run_exec(fn, *a, **k):
            return fn(*a, **k)

        pers = types.ModuleType("persistence")
        pers.load_conversation_id = lambda *a, **k: None
        pers.load_conversation_id_async = _noop_async
        pers.save_conversation_id = lambda *a, **k: None
        pers.save_conversation_id_async = _noop_async
        pers.load_rex_memory = lambda *a, **k: {}
        pers.load_rex_memory_async = _empty_dict_async
        pers.load_rex_state = lambda *a, **k: (None, {})
        pers.load_rex_state_async = _empty_state_async
        pers.save_rex_fact = lambda *a, **k: None
        pers.save_rex_fact_async = _noop_async
        pers.run_in_persistence_executor = _run_exec
        pers.get_persistence_executor = lambda: None
        pers.firestore_store = types.SimpleNamespace(
            save_conversation_id=pers.save_conversation_id,
            save_rex_fact=pers.save_rex_fact,
        )
        pers.validate_hero_id = lambda h: h
        pers.validate_household_id = lambda h: h
        pers.validate_uid = lambda u: u
        sys.modules["persistence"] = pers

        class _AgentUnavailableError(Exception):
            pass

        from pydantic import BaseModel

        class _FakeRexResp(BaseModel):
            reply: str = ""
            emotion: str = "excited"
            voice_tone: str = "energetic"
            suggested_action: Any = None
            parent_note: Any = None

        schemas_mod = types.ModuleType("schemas")
        schemas_mod.AgentUnavailableError = _AgentUnavailableError
        schemas_mod.RexAgentResponse = _FakeRexResp
        sys.modules["schemas"] = schemas_mod

        for mod_name in (
            "agents.battle_coach",
            "agents.bedtime_narrator",
            "agents.parent_intelligence",
            "agents.quest_guide",
            "agents.rex_companion",
            "triggers.proactive",
        ):
            sys.modules.pop(mod_name, None)

    def tearDown(self):
        self._telemetry_logger.handlers = self._saved_telemetry_handlers
        self._telemetry_logger.setLevel(self._saved_telemetry_level)
        self._telemetry_logger.propagate = self._saved_telemetry_propagate
        for mod_name, orig in self._saved_modules.items():
            if orig is None:
                sys.modules.pop(mod_name, None)
            else:
                sys.modules[mod_name] = orig

    def _attach_logger(self, mod):
        mod.logger.handlers = [self._handler]
        mod.logger.setLevel(logging.INFO)
        mod.logger.propagate = False

    def _usage_events(self):
        return [
            json.loads(line)
            for line in self._stream.getvalue().splitlines()
            if line.strip() and json.loads(line).get("event") == "gemini_usage"
        ]

    def test_battle_coach_normal_and_empty_fallback(self):
        bc = importlib.import_module("agents.battle_coach")
        self._attach_logger(bc)

        self._responses.extend(
            [
                _FakeResponse(
                    _StopReason.END_TURN,
                    _FakeUsage(80, 30, 0, 110),
                    structured={
                        "coach_text": "Brush top left!",
                        "suggested_move": "scrub",
                        "target_quadrant": 1,
                        "urgency": "normal",
                    },
                ),
                _FakeResponse(
                    _StopReason.END_TURN, _FakeUsage(85, 0, 0, 85), structured=None
                ),
            ]
        )

        asyncio.run(
            bc.get_battle_coach_advice(
                "sugar_king", 50, 1, 0.9, hero_name="SecretChildName"
            )
        )
        asyncio.run(
            bc.get_battle_coach_advice(
                "sugar_king", 50, 1, 0.9, hero_name="SecretChildName"
            )
        )

        events = self._usage_events()
        self.assertEqual(len(events), 2)
        self.assertEqual(events[0]["feature"], "battle_coach_agy")
        self.assertEqual(events[0]["severity"], "INFO")
        self.assertEqual(events[0]["fallbackUsed"], False)
        self.assertIsInstance(events[0]["latencyMs"], int)
        self.assertEqual(events[1]["severity"], "WARNING")
        self.assertEqual(events[1]["fallbackUsed"], True)
        self.assertEqual(events[1]["outcome"], "empty_structured_output")
        self.assertNotIn("SecretChildName", self._stream.getvalue())

    def test_parent_intelligence_normal_and_empty_fallback(self):
        pi = importlib.import_module("agents.parent_intelligence")
        self._attach_logger(pi)

        pillar = {
            "title": "Pillar",
            "score": 90,
            "status": "Thriving",
            "key_achievement": "Great work",
            "actionable_tip": "Keep going",
        }
        self._responses.extend(
            [
                _FakeResponse(
                    _StopReason.END_TURN,
                    _FakeUsage(300, 250, 0, 550),
                    structured={
                        "child_or_household_name": "SecretFamily",
                        "week_label": "This Week",
                        "executive_summary": "Great week!",
                        "routine_mastery_pillar": pillar,
                        "cognitive_pillar": pillar,
                        "hygiene_pillar": pillar,
                        "emotional_pillar": pillar,
                        "standout_milestone": "Completed morning routine all week",
                        "coach_recommendation_for_next_week": "Keep reading 10 minutes before bed",
                        "habit_focus_areas": ["reading"],
                        "recommended_reward": "Family park picnic",
                    },
                ),
                _FakeResponse(
                    _StopReason.END_TURN, _FakeUsage(310, 0, 0, 310), structured=None
                ),
            ]
        )

        asyncio.run(
            pi.generate_developmental_report("SecretFamily", "This Week", {"tasks": 5})
        )
        with self.assertRaises(pi.AgentUnavailableError):
            asyncio.run(
                pi.generate_developmental_report(
                    "SecretFamily", "This Week", {"tasks": 5}
                )
            )

        events = self._usage_events()
        self.assertEqual(len(events), 2)
        self.assertEqual(events[0]["feature"], "parent_intelligence_agy")
        self.assertEqual(events[0]["severity"], "INFO")
        self.assertEqual(events[1]["severity"], "WARNING")
        self.assertEqual(events[1]["fallbackUsed"], True)
        self.assertNotIn("SecretFamily", self._stream.getvalue())

    def test_rex_companion_empty_structured_output_fallback(self):
        # Stub sibling subagent modules so rex_companion imports cleanly
        for name in (
            "agents.battle_coach",
            "agents.quest_guide",
            "agents.bedtime_narrator",
        ):
            m = types.ModuleType(name)
            setattr(m, "subagent_" + name.split(".")[-1], object())
            sys.modules[name] = m
        rc = importlib.import_module("agents.rex_companion")
        self._attach_logger(rc)

        self._responses.append(
            _FakeResponse(
                _StopReason.END_TURN,
                _FakeUsage(120, 15, 0, 135),
                structured=None,
                text_val="Rawr!",
            )
        )
        asyncio.run(
            rc._run_rex_turn("My private child question", "hero_1", "HH1", {}, {}, None)
        )

        events = self._usage_events()
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["feature"], "rex_companion_agy")
        self.assertEqual(events[0]["severity"], "WARNING")
        self.assertEqual(events[0]["fallbackUsed"], True)
        self.assertEqual(events[0]["outcome"], "empty_structured_output")
        self.assertIsInstance(events[0]["latencyMs"], int)
        self.assertNotIn("My private child question", self._stream.getvalue())

    def test_proactive_bedtime_and_morning_all_outcomes(self):
        proactive = importlib.import_module("triggers.proactive")
        self._telemetry_logger.handlers = [self._handler]
        self._telemetry_logger.setLevel(logging.INFO)
        self._telemetry_logger.propagate = False

        for trigger_type, expected_feature in (
            ("bedtime_checkin", "proactive_bedtime_checkin_agy"),
            ("morning_streak", "proactive_morning_streak_agy"),
        ):
            with self.subTest(trigger_type=trigger_type):
                self._stream.truncate(0)
                self._stream.seek(0)
                self._responses.extend(
                    [
                        _FakeResponse(
                            _StopReason.END_TURN,
                            _FakeUsage(40, 20, 0, 60),
                            structured={
                                "reply": "Great job hero!",
                                "emotion": "excited",
                                "voice_tone": "energetic",
                            },
                        ),
                        _FakeResponse(
                            _StopReason.MAX_OUTPUT_TOKENS_EXCEEDED,
                            _FakeUsage(45, 300, 0, 345),
                            structured=None,
                        ),
                        _FakeResponse(
                            _StopReason.END_TURN,
                            _FakeUsage(42, 0, 0, 42),
                            structured=None,
                        ),
                        RuntimeError("proactive model timeout"),
                    ]
                )

                ok_res = asyncio.run(
                    proactive.evaluate_proactive_trigger(
                        trigger_type=trigger_type,
                        hero_name="SecretHeroName",
                        streak=4,
                        brushed_evening_today=False,
                        brushed_morning_today=False,
                    )
                )
                budget_res = asyncio.run(
                    proactive.evaluate_proactive_trigger(
                        trigger_type=trigger_type,
                        hero_name="SecretHeroName",
                        streak=4,
                        brushed_evening_today=False,
                        brushed_morning_today=False,
                    )
                )
                empty_res = asyncio.run(
                    proactive.evaluate_proactive_trigger(
                        trigger_type=trigger_type,
                        hero_name="SecretHeroName",
                        streak=4,
                        brushed_evening_today=False,
                        brushed_morning_today=False,
                    )
                )
                err_res = asyncio.run(
                    proactive.evaluate_proactive_trigger(
                        trigger_type=trigger_type,
                        hero_name="SecretHeroName",
                        streak=4,
                        brushed_evening_today=False,
                        brushed_morning_today=False,
                    )
                )

                self.assertFalse(ok_res.degraded)
                self.assertTrue(budget_res.degraded)
                self.assertEqual(budget_res.fallback_reason, "budget_exceeded")
                self.assertTrue(empty_res.degraded)
                self.assertEqual(empty_res.fallback_reason, "empty_structured_output")
                self.assertTrue(err_res.degraded)
                self.assertEqual(err_res.fallback_reason, "exception:RuntimeError")

                events = self._usage_events()
                self.assertEqual(len(events), 4)

                # 1. Success
                self.assertEqual(events[0]["feature"], expected_feature)
                self.assertEqual(events[0]["severity"], "INFO")
                self.assertEqual(events[0]["outcome"], "ok")
                self.assertFalse(events[0]["budgetExceeded"])
                self.assertFalse(events[0]["fallbackUsed"])
                self.assertEqual(events[0]["promptTokenCount"], 40)
                self.assertEqual(events[0]["candidatesTokenCount"], 20)
                self.assertEqual(events[0]["totalTokenCount"], 60)
                self.assertIsInstance(events[0]["latencyMs"], int)

                # 2. Budget breach
                self.assertEqual(events[1]["feature"], expected_feature)
                self.assertEqual(events[1]["severity"], "WARNING")
                self.assertEqual(events[1]["outcome"], "budget_exceeded")
                self.assertTrue(events[1]["budgetExceeded"])
                self.assertTrue(events[1]["fallbackUsed"])
                self.assertEqual(events[1]["stopReason"], "MAX_OUTPUT_TOKENS_EXCEEDED")

                # 3. Empty structured output
                self.assertEqual(events[2]["feature"], expected_feature)
                self.assertEqual(events[2]["severity"], "WARNING")
                self.assertEqual(events[2]["outcome"], "empty_structured_output")
                self.assertFalse(events[2]["budgetExceeded"])
                self.assertTrue(events[2]["fallbackUsed"])

                # 4. Exception
                self.assertEqual(events[3]["feature"], expected_feature)
                self.assertEqual(events[3]["severity"], "WARNING")
                self.assertEqual(events[3]["outcome"], "error")
                self.assertEqual(events[3]["errorCode"], "RuntimeError")
                self.assertFalse(events[3]["budgetExceeded"])
                self.assertTrue(events[3]["fallbackUsed"])

                self.assertNotIn("SecretHeroName", self._stream.getvalue())

    def test_proactive_skips_gemini_usage_when_no_ai_call(self):
        proactive = importlib.import_module("triggers.proactive")
        self._telemetry_logger.handlers = [self._handler]
        self._telemetry_logger.setLevel(logging.INFO)
        self._telemetry_logger.propagate = False

        brushed_res = asyncio.run(
            proactive.evaluate_proactive_trigger(
                trigger_type="bedtime_checkin",
                hero_name="Leo",
                streak=3,
                brushed_evening_today=True,
                brushed_morning_today=True,
            )
        )
        recap_res = asyncio.run(
            proactive.evaluate_proactive_trigger(
                trigger_type="weekly_recap",
                hero_name="Leo",
                streak=3,
                brushed_evening_today=False,
                brushed_morning_today=True,
                completed_quests_count=5,
            )
        )
        self.assertFalse(brushed_res.should_notify)
        self.assertEqual(recap_res.trigger_type, "weekly_recap")
        self.assertEqual(self._usage_events(), [])


if __name__ == "__main__":
    unittest.main()
