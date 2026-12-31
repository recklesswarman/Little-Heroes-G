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
import { getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import express, { NextFunction, Request, Response } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { createBedtimeStoryHandler, createPictureCheckHandler } from "./storyEngine/httpHandlers";
import {
  RATE_LIMIT_MAX_KEYS,
  resolveTrustProxyHops,
  isRateLimited,
  getRequestIp,
  getRateLimitStoreSize,
  resetRateLimitStoreForTest,
} from "./storyEngine/requestRateLimit";
import { STORY_TIMEOUT_MS, gemmaClient, kidsAiSecrets, kidsUseGemma } from "./kidsAi";
import { createRequestLoggingMiddleware, createStoryLogger, logError, logWarn } from "./logging";

const DEFAULT_ALLOWED_ORIGINS = [
  "https://recklesswarman.github.io",
  "https://little-heroes-quest-8842.web.app",
  "https://little-heroes-quest-8842.firebaseapp.com",
];

const HOUSEHOLD_CODE_RE = /^[A-Z0-9_-]{4,32}$/;
// Same list as RETIRED_SHARED_HOUSEHOLD_CODES in src/utils/householdHeuristics.js: a retired
// code was shared by unrelated families, so membership in it proves nothing.
export const RETIRED_SHARED_HOUSEHOLD_CODES: readonly string[] = Object.freeze(["HERO-8842"]);

function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return value.slice(0, end);
}

export function getAllowedOrigins(env: NodeJS.ProcessEnv = process.env): Set<string> {
  const raw = String(env.CORS_ALLOWED_ORIGINS || "").trim();
  const list = raw ? raw.split(",") : DEFAULT_ALLOWED_ORIGINS;
  return new Set(
    list
      .map((o) => stripTrailingSlashes(o.trim()))
      .filter((o) => /^https:\/\/[^/]+$/i.test(o))
  );
}

function extractBearerToken(req: Request): string {
  const header = req.headers.authorization;
  if (typeof header !== "string" || header.length <= 7) return "";
  if (header.slice(0, 7).toLowerCase() !== "bearer ") return "";
  return header.slice(7).trim();
}

function extractHouseholdCode(req: Request): string {
  const body = req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : null;
  const fromBody = typeof body?.householdCode === "string" ? body.householdCode : "";
  if (fromBody.trim()) return fromBody.trim().toUpperCase();
  const fromHeader = req.headers["x-household-code"];
  if (typeof fromHeader === "string" && fromHeader.trim()) return fromHeader.trim().toUpperCase();
  return "";
}

export interface VoiceApiAuthResult {
  ok: boolean;
  uid?: string;
  householdCode?: string;
  status?: number;
  error?: string;
}

export interface VoiceApiDeps {
  env?: NodeJS.ProcessEnv;
  verifyIdToken?: (token: string) => Promise<{ uid?: string }>;
  getDb?: () => ReturnType<typeof getFirestore>;
  verifyMember?: (req: Request) => Promise<VoiceApiAuthResult>;
}

function ensureAdminApp() {
  if (!getApps().length) {
    initializeApp();
  }
}

const HOUSEHOLD_REVOCATION_FIELD_MASK = ["revokedUids"];

export async function isVerifiedHouseholdMember(
  db: ReturnType<typeof getFirestore>,
  householdCode: string,
  uid: string
): Promise<boolean> {
  const householdRef = db.collection("households").doc(householdCode);
  const memberRef = householdRef.collection("members").doc(uid);
  const [householdSnap, memberSnap] = typeof db.getAll === "function"
    ? await db.getAll(householdRef, memberRef, { fieldMask: HOUSEHOLD_REVOCATION_FIELD_MASK })
    : await Promise.all([householdRef.get(), memberRef.get()]);
  if (!householdSnap?.exists || !memberSnap?.exists) return false;
  const revokedUids = householdSnap.data()?.revokedUids;
  return !(Array.isArray(revokedUids) && revokedUids.includes(uid));
}

async function verifyVoiceApiMemberRequest(req: Request, deps: VoiceApiDeps = {}): Promise<VoiceApiAuthResult> {
  if (typeof deps.verifyMember === "function") {
    return deps.verifyMember(req);
  }

  const token = extractBearerToken(req);
  if (!token) {
    return { ok: false, status: 401, error: "Authentication required" };
  }

  const householdCode = extractHouseholdCode(req);
  if (!householdCode || !HOUSEHOLD_CODE_RE.test(householdCode) || RETIRED_SHARED_HOUSEHOLD_CODES.includes(householdCode)) {
    return { ok: false, status: 403, error: "Unknown household" };
  }

  let verifyFn = deps.verifyIdToken;
  if (!verifyFn) {
    try {
      ensureAdminApp();
      const adminAuth = getAuth();
      verifyFn = (idToken: string) => adminAuth.verifyIdToken(idToken);
    } catch (err) {
      logWarn("voice_api_auth_unavailable", "Admin Auth unavailable", {
        status: 503,
        error: errorMessage(err, "auth_init_failed"),
      });
      return { ok: false, status: 503, error: "Authorization is unavailable" };
    }
  }

  let decoded: { uid?: string } | null = null;
  try {
    decoded = await verifyFn(token);
  } catch {
    return { ok: false, status: 401, error: "Invalid or expired authentication token" };
  }

  const uid = String(decoded?.uid || "").trim();
  if (!uid) {
    return { ok: false, status: 401, error: "Invalid authentication token" };
  }

  let db: ReturnType<typeof getFirestore>;
  try {
    if (typeof deps.getDb === "function") {
      db = deps.getDb();
    } else {
      ensureAdminApp();
      db = getFirestore();
    }
  } catch (err) {
    logWarn("voice_api_db_unavailable", "Admin Firestore unavailable", {
      status: 503,
      error: errorMessage(err, "db_init_failed"),
    });
    return { ok: false, status: 503, error: "Authorization is unavailable" };
  }

  try {
    const isMember = await isVerifiedHouseholdMember(db, householdCode, uid);
    if (!isMember) {
      return { ok: false, status: 403, error: "Not a member of this household" };
    }
    return { ok: true, uid, householdCode };
  } catch (err) {
    logWarn("voice_api_membership_error", "Household membership lookup failed", {
      status: 503,
      error: errorMessage(err, "membership_lookup_failed"),
    });
    return { ok: false, status: 503, error: "Authorization is unavailable" };
  }
}

