// Parent alert events shared by the server (server/ntfyService.js) and the browser
// (src/services/parentNotifyService.js, for static hosts that post straight to ntfy).
// Messages are built only from this whitelist, so neither path can send arbitrary text.

export const DEFAULT_FAMILY_TOPIC = 'little-heroes';
export const DEFAULT_OPS_TOPIC = 'little-heroes-ops';

export const NTFY_CHANNELS = Object.freeze({
  FAMILY: 'family',
  OPS: 'ops'
});

export const NTFY_EVENTS = {
  task_submitted: {
    channel: NTFY_CHANNELS.FAMILY,
    title: 'Chore ready to approve',
    tags: 'white_check_mark',
    priority: '3',
    link: '#/approvals',
    message: d => `${d.kidName} finished "${d.title}" and is waiting for your approval.`
  },
  reward_requested: {
    channel: NTFY_CHANNELS.FAMILY,
    title: 'Reward request',
    tags: 'gift',
    priority: '4',
    link: '#/approvals',
    message: d => `${d.kidName} asked to redeem "${d.title}".`
  },
  boss_defeated: {
    channel: NTFY_CHANNELS.FAMILY,
    title: 'Boss defeated!',
    tags: 'trophy',
    priority: '2',
    message: d => `${d.kidName} beat ${d.title || 'a boss'} in the brushing battle.`
  },
  // Tablet internet (Pi-hole, server/netGuardService.js). kidName = the tablet's name, title = why.
  tablet_internet_off: {
    channel: NTFY_CHANNELS.FAMILY,
    title: 'Tablet internet off',
    tags: 'crescent_moon',
    priority: '2',
    message: d => `${d.kidName}'s internet is off${d.title ? ` (${d.title})` : ''}. The Little Heroes app still works.`
  },
  tablet_internet_on: {
    channel: NTFY_CHANNELS.FAMILY,
    title: 'Tablet internet on',
    tags: 'sunny',
    priority: '2',
    message: d => `${d.kidName}'s internet is back on${d.title ? ` (${d.title})` : ''}.`
  },
  // Operational alerts (Firestore sync, Firebase Storage, AI quota). Closed whitelist: never arbitrary text.
  firestore_size_warning: {
    channel: NTFY_CHANNELS.OPS,
    title: 'Firestore payload size warning',
    tags: 'warning,floppy_disk',
    priority: '4',
    message: d => `Your household's sync payload reached ${d.title || 'the size warning threshold'}.`
  },
  firestore_quota_warning: {
    channel: NTFY_CHANNELS.OPS,
    title: 'Firestore daily quota warning',
    tags: 'warning,chart_with_upwards_trend',
    priority: '4',
    message: d => `Firestore daily usage reached ${d.title || 'the quota warning threshold'}.`
  },
  firestore_quota_cooldown: {
    channel: NTFY_CHANNELS.OPS,
    title: 'Firestore write quota paused',
    tags: 'rotating_light,hourglass',
    priority: '4',
    message: d => `Your household paused cloud writes${d.title ? ` (${d.title})` : ''}. Live reads remain active.`
  },
  firebase_storage_fallback: {
    channel: NTFY_CHANNELS.OPS,
    title: 'Cloud Storage upload fallback',
    tags: 'warning,cloud',
    priority: '3',
    message: d => `${d.kidName} fell back to local storage${d.title ? ` (${d.title})` : ''}.`
  },
  ai_quota_warning: {
    channel: NTFY_CHANNELS.OPS,
    title: 'AI daily quota warning',
    tags: 'warning,robot',
    priority: '4',
    message: d => `${d.kidName} reached ${d.title || 'the daily AI quota warning threshold'}.`
  }
};

export const NTFY_EVENT_KINDS = Object.keys(NTFY_EVENTS);
export const FAMILY_NTFY_EVENT_KINDS = NTFY_EVENT_KINDS.filter(k => NTFY_EVENTS[k].channel === NTFY_CHANNELS.FAMILY);
export const OPS_NTFY_EVENT_KINDS = NTFY_EVENT_KINDS.filter(k => NTFY_EVENTS[k].channel === NTFY_CHANNELS.OPS);

export function getNtfyEventChannel(kind) {
  if (typeof kind !== 'string' || !Object.prototype.hasOwnProperty.call(NTFY_EVENTS, kind)) return null;
  return NTFY_EVENTS[kind].channel;
}

export function isOpsNtfyEvent(kind) {
  return getNtfyEventChannel(kind) === NTFY_CHANNELS.OPS;
}

export function isFamilyNtfyEvent(kind) {
  return getNtfyEventChannel(kind) === NTFY_CHANNELS.FAMILY;
}

export function sanitizeNtfyTopic(value) {
  return String(value ?? '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
}

// Tapping an approval alert (or its "Open Action Inbox" button) opens the app at the parent
// Action Inbox. The parent PIN still gates it, so a kid holding the phone can't approve.
// Household data syncs through Firestore, so any host works; the main public site is the default.
// Override with NTFY_APP_URL on the server or VITE_APP_URL in a build ('' turns the link off).
export const DEFAULT_APP_URL = 'https://little-heroes-quest-8842.web.app/';

function approvalLink(appUrl, link) {
  const base = String(appUrl ?? '').trim();
  if (!link || !/^https:\/\/[^\s,]+$/i.test(base)) return '';
  return `${base.replace(/\/?$/, '/')}${link}`;
}

function cleanField(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function trimTrailingSlashes(raw) {
  let out = String(raw || '').trim();
  while (out.endsWith('/')) out = out.slice(0, -1);
  return out;
}

/** Resolve target topic and token for an event channel. Ops events never target the family topic. */
export function resolveNtfyTarget(channel, config = {}) {
  const familyTopic = sanitizeNtfyTopic(config.topic);
  if (channel === NTFY_CHANNELS.OPS) {
    const hasExplicitOps = config.opsTopic !== undefined;
    const opsTopic = hasExplicitOps ? sanitizeNtfyTopic(config.opsTopic) : familyTopic;
    if (!opsTopic || opsTopic === DEFAULT_FAMILY_TOPIC) return null;
    if (hasExplicitOps && familyTopic && opsTopic === familyTopic) return null;
    const token = config.opsToken ? String(config.opsToken) : (config.token ? String(config.token) : '');
    return { topic: opsTopic, token };
  }
  if (!familyTopic) return null;
  return { topic: familyTopic, token: config.token ? String(config.token) : '' };
}

/** Build the ntfy request for an event, or null if the event is unknown or has no valid target topic. */
export function buildNtfyRequest(kind, data = {}, config = {}) {
  const event = typeof kind === 'string' && Object.prototype.hasOwnProperty.call(NTFY_EVENTS, kind) ? NTFY_EVENTS[kind] : null;
  if (!event) return null;
  const target = resolveNtfyTarget(event.channel, config);
  if (!target) return null;
  const fields = { kidName: cleanField(data.kidName, 40) || 'Your hero', title: cleanField(data.title, 80) };
  const headers = { Title: event.title, Tags: event.tags, Priority: event.priority, 'Content-Type': 'text/plain; charset=utf-8' };
  if (target.token) headers.Authorization = `Bearer ${target.token}`;
  const open = approvalLink(config.appUrl === undefined ? DEFAULT_APP_URL : config.appUrl, event.link);
  if (open) {
    headers.Click = open;
    headers.Actions = `view, Open Action Inbox, ${open}`;
  }
  const url = trimTrailingSlashes(config.url);
  return { url: `${url}/${target.topic}`, init: { method: 'POST', headers, body: event.message(fields) } };
}
