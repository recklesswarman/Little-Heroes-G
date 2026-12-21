// Tablet internet guard: YouTube Restricted Mode + SafeSearch all day, and internet off at
// bedtime, for the kids' tablets only, through the Pi-hole on the family Pi.
// Rules and the schedule live in shared/netGuard.js; the Pi-hole API client in server/piholeClient.js.
//
// On the Pi (Pi-hole installed, /etc/pihole/pihole.toml): this module talks to Pi-hole and checks
//   every minute whether a tablet should go off or come back. Settings are kept in NETGUARD_FILE
//   (default ~/apps/little-heroes-netguard.json). Nothing is changed in Pi-hole until a parent adds
//   a tablet in Parent Portal > Screen Time.
// On App Hosting (and so GitHub Pages / Firebase Hosting, which call it): requests are relayed to
//   the Pi over the same Tailscale Funnel path and token Rex's voice uses (PI_RELAY_URL / _TOKEN).
//
// Every request needs one of the family's household codes (HOUSEHOLD_CODES on the Pi), the
// caller's Firebase ID token, and verified household membership (checked with the Admin SDK on
// App Hosting and again on the Pi). The Pi also needs the family network or the relay token.
// Every action except "bedtime" (including all "status" calls) also needs an unexpired,
// PIN-unlocked parent_sessions/{uid} document.
//   NETGUARD=off          turn the whole feature off on this server
//   NETGUARD_ADMIN_AUTH=1 let that check use Application Default Credentials (App Hosting) without
//                         switching the household reads to the Admin SDK (the Pi's key file is enough)
//   NETGUARD_FILE         where the settings are saved
//   PIHOLE_URL            Pi-hole web address (default http://127.0.0.1); also marks Pi-hole as present
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { promises as dns } from 'node:dns';
import os from 'node:os';
import path from 'node:path';
import { logger as serverLogger, ignoreExpectedError } from './logger.js';
import {
  BEDTIME_GROUP, EXTEND_MINUTES, KIDS_GROUP, MAX_EXTEND_MINUTES, NETGUARD_TAG, REASON_TEXT, SAFE_HOSTS,
  buildRules, desiredState, isRoutineWindow, msUntil, normalizeClient, sanitizeSettings, sanitizeTablets
} from '../shared/netGuard.js';
import { createPiholeClient, getPiholeConfig } from './piholeClient.js';
import { isFamilyNetworkRequest, hasValidRelayToken } from './localAiService.js';
import { getPiRelayConfig } from './piRelayService.js';
import { isKnownHouseholdCode } from './calendarService.js';
import { sendNtfy } from './ntfyService.js';
import { getClientIp, logSecurityEvent, shouldLogSecurityEvent } from './securityLogger.js';
import { getNetGuardAdminAuth, getNetGuardAdminDb } from './adminFirestore.js';
import { tracedFetch } from './tracedFetch.js';

const TICK_MS = 60 * 1000;
const RULES_REFRESH_MS = 6 * 60 * 60 * 1000;
const RELAY_TIMEOUT_MS = 20000;
const PIHOLE_CONCURRENCY = 4;
const PARENT_TOKEN_HEADER = 'x-parent-id-token';
const ACTIONS = new Set(['status', 'save', 'off', 'on', 'extend', 'auto', 'bedtime', 'remove-all']);

export function requiresParentAuth(body) {
  if (!body || typeof body !== 'object') return true;
  if (body.action === 'bedtime') return false;
  return true;
}

export function extractParentIdToken(req, env = process.env) {
  const headers = req?.headers || {};
  const rawHeader = headers[PARENT_TOKEN_HEADER] ?? headers['X-Parent-Id-Token'];
  const fromDedicated = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  if (typeof fromDedicated === 'string' && fromDedicated.trim()) {
    return fromDedicated.trim();
  }
  // Only accept Authorization: Bearer <token> when it is not the Pi relay token
  // (and never on /api/local/netguard, where Authorization carries PI_RELAY_TOKEN).
  const reqPath = String(req?.path || req?.originalUrl || req?.url || '');
  if (reqPath.startsWith('/api/local/netguard') || hasValidRelayToken(req, env)) return '';
  const rawAuth = headers.authorization ?? headers.Authorization;
  const authHeader = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth;
  if (typeof authHeader !== 'string') return '';
  if (authHeader.length < 8 || authHeader.slice(0, 6).toLowerCase() !== 'bearer') return '';
  const sep = authHeader[6];
  if (sep !== ' ' && sep !== '\t') return '';
  return authHeader.slice(7).trim();
}

