// Kokoro bedtime voice on the family Pi: each story chapter is read ahead of time (as soon as its
// text exists) and kept on the Pi, so the bedtime story plays in a warm, natural voice with the
// words lighting up as they are read. Live Rex chat keeps using Piper.
//
//   POST /api/local/story-audio            {text, voice?}  -> {status:'ready', id, words, duration}
//                                                     or 202 {status:'rendering', id} (ask again soon)
//                                                     or {status:'failed'|'off'} (use Piper / browser voice)
//   GET  /api/local/story-audio/<id>.wav            the chapter audio
//
// The cache/render pipeline is generic (keyed by a hash of text + voice, nothing
// story-specific), so battle hype lines reuse it with a different, more energetic
// voice (src/services/battleHypeAudioService.js) rather than growing a second
// Kokoro pipeline; `voice` is optional and bedtime stories never send it, so their
// behavior (and cache) is unchanged.
//
// The Kokoro service is scripts/pi/voice-extras/voice_extras.py (KOKORO_URL, default
// http://127.0.0.1:5010 on the Pi). Files live in STORY_AUDIO_DIR (default ~/apps/story-audio),
// newest 300 kept. Hosted servers relay these routes to the Pi (server/piRelayService.js).
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { tracedFetch } from './tracedFetch.js';
import { getTraceContext, runWithTraceContext, deriveChildTraceContext } from './traceContext.js';
import os from 'node:os';
import { logger } from './logger.js';
import path from 'node:path';
import { isAllowedLocalCaller } from './localAiService.js';
import { getClientIp, logSecurityEvent, shouldLogSecurityEvent } from './securityLogger.js';

export const STORY_AUDIO_MAX_CHARS = 6000;
export const STORY_AUDIO_BATCH_MAX_ITEMS = 40;
export const STORY_AUDIO_BATCH_MAX_ITEM_CHARS = 240;
// Most batch (prewarm) clips waiting at once, so repeated batches can't pile unbounded work on the Pi.
export const STORY_AUDIO_BATCH_MAX_QUEUED = 120;
const RENDER_TIMEOUT_MS = 6 * 60 * 1000; // a long chapter on a Pi 4 takes a minute or two
const FAILED_RETRY_MS = 10 * 60 * 1000;
const KEEP_FILES = 300;
const PRUNE_STAT_CONCURRENCY = 32;
const ID_RE = /^[a-f0-9]{24}$/;
const VOICE_RE = /^[a-z]{2}_[a-z]{1,20}$/;

const trimSlash = (url) => String(url || '').trim().replace(/\/+$/, '');

/** Where Kokoro is, or '' when it is off (no Pi voice setup, or set to "off"). */
export function getStoryAudioConfig(env = process.env) {
  const onPi = Boolean(env.PIPER_URL || env.PIPER_TTS_URL || env.KOKORO_URL);
  const raw = env.KOKORO_URL === 'off' ? '' : trimSlash(env.KOKORO_URL || (onPi ? 'http://127.0.0.1:5010' : ''));
  return {
    kokoroUrl: /^https?:\/\//i.test(raw) ? raw : '',
    voice: VOICE_RE.test(env.KOKORO_VOICE || '') ? env.KOKORO_VOICE : 'af_heart',
    dir: env.STORY_AUDIO_DIR || path.join(os.homedir(), 'apps', 'story-audio')
  };
}

/** Text as it is read: control characters out, spaces squeezed. */
export function cleanStoryText(text) {
  return typeof text === 'string' ? text.replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim() : '';
}

