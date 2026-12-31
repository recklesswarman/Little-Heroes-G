"""Gemma through the image Worker's POST /text, for every text when KIDS_TEXT_AI=gemma.

With the setting on, Google is never asked instead: a failure raises, and the caller answers with its ready-made
line. TEXT_API_SECRET is the Worker's secret.
"""

from __future__ import annotations

import asyncio
import json
import os
import re
from typing import Any

DEFAULT_WORKER_URL = "https://little-heroes-free-image-api.recklesswarman.workers.dev"
# A child is waiting. The web server's relay gives up after 20 seconds for chat and 10
# for battle-coach and proactive, so these stay under it and the friendly line arrives.
CHAT_TIMEOUT_SECONDS = 15.0
QUICK_TIMEOUT_SECONDS = 7.0
# A parent's report: the relay gives up after 45 seconds.
REPORT_TIMEOUT_SECONDS = 40.0


def kids_use_gemma() -> bool:
    return os.environ.get("KIDS_TEXT_AI", "").strip().lower() == "gemma"


async def gemma_json(
    system: str,
    prompt: str,
    schema: Any,
    *,
    max_tokens: int = 600,
    timeout: float = CHAT_TIMEOUT_SECONDS,
) -> dict[str, Any]:
    """One answer as a JSON object shaped like the pydantic model `schema`."""
    secret = os.environ.get("TEXT_API_SECRET", "").strip()
    if not secret:
        raise RuntimeError("TEXT_API_SECRET is not set")
    base = os.environ.get("CLOUDFLARE_IMAGE_API_URL", "").strip() or DEFAULT_WORKER_URL
    wanted = json.dumps(schema.model_json_schema())
    # Only needed once Gemma is switched on.
    import httpx

    async with httpx.AsyncClient(timeout=timeout) as client:
        # httpx times each step on its own; this bounds the whole call.
        request = client.post(
            f"{base.rstrip('/')}/text",
            headers={"Authorization": f"Bearer {secret}"},
            json={
                "messages": [
                    {
                        "role": "system",
                        "content": f"{system}\nAnswer only with JSON matching this schema: {wanted}",
                    },
                    {"role": "user", "content": prompt},
                ],
                "max_completion_tokens": max_tokens,
                "temperature": 0.7,
                "response_format": {"type": "json_object"},
            },
        )
        response = await asyncio.wait_for(request, timeout)
        response.raise_for_status()
    text = response.json()["result"]["choices"][0]["message"]["content"]
    data = json.loads(re.sub(r"^\s*```(?:json)?|```\s*$", "", text))
    if not isinstance(data, dict):
        raise ValueError("the answer is not an object")
    return data
