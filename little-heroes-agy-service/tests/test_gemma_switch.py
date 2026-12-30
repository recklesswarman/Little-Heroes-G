"""KIDS_TEXT_AI=gemma: off unless set, and no key means no answer rather than another model."""

from __future__ import annotations

import asyncio
import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

import gemma_client  # noqa: E402


class GemmaSwitchTest(unittest.TestCase):
    def test_off_by_default(self):
        with mock.patch.dict(os.environ, {"KIDS_TEXT_AI": ""}):
            self.assertFalse(gemma_client.kids_use_gemma())
        with mock.patch.dict(os.environ, {"KIDS_TEXT_AI": " Gemma "}):
            self.assertTrue(gemma_client.kids_use_gemma())

    def test_needs_the_secret(self):
        with mock.patch.dict(os.environ, {"TEXT_API_SECRET": ""}):
            with self.assertRaises(RuntimeError):
                asyncio.run(gemma_client.gemma_json("s", "p", None))

    def test_gives_up_before_the_relay_does(self):
        self.assertEqual(gemma_client.CHAT_TIMEOUT_SECONDS, 15.0)
        self.assertEqual(gemma_client.QUICK_TIMEOUT_SECONDS, 7.0)


if __name__ == "__main__":
    unittest.main()
