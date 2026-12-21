"""Shared structured JSON telemetry for Little Heroes Python AGY agents.

Emits canonical `gemini_usage` JSON events compatible with Cloud Logging and
aligned with `shared/storyEngine/geminiUsage.js`. Never logs prompts, child
messages, model replies, audio payloads, or PII.
"""

from __future__ import annotations

import json
import logging
import sys
import time
from typing import Any, Callable, Optional

_DEFAULT_LOGGER = logging.getLogger("little_heroes.agy.telemetry")

BUDGET_STOP_REASON_NAMES = frozenset(
    {
        "MAX_MODEL_CALLS_EXCEEDED",
        "MAX_TOOL_CALLS_EXCEEDED",
        "MAX_INPUT_TOKENS_EXCEEDED",
        "MAX_OUTPUT_TOKENS_EXCEEDED",
        "MAX_TOTAL_TOKENS_EXCEEDED",
    }
)

WARNING_STOP_REASON_NAMES = BUDGET_STOP_REASON_NAMES | frozenset(
    {
        "SAFETY",
        "RECITATION",
        "BLOCKLIST",
        "PROHIBITED_CONTENT",
        "SPII",
        "MAX_TOKENS",
    }
)


def start_timer(clock: Callable[[], float] = time.monotonic) -> Callable[[], int]:
    """Return a zero-argument callable yielding elapsed milliseconds."""
    try:
        started = clock()
    except Exception:  # noqa: BLE001
        started = time.monotonic()

    def _elapsed_ms() -> int:
        try:
            delta_ms = (clock() - started) * 1000.0
            if delta_ms != delta_ms:  # NaN check
                return 0
            return max(0, int(round(delta_ms)))
        except Exception:  # noqa: BLE001
            return 0

    return _elapsed_ms


def extract_agy_token_counts(response: Any) -> dict[str, Optional[int]]:
    """Safely extract token counts from an AGY response without raising."""
    usage = getattr(response, "usage", None) or getattr(
        response, "usage_metadata", None
    )
    if usage is None:
        return {
            "promptTokenCount": None,
            "candidatesTokenCount": None,
            "thoughtsTokenCount": None,
            "totalTokenCount": None,
        }

    def _read_int(*keys: str) -> Optional[int]:
        for key in keys:
            val = (
                usage.get(key) if isinstance(usage, dict) else getattr(usage, key, None)
            )
            if isinstance(val, (int, float)) and not isinstance(val, bool):
                return int(val)
        return None

    return {
        "promptTokenCount": _read_int(
            "prompt_token_count", "promptTokenCount", "input_tokens", "inputTokens"
        ),
        "candidatesTokenCount": _read_int(
            "candidates_token_count",
            "candidatesTokenCount",
            "output_tokens",
            "outputTokens",
        ),
        "thoughtsTokenCount": _read_int(
            "thoughts_token_count",
            "thoughtsTokenCount",
            "thought_tokens",
            "thoughtTokens",
        ),
        "totalTokenCount": _read_int(
            "total_token_count", "totalTokenCount", "total_tokens", "totalTokens"
        ),
    }


def serialize_stop_reason(stop_reason: Any) -> Optional[str]:
    """Serialize an AGY StopReason enum or string into a short string."""
    if stop_reason is None:
        return None
    val = getattr(stop_reason, "value", None)
    if isinstance(val, str) and val:
        return val
    name = getattr(stop_reason, "name", None)
    if isinstance(name, str) and name:
        return name
    return str(stop_reason)


def is_budget_stop_reason(stop_reason: Any) -> bool:
    """Return True if the AGY stop reason indicates a budget limit breach."""
    serialized = serialize_stop_reason(stop_reason)
    if not serialized:
        return False
    normalized = serialized.upper()
    if normalized in BUDGET_STOP_REASON_NAMES:
        return True
    # Also handle enum reprs like "StopReason.MAX_TOTAL_TOKENS_EXCEEDED"
    suffix = normalized.rsplit(".", 1)[-1]
    return suffix in BUDGET_STOP_REASON_NAMES


def log_agy_usage(
    response: Any,
    *,
    feature: str,
    model_name: str,
    latency_ms: Optional[float] = None,
    budget_exceeded: Optional[bool] = None,
    fallback_used: bool = False,
    input_mode: Optional[str] = None,
    outcome: Optional[str] = None,
    error_code: Optional[str] = None,
    target_logger: Optional[logging.Logger] = None,
) -> Optional[dict[str, Any]]:
    """Emit one canonical structured JSON `gemini_usage` log for a Python AGY call.

    Elevates severity to WARNING whenever budget_exceeded is True, fallback_used is True,
    or stopReason indicates a budget breach, safety block, or token truncation.
    Never logs prompts, child text, replies, or PII, and never raises.
    """
    try:
        tokens = extract_agy_token_counts(response)
        stop_reason_str = serialize_stop_reason(getattr(response, "stop_reason", None))
        is_budget = (
            bool(budget_exceeded)
            if budget_exceeded is not None
            else is_budget_stop_reason(getattr(response, "stop_reason", None))
        )
        is_fallback = bool(fallback_used)
        stop_suffix = (
            stop_reason_str.upper().rsplit(".", 1)[-1] if stop_reason_str else ""
        )
        is_warning = (
            is_budget or is_fallback or (stop_suffix in WARNING_STOP_REASON_NAMES)
        )
        severity = "WARNING" if is_warning else "INFO"

        normalized_latency: Optional[int] = None
        if isinstance(latency_ms, (int, float)) and not isinstance(latency_ms, bool):
            normalized_latency = max(0, int(round(latency_ms)))

        payload: dict[str, Any] = {
            "event": "gemini_usage",
            "runtime": "python_agy",
            "feature": str(feature or "unknown")[:64],
            "model": str(model_name or "unknown")[:64],
            "stopReason": stop_reason_str,
            "budgetExceeded": is_budget,
            "fallbackUsed": is_fallback,
            "latencyMs": normalized_latency,
            **tokens,
        }
        if isinstance(input_mode, str) and input_mode:
            payload["inputMode"] = input_mode[:64]
        if isinstance(outcome, str) and outcome:
            payload["outcome"] = outcome[:64]
        if error_code is not None and str(error_code):
            payload["errorCode"] = str(error_code)[:64]

        log_obj = target_logger or _DEFAULT_LOGGER
        if log_obj.hasHandlers() or logging.getLogger().hasHandlers():
            if is_warning:
                log_obj.warning("Gemini usage", extra=payload)
            else:
                log_obj.info("Gemini usage", extra=payload)
        else:
            line = json.dumps(
                {
                    "severity": severity,
                    "message": "Gemini usage",
                    "service": "little-heroes-agy",
                    **payload,
                },
                separators=(",", ":"),
            )
            sys.stdout.write(line + "\n")
            sys.stdout.flush()
        return {"severity": severity, **payload}
    except Exception:  # noqa: BLE001
        return None
