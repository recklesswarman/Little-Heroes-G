// StoryWeaver picture-book search proxy.
// The browser can't always call storyweaver.org.in directly (CORS, offline
// static hosts), so the Express server and the Vite dev/preview server expose
// GET /api/storyweaver/books?level=1&page=1 and forward it to StoryWeaver's
// public books-search API. Results are trimmed to the fields the app shows
// (including the CC BY 4.0 attribution fields) and cached in memory.
import { buildStoryWeaverSearchUrl, normalizeStoryWeaverBook } from '../shared/storyweaver/normalize.js';
import { filterSafeBooks, normalizeBlockedBookTopics } from '../shared/storyweaver/safety.js';
import { createSingleFlight } from './singleFlight.js';
import { tracedFetch } from './tracedFetch.js';

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 100;
const MAX_EXTRA_UPSTREAM_PAGES = 2;
const MAX_STORYWEAVER_PAGE = 50;
const cache = new Map();
const inFlight = createSingleFlight();

function isAudioOnlyEnabled(flag) {
  return flag === true || flag === 1 || flag === '1' || flag === 'true';
}

async function fetchRawStoryWeaverPage({ level, page = 1, perPage = 12 } = {}, fetchImpl = globalThis.fetch) {
  const url = buildStoryWeaverSearchUrl({ level, page, perPage });
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return hit.value;
  }

  return inFlight.run(url, async () => {
    const freshHit = cache.get(url);
    if (freshHit && Date.now() - freshHit.at < CACHE_TTL_MS) {
      return freshHit.value;
    }

    const resp = await tracedFetch(
      url,
      { headers: { Accept: 'application/json', 'User-Agent': 'LittleHeroes-family-app/1.0' } },
      { fetchImpl, timeoutMs: 10_000, target: 'storyweaver:books' }
    );
    if (!resp.ok) throw new Error(`StoryWeaver responded ${resp.status}`);
    const json = await resp.json();
    const books = (Array.isArray(json?.data) ? json.data : [])
      .map(normalizeStoryWeaverBook)
      .filter(Boolean);
    const value = {
      books,
      page: Number(json?.metadata?.page) || Number(page) || 1,
      totalPages: Number(json?.metadata?.totalPages) || null
    };
    if (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value);
    cache.set(url, { at: Date.now(), value });
    return value;
  });
}

export async function searchStoryWeaverBooks(
  { level, page = 1, perPage = 12, audioOnly = false, avoidTopics = [] } = {},
  fetchImpl = globalThis.fetch
) {
  const startPage = Math.max(1, Math.min(MAX_STORYWEAVER_PAGE, Number(page) || 1));
  const clampedPerPage = Math.max(1, Math.min(24, Number(perPage) || 12));
  const filterAudio = isAudioOnlyEnabled(audioOnly);
  const topics = normalizeBlockedBookTopics(avoidTopics);

  const firstRaw = await fetchRawStoryWeaverPage({ level, page: startPage, perPage: clampedPerPage }, fetchImpl);
  const firstSafety = filterSafeBooks(firstRaw.books, { avoidTopics: topics, checkBaseline: true });

  // Fast path: no household topics, no audio filter, and baseline filter removed nothing -> return cached object directly.
  if (!filterAudio && topics.length === 0 && firstSafety.hiddenCount === 0) {
    return firstRaw;
  }

  const applyAudio = (list) => (filterAudio ? list.filter((b) => b.hasAudio) : list);
  const collected = [];
  const seen = new Set();
  const reasonSet = new Set(firstSafety.reasons);
  let totalHidden = firstSafety.hiddenCount;

  const addBooks = (list) => {
    for (const book of list) {
      if (!seen.has(book.slug)) {
        seen.add(book.slug);
        collected.push(book);
      }
    }
  };

  addBooks(applyAudio(firstSafety.books));

  let lastPage = firstRaw.page;
  let totalPages = firstRaw.totalPages;

  // When safety filtering removes most or all books from the requested page,
  // advance across up to MAX_EXTRA_UPSTREAM_PAGES additional upstream pages.
  const targetMinBooks = Math.max(1, Math.min(clampedPerPage, Math.ceil(firstRaw.books.length / 2)));
  let extraPages = 0;

  while (
    totalHidden > 0 &&
    firstRaw.books.length > 0 &&
    collected.length < targetMinBooks &&
    extraPages < MAX_EXTRA_UPSTREAM_PAGES &&
    lastPage < MAX_STORYWEAVER_PAGE &&
    (!totalPages || lastPage < totalPages)
  ) {
    const nextPageNum = lastPage + 1;
    const nextRaw = await fetchRawStoryWeaverPage({ level, page: nextPageNum, perPage: clampedPerPage }, fetchImpl);
    extraPages += 1;
    lastPage = Math.max(nextPageNum, nextRaw.page);
    if (nextRaw.totalPages) totalPages = nextRaw.totalPages;
    if (nextRaw.books.length === 0) break;

    const nextSafety = filterSafeBooks(nextRaw.books, { avoidTopics: topics, checkBaseline: true });
    totalHidden += nextSafety.hiddenCount;
    for (const reason of nextSafety.reasons) reasonSet.add(reason);
    addBooks(applyAudio(nextSafety.books));
  }

  return {
    books: collected,
    page: lastPage,
    totalPages,
    ...(totalHidden > 0 ? { filteredCount: totalHidden, safetyReasons: [...reasonSet] } : {})
  };
}

/** Express-style handler (also used by the Vite middleware shim, which adds res.status/res.json). */
export async function handleStoryWeaverBooksRequest(req, res) {
  try {
    const query = req.query || Object.fromEntries(new URL(req.url, 'http://localhost').searchParams);
    const avoidTopics = normalizeBlockedBookTopics(query.avoidTopics ?? query.avoid);
    const result = await searchStoryWeaverBooks({
      level: query.level,
      page: query.page,
      audioOnly: isAudioOnlyEnabled(query.audioOnly),
      avoidTopics
    });
    res.setHeader?.('Cache-Control', avoidTopics.length > 0 ? 'private, no-store' : 'public, max-age=3600');
    return res.status(200).json({ ok: true, ...result });
  } catch (err) {
    return res.status(502).json({ ok: false, error: 'StoryWeaver is unreachable right now.', detail: String(err?.message || err) });
  }
}

export function __clearStoryWeaverCacheForTests() {
  cache.clear();
  inFlight.clear();
}