/** Validate a POST /api/local/story-audio/batch payload consistently across local and relay handlers. */
export function validateStoryAudioBatchPayload(body) {
  const texts = body?.texts;
  if (!Array.isArray(texts) || texts.length === 0) {
    return { ok: false, status: 400, body: { status: 'bad', error: 'texts array is required' } };
  }
  if (texts.length > STORY_AUDIO_BATCH_MAX_ITEMS) {
    return { ok: false, status: 413, body: { status: 'bad', error: `Batch exceeds maximum of ${STORY_AUDIO_BATCH_MAX_ITEMS} items` } };
  }
  for (const raw of texts) {
    if (typeof raw !== 'string') {
      return { ok: false, status: 400, body: { status: 'bad', error: 'Each text must be a string' } };
    }
    if (raw.length > STORY_AUDIO_BATCH_MAX_ITEM_CHARS) {
      return { ok: false, status: 413, body: { status: 'bad', error: `Each batch item must be ${STORY_AUDIO_BATCH_MAX_ITEM_CHARS} characters or fewer` } };
    }
    if (!cleanStoryText(raw)) {
      return { ok: false, status: 400, body: { status: 'bad', error: 'Each text must be non-empty' } };
    }
  }
  const rawVoice = body?.voice;
  if (rawVoice !== undefined && rawVoice !== '' && (typeof rawVoice !== 'string' || !VOICE_RE.test(rawVoice))) {
    return { ok: false, status: 400, body: { status: 'bad', error: 'Invalid voice' } };
  }
  const voice = typeof rawVoice === 'string' && rawVoice ? rawVoice : undefined;
  return { ok: true, texts, voice };
}

export function storyAudioId(text, voice = 'af_heart') {
  return createHash('sha256').update(`kokoro1|${voice}|${cleanStoryText(text)}`).digest('hex').slice(0, 24);
}

/** Word timings from the Kokoro service, checked: [[word, start, end], ...] in order. */
export function cleanWordTimings(words) {
  if (!Array.isArray(words)) return [];
  const out = [];
  let last = 0;
  for (const w of words.slice(0, 3000)) {
    if (!Array.isArray(w) || typeof w[0] !== 'string') continue;
    const start = Number(w[1]);
    const end = Number(w[2]);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < last - 0.01 || end < start) continue;
    out.push([w[0].slice(0, 40), Math.round(start * 1000) / 1000, Math.round(end * 1000) / 1000]);
    last = start;
  }
  return out;
}

