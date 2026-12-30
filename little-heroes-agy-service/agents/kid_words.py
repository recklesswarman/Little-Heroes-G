"""Words a child may see or hear: the web's rules (shared/storyEngine/safety.js and companionGuard.js)."""

from __future__ import annotations

import json
import re
from pathlib import Path

# The same words as BLOCKED_TERMS in safety.js; scratch/verify_blocked_topic_forms.mjs keeps them equal.
BLOCKED_TERMS: list[str] = json.loads(
    (Path(__file__).resolve().parent.parent / "data" / "blocked_words.json").read_text(
        encoding="utf-8"
    )
)
_BLOCKED = re.compile(
    r"\b(" + "|".join(t.replace(" ", r"\s+") for t in BLOCKED_TERMS) + r")\b",
    re.IGNORECASE,
)
_LINK = re.compile(
    r"(https?://|www\.|\b[\w.+-]+@[\w-]+\.[a-z]{2,}\b|\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b)",
    re.IGNORECASE,
)


_ES_ENDING = re.compile(r"(s|x|z|ch|sh|o)$")
_CONSONANT_Y = re.compile(r"[^aeiou]y$")


def _word_patterns(word: str) -> set[str]:
    """What a topic's last word stops: singular and plural forms, and longer words made from it."""
    stems = {word}
    if len(word) > 3 and word.endswith("ies"):
        stems.add(f"{word[:-3]}y")
    if len(word) > 4 and word.endswith("es") and _ES_ENDING.search(word[:-2]):
        stems.add(word[:-2])
    if len(word) > 3 and word.endswith("s") and not word.endswith("ss"):
        stems.add(word[:-1])
    patterns: set[str] = set()
    for stem in stems:
        whole = [stem, f"{stem}s"]
        if _ES_ENDING.search(stem):
            whole.append(f"{stem}es")
        if _CONSONANT_Y.search(stem):
            whole.append(f"{stem[:-1]}ies")
        # "die" also stops "died".
        if len(stem) >= 3 and stem.endswith("e"):
            whole.append(f"{stem}d")
        # "kill" also stops "killing" and "killer".
        if len(stem) == 4:
            whole.extend(f"{stem}{end}" for end in ("ing", "ed", "er", "ers"))
        patterns.update(re.escape(form) for form in whole)
        # From five letters, every word that starts with it: "spider" stops "Spiderman".
        if len(stem) >= 5:
            patterns.add(rf"{re.escape(stem)}[^\W_]*")
    return patterns


def _topic_pattern(topic: str) -> re.Pattern[str] | None:
    """topicPattern in shared/storyEngine/safety.js, in any letter case."""
    words = [w for w in re.split(r"[\s-]+", topic.strip().lower()) if w]
    if len(" ".join(words)) < 2:
        return None
    last = "|".join(sorted(_word_patterns(words[-1])))
    phrase = r"[\s-]+".join([re.escape(w) for w in words[:-1]] + [f"(?:{last})"])
    return re.compile(rf"(?<![^\W_]){phrase}(?![^\W_])", re.IGNORECASE)


def matches_avoid_topic(text: str, avoid_topics: list[str]) -> bool:
    patterns = (_topic_pattern(t) for t in avoid_topics if isinstance(t, str))
    return any(p is not None and p.search(text) for p in patterns)


def unfit_reason(text: str | None, avoid_topics: list[str]) -> str | None:
    """Why a child must not get this text, or None when they may. An empty text is fine."""
    body = " ".join((text or "").split())
    if not body:
        return None
    if _BLOCKED.search(body):
        return "blocked-term"
    if matches_avoid_topic(body, avoid_topics):
        return "avoid-topic"
    if _LINK.search(body):
        return "link"
    return None
