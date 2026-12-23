"""
tools/memory_tools.py
──────────────────────
Long-term Rex memory tools. Facts are stored in two places:
  1. ToolContext in-memory state  — fast, survives this session
  2. Firestore via persistence module — survives process restarts

The hero_id, household_id and previously saved memory are seeded by the
endpoint (see tools/request_state.py) before the agent turn begins.
"""

from __future__ import annotations

import asyncio
import contextvars
import logging

from google.antigravity import ToolContext
from persistence import get_persistence_executor, save_rex_fact

from . import request_state

logger = logging.getLogger(__name__)


def _persist_rex_fact_safe(
    hero_id: str,
    household_id: str | None,
    key: str,
    value: str,
    uid: str | None = None,
) -> None:
    try:
        if uid is not None:
            save_rex_fact(hero_id, household_id, key, value, uid=uid)
        else:
            save_rex_fact(hero_id, household_id, key, value)
    except Exception as exc:  # noqa: BLE001
        logger.warning(
            "Rex could not persist memory fact",
            extra={
                "event": "rex_memory_fact_save_error",
                "errorType": type(exc).__name__,
            },
        )


def _consume_future_exception(fut: asyncio.Future) -> None:
    try:
        exc = fut.exception()
    except asyncio.CancelledError:
        return
    if exc is not None:
        logger.warning(
            "Rex could not persist memory fact",
            extra={
                "event": "rex_memory_fact_save_error",
                "errorType": type(exc).__name__,
            },
        )


# ── Memory Tools ─────────────────────────────────────────────────────────────


def remember_rex_fact(key: str, value: str, ctx: ToolContext) -> str:
    """Stores a named fact about this hero in Rex's long-term memory so it
    can be recalled in future sessions.

    Examples: remember_rex_fact("favorite_color", "blue")
              remember_rex_fact("scared_of", "the dark")
              remember_rex_fact("best_battle_boss", "Tartar Titan")

    Args:
        key:   A short camelCase or snake_case identifier, e.g. 'favoriteFood'.
        value: The value to remember, e.g. 'pizza'.
        ctx:   Injected tool context.
    """
    # Write to in-memory state (fast for this session)
    memory = dict(request_state.get(ctx, "rex_memory", {}) or {})
    memory[key] = value
    ctx.set_state("rex_memory", memory)

    # Persist to Firestore for future sessions (never fail or block the turn)
    hero_id = request_state.get(ctx, "hero_id", "")
    household_id = request_state.get(ctx, "household_id", None)
    uid = request_state.get(ctx, "uid", None)
    if hero_id:
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            loop = None

        if loop is not None:
            try:
                cv_ctx = contextvars.copy_context()
                fut = loop.run_in_executor(
                    get_persistence_executor(),
                    cv_ctx.run,
                    _persist_rex_fact_safe,
                    hero_id,
                    household_id,
                    key,
                    value,
                    uid,
                )
                fut.add_done_callback(_consume_future_exception)
            except Exception as exc:  # noqa: BLE001
                logger.warning(
                    "Rex could not persist memory fact",
                    extra={
                        "event": "rex_memory_fact_save_error",
                        "errorType": type(exc).__name__,
                    },
                )
        else:
            _persist_rex_fact_safe(hero_id, household_id, key, value, uid)

    return f"✅ I'll remember that: {key} = {value}"


def recall_rex_fact(key: str, ctx: ToolContext) -> str:
    """Recalls a stored long-term memory fact about this hero by key.

    Args:
        key: The identifier of the fact to recall.
        ctx: Injected tool context.
    """
    memory = request_state.get(ctx, "rex_memory", {}) or {}
    if key in memory:
        return f"{key} = {memory[key]}"
    return f"I don't have a memory stored for '{key}' yet."


def list_rex_memories(ctx: ToolContext) -> str:
    """Lists all long-term facts Rex remembers about this hero.

    Args:
        ctx: Injected tool context.
    """
    memory = request_state.get(ctx, "rex_memory", {}) or {}
    if not memory:
        return "I don't have any memories stored for this hero yet."
    items = [f"• {k}: {v}" for k, v in memory.items()]
    return "Rex's memories for this hero:\n" + "\n".join(items)
