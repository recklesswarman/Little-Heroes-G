// Hero-scoped Picture Book Library state helpers shared by src/state/store.js,
// src/views/StoryLibraryView.js, and tests.
//
// Everything coming from localStorage or Firestore is untrusted and coerced into
// a bounded, valid shape stored inside each hero object (hero.pictureBookLibrary)
// so store.getState() keeps its exact 77 top-level keys.

export const PICTURE_BOOK_SAVED_MAX = 30;
export const PICTURE_BOOK_RECENT_MAX = 20;

const VALID_PREFERRED_LEVELS = new Set(['all', '1', '2', '3']);
const SLUG_RE = /^[0-9]+-[a-z0-9-]+$/i;
const COVER_HOST_RE = /^https:\/\/(?:storage\.googleapis\.com\/static\.storyweaver\.org\.in|static\.storyweaver\.org\.in)\//i;

function cleanText(value, max = 160) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/**
 * Map a hero's reading tier (1, 2, or 3) from storyProfile.ageBand with fallback
 * to gameDifficulty:
 *   '3-4' or 'easy'   -> 1
 *   '5-6' or 'medium' -> 2
 *   '7-8' or 'hard'   -> 3
 *
 * Note: normalizeStoryProfile(undefined) defaults ageBand to '5-6', so when
 * ageBand is '5-6' we still honor an explicit 'easy' or 'hard' gameDifficulty.
 */
export function defaultReadingLevelForHero(hero) {
  const ageBand = hero?.storyProfile?.ageBand;
  if (ageBand === '3-4') return 1;
  if (ageBand === '7-8') return 3;

  const diff = hero?.gameDifficulty;
  if (diff === 'easy') return 1;
  if (diff === 'hard') return 3;
  if (diff === 'medium') return 2;

  if (ageBand === '5-6') return 2;
  return 2;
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

export function normalizePictureBookLibrary(raw, hero = null) {
  const tier = defaultReadingLevelForHero(hero);
  const src = raw && typeof raw === 'object' ? raw : {};

  const rawLevel = src.preferredLevel !== undefined && src.preferredLevel !== null
    ? String(src.preferredLevel)
    : '';
  const preferredLevel = VALID_PREFERRED_LEVELS.has(rawLevel) ? rawLevel : String(tier);
  const readAlongOnly = typeof src.readAlongOnly === 'boolean' ? src.readAlongOnly : tier === 1;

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

  return {
    preferredLevel,
    readAlongOnly,
    savedSlugs,
    recentlyOpened
  };
}

/** Merge local and cloud hero picture-book library state on cloud sync. */
export function mergePictureBookLibrary(localRaw, cloudRaw, hero = null) {
  const hasLocal = Boolean(localRaw && typeof localRaw === 'object');
  const hasCloud = Boolean(cloudRaw && typeof cloudRaw === 'object');
  if (!hasLocal && !hasCloud) return normalizePictureBookLibrary(undefined, hero);
  if (!hasCloud) return normalizePictureBookLibrary(localRaw, hero);
  if (!hasLocal) return normalizePictureBookLibrary(cloudRaw, hero);

  const local = normalizePictureBookLibrary(localRaw, hero);
  const cloud = normalizePictureBookLibrary(cloudRaw, hero);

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

  return {
    preferredLevel: cloud.preferredLevel,
    readAlongOnly: cloud.readAlongOnly,
    savedSlugs: [...cloud.savedSlugs],
    recentlyOpened
  };
}
