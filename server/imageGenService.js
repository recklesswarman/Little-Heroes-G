/**
 * Bedtime Storybook Image Generation Service
 * Proxies requests to Cloudflare Workers AI free image generator API
 * (saurav-z/free-image-generation-api) with in-memory caching and resilient fallbacks.
 */

import crypto from 'node:crypto';
import { computeMd5 } from '../src/utils/md5.js';
import { extractSceneMoment, buildDetailedPrompt } from '../shared/storyEngine/scenes.js';
import { DEFAULT_HERO_LOOK_DETAILED } from '../shared/storyEngine/avatarLook.js';
import { getMemberCheckAdminAuth, getMemberCheckAdminDb } from './adminFirestore.js';
import {
  extractBearerToken,
  extractHouseholdCode,
  verifyHouseholdMemberRequest
} from './householdMemberAuth.js';
import { isRateLimited } from './geminiService.js';
import { logger as defaultLogger, ignoreExpectedError } from './logger.js';
import { createSingleFlight } from './singleFlight.js';
import { tracedFetch } from './tracedFetch.js';

// Each picture spends the family's Cloudflare/Gemini allowance, so cap callers per user/IP
// (a story night is ~2 pictures per chapter plus a character sheet).
export const ILLUSTRATION_LIMIT_PER_MIN = 30;
const MAX_SVG_FIELD_LEN = 64;

export function getTrustedSocketIp(req) {
  const remote = req?.socket?.remoteAddress || req?.connection?.remoteAddress || req?.ip || 'unknown';
  return String(remote).trim() || 'unknown';
}