export function createStoryAudioService({
  env = process.env,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  logger: customLogger = logger,
  fsImpl = fs
} = {}) {
  const cfg = () => getStoryAudioConfig(env);
  const log = customLogger || logger;
  const queue = [];
  const pending = new Set();
  const failed = new Map();
  const recentRenderLatencies = [];
  const MAX_RECENT_LATENCIES = 20;
  let running = false;

  const files = (id) => {
    const { dir } = cfg();
    return { wav: path.join(dir, `${id}.wav`), json: path.join(dir, `${id}.json`) };
  };

  function getStatus() {
    const currentTime = now();
    const oldestQueuedMs = queue.reduce((oldest, job) => Math.max(oldest, currentTime - job.enqueuedAt), 0);
    let recentRenderMs = null;
    if (recentRenderLatencies.length > 0) {
      let sum = 0;
      let max = 0;
      for (const ms of recentRenderLatencies) {
        sum += ms;
        if (ms > max) max = ms;
      }
      recentRenderMs = {
        last: recentRenderLatencies[recentRenderLatencies.length - 1],
        avg: Math.round(sum / recentRenderLatencies.length),
        max,
        samples: recentRenderLatencies.length
      };
    }
    return {
      configured: Boolean(cfg().kokoroUrl),
      queueDepth: queue.length,
      pendingCount: pending.size,
      failedCount: failed.size,
      oldestQueuedMs,
      running,
      recentRenderMs
    };
  }

  async function readReady(id) {
    try {
      const { wav, json } = files(id);
      await fsImpl.access(wav);
      const meta = JSON.parse(await fsImpl.readFile(json, 'utf8'));
      return { status: 'ready', id, words: cleanWordTimings(meta.words), duration: Number(meta.duration) || 0 };
    } catch {
      return null;
    }
  }

  async function prune() {
    try {
      const { dir } = cfg();
      const names = (await fsImpl.readdir(dir)).filter((f) => f.endsWith('.wav'));
      if (names.length <= KEEP_FILES) return;
      const wavs = [];
      for (let i = 0; i < names.length; i += PRUNE_STAT_CONCURRENCY) {
        const batch = await Promise.all(names.slice(i, i + PRUNE_STAT_CONCURRENCY).map(async (f) => {
          try {
            const st = await fsImpl.stat(path.join(dir, f));
            return { f, t: st.mtimeMs };
          } catch (err) {
            log.warn('Story audio prune stat failed', {
              event: 'story_audio_prune_error',
              operation: 'stat',
              file: f,
              error: String(err?.message || err).slice(0, 300)
            });
            return null;
          }
        }));
        for (const item of batch) {
          if (item) wavs.push(item);
        }
      }
      wavs.sort((a, b) => b.t - a.t);
      const stale = wavs.slice(KEEP_FILES);
      for (let i = 0; i < stale.length; i += PRUNE_STAT_CONCURRENCY) {
        await Promise.all(stale.slice(i, i + PRUNE_STAT_CONCURRENCY).map(({ f }) => Promise.all([
          fsImpl.rm(path.join(dir, f), { force: true }),
          fsImpl.rm(path.join(dir, f.replace(/\.wav$/, '.json')), { force: true })
        ])));
      }
    } catch (err) {
      log.warn('Story audio prune failed', {
        event: 'story_audio_prune_error',
        operation: 'prune',
        error: String(err?.message || err).slice(0, 300)
      });
    }
  }

  async function render(id, text, voice) {
    const { kokoroUrl, dir } = cfg();
    const res = await tracedFetch(
      `${kokoroUrl}/kokoro`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, voice, speed: 0.9 })
      },
      { fetchImpl, timeoutMs: RENDER_TIMEOUT_MS, target: 'kokoro:/kokoro', logErrorBody: false, env }
    );
    if (!res.ok) throw new Error(`Kokoro returned ${res.status}`);
    const data = await res.json();
    const wav = Buffer.from(String(data?.wav || ''), 'base64');
    if (wav.length < 1000 || wav.toString('ascii', 0, 4) !== 'RIFF') throw new Error('Kokoro sent no audio');
    await fsImpl.mkdir(dir, { recursive: true });
    const f = files(id);
    await Promise.all([
      fsImpl.writeFile(`${f.json}.tmp`, JSON.stringify({ words: cleanWordTimings(data.words), duration: Number(data.duration) || 0, createdAt: now() })),
      fsImpl.writeFile(`${f.wav}.tmp`, wav)
    ]);
    await fsImpl.rename(`${f.json}.tmp`, f.json);
    await fsImpl.rename(`${f.wav}.tmp`, f.wav);
    await prune();
  }

  async function drain() {
    if (running) return;
    running = true;
    try {
      while (queue.length) {
        const { id, text, voice, enqueuedAt, traceContext: jobParentCtx = null } = queue.shift();
        const jobTraceCtx = deriveChildTraceContext(jobParentCtx, jobParentCtx, env);
        await runWithTraceContext(jobTraceCtx, async () => {
          const renderStart = now();
          const queueWaitMs = Math.max(0, renderStart - enqueuedAt);
          try {
            await render(id, text, voice);
            const renderMs = Math.max(0, now() - renderStart);
            recentRenderLatencies.push(renderMs);
            if (recentRenderLatencies.length > MAX_RECENT_LATENCIES) {
              recentRenderLatencies.shift();
            }
            log.info('Story audio rendered', {
              event: 'story_audio_completed',
              audioId: id,
              voice,
              latencyMs: renderMs,
              renderMs,
              queueWaitMs,
              queueDepth: queue.length
            });
          } catch (err) {
            failed.set(id, now());
            log.warn('Story audio not made', {
              event: 'story_audio_error',
              audioId: id,
              voice,
              latencyMs: Math.max(0, now() - renderStart),
              queueWaitMs,
              error: String(err?.message || err).slice(0, 300)
            });
          } finally {
            pending.delete(id);
          }
        });
      }
    } finally {
      running = false;
    }
  }

  /**
   * Ready audio, or start reading it in the background. Never throws. `overrideVoice`
   * lets a caller other than the bedtime story (e.g. battle hype lines) use a different
   * Kokoro voice from the same pipeline/cache; omitted, behavior is unchanged.
   */
  async function request(rawText, overrideVoice) {
    const { kokoroUrl, voice: defaultVoice } = cfg();
    if (!kokoroUrl) return { status: 'off' };
    const text = cleanStoryText(rawText);
    if (!text) return { status: 'bad' };
    const voice = VOICE_RE.test(overrideVoice || '') ? overrideVoice : defaultVoice;
    const id = storyAudioId(text, voice);
    const ready = await readReady(id);
    if (ready) return ready;
    if (pending.has(id)) return { status: 'rendering', id };
    const failedAt = failed.get(id);
    if (failedAt && now() - failedAt < FAILED_RETRY_MS) return { status: 'failed', id };
    failed.delete(id);
    pending.add(id);
    // A single request (a bedtime chapter someone is waiting for) goes ahead of batch prewarm clips.
    const traceContext = getTraceContext();
    const firstBatch = queue.findIndex((job) => job.batch);
    queue.splice(firstBatch === -1 ? queue.length : firstBatch, 0, { id, text, voice, enqueuedAt: now(), traceContext });
    log.info('Story audio enqueued', {
      event: 'story_audio_enqueued',
      audioId: id,
      voice,
      queueDepth: queue.length,
      pendingCount: pending.size
    });
    runWithTraceContext(null, () => { drain(); });
    return { status: 'rendering', id };
  }

  /**
   * Batch prewarm for short clips (e.g. battle hype lines): checks cached files in
   * one pass, enqueues all uncached items into the existing FIFO queue, and starts
   * drain() once. Enforces strict item count, item length, and voice validation.
   */
  async function requestBatch(rawTexts, overrideVoice) {
    const { kokoroUrl, voice: defaultVoice } = cfg();
    if (!kokoroUrl) return { status: 'off', items: [] };
    if (!Array.isArray(rawTexts) || rawTexts.length === 0) {
      return { status: 'bad', error: 'texts array is required', items: [] };
    }
    if (rawTexts.length > STORY_AUDIO_BATCH_MAX_ITEMS) {
      return { status: 'bad', error: 'Too many texts in batch', items: [] };
    }
    if (overrideVoice !== undefined && overrideVoice !== '' && (typeof overrideVoice !== 'string' || !VOICE_RE.test(overrideVoice))) {
      return { status: 'bad', error: 'Invalid voice', items: [] };
    }
    const voice = overrideVoice ? overrideVoice : defaultVoice;
    const cleanedItems = [];
    const uniqueIds = new Set();
    for (const raw of rawTexts) {
      if (typeof raw !== 'string') {
        return { status: 'bad', error: 'Each text must be a string', items: [] };
      }
      if (raw.length > STORY_AUDIO_BATCH_MAX_ITEM_CHARS) {
        return { status: 'bad', error: 'Batch item text is too long', items: [] };
      }
      const text = cleanStoryText(raw);
      if (!text) {
        return { status: 'bad', error: 'Each text must be non-empty', items: [] };
      }
      const id = storyAudioId(text, voice);
      cleanedItems.push({ text, id });
      uniqueIds.add(id);
    }

    const readyById = new Map();
    await Promise.all([...uniqueIds].map(async (id) => {
      const ready = await readReady(id);
      if (ready) readyById.set(id, ready);
    }));

    const items = [];
    let enqueuedCount = 0;
    let queuedBatch = queue.filter((job) => job.batch).length;
    let hasRendering = false;
    let hasReady = false;
    let hasFailed = false;
    const enqueuedAt = now();
    const traceContext = getTraceContext();

    for (const { text, id } of cleanedItems) {
      const ready = readyById.get(id);
      if (ready) {
        hasReady = true;
        items.push({ text, ...ready });
        continue;
      }
      if (pending.has(id)) {
        hasRendering = true;
        items.push({ text, status: 'rendering', id });
        continue;
      }
      const failedAt = failed.get(id);
      if (failedAt && enqueuedAt - failedAt < FAILED_RETRY_MS) {
        hasFailed = true;
        items.push({ text, status: 'failed', id });
        continue;
      }
      // Queue full: still 'rendering', so the client asks again and it is queued once there is room.
      if (queuedBatch >= STORY_AUDIO_BATCH_MAX_QUEUED) {
        hasRendering = true;
        items.push({ text, status: 'rendering', id });
        continue;
      }
      failed.delete(id);
      pending.add(id);
      queue.push({ id, text, voice, enqueuedAt, batch: true, traceContext });
      queuedBatch += 1;
      enqueuedCount += 1;
      hasRendering = true;
      items.push({ text, status: 'rendering', id });
    }

    if (enqueuedCount > 0) {
      log.info('Story audio batch enqueued', {
        event: 'story_audio_batch_enqueued',
        voice,
        batchSize: cleanedItems.length,
        enqueuedCount,
        queueDepth: queue.length,
        pendingCount: pending.size
      });
      runWithTraceContext(null, () => { drain(); });
    }

    const status = hasRendering ? 'rendering' : (hasReady ? 'ready' : (hasFailed ? 'failed' : 'ready'));
    return { status, items };
  }

  function logStoryAudioRejection(req, fallbackRoute, fallbackMethod) {
    const ip = getClientIp(req);
    if (!shouldLogSecurityEvent(`story_audio|off_family_network|${ip}`)) return;
    logSecurityEvent({
      service: 'story-audio',
      event: 'story_audio_access_rejected',
      route: req?.originalUrl || req?.url || fallbackRoute,
      method: req?.method || fallbackMethod,
      statusCode: 403,
      ip,
      reason: 'off_family_network'
    });
  }

  async function handleRequest(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (!isAllowedLocalCaller(req, env)) {
      logStoryAudioRejection(req, '/api/local/story-audio', 'POST');
      return res.status(403).json({ status: 'off' });
    }
    const text = typeof req.body?.text === 'string' ? req.body.text : '';
    if (text.length > STORY_AUDIO_MAX_CHARS) return res.status(413).json({ status: 'bad', error: 'Chapter is too long' });
    const voice = typeof req.body?.voice === 'string' ? req.body.voice : undefined;
    const out = await request(text, voice);
    if (out.status === 'bad') return res.status(400).json({ ...out, error: 'text is required' });
    return res.status(out.status === 'rendering' ? 202 : 200).json(out);
  }

  async function handleBatchRequest(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (!isAllowedLocalCaller(req, env)) {
      logStoryAudioRejection(req, '/api/local/story-audio/batch', 'POST');
      return res.status(403).json({ status: 'off', items: [] });
    }
    const validation = validateStoryAudioBatchPayload(req.body);
    if (!validation.ok) {
      return res.status(validation.status).json(validation.body);
    }
    const out = await requestBatch(validation.texts, validation.voice);
    if (out.status === 'bad') return res.status(400).json(out);
    return res.status(out.status === 'rendering' ? 202 : 200).json(out);
  }

  async function handleAudio(req, res) {
    if (!isAllowedLocalCaller(req, env)) {
      logStoryAudioRejection(req, '/api/local/story-audio/:id.wav', 'GET');
      return res.status(403).json({ error: 'Family network only' });
    }
    const id = String(req.params?.id || '');
    if (!ID_RE.test(id)) return res.status(400).json({ error: 'Bad id' });
    const { wav } = files(id);
    try {
      await fsImpl.access(wav);
    } catch {
      return res.status(404).json({ error: 'Not ready' });
    }
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    return res.sendFile(wav);
  }

  return { request, requestBatch, handleRequest, handleBatchRequest, handleAudio, getStatus, _queue: queue, _prune: prune };
}

export const STORY_AUDIO_ID_RE = ID_RE;
export const STORY_AUDIO_VOICE_RE = VOICE_RE;
