/**
 * The reward studio's picture route (docs/sketches/ai-studio/HANDOFF.md, section 5): the picture of something a parent
 * makes. The app sends the kind and the idea, never a prompt. Pictures come from FLUX.2 klein 4B through the Cloudflare
 * Worker, with the background cut out. There is no stand-in picture: a failure says why (`limit`, `offline` or `failed`).
 * Prices and bonuses never come from here.
 */
import crypto from 'node:crypto';
import { guardCompanionReply, cleanTopics } from '../shared/storyEngine/companionGuard.js';
import { getMemberCheckAdminAuth, getMemberCheckAdminDb } from './adminFirestore.js';
import { verifyImageProxyAuth, getImageRateLimitKey, ILLUSTRATION_LIMIT_PER_MIN } from './imageGenService.js';
import { isRateLimited } from './requestRateLimit.js';
import { logger as defaultLogger, ignoreExpectedError } from './logger.js';
import { tracedFetch } from './tracedFetch.js';

export const STUDIO_KINDS = ['weapon', 'hero_gear', 'pet_gear', 'badge', 'trophy', 'snack', 'furniture', 'pet_toy', 'villain'];
export const STUDIO_MODEL = '@cf/black-forest-labs/flux-2-klein-4b';
const IDEA_MAX = 300;
const NAME_MAX = 60;
// The Worker takes a reference picture of at most 400 KB, which is this long as base64.
const REFERENCE_MAX = 546000;
const REFERENCE_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/i;

// The prompts that made the shop's pictures.
const style = (subject) => `Soft 3D vinyl toy ${subject}, smooth matte plastic, rounded chunky shapes, rich clean colors, soft even studio light from the upper left, slight three-quarter view, whole ${subject} visible and centered with a wide margin, plain light gray background, no pedestal, no text, no letters, no people. `;
const KIND_LINES = {
  badge: ' Made as one chunky round pin badge with a raised rim, front view, on a dark face.',
  trophy: ' One trophy standing on its base.'
};
const TAIL = ' Only this one object, no character, no extra objects, nobody wears or holds it. No pink, no purple. Chunky toy proportions, soft matte plastic, gentle shadows.';
const LOOKS = {
  2: 'it looks worried and annoyed, mouth a little open, one eyebrow raised, and a few patches of white toothpaste foam sit on its head and one shoulder.',
  3: 'it looks dizzy and tired, eyes half closed, tongue out, thick white toothpaste foam with bubbles covers the top of its head and both shoulders.',
  4: 'now it is clean, shiny and good. Big friendly smile with white teeth, round happy eyes with black pupils, relaxed eyebrows, no drips, no foam, and it holds a teal toothbrush.'
};

/** The picture prompt. A villain has four looks; looks 2 to 4 are drawn from look 1. */
export function buildStudioPrompt({ kind, idea, name = '', look = 1 }) {
  if (kind !== 'villain') return `${style('object')}${name || idea}: ${idea}${KIND_LINES[kind] || ''}${TAIL}`;
  if (look === 1) return `${style('figure')}A funny character: ${idea}. Cheeky mischievous grin, thick angry eyebrows, yellow eyes. Friendly enough for a five year old.`;
  return `${style('figure')}Draw the exact same character as in image 0, ${idea}: same body, same colors, same size, same pose and same camera angle. Change only this: ${LOOKS[look]}`;
}

const tidy = (value) => (typeof value === 'string' ? value.replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim() : '');

/** The kind, idea, name and seed of a request, checked: { error } is `request` (malformed) or `words` (not for kids). */
function readRequest(body) {
  const kind = STUDIO_KINDS.includes(body?.kind) ? body.kind : '';
  const idea = tidy(body?.idea);
  if (!kind || !idea || idea.length > IDEA_MAX) return { error: 'request' };
  const avoidTopics = cleanTopics(body.avoidTopics);
  const name = tidy(body.name).slice(0, NAME_MAX);
  const fits = (text) => guardCompanionReply(text, { avoidTopics, allowShort: true }).ok;
  if (!fits(idea) || (name && !fits(name))) return { error: 'words' };
  const seed = Number.isSafeInteger(body.seed) && body.seed > 0 ? body.seed % 2147483646 : crypto.randomInt(1, 2147483646);
  return { kind, idea, name, avoidTopics, seed };
}

