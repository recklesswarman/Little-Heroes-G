// Reads a household's synced document from Firestore for the Pi's weekly report, the fridge
// display, the calendar prep job and the meal planner.
//
// With Google credentials (server/adminFirestore.js) it reads and writes with the Admin SDK,
// which keeps working once `strictMemberReads` locks the household to members. Without them
// it uses the public REST API, the same read any family device makes with the household code.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { getAdminDb } from './adminFirestore.js';
import { logger, ignoreExpectedError } from './logger.js';
import { dayKey, DEFAULT_TIME_ZONE } from '../shared/familyInsights.js';
import { tracedFetch } from './tracedFetch.js';

export const ALL_SUBCOLLECTIONS = ['tasks', 'habits', 'bedtime_stories', 'task_logs'];
const SUBCOLLECTION_STATE_KEYS = {
  tasks: 'taskForest',
  habits: 'habitIslands',
  bedtime_stories: 'bedtimeStoryLibrary',
  task_logs: 'taskCompletionLogs'
};
const FIELD_PATH_RE = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/;

/** Normalize and deduplicate an optional Firestore fieldMask into valid dotted field paths. */
export function normalizeFieldMask(fieldMask) {
  if (fieldMask === undefined || fieldMask === null) return [];
  if (!Array.isArray(fieldMask)) throw new Error('Invalid fieldMask: expected an array of field paths');
  const seen = new Set();
  const out = [];
  for (const raw of fieldMask) {
    if (typeof raw !== 'string') throw new Error(`Invalid fieldMask path "${raw}"`);
    const trimmed = raw.trim();
    if (!trimmed || !FIELD_PATH_RE.test(trimmed)) {
      throw new Error(`Invalid fieldMask path "${raw}"`);
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

function effectiveFieldMaskFor(fieldMask, includeWalletSummary) {
  const normalized = normalizeFieldMask(fieldMask);
  if (normalized.length > 0 && includeWalletSummary && !normalized.includes('ledgerMode')) {
    normalized.push('ledgerMode');
  }
  return normalized;
}

function fieldMaskRequestsHeroes(effectiveFieldMask) {
  if (!effectiveFieldMask.length) return true;
  return effectiveFieldMask.some((p) => (
    p === 'heroes' ||
    p === 'heroesMap' ||
    p === 'stateSnapshot' ||
    p === 'stateSnapshot.heroes' ||
    p === 'stateSnapshot.heroesMap' ||
    p.startsWith('heroes.') ||
    p.startsWith('heroesMap.') ||
    p.startsWith('stateSnapshot.heroes.') ||
    p.startsWith('stateSnapshot.heroesMap.')
  ));
}

/** Normalize a taskLogsSince cutoff (ISO string, epoch ms, or Date) to a UTC ISO-8601 string. */
export function normalizeTaskLogsSince(value) {
  if (value === undefined || value === null || value === '') return null;
  let ms;
  if (typeof value === 'number') {
    ms = value;
  } else if (value instanceof Date) {
    ms = value.getTime();
  } else if (typeof value === 'string') {
    ms = Date.parse(value);
  } else {
    ms = NaN;
  }
  if (!Number.isFinite(ms)) throw new Error(`Invalid taskLogsSince "${value}"`);
  return new Date(ms).toISOString();
}

/** UTC epoch milliseconds for local midnight (00:00:00) of the day containing `ms` in `timeZone`. */
export function startOfLocalDayMs(ms, timeZone = DEFAULT_TIME_ZONE) {
  const today = dayKey(ms, timeZone);
  const utcMidnight = Date.parse(`${today}T00:00:00.000Z`);
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(new Date(utcMidnight));
    const get = (t) => parts.find((p) => p.type === t)?.value;
    const asUtc = Date.parse(`${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}.000Z`);
    if (Number.isFinite(asUtc)) {
      return utcMidnight - (asUtc - utcMidnight);
    }
  } catch (err) {
    logger.warn('Failed to resolve timezone offset; falling back to UTC midnight', {
      event: 'household_reader_tz_fallback',
      service: 'householdReader',
      op: 'dayStartMs',
      error: err
    });
  }
  return utcMidnight;
}

const here = path.dirname(fileURLToPath(import.meta.url));

export function readFirebaseConfig(env = process.env) {
  let file = {};
  try {
    file = JSON.parse(readFileSync(path.join(here, '../firebase-applet-config.json'), 'utf8'));
  } catch (err) {
    logger.warn('Failed to read firebase-applet-config.json; using env/defaults', {
      event: 'household_reader_config_fallback',
      service: 'householdReader',
      op: 'readFirebaseConfig',
      error: err
    });
  }
  return {
    projectId: env.VITE_FIREBASE_PROJECT_ID || file.projectId || 'little-heroes-quest-8842',
    apiKey: env.VITE_FIREBASE_API_KEY || file.apiKey || '',
    databaseId: file.firestoreDatabaseId || '(default)'
  };
}

/** Firestore REST Value -> plain JSON. */
export function decodeValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(decodeValue);
  if ('mapValue' in v) return decodeFields(v.mapValue.fields || {});
  if ('referenceValue' in v) return v.referenceValue;
  if ('geoPointValue' in v) return v.geoPointValue;
  return null;
}

export function decodeFields(fields = {}) {
  const out = {};
  for (const [k, v] of Object.entries(fields)) out[k] = decodeValue(v);
  return out;
}

/** The household document's fields in store shape (top-level fields win over stateSnapshot). */
export function householdStateFromDoc(doc) {
  return householdStateFromData(decodeFields(doc?.fields || {}));
}

/** Same as householdStateFromDoc, for already-decoded document data (the Admin SDK's). */
export function householdStateFromData(data = {}) {
  const snap = data.stateSnapshot && typeof data.stateSnapshot === 'object' ? data.stateSnapshot : {};
  const state = { ...snap };
  for (const [k, v] of Object.entries(data)) {
    if (k === 'stateSnapshot') continue;
    if (Array.isArray(v) && v.length === 0 && Array.isArray(snap[k]) && snap[k].length) continue;
    state[k] = v;
  }
  // Devices now keep the kids only in heroesMap; give readers the list they expect.
  if ((!Array.isArray(state.heroes) || state.heroes.length === 0) && state.heroesMap && typeof state.heroesMap === 'object') {
    state.heroes = Object.values(state.heroesMap).filter((h) => h && h.id);
  }
  return state;
}

export function mergeWalletSummaryIntoState(state, summaryData) {
  if (!state || !summaryData || !summaryData.heroes || typeof summaryData.heroes !== 'object') {
    return state;
  }
  const summaryHeroes = summaryData.heroes;
  const existingHeroes = Array.isArray(state.heroes) ? state.heroes : [];
  const byId = new Map(existingHeroes.filter((h) => h && h.id).map((h) => [h.id, { ...h }]));

  for (const [heroId, w] of Object.entries(summaryHeroes)) {
    if (!w || typeof w !== 'object') continue;
    const prev = byId.get(heroId) || { id: heroId, name: heroId };
    byId.set(heroId, {
      ...prev,
      points: Number(w.points ?? prev.points ?? 0),
      coins: Number(w.coins ?? prev.coins ?? 0),
      tokens: Number(w.coins ?? prev.coins ?? 0),
      xp: Number(w.xp ?? prev.xp ?? 0),
      level: Number(w.level ?? prev.level ?? 1),
      sparks: Number(w.sparks ?? prev.sparks ?? 0),
      evolutionSparks: Number(w.sparks ?? prev.sparks ?? 0),
      petSparkMap: w.petSparks && typeof w.petSparks === 'object' ? { ...w.petSparks } : (prev.petSparkMap || {})
    });
  }

  const mergedHeroes = Array.from(byId.values());
  const heroesMap = { ...(state.heroesMap || {}) };
  for (const h of mergedHeroes) {
    heroesMap[h.id] = h;
  }
  return {
    ...state,
    heroes: mergedHeroes,
    heroesMap
  };
}

/**
 * The Admin Firestore to use for this call: the one passed in, none when the caller passed
 * its own stand-in fetch (tests), else this process's (or null without credentials).
 */
async function pickAdminDb(opts) {
  if (opts.adminDb !== undefined) return opts.adminDb;
  if (opts.fetchImpl && opts.fetchImpl !== globalThis.fetch) return null;
  return getAdminDb(opts.env || process.env);
}

export async function fetchHousehold(code, opts = {}) {
  const adminDb = await pickAdminDb(opts);
  if (adminDb) return fetchHouseholdWithAdmin(adminDb, code, opts);
  return fetchHouseholdRest(code, opts);
}

async function fetchHouseholdRest(code, { config = readFirebaseConfig(), fetchImpl = globalThis.fetch, includeWalletSummary = true, fieldMask } = {}) {
  const clean = String(code).trim().toUpperCase();
  if (!/^[A-Z0-9_-]{4,32}$/.test(clean)) throw new Error(`Invalid household code "${code}"`);
  const effectiveFieldMask = effectiveFieldMaskFor(fieldMask, includeWalletSummary !== false);
  const base = `https://firestore.googleapis.com/v1/projects/${config.projectId}/databases/${encodeURIComponent(config.databaseId)}/documents/households/${clean}`;
  const keyQ = config.apiKey ? `?key=${config.apiKey}` : '';
  const rootParams = [];
  if (config.apiKey) rootParams.push(`key=${config.apiKey}`);
  for (const fieldPath of effectiveFieldMask) {
    rootParams.push(`mask.fieldPaths=${encodeURIComponent(fieldPath)}`);
  }
  const rootQ = rootParams.length ? `?${rootParams.join('&')}` : '';
  const shouldFetchWallet = includeWalletSummary !== false;
  const rootPromise = tracedFetch(`${base}${rootQ}`, {}, { fetchImpl, timeoutMs: 15000, target: 'firestore:household-read', logErrorBody: false });
  const walletPromise = shouldFetchWallet
    ? tracedFetch(`${base}/public/walletSummary${keyQ}`, {}, { fetchImpl, timeoutMs: 10000, target: 'firestore:household-wallet-summary', logErrorBody: false })
        .then(
          (sumRes) => ({ res: sumRes, error: null }),
          (err) => ({ res: null, error: err })
        )
    : Promise.resolve(null);

  const [res, walletOutcome] = await Promise.all([rootPromise, walletPromise]);
  if (!res.ok) throw new Error(`Firestore returned ${res.status} for household ${clean}`);
  const state = householdStateFromDoc(await res.json());

  // Phase 4: In authoritative mode, read balances from public/walletSummary (falls back to legacy fields if absent)
  if (shouldFetchWallet && state.ledgerMode === 'authoritative' && walletOutcome) {
    if (walletOutcome.error) {
      logger.warn('Failed to fetch authoritative walletSummary; falling back to household doc fields', {
        event: 'household_reader_wallet_summary_failed',
        service: 'householdReader',
        op: 'fetchWalletSummary',
        error: walletOutcome.error
      });
    } else if (walletOutcome.res?.ok) {
      try {
        const summaryData = decodeFields((await walletOutcome.res.json())?.fields || {});
        return mergeWalletSummaryIntoState(state, summaryData);
      } catch (err) {
        logger.warn('Failed to fetch authoritative walletSummary; falling back to household doc fields', {
          event: 'household_reader_wallet_summary_failed',
          service: 'householdReader',
          op: 'fetchWalletSummary',
          error: err
        });
      }
    }
  }
  return state;
}


/** Household codes from HOUSEHOLD_CODES (or HOUSEHOLD_CODE), upper-cased. */
export function householdCodesFromEnv(env = process.env) {
  return String(env.HOUSEHOLD_CODES || env.HOUSEHOLD_CODE || '')
    .split(',')
    .map((c) => c.trim().toUpperCase())
    .filter((c) => /^[A-Z0-9_-]{4,32}$/.test(c));
}

/** Plain JSON -> Firestore REST Value (the reverse of decodeValue). */
export function encodeValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(encodeValue) } };
  if (typeof v === 'object') return { mapValue: { fields: encodeFields(v) } };
  return { nullValue: null };
}

