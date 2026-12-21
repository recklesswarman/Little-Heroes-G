// Calm Motion (reduced motion), per device.
//
// Default: follow the OS `prefers-reduced-motion: reduce` setting. The in-app toggle stores an
// explicit choice for THIS device only (localStorage, never synced to the household), and
// clears it again when the choice matches the OS, so later OS changes are followed.
//
// The effective state is mirrored on <html>:
//   html.reduced-motion-mode  -> Calm Motion is on (the CSS in src/styles/index.css stops
//                                decorative loops; essential feedback such as progress spinners,
//                                focus rings and the canvas game loops keeps running)
//   html.motion-allowed       -> the user turned motion back on although the OS asks for less;
//                                it switches off the pre-JS `@media (prefers-reduced-motion)` copy
//                                of those rules.

import { reportError } from '../services/telemetryService.js';

export const CALM_MOTION_STORAGE_KEY = 'lh_calm_motion';
const REDUCE_QUERY = '(prefers-reduced-motion: reduce)';
const calmMotionListeners = new Set();

function notifyCalmMotionListeners() {
  const reduced = prefersReducedMotion();
  for (const listener of [...calmMotionListeners]) {
    try {
      listener(reduced);
    } catch (err) {
      // Isolate subscriber errors so all listeners still receive updates.
      reportError(err, { service: 'reducedMotion', op: 'notifyCalmMotionListeners' });
    }
  }
}

/** Subscribes to Calm Motion state changes (toggle or OS media change). Returns an unsubscribe. */
export function subscribeCalmMotion(listener) {
  if (typeof listener !== 'function') return () => {};
  calmMotionListeners.add(listener);
  return () => {
    calmMotionListeners.delete(listener);
  };
}

/** Returns 'auto' when Calm Motion or OS reduced motion is active, otherwise 'smooth'. */
export function getScrollBehavior() {
  return prefersReducedMotion() ? 'auto' : 'smooth';
}

function storage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null; // storage access throws in some private modes
  }
}

export function osPrefersReducedMotion() {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia(REDUCE_QUERY).matches === true
    );
  } catch {
    return false;
  }
}

/** 'on' | 'off' (explicit choice on this device) or 'system' (follow the OS). */
export function getCalmMotionPreference() {
  try {
    const value = storage()?.getItem(CALM_MOTION_STORAGE_KEY);
    return value === 'on' || value === 'off' ? value : 'system';
  } catch {
    return 'system';
  }
}

export function setCalmMotionPreference(value) {
  const s = storage();
  try {
    if (value === 'on' || value === 'off') s?.setItem(CALM_MOTION_STORAGE_KEY, value);
    else s?.removeItem(CALM_MOTION_STORAGE_KEY);
  } catch {
    return false; // blocked storage: the choice lasts until reload via the <html> class
  }
  return true;
}

/** True when Calm Motion is in effect on this device (explicit choice, else the OS setting). */
export function prefersReducedMotion() {
  const pref = getCalmMotionPreference();
  if (pref === 'on') return true;
  if (pref === 'off') return false;
  return osPrefersReducedMotion();
}

/** Mirrors the effective state onto <html>. Returns whether Calm Motion is on. */
export function applyCalmMotionClass(root = typeof document !== 'undefined' ? document.documentElement : null) {
  const on = prefersReducedMotion();
  const list = root?.classList;
  if (list && typeof list.toggle === 'function') {
    list.toggle('reduced-motion-mode', on);
    list.toggle('motion-allowed', !on && osPrefersReducedMotion());
  }
  return on;
}

/** Flips Calm Motion on this device. Returns the new effective state. */
export function toggleCalmMotion() {
  const next = !prefersReducedMotion();
  // Matching the OS again means "follow the OS" so a later OS change still applies.
  setCalmMotionPreference(next === osPrefersReducedMotion() ? 'system' : next ? 'on' : 'off');
  applyCalmMotionClass();
  notifyCalmMotionListeners();
  return next;
}

/** Re-applies the class (and calls onChange) when the OS setting changes. Returns an unsubscribe. */
export function watchOsReducedMotion(onChange) {
  try {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
    const mql = window.matchMedia(REDUCE_QUERY);
    const handler = () => {
      applyCalmMotionClass();
      notifyCalmMotionListeners();
      if (typeof onChange === 'function') onChange(prefersReducedMotion());
    };
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', handler);
      return () => mql.removeEventListener('change', handler);
    }
    if (typeof mql.addListener === 'function') {
      mql.addListener(handler);
      return () => mql.removeListener(handler);
    }
  } catch {
    return () => {};
  }
  return () => {};
}