function isLocalPrivateAddress(rawIp) {
  const ip = String(rawIp || '').trim().toLowerCase().replace(/^::ffff:/, '');
  if (!ip) return false;
  if (ip === '127.0.0.1' || ip === '::1') return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.')) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return true;
  if (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80:')) return true;
  return false;
}

function isLocalAuthBypassAllowed(req, env = process.env) {
  const flag = String(env?.ALLOW_UNAUTHENTICATED_LOCAL_IMAGE_PROXY || '').trim().toLowerCase();
  if (flag !== '1' && flag !== 'true' && flag !== 'yes') return false;
  // Never allow bypass on hosted Cloud Run / Firebase App Hosting deployments.
  if (String(env?.K_SERVICE || '').trim()) return false;
  // A request relayed by a local reverse proxy or tunnel (e.g. cloudflared on the Pi) arrives
  // from 127.0.0.1 but came from the internet: never treat proxied requests as local.
  const headers = req?.headers || {};
  if (headers['x-forwarded-for'] || headers['cf-connecting-ip'] || headers['forwarded'] || headers['x-real-ip']) {
    return false;
  }
  return isLocalPrivateAddress(getTrustedSocketIp(req));
}

export function getImageRateLimitKey(req, { uid = '', householdCode = '' } = {}) {
  const cleanHousehold = typeof householdCode === 'string' ? householdCode.trim() : '';
  if (cleanHousehold) return `illustration:hh:${cleanHousehold}`;
  const cleanUid = typeof uid === 'string' ? uid.trim() : '';
  if (cleanUid) return `illustration:uid:${cleanUid}`;
  return `illustration:ip:${getTrustedSocketIp(req)}`;
}

/**
 * Verifies a Firebase ID token and active, non-revoked household membership for the image proxy
 * routes via `verifyHouseholdMemberRequest`. Fails closed with 401 (missing/invalid token),
 * 403 (missing/invalid/retired household code, non-member, or revoked member), or 503
 * (Admin Auth / Admin Firestore unavailable), with an explicit local-only dev/Pi bypass flag
 * (`ALLOW_UNAUTHENTICATED_LOCAL_IMAGE_PROXY=1`).
 */
export async function verifyImageProxyAuth(
  req,
  {
    env = process.env,
    getAdminAuthImpl = getMemberCheckAdminAuth,
    getAdminDbImpl = getMemberCheckAdminDb,
    verifyIdTokenImpl = null
  } = {}
) {
  if (req?.imageAuth && typeof req.imageAuth === 'object') {
    const preVerifiedUid = typeof req.imageAuth.uid === 'string' ? req.imageAuth.uid.trim() : '';
    const preVerifiedHouseholdCode = typeof req.imageAuth.householdCode === 'string'
      ? req.imageAuth.householdCode.trim()
      : '';
    if (preVerifiedUid) {
      return { ok: true, uid: preVerifiedUid, householdCode: preVerifiedHouseholdCode };
    }
    if (req.imageAuth.localBypass === true && isLocalAuthBypassAllowed(req, env)) {
      return { ok: true, uid: '', householdCode: '', localBypass: true };
    }
  }

  const token = extractBearerToken(req);
  if (!token && isLocalAuthBypassAllowed(req, env)) {
    return { ok: true, uid: '', householdCode: '', localBypass: true };
  }

  const result = await verifyHouseholdMemberRequest(req, extractHouseholdCode(req), {
    env,
    getAdminAuthImpl,
    getAdminDbImpl,
    verifyIdTokenImpl,
    eventPrefix: 'image_proxy_auth',
    serviceName: 'Image proxy'
  });
  if (!result.ok) {
    return result;
  }

  return { ok: true, uid: result.uid, householdCode: result.householdCode };
}

/**
 * Express middleware that requires a verified Firebase ID token and active household membership
 * before reaching POST /api/story/illustration or POST /api/ai/image.
 */
export function createRequireImageAuthMiddleware({
  env = process.env,
  getAdminAuthImpl = getMemberCheckAdminAuth,
  getAdminDbImpl = getMemberCheckAdminDb,
  verifyIdTokenImpl = null
} = {}) {
  return async function requireImageAuthMiddleware(req, res, next) {
    const authResult = await verifyImageProxyAuth(req, {
      env,
      getAdminAuthImpl,
      getAdminDbImpl,
      verifyIdTokenImpl
    });
    if (!authResult.ok) {
      if (typeof res?.setHeader === 'function') {
        res.setHeader('Cache-Control', 'no-store');
      }
      return res.status(authResult.status).json({
        success: false,
        error: authResult.error
      });
    }
    req.imageAuth = {
      uid: authResult.uid,
      householdCode: authResult.householdCode || '',
      localBypass: Boolean(authResult.localBypass)
    };
    return next();
  };
}

export const requireImageAuth = createRequireImageAuthMiddleware();

// FLUX.1 schnell reads long prompts; the Worker keeps its own fallback chain, so this is the model asked for first.
const DEFAULT_IMAGE_MODEL = '@cf/black-forest-labs/flux-1-schnell';

const imageCache = new Map();
const imageInFlight = createSingleFlight();
const MAX_CACHE_SIZE = 50;

const imageGenStats = {
  cache_hit: 0,
  worker_success: 0,
  svg_fallback: 0,
  error: 0
};

export function getImageGenStats() {
  return { ...imageGenStats };
}

export function resetImageGenStats() {
  imageGenStats.cache_hit = 0;
  imageGenStats.worker_success = 0;
  imageGenStats.svg_fallback = 0;
  imageGenStats.error = 0;
}

export function clearImageGenCache() {
  imageCache.clear();
  imageInFlight.clear();
}

function recordImageOutcome(logTarget, { outcome, provider, latencyMs, fallbackUsed, hasReferenceImages = false }) {
  try {
    if (Object.hasOwn(imageGenStats, outcome)) {
      imageGenStats[outcome] += 1;
    }
    const fields = {
      event: 'image_generation_outcome',
      outcome,
      provider,
      latencyMs: typeof latencyMs === 'number' && Number.isFinite(latencyMs) ? Math.max(0, Math.round(latencyMs)) : 0,
      fallbackUsed: Boolean(fallbackUsed),
      hasReferenceImages: Boolean(hasReferenceImages)
    };
    const active = logTarget || defaultLogger;
    if (fallbackUsed) {
      if (typeof active?.warn === 'function') active.warn('Image generation outcome', fields);
      else defaultLogger.warn('Image generation outcome', fields);
    } else if (typeof active?.info === 'function') {
      active.info('Image generation outcome', fields);
    } else {
      defaultLogger.info('Image generation outcome', fields);
    }
  } catch (err) {
    ignoreExpectedError('best-effort image outcome telemetry must not disrupt responses', err);
  }
}

/**
 * Builds a prompt for 3D Pixar / Claymation bedtime story illustrations
 * adhering strictly to the Explorer Palette (zero pink/purple).
 */
export function buildBedtimeIllustrationPrompt(params = {}) {
  const {
    chapterText = '',
    chapterNumber = 1,
    sceneType = 'scene_a',
    realmName = 'Starlight Woods',
    petArchetype = 'dino',
    magicItem = 'Starlight Lantern'
  } = params;
  // Same builder as the planned pictures: detailed, name-free, on-palette (no colour is ever named to be avoided).
  const moment = extractSceneMoment(chapterText, sceneType)
    || (sceneType === 'scene_b'
      ? 'the hero and the companion share a quiet magical moment together'
      : 'the hero and the companion set out together on a cozy evening journey');
  return buildDetailedPrompt({
    moment,
    heroDesc: `a cheerful toddler with a big happy smile, ${DEFAULT_HERO_LOOK_DETAILED}`,
    petDesc: `a cute baby ${petArchetype}`,
    setting: `a magical bedtime realm of ${realmName}`,
    centralObject: `a softly glowing ${magicItem}`,
    chapterIndex: Math.max(0, Math.min(3, (Number(chapterNumber) || 1) - 1)),
    sceneType
  });
}

/**
 * Factory for POST /api/story/illustration and POST /api/ai/image
 * (supports fetchImpl/env/logger/auth injection in tests).
 */
export function createStoryIllustrationHandler({
  fetchImpl = null,
  env = process.env,
  logger = null,
  getAdminAuthImpl = getMemberCheckAdminAuth,
  getAdminDbImpl = getMemberCheckAdminDb,
  verifyIdTokenImpl = null
} = {}) {
  return async function handleStoryIllustration(req, res) {
    const authResult = await verifyImageProxyAuth(req, {
      env,
      getAdminAuthImpl,
      getAdminDbImpl,
      verifyIdTokenImpl
    });
    if (!authResult.ok) {
      if (typeof res?.setHeader === 'function') {
        res.setHeader('Cache-Control', 'no-store');
      }
      return res.status(authResult.status).json({
        success: false,
        error: authResult.error
      });
    }
    if (isRateLimited(getImageRateLimitKey(req, authResult), ILLUSTRATION_LIMIT_PER_MIN, 60_000)) {
      return res.status(429).json({ success: false, error: 'Too many pictures right now, try again in a minute.' });
    }
    const startedAt = Date.now();
    try {
      const {
        sessionId = '',
        chapterIndex,
        chapterNumber = 1,
        chapterTitle = '',
        chapterText = '',
        realmName = 'Fantasy Realm',
        realmId = 'space',
        heroName = 'Little Hero',
        petName = 'Rex',
        petArchetype = 'dino',
        magicItem = 'Starlight Lantern',
        seed: reqSeed,
        negative_prompt: reqNegPrompt,
        prompt: customPrompt,
        sceneType: reqSceneType,
        referenceImages: reqReferences,
        cutout: reqCutout
      } = req.body || {};
      // Things from the Parent Studio stand on other pictures, so the Worker cuts them out (transparent WebP).
      const cutout = reqCutout === true;
      // The story's first picture(s), so later pages keep the same characters (the Worker uses FLUX.2 klein).
      const referenceImages = Array.isArray(reqReferences)
        ? reqReferences.filter((r) => typeof r === 'string' && /^data:image\/(jpeg|png|webp);base64,/i.test(r) && r.length < 600000).slice(0, 2)
        : [];

      const chIdx = chapterIndex ?? (chapterNumber - 1);
      const safeSessionId = typeof sessionId === 'string' && sessionId ? sessionId.slice(0, 128) : 'story';
      const safeChapterText = typeof chapterText === 'string' ? chapterText.slice(0, 20000) : '';
      const sceneType = reqSceneType === 'scene_b' ? 'scene_b' : 'scene_a';
      const safePrompt = typeof customPrompt === 'string' ? customPrompt.slice(0, 4000) : '';
      // The two pictures of a chapter share a session and chapter text: the key must tell them apart (and follow the
      // prompt), or the second picture would come back as the first one's cached image.
      const cacheKey = `${safeSessionId}_ch${chIdx}_${sceneType}_${computeMd5(safeChapterText)}_${computeMd5(safePrompt)}${cutout ? '_cutout' : ''}`;

      const promptParams = { chapterTitle, chapterText: safeChapterText, chapterNumber, realmName, realmId, heroName, petName, petArchetype, magicItem, sceneType };
      const prompt = safePrompt || buildBedtimeIllustrationPrompt(promptParams);

      const seed = reqSeed !== undefined && reqSeed !== null
        ? Number(reqSeed)
        : crypto.randomInt(1, 2147483647);
      const negative_prompt = reqNegPrompt || "pink, purple, magenta, violet, neon pink, scary, dark, deformed, blurry";

      // Check in-memory cache
      if (imageCache.has(cacheKey)) {
        recordImageOutcome(logger, {
          outcome: 'cache_hit',
          provider: 'in-memory-cache',
          latencyMs: Date.now() - startedAt,
          fallbackUsed: false,
          hasReferenceImages: referenceImages.length > 0
        });
        return res.json({
          success: true,
          imageUrl: imageCache.get(cacheKey),
          cached: true,
          cacheKey,
          prompt,
          seed
        });
      }

      const workerUrl = env.CLOUDFLARE_IMAGE_API_URL ||
                        env.CLOUDFLARE_WORKER_URL ||
                        env.FREE_IMAGE_API_URL || 'https://little-heroes-free-image-api.recklesswarman.workers.dev';

      // The Worker has no shared key; it only accepts requests from allow-listed origins.
      const workerOrigin = env.CLOUDFLARE_IMAGE_ORIGIN || 'https://little-heroes-quest-8842.web.app';

      if (workerUrl) {
        try {
          const cleanWorkerUrl = workerUrl.endsWith('/') ? workerUrl : `${workerUrl}/`;
          const dataUri = await imageInFlight.run(cacheKey, async () => {
            if (imageCache.has(cacheKey)) {
              return imageCache.get(cacheKey);
            }
            const cfRes = await tracedFetch(
              cleanWorkerUrl,
              {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'Origin': workerOrigin
                },
                body: JSON.stringify({
                  prompt,
                  model: env.CLOUDFLARE_AI_MODEL || DEFAULT_IMAGE_MODEL,
                  seed,
                  negative_prompt,
                  ...(referenceImages.length ? { referenceImages } : {}),
                  ...(cutout ? { cutout: true } : {}),
                  format: 'base64'
                })
              },
              {
                fetchImpl,
                timeoutMs: referenceImages.length || cutout ? 36000 : 25000,
                target: 'cloudflare-image-worker',
                env,
                logger
              }
            );

            if (!cfRes.ok) return '';

            const contentType = cfRes.headers?.get?.('content-type') || '';
            let generatedDataUri;

            if (contentType.includes('application/json')) {
              const json = await cfRes.json();
              generatedDataUri = json.dataUri || json.imageUrl || json.url || '';
            } else {
              // Raw binary image
              const buffer = await cfRes.arrayBuffer();
              const base64 = Buffer.from(buffer).toString('base64');
              generatedDataUri = `data:image/jpeg;base64,${base64}`;
            }

            if (generatedDataUri) {
              // Store in cache
              if (imageCache.size >= MAX_CACHE_SIZE) {
                const oldestKey = imageCache.keys().next().value;
                imageCache.delete(oldestKey);
              }
              imageCache.set(cacheKey, generatedDataUri);
            }

            return generatedDataUri;
          });

          if (dataUri) {
            recordImageOutcome(logger, {
              outcome: 'worker_success',
              provider: 'cloudflare-workers-ai',
              latencyMs: Date.now() - startedAt,
              fallbackUsed: false,
              hasReferenceImages: referenceImages.length > 0
            });
            return res.json({
              success: true,
              imageUrl: dataUri,
              provider: 'cloudflare-workers-ai',
              prompt,
              seed,
              cacheKey
            });
          }
        } catch (err) {
          ignoreExpectedError('tracedFetch already logged image generation error; falling back to SVG', err);
        }
      }

      // High quality SVG Storybook fallback if Cloudflare Worker is not configured or offline
      const fallbackDataUri = generateStorybookSvgDataUri({
        realmId,
        realmName,
        chapterNumber,
        heroName,
        petName,
        chapterTitle
      });

      recordImageOutcome(logger, {
        outcome: 'svg_fallback',
        provider: 'storybook-procedural-fallback',
        latencyMs: Date.now() - startedAt,
        fallbackUsed: true,
        hasReferenceImages: referenceImages.length > 0
      });
      return res.json({
        success: true,
        imageUrl: fallbackDataUri,
        isFallback: true,
        provider: 'storybook-procedural-fallback',
        prompt,
        seed,
        cacheKey,
        message: workerUrl ? 'Cloudflare Workers AI unavailable; used fallback' : 'Configure CLOUDFLARE_IMAGE_API_URL to enable live AI illustrations'
      });

    } catch (err) {
      recordImageOutcome(logger, {
        outcome: 'error',
        provider: 'storybook-image-service',
        latencyMs: Date.now() - startedAt,
        fallbackUsed: true
      });
      return res.status(500).json({
        success: false,
        error: err.message
      });
    }
  };
}

