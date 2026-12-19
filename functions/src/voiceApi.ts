// Bedtime AI Storybook generation (text only -- voice narration is no
// longer handled here). The app has three live URLs, but only the App
// Hosting backend (server.js) runs a real Express server -- GitHub Pages
// and the plain Firebase Hosting site (.web.app/.firebaseapp.com) serve
// static files only, so a relative fetch('/api/gemini/bedtime-story') from
// those origins has nothing to answer it. firebase.json's hosting.rewrites
// routes "/api/rex/bedtime-story" and "/api/gemini/bedtime-story" here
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
import { cleanName } from "./storyEngine/safety";
import { buildRequest, generateBedtimeChapter, generateBedtimeStory } from "./storyEngine/engine";
import { makeGeminiGenerate } from "./storyEngine/gemini";
import { checkPictureWithGemini } from "./storyEngine/picturePose";
import { createRequestLoggingMiddleware, createStoryLogger, logError, logWarn } from "./logging";

const DEFAULT_ALLOWED_ORIGINS = [
  "https://recklesswarman.github.io",
  "https://little-heroes-quest-8842.web.app",
  "https://little-heroes-quest-8842.firebaseapp.com",
];

const HOUSEHOLD_CODE_RE = /^[A-Z0-9_-]{4,32}$/;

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

