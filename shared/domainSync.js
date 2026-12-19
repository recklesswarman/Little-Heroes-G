/**
 * shared/domainSync.js
 *
 * Phase 5: the pure part of the subcollection sync for chores, habits, task logs and bedtime
 * stories, shared by the app (src/services/domainSyncService.js) and the migration script
 * (scripts/ledger/split_domains.mjs). No Firebase imports.
 */

export const DOMAIN_SYNC_MODE_FIELD = 'domainSyncMode';
export const DOMAIN_SYNC_MODE_SPLIT = 'subcollections';

/** Subcollection -> store state key. */
export const DOMAIN_STATE_KEYS = Object.freeze({
  tasks: 'taskForest',
  habits: 'habitIslands',
  task_logs: 'taskCompletionLogs',
  bedtime_stories: 'bedtimeStoryLibrary'
});
export const DOMAIN_SUBCOLLECTIONS = Object.freeze(Object.keys(DOMAIN_STATE_KEYS));
export const DOMAIN_STATE_KEY_SET = new Set(Object.values(DOMAIN_STATE_KEYS));

// Kept for older imports: every subcollection the rules allow, Studio items included.
export const NON_CURRENCY_SUBCOLLECTIONS = Object.freeze([...DOMAIN_SUBCOLLECTIONS, 'studio_items']);

// Lists kept in order on the device (the order chores and habits show in). Logs are sorted
// by time instead; logs and bedtime stories are bounded windows and are never deleted from
// the cloud by a device trimming its local copy.
export const ORDERED_DOMAINS = new Set(['tasks', 'habits', 'bedtime_stories']);
export const LOG_LIMIT = 300;
export const STORY_LIMIT = 25;
// Firestore's per-document limit is 1 MiB; leave room for field names and metadata.
const MAX_DOC_BYTES = 900_000;

export const SORT_FIELD = '_sortIndex';
export const STAMP_FIELD = '_domainUpdatedAt';

/** True when a household document says its lists live in subcollections. */
export function isSplitHousehold(householdData) {
  return Boolean(householdData) && householdData[DOMAIN_SYNC_MODE_FIELD] === DOMAIN_SYNC_MODE_SPLIT;
}

