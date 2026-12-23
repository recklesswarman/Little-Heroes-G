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
export const BATTLE_HYPE_CACHE_STORAGE_KEY = 'little_heroes_kokoro_hype_cache_v1';
const BATCH_CHUNK_CAP = 40;

const client = createKokoroAudioClient({
  voice: BATTLE_HYPE_VOICE,
  pollMs: 1500,
  maxPollMs: 6000,
  pollForMs: 60000, // hype lines are a few words -- Kokoro renders them fast
  storageKey: BATTLE_HYPE_CACHE_STORAGE_KEY,
  maxPersistedEntries: 120
});

const cleanLine = (text) => String(text || '').replace(/\s+/g, ' ').trim();

const priorityQueue = [];
const backgroundQueue = [];
const prewarmQueuedSet = new Set();
let prewarmWorker = null;
let prewarmGeneration = 0;

function clearPrewarmQueues() {
  priorityQueue.length = 0;
  backgroundQueue.length = 0;
  prewarmQueuedSet.clear();
}

function takeNextBatch() {
  const source = priorityQueue.length > 0 ? priorityQueue : backgroundQueue;
  if (source.length === 0) return null;
  const first = source.shift();
  const batch = [first];
  while (source.length > 0 && batch.length < BATCH_CHUNK_CAP && source[0].options === first.options) {
    batch.push(source.shift());
  }
  return { items: batch, options: first.options };
}

/**
 * Asks for this hype line ahead of time, and keeps checking until it is ready (or
 * gives up). Safe to call many times, including for lines already ready/pending.
 */
export function prepareHypeAudio(rawText, options) {
  return client.prepare(rawText, options);
}

/**
 * Batch prewarm wrapper around client.prepareBatch() for hype lines.
 */
export function prepareHypeAudioBatch(rawTexts, options) {
  return client.prepareBatch(rawTexts, options);
}

function drainPrewarmQueue() {
  if (prewarmWorker) return prewarmWorker;
  const gen = prewarmGeneration;
  prewarmWorker = (async () => {
    try {
      while ((priorityQueue.length > 0 || backgroundQueue.length > 0) && gen === prewarmGeneration) {
        const batch = takeNextBatch();
        if (!batch) break;
        const batchTexts = [];
        for (const item of batch.items) {
          if (!readyHypeAudio(item.text)) {
            batchTexts.push(item.text);
          }
        }
        try {
          if (batchTexts.length === 0) continue;
          const out = await client.prepareBatch(batchTexts, batch.options);
          if (gen !== prewarmGeneration) break;
          if (!out || out.status === 'off' || out.status === 'rate_limited') {
            clearPrewarmQueues();
            break;
          }
        } catch (err) {
          ignoreExpectedError('battleHypeAudioService prewarm failed; browser speech fallback remains active', err);
          if (gen === prewarmGeneration) {
            clearPrewarmQueues();
          }
          break;
        } finally {
          if (gen === prewarmGeneration) {
            for (const item of batch.items) {
              prewarmQueuedSet.delete(item.text);
            }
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
 * Pre-warms a bounded batch of hype lines using the batch endpoint with at most
 * 1 request in flight, best effort, without blocking or throwing. Deduplicates
 * queued lines, skips already-ready lines, prioritizes on-demand `priority: true`
 * lines ahead of background entries, and stops immediately on `off` or 429.
 */
export function prewarmHypeLines(lines, options = {}) {
  try {
    const { maxLines = DEFAULT_PREWARM_CAP, priority = false, ...prepareOptions } = options || {};
    const cap = Math.max(0, Math.floor(maxLines));
    if (cap === 0) return;
    const sharedOptions = Object.keys(prepareOptions).length > 0 ? prepareOptions : undefined;
    const targetQueue = priority ? priorityQueue : backgroundQueue;
    let enqueued = 0;
    for (const rawLine of lines || []) {
      const text = cleanLine(rawLine);
      if (!text) continue;
      if (readyHypeAudio(text)) continue;
      if (prewarmQueuedSet.has(text)) {
        if (priority) {
          const bgIndex = backgroundQueue.findIndex((entry) => entry.text === text);
          if (bgIndex !== -1) {
            const [promoted] = backgroundQueue.splice(bgIndex, 1);
            priorityQueue.push({ text: promoted.text, options: sharedOptions || promoted.options });
          }
        }
        continue;
      }
      prewarmQueuedSet.add(text);
      targetQueue.push({ text, options: sharedOptions });
      enqueued += 1;
      if (enqueued >= cap) break;
    }
    if (priorityQueue.length > 0 || backgroundQueue.length > 0) {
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
export function playHypeAudio(rawText, { onStart = null, onEnded = null, onFail = null } = {}) {
  if (Sound?.isMuted?.()) return false;
  return client.play(rawText, { onStart, onEnded, onFail });
}

/** For tests. */
export function _resetHypeAudio({ clearStorage = true } = {}) {
  prewarmGeneration += 1;
  clearPrewarmQueues();
  prewarmWorker = null;
  client.reset({ clearStorage });
}

/** For tests: simulates a page reload by clearing in-memory state and re-hydrating from persistent storage. */
export function _reloadHypeAudioFromStorageForTest() {
  _resetHypeAudio({ clearStorage: false });
  return client.hydrate();
}

/** For tests: resolves once the current prewarm worker becomes idle. */
export function _waitForPrewarmForTest() {
  return prewarmWorker || Promise.resolve();
}
