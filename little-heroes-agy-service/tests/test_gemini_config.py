"""Unit tests for shared Gemini/Vertex AI environment config resolution."""

from __future__ import annotations

import os
import sys
import unittest
from unittest.mock import patch

from gemini_config import (
    DEFAULT_API_KEY_MODEL,
    DEFAULT_LOCATION,
    DEFAULT_PROJECT_ID,
    DEFAULT_VERTEX_MODEL,
    resolve_gemini_config,
)


class TestResolveGeminiConfig(unittest.TestCase):
    def test_api_key_mode_defaults(self) -> None:
        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-api-key"}, clear=True):
            cfg = resolve_gemini_config()

        self.assertFalse(cfg.use_vertex)
        self.assertEqual(cfg.model_name, DEFAULT_API_KEY_MODEL)
        self.assertEqual(cfg.auth_kwargs, {"api_key": "test-api-key"})

    def test_api_key_mode_with_false_use_vertex_flags(self) -> None:
        for flag in ("false", "FALSE", "0", "no", ""):
            with self.subTest(use_vertex_flag=flag):
                with patch.dict(
                    os.environ,
                    {"GEMINI_API_KEY": "test-api-key", "USE_VERTEX": flag},
                    clear=True,
                ):
                    cfg = resolve_gemini_config()

                self.assertFalse(cfg.use_vertex)
                self.assertEqual(cfg.model_name, DEFAULT_API_KEY_MODEL)
                self.assertEqual(cfg.auth_kwargs, {"api_key": "test-api-key"})

    def test_use_vertex_flags_override_api_key(self) -> None:
        for flag in ("true", "TRUE", "True", "1"):
            with self.subTest(use_vertex_flag=flag):
                with patch.dict(
                    os.environ,
                    {"GEMINI_API_KEY": "ignored-key", "USE_VERTEX": flag},
                    clear=True,
                ):
                    cfg = resolve_gemini_config()

                self.assertTrue(cfg.use_vertex)
                self.assertEqual(cfg.model_name, DEFAULT_VERTEX_MODEL)
                self.assertEqual(
                    cfg.auth_kwargs,
                    {
                        "vertex": True,
                        "project": DEFAULT_PROJECT_ID,
                        "location": DEFAULT_LOCATION,
                    },
                )

    def test_missing_or_empty_api_key_falls_back_to_vertex(self) -> None:
        for env in ({}, {"GEMINI_API_KEY": ""}, {"USE_VERTEX": "false"}):
            with self.subTest(env=env):
                with patch.dict(os.environ, env, clear=True):
                    cfg = resolve_gemini_config()

                self.assertTrue(cfg.use_vertex)
                self.assertEqual(cfg.model_name, DEFAULT_VERTEX_MODEL)
                self.assertEqual(
                    cfg.auth_kwargs,
                    {
                        "vertex": True,
                        "project": DEFAULT_PROJECT_ID,
                        "location": DEFAULT_LOCATION,
                    },
                )

    def test_gemini_model_override_in_api_key_and_vertex_modes(self) -> None:
        with patch.dict(
            os.environ,
            {"GEMINI_API_KEY": "test-key", "GEMINI_MODEL": "gemini-custom-api"},
            clear=True,
        ):
            api_cfg = resolve_gemini_config()

        self.assertFalse(api_cfg.use_vertex)
        self.assertEqual(api_cfg.model_name, "gemini-custom-api")

        with patch.dict(
            os.environ,
            {"USE_VERTEX": "true", "GEMINI_MODEL": "gemini-custom-vertex"},
            clear=True,
        ):
            vertex_cfg = resolve_gemini_config()

        self.assertTrue(vertex_cfg.use_vertex)
        self.assertEqual(vertex_cfg.model_name, "gemini-custom-vertex")

    def test_project_fallback_precedence(self) -> None:
        with patch.dict(
            os.environ,
            {
                "USE_VERTEX": "1",
                "GOOGLE_CLOUD_PROJECT": "gcp-project",
                "PROJECT_ID": "fallback-project",
            },
            clear=True,
        ):
            cfg = resolve_gemini_config()
        self.assertEqual(cfg.auth_kwargs["project"], "gcp-project")

        with patch.dict(
            os.environ,
            {"USE_VERTEX": "1", "PROJECT_ID": "fallback-project"},
            clear=True,
        ):
            cfg = resolve_gemini_config()
        self.assertEqual(cfg.auth_kwargs["project"], "fallback-project")

        with patch.dict(os.environ, {"USE_VERTEX": "1"}, clear=True):
            cfg = resolve_gemini_config()
        self.assertEqual(cfg.auth_kwargs["project"], DEFAULT_PROJECT_ID)

    def test_location_default_and_override(self) -> None:
        with patch.dict(os.environ, {"USE_VERTEX": "true"}, clear=True):
            default_cfg = resolve_gemini_config()
        self.assertEqual(default_cfg.auth_kwargs["location"], DEFAULT_LOCATION)

        with patch.dict(
            os.environ,
            {"USE_VERTEX": "true", "GOOGLE_CLOUD_LOCATION": "europe-west4"},
            clear=True,
        ):
            custom_cfg = resolve_gemini_config()
        self.assertEqual(custom_cfg.auth_kwargs["location"], "europe-west4")

    def test_reads_environment_dynamically_on_each_call(self) -> None:
        with patch.dict(os.environ, {"GEMINI_API_KEY": "key-one"}, clear=True):
            first = resolve_gemini_config()
        with patch.dict(os.environ, {"USE_VERTEX": "true"}, clear=True):
            second = resolve_gemini_config()

        self.assertFalse(first.use_vertex)
        self.assertEqual(first.auth_kwargs, {"api_key": "key-one"})
        self.assertTrue(second.use_vertex)
        self.assertEqual(second.auth_kwargs["vertex"], True)

    def test_does_not_import_google_antigravity(self) -> None:
        self.assertNotIn("google.antigravity", sys.modules)


if __name__ == "__main__":
    unittest.main()