function parseExpiresAtMs(expiresAt) {
  if (typeof expiresAt?.toMillis === 'function') return expiresAt.toMillis();
  if (typeof expiresAt === 'number') return expiresAt;
  if (typeof expiresAt === 'string' && expiresAt.trim()) return Date.parse(expiresAt);
  return NaN;
}

function logNetGuardRejection(req, statusCode, reason) {
  const ip = getClientIp(req);
  if (!shouldLogSecurityEvent(`netguard|${reason}|${ip}`)) return;
  logSecurityEvent({
    service: 'netguard',
    event: 'netguard_auth_rejected',
    route: req?.originalUrl || req?.url || '/api/netguard',
    method: req?.method || 'POST',
    statusCode,
    ip,
    reason
  });
}

export async function verifyParentAuthorization({
  req,
  householdCode,
  requireParentSession = true,
  env = process.env,
  now = () => Date.now(),
  getAdminAuthImpl = getNetGuardAdminAuth,
  getAdminDbImpl = getNetGuardAdminDb
} = {}) {
  const code = String(householdCode || '').trim().toUpperCase();
  if (!/^[A-Z0-9_-]{4,32}$/.test(code)) {
    logNetGuardRejection(req, 403, 'invalid_household_code');
    return { ok: false, status: 403, data: { configured: false, ok: false, authRequired: false, error: 'Unknown household' } };
  }
  const [adminAuth, adminDb] = await Promise.all([
    Promise.resolve(getAdminAuthImpl(env)).catch(() => null),
    Promise.resolve(getAdminDbImpl(env)).catch(() => null)
  ]);
  if (!adminAuth || !adminDb) {
    logNetGuardRejection(req, 403, 'admin_sdk_unavailable');
    return {
      ok: false,
      status: 403,
      data: {
        configured: false,
        ok: false,
        authRequired: false,
        error: 'Parent verification unavailable: server Admin credentials are not configured'
      }
    };
  }
  const token = extractParentIdToken(req, env);
  if (!token) {
    logNetGuardRejection(req, 401, 'missing_parent_token');
    return {
      ok: false,
      status: 401,
      data: { configured: true, ok: false, authRequired: true, error: 'Parent sign-in required' }
    };
  }
  let decoded;
  try {
    decoded = await adminAuth.verifyIdToken(token);
  } catch {
    logNetGuardRejection(req, 401, 'invalid_parent_token');
    return {
      ok: false,
      status: 401,
      data: { configured: true, ok: false, authRequired: true, error: 'Invalid or expired parent credentials' }
    };
  }
  const uid = String(decoded?.uid || '').trim();
  if (!uid) {
    logNetGuardRejection(req, 401, 'empty_token_uid');
    return {
      ok: false,
      status: 401,
      data: { configured: true, ok: false, authRequired: true, error: 'Invalid parent credentials' }
    };
  }
  try {
    const hRef = adminDb.collection('households').doc(code);
    const memRef = hRef.collection('members').doc(uid);
    const refs = requireParentSession
      ? [hRef, memRef, hRef.collection('parent_sessions').doc(uid)]
      : [hRef, memRef];
    const fieldMask = requireParentSession
      ? ['revokedUids', 'expiresAt']
      : ['revokedUids'];
    const [hSnap, memSnap, sessSnap] = typeof adminDb.getAll === 'function'
      ? await adminDb.getAll(...refs, { fieldMask })
      : await Promise.all(refs.map((ref) => ref.get()));
    const hData = hSnap.exists ? (hSnap.data() || {}) : {};
    const revokedUids = Array.isArray(hData.revokedUids) ? hData.revokedUids : [];
    // A missing household and a non-member get the same answer, so the response does not
    // reveal which household codes exist.
    if (!hSnap.exists || revokedUids.includes(uid) || !memSnap.exists) {
      const reason = !hSnap.exists
        ? 'unknown_household'
        : (revokedUids.includes(uid) ? 'revoked_uid' : 'not_household_member');
      logNetGuardRejection(req, 403, reason);
      return { ok: false, status: 403, data: { configured: true, ok: false, authRequired: true, error: 'Not authorized for this household' } };
    }
    if (!requireParentSession) {
      return { ok: true, uid, token, via: 'household_member' };
    }
    // Every privileged action needs the PIN-unlocked parent session, signed-in parent
    // account or not (a signed-in account alone is not enough).
    if (sessSnap?.exists) {
      const expMs = parseExpiresAtMs(sessSnap.data()?.expiresAt);
      if (Number.isFinite(expMs) && expMs > now()) {
        return { ok: true, uid, token, via: 'parent_session' };
      }
    }
    logNetGuardRejection(req, 403, sessSnap.exists ? 'parent_session_expired' : 'parent_session_required');
    return {
      ok: false,
      status: 403,
      data: {
        configured: true,
        ok: false,
        authRequired: true,
        error: sessSnap?.exists ? 'Parent session expired. Please re-enter your PIN.' : 'Parent session required. Please unlock the Parent Portal.'
      }
    };
  } catch (err) {
    logNetGuardRejection(req, 403, 'parent_verification_error');
    serverLogger.warn('Parent verification lookup failed', { event: 'netguard_parent_auth_error', status: 403, error: String(err?.message || err).slice(0, 300) });
    return {
      ok: false,
      status: 403,
      data: { configured: false, ok: false, authRequired: false, error: 'Parent verification failed' }
    };
  }
}

