"""persistence/__init__.py"""

from .firestore_store import (
    ensure_firebase,
    load_conversation_id,
    load_conversation_id_async,
    save_conversation_id,
    save_conversation_id_async,
    load_rex_memory,
    load_rex_memory_async,
    save_rex_fact,
    save_rex_fact_async,
    get_persistence_executor,
    run_in_persistence_executor,
    validate_hero_id,
    validate_household_id,
    validate_uid,
    verify_household_membership,
)

__all__ = [
    "ensure_firebase",
    "load_conversation_id",
    "load_conversation_id_async",
    "save_conversation_id",
    "save_conversation_id_async",
    "load_rex_memory",
    "load_rex_memory_async",
    "save_rex_fact",
    "save_rex_fact_async",
    "get_persistence_executor",
    "run_in_persistence_executor",
    "validate_hero_id",
    "validate_household_id",
    "validate_uid",
    "verify_household_membership",
]
