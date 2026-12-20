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
import { createKokoroAudioClient } from './kokoroAudioClient.js';
import { Sound } from '../audio/sfx.js';
import { ignoreExpectedError } from './telemetryService.js';

export const BATTLE_HYPE_VOICE = 'am_adam';
export const DEFAULT_PREWARM_CAP = 18;

const client = createKokoroAudioClient({
  voice: BATTLE_HYPE_VOICE,
  pollMs: 4000,
  pollForMs: 60000 // hype lines are a few words -- Kokoro renders them fast
});

const cleanLine = (text) => String(text || '').replace(/\s+/g, ' ').trim();

const prewarmQueue = [];
const prewarmQueuedSet = new Set();
let prewarmWorker = null;
let prewarmGeneration = 0;

/**
 * Asks for this hype line ahead of time, and keeps checking until it is ready (or
 * gives up). Safe to call many times, including for lines already ready/pending.
 */
export function prepareHypeAudio(rawText, options) {
  return client.prepare(rawText, options);
}

function drainPrewarmQueue() {
  if (prewarmWorker) return prewarmWorker;
  const gen = prewarmGeneration;
  prewarmWorker = (async () => {
    try {
      while (prewarmQueue.length > 0 && gen === prewarmGeneration) {
        const item = prewarmQueue.shift();
        try {
          if (readyHypeAudio(item.text)) continue;
          const out = await prepareHypeAudio(item.text, item.options);
          if (gen !== prewarmGeneration) break;
          if (!out || out.status === 'off' || out.status === 'rate_limited') {
            prewarmQueue.length = 0;
            prewarmQueuedSet.clear();
            break;
          }
        } catch (err) {
          ignoreExpectedError('battleHypeAudioService prewarm failed; browser speech fallback remains active', err);
          if (gen === prewarmGeneration) {
            prewarmQueue.length = 0;
            prewarmQueuedSet.clear();
          }
          break;
        } finally {
          if (gen === prewarmGeneration) {
            prewarmQueuedSet.delete(item.text);
          }
        }
      }
    } finally {
      if (gen === prewarmGeneration) {
        prewarmWorker = null;
      }
    }
  })();
  return prewarmWorker;
}

/**
 * Pre-warms a bounded batch of hype lines sequentially, best effort, without
 * blocking or throwing. Deduplicates queued lines, skips already-ready lines,
 * and stops draining immediately if Kokoro is unavailable or rate-limited.
 */
export function prewarmHypeLines(lines, options = {}) {
  try {
    const { maxLines = DEFAULT_PREWARM_CAP, ...prepareOptions } = options || {};
    const cap = Math.max(0, Math.floor(maxLines));
    if (cap === 0) return;
    const hasPrepareOptions = Object.keys(prepareOptions).length > 0;
    let enqueued = 0;
    for (const rawLine of lines || []) {
      const text = cleanLine(rawLine);
      if (!text) continue;
      if (readyHypeAudio(text)) continue;
      if (prewarmQueuedSet.has(text)) continue;
      prewarmQueuedSet.add(text);
      prewarmQueue.push({ text, options: hasPrepareOptions ? prepareOptions : undefined });
      enqueued += 1;
      if (enqueued >= cap) break;
    }
    if (prewarmQueue.length > 0) {
      drainPrewarmQueue();
    }
  } catch (err) {
    ignoreExpectedError('battleHypeAudioService prewarm enqueue failed; browser speech fallback remains active', err);
  }
}

/** The ready Kokoro clip for this line, or null. */
export function readyHypeAudio(rawText) {
  return client.ready(rawText);
}

export function stopHypeAudio() {
  client.stop();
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
  return client.play(rawText, { onStart, onEnded });
}

/** For tests. */
export function _resetHypeAudio() {
  prewarmGeneration += 1;
  prewarmQueue.length = 0;
  prewarmQueuedSet.clear();
  prewarmWorker = null;
  client.reset();
}

/** For tests: resolves once the current sequential prewarm worker becomes idle. */
export function _waitForPrewarmForTest() {
  return prewarmWorker || Promise.resolve();
}
