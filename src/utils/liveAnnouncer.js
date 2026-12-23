/**
 * src/utils/liveAnnouncer.js
 *
 * The app's one shared screen-reader announcer (WCAG 2.2 SC 4.1.3 Status Messages).
 *
 * Two visually hidden live regions live directly on <body>, outside #app, so the
 * full `app.innerHTML` re-render on every store change never replaces them (a live
 * region that is replaced right after its text is set is often not read out):
 *   - polite    (#lh-live-region-polite,    role="status") - route changes, saves, copies, hints
 *   - assertive (#lh-live-region-assertive, role="alert")  - errors and time-critical game hazards
 *
 * Route announcements (AppShell.announceRouteChange) and status messages
 * (announceStatus) both go through here: there is no other live region for them.
 * Elements that show the same text on screen must not be live regions themselves,
 * or the message is read twice.
 */

export const LIVE_REGION_POLITE_ID = 'lh-live-region-polite';
export const LIVE_REGION_ASSERTIVE_ID = 'lh-live-region-assertive';

const CHANNELS = {
  polite: { id: LIVE_REGION_POLITE_ID, role: 'status', live: 'polite' },
  assertive: { id: LIVE_REGION_ASSERTIVE_ID, role: 'alert', live: 'assertive' }
};

// One pending write per channel: a newer message replaces one not yet written.
const pendingWrites = { polite: null, assertive: null };

function hasDom() {
  return typeof document !== 'undefined' && document !== null
    && typeof document.getElementById === 'function';
}

function ensureRegion(channel) {
  if (!hasDom()) return null;
  const spec = CHANNELS[channel];
  let el = document.getElementById(spec.id);
  if (!el) {
    if (typeof document.createElement !== 'function' || !document.body
      || typeof document.body.appendChild !== 'function') {
      return null;
    }
    el = document.createElement('div');
    el.id = spec.id;
    el.className = 'sr-only';
    if (typeof el.setAttribute === 'function') {
      el.setAttribute('role', spec.role);
      el.setAttribute('aria-live', spec.live);
      el.setAttribute('aria-atomic', 'true');
    }
    document.body.appendChild(el);
  }
  return el;
}

/**
 * Mounts both live regions on <body>. Call once at boot, before the first render:
 * screen readers ignore text written into a region inserted at the same moment.
 * Safe to call repeatedly and in non-DOM (Node test) environments.
 */
export function initLiveRegions() {
  if (!hasDom() || !document.body) return null;
  const polite = ensureRegion('polite');
  const assertive = ensureRegion('assertive');
  if (!polite || !assertive) return null;
  return { polite, assertive };
}

/**
 * Announces a message without moving focus. The region is cleared now and the text
 * written on the next animation frame, so a repeat of the same message is read again.
 * A second message on the same channel before that frame replaces the first.
 *
 * @param {string} message
 * @param {{ politeness?: 'polite' | 'assertive' }} [options]
 * @returns {boolean} whether an announcement was queued
 */
export function announceStatus(message, { politeness = 'polite' } = {}) {
  const text = String(message ?? '').trim();
  if (!text) return false;
  const channel = politeness === 'assertive' ? 'assertive' : 'polite';
  const region = ensureRegion(channel);
  if (!region) return false;

  const pending = pendingWrites[channel];
  if (pending) {
    if (pending.kind === 'raf' && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(pending.id);
    } else if (pending.kind === 'timeout') {
      clearTimeout(pending.id);
    }
    pendingWrites[channel] = null;
  }

  region.textContent = '';
  const commit = () => {
    pendingWrites[channel] = null;
    const target = document.getElementById(CHANNELS[channel].id) || region;
    target.textContent = text;
  };

  if (typeof requestAnimationFrame === 'function') {
    pendingWrites[channel] = { kind: 'raf', id: requestAnimationFrame(commit), text };
  } else {
    pendingWrites[channel] = { kind: 'timeout', id: setTimeout(commit, 0), text };
  }
  return true;
}

/**
 * Cancels a queued (not yet committed) announcement on the given channel.
 * When `message` is provided, only cancels if the pending write matches that
 * exact message so unrelated announcements are never dropped.
 *
 * @param {{ politeness?: 'polite' | 'assertive', message?: string }} [options]
 * @returns {boolean} whether a pending announcement was cancelled
 */