export function encodeFields(obj = {}) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) if (v !== undefined) out[k] = encodeValue(v);
  return out;
}

function householdDocUrl(code, config) {
  const clean = String(code).trim().toUpperCase();
  if (!/^[A-Z0-9_-]{4,32}$/.test(clean)) throw new Error(`Invalid household code "${code}"`);
  return `https://firestore.googleapis.com/v1/projects/${config.projectId}/databases/${encodeURIComponent(config.databaseId)}/documents/households/${clean}`;
}

/**
 * Read-modify-write one field path of the household document, safely against other writers:
 * the write only lands if the document hasn't changed since it was read (Firestore's
 * currentDocument.updateTime precondition), else it re-reads and tries again.
 *
 * @param fieldPath  e.g. 'stateSnapshot.mealPlan' (each segment a plain identifier)
 * @param update     (currentValue, state) => newValue
 * @param extra      other top-level fields to set in the same write (e.g. lastWriterSessionId)
 */
export async function updateHouseholdField(code, fieldPath, update, opts = {}) {
  const adminDb = await pickAdminDb(opts);
  if (adminDb) return updateHouseholdFieldWithAdmin(adminDb, code, fieldPath, update, { extra: opts.extra || {} });
  return updateHouseholdFieldRest(code, fieldPath, update, opts);
}

