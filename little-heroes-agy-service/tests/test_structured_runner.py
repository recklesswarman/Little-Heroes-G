"""Direct unit tests for agents.structured_runner.run_structured_agent."""

from __future__ import annotations

import asyncio
import enum
import importlib.util
import io
import json
import logging
import os
import sys
import unittest
from typing import Any

from pydantic import BaseModel

SERVICE_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if SERVICE_ROOT not in sys.path:
    sys.path.insert(0, SERVICE_ROOT)

from logging_config import CloudLoggingJsonFormatter  # noqa: E402

# Load structured_runner standalone without importing agents/__init__.py or google.antigravity.
_RUNNER_MOD_NAME = "_test_structured_runner_standalone"
_runner_spec = importlib.util.spec_from_file_location(
    _RUNNER_MOD_NAME,
    os.path.join(SERVICE_ROOT, "agents", "structured_runner.py"),
)
assert _runner_spec and _runner_spec.loader
_runner_mod = importlib.util.module_from_spec(_runner_spec)
sys.modules[_RUNNER_MOD_NAME] = _runner_mod
_runner_spec.loader.exec_module(_runner_mod)
run_structured_agent = _runner_mod.run_structured_agent
StructuredAgentResult = _runner_mod.StructuredAgentResult


class _StopReason(enum.Enum):
    END_TURN = "END_TURN"
    MAX_OUTPUT_TOKENS_EXCEEDED = "MAX_OUTPUT_TOKENS_EXCEEDED"


class _FakeUsage:
    def __init__(self, p: int, c: int, t: int, tot: int):
        self.prompt_token_count = p
        self.candidates_token_count = c
        self.thoughts_token_count = t
        self.total_token_count = tot


class _SampleModel(BaseModel):
    message: str
    score: int


class _FakeResponse:
    def __init__(
        self,
        stop_reason: Any,
        usage: Any,
        *,
        structured: Any = None,
        structured_exc: Exception | None = None,
    ):
        self.stop_reason = stop_reason
        self.usage = usage
        self._structured = structured
        self._structured_exc = structured_exc
        self.structured_output_called = False

    async def structured_output(self) -> Any:
        self.structured_output_called = True
        if self._structured_exc is not None:
            raise self._structured_exc
        return self._structured


