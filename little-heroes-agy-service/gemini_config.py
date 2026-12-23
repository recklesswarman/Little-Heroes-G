"""Shared Gemini and Vertex AI environment configuration helper for AGY agents."""

from __future__ import annotations

import os
from typing import Any, NamedTuple

DEFAULT_VERTEX_MODEL = "gemini-2.5-flash"
DEFAULT_API_KEY_MODEL = "gemini-3.8-flash"
DEFAULT_PROJECT_ID = "little-heroes-quest-8842"
DEFAULT_LOCATION = "us-central1"


class GeminiConfig(NamedTuple):
    """Resolved Gemini model and authentication configuration."""

    use_vertex: bool
    model_name: str
    auth_kwargs: dict[str, Any]


def resolve_gemini_config() -> GeminiConfig:
    """Resolve Vertex mode, model name, and auth kwargs dynamically from ``os.environ``."""
    use_vertex = os.environ.get("USE_VERTEX", "false").lower() in (
        "true",
        "1",
    ) or not os.environ.get("GEMINI_API_KEY")
    model_name = os.environ.get(
        "GEMINI_MODEL",
        DEFAULT_VERTEX_MODEL if use_vertex else DEFAULT_API_KEY_MODEL,
    )
    auth_kwargs: dict[str, Any] = (
        {
            "vertex": True,
            "project": os.environ.get(
                "GOOGLE_CLOUD_PROJECT",
                os.environ.get("PROJECT_ID", DEFAULT_PROJECT_ID),
            ),
            "location": os.environ.get("GOOGLE_CLOUD_LOCATION", DEFAULT_LOCATION),
        }
        if use_vertex
        else {"api_key": os.environ.get("GEMINI_API_KEY")}
    )
    return GeminiConfig(
        use_vertex=use_vertex,
        model_name=model_name,
        auth_kwargs=auth_kwargs,
    )
