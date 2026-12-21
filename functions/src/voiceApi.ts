// Bedtime AI Storybook generation (text only -- voice narration is no
// longer handled here). The app has three live URLs, but only the App
// Hosting backend (server.js) runs a real Express server -- GitHub Pages
// and the plain Firebase Hosting site (.web.app/.firebaseapp.com) serve
// static files only, so a relative fetch('/api/gemini/bedtime-story') from
// those origins has nothing to answer it. firebase.json's hosting.rewrites
// routes "/api/gemini/bedtime-story" here
// instead. Everything else -- /api/gemini/chat (already has its own
// client-side fallback to the chatWithPet callable below), the
// WebSocket-only /api/gemini/live Rex companion (can't be proxied through a
// Hosting rewrite at all), and voice narration (handled on client via Web Speech API) --
// is intentionally left alone / out of scope for this file.
//
// This mirrors the bedtime-story half of server/geminiService.js as
// closely as possible, kept as a standalone copy rather than an import:
// `firebase deploy --only functions` only uploads this functions/
// directory, so a relative import reaching outside it would build fine
// locally and then fail at runtime once deployed.

import { onRequest } from "firebase-functions/v2/https";
import express, { NextFunction, Request, Response } from "express";
import { createBedtimeStoryHandler, createPictureCheckHandler } from "./storyEngine/httpHandlers";
import {
  RATE_LIMIT_MAX_KEYS,
  resolveTrustProxyHops,
  isRateLimited,
  getRequestIp,
  getRateLimitStoreSize,
  resetRateLimitStoreForTest,
} from "./storyEngine/requestRateLimit";
import { createRequestLoggingMiddleware, createStoryLogger, logError, logWarn } from "./logging";

export {
  RATE_LIMIT_MAX_KEYS,
  resolveTrustProxyHops,
  isRateLimited,
  getRequestIp,
  getRateLimitStoreSize,
  resetRateLimitStoreForTest,
};

const app = express();
const trustProxyHops = resolveTrustProxyHops();
app.set("trust proxy", trustProxyHops > 0 ? trustProxyHops : false);
app.use(createRequestLoggingMiddleware());
app.use((req: Request, res: Response, next) => {
  const origin = req.headers.origin;
  res.header("Access-Control-Allow-Origin", (typeof origin === "string" ? origin : "*"));
  res.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With, traceparent, tracestate, X-Request-Id");
  res.header("Access-Control-Expose-Headers", "X-Request-Id, traceparent");
  if (req.method === "OPTIONS") {
    res.sendStatus(200);
    return;
  }
  next();
});
app.use(express.json({ limit: "2mb" }));

const VOICE_HEALTH_CACHE_TTL_MS = 10_000;
const VOICE_HEALTH_TIMEOUT_MS = 2_500;
const GEMINI_HEALTH_URL = "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1";

interface VoiceHealthResult {
  ok: boolean;
  error?: string;
}

type FetchLike = typeof fetch;

let voiceHealthFetchImpl: FetchLike = (...args) => globalThis.fetch(...args);
let voiceHealthTimeoutMs = VOICE_HEALTH_TIMEOUT_MS;
let voiceHealthCache: { at: number; key: string; result: VoiceHealthResult } | null = null;
let voiceHealthInFlight: Promise<VoiceHealthResult> | null = null;

export function setVoiceHealthFetchForTests(
  fn: FetchLike | null,
  options: { timeoutMs?: number } = {}
): void {
  voiceHealthFetchImpl = fn ?? ((...args) => globalThis.fetch(...args));
  voiceHealthTimeoutMs = typeof options.timeoutMs === "number" ? options.timeoutMs : VOICE_HEALTH_TIMEOUT_MS;
  voiceHealthCache = null;
  voiceHealthInFlight = null;
}

export function resetVoiceHealthCacheForTests(): void {
  voiceHealthCache = null;
  voiceHealthInFlight = null;
}

