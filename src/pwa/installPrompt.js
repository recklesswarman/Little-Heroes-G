/**
 * Captures the browser's `beforeinstallprompt` event at app boot so the
 * post-setup Family Handoff wizard can offer a native 1-tap PWA install
 * button, with automatic detection of standalone mode and iOS Safari for
 * manual "Add to Home Screen" guidance.
 */

import { ignoreExpectedError, reportError } from '../services/telemetryService.js';

let deferredPrompt = null;
let isInstalled = false;
let initialized = false;
const listeners = new Set();

function notifyListeners() {
  const snapshot = getInstallPromptState();
  listeners.forEach((fn) => {
    try {
      fn(snapshot);
    } catch (err) {
      reportError(err, { service: 'installPrompt', op: 'notifyListener' });
    }
  });
}

export function isRunningStandalone() {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) {
      return true;
    }
  } catch (err) {
    ignoreExpectedError('matchMedia unavailable or unsupported in mock environment', err);
  }
  return Boolean(typeof navigator !== 'undefined' && navigator.standalone === true);
}

export function isIosSafariBrowser(userAgent = null) {
  const ua = typeof userAgent === 'string'
    ? userAgent
    : (typeof navigator !== 'undefined' ? (navigator.userAgent || '') : '');
  if (!ua) return false;
  const isIos = /iPad|iPhone|iPod/i.test(ua) || (
    /Macintosh/i.test(ua) &&
    typeof navigator !== 'undefined' &&
    Number(navigator.maxTouchPoints) > 1
  );
  const isSafari = /Safari/i.test(ua) && !/CriOS|FxiOS|OPiOS|EdgiOS|Chrome|Android/i.test(ua);
  return isIos && isSafari;
}

export function initInstallPromptCapture() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  window.__lhInstallPromptInitialized = true;
  isInstalled = isRunningStandalone();

  if (window.__lhEarlyAppInstalled) {
    isInstalled = true;
    deferredPrompt = null;
    window.__lhEarlyAppInstalled = false;
  } else if (window.__lhEarlyInstallPromptEvent && !isInstalled) {
    deferredPrompt = window.__lhEarlyInstallPromptEvent;
    window.__lhEarlyInstallPromptEvent = null;
    notifyListeners();
  }

  window.addEventListener('beforeinstallprompt', (event) => {
    if (typeof event.preventDefault === 'function') {
      event.preventDefault();
    }
    deferredPrompt = event;
    notifyListeners();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    isInstalled = true;
    notifyListeners();
  });
}

export function getInstallPromptState() {
  const standalone = isInstalled || isRunningStandalone();
  return {
    canPrompt: Boolean(deferredPrompt && !standalone),
    isInstalled: standalone,
    isIosSafari: isIosSafariBrowser()
  };
}

export async function promptPwaInstall() {
  if (!deferredPrompt) {
    return { outcome: 'unavailable' };
  }
  const promptEvent = deferredPrompt;
  deferredPrompt = null;
  try {
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    if (choice?.outcome === 'accepted') {
      isInstalled = true;
    }
    notifyListeners();
    return { outcome: choice?.outcome || 'dismissed' };
  } catch (err) {
    console.warn('[PWA] Install prompt failed:', err);
    notifyListeners();
    return { outcome: 'error' };
  }
}

export function subscribeInstallPrompt(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// Test helper for Node unit tests
export function __setMockInstallPrompt(mockEvent) {
  deferredPrompt = mockEvent || null;
  isInstalled = false;
  notifyListeners();
}
