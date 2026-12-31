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
import { createGemmaClient } from '../shared/ai/gemma.js';
import { STUDIO_MODEL, buildStudioPrompt } from '../shared/studioPrompts.js';

export { STUDIO_MODEL, buildStudioPrompt };

export const STUDIO_KINDS = ['weapon', 'hero_gear', 'pet_gear', 'badge', 'trophy', 'snack', 'furniture', 'pet_toy', 'villain'];
const IDEA_MAX = 300;
const NAME_MAX = 60;
// The Worker takes a reference picture of at most 400 KB, which is this long as base64.
const REFERENCE_MAX = 546000;
const REFERENCE_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/i;

/** What a drawing without words is of. */
const DRAWN = {
  weapon: 'a toy weapon', hero_gear: 'something a hero wears', pet_gear: 'something a pet wears', badge: 'a badge', trophy: 'a trophy',
  snack: 'a snack for a pet', furniture: 'a piece of furniture', pet_toy: 'a toy for a pet', villain: 'a silly germ villain'
};

const tidy = (value) => (typeof value === 'string' ? value.replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim() : '');

/** The kind, idea, name and seed of a request, checked: { error } is `request` (malformed) or `words` (not for kids). */
function readRequest(body, { needsIdea = true } = {}) {
  const kind = STUDIO_KINDS.includes(body?.kind) ? body.kind : '';
  const idea = tidy(body?.idea);
  if (!kind || (needsIdea && !idea) || idea.length > IDEA_MAX) return { error: 'request' };
  const avoidTopics = cleanTopics(body.avoidTopics);
  const name = tidy(body.name).slice(0, NAME_MAX);
  const fits = (text) => guardCompanionReply(text, { avoidTopics, allowShort: true }).ok;
  if ((idea && !fits(idea)) || (name && !fits(name))) return { error: 'words' };
  const seed = Number.isSafeInteger(body.seed) && body.seed > 0 ? body.seed % 2147483646 : crypto.randomInt(1, 2147483646);
  return { kind, idea, name, avoidTopics, seed };
}

const isPicture = (value) => typeof value === 'string' && value.length <= REFERENCE_MAX && REFERENCE_RE.test(value);

const refuse = (res, status, reason) => res.status(status).json({ success: false, reason });

