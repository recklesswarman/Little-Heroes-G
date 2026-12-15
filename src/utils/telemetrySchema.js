// Shared, dependency-free schema for first-party client error telemetry.
//
// Used by the browser (src/services/telemetryService.js) to build the beacon and by the
// server (server/telemetryService.js) to re-validate whatever arrives, so the server never
// trusts the client. The schema is an allowlist with NO free text:
//   - the error message is reduced to a coarse `kind` enum (never the text itself),
//   - the stack is reduced to `function@file.js:line:col` frames (no hosts, paths, queries,
//     hashes, blob/data/extension URLs),
//   - the route is mapped onto a canonical path from src/routing/routeManifest.js,
//   - identifiers (component, op, trigger, errorCode, errorName, release) must match
//     strict code-identifier patterns or are dropped.
// Hero names, household codes, uids, emails, tokens and free text therefore cannot get
// through even if a caller passes them in.
import { ROUTE_MANIFEST } from '../routing/routeManifest.js';

export const TELEMETRY_SCHEMA_VERSION = 1;
export const MAX_TELEMETRY_FRAMES = 8;

export const TELEMETRY_ERROR_KINDS = Object.freeze([
  'chunk_load',
  'network',
  'timeout',
  'abort',
  'quota',
  'permission',
  'not_found',
  'undefined_access',
  'cross_origin_script',
  'storage',
  'media',
  'other'
]);

export const TELEMETRY_SOURCES = Object.freeze(['report', 'window.error', 'unhandledrejection']);
const SEVERITIES = new Set(['error', 'warning', 'fatal']);

const KIND_RULES = [
  ['cross_origin_script', /^\s*script error\.?\s*$/i],
  ['chunk_load', /loading chunk|dynamically imported module|import call|mime type|unexpected token|syntaxerror|loading css chunk/i],
  ['quota', /quota|resource[-_ ]exhausted/i],
  ['timeout', /time(?:d)?[ -]?out|deadline[-_ ]exceeded/i],
  ['abort', /abort/i],
  ['network', /failed to fetch|networkerror|network[-_ ]request[-_ ]failed|load failed|net::|offline|unavailable|econn|websocket/i],
  ['permission', /permission|not ?allowed|denied|unauthori[sz]ed|unauthenticated|forbidden|\b40[13]\b/i],
  ['not_found', /not[-_ ]found|\b404\b|no such/i],
  ['undefined_access', /cannot read propert|cannot set propert|is not a function|is not defined|is not iterable|undefined is not|null is not|is undefined|is null/i],
  ['storage', /localstorage|sessionstorage|indexeddb|storage/i],
  ['media', /play\(\)|autoplay|getusermedia|audio|video|media/i]
];

const IDENT_RE = /^[A-Za-z][A-Za-z0-9_.:/-]{0,95}$/;
const RELEASE_RE = /^[A-Za-z0-9][A-Za-z0-9.+_-]{0,63}$/;
const ERROR_NAME_RE = /^[A-Z][A-Za-z0-9_]{0,63}$/;
const FRAME_FN_RE = /^[A-Za-z_$][\w$.<>]{0,63}$/;
const FRAME_FILE_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}\.(?:m?js|html)$/;
const FRAME_RE = /^([A-Za-z_$?][\w$.<>?]{0,63})@([A-Za-z0-9_<][A-Za-z0-9._<>-]{0,99}):(\d{1,7}):(\d{1,7})$/;
const GH_PAGES_BASE_RE = /^\/little-heroes-g(?=\/|$)/i;

const ROUTE_PATHS = Object.freeze(
  ROUTE_MANIFEST.map((r) => r.path).filter((p) => typeof p === 'string' && p.startsWith('/'))
);

function asString(value) {
  return typeof value === 'string' ? value : '';
}

/** Returns `value` if it is a short code identifier (e.g. "firestoreSyncService"), else ''. */
export function safeIdentifier(value, maxLen = 96) {
  const str = asString(value).trim();
  if (!str || str.length > maxLen || !IDENT_RE.test(str)) return '';
  return str;
}

export function safeRelease(value) {
  const str = asString(value).trim();
  return RELEASE_RE.test(str) ? str : 'unknown';
}

/** Error class names only (TypeError, FirebaseError, NotAllowedError, ...). Anything else is "Error". */
export function safeErrorName(value) {
  const str = asString(value).trim();
  if (str === 'UnhandledRejection') return str;
  if (ERROR_NAME_RE.test(str) && /(?:Error|Exception)$/.test(str)) return str;
  return 'Error';
}

export function safeSeverity(value, fatal) {
  if (fatal) return 'fatal';
  const s = asString(value).toLowerCase();
  if (s === 'warn') return 'warning';
  return SEVERITIES.has(s) ? s : 'error';
}

/** Coarse category for an error message. The message text itself is never kept. */
export function classifyErrorMessage(message) {
  const str = asString(message).slice(0, 2000);
  if (!str.trim()) return 'other';
  for (const [kind, re] of KIND_RULES) {
    if (re.test(str)) return kind;
  }
  return 'other';
}

