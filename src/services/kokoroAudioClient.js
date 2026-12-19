// Shared Kokoro client factory for server/storyAudioService.js (POST /api/local/story-audio,
// GET /api/local/story-audio/<id>.wav). Each instance owns its own cache, in-flight pollers,
// and active Audio handle so callers (bedtime stories, battle hype lines) never collide.
import { serverApiUrl, tracedFetch } from './serverApi.js';

const clean = (text) => String(text || '').replace(/\s+/g, ' ').trim();

/**
 * Creates an isolated Kokoro audio client with its own cache, polling loop, and Audio player.
 * When `voice` is unset, the `voice` field is omitted from POST requests so the server uses
 * its configured default voice.
 */
export function createKokoroAudioClient({ voice = '', pollMs = 10000, pollForMs = 360000 } = {}) {
  const entries = new Map(); // cleaned text -> { status, id, ... }
  const pollers = new Map();
  let playing = null;

  async function ask(text, fetchImpl) {
    const payload = voice ? { text, voice } : { text };
    const res = await tracedFetch(serverApiUrl('/api/local/story-audio'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000)
    }, fetchImpl);
    if (res?.status === 429) return { status: 'rate_limited' };
    const type = res.headers?.get?.('content-type') || '';
    if (!type.includes('json')) return { status: 'off' };
    const data = await res.json();
    return data && typeof data === 'object' ? data : { status: 'off' };
  }

  function prepare(rawText, { fetchImpl = globalThis.fetch, pollMs: stepMs = pollMs, pollForMs: maxMs = pollForMs, now = Date.now } = {}) {
    const text = clean(rawText);
    if (!text || typeof fetchImpl !== 'function') return Promise.resolve({ status: 'off' });
    const known = entries.get(text);
    if (known && known.status !== 'rendering') return Promise.resolve(known);
    if (pollers.has(text)) return pollers.get(text);
    const started = now();
    const job = (async () => {
      try {
        for (;;) {
          let out;
          try { out = await ask(text, fetchImpl); } catch { out = { status: 'off' }; }
          if (out.status === 'rate_limited') return out;
          entries.set(text, out);
          if (out.status !== 'rendering' || now() - started > maxMs) return out;
          await new Promise((resolve) => setTimeout(resolve, stepMs));
        }
      } finally {
        pollers.delete(text);
      }
    })();
    pollers.set(text, job);
    return job;
  }

  function ready(rawText) {
    const e = entries.get(clean(rawText));
    return e && e.status === 'ready' && e.id ? e : null;
  }

  function stop() {
    const p = playing;
    playing = null;
    if (!p) return;
    try {
      p.audio.pause();
    } catch {
      p.finish(false);
      return;
    }
    p.finish(false);
  }

  function play(rawText, { configureAudio = null, onStart = null, onEnded = null, onStop = null } = {}) {
    const item = ready(rawText);
    if (!item || typeof Audio === 'undefined') return false;
    stop();
    const audio = new Audio(serverApiUrl(`/api/local/story-audio/${item.id}.wav`));
    if (typeof configureAudio === 'function') configureAudio(audio, item);
    let done = false;
    const me = {
      audio,
      finish(natural) {
        if (done) return;
        done = true;
        if (playing === me) playing = null;
        if (typeof onStop === 'function') onStop();
        if (natural && typeof onEnded === 'function') onEnded();
      }
    };
    audio.addEventListener('ended', () => me.finish(true));
    audio.addEventListener('error', () => me.finish(true));
    playing = me;
    const started = audio.play();
    if (started && typeof started.catch === 'function') {
      started.then(() => { if (typeof onStart === 'function') onStart(); }).catch(() => me.finish(true));
    } else if (typeof onStart === 'function') {
      onStart();
    }
    return true;
  }

  function reset() {
    entries.clear();
    pollers.clear();
    playing = null;
  }

  return { prepare, ready, stop, play, reset };
}
