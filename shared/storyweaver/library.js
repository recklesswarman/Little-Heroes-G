// Hero-scoped Picture Book Library state helpers shared by src/state/store.js,
// src/views/StoryLibraryView.js, and tests.
//
// Everything coming from localStorage or Firestore is untrusted and coerced into
// a bounded, valid shape stored inside each hero object (hero.pictureBookLibrary)
// so store.getState() keeps its exact 77 top-level keys.

import { resolveHeroPersonalization } from '../heroPersonalization.js';

export const PICTURE_BOOK_SAVED_MAX = 30;
export const PICTURE_BOOK_RECENT_MAX = 20;

const VALID_PREFERRED_LEVELS = new Set(['all', '1', '2', '3']);
const SLUG_RE = /^[0-9]+-[a-z0-9-]+$/i;
const COVER_HOST_RE = /^https:\/\/(?:storage\.googleapis\.com\/static\.storyweaver\.org\.in|static\.storyweaver\.org\.in)\//i;

function cleanText(value, max = 160) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/**
 * Map a hero's reading tier (1, 2, or 3) using the unified hero personalization
 * resolver (honoring hero.readingLevel first, then storyProfile.ageBand, then
 * gameDifficulty):
 *   'pre_reader' / '3-4' / 'easy'   -> 1
 *   'early'      / '5-6' / 'medium' -> 2
 *   'independent'/ '7-8' / 'hard'   -> 3
 */
export function defaultReadingLevelForHero(hero) {
  return resolveHeroPersonalization(hero).bookLevel;
}

export function normalizeRecentPictureBook(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const slug = cleanText(raw.slug, 160);
  if (!SLUG_RE.test(slug)) return null;
  const title = cleanText(raw.title || raw.name, 160);
  if (!title) return null;
  const levelNum = Number.parseInt(raw.level, 10);
  const cover = typeof raw.cover === 'string' && COVER_HOST_RE.test(raw.cover) ? raw.cover : '';
  const openedAtNum = Number(raw.openedAt);
  return {
    slug,
    title,
    level: Number.isFinite(levelNum) && levelNum >= 1 && levelNum <= 4 ? levelNum : null,
    cover,
    hasAudio: Boolean(raw.hasAudio ?? raw.isAudio),
    openedAt: Number.isFinite(openedAtNum) && openedAtNum > 0 ? openedAtNum : Date.now()
  };
}

function resolveDefaultBookTier(hero, options = null) {
  const override = typeof options === 'number'
    ? options
    : (options && typeof options === 'object' ? options.defaultLevel : null);
  const num = Number.parseInt(override, 10);
  if (Number.isFinite(num) && num >= 1 && num <= 3) return num;
  return defaultReadingLevelForHero(hero);
}

/**
 * Sanitize persisted hero.pictureBookLibrary data without synthesizing default
 * preferredLevel or readAlongOnly values when the child has not manually chosen them.
 */
export function normalizeStoredPictureBookLibrary(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};

  const savedSlugs = [];
  const seenSaved = new Set();
  for (const s of Array.isArray(src.savedSlugs) ? src.savedSlugs : []) {
    const slug = cleanText(s, 160);
    if (!SLUG_RE.test(slug) || seenSaved.has(slug)) continue;
    seenSaved.add(slug);
    savedSlugs.push(slug);
    if (savedSlugs.length >= PICTURE_BOOK_SAVED_MAX) break;
  }

  const recentlyOpened = [];
  const seenRecent = new Set();
  for (const item of Array.isArray(src.recentlyOpened) ? src.recentlyOpened : []) {
    const norm = normalizeRecentPictureBook(item);
    if (!norm || seenRecent.has(norm.slug)) continue;
    seenRecent.add(norm.slug);
    recentlyOpened.push(norm);
    if (recentlyOpened.length >= PICTURE_BOOK_RECENT_MAX) break;
  }

  const result = {
    savedSlugs,
    recentlyOpened
  };

  const rawLevel = src.preferredLevel !== undefined && src.preferredLevel !== null
    ? String(src.preferredLevel)
    : '';
  if (VALID_PREFERRED_LEVELS.has(rawLevel)) {
    result.preferredLevel = rawLevel;
  }
  if (typeof src.readAlongOnly === 'boolean') {
    result.readAlongOnly = src.readAlongOnly;
  }

  return result;
}

export function normalizePictureBookLibrary(raw, hero = null, options = null) {
  const tier = resolveDefaultBookTier(hero, options);
  const stored = normalizeStoredPictureBookLibrary(raw);

  return {
    preferredLevel: stored.preferredLevel ?? String(tier),
    readAlongOnly: typeof stored.readAlongOnly === 'boolean' ? stored.readAlongOnly : tier === 1,
    savedSlugs: stored.savedSlugs,
    recentlyOpened: stored.recentlyOpened
  };
}

/** Merge local and cloud hero picture-book library state on cloud sync. */
export function mergePictureBookLibrary(localRaw, cloudRaw) {
  const hasLocal = Boolean(localRaw && typeof localRaw === 'object');
  const hasCloud = Boolean(cloudRaw && typeof cloudRaw === 'object');
  // Stored form only: synthesizing a default level here would persist it on every
  // cloud merge and pin the adaptive reading tier.
  if (!hasCloud) return normalizeStoredPictureBookLibrary(localRaw);
  if (!hasLocal) return normalizeStoredPictureBookLibrary(cloudRaw);

  const local = normalizeStoredPictureBookLibrary(localRaw);
  const cloud = normalizeStoredPictureBookLibrary(cloudRaw);

  // Merge recentlyOpened by slug keeping the latest openedAt timestamp.
  const recentBySlug = new Map();
  for (const entry of [...local.recentlyOpened, ...cloud.recentlyOpened]) {
    const prev = recentBySlug.get(entry.slug);
    if (!prev || entry.openedAt >= prev.openedAt) {
      recentBySlug.set(entry.slug, entry);
    }
  }
  const recentlyOpened = [...recentBySlug.values()]
    .sort((a, b) => b.openedAt - a.openedAt)
    .slice(0, PICTURE_BOOK_RECENT_MAX);

  const merged = { savedSlugs: [...cloud.savedSlugs], recentlyOpened };
  const preferredLevel = cloud.preferredLevel ?? local.preferredLevel;
  const readAlongOnly = cloud.readAlongOnly ?? local.readAlongOnly;
  if (preferredLevel !== undefined) merged.preferredLevel = preferredLevel;
  if (readAlongOnly !== undefined) merged.readAlongOnly = readAlongOnly;
  return merged;
}

/** Copy the reader's manual filter choices from `source` onto `target`, leaving unset ones unset. */
export function withStoredBookPrefs(target, source) {
  const out = { ...target };
  const stored = normalizeStoredPictureBookLibrary(source);
  for (const key of ['preferredLevel', 'readAlongOnly']) {
    if (stored[key] !== undefined) out[key] = stored[key];
    else delete out[key];
  }
  return out;
}