/** Sign-in, household and rate limit as on the picture route; then `handle` gets the checked request and the Worker. */
function studioRoute(handle, { fetchImpl = null, env = process.env, logger = null, getAdminAuthImpl = getMemberCheckAdminAuth,
  getAdminDbImpl = getMemberCheckAdminDb, verifyIdTokenImpl = null } = {}, options = {}) {
  const log = logger || defaultLogger;
  return async function studioHandler(req, res) {
    const auth = await verifyImageProxyAuth(req, { env, getAdminAuthImpl, getAdminDbImpl, verifyIdTokenImpl });
    if (!auth.ok) {
      res.setHeader?.('Cache-Control', 'no-store');
      return res.status(auth.status).json({ success: false, error: auth.error });
    }
    const asked = readRequest(req.body, options);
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

/** The Worker's picture, or why there is none. */
function sendPicture(res, answer, seed, log) {
  if (!answer.json) return refuse(res, answer.status, answer.reason);
  const { dataUri, model, cutout } = answer.json;
  // Another model's picture (a Worker without the switch) or one that kept its background is not used.
  if (model !== STUDIO_MODEL || cutout !== true || typeof dataUri !== 'string' || !dataUri.startsWith('data:image/')) {
    log.warn?.('Studio picture refused', { event: 'studio_picture_refused', model: String(model || ''), cutout: cutout === true });
    return refuse(res, 502, 'failed');
  }
  return res.json({ success: true, imageUrl: dataUri, seed });
}

/** POST /api/studio/picture { kind, idea, name?, seed?, look?, reference?, avoidTopics? } */
export function createStudioPictureHandler(deps) {
  return studioRoute(async ({ req, res, asked, worker, log }) => {
    const look = asked.kind === 'villain' && req.body.look !== undefined ? req.body.look : 1;
    if (![1, 2, 3, 4].includes(look)) return refuse(res, 400, 'request');
    const reference = req.body.reference;
    // Looks 2 to 4 keep look 1's seed and are drawn from its picture.
    if (look > 1 && !isPicture(reference)) return refuse(res, 400, 'request');
    const answer = await worker('/', {
      prompt: buildStudioPrompt({ ...asked, look }),
      seed: asked.seed,
      model: STUDIO_MODEL,
      cutout: true,
      format: 'base64',
      ...(look > 1 ? { mode: 'item', referenceImages: [reference] } : { fallback: false })
    }, 36000);
    return sendPicture(res, answer, asked.seed, log);
  }, deps);
}

export const handleStudioPictureRequest = createStudioPictureHandler();

/** The prompt that turns a child's drawing (image 0) into a toy without correcting it. */
export function buildStudioDrawingPrompt({ kind, idea }) {
  const subject = kind === 'villain' ? 'figure' : 'object';
  const what = idea || DRAWN[kind];
  return `Image 0 is a child's drawing: ${what}. Turn exactly this drawing into a real toy ${subject}: keep its outline, its proportions, every color where it is, its lines, and all its odd and crooked details; do not correct or add anything. ` +
    `Soft 3D vinyl toy ${subject}, smooth matte plastic, rounded chunky shapes, rich clean colors, soft even studio light from the upper left, front view as in the drawing, whole ${subject} visible and centered with a wide margin, plain light gray background, no paper, no pedestal, no text, no letters, no people. ` +
    `Only this one ${subject}, nobody holds it.`;
}

/**
 * POST /api/studio/drawing { kind, drawing, idea?, seed?, avoidTopics? }. The app has cropped the drawing, checked on the
 * device that it is one, and encoded it again without the camera's data (HANDOFF.md, section 7). It is passed on to the
 * Worker and neither kept nor logged here.
 */
export function createStudioDrawingHandler(deps) {
  return studioRoute(async ({ req, res, asked, worker, log }) => {
    const drawing = req.body.drawing;
    if (!isPicture(drawing)) return refuse(res, 400, 'request');
    const answer = await worker('/', {
      prompt: buildStudioDrawingPrompt(asked),
      seed: asked.seed,
      model: STUDIO_MODEL,
      cutout: true,
      format: 'base64',
      mode: 'item',
      referenceImages: [drawing]
    }, 36000);
    return sendPicture(res, answer, asked.seed, log);
  }, deps, { needsIdea: false });
}

export const handleStudioDrawingRequest = createStudioDrawingHandler();

const WHAT = {
  weapon: 'a toy weapon for brushing battles. Keep what it is: a sword stays a sword, a bow stays a bow. Never call it a stick',
  hero_gear: 'something the child\'s hero wears',
  pet_gear: 'something the child\'s pet wears',
  badge: 'a badge the child can earn',
  trophy: 'a trophy the child can earn',
  snack: 'a snack for the child\'s pet',
  furniture: 'furniture for the child\'s room',
  pet_toy: 'a toy for the child\'s pet',
  villain: 'a silly germ villain that the child beats by brushing their teeth'
};

/** The request to the model for a thing's names, story and spoken line. */
export function buildStudioWordsRequest({ kind, idea, avoidTopics = [] }) {
  const voice = kind === 'villain'
    ? 'voice: one short, silly, harmless line the villain says.'
    : 'voice: one short line that Rex says about it. Rex is a friendly little dinosaur.';
  const avoid = avoidTopics.length ? ` The parent asked that you never mention: ${avoidTopics.join(', ')}.` : '';
  return {
    contents: `The thing is ${WHAT[kind]}. The parent described it as: ${idea}`,
    config: {
      systemInstruction: 'You name things in a gentle game for children of 4 to 8. Use simple, happy words and nothing scary. ' +
        `Answer only with JSON: {"names":["three different names of 2 or 3 words"],"story":"one or two short sentences","voice":"one short sentence"}. ${voice}${avoid}`,
      responseMimeType: 'application/json',
      maxOutputTokens: 300,
      temperature: 0.8
    }
  };
}

/** The model's words that are fit for a child, or null when there are no names. */
function readWords(text, avoidTopics) {
  let said;
  try {
    said = JSON.parse(String(text || '').replace(/^\s*```(?:json)?|```\s*$/g, ''));
  } catch (err) {
    ignoreExpectedError('the model answered with something other than JSON; the app uses its own words', err);
    return null;
  }
  const fit = (value, maxLength) => {
    const checked = guardCompanionReply(value, { avoidTopics, allowShort: true, maxLength: Infinity });
    return checked.ok && checked.text.length <= maxLength ? checked.text : '';
  };
  const names = [...new Set((Array.isArray(said?.names) ? said.names : []).map((name) => fit(name, NAME_MAX)).filter(Boolean))].slice(0, 3);
  return names.length ? { names, story: fit(said.story, 300), voice: fit(said.voice, 160) } : null;
}

/**
 * POST /api/studio/words { kind, idea, avoidTopics? } → { names, story, voice }. When it can't answer it says why
 * (`limit`, `offline` or `failed`) and the app keeps its own words. It never asks another model.
 */
export function createStudioWordsHandler(deps = {}) {
  return studioRoute(async ({ res, asked, log }) => {
    const ai = createGemmaClient({ env: deps.env || process.env, ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}), timeoutMs: 20_000 });
    if (!ai) return refuse(res, 503, 'offline');
    let answer;
    try {
      answer = await ai.models.generateContent(buildStudioWordsRequest(asked));
    } catch (err) {
      log.warn?.('Studio words failed', { event: 'studio_words_failed', status: err?.status || 0 });
      if (err?.status === 429) return refuse(res, 429, 'limit');
      return refuse(res, err?.status === 503 ? 503 : 502, err?.status === 503 ? 'offline' : 'failed');
    }
    const words = readWords(answer.text, asked.avoidTopics);
    return words ? res.json({ success: true, ...words }) : refuse(res, 502, 'failed');
  }, deps);
}

