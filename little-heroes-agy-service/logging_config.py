"""Stdlib-only Cloud Logging JSON formatter and Uvicorn log config."""

from __future__ import annotations

import contextvars
import json
import logging
import logging.config
import os
import re
import traceback
from typing import Any

SERVICE_NAME = os.environ.get("K_SERVICE") or "little-heroes-agy-service"

request_id_var: contextvars.ContextVar[str | None] = contextvars.ContextVar(
    "request_id", default=None
)
trace_var: contextvars.ContextVar[str | None] = contextvars.ContextVar(
    "trace", default=None
)
trace_id_var: contextvars.ContextVar[str | None] = contextvars.ContextVar(
    "trace_id", default=None
)
span_id_var: contextvars.ContextVar[str | None] = contextvars.ContextVar(
    "span_id", default=None
)

_REDACTED_KEY_RE = re.compile(
    r"^(authorization|cookie|set-cookie|pin|newpin|currentpin|parentpin|password|passcode|"
    r"token|secret|apikey|api_key|credential|credentials|passkey|assertion|attestation|"
    r"transcript|usertranscript|user_transcript|audio|audiobytes|audio_bytes|"
    r"childmessage|child_message|messagetext|message_text|prompt|"
    r"email|childname|child_name|kidname|kid_name|idtoken|id_token|x-api-key|usermessage|user_message|"
    r"text|transcripttext|reply|audiobase64|audio_base64|"
    r"code|householdcode|household_code|synccode|sync_code|householdsynccode|householdid|household_id)$",
    re.IGNORECASE,
)

_STANDARD_RECORD_ATTRS = frozenset(
    {
        "name",
        "msg",
        "args",
        "levelname",
        "levelno",
        "pathname",
        "filename",
        "module",
        "exc_info",
        "exc_text",
        "stack_info",
        "lineno",
        "funcName",
        "created",
        "msecs",
        "relativeCreated",
        "thread",
        "threadName",
        "processName",
        "process",
        "message",
        "asctime",
        "taskName",
    }
)

_SEVERITY_MAP = {
    "DEBUG": "DEBUG",
    "INFO": "INFO",
    "WARNING": "WARNING",
    "WARN": "WARNING",
    "ERROR": "ERROR",
    "CRITICAL": "CRITICAL",
    "FATAL": "CRITICAL",
}


def redact_fields(value: Any, depth: int = 0) -> Any:
    if value is None or isinstance(value, (bool, int, float, str)):
        return value
    if depth > 4:
        return "[Truncated]"
    if isinstance(value, BaseException):
        return {"name": type(value).__name__, "message": str(value)[:300]}
    if isinstance(value, (list, tuple)):
        return [redact_fields(item, depth + 1) for item in value[:20]]
    if isinstance(value, dict):
        out: dict[str, Any] = {}
        for k, v in value.items():
            key = str(k)
            if _REDACTED_KEY_RE.match(key):
                out[key] = "[REDACTED]"
            else:
                out[key] = redact_fields(v, depth + 1)
        return out
    return str(value)[:300]


class CloudLoggingJsonFormatter(logging.Formatter):
    """Formats every Python and Uvicorn log record as a single-line Cloud Logging JSON object."""

    def __init__(self, service: str | None = None) -> None:
        super().__init__()
        self.service = service or SERVICE_NAME

    def format(self, record: logging.LogRecord) -> str:
        severity = _SEVERITY_MAP.get(record.levelname.upper(), "INFO")
        message = record.getMessage()

        extra_fields: dict[str, Any] = {}
        for key, val in record.__dict__.items():
            if key in _STANDARD_RECORD_ATTRS or key.startswith("_"):
                continue
            extra_fields[key] = val

        safe_extra = redact_fields(extra_fields)
        if not isinstance(safe_extra, dict):
            safe_extra = {}

        req_id = safe_extra.pop("requestId", None)
        if req_id is None:
            req_id = request_id_var.get()

        status = safe_extra.pop("status", None)
        latency_ms = safe_extra.pop("latencyMs", None)
        event = safe_extra.pop("event", None) or "log"

        payload: dict[str, Any] = {
            "severity": severity,
            "message": message,
            "service": self.service,
            "event": str(event),
            "requestId": req_id,
            "status": status,
            "latencyMs": latency_ms,
            "logger": record.name,
        }
        payload.update(safe_extra)

        trace_id = trace_id_var.get()
        if trace_id and "traceId" not in payload:
            payload["traceId"] = trace_id

        span_id = span_id_var.get()
        if span_id and "spanId" not in payload:
            payload["spanId"] = span_id

        trace = trace_var.get()
        if trace and "logging.googleapis.com/trace" not in payload:
            payload["logging.googleapis.com/trace"] = trace

        if record.exc_info and record.exc_info[0] is not None:
            exc_type, exc_val, exc_tb = record.exc_info
            payload["errorType"] = exc_type.__name__
            payload["errorMessage"] = str(exc_val)[:300]
            tb_lines = traceback.format_exception(exc_type, exc_val, exc_tb)
            payload["traceback"] = "".join(tb_lines)[-2000:]

        return json.dumps(
            payload, default=str, ensure_ascii=False, separators=(",", ":")
        )


def build_uvicorn_log_config(level: str | None = None) -> dict[str, Any]:
    log_level = (level or os.environ.get("LOG_LEVEL") or "INFO").upper()
    return {
        "version": 1,
        "disable_existing_loggers": False,
        "formatters": {
            "json": {
                "()": "logging_config.CloudLoggingJsonFormatter",
            }
        },
        "handlers": {
            "default": {
                "class": "logging.StreamHandler",
                "stream": "ext://sys.stdout",
                "formatter": "json",
            }
        },
        "root": {
            "level": log_level,
            "handlers": ["default"],
        },
        "loggers": {
            "uvicorn": {
                "level": log_level,
                "handlers": ["default"],
                "propagate": False,
            },
            "uvicorn.error": {
                "level": log_level,
                "handlers": ["default"],
                "propagate": False,
            },
            "uvicorn.access": {
                "level": log_level,
                "handlers": ["default"],
                "propagate": False,
            },
        },
    }


def configure_logging(level: str | None = None) -> None:
    logging.config.dictConfig(build_uvicorn_log_config(level))