export function getNetGuardConfig(env = process.env) {
  const off = String(env.NETGUARD || '').toLowerCase() === 'off';
  const hasPihole = Boolean(String(env.PIHOLE_URL || '').trim()) || existsSync('/etc/pihole/pihole.toml');
  return {
    local: !off && hasPihole,
    off,
    file: String(env.NETGUARD_FILE || path.join(os.homedir(), 'apps', 'little-heroes-netguard.json')),
    timeZone: String(env.REPORT_TIME_ZONE || env.CALENDAR_TIME_ZONE || 'America/New_York').trim()
  };
}

function emptyState() {
  return { settings: sanitizeSettings({}), tablets: [], overrides: {}, extendUntil: {}, bedtimeUntil: {}, applied: {}, managed: {}, rulesAt: 0, skipped: [] };
}

function sameGroups(a = [], b = []) {
  const x = [...a].map(Number).sort((m, n) => m - n);
  const y = [...b].map(Number).sort((m, n) => m - n);
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

async function resolveSafe(host, resolver) {
  const [v4, v6] = await Promise.all([
    resolver.resolve4(host).then((a) => a[0] || '').catch(() => ''),
    resolver.resolve6(host).then((a) => a[0] || '').catch(() => '')
  ]);
  return v4 ? { v4, v6 } : null;
}

async function runBounded(items, limit, fn) {
  if (!items.length) return [];
  const results = new Array(items.length);
  const workerCount = Math.min(Math.max(1, limit), items.length);
  let nextIndex = 0;
  let firstError = null;
  async function worker() {
    while (nextIndex < items.length) {
      if (firstError) return;
      const i = nextIndex++;
      try {
        results[i] = await fn(items[i], i);
      } catch (err) {
        if (!firstError) firstError = err;
        return;
      }
    }
  }
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  if (firstError) throw firstError;
  return results;
}

export function createNetGuardService({
  env = process.env,
  fetchImpl = globalThis.fetch,
  pihole = null,
  resolver = dns,
  notify = (kind, data) => sendNtfy(kind, data),
  now = () => Date.now(),
  fileIo = { readFile, writeFile, rename, mkdir },
  getAdminAuthImpl = getNetGuardAdminAuth,
  getAdminDbImpl = getNetGuardAdminDb,
  verifyParent = null,
  logger = null,
  piholeConcurrency = PIHOLE_CONCURRENCY
} = {}) {
  const config = getNetGuardConfig(env);
  const api = pihole || (config.local ? createPiholeClient({ config: getPiholeConfig(env), fetchImpl }) : null);
  const checkParent = verifyParent || ((req, householdCode, options = {}) => verifyParentAuthorization({
    req,
    householdCode,
    requireParentSession: options.requireParentSession !== false,
    env,
    now,
    getAdminAuthImpl,
    getAdminDbImpl
  }));
  let state = null;
  let loadPromise = null;
  let queue = Promise.resolve();
  let activeSessions = 0;
  let lastError = '';
  let safeCache = { at: 0, addrs: {} };
  let timer = null;

  // One mutating change at a time: the minute check and parent write buttons never interleave.
  function serial(fn) {
    const run = queue.then(fn, fn);
    queue = run.catch((err) => ignoreExpectedError('serial queue keeps advancing while caller receives rejection from run', err));
    return run;
  }

  // Reference-counted Pi-hole session: nested operations (e.g. save -> reconcile + status)
  // reuse one session and concurrent lock-free reads cannot be logged out mid-flight.
  async function withSession(fn) {
    if (!api) return fn();
    activeSessions++;
    try {
      return await fn();
    } finally {
      activeSessions--;
      if (activeSessions === 0) {
        await api.logout?.();
      }
    }
  }

  async function load() {
    if (state) return state;
    if (!loadPromise) {
      loadPromise = (async () => {
        try {
          const saved = JSON.parse(await fileIo.readFile(config.file, 'utf8'));
          state = { ...emptyState(), ...saved, settings: sanitizeSettings(saved.settings), tablets: sanitizeTablets(saved.tablets) };
        } catch {
          state = emptyState();
        }
        return state;
      })().finally(() => {
        loadPromise = null;
      });
    }
    return loadPromise;
  }

  async function persist() {
    const tmp = `${config.file}.tmp`;
    await fileIo.mkdir(path.dirname(config.file), { recursive: true });
    await fileIo.writeFile(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
    await fileIo.rename(tmp, config.file);
  }

  async function safeAddresses() {
    if (now() - safeCache.at < RULES_REFRESH_MS && Object.keys(safeCache.addrs).length) return safeCache.addrs;
    const entries = Object.entries(SAFE_HOSTS);
    const resolved = await Promise.all(entries.map(([, host]) => resolveSafe(host, resolver)));
    const addrs = {};
    entries.forEach(([key], i) => {
      const found = resolved[i];
      if (found) addrs[key] = found;
      else if (safeCache.addrs[key]) addrs[key] = safeCache.addrs[key]; // keep the last good answer
    });
    safeCache = { at: now(), addrs };
    return addrs;
  }

  async function groupIds() {
    let groups = await api.groups();
    const required = [
      [KIDS_GROUP, 'Little Heroes: kids\' tablets (YouTube Restricted, SafeSearch)'],
      [BEDTIME_GROUP, 'Little Heroes: tablets in bedtime (internet off, app still works)']
    ];
    const missing = required.filter(([name]) => !groups.some((g) => g.name === name));
    if (missing.length) {
      await Promise.all(missing.map(([name, comment]) => api.addGroup(name, comment)));
      groups = await api.groups();
    }
    const id = (name) => groups.find((g) => g.name === name)?.id;
    return { kids: id(KIDS_GROUP), bedtime: id(BEDTIME_GROUP) };
  }

  async function ensureRules(ids) {
    const [addrs, allDomains] = await Promise.all([safeAddresses(), api.domains()]);
    const { rules, skipped } = buildRules(state.settings, addrs);
    const want = rules.map((r) => ({ ...r, groups: [r.group === KIDS_GROUP ? ids.kids : ids.bedtime] }));
    const have = allDomains.filter((d) => String(d.comment || '').startsWith(`${NETGUARD_TAG}:`));
    const key = (d) => `${d.type}|${d.kind}|${d.domain}`;
    const haveMap = new Map(have.map((d) => [key(d), d]));
    const wantKeys = new Set(want.map(key));
    const toDelete = have.filter((d) => !wantKeys.has(key(d)));
    await runBounded(toDelete, piholeConcurrency, (d) => api.deleteDomain(d));
    const toApply = [];
    for (const d of want) {
      const existing = haveMap.get(key(d));
      if (!existing) toApply.push({ op: 'add', d });
      else if (!sameGroups(existing.groups, d.groups) || existing.enabled === false) toApply.push({ op: 'update', d });
    }
    await runBounded(toApply, piholeConcurrency, ({ op, d }) => (op === 'add' ? api.addDomain(d) : api.updateDomain(d)));
    state.rulesAt = now();
    state.skipped = skipped;
  }

  async function applyClients(ids, { notifyChanges = true } = {}) {
    const t = now();
    const existing = await api.clients();
    const find = (client) => existing.find((c) => String(c.client || '').toUpperCase() === client.toUpperCase());
    const tabletTasks = state.tablets.map((tablet) => {
      const want = desiredState(tablet, state, t, config.timeZone);
      const groups = [0, ids.kids, ...(want.online ? [] : [ids.bedtime])];
      const comment = `${NETGUARD_TAG}: ${tablet.name}`;
      const current = find(tablet.client);
      return { tablet, want, groups, comment, current };
    });
    const tabletResults = await runBounded(tabletTasks, piholeConcurrency, async ({ tablet, want, groups, comment, current }) => {
      if (!current) {
        await api.addClient(tablet.client, comment, groups);
        state.managed[tablet.client] = { created: true };
      } else {
        if (!state.managed[tablet.client]) state.managed[tablet.client] = { created: false, groups: current.groups || [0] };
        if (!sameGroups(current.groups, groups)) await api.updateClient(tablet.client, comment, groups);
      }
      const was = state.applied[tablet.id];
      state.applied[tablet.id] = want.online;
      return was !== undefined && was !== want.online ? { tablet, want } : null;
    });
    const changes = tabletResults.filter(Boolean);
    // Tablets a parent removed: give the device back its old Pi-hole setup.
    const toRemove = Object.entries(state.managed).filter(([client]) => !state.tablets.some((tb) => tb.client === client));
    await runBounded(toRemove, piholeConcurrency, async ([client, info]) => {
      if (info.created) await api.deleteClient(client);
      else if (find(client)) await api.updateClient(client, '', Array.isArray(info.groups) && info.groups.length ? info.groups : [0]);
      delete state.managed[client];
    });
    for (const id of Object.keys(state.applied)) if (!state.tablets.some((tb) => tb.id === id)) delete state.applied[id];
    if (notifyChanges && state.settings.alerts) {
      for (const { tablet, want } of changes) {
        notify(want.online ? 'tablet_internet_on' : 'tablet_internet_off', { kidName: tablet.name, title: REASON_TEXT[want.reason] || '' }).catch?.(() => {});
      }
    }
  }

  function pruneTimers() {
    const t = now();
    for (const bag of [state.overrides, state.extendUntil, state.bedtimeUntil]) {
      for (const [id, v] of Object.entries(bag)) {
        const until = typeof v === 'object' ? v?.until : v;
        if (!(until > t) || !state.tablets.some((tb) => tb.id === id)) delete bag[id];
      }
    }
  }

  async function reconcile({ forceRules = false, notifyChanges = true } = {}) {
    await load();
    pruneTimers();
    if (!api) return;
    const nothingToDo = !state.tablets.length && !Object.keys(state.managed).length;
    if (nothingToDo && !forceRules) return;
    await withSession(async () => {
      try {
        const ids = await groupIds();
        if (forceRules || now() - (state.rulesAt || 0) > RULES_REFRESH_MS) await ensureRules(ids);
        await applyClients(ids, { notifyChanges });
        lastError = '';
      } catch (err) {
        lastError = err?.message || String(err);
        throw err;
      } finally {
        await persist().catch((persistErr) => {
          (logger?.warn ? logger : serverLogger).warn('NetGuard state persist failed', {
            event: 'netguard_persist_failed',
            service: 'netGuardService',
            op: 'persist',
            error: persistErr
          });
        });
      }
    });
  }

  async function removeAll() {
    await load();
    state.tablets = [];
    state.overrides = {};
    state.extendUntil = {};
    state.bedtimeUntil = {};
    if (api) {
      await withSession(async () => {
        const ids = await groupIds().catch(() => null);
        if (ids) await applyClients(ids, { notifyChanges: false });
        const domainsToDelete = (await api.domains()).filter((d) => String(d.comment || '').startsWith(`${NETGUARD_TAG}:`));
        await runBounded(domainsToDelete, piholeConcurrency, (d) => api.deleteDomain(d));
        await runBounded([KIDS_GROUP, BEDTIME_GROUP], piholeConcurrency, (name) => api.deleteGroup(name).catch((deleteErr) => {
          (logger?.warn ? logger : serverLogger).warn('NetGuard Pi-hole group delete failed', {
            event: 'netguard_delete_group_failed',
            service: 'netGuardService',
            op: 'deleteGroup',
            group: name,
            error: deleteErr
          });
        }));
      });
    }
    state.rulesAt = 0;
    await persist();
  }

  function mapDevices(devices) {
    return (devices || [])
      .map((d) => {
        const mac = normalizeClient(d.hwaddr);
        const ips = (d.ips || []).map((x) => ({ ip: String(x.ip || ''), name: String(x.name || '') }));
        const ip = (ips.find((x) => /^\d+\.\d+\.\d+\.\d+$/.test(x.ip)) || ips[0] || {}).ip || '';
        return {
          client: mac || normalizeClient(ip),
          mac,
          ip,
          name: (ips.find((x) => x.name) || {}).name || '',
          vendor: String(d.macVendor || '').slice(0, 40),
          lastQuery: Number(d.lastQuery) || 0
        };
      })
      .filter((d) => d.client)
      .sort((a, b) => b.lastQuery - a.lastQuery)
      .slice(0, 30);
  }

  async function status({ includeDevices = false } = {}) {
    await load();
    const t = now();
    let devices = [];
    let piholeOk = Boolean(api);
    if (api && includeDevices) {
      try {
        devices = mapDevices(await withSession(() => api.devices()));
      } catch (err) {
        piholeOk = false;
        lastError = err?.message || String(err);
      }
    }
    const seen = new Map(devices.flatMap((d) => [[d.mac, d], [d.ip, d]]).filter(([k]) => k));
    return {
      configured: true,
      piholeOk: piholeOk && !lastError,
      error: lastError,
      now: t,
      timeZone: config.timeZone,
      settings: state.settings,
      skipped: state.skipped || [],
      tablets: state.tablets.map((tablet) => {
        const want = desiredState(tablet, state, t, config.timeZone);
        const dev = seen.get(tablet.client);
        return { ...tablet, online: want.online, reason: want.reason, until: want.until, lastQuery: dev ? dev.lastQuery : null };
      }),
      devices: includeDevices ? devices : undefined
    };
  }

  async function act(body) {
    await load();
    const t = now();
    const tablet = state.tablets.find((tb) => tb.id === String(body.tabletId || ''));
    if (body.action === 'save') {
      return withSession(async () => {
        state.settings = sanitizeSettings(body.settings);
        state.tablets = sanitizeTablets(body.tablets);
        await reconcile({ forceRules: true, notifyChanges: false });
        return { status: 200, data: { ok: true, ...(await status({ includeDevices: true })) } };
      });
    }
    switch (body.action) {
      case 'off':
      case 'on':
        if (!tablet) return { status: 404, data: { error: 'Unknown tablet' } };
        state.overrides[tablet.id] = { mode: body.action, until: t + msUntil(body.action === 'off' ? tablet.onAt : (tablet.offAt || tablet.onAt), t, config.timeZone) };
        delete state.extendUntil[tablet.id];
        await reconcile();
        break;
      case 'extend': {
        if (!tablet) return { status: 404, data: { error: 'Unknown tablet' } };
        delete state.overrides[tablet.id];
        const from = Math.max(t, state.extendUntil[tablet.id] || 0);
        state.extendUntil[tablet.id] = Math.min(from + EXTEND_MINUTES * 60000, t + MAX_EXTEND_MINUTES * 60000);
        await reconcile();
        break;
      }
      case 'auto':
        if (!tablet) return { status: 404, data: { error: 'Unknown tablet' } };
        delete state.overrides[tablet.id];
        delete state.extendUntil[tablet.id];
        await reconcile();
        break;
      case 'bedtime': {
        // The kid opened the Bedtime Sanctuary. Only counts in the evening (see isRoutineWindow).
        const heroId = String(body.heroId || '');
        const started = [];
        for (const tb of state.tablets.filter((x) => x.heroId && x.heroId === heroId && x.bedtime)) {
          if (!isRoutineWindow(tb, t, config.timeZone) || state.extendUntil[tb.id] > t) continue;
          state.bedtimeUntil[tb.id] = t + msUntil(tb.onAt, t, config.timeZone);
          started.push(tb.id);
        }
        if (started.length) await reconcile();
        return { status: 200, data: { ok: true, started } };
      }
      case 'remove-all':
        await removeAll();
        break;
      default:
        break;
    }
    return { status: 200, data: { ok: true, ...(await status({ includeDevices: false })) } };
  }

  async function relayToPi(body, parentToken = '') {
    const cfg = getPiRelayConfig(env);
    if (!cfg) return null;
    try {
      const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.token}` };
      if (parentToken) headers['X-Parent-Id-Token'] = parentToken;
      const res = await tracedFetch(
        `${cfg.url}/netguard`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(body)
        },
        {
          fetchImpl,
          timeoutMs: RELAY_TIMEOUT_MS,
          target: 'pi-netguard-relay',
          env,
          logger
        }
      );
      const data = await res.json().catch(() => null);
      return {
        status: res.ok ? 200 : (res.status === 401 || res.status === 403 || res.status === 404 ? res.status : 502),
        data: data || { configured: false, error: 'The family Pi did not answer' }
      };
    } catch {
      return { status: 502, data: { configured: false, error: 'The family Pi did not answer' } };
    }
  }

  /** POST /api/netguard (any host) and /api/local/netguard (the Pi end of the relay). */
  async function handleRequest(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    const raw = req.body && typeof req.body === 'object' ? req.body : {};
    const action = ACTIONS.has(raw.action) ? raw.action : 'status';
    const body = {
      householdCode: String(raw.householdCode || ''),
      action,
      tabletId: raw.tabletId,
      heroId: raw.heroId,
      includeDevices: raw.includeDevices === true,
      settings: raw.settings,
      tablets: raw.tablets
    };
    if (config.off) return res.json({ configured: false });
    const requireParentSession = requiresParentAuth(body);
    if (!config.local) {
      if (!getPiRelayConfig(env)) return res.json({ configured: false });
      const authCheck = await checkParent(req, body.householdCode, { requireParentSession });
      if (!authCheck.ok) return res.status(authCheck.status).json(authCheck.data);
      const parentToken = authCheck.token || extractParentIdToken(req, env);
      const relayed = await relayToPi(body, parentToken);
      if (relayed) return res.status(relayed.status).json(relayed.data);
      return res.json({ configured: false });
    }
    if (!(isFamilyNetworkRequest(req) || hasValidRelayToken(req, env))) {
      logNetGuardRejection(req, 403, 'off_family_network');
      return res.status(403).json({ configured: false, error: 'Tablet internet controls only work on the family network' });
    }
    if (!isKnownHouseholdCode(body.householdCode, env)) {
      logNetGuardRejection(req, 403, 'unknown_household');
      return res.status(403).json({ configured: false, error: 'Unknown household' });
    }
    const authCheck = await checkParent(req, body.householdCode, { requireParentSession });
    if (!authCheck.ok) return res.status(authCheck.status).json(authCheck.data);
    try {
      if (action === 'status') return res.json(await status({ includeDevices: body.includeDevices }));
      const out = await serial(() => act(body));
      return res.status(out.status).json(out.data);
    } catch (err) {
      (logger?.warn ? logger : serverLogger).warn('Tablet internet (Pi-hole) change failed', { event: 'netguard_change_error', status: 502, error: String(err?.message || err).slice(0, 300) });
      const data = await status().catch(() => ({ configured: true }));
      return res.status(502).json({ ...data, ok: false, piholeOk: false, error: err?.message || 'Pi-hole change failed' });
    }
  }

  function start() {
    if (!config.local || timer) return;
    const tick = () => serial(() => reconcile()).catch((err) => (logger?.warn ? logger : serverLogger).warn('Tablet internet check failed', { event: 'netguard_reconcile_error', error: String(err?.message || err).slice(0, 300) }));
    timer = setInterval(tick, TICK_MS);
    timer.unref?.();
    setTimeout(tick, 5000).unref?.();
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  return { config, handleRequest, reconcile: (o) => serial(() => reconcile(o)), act: (b) => serial(() => act(b)), status, start, stop, _state: () => state };
}

export const netGuardService = createNetGuardService();