export {
  RATE_LIMIT_MAX_KEYS,
  resolveTrustProxyHops,
  isRateLimited,
  getRequestIp,
  getRateLimitStoreSize,
  resetRateLimitStoreForTest,
};
function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

async function getGeminiClient(timeoutMs?: number) {
  if (kidsUseGemma()) return gemmaClient(timeoutMs);
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  const { GoogleGenAI } = await import("@google/genai");
  return new GoogleGenAI({ apiKey });
}

function getRequestLogger(req: Request) {
  const requestId = (req as Request & { requestId?: string }).requestId || null;
  return createStoryLogger(requestId);
}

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
  // With Gemma writing, Google is not asked at all. Its secret is what has to be there.
  if (kidsUseGemma()) {
    return (process.env.TEXT_API_SECRET || "").trim() ? { ok: true } : { ok: false, error: "TEXT_API_SECRET is not set" };
  }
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

// ===========================================================================
// Shared Bedtime Story & Picture Check Routes
// Uses the shared story engine (functions/src/storyEngine is a generated copy of
// shared/storyEngine -- edit there, then run scripts/sync-story-engine.mjs).
// ===========================================================================

export function createVoiceApiApp(deps: VoiceApiDeps = {}) {
  const app = express();
  // req.ip (and so every rate-limit key) comes from X-Forwarded-For only through the
  // configured number of trusted proxy hops (TRUST_PROXY_HOPS; 1 on Cloud Functions).
  const env = deps.env || process.env;
  const trustProxyHops = resolveTrustProxyHops(env);
  app.set("trust proxy", trustProxyHops > 0 ? trustProxyHops : false);
  const allowedOrigins = getAllowedOrigins(env);

  app.use(createRequestLoggingMiddleware());
  app.use((req: Request, res: Response, next) => {
    const origin = typeof req.headers.origin === "string" ? stripTrailingSlashes(req.headers.origin.trim()) : "";
    const ok = Boolean(origin) && allowedOrigins.has(origin);
    res.setHeader("Vary", "Origin");
    if (ok) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Household-Code, X-Requested-With, traceparent, tracestate, X-Request-Id");
      res.setHeader("Access-Control-Expose-Headers", "X-Request-Id, traceparent");
      res.setHeader("Access-Control-Max-Age", "600");
    }
    if (req.method === "OPTIONS") {
      res.status(ok ? 204 : 403).end();
      return;
    }
    next();
  });
  app.use(express.json({ limit: "2mb" }));

  // Tiered readiness check for direct Cloud Function probes (/health) and
  // Firebase Hosting rewrites (/api/gemini/health).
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

  const pictureCheckLimiter = rateLimit({
    windowMs: 60_000,
    limit: 90,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => ipKeyGenerator(getRequestIp(req)),
    message: { error: "Too many requests, please slow down.", verdict: null },
  });

  const bedtimeStoryLimiter = rateLimit({
    windowMs: 60_000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => ipKeyGenerator(getRequestIp(req)),
    message: { error: "Too many requests, please slow down." },
  });

  const handlePictureCheck = createPictureCheckHandler({
    getClient: () => getGeminiClient(),
    getModel: () => process.env.GEMINI_PICTURE_MODEL || undefined,
    getLogger: getRequestLogger,
    verifyMember: (req: Request) => verifyVoiceApiMemberRequest(req, deps),
    getRequestIp: (req: Request) => getRequestIp(req),
  });

  const handleBedtimeStory = createBedtimeStoryHandler({
    getClient: () => getGeminiClient(STORY_TIMEOUT_MS),
    getModel: () => process.env.GEMINI_STORY_MODEL || undefined,
    getLogger: getRequestLogger,
    verifyMember: (req: Request) => verifyVoiceApiMemberRequest(req, deps),
    getRequestIp: (req: Request) => getRequestIp(req),
  });

  app.post("/api/gemini/picture-check", pictureCheckLimiter, async (req: Request, res: Response) => {
    await handlePictureCheck(req, res);
  });

  app.post("/api/gemini/bedtime-story", bedtimeStoryLimiter, async (req: Request, res: Response) => {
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

  return app;
}

export const voiceApiApp = createVoiceApiApp();

export const api = onRequest(
  // A whole story on Gemma may take longer than a function's usual 60 seconds.
  { secrets: kidsAiSecrets(), ...(kidsUseGemma() ? { timeoutSeconds: 120 } : {}) },
  voiceApiApp
);
