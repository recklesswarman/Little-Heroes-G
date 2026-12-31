"""Shared single-turn structured-output AGY agent runner and telemetry helper.

Centralizes timer tracking, budget stop-reason checks, structured payload
extraction/validation, and single-emission ``log_agy_usage`` telemetry across
single-turn structured-output AGY workflows.

Intentionally avoids top-level ``google.antigravity`` and ``agents.__init__``
imports so standalone modules (such as ``triggers/proactive.py``) and isolated
unit tests can import this helper without full agent package dependencies.
"""

from __future__ import annotations

from dataclasses import dataclass
import importlib.util
import logging
from pathlib import Path
import sys
from typing import Any, Generic, Literal, TypeVar
from collections.abc import Callable

from gemma_client import (
    QUICK_TIMEOUT_SECONDS,
    REPORT_TIMEOUT_SECONDS,
    gemma_json,
    kids_use_gemma,
)

try:
    from agents.telemetry import (
        is_budget_stop_reason,
        log_agy_usage,
        start_timer,
    )
except Exception:  # pragma: no cover - standalone import without agents package deps
    _telemetry_name = "_structured_runner_telemetry"
    _telemetry_mod = sys.modules.get(_telemetry_name)
    if _telemetry_mod is None:
        _telemetry_path = Path(__file__).resolve().parent / "telemetry.py"
        _telemetry_spec = importlib.util.spec_from_file_location(
            _telemetry_name, _telemetry_path
        )
        if _telemetry_spec is None or _telemetry_spec.loader is None:
            raise
        _telemetry_mod = importlib.util.module_from_spec(_telemetry_spec)
        sys.modules[_telemetry_name] = _telemetry_mod
        _telemetry_spec.loader.exec_module(_telemetry_mod)
    is_budget_stop_reason = _telemetry_mod.is_budget_stop_reason
    log_agy_usage = _telemetry_mod.log_agy_usage
    start_timer = _telemetry_mod.start_timer

T = TypeVar("T")

StructuredAgentOutcome = Literal[
    "ok",
    "budget_exceeded",
    "empty_structured_output",
    "error",
]


@dataclass(frozen=True)
class StructuredAgentResult(Generic[T]):
    """Typed outcome of a single-turn structured-output AGY invocation."""

    output: T | None
    outcome: StructuredAgentOutcome
    fallback_reason: str | None = None
    exception: Exception | None = None

    @property
    def ok(self) -> bool:
        return self.outcome == "ok" and self.output is not None


async def run_structured_agent(
    config: Any,
    prompt: str,
    response_model: Callable[..., T],
    *,
    feature: str,
    model_name: str,
    target_logger: logging.Logger,
    agent_cls: Any,
) -> StructuredAgentResult[T]:
    """Run a single-turn structured-output AGY agent with canonical telemetry.

    Emits exactly one ``gemini_usage`` log per invocation across ``ok``,
    ``budget_exceeded``, ``empty_structured_output``, and ``error`` outcomes.
    On exception, passes ``resp`` (which is ``None`` if ``chat()`` failed, or
    preserves token counts if parsing/validation failed) and ``target_logger``.
    """
    if kids_use_gemma():
        # The parent's report is long, and the web server's relay waits 45 seconds for it.
        is_report = feature == "parent_intelligence_agy"
        try:
            data = await gemma_json(
                str(getattr(config, "system_instructions", "") or ""),
                prompt,
                response_model,
                max_tokens=2000 if is_report else 900,
                # The others that come here are battle coach and proactive.
                timeout=REPORT_TIMEOUT_SECONDS if is_report else QUICK_TIMEOUT_SECONDS,
            )
            return StructuredAgentResult(output=response_model(**data), outcome="ok")
        except Exception as exc:  # noqa: BLE001
            target_logger.warning(
                "Gemma could not answer",
                extra={
                    "event": "gemma_failed",
                    "feature": feature,
                    "errorType": type(exc).__name__,
                },
            )
            return StructuredAgentResult(
                output=None,
                outcome="error",
                fallback_reason=f"exception:{type(exc).__name__}",
                exception=exc,
            )

    elapsed = start_timer()
    usage_logged = False
    resp: Any = None
    try:
        async with agent_cls(config) as agent:
            resp = await agent.chat(prompt)
            latency_ms = elapsed()
            budget_exceeded = is_budget_stop_reason(getattr(resp, "stop_reason", None))
            answered = await resp.structured_output() if not budget_exceeded else None
            if answered and not budget_exceeded:
                parsed = response_model(**answered)
                log_agy_usage(
                    resp,
                    feature=feature,
                    model_name=model_name,
                    latency_ms=latency_ms,
                    budget_exceeded=False,
                    fallback_used=False,
                    outcome="ok",
                    target_logger=target_logger,
                )
                usage_logged = True
                return StructuredAgentResult(
                    output=parsed,
                    outcome="ok",
                )

            outcome: StructuredAgentOutcome = (
                "budget_exceeded" if budget_exceeded else "empty_structured_output"
            )
            log_agy_usage(
                resp,
                feature=feature,
                model_name=model_name,
                latency_ms=latency_ms,
                budget_exceeded=budget_exceeded,
                fallback_used=True,
                outcome=outcome,
                target_logger=target_logger,
            )
            usage_logged = True
            return StructuredAgentResult(
                output=None,
                outcome=outcome,
                fallback_reason=outcome,
            )
    except Exception as exc:
        if not usage_logged:
            log_agy_usage(
                resp,
                feature=feature,
                model_name=model_name,
                latency_ms=elapsed(),
                budget_exceeded=False,
                fallback_used=True,
                outcome="error",
                error_code=type(exc).__name__,
                target_logger=target_logger,
            )
            usage_logged = True
        return StructuredAgentResult(
            output=None,
            outcome="error",
            fallback_reason=f"exception:{type(exc).__name__}",
            exception=exc,
        )
