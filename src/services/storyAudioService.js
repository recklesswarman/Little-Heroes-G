// Kokoro bedtime voice (server/storyAudioService.js on the family Pi, relayed by App Hosting).
// Each chapter is sent to the Pi as soon as its text exists; the Pi reads it ahead of time.
// When the chapter is read aloud and its audio is ready, it plays in the Kokoro voice and each
// word lights up as it is read ('bedtime-story-word' events). Otherwise the usual voice
// (Piper or the browser's) reads it, exactly as before.
import { createKokoroAudioClient } from './kokoroAudioClient.js';
import { normalizePetKey, speakCompanion, stopCompanionAudio } from './voiceService.js';
import { resolveCustomPet, getCustomPetVoiceKey } from '../state/petProfileResolver.js';

export const DEFAULT_STORY_VOICE = 'af_heart';
const KOKORO_VOICE_RE = /^[a-z]{2}_[a-z]{1,20}$/;

/**
 * Maps canonical companion pet keys (from normalizePetKey) to verified Kokoro v1.0 voice IDs
 * present in standard voices-v1.0.bin.
 */
export const PET_KOKORO_VOICES = Object.freeze({
  rex: 'am_adam',
  raptor: 'am_adam',
  stego: 'bf_emma',
  pterry: 'af_sky',
  chomper: 'af_sky',
  brachio: 'bm_george',
  dippy: 'am_michael',
  spino: 'am_michael',
  sparky: 'am_adam',
  aero: 'bf_emma',
  blaze: 'af_bella',
  hydra: 'bm_george',
  luna: 'af_heart',
  kira: 'bf_emma',
  boulder: 'am_michael',
  cosmo: 'am_adam',
  leo: 'am_michael',
  stripe: 'af_bella',
  fang: 'bm_george',
  scout: 'af_sarah',
  gnasher: 'am_michael',
  'shadow-sm': 'bm_george',
  shadow_sm: 'bm_george',
  barnaby: 'bm_george',
  ollie: 'af_sky',
  aqua_drake: 'bm_george',
  aqua: 'bm_george',
  bella: 'af_bella',
  pip: 'af_sky',
  bedtime_narrator: 'af_heart'
});

/** Resolves a companion pet ID or canonical key to a verified Kokoro v1.0 voice ID. */
export function kokoroVoiceForPet(petId) {
  if (!petId) return DEFAULT_STORY_VOICE;
  const customPet = resolveCustomPet(petId);
  if (customPet) {
    const voiceKey = getCustomPetVoiceKey(customPet);
    return PET_KOKORO_VOICES[voiceKey] || DEFAULT_STORY_VOICE;
  }
  const key = normalizePetKey(petId);
  return PET_KOKORO_VOICES[key] || DEFAULT_STORY_VOICE;
}

function resolveStoryVoice(options) {
  if (!options) return '';
  if (typeof options === 'string') return kokoroVoiceForPet(options);
  if (options.voice) {
    const voice = String(options.voice).trim();
    return KOKORO_VOICE_RE.test(voice) ? voice : DEFAULT_STORY_VOICE;
  }
  if (options.petId !== undefined && options.petId !== null && options.petId !== '') {
    return kokoroVoiceForPet(options.petId);
  }
  return '';
}

const client = createKokoroAudioClient({ pollMs: 10000, pollForMs: 360000 });

/**
 * Asks the Pi to read this chapter ahead of time, and keeps checking until it is ready
 * (or gives up). Safe to call many times. Resolves to the latest status.
 */
export function prepareStoryAudio(rawText, options = {}) {
  const opts = typeof options === 'string' ? { petId: options } : (options || {});
  const voice = resolveStoryVoice(opts);
  const rest = { ...opts };
  delete rest.petId;
  return client.prepare(rawText, { ...rest, voice });
}

/** The ready Kokoro audio for this text (and optional narrator petId/voice), or null. */
export function readyStoryAudio(rawText, options = {}) {
  return client.ready(rawText, { voice: resolveStoryVoice(options) });
}

/** Index of the word being read at `seconds` (-1 before the first). */
export function wordIndexAt(words, seconds) {
  let lo = 0;
  let hi = (words?.length || 0) - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid][1] <= seconds) { found = mid; lo = mid + 1; } else { hi = mid - 1; }
  }
  return found;
}

/**
 * Which word on screen is being read: the next span (from `cursor`, looking a few ahead) whose
 * word matches. Screen text can differ a little from the read text (titles, cues), so a word
 * that is not found is skipped. Returns the span index or -1.
 */
export function matchSpokenWord(screenWords, cursor, word, lookahead = 8) {
  const want = String(word || '').toLowerCase().replace(/\u2019/g, "'");
  if (!want) return -1;
  const end = Math.min(screenWords.length, Math.max(0, cursor) + lookahead);
  for (let k = Math.max(0, cursor); k < end; k++) {
    if (String(screenWords[k] || '').toLowerCase().replace(/\u2019/g, "'") === want) return k;
  }
  return -1;
}

export function stopStoryAudio() {
  client.stop();
}

function emitWord(index, word) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('bedtime-story-word', { detail: { index, word } }));
}

/**
 * Plays the chapter in the Kokoro voice. Returns false (and plays nothing) when its audio is
 * not ready, so the caller can use the usual voice.
 */
export function playStoryAudio(rawText, { onEnded = null, rate = 0.94, petId = null, voice = '' } = {}) {
  const resolvedVoice = resolveStoryVoice({ petId, voice });
  return client.play(rawText, {
    voice: resolvedVoice,
    configureAudio(audio, ready) {
      stopCompanionAudio();
      audio.preservesPitch = true;
      audio.playbackRate = Math.min(1, Math.max(0.8, rate / 0.94));
      let last = -1;
      audio.addEventListener('timeupdate', () => {
        const i = wordIndexAt(ready.words, audio.currentTime);
        if (i !== last && i >= 0) {
          last = i;
          emitWord(i, ready.words[i][0]);
        }
      });
    },
    onStop: () => emitWord(-1, ''),
    onEnded
  });
}

/** Reads a chapter: Kokoro when the Pi has it ready, else the usual companion voice. */
export function speakStoryChapter(text, petId, onEnded, options = {}) {
  if (playStoryAudio(text, { onEnded, rate: options.rate, petId, voice: options.voice })) return 'kokoro';
  prepareStoryAudio(text, { petId, voice: options.voice }); // so a replay (or the next night's reread) can use it
  speakCompanion(text, petId, onEnded, options);
  return 'voice';
}

let previewRun = 0;

/**
 * Plays a short sample in the voice that would read a story for this pet. Waits briefly for the
 * Pi's Kokoro voice (it keeps rendering for the next tap), else uses the usual voice.
 * Resolves to 'kokoro', 'voice' or 'stopped'. `onEnded` runs when the sample ends by itself.
 */
export async function previewStoryVoice(text, petId, { onEnded = null, waitMs = 4000 } = {}) {
  stopStoryVoicePreview();
  const run = previewRun;
  let timer = null;
  await Promise.race([
    prepareStoryAudio(text, { petId, pollMs: 1500, pollForMs: 20000 }),
    new Promise((resolve) => { timer = setTimeout(resolve, waitMs); })
  ]);
  clearTimeout(timer);
  if (run !== previewRun) return 'stopped';
  return speakStoryChapter(text, petId, () => {
    if (run === previewRun) onEnded?.();
  });
}

export function stopStoryVoicePreview() {
  previewRun += 1;
  stopStoryAudio();
  stopCompanionAudio();
}

/** For tests. */
export function _resetStoryAudio() {
  client.reset();
}
