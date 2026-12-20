// Thin async cold-start facade for src/services/voiceService.js.
// Keeps the 55 kB TTS/voice engine out of the initial entry bundle while
// ensuring stopRex() is a synchronous no-op before voiceService loads and
// speech requests load voiceService on demand.

import { ignoreExpectedError } from './telemetryService.js';

let voiceMod = null;
let loadPromise = null;

function loadVoiceService() {
  if (voiceMod) return Promise.resolve(voiceMod);
  if (!loadPromise) {
    loadPromise = import('../services/voiceService.js')
      .then((mod) => {
        voiceMod = mod;
        return mod;
      })
      .catch((err) => {
        ignoreExpectedError('voiceService chunk unavailable offline', err);
        loadPromise = null;
        return null;
      });
  }
  return loadPromise;
}

export function stopRex() {
  if (!voiceMod || typeof voiceMod.stopRex !== 'function') return;
  voiceMod.stopRex();
}

export function warmUpVoiceEngine() {
  return loadVoiceService().then((mod) => {
    if (mod && typeof mod.warmUpVoiceEngine === 'function') {
      return mod.warmUpVoiceEngine();
    }
    return undefined;
  });
}

export async function speakCompanion(text, petIdOrOptions = null, onEndedOrOptions = null, options = {}) {
  const mod = await loadVoiceService();
  if (mod && typeof mod.speakCompanion === 'function') {
    return mod.speakCompanion(text, petIdOrOptions, onEndedOrOptions, options);
  }
  const onEnded = typeof onEndedOrOptions === 'function'
    ? onEndedOrOptions
    : (typeof petIdOrOptions === 'function' ? petIdOrOptions : null);
  if (onEnded) onEnded();
  return undefined;
}

export async function speakRex(text, onEnded = null) {
  const mod = await loadVoiceService();
  if (mod && typeof mod.speakRex === 'function') {
    return mod.speakRex(text, onEnded);
  }
  if (typeof onEnded === 'function') onEnded();
  return undefined;
}
