// Shared Kokoro client factory for server/storyAudioService.js (POST /api/local/story-audio,
// GET /api/local/story-audio/<id>.wav). Each instance owns its own cache, in-flight pollers,
// and active Audio handle so callers (bedtime stories, battle hype lines) never collide.
import { serverApiUrl, getVoiceAuthHeaders, tracedFetch } from './serverApi.js';

const clean = (text) => String(text || '').replace(/\s+/g, ' ').trim();
const ID_RE = /^[a-f0-9]{24}$/;
const STORAGE_VERSION = 1;
const BATCH_MAX_ITEMS = 40;

/**
 * Creates an isolated Kokoro audio client with its own cache, polling loop, and Audio player.
 * When `voice` is unset, the `voice` field is omitted from POST requests so the server uses
 * its configured default voice. When `storageKey` is provided, ready clip metadata is persisted
 * in `localStorage` (best-effort, bounded, voice-scoped) so page reloads avoid re-prewarming.
 */
export function createKokoroAudioClient({
  voice = '',
  pollMs = 10000,
  maxPollMs = 6000,
  pollForMs = 360000,
  storageKey = '',
  storage = null,
  maxPersistedEntries = 120
} = {}) {
  const defaultVoice = String(voice || '').trim();
  const persistKey = String(storageKey || '').trim();
  const persistCap = Math.max(1, Math.floor(Number(maxPersistedEntries) || 120));
  const entries = new Map(); // `${effectiveVoice}\0${cleanedText}` -> { status, id, ... }
  const pollers = new Map();
  let playing = null;
  let generation = 0;

  const resolveVoice = (callVoice) => String(callVoice || '').trim() || defaultVoice;
  const cacheKey = (text, effectiveVoice) => `${effectiveVoice}\0${text}`;

  function getStorage() {
    if (!persistKey) return null;
    if (storage) return storage;
    try {
      return typeof globalThis !== 'undefined' && globalThis.localStorage ? globalThis.localStorage : null;
    } catch {
      return null;
    }
  }

  function hydrate() {
    const store = getStorage();
    if (!store || typeof store.getItem !== 'function') return 0;
    let raw;
    try {
      raw = store.getItem(persistKey);
    } catch {
      return 0;
    }
    if (!raw) return 0;
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return 0;
    }
    if (!parsed || parsed.v !== STORAGE_VERSION || !parsed.entries || typeof parsed.entries !== 'object') {
      return 0;
    }
    let loaded = 0;
    for (const [key, meta] of Object.entries(parsed.entries)) {
      if (loaded >= persistCap) break;
      if (typeof key !== 'string' || !key.includes('\0')) continue;
      if (!meta || typeof meta !== 'object' || typeof meta.id !== 'string' || !ID_RE.test(meta.id)) continue;
      entries.set(key, { status: 'ready', id: meta.id });
      loaded += 1;
    }
    return loaded;
  }

  function persistReadyEntries() {
    const store = getStorage();
    if (!store || typeof store.setItem !== 'function') return false;
    const readyList = [];
    for (const [key, value] of entries.entries()) {
      if (value && value.status === 'ready' && typeof value.id === 'string' && ID_RE.test(value.id)) {
        readyList.push([key, value.id]);
      }
    }
    const bounded = readyList.length > persistCap ? readyList.slice(readyList.length - persistCap) : readyList;
    const serializedEntries = {};
    const nowTs = Date.now();
    for (const [key, id] of bounded) {
      serializedEntries[key] = { id, t: nowTs };
    }
    try {
      store.setItem(persistKey, JSON.stringify({ v: STORAGE_VERSION, entries: serializedEntries }));
      return true;
    } catch {
      return false;
    }
  }

  function setEntry(key, value, { persist = true } = {}) {
    entries.delete(key);
    entries.set(key, value);
    if (persist && value && value.status === 'ready' && typeof value.id === 'string' && ID_RE.test(value.id)) {
      persistReadyEntries();
    }
  }

  function evictEntry(key) {
    if (entries.delete(key)) {
      persistReadyEntries();
    }
  }

  hydrate();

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

  async function askBatch(texts, effectiveVoice, fetchImpl, authOpts = {}) {
    const payload = effectiveVoice ? { texts, voice: effectiveVoice } : { texts };
    const authHeaders = await getVoiceAuthHeaders(authOpts);
    const res = await tracedFetch(serverApiUrl('/api/local/story-audio/batch'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000)
    }, fetchImpl);
    if (res?.status === 429) return { status: 'rate_limited', items: [] };
    if (res?.status === 404) return { status: 'not_found', items: [] };
    if (res.ok === false && res.status !== 202) return { status: 'off', items: [] };
    const type = res.headers?.get?.('content-type') || '';
    if (!type.includes('json')) return { status: 'off', items: [] };
    const data = await res.json();
    return data && typeof data === 'object' ? data : { status: 'off', items: [] };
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
    const gen = generation;
    const authOpts = { authImpl, householdCode };
    const job = (async () => {
      try {
        for (;;) {
          let out;
          try { out = await ask(text, effectiveVoice, fetchImpl, authOpts); } catch { out = { status: 'off' }; }
          if (gen !== generation) return out;
          if (out.status === 'rate_limited') return out;
          setEntry(key, out);
          if (out.status !== 'rendering' || now() - started > maxMs) return out;
          await new Promise((resolve) => setTimeout(resolve, stepMs));
          if (gen !== generation) return out;
        }
      } finally {
        if (gen === generation) {
          pollers.delete(key);
        }
      }
    })();
    pollers.set(key, job);
    return job;
  }

  async function prepareBatch(rawTexts, {
    voice: callVoice = '',
    fetchImpl = globalThis.fetch,
    pollMs: stepMs = pollMs,
    maxPollMs: capPollMs = maxPollMs,
    pollForMs: maxMs = pollForMs,
    now = Date.now,
    authImpl,
    householdCode
  } = {}) {
    const effectiveVoice = resolveVoice(callVoice);
    const uniqueTexts = [];
    const seenTexts = new Set();
    for (const raw of rawTexts || []) {
      const text = clean(raw);
      if (!text || seenTexts.has(text)) continue;
      seenTexts.add(text);
      uniqueTexts.push(text);
    }
    if (uniqueTexts.length === 0) return { status: 'ready', items: [], requests: 0 };

    const resultsByText = new Map();
    const uncached = [];
    for (const text of uniqueTexts) {
      const key = cacheKey(text, effectiveVoice);
      const known = entries.get(key);
      if (known && known.status !== 'rendering') {
        resultsByText.set(text, { text, ...known });
      } else {
        uncached.push(text);
      }
    }
    if (uncached.length === 0) {
      return { status: 'ready', items: uniqueTexts.map((t) => resultsByText.get(t)), requests: 0 };
    }
    if (typeof fetchImpl !== 'function') {
      return { status: 'off', items: [], requests: 0 };
    }

    const gen = generation;
    const authOpts = { authImpl, householdCode };
    const effectiveCapPollMs = Math.max(stepMs, capPollMs);
    let requests = 0;

    for (let offset = 0; offset < uncached.length; offset += BATCH_MAX_ITEMS) {
      let pendingTexts = uncached.slice(offset, offset + BATCH_MAX_ITEMS);
      const started = now();
      let pollIndex = 0;

      for (;;) {
        if (gen !== generation) return { status: 'off', items: [], requests };
        requests += 1;
        let out;
        try {
          out = await askBatch(pendingTexts, effectiveVoice, fetchImpl, authOpts);
        } catch {
          out = { status: 'off', items: [] };
        }
        if (gen !== generation) return { status: 'off', items: [], requests };

        if (out.status === 'not_found') {
          for (const text of pendingTexts) {
            if (gen !== generation) return { status: 'off', items: [], requests };
            const single = await prepare(text, {
              voice: callVoice,
              fetchImpl,
              pollMs: stepMs,
              pollForMs: maxMs,
              now,
              authImpl,
              householdCode
            });
            if (gen !== generation) return { status: 'off', items: [], requests };
            if (!single || single.status === 'off' || single.status === 'rate_limited') {
              return { status: single?.status || 'off', items: [...resultsByText.values()], requests };
            }
            resultsByText.set(text, { text, ...single });
          }
          break;
        }

        if (!out || out.status === 'off' || out.status === 'rate_limited') {
          return { status: out?.status || 'off', items: [...resultsByText.values()], requests };
        }

        const returnedItems = Array.isArray(out.items) ? out.items : [];
        const byText = new Map();
        for (let i = 0; i < returnedItems.length; i++) {
          const item = returnedItems[i];
          if (!item || typeof item !== 'object') continue;
          const t = typeof item.text === 'string' ? clean(item.text) : pendingTexts[i];
          if (t) byText.set(t, item);
        }

        const nextPending = [];
        let readyAdded = false;
        for (const text of pendingTexts) {
          const item = byText.get(text) || { status: 'off' };
          const key = cacheKey(text, effectiveVoice);
          if (item.status === 'ready' && item.id) {
            const entry = {
              status: 'ready',
              id: item.id,
              ...(Array.isArray(item.words) ? { words: item.words } : {}),
              ...(Number.isFinite(Number(item.duration)) && Number(item.duration) > 0 ? { duration: Number(item.duration) } : {})
            };
            setEntry(key, entry, { persist: false });
            resultsByText.set(text, { text, ...entry });
            readyAdded = true;
          } else if (item.status === 'rendering') {
            entries.set(key, { status: 'rendering', id: item.id });
            resultsByText.set(text, { text, status: 'rendering', id: item.id });
            nextPending.push(text);
          } else if (item.status === 'failed' || item.status === 'off' || item.status === 'bad') {
            entries.set(key, { status: item.status, id: item.id });
            resultsByText.set(text, { text, status: item.status, id: item.id });
          }
        }
        if (readyAdded) {
          persistReadyEntries();
        }

        if (nextPending.length === 0) break;
        if (now() - started > maxMs) {
          return { status: 'rendering', items: uniqueTexts.map((t) => resultsByText.get(t)).filter(Boolean), requests };
        }
        const delay = Math.min(effectiveCapPollMs, stepMs * (2 ** pollIndex));
        pollIndex += 1;
        await new Promise((resolve) => setTimeout(resolve, delay));
        if (gen !== generation) return { status: 'off', items: [], requests };
        pendingTexts = nextPending;
      }
    }

    const items = uniqueTexts.map((t) => resultsByText.get(t)).filter(Boolean);
    const hasRendering = items.some((i) => i.status === 'rendering');
    const hasReady = items.some((i) => i.status === 'ready');
    const finalStatus = hasRendering ? 'rendering' : (hasReady ? 'ready' : 'failed');
    return { status: finalStatus, items, requests };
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

  function play(rawText, { voice: callVoice = '', configureAudio = null, onStart = null, onEnded = null, onStop = null, onFail = null, fetchImpl = globalThis.fetch, authImpl, householdCode } = {}) {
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

    // The clip could not be fetched or played: let the caller use another voice instead.
    const fail = () => {
      if (done || playing !== me) return;
      const useFallback = typeof onFail === 'function';
      me.finish(!useFallback);
      if (useFallback) onFail();
    };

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
          if (res.status === 401 || res.status === 403 || res.status === 404) {
            evictEntry(cacheKey(clean(rawText), resolveVoice(callVoice)));
          }
          fail();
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
        audio.addEventListener('error', () => fail());
        const started = audio.play();
        if (started && typeof started.catch === 'function') {
          started.then(() => {
            if (!done && typeof onStart === 'function') onStart();
          }).catch(() => fail());
        } else if (!done && typeof onStart === 'function') {
          onStart();
        }
      } catch {
        fail();
      }
    })();

    return true;
  }

  function reset({ clearStorage = true } = {}) {
    generation += 1;
    entries.clear();
    pollers.clear();
    playing = null;
    if (clearStorage) {
      const store = getStorage();
      if (store && typeof store.removeItem === 'function') {
        try {
          store.removeItem(persistKey);
        } catch {
          return false;
        }
      }
    }
    return true;
  }

  return { prepare, prepareBatch, ready, stop, play, hydrate, reset };
}