async function probeGeminiReachability(apiKey: string, timeoutMs = VOICE_HEALTH_TIMEOUT_MS): Promise<VoiceHealthResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await voiceHealthFetchImpl(GEMINI_HEALTH_URL, {
      method: "GET",
      headers: { "x-goog-api-key": apiKey },
      signal: controller.signal,
    });
    if (res.ok) {
      return { ok: true };
    }
    logWarn("voice_api_health_gemini_failed", "Gemini reachability check returned non-OK status", {
      status: res.status,
    });
    return { ok: false, error: `HTTP ${res.status}` };
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "AbortError";
    logWarn("voice_api_health_gemini_error", "Gemini reachability check failed", {
      error: timedOut ? "timeout" : errorMessage(err, "unreachable"),
    });
    return { ok: false, error: timedOut ? "timeout" : "unreachable" };
  } finally {
    clearTimeout(timer);
  }
}

async function checkVoiceApiReadiness(timeoutMs = voiceHealthTimeoutMs): Promise<VoiceHealthResult> {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    return { ok: false, error: "GEMINI_API_KEY is not configured" };
  }
  const now = Date.now();
  if (voiceHealthCache && voiceHealthCache.key === apiKey && now - voiceHealthCache.at < VOICE_HEALTH_CACHE_TTL_MS) {
    return voiceHealthCache.result;
  }
  if (!voiceHealthInFlight) {
    voiceHealthInFlight = probeGeminiReachability(apiKey, timeoutMs).finally(() => {
      voiceHealthInFlight = null;
    });
  }
  const result = await voiceHealthInFlight;
  voiceHealthCache = { at: Date.now(), key: apiKey, result };
  return result;
}

app.get(["/health", "/api/gemini/health"], async (_req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  const result = await checkVoiceApiReadiness();
  res.status(result.ok ? 200 : 503).json({
    status: result.ok ? "ok" : "degraded",
    service: "little-heroes-voice-api",
    checks: {
      gemini: result.ok
    }
  });
});

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

async function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  const { GoogleGenAI } = await import("@google/genai");
  return new GoogleGenAI({ apiKey });
}

function getRequestLogger(req: Request) {
  const requestId = (req as Request & { requestId?: string }).requestId || null;
  return createStoryLogger(requestId);
}

// ===========================================================================
// Shared Bedtime Story & Picture Check Routes
// Uses the shared story engine (functions/src/storyEngine is a generated copy of
// shared/storyEngine -- edit there, then run scripts/sync-story-engine.mjs).
// ===========================================================================

const handlePictureCheck = createPictureCheckHandler({
  getClient: getGeminiClient,
  getModel: () => process.env.GEMINI_PICTURE_MODEL || undefined,
  getLogger: getRequestLogger,
});

const handleBedtimeStory = createBedtimeStoryHandler({
  getClient: getGeminiClient,
  getModel: () => process.env.GEMINI_STORY_MODEL || undefined,
  getLogger: getRequestLogger,
});

app.post("/api/gemini/picture-check", async (req: Request, res: Response) => {
  await handlePictureCheck(req, res);
});

app.post("/api/gemini/bedtime-story", async (req: Request, res: Response) => {
  await handleBedtimeStory(req, res);
});

// Global 4-argument Express error middleware (catches malformed JSON and unhandled errors)
app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  const errObj = err as { type?: string; status?: number; statusCode?: number };
  const isBadRequest =
    errObj?.type === "entity.parse.failed" ||
    errObj?.status === 400 ||
    errObj?.statusCode === 400;
  const status = isBadRequest ? 400 : 500;
  logError("voice_api_error", "Voice API request failed", {
    method: req.method,
    path: req.path,
    status,
    error: errorMessage(err, "Unexpected error"),
  });
  res.status(status).json({
    error: status === 400 ? "Invalid request payload" : "Internal server error"
  });
});

export const voiceApiApp = app;

export const api = onRequest(
  { secrets: ["GEMINI_API_KEY"] },
  app
);