const refuse = (res, status, reason) => res.status(status).json({ success: false, reason });

/** Sign-in, household and rate limit as on the picture route; then `handle` gets the checked request and the Worker. */
function studioRoute(handle, { fetchImpl = null, env = process.env, logger = null, getAdminAuthImpl = getMemberCheckAdminAuth,
  getAdminDbImpl = getMemberCheckAdminDb, verifyIdTokenImpl = null } = {}) {
  const log = logger || defaultLogger;
  return async function studioHandler(req, res) {
    const auth = await verifyImageProxyAuth(req, { env, getAdminAuthImpl, getAdminDbImpl, verifyIdTokenImpl });
    if (!auth.ok) {
      res.setHeader?.('Cache-Control', 'no-store');
      return res.status(auth.status).json({ success: false, error: auth.error });
    }
    const asked = readRequest(req.body);
    if (asked.error) return refuse(res, 400, asked.error);
    if (isRateLimited(getImageRateLimitKey(req, auth), ILLUSTRATION_LIMIT_PER_MIN, 60_000)) return refuse(res, 429, 'limit');

    const workerUrl = (env.CLOUDFLARE_IMAGE_API_URL || env.CLOUDFLARE_WORKER_URL || env.FREE_IMAGE_API_URL ||
      'https://little-heroes-free-image-api.recklesswarman.workers.dev').replace(/\/$/, '');
    /** POSTs to the Worker: { json } or { status, reason } for the answer to the app. */
    const worker = async (path, payload, timeoutMs) => {
      try {
        const answer = await tracedFetch(`${workerUrl}${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: env.CLOUDFLARE_IMAGE_ORIGIN || 'https://little-heroes-quest-8842.web.app' },
          body: JSON.stringify(payload)
        }, { fetchImpl, timeoutMs, target: 'cloudflare-image-worker', env, logger });
        if (answer.status === 429) return { status: 429, reason: 'limit' };
        if (!answer.ok) return { status: 502, reason: 'failed' };
        return { json: await answer.json() };
      } catch (err) {
        ignoreExpectedError('tracedFetch already logged the Worker call; the app is told it is offline', err);
        return { status: 503, reason: 'offline' };
      }
    };
    try {
      return await handle({ req, res, asked, worker, log });
    } catch (err) {
      log.warn?.('Studio request failed', { event: 'studio_failed', message: String(err?.message || err).slice(0, 200) });
      return refuse(res, 500, 'failed');
    }
  };
}

/** POST /api/studio/picture { kind, idea, name?, seed?, look?, reference?, avoidTopics? } */
export function createStudioPictureHandler(deps) {
  return studioRoute(async ({ req, res, asked, worker, log }) => {
    const look = asked.kind === 'villain' && req.body.look !== undefined ? req.body.look : 1;
    if (![1, 2, 3, 4].includes(look)) return refuse(res, 400, 'request');
    const reference = req.body.reference;
    // Looks 2 to 4 keep look 1's seed and are drawn from its picture.
    if (look > 1 && !(typeof reference === 'string' && reference.length <= REFERENCE_MAX && REFERENCE_RE.test(reference))) {
      return refuse(res, 400, 'request');
    }
    const answer = await worker('/', {
      prompt: buildStudioPrompt({ ...asked, look }),
      seed: asked.seed,
      model: STUDIO_MODEL,
      cutout: true,
      format: 'base64',
      ...(look > 1 ? { mode: 'item', referenceImages: [reference] } : { fallback: false })
    }, 36000);
    if (!answer.json) return refuse(res, answer.status, answer.reason);
    const { dataUri, model, cutout } = answer.json;
    // Another model's picture (a Worker without the switch) or one that kept its background is not used.
    if (model !== STUDIO_MODEL || cutout !== true || typeof dataUri !== 'string' || !dataUri.startsWith('data:image/')) {
      log.warn?.('Studio picture refused', { event: 'studio_picture_refused', model: String(model || ''), cutout: cutout === true });
      return refuse(res, 502, 'failed');
    }
    return res.json({ success: true, imageUrl: dataUri, seed: asked.seed });
  }, deps);
}

export const handleStudioPictureRequest = createStudioPictureHandler();
