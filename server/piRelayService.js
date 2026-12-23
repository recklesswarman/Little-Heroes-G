// Relays Rex's offline voice (Piper TTS + whisper.cpp STT) from a hosted server
// (Firebase App Hosting) to the family Pi over Tailscale Funnel.
//
//   PI_RELAY_URL    e.g. https://meshlink.tail9d175a.ts.net/pi-voice
//                   (Funnel path mapped to the Pi's http://127.0.0.1:3000/api/local)
//   PI_RELAY_TOKEN  shared secret; the Pi checks it as LOCAL_AI_RELAY_TOKEN
//
// The browser only ever talks to this server; the token never reaches it. When the Pi
// is off or slow, every route answers so the client falls back to Web Speech.
import {
  STORY_AUDIO_BATCH_MAX_ITEM_CHARS,
  STORY_AUDIO_BATCH_MAX_ITEMS,
  STORY_AUDIO_ID_RE,
  STORY_AUDIO_MAX_CHARS,
  STORY_AUDIO_VOICE_RE
} from './storyAudioService.js';
import { tracedFetch } from './tracedFetch.js';
import { logger as defaultLogger } from './logger.js';

const STATUS_TIMEOUT_MS = 4000;
const TTS_TIMEOUT_MS = 30000;
const STT_TIMEOUT_MS = 45000;
const MAX_TTS_CHARS = 600;
export const RELAY_MAX_AUDIO_BYTES = 8 * 1024 * 1024;
const STT_TYPES = new Set(['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/webm', 'video/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'application/octet-stream']);

export function getPiRelayConfig(env = process.env) {
  const url = String(env.PI_RELAY_URL || '').trim().replace(/\/+$/, '');
  const token = String(env.PI_RELAY_TOKEN || '').trim();
  if (!/^https:\/\//i.test(url) || token.length < 24) return null;
  return { url, token };
}

async function relayFetch(cfg, path, init, timeoutMs, read, fetchImpl, { env = process.env, logger = null } = {}) {
  const res = await tracedFetch(
    `${cfg.url}${path}`,
    {
      ...init,
      headers: { ...(init.headers || {}), Authorization: `Bearer ${cfg.token}` }
    },
    {
      fetchImpl,
      timeoutMs,
      target: `pi-relay:${path}`,
      env,
      logger
    }
  );
  return { res, data: res.ok ? await read(res) : null };
}

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function audioBody(req) {
  const body = req.body;
  if (typeof body === 'string' || Array.isArray(body) || !Buffer.isBuffer(body) || body.length === 0) return null;
  return body.length > RELAY_MAX_AUDIO_BYTES ? 'too-big' : body;
}

function audioType(req) {
  const raw = req.headers?.['content-type'];
  const type = typeof raw === 'string' ? raw.split(';')[0].trim().toLowerCase() : '';
  return STT_TYPES.has(type) ? type : 'audio/webm';
}

// The Pi is small, so cap how much relayed speech work one server instance can ask
// of it, on top of the per-IP limit in server.js.
const RELAY_BUDGET_PER_HOUR = 300;
const RELAY_MAX_CONCURRENT = 2;
const STORY_AUDIO_HOUSEHOLD_BUDGET_PER_HOUR = 120;

export function createPiRelayHandlers({ env = process.env, fetchImpl = globalThis.fetch, now = () => Date.now(), logger = null } = {}) {
  const cfg = () => getPiRelayConfig(env);
  const fetchOpts = { env, logger };
  let windowStart = now();
  let usedThisHour = 0;
  let inFlight = 0;
  const storyAudioUsedByHousehold = new Map();

  function logWarn(message, fields = {}) {
    if (typeof logger === 'function') {
      const payload = { severity: 'WARNING', message, ...fields };
      logger(payload, JSON.stringify(payload));
      return;
    }
    if (logger && typeof logger.warn === 'function') {
      logger.warn(message, fields);
      return;
    }
    defaultLogger.warn(message, fields);
  }

  function takeSlot(route = 'unknown', householdCode = '') {
    if (now() - windowStart > 3600000) {
      windowStart = now();
      usedThisHour = 0;
      storyAudioUsedByHousehold.clear();
    }
    if (usedThisHour >= RELAY_BUDGET_PER_HOUR || inFlight >= RELAY_MAX_CONCURRENT) {
      const reason = inFlight >= RELAY_MAX_CONCURRENT ? 'max_concurrent' : 'hourly_budget';
      logWarn('Pi relay slot rejected (HTTP 429)', {
        event: 'pi_relay_rate_limited',
        route,
        status: 429,
        reason,
        usedThisHour,
        inFlight,
        maxConcurrent: RELAY_MAX_CONCURRENT,
        budgetPerHour: RELAY_BUDGET_PER_HOUR
      });
      return false;
    }
    if (householdCode) {
      const usedForHousehold = storyAudioUsedByHousehold.get(householdCode) || 0;
      if (usedForHousehold >= STORY_AUDIO_HOUSEHOLD_BUDGET_PER_HOUR) {
        logWarn('Pi relay slot rejected (HTTP 429)', {
          event: 'pi_relay_rate_limited',
          route,
          status: 429,
          reason: 'household_hourly_budget',
          usedThisHour,
          inFlight,
          maxConcurrent: RELAY_MAX_CONCURRENT,
          budgetPerHour: RELAY_BUDGET_PER_HOUR,
          householdBudgetPerHour: STORY_AUDIO_HOUSEHOLD_BUDGET_PER_HOUR
        });
        return false;
      }
      storyAudioUsedByHousehold.set(householdCode, usedForHousehold + 1);
    }
    usedThisHour++; inFlight++;
    return true;
  }
  const releaseSlot = () => { inFlight = Math.max(0, inFlight - 1); };

  async function status() {
    const c = cfg();
    if (!c) return { tts: false, stt: false };
    try {
      const { res, data } = await relayFetch(c, '/status', { method: 'GET' }, STATUS_TIMEOUT_MS, (r) => r.json(), fetchImpl, fetchOpts);
      if (!res.ok || !data) return { tts: false, stt: false };
      const out = { tts: data.tts === true, stt: data.stt === true };
      if (typeof data.kokoro === 'boolean') out.kokoro = data.kokoro;
      if (typeof data.moonshine === 'boolean') out.moonshine = data.moonshine;
      if (data.piper && typeof data.piper === 'object') out.piper = data.piper;
      if (data.whisper && typeof data.whisper === 'object') out.whisper = data.whisper;
      if (data.voiceExtras && typeof data.voiceExtras === 'object') out.voiceExtras = data.voiceExtras;
      if (data.storyAudio && typeof data.storyAudio === 'object') out.storyAudio = data.storyAudio;
      return out;
    } catch {
      return { tts: false, stt: false };
    }
  }

  async function tts(text) {
    const c = cfg();
    if (!c) return { status: 503 };
    if (!takeSlot('/tts')) return { status: 429 };
    try {
      const { res, data } = await relayFetch(c, '/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text })
      }, TTS_TIMEOUT_MS, (r) => r.arrayBuffer(), fetchImpl, fetchOpts);
      return res.ok ? { status: 200, audio: Buffer.from(data) } : { status: 502 };
    } catch {
      return { status: 502 };
    } finally {
      releaseSlot();
    }
  }

  async function stt(body, type, route = '/stt') {
    const c = cfg();
    if (!c) return { status: 503 };
    if (!takeSlot(route)) return { status: 429 };
    try {
      const { res, data } = await relayFetch(c, route, {
        method: 'POST',
        headers: { 'Content-Type': type },
        body
      }, STT_TIMEOUT_MS, (r) => r.json(), fetchImpl, fetchOpts);
      return res.ok ? { status: 200, text: cleanText(data?.text) } : { status: 502 };
    } catch {
      return { status: 502 };
    } finally {
      releaseSlot();
    }
  }

  // ---- Rex's everyday voice (same shapes as server/localAiService.js) ----
  async function handleLocalStatus(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    return res.json(await status());
  }

  async function handleLocalTts(req, res) {
    const text = cleanText(req.body?.text);
    if (!text) return res.status(400).json({ error: 'text is required' });
    if (text.length > MAX_TTS_CHARS) return res.status(413).json({ error: `text must be ${MAX_TTS_CHARS} characters or fewer` });
    const out = await tts(text);
    if (out.status !== 200) return res.status(out.status).json({ error: 'Pi voice is unavailable', fallback: 'web-speech' });
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Cache-Control', 'no-store');
    return res.send(out.audio);
  }

  // Read-Along reading check (Moonshine on the Pi, Whisper as its fallback there).
  async function handleLocalSttFast(req, res) {
    const body = audioBody(req);
    if (body === 'too-big') return res.status(413).json({ error: 'Recording is too long' });
    if (!body) return res.status(400).json({ error: 'Send the recorded audio as the request body' });
    const out = await stt(body, audioType(req), '/stt-fast');
    if (out.status !== 200) return res.status(out.status).json({ error: 'Pi speech recognition is unavailable', fallback: 'web-speech' });
    return res.json({ text: out.text });
  }

  // Kokoro bedtime story audio (server/storyAudioService.js on the Pi). Both queuing a render
  // and fetching the audio file take a slot so even authenticated callers cannot queue unbounded
  // Kokoro background work on the Pi.
  async function handleStoryAudio(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    const c = cfg();
    const text = typeof req.body?.text === 'string' ? req.body.text : '';
    const voice = typeof req.body?.voice === 'string' ? req.body.voice : undefined;
    if (!c) return res.json({ status: 'off' });
    if (!text.trim() || text.length > STORY_AUDIO_MAX_CHARS) return res.status(400).json({ status: 'bad' });
    const householdCode = typeof req.householdAuth?.householdCode === 'string' ? req.householdAuth.householdCode : '';
    if (!takeSlot('/story-audio', householdCode)) return res.status(429).json({ status: 'off', error: 'Busy', fallback: 'web-speech' });
    try {
      const { res: up, data } = await relayFetch(c, '/story-audio', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, voice })
      }, STATUS_TIMEOUT_MS * 3, (r) => r.json(), fetchImpl, fetchOpts);
      if (!up.ok && up.status !== 202) {
        logWarn('Pi relay story audio upstream returned non-OK status', {
          event: 'pi_relay_story_audio_error',
          status: up.status,
          reason: 'upstream_status'
        });
        return res.json({ status: 'off' });
      }
      const out = data && typeof data === 'object' ? data : {};
      const status = ['ready', 'rendering', 'failed', 'off'].includes(out.status) ? out.status : 'off';
      const id = typeof out.id === 'string' && STORY_AUDIO_ID_RE.test(out.id) ? out.id : undefined;
      return res.status(status === 'rendering' ? 202 : 200).json({ status, id, words: Array.isArray(out.words) ? out.words : undefined, duration: Number(out.duration) || undefined });
    } catch (err) {
      logWarn('Pi relay story audio upstream request failed', {
        event: 'pi_relay_story_audio_error',
        reason: 'request_error',
        errorMessage: String(err?.message || err).slice(0, 300)
      });
      return res.json({ status: 'off' });
    } finally {
      releaseSlot();
    }
  }

  async function handleStoryAudioBatch(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    const c = cfg();
    if (!c) return res.json({ status: 'off', items: [] });
    const texts = req.body?.texts;
    if (!Array.isArray(texts) || texts.length === 0) {
      return res.status(400).json({ status: 'bad', error: 'texts array is required' });
    }
    if (texts.length > STORY_AUDIO_BATCH_MAX_ITEMS) {
      return res.status(413).json({ status: 'bad', error: `Batch exceeds maximum of ${STORY_AUDIO_BATCH_MAX_ITEMS} items` });
    }
    for (const raw of texts) {
      if (typeof raw !== 'string') {
        return res.status(400).json({ status: 'bad', error: 'Each text must be a string' });
      }
      if (raw.length > STORY_AUDIO_BATCH_MAX_ITEM_CHARS) {
        return res.status(413).json({ status: 'bad', error: `Each batch item must be ${STORY_AUDIO_BATCH_MAX_ITEM_CHARS} characters or fewer` });
      }
      if (!raw.trim()) {
        return res.status(400).json({ status: 'bad', error: 'Each text must be non-empty' });
      }
    }
    const rawVoice = req.body?.voice;
    if (rawVoice !== undefined && rawVoice !== '' && (typeof rawVoice !== 'string' || !STORY_AUDIO_VOICE_RE.test(rawVoice))) {
      return res.status(400).json({ status: 'bad', error: 'Invalid voice' });
    }
    const voice = typeof rawVoice === 'string' && rawVoice ? rawVoice : undefined;
    const householdCode = typeof req.householdAuth?.householdCode === 'string' ? req.householdAuth.householdCode : '';
    if (!takeSlot('/story-audio/batch', householdCode)) {
      return res.status(429).json({ status: 'off', error: 'Busy', fallback: 'web-speech' });
    }
    try {
      const { res: up, data } = await relayFetch(c, '/story-audio/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(voice ? { texts, voice } : { texts })
      }, STATUS_TIMEOUT_MS * 3, (r) => r.json().catch(() => null), fetchImpl, fetchOpts);
      // A Pi that predates /batch answers the unknown POST with its app page (200, not JSON).
      if (up.status === 404 || (up.ok && data === null)) {
        return res.status(404).json({ status: 'off', error: 'Batch endpoint unavailable' });
      }
      if (!up.ok && up.status !== 202) {
        logWarn('Pi relay story audio batch upstream returned non-OK status', {
          event: 'pi_relay_story_audio_batch_error',
          status: up.status,
          reason: 'upstream_status'
        });
        return res.json({ status: 'off', items: [] });
      }
      const out = data && typeof data === 'object' ? data : {};
      const status = ['ready', 'rendering', 'failed', 'off'].includes(out.status) ? out.status : 'off';
      const rawItems = Array.isArray(out.items) ? out.items.slice(0, STORY_AUDIO_BATCH_MAX_ITEMS) : [];
      const items = rawItems.map((entry) => {
        const item = entry && typeof entry === 'object' ? entry : {};
        const itemStatus = ['ready', 'rendering', 'failed', 'off', 'bad'].includes(item.status) ? item.status : 'off';
        const id = typeof item.id === 'string' && STORY_AUDIO_ID_RE.test(item.id) ? item.id : undefined;
        return {
          text: typeof item.text === 'string' ? item.text : undefined,
          status: itemStatus,
          id,
          words: Array.isArray(item.words) ? item.words : undefined,
          duration: Number(item.duration) || undefined
        };
      });
      return res.status(status === 'rendering' ? 202 : 200).json({ status, items });
    } catch (err) {
      logWarn('Pi relay story audio batch upstream request failed', {
        event: 'pi_relay_story_audio_batch_error',
        reason: 'request_error',
        errorMessage: String(err?.message || err).slice(0, 300)
      });
      return res.json({ status: 'off', items: [] });
    } finally {
      releaseSlot();
    }
  }

  async function handleStoryAudioFile(req, res) {
    const c = cfg();
    const id = String(req.params?.id || '');
    if (!c) return res.status(503).json({ error: 'Pi is not linked' });
    if (!STORY_AUDIO_ID_RE.test(id)) return res.status(400).json({ error: 'Bad id' });
    if (!takeSlot('/story-audio/:id.wav')) return res.status(429).json({ error: 'Busy' });
    try {
      const { res: up, data } = await relayFetch(c, `/story-audio/${id}.wav`, { method: 'GET' }, TTS_TIMEOUT_MS * 2, (r) => r.arrayBuffer(), fetchImpl, fetchOpts);
      if (!up.ok) return res.status(up.status === 404 ? 404 : 502).json({ error: 'Not available' });
      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Cache-Control', 'private, max-age=86400');
      return res.send(Buffer.from(data));
    } catch {
      return res.status(502).json({ error: 'Not available' });
    } finally {
      releaseSlot();
    }
  }

  async function handleLocalStt(req, res) {
    const body = audioBody(req);
    if (body === 'too-big') return res.status(413).json({ error: 'Recording is too long' });
    if (!body) return res.status(400).json({ error: 'Send the recorded audio as the request body' });
    const out = await stt(body, audioType(req));
    if (out.status !== 200) return res.status(out.status).json({ error: 'Pi speech recognition is unavailable', fallback: 'web-speech' });
    return res.json({ text: out.text });
  }

  // ---- Voice lab page (same shapes as server/voiceLabService.js) ----
  async function handleVoiceStatus(req, res) {
    const s = await status();
    const ok = Boolean(s.tts || s.stt);
    return res.status(ok ? 200 : 503).json({
      ok,
      whisper: { url: 'family Pi (relay)', reachable: s.stt },
      piper: { url: 'family Pi (relay)', reachable: s.tts }
    });
  }

  async function handleVoiceTts(req, res) {
    const text = cleanText(req.body?.text);
    if (!text) return res.status(400).json({ ok: false, error: 'Text is required.' });
    if (text.length > MAX_TTS_CHARS) return res.status(413).json({ ok: false, error: 'Text is too long.' });
    const out = await tts(text);
    if (out.status !== 200) return res.status(out.status).json({ ok: false, error: 'The Pi voice is unavailable right now.' });
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Cache-Control', 'no-store');
    return res.send(out.audio);
  }

  async function handleVoiceStt(req, res) {
    const body = audioBody(req);
    if (body === 'too-big') return res.status(413).json({ ok: false, error: 'Recording is too long.' });
    if (!body) return res.status(400).json({ ok: false, error: 'Expected a WAV recording.' });
    const out = await stt(body, audioType(req));
    if (out.status !== 200) return res.status(out.status).json({ ok: false, error: 'Pi speech recognition is unavailable right now.' });
    return res.json({ ok: true, text: out.text });
  }

  return { handleLocalStatus, handleLocalTts, handleLocalStt, handleLocalSttFast, handleStoryAudio, handleStoryAudioBatch, handleStoryAudioFile, handleVoiceStatus, handleVoiceTts, handleVoiceStt };
}
