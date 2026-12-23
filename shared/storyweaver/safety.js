// Shared kid-safety topic filter for Picture Book Library (pure ESM, no DOM).
// Used by both the browser (src/views/StoryLibraryView.js) and the StoryWeaver
// proxy (server/storyweaverService.js) so bundled seed books, saved/recent shelf
// items, and live paginated StoryWeaver results follow the same safety rules.
//
// Returns fixed reason codes only (never raw blocked words or book titles) so
// parent safety log entries never store blocked terms.

import { checkChapterSafety, matchesAvoidTopic } from '../storyEngine/safety.js';
import { AVOID_MAX, cleanReason, cleanTopic } from '../storyEngine/controls.js';

/**
 * Normalize household blocked topics from an array or comma-separated string.
 * Cleans each topic with cleanTopic, deduplicates, and caps at AVOID_MAX.
 */
export function normalizeBlockedBookTopics(raw) {
  const list = Array.isArray(raw)
    ? raw.flatMap((entry) => (typeof entry === 'string' ? entry.split(',') : []))
    : typeof raw === 'string'
      ? raw.split(',')
      : [];
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const cleaned = cleanTopic(item);
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
      if (out.length >= AVOID_MAX) break;
    }
  }
  return out;
}

/**
 * Turn a StoryWeaver slug like "12345-spooky-spider-night" into space-separated
 * words ("spooky spider night") so both single- and multi-word topics match.
 */
export function normalizeBookSlugText(slug) {
  return String(slug ?? '')
    .replace(/^\d+-/, '')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Combine a book's title, description, and hyphen-normalized slug text for matching. */
export function bookSafetyText(bookOrSlug) {
  if (typeof bookOrSlug === 'string') {
    return normalizeBookSlugText(bookOrSlug);
  }
  if (!bookOrSlug || typeof bookOrSlug !== 'object') return '';
  const parts = [
    typeof bookOrSlug.title === 'string' ? bookOrSlug.title.trim() : '',
    typeof bookOrSlug.description === 'string' ? bookOrSlug.description.trim() : '',
    normalizeBookSlugText(bookOrSlug.slug)
  ].filter(Boolean);
  return parts.join(' ');
}

/**
 * Check one book (or bare slug) against household blocked topics and, optionally,
 * the baseline age-appropriate story blocklist (used for uncurated live results).
 * Returns { ok, reason } where `reason` is a fixed reason code only.
 */
export function checkBookSafety(bookOrSlug, { avoidTopics = [], checkBaseline = false } = {}) {
  const haystack = bookSafetyText(bookOrSlug);
  if (!haystack) return { ok: true, reason: '' };

  if (checkBaseline) {
    const baseline = checkChapterSafety(haystack, { avoidTopics: [], allowQuestions: true });
    if (!baseline.ok) {
      return { ok: false, reason: cleanReason(baseline.issues[0]) };
    }
  }

  const topics = normalizeBlockedBookTopics(avoidTopics);
  if (topics.length > 0 && matchesAvoidTopic(haystack, topics)) {
    return { ok: false, reason: 'avoid-topic' };
  }

  return { ok: true, reason: '' };
}

export function isBookSafe(bookOrSlug, options = {}) {
  return checkBookSafety(bookOrSlug, options).ok;
}

/**
 * Filter an array of books, returning the safe subset plus a hidden count and
 * deduplicated fixed reason codes (never raw blocked words or titles).
 */
export function filterSafeBooks(books, { avoidTopics = [], checkBaseline = false } = {}) {
  const list = Array.isArray(books) ? books : [];
  const topics = normalizeBlockedBookTopics(avoidTopics);
  if (!checkBaseline && topics.length === 0) {
    return { books: list, hiddenCount: 0, reasons: [] };
  }

  const safe = [];
  const reasonSet = new Set();
  let hiddenCount = 0;

  for (const book of list) {
    const verdict = checkBookSafety(book, { avoidTopics: topics, checkBaseline });
    if (verdict.ok) {
      safe.push(book);
    } else {
      hiddenCount += 1;
      if (verdict.reason) reasonSet.add(verdict.reason);
    }
  }

  return {
    books: safe,
    hiddenCount,
    reasons: [...reasonSet]
  };
}