/**
 * Handles POST /api/story/illustration
 */
export const handleStoryIllustrationRequest = createStoryIllustrationHandler();

function escapeXml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeSvgText(value, fallback, maxLen = MAX_SVG_FIELD_LEN) {
  if (value === null || value === undefined) return escapeXml(fallback);
  const cleaned = String(value)
    .slice(0, maxLen * 4)
    .replace(/\p{Cc}/gu, ' ')
    .trim();
  if (!cleaned) return escapeXml(fallback);
  return escapeXml(cleaned.slice(0, maxLen));
}

/**
 * High-resolution Storybook fallback illustration in Explorer Palette
 */
export function generateStorybookSvgDataUri({ realmId, realmName, chapterNumber, heroName, petName } = {}) {
  const bgColors = {
    space: ['#07131d', '#00253d', '#00d2d3'],
    woods: ['#09141e', '#0b2b1a', '#2ecc71'],
    cloud: ['#09141e', '#1c2838', '#ffb961'],
    dino:  ['#09141e', '#23180c', '#f39c12']
  };

  const safeRealmId = typeof realmId === 'string' && Object.hasOwn(bgColors, realmId)
    ? realmId
    : 'space';
  const colors = bgColors[safeRealmId];

  const safeHeroName = sanitizeSvgText(heroName, 'Little Hero');
  const safePetName = sanitizeSvgText(petName, 'Rex');
  const safeChapterNumber = sanitizeSvgText(chapterNumber, '1');
  const safeRealmName = sanitizeSvgText(realmName, 'Fantasy Realm');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" width="100%" height="100%">
    <defs>
      <linearGradient id="bgGrad" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="${colors[0]}" />
        <stop offset="70%" stop-color="${colors[1]}" />
        <stop offset="100%" stop-color="#09141e" />
      </linearGradient>
      <radialGradient id="glow" cx="50%" cy="40%" r="50%">
        <stop offset="0%" stop-color="${colors[2]}" stop-opacity="0.35" />
        <stop offset="100%" stop-color="${colors[2]}" stop-opacity="0" />
      </radialGradient>
      <filter id="softGlow">
        <feGaussianBlur stdDeviation="6" result="coloredBlur"/>
        <feMerge>
          <feMergeNode in="coloredBlur"/>
          <feMergeNode in="SourceGraphic"/>
        </feMerge>
      </filter>
    </defs>
    
    <!-- Night Sky -->
    <rect width="100%" height="100%" fill="url(#bgGrad)" />
    <circle cx="400" cy="220" r="260" fill="url(#glow)" />
    
    <!-- Twinkling Constellations -->
    <g fill="#ffffff" opacity="0.8">
      <circle cx="120" cy="80" r="2" />
      <circle cx="240" cy="60" r="2.5" />
      <circle cx="360" cy="95" r="1.8" />
      <circle cx="520" cy="50" r="3" />
      <circle cx="680" cy="110" r="2" />
      <circle cx="720" cy="65" r="2.5" />
      <circle cx="180" cy="160" r="1.5" />
      <circle cx="620" cy="180" r="2.2" />
    </g>

    <!-- Gentle Moon / Horizon Glow -->
    <circle cx="400" cy="160" r="60" fill="${colors[2]}" opacity="0.2" filter="url(#softGlow)" />
    <circle cx="400" cy="160" r="45" fill="#ffb961" opacity="0.75" />
    <circle cx="385" cy="150" r="40" fill="${colors[0]}" />

    <!-- Cozy Storybook Nest Hills -->
    <path d="M 0 380 Q 200 320 400 360 T 800 380 L 800 500 L 0 500 Z" fill="#09141e" opacity="0.95" />
    <path d="M 0 420 Q 300 380 550 410 T 800 430 L 800 500 L 0 500 Z" fill="#050c13" />

    <!-- Chapter Header Plaque -->
    <rect x="250" y="420" width="300" height="48" rx="24" fill="#0f2334" stroke="${colors[2]}" stroke-width="2" opacity="0.9" />
    <text x="400" y="445" font-family="system-ui, sans-serif" font-weight="900" font-size="14" fill="#ffffff" text-anchor="middle">
      ${safeHeroName} &amp; ${safePetName} • Chapter ${safeChapterNumber}
    </text>
    <text x="400" y="460" font-family="system-ui, sans-serif" font-weight="600" font-size="10" fill="${colors[2]}" text-anchor="middle">
      ${safeRealmName}
    </text>
  </svg>`;

  const base64 = Buffer.from(svg).toString('base64');
  return `data:image/svg+xml;base64,${base64}`;
}