export function cancelPendingAnnouncement({ politeness = 'polite', message } = {}) {
  const channel = politeness === 'assertive' ? 'assertive' : 'polite';
  const pending = pendingWrites[channel];
  if (!pending) return false;
  if (message !== undefined && pending.text !== String(message).trim()) {
    return false;
  }
  if (pending.kind === 'raf' && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(pending.id);
  } else if (pending.kind === 'timeout') {
    clearTimeout(pending.id);
  }
  pendingWrites[channel] = null;
  return true;
}

const VALID_LIVE_ROLES = new Set(['status', 'alert', 'log']);
const VALID_POLITENESS = new Set(['polite', 'assertive', 'off']);
const VALID_RELEVANT = new Set(['additions', 'removals', 'text', 'all', 'additions text']);

/**
 * Returns standardized ARIA live-region HTML attributes for inline status,
 * alert, or sequential log containers (WCAG 2.2 SC 4.1.3 / ARIA19, ARIA22, ARIA23).
 *
 * Single-announcement guardrail: do NOT combine inline live-region attributes
 * with an `announceStatus()` call for the same text update, or assistive
 * technologies will read the message twice.
 *
 * @param {object} [options]
 * @param {'status' | 'alert' | 'log'} [options.role='status']
 * @param {'polite' | 'assertive' | 'off'} [options.politeness]
 * @param {boolean} [options.atomic]
 * @param {boolean} [options.busy=false]
 * @param {'additions' | 'removals' | 'text' | 'all' | 'additions text'} [options.relevant]
 * @returns {string}
 */
export function liveRegionAttrs({
  role = 'status',
  politeness,
  atomic,
  busy = false,
  relevant
} = {}) {
  const safeRole = VALID_LIVE_ROLES.has(role) ? role : 'status';
  const defaultPoliteness = safeRole === 'alert' ? 'assertive' : 'polite';
  const safePoliteness = VALID_POLITENESS.has(politeness) ? politeness : defaultPoliteness;

  const attrs = [
    `role="${safeRole}"`,
    `aria-live="${safePoliteness}"`
  ];

  if (typeof atomic === 'boolean') {
    attrs.push(`aria-atomic="${atomic ? 'true' : 'false'}"`);
  }
  if (busy) {
    attrs.push('aria-busy="true"');
  }
  if (typeof relevant === 'string' && VALID_RELEVANT.has(relevant.trim())) {
    attrs.push(`aria-relevant="${relevant.trim()}"`);
  }

  return attrs.join(' ');
}

/**
 * Preset for polite status messages (WCAG ARIA22): `role="status" aria-live="polite"`.
 * Pass `{ busy: true }` for loading containers to include `aria-busy="true"`.
 *
 * @param {{ busy?: boolean, atomic?: boolean }} [options]
 * @returns {string}
 */
export function statusLiveRegionAttrs({ busy = false, atomic = true } = {}) {
  return liveRegionAttrs({ role: 'status', politeness: 'polite', atomic, busy });
}

/**
 * Preset for assertive error/warning alerts (WCAG ARIA19): `role="alert" aria-live="assertive"`.
 *
 * @param {{ busy?: boolean, atomic?: boolean }} [options]
 * @returns {string}
 */
export function alertLiveRegionAttrs({ busy = false, atomic = true } = {}) {
  return liveRegionAttrs({ role: 'alert', politeness: 'assertive', atomic, busy });
}

/**
 * Preset for sequential logs such as chat threads (WCAG ARIA23): `role="log" aria-live="polite"`.
 * Defaults `atomic` to `false` so only new entries are announced rather than the entire thread.
 *
 * @param {{ busy?: boolean, atomic?: boolean, relevant?: 'additions' | 'removals' | 'text' | 'all' | 'additions text' }} [options]
 * @returns {string}
 */
export function logLiveRegionAttrs({ busy = false, atomic = false, relevant } = {}) {
  return liveRegionAttrs({ role: 'log', politeness: 'polite', atomic, busy, relevant });
}
