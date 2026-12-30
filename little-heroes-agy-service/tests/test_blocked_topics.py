"""Blocked topics in the parent report guard: the same examples as scratch/verify_blocked_topic_forms.mjs."""

from __future__ import annotations

import importlib.util
import os
import unittest

_PATH = os.path.join(os.path.dirname(__file__), "..", "agents", "kid_words.py")
# Loaded alone, so the test needs no agent library.
_SPEC = importlib.util.spec_from_file_location("_kid_words_alone", _PATH)
assert _SPEC and _SPEC.loader
kid_words = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(kid_words)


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


class KidWordsTest(unittest.TestCase):
    def test_stops(self):
        for topic, text in STOPS:
            self.assertTrue(
                kid_words.matches_avoid_topic(text, [topic]),
                f"{topic} should stop: {text}",
            )

    def test_passes(self):
        for topic, text in PASSES:
            self.assertFalse(
                kid_words.matches_avoid_topic(text, [topic]),
                f"{topic} should not stop: {text}",
            )

    def test_unfit_reasons(self):
        self.assertEqual(
            kid_words.unfit_reason("Let us shoot the zombie!", []), "blocked-term"
        )
        self.assertEqual(
            kid_words.unfit_reason("Spiderman says hi", ["spider"]), "avoid-topic"
        )
        self.assertEqual(kid_words.unfit_reason("Look at www.example.com", []), "link")
        self.assertIsNone(kid_words.unfit_reason("Roar! Great job, Leo!", ["spider"]))


if __name__ == "__main__":
    unittest.main()