export const handleStudioWordsRequest = createStudioWordsHandler();

// The website's gear designer writes its own prompt, so it is bounded and answered only as JSON.
const PROMPT_MAX = 8000;

/**
 * POST /api/studio/idea { prompt, picture? } → { text }, for the website's parent studio: a designed item as JSON, or
 * what a child's drawing shows. Gemma writes it. Nothing is kept or logged; the page checks every word before use.
 */
export function createStudioIdeaHandler({ fetchImpl = null, env = process.env, logger = null, getAdminAuthImpl = getMemberCheckAdminAuth,
  getAdminDbImpl = getMemberCheckAdminDb, verifyIdTokenImpl = null } = {}) {
  const log = logger || defaultLogger;
  return async function studioIdeaHandler(req, res) {
    const auth = await verifyImageProxyAuth(req, { env, getAdminAuthImpl, getAdminDbImpl, verifyIdTokenImpl });
    if (!auth.ok) {
      res.setHeader?.('Cache-Control', 'no-store');
      return res.status(auth.status).json({ success: false, error: auth.error });
    }
    const { prompt, picture } = req.body || {};
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > PROMPT_MAX || (picture !== undefined && !isPicture(picture))) {
      return refuse(res, 400, 'request');
    }
    if (isRateLimited(getImageRateLimitKey(req, auth), ILLUSTRATION_LIMIT_PER_MIN, 60_000)) return refuse(res, 429, 'limit');
    const ai = createGemmaClient({ env, ...(fetchImpl ? { fetchImpl } : {}), timeoutMs: 20_000 });
    if (!ai) return refuse(res, 503, 'offline');
    const parts = [{ text: prompt }];
    if (picture) {
      const [, mimeType, data] = /^data:([^;]+);base64,(.*)$/.exec(picture);
      parts.push({ inlineData: { mimeType, data } });
    }
    try {
      const answer = await ai.models.generateContent({
        contents: [{ role: 'user', parts }],
        config: {
          systemInstruction: 'You design things for a gentle game for children of 3 to 9. Nothing scary, violent or rude. Answer only with JSON.',
          responseMimeType: 'application/json',
          maxOutputTokens: 700
        }
      });
      return res.json({ success: true, text: String(answer.text || '') });
    } catch (err) {
      log.warn?.('Studio idea failed', { event: 'studio_idea_failed', status: err?.status || 0 });
      if (err?.status === 429) return refuse(res, 429, 'limit');
      return refuse(res, err?.status === 503 ? 503 : 502, err?.status === 503 ? 'offline' : 'failed');
    }
  };
}

export const handleStudioIdeaRequest = createStudioIdeaHandler();
