"""KIDS_TEXT_AI=gemma: off unless set, and no key means no answer rather than another model."""

from __future__ import annotations

import asyncio
import logging
import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

import gemma_client
from agents import structured_runner  # noqa: E402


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


class ParentReportOnGemmaTest(unittest.TestCase):
    def test_the_report_goes_to_gemma_with_longer_to_answer(self):
        asked = {}

        async def answer(system, prompt, schema, **options):
            asked.update(options)
            return {"ok": True}

        def no_google(_config):
            raise AssertionError("Google was asked")

        with (
            mock.patch.dict(os.environ, {"KIDS_TEXT_AI": "gemma"}),
            mock.patch.object(structured_runner, "gemma_json", answer),
        ):
            result = asyncio.run(
                structured_runner.run_structured_agent(
                    None,
                    "p",
                    dict,
                    feature="parent_intelligence_agy",
                    model_name="m",
                    target_logger=logging.getLogger("test"),
                    agent_cls=no_google,
                )
            )
        self.assertEqual(result.outcome, "ok")
        self.assertEqual(asked, {"max_tokens": 2000, "timeout": 40.0})


if __name__ == "__main__":
    unittest.main()
