// Shared Kokoro client factory for server/storyAudioService.js (POST /api/local/story-audio,
// GET /api/local/story-audio/<id>.wav). Each instance owns its own cache, in-flight pollers,
// and active Audio handle so callers (bedtime stories, battle hype lines) never collide.
import { serverApiUrl, getVoiceAuthHeaders, tracedFetch } from './serverApi.js';

const clean = (text) => String(text || '').replace(/\s+/g, ' ').trim();

/**
 * Creates an isolated Kokoro audio client with its own cache, polling loop, and Audio player.
 * When `voice` is unset, the `voice` field is omitted from POST requests so the server uses
 * its configured default voice.
 */
export function createKokoroAudioClient({ voice = '', pollMs = 10000, pollForMs = 360000 } = {}) {
  const defaultVoice = String(voice || '').trim();
  const entries = new Map(); // `${effectiveVoice}\0${cleanedText}` -> { status, id, ... }
  const pollers = new Map();
  let playing = null;
  let generation = 0;

  const resolveVoice = (callVoice) => String(callVoice || '').trim() || defaultVoice;
  const cacheKey = (text, effectiveVoice) => `${effectiveVoice}\0${text}`;

  async function ask(text, effectiveVoice, fetchImpl, authOpts = {}) {
    const payload = effectiveVoice ? { text, voice: effectiveVoice } : { text };
    const authHeaders = await getVoiceAuthHeaders(authOpts);
    const res = await tracedFetch(serverApiUrl('/api/local/story-audio'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000)
    }, fetchImpl);
    if (res?.status === 429) return { status: 'rate_limited' };
    if (res.ok === false && res.status !== 202) return { status: 'off' };
    const type = res.headers?.get?.('content-type') || '';
    if (!type.includes('json')) return { status: 'off' };
    const data = await res.json();
    return data && typeof data === 'object' ? data : { status: 'off' };
  }

  function prepare(rawText, { voice: callVoice = '', fetchImpl = globalThis.fetch, pollMs: stepMs = pollMs, pollForMs: maxMs = pollForMs, now = Date.now, authImpl, householdCode } = {}) {
    const text = clean(rawText);
    if (!text || typeof fetchImpl !== 'function') return Promise.resolve({ status: 'off' });
    const effectiveVoice = resolveVoice(callVoice);
    const key = cacheKey(text, effectiveVoice);
    const known = entries.get(key);
    if (known && known.status !== 'rendering') return Promise.resolve(known);
    if (pollers.has(key)) return pollers.get(key);
    const started = now();
    const authOpts = { authImpl, householdCode };
    const gen = generation;
    const job = (async () => {
      try {
        for (;;) {
          let out;
          try { out = await ask(text, effectiveVoice, fetchImpl, authOpts); } catch { out = { status: 'off' }; }
          if (gen !== generation) return { status: 'off' };
          if (out.status === 'rate_limited') return out;
          entries.set(key, out);
          if (out.status !== 'rendering' || now() - started > maxMs) return out;
          await new Promise((resolve) => setTimeout(resolve, stepMs));
          if (gen !== generation) return { status: 'off' };
        }
      } finally {
        if (gen === generation && pollers.get(key) === job) {
          pollers.delete(key);
        }
      }
    })();
    pollers.set(key, job);
    return job;
  }

  function ready(rawText, options = {}) {
    const text = clean(rawText);
    if (!text) return null;
    const callVoice = typeof options === 'string' ? options : options?.voice;
    const e = entries.get(cacheKey(text, resolveVoice(callVoice)));
    return e && e.status === 'ready' && e.id ? e : null;
  }

  function stop() {
    const p = playing;
    playing = null;
    if (!p) return;
    try {
      p.audio?.pause();
    } catch {
      p.finish(false);
      return;
    }
    p.finish(false);
  }

  function play(rawText, { voice: callVoice = '', configureAudio = null, onStart = null, onEnded = null, onStop = null, fetchImpl = globalThis.fetch, authImpl, householdCode } = {}) {
    const item = ready(rawText, { voice: callVoice });
    if (!item || typeof Audio === 'undefined' || typeof fetchImpl !== 'function' || typeof URL?.createObjectURL !== 'function') return false;
    stop();
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let done = false;
    const me = {
      audio: null,
      objectUrl: null,
      finish(natural) {
        if (done) return;
        done = true;
        if (controller && !controller.signal?.aborted) {
          try { controller.abort(); } catch { me.audio = null; }
        }
        if (me.objectUrl && typeof URL?.revokeObjectURL === 'function') {
          const urlToRevoke = me.objectUrl;
          me.objectUrl = null;
          try { URL.revokeObjectURL(urlToRevoke); } catch { me.objectUrl = null; }
        }
        if (playing === me) playing = null;
        if (typeof onStop === 'function') onStop();
        if (natural && typeof onEnded === 'function') onEnded();
      }
    };
    playing = me;

    (async () => {
      try {
        const authHeaders = await getVoiceAuthHeaders({ authImpl, householdCode });
        if (done || playing !== me) return;
        const init = {
          headers: authHeaders,
          ...(controller ? { signal: controller.signal } : {})
        };
        const res = await fetchImpl(serverApiUrl(`/api/local/story-audio/${item.id}.wav`), init);
        if (done || playing !== me) return;
        if (!res.ok) {
          if (res.status === 401 || res.status === 403) entries.delete(cacheKey(clean(rawText), resolveVoice(callVoice)));
          me.finish(true);
          return;
        }
        const blob = await res.blob();
        if (done || playing !== me) return;
        const objectUrl = URL.createObjectURL(blob);
        me.objectUrl = objectUrl;
        const audio = new Audio(objectUrl);
        me.audio = audio;
        if (typeof configureAudio === 'function') configureAudio(audio, item);
        audio.addEventListener('ended', () => me.finish(true));
        audio.addEventListener('error', () => me.finish(true));
        const started = audio.play();
        if (started && typeof started.catch === 'function') {
          started.then(() => {
            if (!done && typeof onStart === 'function') onStart();
          }).catch(() => me.finish(true));
        } else if (!done && typeof onStart === 'function') {
          onStart();
        }
      } catch {
        me.finish(true);
      }
    })();

    return true;
  }

  function reset() {
    generation += 1;
    entries.clear();
    pollers.clear();
    playing = null;
  }

  return { prepare, ready, stop, play, reset };
}