async function updateHouseholdFieldRest(code, fieldPath, update, { extra = {}, config = readFirebaseConfig(), fetchImpl = globalThis.fetch, attempts = 4 } = {}) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(fieldPath)) throw new Error('Invalid field path');
  const base = householdDocUrl(code, config);
  const key = config.apiKey ? `key=${encodeURIComponent(config.apiKey)}` : '';
  for (let i = 0; i < attempts; i++) {
    const res = await tracedFetch(`${base}${key ? `?${key}` : ''}`, {}, { fetchImpl, timeoutMs: 15000, target: 'firestore:household-read', logErrorBody: false });
    if (!res.ok) throw new Error(`Firestore returned ${res.status} reading the household`);
    const doc = await res.json();
    const state = householdStateFromDoc(doc);
    const raw = decodeFields(doc.fields || {});
    const current = fieldPath.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), raw);
    const next = await update(current, state);
    // Build the nested document for the field path.
    const segs = fieldPath.split('.');
    const nested = segs.reduceRight((inner, seg) => ({ [seg]: inner }), next);
    const body = { fields: encodeFields({ ...nested, ...extra }) };
    const mask = [fieldPath, ...Object.keys(extra)].map((p) => `updateMask.fieldPaths=${encodeURIComponent(p)}`).join('&');
    const pre = doc.updateTime ? `&currentDocument.updateTime=${encodeURIComponent(doc.updateTime)}` : '';
    const put = await tracedFetch(`${base}?${mask}${pre}${key ? `&${key}` : ''}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }, { fetchImpl, timeoutMs: 15000, target: 'firestore:household-update', logErrorBody: false });
    if (put.ok) return next;
    // 400 FAILED_PRECONDITION / 409 ABORTED: someone else wrote first. Read again.
    if (put.status === 400 || put.status === 409) {
      const text = await put.text().catch(() => '');
      if (/FAILED_PRECONDITION|ABORTED|precondition/i.test(text) || put.status === 409) continue;
      throw new Error(`Firestore rejected the update (${put.status})`);
    }
    throw new Error(`Firestore returned ${put.status} writing the household`);
  }
  throw new Error('The household kept changing; try again');
}

/** Admin SDK values -> the plain JSON the REST reader returns (Timestamps become ISO strings). */
export function plainFirestoreData(v) {
  if (v === null || v === undefined) return v ?? null;
  if (Array.isArray(v)) return v.map(plainFirestoreData);
  if (typeof v === 'object') {
    if (typeof v.toDate === 'function') return v.toDate().toISOString();
    if (typeof v.latitude === 'number' && typeof v.longitude === 'number' && Object.keys(v).length <= 2) return { latitude: v.latitude, longitude: v.longitude };
    if (typeof v.path === 'string' && typeof v.firestore === 'object') return v.path;
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = plainFirestoreData(val);
    return out;
  }
  return v;
}

/**
 * Phase 5: Admin SDK household reader for Pi/server services. Returns the same shape as the
 * REST reader: the household in store shape, with the wallet summary's balances when the
 * household is on the ledger, and the split subcollections once they hold the data.
 */
export async function fetchHouseholdWithAdmin(adminDb, code, opts = {}) {
  const clean = String(code || '').trim().toUpperCase();
  if (!/^[A-Z0-9_-]{4,32}$/.test(clean)) throw new Error(`Invalid household code "${code}"`);
  const includeWalletSummary = opts.includeWalletSummary !== false;
  const requestedSubcollections = Array.isArray(opts.subcollections)
    ? [...new Set(opts.subcollections.filter((name) => Object.prototype.hasOwnProperty.call(SUBCOLLECTION_STATE_KEYS, name)))]
    : ALL_SUBCOLLECTIONS;
  const cutoffIso = normalizeTaskLogsSince(opts.taskLogsSince);
  const effectiveFieldMask = effectiveFieldMaskFor(opts.fieldMask, includeWalletSummary);

  const hRef = adminDb.collection('households').doc(clean);
  const rootPromise = effectiveFieldMask.length > 0 && typeof adminDb.getAll === 'function'
    ? adminDb.getAll(hRef, { fieldMask: effectiveFieldMask }).then(([snap]) => snap)
    : hRef.get();

  // Launch deterministic reads (public/walletSummary, heroes, and requested subcollections)
  // in Wave 1 alongside the root document so authoritative reads complete in a single RTT.
  const walletPromise = includeWalletSummary
    ? hRef.collection('public').doc('walletSummary').get()
    : null;
  if (walletPromise) {
    walletPromise.catch((err) => ignoreExpectedError('walletSummary read rejection ignored if root household read fails, is missing, or is in legacy mode', err));
  }

  const heroesRequested = fieldMaskRequestsHeroes(effectiveFieldMask);
  const shouldPrefetchHeroes = heroesRequested && (
    includeWalletSummary ||
    effectiveFieldMask.length > 0 ||
    requestedSubcollections.length > 0
  );
  const heroesPromise = shouldPrefetchHeroes ? hRef.collection('heroes').get() : null;
  if (heroesPromise) {
    heroesPromise.catch((err) => ignoreExpectedError('heroes subcollection read rejection ignored if root household read fails or hero profiles are not needed', err));
  }

  const subPromises = requestedSubcollections.map((name) => {
    const col = hRef.collection(name);
    if (name === 'task_logs' && cutoffIso) {
      return col.where('completedAt', '>=', cutoffIso).get();
    }
    return col.get();
  });
  for (const p of subPromises) {
    p.catch((err) => ignoreExpectedError('subcollection read rejection ignored if root household read fails or is missing', err));
  }

  const hSnap = await rootPromise;
  if (!hSnap || !hSnap.exists) throw new Error(`Household ${clean} not found`);

  let state = householdStateFromData(plainFirestoreData(hSnap.data() || {}));

  // Balances come from public/walletSummary only once the ledger owns them. A household back
  // in legacy mode can still have an old summary from an earlier cutover.
  const needsWalletSummary = includeWalletSummary && state.ledgerMode === 'authoritative';
  const activeWalletPromise = needsWalletSummary
    ? walletPromise.catch((err) => {
        logger.warn('Failed to fetch authoritative walletSummary; falling back to household doc fields', {
          event: 'household_reader_wallet_summary_failed',
          service: 'householdReader',
          op: 'fetchWalletSummary',
          error: err
        });
        return null;
      })
    : Promise.resolve(null);

  // A household created straight onto the ledger never has the kids on its document (devices
  // can't write them there in ledger mode); their names and avatars live in heroes/{heroId}.
  const needsHeroProfiles = heroesRequested &&
    state.ledgerMode === 'authoritative' &&
    !(Array.isArray(state.heroes) && state.heroes.length > 0);
  const activeHeroesPromise = needsHeroProfiles
    ? (heroesPromise || hRef.collection('heroes').get())
    : Promise.resolve(null);

  const [sumSnap, heroesSnap, ...subSnaps] = await Promise.all([activeWalletPromise, activeHeroesPromise, ...subPromises]);
  if (heroesSnap && !heroesSnap.empty) {
    state.heroes = heroesSnap.docs
      .map((d) => {
        const h = { id: d.id, ...plainFirestoreData(d.data() || {}) };
        if (h.title === undefined && typeof h.role === 'string') h.title = h.role;
        return h;
      })
      .filter((h) => h && h.id && h.deleted !== true);
    state.heroesMap = Object.fromEntries(state.heroes.map((h) => [h.id, h]));
  }
  if (sumSnap && sumSnap.exists) {
    state = mergeWalletSummaryIntoState(state, plainFirestoreData(sumSnap.data() || {}));
  }

  // Split Phase 5 non-currency subcollections, when they hold data
  const rows = (snap) => snap.docs.map((d) => ({ id: d.id, ...plainFirestoreData(d.data()) }));
  for (let i = 0; i < requestedSubcollections.length; i++) {
    const name = requestedSubcollections[i];
    const snap = subSnaps[i];
    if (!snap.empty) {
      state[SUBCOLLECTION_STATE_KEYS[name]] = rows(snap);
    }
  }

  return state;
}

/**
 * Phase 5: Transactional Admin SDK field update (the meal planner's write). `update` gets the
 * field's current value and the household in store shape, like the REST version.
 */
export async function updateHouseholdFieldWithAdmin(adminDb, code, fieldPath, update, { extra = {} } = {}) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(fieldPath)) throw new Error('Invalid field path');
  const clean = String(code || '').trim().toUpperCase();
  if (!/^[A-Z0-9_-]{4,32}$/.test(clean)) throw new Error(`Invalid household code "${code}"`);
  const hRef = adminDb.collection('households').doc(clean);

  return adminDb.runTransaction(async (tx) => {
    const hSnap = await tx.get(hRef);
    if (!hSnap.exists) throw new Error(`Household ${clean} not found`);
    const raw = plainFirestoreData(hSnap.data() || {});
    const current = fieldPath.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), raw);
    const next = await update(current, householdStateFromData(raw));
    tx.update(hRef, { [fieldPath]: next, ...extra });
    return next;
  });
}
