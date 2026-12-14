// Natural-voice battle hype lines, via the same Kokoro cache-and-serve pipeline the
// bedtime story uses (server/storyAudioService.js: POST /api/local/story-audio,
// GET /api/local/story-audio/<id>.wav). That pipeline is generic -- it caches by a
// hash of text + voice, nothing story-specific -- so the fixed, finite pool of
// battle hype lines (announcerService.js) is pre-warmed through it with its own,
// more energetic voice, independent of the bedtime voice/cache.
//
// Playback has no word-timing needs (hype lines are too short to matter), so this
// is simpler than storyAudioService.js's player: request the clip ahead of time,
// and play it only once it is actually ready. When it isn't -- Kokoro/the Pi is
// unreachable, or the line hasn't finished rendering yet -- callers fall back to
// the existing browser voice (window.speechSynthesis), exactly like bedtime
// stories fall back when Kokoro isn't ready.
import { serverApiUrl } from './serverApi.js';
import { Sound } from '../audio/sfx.js';

export const BATTLE_HYPE_VOICE = 'am_adam';

const POLL_MS = 4000;
const POLL_FOR_MS = 60 * 1000; // hype lines are a few words -- Kokoro renders them fast
const entries = new Map(); // cleaned text -> {status, id, ...}
const pollers = new Map();
let playing = null;

const clean = (text) => String(text || '').replace(/\s+/g, ' ').trim();

async function ask(text, fetchImpl) {
  const res = await fetchImpl(serverApiUrl('/api/local/story-audio'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, voice: BATTLE_HYPE_VOICE }),
    signal: AbortSignal.timeout(15000)
  });
  const type = res.headers?.get?.('content-type') || '';
  if (!type.includes('json')) return { status: 'off' };
  const data = await res.json();
  return data && typeof data === 'object' ? data : { status: 'off' };
}

/**
 * Asks for this hype line ahead of time, and keeps checking until it is ready (or
 * gives up). Safe to call many times, including for lines already ready/pending.
 */
export function prepareHypeAudio(rawText, { fetchImpl = globalThis.fetch, pollMs = POLL_MS, pollForMs = POLL_FOR_MS, now = Date.now } = {}) {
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
        entries.set(text, out);
        if (out.status !== 'rendering' || now() - started > pollForMs) return out;
        await new Promise((resolve) => setTimeout(resolve, pollMs));
      }
    } finally {
      pollers.delete(text);
    }
  })();
  pollers.set(text, job);
  return job;
}

/** Pre-warms every line in the pool, best effort, without blocking the caller. */
export function prewarmHypeLines(lines) {
  for (const line of lines || []) {
    prepareHypeAudio(line).catch(() => {});
  }
}

/** The ready Kokoro clip for this line, or null. */
export function readyHypeAudio(rawText) {
  const e = entries.get(clean(rawText));
  return e && e.status === 'ready' && e.id ? e : null;
}

export function stopHypeAudio() {
  const p = playing;
  playing = null;
  if (!p) return;
  try { p.audio.pause(); } catch { /* already stopped */ }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('sound-mute-changed', (event) => {
    if (event?.detail?.muted) {
      stopHypeAudio();
    }
  });
}

/**
 * Plays a hype line in the Kokoro voice. Returns false (and plays nothing) when
 * global sound is muted or its clip is not ready, so the caller can handle
 * muted captions or fall back to the browser voice instead.
 */
export function playHypeAudio(rawText, { onStart = null, onEnded = null } = {}) {
  if (Sound?.isMuted?.()) return false;
  const ready = readyHypeAudio(rawText);
  if (!ready || typeof Audio === 'undefined') return false;
  stopHypeAudio();
  const audio = new Audio(serverApiUrl(`/api/local/story-audio/${ready.id}.wav`));
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    if (playing === me) playing = null;
    if (typeof onEnded === 'function') onEnded();
  };
  const me = { audio, finish };
  audio.addEventListener('ended', finish);
  audio.addEventListener('error', finish);
  playing = me;
  const started = audio.play();
  if (started && typeof started.catch === 'function') {
    started.then(() => { if (typeof onStart === 'function') onStart(); }).catch(() => finish());
  } else if (typeof onStart === 'function') {
    onStart();
  }
  return true;
}

/** For tests. */
export function _resetHypeAudio() {
  entries.clear();
  pollers.clear();
  playing = null;
}
