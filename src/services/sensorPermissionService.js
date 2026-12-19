/**
 * Shared Sensor Permission Service
 *
 * Centralizes camera and microphone permission checks, error classification,
 * kid-friendly / parent-readable recovery guidance, and explicit user-gesture
 * sensor requests across Toothbrush Battle and Chore Photo Proof.
 */

import { ignoreExpectedError } from './telemetryService.js';

const STORAGE_KEY = 'little_heroes_sensor_grants_v1';

const memoryStates = {
  camera: null, // 'granted' | 'denied' | 'prompt' | 'unsupported' | null
  microphone: null
};

function readStoredGrants() {
  try {
    if (typeof localStorage === 'undefined' || !localStorage) return {};
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeStoredGrant(kind, value) {
  try {
    if (typeof localStorage === 'undefined' || !localStorage) return;
    const current = readStoredGrants();
    if (value) {
      current[kind] = value;
    } else {
      delete current[kind];
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch (err) {
    ignoreExpectedError('sensor_permission_write_storage', err);
  }
}

export function isMediaDevicesSupported() {
  return Boolean(
    typeof navigator !== 'undefined' &&
    navigator &&
    navigator.mediaDevices &&
    typeof navigator.mediaDevices.getUserMedia === 'function'
  );
}

export function hasPermissionsApi() {
  return Boolean(
    typeof navigator !== 'undefined' &&
    navigator &&
    navigator.permissions &&
    typeof navigator.permissions.query === 'function'
  );
}

export function getBrowserUnlockSteps(sensorLabel = 'Camera') {
  const label = sensorLabel || 'Camera';
  const isMic = label.toLowerCase().includes('mic');
  return [
    isMic
      ? 'Tap the microphone or lock icon in your browser bar'
      : 'Tap the camera or lock icon in your browser bar',
    `Set ${label} to Allow, then tap Try Again`
  ];
}

export function getSensorErrorCopy(kind, sensorLabel = 'Camera') {
  const label = sensorLabel || 'Camera';
  const lower = label.toLowerCase();

  switch (kind) {
    case 'denied':
      return {
        kind: 'denied',
        title: `${label} Access Is Blocked`,
        message: `Your browser blocked ${lower} access. You can unlock it below or keep playing without it.`,
        steps: getBrowserUnlockSteps(label),
        canRetry: true,
        isBlocked: true
      };
    case 'not_found':
      return {
        kind: 'not_found',
        title: `No ${label} Found`,
        message: `We could not find a ${lower} on this device right now. Connect one or use the backup option below.`,
        steps: [
          `Check that your device has a working ${lower} connected`,
          'Or use the backup button below to continue right away'
        ],
        canRetry: true,
        isBlocked: false
      };
    case 'busy':
      return {
        kind: 'busy',
        title: `${label} Is Busy Right Now`,
        message: `Another app or browser tab is using your ${lower}. Close it and try again, or use the backup option below.`,
        steps: [
          `Close any other app or tab using your ${lower}`,
          'Then tap Try Again to reconnect'
        ],
        canRetry: true,
        isBlocked: false
      };
    case 'unsupported':
    default:
      return {
        kind: 'unsupported',
        title: `${label} Is Not Available Here`,
        message: `This browser does not support live ${lower} access here. Use the backup option below to continue!`,
        steps: [],
        canRetry: false,
        isBlocked: false
      };
  }
}

/**
 * Classifies getUserMedia and SpeechRecognition errors into normalized states:
 * 'denied' | 'not_found' | 'busy' | 'unsupported'
 *
 * Always returns kid-friendly, parent-readable copy free of raw DOMException names.
 */
export function classifySensorError(err, sensorLabel = 'Camera') {
  if (!err) {
    return getSensorErrorCopy('unsupported', sensorLabel);
  }

  const rawName = String(err?.name || err?.error || err || '').trim();
  const normalized = rawName.toLowerCase();

  if (
    normalized === 'notallowederror' ||
    normalized === 'permissiondeniederror' ||
    normalized === 'securityerror' ||
    normalized === 'not-allowed' ||
    normalized === 'service-not-allowed'
  ) {
    return getSensorErrorCopy('denied', sensorLabel);
  }

  if (
    normalized === 'notfounderror' ||
    normalized === 'devicesnotfounderror' ||
    normalized === 'overconstrainederror' ||
    normalized === 'constraintnotsatisfiederror' ||
    normalized === 'audio-capture'
  ) {
    return getSensorErrorCopy('not_found', sensorLabel);
  }

  if (
    normalized === 'notreadableerror' ||
    normalized === 'trackstarterror' ||
    normalized === 'aborterror' ||
    normalized === 'sourceunavailableerror'
  ) {
    return getSensorErrorCopy('busy', sensorLabel);
  }

  return getSensorErrorCopy('unsupported', sensorLabel);
}

/**
 * Queries the current permission state for 'camera' or 'microphone'.
 * Uses navigator.permissions.query when available and falls back safely to
 * stored grants / 'prompt' when browsers omit or reject the Permissions API.
 *
 * @param {'camera'|'microphone'} kind
 * @returns {Promise<'granted'|'denied'|'prompt'|'unsupported'>}
 */
async function queryPermission(kind = 'camera') {
  if (!isMediaDevicesSupported()) {
    memoryStates[kind] = 'unsupported';
    return 'unsupported';
  }

  if (hasPermissionsApi()) {
    try {
      const status = await navigator.permissions.query({ name: kind });
      const state = status?.state;
      if (state === 'granted' || state === 'denied' || state === 'prompt') {
        memoryStates[kind] = state;
        if (state === 'granted') {
          writeStoredGrant(kind, 'granted');
        } else if (state === 'denied') {
          writeStoredGrant(kind, null);
        }
        return state;
      }
    } catch (err) {
      // Safari / Firefox may throw TypeError for 'camera' or 'microphone' descriptors;
      // fall through to safe cached fallback below.
      ignoreExpectedError('sensor_permission_query_fallback', err);
    }
  }

  if (memoryStates[kind] === 'granted' || memoryStates[kind] === 'denied') {
    return memoryStates[kind];
  }

  const stored = readStoredGrants();
  if (stored[kind] === 'granted') {
    memoryStates[kind] = 'granted';
    return 'granted';
  }

  memoryStates[kind] = 'prompt';
  return 'prompt';
}

async function queryPermissions() {
  const [camera, microphone] = await Promise.all([
    queryPermission('camera'),
    queryPermission('microphone')
  ]);
  return { camera, microphone };
}

function getCachedState(kind = 'camera') {
  if (!isMediaDevicesSupported()) return 'unsupported';
  if (memoryStates[kind]) return memoryStates[kind];
  const stored = readStoredGrants();
  if (stored[kind] === 'granted') return 'granted';
  return 'prompt';
}

function recordGrant(kind = 'camera') {
  memoryStates[kind] = 'granted';
  writeStoredGrant(kind, 'granted');
}

function recordDenial(kind = 'camera') {
  memoryStates[kind] = 'denied';
  writeStoredGrant(kind, null);
}

function resetCache() {
  memoryStates.camera = null;
  memoryStates.microphone = null;
  try {
    if (typeof localStorage !== 'undefined' && localStorage) {
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch (err) {
    ignoreExpectedError('sensor_permission_reset_storage', err);
  }
}

/**
 * Explicit user-gesture camera request helper.
 * Performs a single getUserMedia call and returns a structured result without
 * throwing raw browser errors.
 */
async function requestCamera(
  constraints = {
    video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
    audio: false
  },
  sensorLabel = 'Camera'
) {
  if (!isMediaDevicesSupported()) {
    const classification = getSensorErrorCopy('unsupported', sensorLabel);
    memoryStates.camera = 'unsupported';
    return {
      stream: null,
      error: { name: 'Unsupported', message: 'Camera API unavailable' },
      classification
    };
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    recordGrant('camera');
    if (constraints?.audio) {
      recordGrant('microphone');
    }
    return { stream, error: null, classification: null };
  } catch (err) {
    const classification = classifySensorError(err, sensorLabel);
    if (classification.kind === 'denied') {
      if (constraints?.audio && constraints?.video) {
        // A combined request does not say which sensor was refused. Ask the Permissions API (no new
        // prompt) so a microphone-only denial never marks the camera blocked; without that API,
        // both are treated as refused, as before.
        let cameraState = null;
        let micState = null;
        if (hasPermissionsApi()) {
          try { cameraState = (await navigator.permissions.query({ name: 'camera' }))?.state || null; } catch { cameraState = null; }
          try { micState = (await navigator.permissions.query({ name: 'microphone' }))?.state || null; } catch { micState = null; }
        }
        if (cameraState === 'granted' && micState !== 'granted') {
          recordGrant('camera');
          recordDenial('microphone');
        } else if (micState === 'granted' && cameraState !== 'granted') {
          recordGrant('microphone');
          recordDenial('camera');
        } else {
          recordDenial('camera');
          recordDenial('microphone');
        }
      } else if (constraints?.audio) {
        recordDenial('microphone');
      } else {
        recordDenial('camera');
      }
    }
    return { stream: null, error: err, classification };
  }
}

/**
 * Explicit user-gesture microphone request helper.
 * Mirrors requestCamera: performs a single getUserMedia call, updates shared
 * microphone grant/denial state, and returns a structured result without
 * throwing raw browser errors.
 */
async function requestMicrophone(
  constraints = { audio: true },
  sensorLabel = 'Microphone'
) {
  if (!isMediaDevicesSupported()) {
    const classification = getSensorErrorCopy('unsupported', sensorLabel);
    memoryStates.microphone = 'unsupported';
    return {
      stream: null,
      error: { name: 'Unsupported', message: 'Microphone API unavailable' },
      classification
    };
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    recordGrant('microphone');
    if (constraints?.video) {
      recordGrant('camera');
    }
    return { stream, error: null, classification: null };
  } catch (err) {
    const classification = classifySensorError(err, sensorLabel);
    if (classification.kind === 'denied') {
      if (constraints?.video && constraints?.audio) {
        let cameraState = null;
        let micState = null;
        if (hasPermissionsApi()) {
          try { cameraState = (await navigator.permissions.query({ name: 'camera' }))?.state || null; } catch { cameraState = null; }
          try { micState = (await navigator.permissions.query({ name: 'microphone' }))?.state || null; } catch { micState = null; }
        }
        if (cameraState === 'granted' && micState !== 'granted') {
          recordGrant('camera');
          recordDenial('microphone');
        } else if (micState === 'granted' && cameraState !== 'granted') {
          recordGrant('microphone');
          recordDenial('camera');
        } else {
          recordDenial('camera');
          recordDenial('microphone');
        }
      } else if (constraints?.video && !constraints?.audio) {
        recordDenial('camera');
      } else {
        recordDenial('microphone');
      }
    }
    return { stream: null, error: err, classification };
  }
}

export const sensorPermissionService = {
  isMediaDevicesSupported,
  hasPermissionsApi,
  queryPermission,
  queryPermissions,
  getCachedState,
  recordGrant,
  recordDenial,
  resetCache,
  classifySensorError,
  getSensorErrorCopy,
  getBrowserUnlockSteps,
  requestCamera,
  requestMicrophone
};