class TestRunStructuredAgent(unittest.TestCase):
    def setUp(self) -> None:
        self._stream = io.StringIO()
        self._handler = logging.StreamHandler(self._stream)
        self._handler.setFormatter(CloudLoggingJsonFormatter())
        self._logger = logging.getLogger("little_heroes.test_structured_runner")
        self._logger.handlers = [self._handler]
        self._logger.setLevel(logging.INFO)
        self._logger.propagate = False

    def _usage_events(self) -> list[dict[str, Any]]:
        return [
            json.loads(line)
            for line in self._stream.getvalue().splitlines()
            if line.strip() and json.loads(line).get("event") == "gemini_usage"
        ]

    def _make_agent_cls(
        self,
        response: Any,
        *,
        exit_exc: Exception | None = None,
    ) -> type:
        class _FakeAgent:
            def __init__(self, cfg: Any):
                self.cfg = cfg

            async def __aenter__(self) -> _FakeAgent:
                return self

            async def __aexit__(self, *args: Any) -> bool:
                if exit_exc is not None:
                    raise exit_exc
                return False

            async def chat(self, prompt: str) -> Any:
                if isinstance(response, Exception):
                    raise response
                return response

        return _FakeAgent

    def test_ok_outcome_parses_model_and_emits_info_usage(self) -> None:
        resp = _FakeResponse(
            _StopReason.END_TURN,
            _FakeUsage(40, 20, 5, 65),
            structured={"message": "Great job!", "score": 95},
        )
        result = asyncio.run(
            run_structured_agent(
                {"model": "gemini-3.8-flash"},
                "Say hello",
                _SampleModel,
                feature="sample_feature_agy",
                model_name="gemini-3.8-flash",
                target_logger=self._logger,
                agent_cls=self._make_agent_cls(resp),
            )
        )

        self.assertIsInstance(result, StructuredAgentResult)
        self.assertTrue(result.ok)
        self.assertEqual(result.outcome, "ok")
        self.assertIsNone(result.fallback_reason)
        self.assertIsNone(result.exception)
        assert result.output is not None
        self.assertEqual(result.output.message, "Great job!")
        self.assertEqual(result.output.score, 95)

        events = self._usage_events()
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["severity"], "INFO")
        self.assertEqual(events[0]["feature"], "sample_feature_agy")
        self.assertEqual(events[0]["outcome"], "ok")
        self.assertFalse(events[0]["budgetExceeded"])
        self.assertFalse(events[0]["fallbackUsed"])
        self.assertEqual(events[0]["promptTokenCount"], 40)
        self.assertEqual(events[0]["candidatesTokenCount"], 20)
        self.assertEqual(events[0]["thoughtsTokenCount"], 5)
        self.assertEqual(events[0]["totalTokenCount"], 65)

    def test_budget_exceeded_skips_structured_output_and_emits_warning(self) -> None:
        resp = _FakeResponse(
            _StopReason.MAX_OUTPUT_TOKENS_EXCEEDED,
            _FakeUsage(100, 300, 0, 400),
            structured={"message": "ignored", "score": 1},
        )
        result = asyncio.run(
            run_structured_agent(
                {"model": "gemini-3.8-flash"},
                "Say hello",
                _SampleModel,
                feature="sample_feature_agy",
                model_name="gemini-3.8-flash",
                target_logger=self._logger,
                agent_cls=self._make_agent_cls(resp),
            )
        )

        self.assertFalse(result.ok)
        self.assertIsNone(result.output)
        self.assertEqual(result.outcome, "budget_exceeded")
        self.assertEqual(result.fallback_reason, "budget_exceeded")
        self.assertIsNone(result.exception)
        self.assertFalse(resp.structured_output_called)

        events = self._usage_events()
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["severity"], "WARNING")
        self.assertEqual(events[0]["outcome"], "budget_exceeded")
        self.assertTrue(events[0]["budgetExceeded"])
        self.assertTrue(events[0]["fallbackUsed"])
        self.assertEqual(events[0]["stopReason"], "MAX_OUTPUT_TOKENS_EXCEEDED")

    def test_empty_structured_output_emits_warning(self) -> None:
        payloads: tuple[Any, ...] = (None, {})
        for payload in payloads:
            with self.subTest(payload=payload):
                self._stream.truncate(0)
                self._stream.seek(0)
                resp = _FakeResponse(
                    _StopReason.END_TURN,
                    _FakeUsage(30, 0, 0, 30),
                    structured=payload,
                )
                result = asyncio.run(
                    run_structured_agent(
                        {"model": "gemini-3.8-flash"},
                        "Say hello",
                        _SampleModel,
                        feature="sample_feature_agy",
                        model_name="gemini-3.8-flash",
                        target_logger=self._logger,
                        agent_cls=self._make_agent_cls(resp),
                    )
                )

                self.assertFalse(result.ok)
                self.assertIsNone(result.output)
                self.assertEqual(result.outcome, "empty_structured_output")
                self.assertEqual(result.fallback_reason, "empty_structured_output")
                self.assertIsNone(result.exception)

                events = self._usage_events()
                self.assertEqual(len(events), 1)
                self.assertEqual(events[0]["severity"], "WARNING")
                self.assertEqual(events[0]["outcome"], "empty_structured_output")
                self.assertFalse(events[0]["budgetExceeded"])
                self.assertTrue(events[0]["fallbackUsed"])

    def test_error_before_chat_returns_logs_none_response(self) -> None:
        boom = RuntimeError("upstream timeout")
        result = asyncio.run(
            run_structured_agent(
                {"model": "gemini-3.8-flash"},
                "Say hello",
                _SampleModel,
                feature="sample_feature_agy",
                model_name="gemini-3.8-flash",
                target_logger=self._logger,
                agent_cls=self._make_agent_cls(boom),
            )
        )

        self.assertFalse(result.ok)
        self.assertIsNone(result.output)
        self.assertEqual(result.outcome, "error")
        self.assertEqual(result.fallback_reason, "exception:RuntimeError")
        self.assertIs(result.exception, boom)

        events = self._usage_events()
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["severity"], "WARNING")
        self.assertEqual(events[0]["outcome"], "error")
        self.assertEqual(events[0]["errorCode"], "RuntimeError")
        self.assertIsNone(events[0]["promptTokenCount"])
        self.assertIsNone(events[0]["totalTokenCount"])

    def test_validation_error_after_chat_preserves_token_counts(self) -> None:
        resp = _FakeResponse(
            _StopReason.END_TURN,
            _FakeUsage(55, 25, 0, 80),
            structured={"message": "Missing required score"},
        )
        result = asyncio.run(
            run_structured_agent(
                {"model": "gemini-3.8-flash"},
                "Say hello",
                _SampleModel,
                feature="sample_feature_agy",
                model_name="gemini-3.8-flash",
                target_logger=self._logger,
                agent_cls=self._make_agent_cls(resp),
            )
        )

        self.assertFalse(result.ok)
        self.assertIsNone(result.output)
        self.assertEqual(result.outcome, "error")
        self.assertEqual(result.fallback_reason, "exception:ValidationError")
        self.assertIsNotNone(result.exception)

        events = self._usage_events()
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["severity"], "WARNING")
        self.assertEqual(events[0]["outcome"], "error")
        self.assertEqual(events[0]["errorCode"], "ValidationError")
        self.assertEqual(events[0]["promptTokenCount"], 55)
        self.assertEqual(events[0]["candidatesTokenCount"], 25)
        self.assertEqual(events[0]["totalTokenCount"], 80)

    def test_usage_logged_guard_prevents_duplicate_log_on_aexit_error(self) -> None:
        resp = _FakeResponse(
            _StopReason.END_TURN,
            _FakeUsage(20, 10, 0, 30),
            structured={"message": "ok", "score": 100},
        )
        exit_boom = RuntimeError("cleanup error")
        result = asyncio.run(
            run_structured_agent(
                {"model": "gemini-3.8-flash"},
                "Say hello",
                _SampleModel,
                feature="sample_feature_agy",
                model_name="gemini-3.8-flash",
                target_logger=self._logger,
                agent_cls=self._make_agent_cls(resp, exit_exc=exit_boom),
            )
        )

        self.assertFalse(result.ok)
        self.assertEqual(result.outcome, "error")
        self.assertIs(result.exception, exit_boom)
        events = self._usage_events()
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["outcome"], "ok")


if __name__ == "__main__":
    unittest.main()
