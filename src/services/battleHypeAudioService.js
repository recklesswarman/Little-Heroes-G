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

const client = createKokoroAudioClient({
  voice: BATTLE_HYPE_VOICE,
  pollMs: 4000,
  pollForMs: 60000 // hype lines are a few words -- Kokoro renders them fast
});

/**
 * Asks for this hype line ahead of time, and keeps checking until it is ready (or
 * gives up). Safe to call many times, including for lines already ready/pending.
 */
export function prepareHypeAudio(rawText, options) {
  return client.prepare(rawText, options);
}

/** Pre-warms every line in the pool, best effort, without blocking the caller. */
export function prewarmHypeLines(lines) {
  for (const line of lines || []) {
    prepareHypeAudio(line).catch((err) => ignoreExpectedError('battleHypeAudioService_prewarm', err));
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
  client.reset();
}
