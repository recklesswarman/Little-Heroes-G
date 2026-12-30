"""Blocked topics in the parent report guard: the same examples as scratch/verify_blocked_topic_forms.mjs."""

from __future__ import annotations

import ast
import os
import re
import unittest

SOURCE = os.path.join(
    os.path.dirname(__file__), "..", "agents", "parent_intelligence.py"
)
WANTED = {"_word_patterns", "_topic_pattern", "_matches_avoid_topic"}


def _load():
    """Only the matching functions, so the test needs no agent library."""
    with open(SOURCE, encoding="utf-8") as handle:
        tree = ast.parse(handle.read())
    body = [
        node
        for node in tree.body
        if (isinstance(node, ast.FunctionDef) and node.name in WANTED)
        or (
            isinstance(node, ast.Assign)
            and getattr(node.targets[0], "id", "") in {"_ES_ENDING", "_CONSONANT_Y"}
        )
    ]
    scope: dict = {"re": re}
    exec(compile(ast.Module(body=body, type_ignores=[]), SOURCE, "exec"), scope)
    return scope["_matches_avoid_topic"]


STOPS = [
    ("spiders", "A spider sat down."),
    ("spider", "Two SPIDERS!"),
    ("spider", "Spiderman"),
    ("spiders", "a spiderweb"),
    ("box", "three boxes"),
    ("puppy", "happy puppies"),
    ("puppies", "one puppy"),
    ("movies", "a movie"),
    ("horses", "a horse"),
    ("haunted house", "the haunted houses"),
    ("fight", "they were fighting"),
    ("fight", "a fighter"),
    ("kill", "killing"),
    ("kill", "a killer"),
    ("kill", "killed"),
    ("ghost", "a ghostly light"),
    ("die", "the flower died"),
    ("camping", "a campout"),
]
PASSES = [
    ("ants", "put on your pants"),
    ("ant", "an elephant"),
    ("war", "a warm coat"),
    ("car", "she cares"),
    ("bees", "to be kind"),
    ("toes", "go to bed"),
    ("gas", "a gate"),
    ("cat", "a catalogue"),
    ("pig", "pigment"),
    ("haunted house", "a house"),
    ("a", "a dog"),
]


class BlockedTopicsTest(unittest.TestCase):
    def test_stops(self):
        matches = _load()
        for topic, text in STOPS:
            self.assertTrue(matches(text, [topic]), f"{topic} should stop: {text}")

    def test_passes(self):
        matches = _load()
        for topic, text in PASSES:
            self.assertFalse(matches(text, [topic]), f"{topic} should not stop: {text}")


if __name__ == "__main__":
    unittest.main()