/** JSON with sorted keys, so the same item always compares equal whatever its key order. */
export function stableStringify(value) {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => (v === undefined ? 'null' : stableStringify(v))).join(',')}]`;
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

/** A remote item without the fields this service adds. */
export function stripDomainMeta(data) {
  if (!data || typeof data !== 'object') return data;
  const rest = { ...data };
  delete rest[SORT_FIELD];
  delete rest[STAMP_FIELD];
  return rest;
}

export function itemId(item) {
  return item && typeof item === 'object' && item.id !== undefined && item.id !== null && String(item.id) !== ''
    ? String(item.id)
    : null;
}

/** Firestore-safe copy: no undefined, no NaN, no nested arrays (stored as JSON text). */
export function firestoreSafe(val, inArray = false) {
  if (val === undefined) return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (val === null || typeof val !== 'object') return val;
  if (val instanceof Date) return val.toISOString();
  if (Array.isArray(val)) return inArray ? JSON.stringify(val) : val.map((v) => firestoreSafe(v, true));
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    if (!k || v === undefined) continue;
    out[k] = firestoreSafe(v, false);
  }
  return out;
}

const isInlineImage = (v) => typeof v === 'string' && v.startsWith('data:');

/**
 * A saved story without its inline (base64) pictures. Covers every shape a story is saved
 * in: `coverImage`, `pages[].image` (picture books) and `acts[].imageUrl` / `imageUrlB`
 * (generated bedtime stories, about 450 KB per picture). Text and non-inline URLs stay.
 */
export function stripStoryImages(story) {
  if (!story || typeof story !== 'object') return story;
  const copy = { ...story };
  if (isInlineImage(copy.coverImage)) delete copy.coverImage;
  const dropFrom = (list, keys) => list.map((item) => {
    if (!item || typeof item !== 'object') return item;
    if (!keys.some((k) => isInlineImage(item[k]))) return item;
    const rest = { ...item };
    for (const k of keys) if (isInlineImage(rest[k])) delete rest[k];
    return rest;
  });
  if (Array.isArray(copy.pages)) copy.pages = dropFrom(copy.pages, ['image']);
  if (Array.isArray(copy.acts)) copy.acts = dropFrom(copy.acts, ['imageUrl', 'imageUrlB', 'image']);
  return copy;
}

/**
 * Drops the inline pictures from the copy of the story library each hero carries
 * (`heroes[]`, `heroesMap{}`, `selectedHero`) in a household payload. Mutates `payload`.
 */
export function stripHeroStoryImages(payload) {
  if (!payload || typeof payload !== 'object') return payload;
  const fixHero = (h) => {
    if (!h || typeof h !== 'object' || !Array.isArray(h.bedtimeStoryLibrary)) return h;
    return { ...h, bedtimeStoryLibrary: h.bedtimeStoryLibrary.map(stripStoryImages) };
  };
  if (Array.isArray(payload.heroes)) payload.heroes = payload.heroes.map(fixHero);
  if (payload.heroesMap && typeof payload.heroesMap === 'object') {
    for (const k of Object.keys(payload.heroesMap)) payload.heroesMap[k] = fixHero(payload.heroesMap[k]);
  }
  if (payload.selectedHero) payload.selectedHero = fixHero(payload.selectedHero);
  return payload;
}

function inlineStoryImageLength(story) {
  let total = 0;
  if (isInlineImage(story.coverImage)) total += story.coverImage.length;
  if (Array.isArray(story.pages)) {
    for (const p of story.pages) {
      if (p && typeof p === 'object' && isInlineImage(p.image)) total += p.image.length;
    }
  }
  if (Array.isArray(story.acts)) {
    for (const a of story.acts) {
      if (!a || typeof a !== 'object') continue;
      if (isInlineImage(a.imageUrl)) total += a.imageUrl.length;
      if (isInlineImage(a.imageUrlB)) total += a.imageUrlB.length;
      if (isInlineImage(a.image)) total += a.image.length;
    }
  }
  return total;
}

/** A story too big for one document keeps its text and drops its inline pictures. */
export function fitStoryInDoc(story) {
  if (!story || typeof story !== 'object') return story;
  const imageBytes = inlineStoryImageLength(story);
  if (imageBytes === 0) return story;
  if (imageBytes > MAX_DOC_BYTES) return stripStoryImages(story);
  if (JSON.stringify(story).length <= MAX_DOC_BYTES) return story;
  return stripStoryImages(story);
}

/** Ensure every task_logs document has an ISO-8601 completedAt string for bounded orderBy queries. */
function normalizeTaskLog(item) {
  if (!item || typeof item !== 'object') return item;
  if (typeof item.completedAt === 'string' && item.completedAt.trim() !== '') return item;
  if (item.completedAt instanceof Date && Number.isFinite(item.completedAt.getTime())) {
    return { ...item, completedAt: item.completedAt.toISOString() };
  }
  if (typeof item.completedAt === 'number' && Number.isFinite(item.completedAt)) {
    return { ...item, completedAt: new Date(item.completedAt).toISOString() };
  }
  const ts = item.timestamp !== undefined && item.timestamp !== null ? new Date(item.timestamp).getTime() : NaN;
  const iso = Number.isFinite(ts) ? new Date(ts).toISOString() : new Date(0).toISOString();
  return { ...item, completedAt: iso };
}

/** Single-pass preparation: fit oversized stories, normalize task logs, make Firestore-safe, normalize id, and key. */
export function prepareDomainItem(domain, item) {
  const prepared =
    domain === 'bedtime_stories' ? fitStoryInDoc(item)
    : domain === 'task_logs' ? normalizeTaskLog(item)
    : item;
  const data = firestoreSafe(stripDomainMeta(prepared));
  // The cloud stores the id as the document id (a string).
  if (data && typeof data === 'object' && itemId(data)) data.id = itemId(data);
  const key = stableStringify(data);
  return { data, key };
}

/** What the cloud would hold for an item (without the order), to compare versions. */
export function contentKey(domain, item) {
  return prepareDomainItem(domain, item).key;
}

/**
 * What this device needs to write for one list.
 *
 * @param domain      subcollection name
 * @param localItems  the device's list (store state)
 * @param synced      Map id -> contentKey of the version this device and the cloud agree on
 * @param syncedSort  Map id -> the order the cloud holds for it (ordered lists)
 * @returns {{ upserts: Array<{id, data, key, sort}>, deletes: string[] }}
 *
 * An item is written when it differs from the agreed version (or moved, for ordered lists).
 * An item the cloud holds that is gone from the device was deleted on the device. Task logs
 * are never deleted this way: the device keeps only its newest 300.
 */
export function planDomainWrites(domain, localItems, { synced = new Map(), syncedSort = new Map() } = {}) {
  const upserts = [];
  const deletes = [];
  const items = Array.isArray(localItems) ? localItems : [];
  const ordered = ORDERED_DOMAINS.has(domain);
  const seen = new Set();
  let position = 0;
  for (const raw of items) {
    const id = itemId(raw);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const sort = position++;
    const { data, key } = prepareDomainItem(domain, raw);
    const moved = ordered && syncedSort.get(id) !== sort;
    if (synced.get(id) === key && !moved) continue;
    upserts.push({ id, data: ordered ? { ...data, [SORT_FIELD]: sort } : data, key, sort });
  }
  if (domain !== 'task_logs' && domain !== 'bedtime_stories') {
    for (const id of synced.keys()) {
      if (!seen.has(id)) deletes.push(id);
    }
  }
  return { upserts, deletes };
}

function logTime(log) {
  return new Date(log?.completedAt || log?.timestamp || 0).getTime() || 0;
}

function isResolved(log) {
  return log?.status === 'approved' || log?.status === 'rejected';
}

/**
 * The device's list after a remote snapshot of one subcollection, and the new agreed
 * versions.
 *
 * The cloud's copy wins, except for an edit made on this device that the cloud hasn't seen
 * yet (the device's copy differs from the agreed version while the cloud's still matches
 * it), which is kept so the snapshot can't undo it. An item new on this device and not
 * written yet is kept. An item the cloud agreed on and no longer holds was deleted on
 * another device, and is dropped. An approved or rejected task log never goes back to
 * pending.
 *
 * @param firstSnapshot  true for the device's first snapshot of this list since it started
 * @returns {{ items: Array, synced: Map, syncedSort: Map }}
 */
export function mergeRemoteDomain(domain, localItems, remoteItems, { synced = new Map(), firstSnapshot = false } = {}) {
  const local = (Array.isArray(localItems) ? localItems : []).filter((l) => itemId(l));
  const ordered = ORDERED_DOMAINS.has(domain);
  const remote = (Array.isArray(remoteItems) ? remoteItems : [])
    .filter((r) => itemId(r))
    .map((r) => ({ id: itemId(r), sort: Number(r[SORT_FIELD]), item: stripDomainMeta(r) }));
  if (ordered) {
    remote.sort((a, b) => (Number.isFinite(a.sort) ? a.sort : 1e9) - (Number.isFinite(b.sort) ? b.sort : 1e9));
  }

  const nextSynced = new Map();
  const nextSort = new Map();
  const localById = new Map(local.map((l) => [itemId(l), l]));
  const out = [];
  let hasLocalPending = false;
  for (const r of remote) {
    const remoteKey = contentKey(domain, r.item);
    nextSynced.set(r.id, remoteKey);
    if (Number.isFinite(r.sort)) nextSort.set(r.id, r.sort);
    const l = localById.get(r.id);
    let pick = r.item;
    if (l) {
      const agreed = synced.get(r.id);
      const localKey = contentKey(domain, l);
      const localEdit = agreed !== undefined && localKey !== agreed && remoteKey === agreed;
      const keepResolved = domain === 'task_logs' && isResolved(l) && !isResolved(r.item);
      if (localEdit || keepResolved) {
        pick = l;
        hasLocalPending = true;
      }
    }
    out.push(pick);
  }

  // New on this device and not written yet: keep it, where it was. On a device's first
  // snapshot its list is the household doc's old copy, so the cloud's list stands (task
  // logs and bedtime stories only ever add within a bounded window, so local items the
  // cloud lacks are still kept).
  local.forEach((l, localIndex) => {
    const id = itemId(l);
    if (nextSynced.has(id) || synced.has(id)) return;
    if (firstSnapshot && domain !== 'task_logs' && domain !== 'bedtime_stories') return;
    if (ordered) out.splice(Math.min(localIndex, out.length), 0, l);
    else out.push(l);
    hasLocalPending = true;
  });

  if (domain === 'task_logs') {
    out.sort((a, b) => logTime(b) - logTime(a));
    return { items: out.slice(0, LOG_LIMIT), synced: nextSynced, syncedSort: nextSort, hasLocalPending };
  }
  if (domain === 'bedtime_stories') {
    return { items: out.slice(0, STORY_LIMIT), synced: nextSynced, syncedSort: nextSort, hasLocalPending };
  }
  return { items: out, synced: nextSynced, syncedSort: nextSort, hasLocalPending };
}