/** Maps any path/URL onto a canonical route path from the manifest, or "/other". Drops query, hash and params. */
export function normalizeTelemetryRoute(value) {
  let str = asString(value).trim();
  if (!str) return '/';
  // Absolute URL: keep only the pathname.
  const abs = str.match(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*(\/[^?#]*)?/i);
  if (abs) str = abs[1] || '/';
  str = str.split(/[?#]/)[0].replace(GH_PAGES_BASE_RE, '') || '/';
  if (!str.startsWith('/')) str = `/${str}`;
  str = str.toLowerCase();
  let end = str.length;
  while (end > 0 && str.charCodeAt(end - 1) === 47) end -= 1;
  str = end > 0 ? str.slice(0, end) : '/';
  if (str === '/' || str === '/index.html') return '/';
  for (const path of ROUTE_PATHS) {
    if (path === '/') continue;
    if (str === path || str.startsWith(`${path}/`)) return path;
  }
  return '/other';
}

function frameFile(location) {
  const loc = asString(location);
  const proto = loc.match(/^([a-z][a-z0-9+.-]*):/i);
  if (proto && !/^https?$/i.test(proto[1])) return '<external>';
  const pathOnly = loc.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, '').split(/[?#]/)[0];
  const base = pathOnly.split('/').pop() || '';
  return FRAME_FILE_RE.test(base) ? base : '<external>';
}

/** Reduces a stack trace to at most 8 `fn@file.js:line:col` frames with no hosts, paths or queries. */
export function parseStackFrames(stack) {
  const lines = asString(stack).slice(0, 8000).split('\n');
  const frames = [];
  for (const rawLine of lines) {
    if (frames.length >= MAX_TELEMETRY_FRAMES) break;
    const line = rawLine.trim();
    // V8: "at fn (url:line:col)" / "at url:line:col"; Firefox/Safari: "fn@url:line:col"
    const m = line.match(/^(?:at\s+(?:(.*?)\s+\()?|(.*?)@)(.*?):(\d{1,7}):(\d{1,7})\)?$/);
    if (!m) continue;
    const fnRaw = (m[1] || m[2] || '').replace(/^async\s+/, '').trim();
    const fn = FRAME_FN_RE.test(fnRaw) ? fnRaw : '?';
    frames.push(`${fn}@${frameFile(m[3])}:${m[4]}:${m[5]}`);
  }
  return frames;
}

/** Re-validates frames that were already reduced on the client. */
export function sanitizeFrames(frames) {
  if (!Array.isArray(frames)) return [];
  const out = [];
  for (const f of frames) {
    if (out.length >= MAX_TELEMETRY_FRAMES) break;
    const str = asString(f);
    const m = str.length <= 200 ? str.match(FRAME_RE) : null;
    if (!m) continue;
    const fn = FRAME_FN_RE.test(m[1]) ? m[1] : '?';
    const file = (m[2] === '<external>' || FRAME_FILE_RE.test(m[2])) ? m[2] : '<external>';
    out.push(`${fn}@${file}:${m[3]}:${m[4]}`);
  }
  return out;
}

/**
 * Builds the allowlisted telemetry record from an untrusted object. Accepts either the
 * already-reduced client shape (kind/frames) or the raw early-boot shape (message/stack),
 * which is reduced here. Unknown keys are ignored. Returns null for non-objects.
 */
export function buildTelemetryRecord(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const fatal = raw.fatal === true || asString(raw.severity).toLowerCase() === 'fatal';
  const kind = TELEMETRY_ERROR_KINDS.includes(raw.kind) ? raw.kind : classifyErrorMessage(raw.message);
  const frames = Array.isArray(raw.frames) ? sanitizeFrames(raw.frames) : parseStackFrames(raw.stack);
  const record = {
    schema: TELEMETRY_SCHEMA_VERSION,
    release: safeRelease(raw.release ?? raw.version),
    route: normalizeTelemetryRoute(raw.route),
    component: safeIdentifier(raw.component ?? raw.service, 64) || 'app',
    severity: safeSeverity(raw.severity, fatal),
    fatal,
    errorName: safeErrorName(raw.errorName ?? raw.name),
    kind,
    source: TELEMETRY_SOURCES.includes(raw.source) ? raw.source : 'report'
  };
  const op = safeIdentifier(raw.op ?? raw.operation);
  if (op) record.op = op;
  const trigger = safeIdentifier(raw.trigger, 32);
  if (trigger) record.trigger = trigger;
  const errorCode = safeIdentifier(raw.errorCode ?? raw.code, 64);
  if (errorCode) record.errorCode = errorCode;
  const httpStatus = Number(raw.httpStatus ?? raw.status);
  if (Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599) record.httpStatus = httpStatus;
  if (frames.length) record.frames = frames;
  return record;
}