async function isVerifiedHouseholdMember(
  db: ReturnType<typeof getFirestore>,
  householdCode: string,
  uid: string
): Promise<boolean> {
  const householdRef = db.collection("households").doc(householdCode);
  const [householdSnap, memberSnap] = await Promise.all([
    householdRef.get(),
    householdRef.collection("members").doc(uid).get(),
  ]);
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
  if (!householdCode || !HOUSEHOLD_CODE_RE.test(householdCode)) {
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

// --- Minimal in-memory rate limiter (same shape as server/geminiService.js) ---
const rateLimitHits = new Map<string, number[]>();

function isRateLimited(key: string, maxHits: number, windowMs: number): boolean {
  const now = Date.now();
  const hits = (rateLimitHits.get(key) || []).filter((t) => now - t < windowMs);
  if (hits.length >= maxHits) {
    rateLimitHits.set(key, hits);
    return true;
  }
  hits.push(now);
  rateLimitHits.set(key, hits);
  return false;
}

export function getRequestIp(req: Request): string {
  return req.socket?.remoteAddress || req.ip || "unknown";
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

// ===========================================================================
// Bedtime AI Storybook Routes -- /api/rex/bedtime-story & /api/gemini/bedtime-story
// Uses the shared story engine (functions/src/storyEngine is a generated copy of
// shared/storyEngine -- edit there, then run scripts/sync-story-engine.mjs).
// ===========================================================================

function humanize(id: string): string {
  return id.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function safeId(value: unknown, fallback: string): string {
  return typeof value === "string" && /^[a-z0-9_]{1,40}$/.test(value) ? value : fallback;
}

// Offline chapters (always name the hero) used when the model is unavailable or fails validation.
function buildFallbackChapters(heroName: string, petName: string, realmId: string, customWish: string) {
  const ch1Text = `Deep dusk settled softly over the horizon as velvet midnight slate embraced the outer boundaries of ${realmId}. Tonight, ${heroName} and faithful companion ${petName} stood at the peaceful threshold of their quiet bedtime adventure. Together, they made sure their bedtime satchel was packed with care, placing their favorite hero gear securely alongside warm woolly socks and a glowing starlight lantern. ${petName} adjusted their soft explorer collar with quiet satisfaction, giving a cheerful tail swish to signal that everything was in its proper place. ${petName} nudged the satchel closed and murmured reassuringly: "Every brave explorer knows that true comfort begins with a calm mind, tidy preparations, and a peaceful heart." ${customWish ? `Tonight was extra comforting because ${heroName}'s family had shared a tender bedtime wish: "${customWish}". ` : `${heroName} paused to reflect on today's heroic accomplishments, from brushing teeth thoroughly to speaking kindly to family. `}The cool evening air brushed gently against their cheeks, carrying away the busy energy of the afternoon. Each slow, relaxed step along the trail felt lighter than the last, as the world prepared for peaceful slumber. With their shoulders loosening and minds settling into quiet comfort, they walked forward into the tranquil twilight.`;
  const ch2Text = `Moving deeper into ${realmId}, the winding pathway glowed with faint ribbons of bioluminescent emerald and starlight cyan. The soothing atmosphere surrounded them with a blanket of quiet, as dew drops sparkled peacefully along the sleepy fern leaves. Suddenly, ${petName}'s ears twitched with alertness, sniffing the gentle evening breeze before stepping softly toward a sheltered alcove. There, resting quietly under a canopy of velvety night leaves, was a sweet little woodland traveler nestled in a soft mossy hollow. The little friend blinked drowsy eyes, shivering just a tiny bit in the stillness of the unfamiliar evening. ${heroName} stepped forward with slow, gentle care, holding up the starlight lantern to cast a warm, comforting amber glow across the moss. ${petName} leaned down beside the small traveler, offering a gentle, warm nuzzle and a soft purr that washed away every trace of nervousness. "You are completely safe with us," ${petName} whispered softly, "because true friends always watch over each other in the quiet dark." The sweet creature snuggled closer against the moss, feeling the reassuring presence of two kind companions.`;
  const ch3Text = `In this tranquil setting, it became clear that their new companion was facing a gentle bedtime hurdle, feeling unsure of the quiet path home. ${petName} stepped forward with gentle understanding: "Remember, brave explorer, taking slow deep breaths and sharing kindness always guides our way." ${heroName} nodded with a peaceful smile, practicing patience and gentle sharing with heartfelt care. Working together with quiet teamwork, ${heroName} and ${petName} shared a warm velvet blanket and guided their friend across the gentle stepping stones. Loyal companion ${petName} nudged the friend gently onward, showing how simple and wonderfully rewarding it feels to do the right thing. The little friend let out a long, contented sigh of pure relief, nuzzling deep into the soft, warm blanket. A gentle amber glow illuminated the entire clearing, dissolving every lingering worry into nighttime stillness. ${heroName} felt every muscle soften, knowing kindness had made the world a safer, cozier place tonight. With peaceful harmony restored, the journey turned toward sweet slumber.`;
  const ch4Text = `Guided by the softest glow of twilight, ${heroName} and faithful ${petName} reached the secluded slumber sanctuary of ${realmId}. The little forest creature was already nestled in its hammock, breathing peacefully with soft, rhythmic murmurs of deep content. ${heroName} climbed into the cozy bed, feeling a wonderful, heavy warmth spreading from their toes all the way up to their eyelids. ${petName} curled into a soft, fluffy circle at ${heroName}'s side, resting their chin on paws and letting out an enormous, sleepy yawn. That gentle yawn was so wonderfully contagious that ${heroName} let out a slow, cozy yawn too, sinking deeper into the soft pillows. ${petName} whispered into the calm twilight: "You were magnificent today, brave hero; you helped others, showed courage, and brought warmth wherever you walked." Now breathe in the cool stillness for four slow, peaceful counts... hold the quiet comfort... and breathe out softly for four relaxing counts. The sky dimmed to midnight slate as glowing aurora ribbons faded into a gentle, sleepy lullaby. Close your eyes, brave champion, and drift into sweet dreams.`;

  const explorerPalette = { ambient: "#09141e", directional: "#00d2d3", accent: "#ffb961" };

  const chapters = [
    {
      chapterIndex: 0,
      chapterNumber: 1,
      title: "Chapter 1: The Evening Departure",
      chapterText: ch1Text,
      text: ch1Text,
      whisperLine: `The evening sky is calm and quiet, ${heroName}. Rest your shoulders and breathe softly.`,
      sleepyCue: "Take one slow, deep breath as the evening stars begin to glow.",
      moralReflection: "Every great journey begins with a brave little first step into the quiet evening.",
      choices: ["Starlight Compass 🧭", "Laser Toothbrush 🪥", "Cozy Pajamas 🧸"],
      sceneMood: "tranquil",
      sceneDescriptor: {
        environmentBiome: "The Moonlit Meadow",
        timeOfNight: "twilight_arrival" as const,
        weatherParticles: "fireflies" as const,
        cameraWork: "orbit_pan" as const,
        heroAction: "walking_with_lantern" as const,
        petAction: "trotting_beside" as const,
        keyProps: ["Starlight Lantern", "Glowing Path"],
        lightingPalette: explorerPalette
      }
    },
    {
      chapterIndex: 1,
      chapterNumber: 2,
      title: "Chapter 2: The Curious Discovery",
      chapterText: ch2Text,
      text: ch2Text,
      whisperLine: "You are safe with friends nearby. The night is gentle and kind.",
      sleepyCue: "Notice how soft the night sounds are, like a whispered lullaby.",
      moralReflection: "Helping a friend in need is a true hero superpower.",
      choices: ["Share Blanket 🤝", "Take 3 Deep Breaths 🧘", "Sing a Gentle Song 🎵"],
      sceneMood: "mystical",
      sceneDescriptor: {
        environmentBiome: "The Whispering Canopy",
        timeOfNight: "starlit_journey" as const,
        weatherParticles: "aurora_ribbons" as const,
        cameraWork: "follow_walk" as const,
        heroAction: "discovering_landmark" as const,
        petAction: "sniffing_clue" as const,
        keyProps: ["Sleeping Star-Friend", "Amber Beacon"],
        lightingPalette: explorerPalette
      }
    },
    {
      chapterIndex: 2,
      chapterNumber: 3,
      title: "Chapter 3: The Calming Resolution",
      chapterText: ch3Text,
      text: ch3Text,
      whisperLine: "Kindness and gentle patience always light the quiet way home.",
      sleepyCue: "Breathe out slowly, letting all the day's busy thoughts melt away.",
      moralReflection: "Resting easy knowing that patience and goodness made someone safe tonight.",
      choices: ["Gentle Teamwork 🤝", "Cozy Lantern Beacon 🏮", "Soft Humming 🎵"],
      sceneMood: "gentle",
      sceneDescriptor: {
        environmentBiome: "The Cooperative Glade",
        timeOfNight: "starlit_journey" as const,
        weatherParticles: "fireflies" as const,
        cameraWork: "follow_walk" as const,
        heroAction: "helping_obstacle" as const,
        petAction: "glowing_magic" as const,
        keyProps: ["Amber Beacon", "Slumber Flowers"],
        lightingPalette: explorerPalette
      }
    },
    {
      chapterIndex: 3,
      chapterNumber: 4,
      title: "Chapter 4: The Slumber Sanctuary",
      chapterText: ch4Text,
      text: ch4Text,
      whisperLine: "Close your eyes, brave hero. Sleep is here, warm, safe, and sweet.",
      sleepyCue: "Inhale peace for 4 seconds... exhale dreams for 4 seconds...",
      moralReflection: "Resting easy in the gentle stillness of the quiet night.",
      choices: [],
      sceneMood: "deep_slumber",
      sceneDescriptor: {
        environmentBiome: "The Slumber Sanctuary",
        timeOfNight: "deep_slumber_sanctuary" as const,
        weatherParticles: "starlight_snow" as const,
        cameraWork: "crane_descend_nest" as const,
        heroAction: "curled_asleep" as const,
        petAction: "sleeping_curled" as const,
        keyProps: ["Cozy Slumber Nest", "Velvet Blankets"],
        lightingPalette: explorerPalette
      }
    }
  ];
  return chapters;
}

export function createVoiceApiApp(deps: VoiceApiDeps = {}) {
  const app = express();
  const env = deps.env || process.env;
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
      res.setHeader("Access-Control-Max-Age", "600");
    }
    if (req.method === "OPTIONS") {
      res.status(ok ? 204 : 403).end();
      return;
    }
    next();
  });
  app.use(express.json({ limit: "2mb" }));

  app.get(["/health", "/api/gemini/health"], (_req: Request, res: Response) => {
    const geminiConfigured = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim());
    res.setHeader("Cache-Control", "no-store");
    res.status(geminiConfigured ? 200 : 503).json({
      status: geminiConfigured ? "ok" : "degraded",
      service: "little-heroes-voice-api",
      checks: {
        gemini: geminiConfigured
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
    validate: { xForwardedForHeader: false },
  });

  const bedtimeStoryLimiter = rateLimit({
    windowMs: 60_000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => ipKeyGenerator(getRequestIp(req)),
    message: { error: "Too many requests, please slow down." },
    validate: { xForwardedForHeader: false },
  });

  // POST /api/gemini/picture-check { image } -> { verdict, reason }: a vision model looks at one story picture (characters standing in a
  // row facing the viewer? lettering painted in?). verdict is null when there is nothing to say; the app then keeps the picture.
  app.post("/api/gemini/picture-check", pictureCheckLimiter, async (req: Request, res: Response) => {
    const auth = await verifyVoiceApiMemberRequest(req, deps);
    if (!auth.ok || !auth.uid) {
      res.status(auth.status || 401).json({ error: auth.error || "Authentication required", verdict: null });
      return;
    }
    try {
      if (isRateLimited(`picture-check:${auth.uid}`, 90, 60_000)) {
        res.status(429).json({ error: "Too many requests, please slow down.", verdict: null });
        return;
      }
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        res.json({ verdict: null, reason: "no-key" });
        return;
      }
      const requestId = (req as Request & { requestId?: string }).requestId || null;
      const { GoogleGenAI } = await import("@google/genai");
      const result = await checkPictureWithGemini(new GoogleGenAI({ apiKey }), (req.body || {}).image, {
        model: process.env.GEMINI_PICTURE_MODEL || undefined,
        logger: createStoryLogger(requestId),
      });
      res.json(result);
    } catch (error) {
      const requestId = (req as Request & { requestId?: string }).requestId || null;
      logWarn("picture_check_error", "Picture check error", {
        requestId,
        error: errorMessage(error, "unknown"),
      });
      res.json({ verdict: null, reason: "error" });
    }
  });

  app.post(["/api/rex/bedtime-story", "/api/gemini/bedtime-story"], bedtimeStoryLimiter, async (req: Request, res: Response) => {
    const auth = await verifyVoiceApiMemberRequest(req, deps);
    if (!auth.ok || !auth.uid) {
      res.status(auth.status || 401).json({ error: auth.error || "Authentication required" });
      return;
    }
    try {
      if (isRateLimited(`bedtime:${auth.uid}`, 20, 60_000)) {
        res.status(429).json({ error: "Too many requests, please slow down." });
        return;
      }

      const body = (req.body || {}) as any;
      const realmId = safeId(body.realmId, "space");
      const moralId = safeId(body.moralId, "brave_dark");
      const realm = { id: realmId, name: humanize(realmId), subtitle: "", subBiomes: [] as string[], accentColor: "#00d2d3" };
      const moral = { id: moralId, name: humanize(moralId), moralGuidance: "", slumberResolution: "" };
      const request = buildRequest(body, { realm, moral });
      const petName: string = cleanName(body.petName, "Rex");

      const requestId = (req as Request & { requestId?: string }).requestId || null;
      const storyLogger = createStoryLogger(requestId);
      const apiKey = process.env.GEMINI_API_KEY;
      let generate: any = null;
      if (apiKey) {
        const { GoogleGenAI } = await import("@google/genai");
        generate = makeGeminiGenerate(new GoogleGenAI({ apiKey }), {
          model: process.env.GEMINI_STORY_MODEL || undefined,
          logger: storyLogger,
        });
      }

      const fallbackChapters = buildFallbackChapters(request.heroName, petName, realm.name, request.customWish);
      const common = {
        generate,
        request,
        recentTitles: Array.isArray(body.recentTitles) ? body.recentTitles : [],
        recentArchetypes: Array.isArray(body.recentArchetypes) ? body.recentArchetypes : [],
        proceduralChapter: (idx: number) => fallbackChapters[idx],
        logger: storyLogger,
      };

      const envelope = {
        success: true,
        storyId: `story_${Date.now()}`,
        theme: moralId,
        realm: realmId,
        realmId,
        realmName: realm.name,
        moralId,
        heroName: request.heroName,
        petName,
        seed: Date.now()
      };

      const { actNumber, chapterIndex } = body;
      const reqIdx = actNumber !== undefined ? Number(actNumber) - 1 : (chapterIndex !== undefined ? Number(chapterIndex) : undefined);

      if (reqIdx !== undefined && Number.isInteger(reqIdx) && reqIdx >= 0 && reqIdx <= 3) {
        const out = await generateBedtimeChapter({
          ...common,
          chapterIndex: reqIdx,
          bible: body.storyBible || null,
          previousSummaries: body.previousChapters
        });
        if (generate && out.source === "procedural") {
          logWarn("bedtime_chapter_fallback", "Bedtime chapter used offline fallback", {
            requestId,
            issues: out.issues,
          });
        }
        res.json({ ...envelope, ...out.chapter, storyBible: out.bible, generationSource: out.source, generationIssues: out.issues, ledgerCheck: out.ledgerCheck, researchUsed: out.researchUsed, safetyEvents: out.safetyEvents });
        return;
      }

      const story = await generateBedtimeStory(common);
      res.json({
        ...envelope,
        title: story.bible.title,
        archetypeId: story.bible.archetypeId,
        storyBible: story.bible,
        generationSources: story.sources,
        ledgerCheck: story.ledgerCheck,
        researchUsed: story.researchUsed,
        safetyEvents: story.safetyEvents,
        chapters: story.chapters
      });
    } catch (err) {
      const requestId = (req as Request & { requestId?: string }).requestId || null;
      const message = errorMessage(err, "Failed to generate bedtime story");
      logError("bedtime_story_error", "Bedtime story error", {
        requestId,
        status: 500,
        error: message,
      });
      res.status(500).json({ error: message });
    }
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
  { secrets: ["GEMINI_API_KEY"] },
  voiceApiApp
);
