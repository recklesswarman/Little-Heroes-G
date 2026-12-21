// Thin cold-start facade for src/audio/sfx.js.
// Keeps Sound.isMuted(), Sound.toggleMute(), and Sound.setMute() synchronous
// so the shell header renders without awaiting the Web Audio synthesizer.
// Loads src/audio/sfx.js dynamically on the first user gesture or sound call
// and replays queued calls once loaded.

import { ignoreExpectedError } from '../services/telemetryService.js';

const MAX_QUEUED_CALLS = 8;

let realSound = null;
let loadPromise = null;
let muted = false;
let tactileRequested = false;
let tactileListenersBound = false;
const queuedCalls = [];

function dispatchSoundMuteChanged(nextMuted) {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  try {
    const EventCtor = window.CustomEvent || (typeof CustomEvent === 'function' ? CustomEvent : null);
    if (!EventCtor) return;
    window.dispatchEvent(new EventCtor('sound-mute-changed', { detail: { muted: Boolean(nextMuted) } }));
  } catch (err) {
    ignoreExpectedError('sound-mute-changed event dispatch unavailable in headless env', err);
  }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('sound-mute-changed', (event) => {
    if (typeof event?.detail?.muted === 'boolean') {
      muted = event.detail.muted;
    }
  });
}

function flushQueue() {
  if (!realSound || queuedCalls.length === 0) return;
  const pending = queuedCalls.splice(0, queuedCalls.length);
  for (const { prop, args } of pending) {
    try {
      const fn = realSound[prop];
      if (typeof fn === 'function') {
        fn.apply(realSound, args);
      }
    } catch (err) {
      ignoreExpectedError('queued Web Audio playback may be blocked by browser policy', err);
    }
  }
}

/**
 * Called by src/audio/sfx.js once evaluated so direct imports of sfx.js and
 * facade imports always share the same engine and mute state.
 */
export function bindSoundEngine(soundEngine, initTactileFn = null) {
  if (!soundEngine) return;
  realSound = soundEngine;
  if (typeof realSound.isMuted === 'function' && realSound.isMuted() !== muted) {
    if (typeof realSound.setMute === 'function') {
      realSound.setMute(muted);
    } else {
      muted = Boolean(realSound.isMuted());
    }
  }
  if (tactileRequested && typeof initTactileFn === 'function') {
    initTactileFn();
  }
  flushQueue();
}

function loadSoundModule() {
  if (realSound) return Promise.resolve(realSound);
  if (!loadPromise) {
    loadPromise = import('../audio/sfx.js')
      .then((mod) => {
        if (mod?.Sound) {
          bindSoundEngine(mod.Sound, mod.initTactileSoundEngine);
        }
        return realSound;
      })
      .catch(() => {
        // Offline before sfx chunk was cached: clear promise and stale queue so future taps retry.
        loadPromise = null;
        queuedCalls.length = 0;
        return null;
      });
  }
  return loadPromise;
}

const SYNC_METHODS = {
  isMuted() {
    return realSound ? Boolean(realSound.isMuted()) : muted;
  },

  toggleMute() {
    if (realSound) {
      muted = Boolean(realSound.toggleMute());
      return muted;
    }
    muted = !muted;
    dispatchSoundMuteChanged(muted);
    return muted;
  },

  setMute(nextMute) {
    muted = Boolean(nextMute);
    if (realSound && typeof realSound.setMute === 'function') {
      realSound.setMute(muted);
      muted = Boolean(realSound.isMuted());
      return muted;
    }
    dispatchSoundMuteChanged(muted);
    return muted;
  },

  isLullabyPlaying() {
    return realSound && typeof realSound.isLullabyPlaying === 'function'
      ? Boolean(realSound.isLullabyPlaying())
      : false;
  },

  getAudioContext() {
    return realSound && typeof realSound.getAudioContext === 'function'
      ? realSound.getAudioContext()
      : null;
  }
};

export const Sound = new Proxy(SYNC_METHODS, {
  get(target, prop) {
    if (prop === 'then') return undefined;
    if (Object.prototype.hasOwnProperty.call(target, prop)) {
      return target[prop];
    }
    if (realSound) {
      const val = realSound[prop];
      return typeof val === 'function' ? val.bind(realSound) : val;
    }
    if (typeof prop !== 'string') return undefined;
    return (...args) => {
      if (realSound) {
        const fn = realSound[prop];
        return typeof fn === 'function' ? fn.apply(realSound, args) : undefined;
      }
      const isControlMethod = prop.startsWith('stop') || prop.startsWith('set') || prop === 'preloadSamples';
      if (muted && !isControlMethod) return undefined;
      if (queuedCalls.length >= MAX_QUEUED_CALLS) {
        queuedCalls.shift();
      }
      queuedCalls.push({ prop, args });
      loadSoundModule();
      return undefined;
    };
  }
});

/**
 * Defers loading the full Web Audio tactile sound engine until the user's
 * first pointer or keyboard gesture.
 */
export function initTactileSoundEngine() {
  if (typeof window === 'undefined') return;
  tactileRequested = true;
  if (realSound) {
    loadSoundModule();
    return;
  }
  if (tactileListenersBound) return;
  tactileListenersBound = true;

  const onFirstGesture = () => {
    window.removeEventListener('pointerdown', onFirstGesture);
    window.removeEventListener('keydown', onFirstGesture);
    tactileListenersBound = false;
    loadSoundModule().then((engine) => {
      if (!engine) return;
      try {
        engine.getAudioContext?.();
        engine.preloadSamples?.();
      } catch (err) {
        ignoreExpectedError('Web Audio context unlock on first gesture is best-effort', err);
      }
    });
  };

  window.addEventListener('pointerdown', onFirstGesture, { passive: true });
  window.addEventListener('keydown', onFirstGesture, { passive: true });
}
