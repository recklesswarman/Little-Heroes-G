/**
 * Picture Book Library -- free, openly licensed StoryWeaver books for reading time.
 *
 * Books come from StoryWeaver (https://storyweaver.org.in), whose stories are released
 * under Creative Commons Attribution 4.0 (CC BY 4.0). That license requires credit, so
 * every card shows the title, authors, illustrators and publisher, links back to the
 * book on StoryWeaver, and links the license. The shelf starts from a bundled list
 * (src/data/storyweaverSeedBooks.js) so it works offline; "More books" pulls live
 * results through the /api/storyweaver/books proxy (server/storyweaverService.js).
 * Reading itself happens on storyweaver.org.in, which needs a connection.
 */
import { store } from '../state/store.js';
import { Sound } from '../audio/sfx.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { STORYWEAVER_SEED_BOOKS } from '../data/storyweaverSeedBooks.js';
import { serverApiUrl, tracedFetch } from '../services/serverApi.js';
import {
  STORYWEAVER_LICENSE,
  STORYWEAVER_ORIGIN,
  normalizeStoryWeaverBook,
  storyWeaverAttribution,
  storyWeaverBookUrl
} from '../../shared/storyweaver/normalize.js';
import { renderIcon } from '../utils/icon.js';
import { buildLabelInName, statusLiveRegionAttrs, alertLiveRegionAttrs } from '../utils/ariaControls.js';
import { defaultReadingLevelForHero } from '../../shared/storyweaver/library.js';
import { checkBookSafety, filterSafeBooks, normalizeBlockedBookTopics } from '../../shared/storyweaver/safety.js';
import { resolveHeroPersonalization } from '../../shared/heroPersonalization.js';

const INTEREST_SYNONYMS = {
  dinosaur: ['dinosaur', 'dino', 'rex'],
  dinosaurs: ['dinosaur', 'dino', 'rex'],
  space: ['space', 'star', 'planet', 'moon', 'rocket', 'astronaut'],
  ocean: ['ocean', 'sea', 'fish', 'whale', 'water', 'river'],
  trains: ['train', 'rail', 'engine'],
  train: ['train', 'rail', 'engine'],
  robots: ['robot', 'machine', 'invent'],
  robot: ['robot', 'machine', 'invent'],
  animals: ['animal', 'bird', 'dog', 'cat', 'butterfly', 'lion', 'tiger', 'elephant', 'bear'],
  soccer: ['soccer', 'football', 'ball', 'goal'],
  art: ['art', 'paint', 'draw', 'color', 'colour']
};

export function matchesHeroInterests(book, interests = []) {
  if (!book || !Array.isArray(interests) || interests.length === 0) return false;
  const haystack = `${book.title || ''} ${book.description || ''} ${book.slug || ''}`.toLowerCase();
  if (!haystack.trim()) return false;
  return interests.some((raw) => {
    const term = String(raw || '').trim().toLowerCase();
    if (!term) return false;
    const stem = term.length > 3 && term.endsWith('s') ? term.slice(0, -1) : term;
    const keywords = INTEREST_SYNONYMS[term] || INTEREST_SYNONYMS[stem] || [term, stem];
    return keywords.some((kw) => kw.length >= 2 && haystack.includes(kw));
  });
}

const LEVEL_LABELS = {
  1: 'Level 1 · Just starting',
  2: 'Level 2 · Learning words',
  3: 'Level 3 · Reading on my own'
};

const DAY_MS = 24 * 60 * 60 * 1000;

const libraryState = {
  heroId: null,
  liveBooks: [],
  nextPage: 1,
  totalPages: null,
  loading: false,
  error: '',
  interestFilterOnly: false,
  requestToken: 0,
  abortController: null
};

function apiUrl(path) {
  // Same-origin on the Pi / App Hosting; App Hosting's API on static hosts.
  return serverApiUrl(path);
}

function abortPendingLibraryFetch() {
  if (libraryState.abortController) {
    libraryState.abortController.abort();
    libraryState.abortController = null;
  }
  libraryState.requestToken += 1;
}

function resetLivePagination() {
  abortPendingLibraryFetch();
  libraryState.liveBooks = [];
  libraryState.nextPage = 1;
  libraryState.totalPages = null;
  libraryState.loading = false;
  libraryState.error = '';
}

function tierToBookLevel(tier) {
  if (tier === 'easy') return 1;
  if (tier === 'hard') return 3;
  return 2;
}

export function resolveAdaptiveReadingLevel(hero) {
  const heroId = hero?.id;
  if (heroId) {
    const state = store.getState?.();
    const inStore = (state?.heroes || []).some((h) => h?.id === heroId) || state?.selectedHero?.id === heroId;
    if (inStore) {
      return tierToBookLevel(store.getEffectiveDifficulty(heroId, 'reading'));
    }
  }
  return defaultReadingLevelForHero(hero);
}

function syncLibraryWithActiveHero() {
  const hero = store.getState()?.selectedHero || null;
  const heroId = hero?.id || '';
  if (libraryState.heroId !== heroId) {
    libraryState.heroId = heroId;
    libraryState.interestFilterOnly = false;
    resetLivePagination();
  }
  const prefs = store.getPictureBookLibrary(heroId);
  const heroTier = resolveAdaptiveReadingLevel(hero);
  return { hero, heroId, prefs, heroTier };
}

if (typeof store.onHeroSwitch === 'function') {
  store.onHeroSwitch(() => {
    syncLibraryWithActiveHero();
  });
}

function getHouseholdBlockedTopics() {
  return normalizeBlockedBookTopics(store.getUnifiedBlockedTopics?.() || []);
}

function recordLibrarySafetyReasons(reasons, heroId) {
  if (!Array.isArray(reasons) || reasons.length === 0 || typeof store.logStorySafetyEvent !== 'function') return;
  const existing = store.getStorySafetyLog?.() || [];
  const now = Date.now();
  const hid = String(heroId || '');
  for (const reason of reasons) {
    if (!reason) continue;
    const recentDupe = existing.some(
      (e) => e.kind === 'library-book-filtered' && e.heroId === hid && e.reason === reason && now - e.t < 86_400_000
    );
    if (!recentDupe) {
      store.logStorySafetyEvent({ kind: 'library-book-filtered', reason, heroId: hid });
    }
  }
}

function allCatalogBooks() {
  const seen = new Set();
  const seedBooks = STORYWEAVER_SEED_BOOKS.map(normalizeStoryWeaverBook).filter(Boolean);
  const liveBooks = filterSafeBooks(
    libraryState.liveBooks.map(normalizeStoryWeaverBook).filter(Boolean),
    { checkBaseline: true }
  ).books;
  return [...seedBooks, ...liveBooks].filter(b => {
    if (seen.has(b.slug)) return false;
    seen.add(b.slug);
    return true;
  });
}

function buildBookLookup(catalog, prefs) {
  const map = new Map();
  for (const book of catalog) {
    map.set(book.slug, book);
  }
  for (const recent of prefs.recentlyOpened || []) {
    if (!map.has(recent.slug)) {
      map.set(recent.slug, recent);
    }
  }
  return map;
}

export function visibleBooks(catalog, prefs, interests = [], interestFilterOnly = false, avoidTopics = []) {
  const topics = normalizeBlockedBookTopics(avoidTopics);
  let list = topics.length > 0
    ? filterSafeBooks(catalog, { avoidTopics: topics, checkBaseline: false }).books
    : catalog;
  if (prefs.preferredLevel !== 'all') {
    list = list.filter(b => String(b.level) === String(prefs.preferredLevel));
  }
  if (prefs.readAlongOnly) {
    list = list.filter(b => Boolean(b.hasAudio));
  }
  if (Array.isArray(interests) && interests.length > 0) {
    const matching = [];
    const others = [];
    for (const book of list) {
      if (matchesHeroInterests(book, interests)) {
        matching.push(book);
      } else {
        others.push(book);
      }
    }
    if (interestFilterOnly) {
      return matching;
    }
    return [...matching, ...others];
  }
  return list;
}

function fallbackTitleFromSlug(slug) {
  const raw = String(slug || '').replace(/^\d+-/, '').replace(/-/g, ' ').trim();
  if (!raw) return 'StoryWeaver Book';
  return raw.replace(/\b\w/g, ch => ch.toUpperCase());
}

function formatOpenedLabel(openedAt) {
  const ts = Number(openedAt);
  if (!Number.isFinite(ts) || ts <= 0) return 'Opened recently';
  const diffDays = Math.floor((Date.now() - ts) / DAY_MS);
  if (diffDays <= 0) return 'Opened today';
  if (diffDays === 1) return 'Opened yesterday';
  if (diffDays < 7) return `Opened ${diffDays}d ago`;
  return 'Opened recently';
}

function buildHeroShelfItems(prefs, bookBySlug, avoidTopics = []) {
  const savedSlugs = prefs.savedSlugs || [];
  const recentlyOpened = prefs.recentlyOpened || [];
  if (!savedSlugs.length && !recentlyOpened.length) {
    return { items: [], hiddenCount: 0, reasons: [] };
  }

  const topics = normalizeBlockedBookTopics(avoidTopics);
  const items = [];
  const seen = new Set();
  const reasonSet = new Set();
  let hiddenCount = 0;

  for (const slug of savedSlugs) {
    if (seen.has(slug)) continue;
    seen.add(slug);
    const meta = bookBySlug.get(slug);
    const candidate = meta ? { ...meta, slug } : { slug };
    const verdict = checkBookSafety(candidate, { avoidTopics: topics, checkBaseline: false });
    if (!verdict.ok) {
      hiddenCount += 1;
      if (verdict.reason) reasonSet.add(verdict.reason);
      continue;
    }
    items.push({
      slug,
      title: meta?.title || fallbackTitleFromSlug(slug),
      cover: meta?.cover || '',
      kind: 'saved',
      statusLabel: 'Saved'
    });
  }

  for (const recent of recentlyOpened) {
    if (seen.has(recent.slug)) continue;
    seen.add(recent.slug);
    const meta = bookBySlug.get(recent.slug) || recent;
    const candidate = { ...recent, ...meta, slug: recent.slug };
    const verdict = checkBookSafety(candidate, { avoidTopics: topics, checkBaseline: false });
    if (!verdict.ok) {
      hiddenCount += 1;
      if (verdict.reason) reasonSet.add(verdict.reason);
      continue;
    }
    items.push({
      slug: recent.slug,
      title: meta.title || recent.title,
      cover: meta.cover || recent.cover || '',
      kind: 'recent',
      statusLabel: formatOpenedLabel(recent.openedAt)
    });
  }

  return { items, hiddenCount, reasons: [...reasonSet] };
}

function renderHeroShelf(heroName, items) {
  if (!items.length) return '';

  const cardsHtml = items.map(item => {
    const cover = safeImageUrl(item.cover);
    const href = escapeHtml(storyWeaverBookUrl(item.slug));
    const isSaved = item.kind === 'saved';
    return `
      <a href="${href}" target="_blank" rel="noopener noreferrer" class="story-library-read-link story-library-shelf-card min-w-[215px] max-w-[240px] bg-[#09141e] border border-surface-container-highest rounded-2xl p-2 flex items-center gap-2.5 hover:border-[#00d2d3]/50 transition-colors shrink-0" data-slug="${escapeHtml(item.slug)}">
        <div class="w-14 h-11 rounded-xl overflow-hidden bg-[#0f2334] border border-surface-container-highest shrink-0 flex items-center justify-center">
          ${cover
            ? `<img src="${escapeHtml(cover)}" alt="${escapeHtml(item.title)}" loading="lazy" class="w-full h-full object-cover" />`
            : `<span class="text-xl" aria-hidden="true">📖</span>`}
        </div>
        <div class="min-w-0 flex-1">
          <p class="text-xs font-headline font-black text-white truncate">${escapeHtml(item.title)}</p>
          <div class="flex items-center gap-1.5 mt-1">
            <span class="w-1.5 h-1.5 rounded-full ${isSaved ? 'bg-[#ffb961]' : 'bg-[#00d2d3]'}"></span>
            <span class="text-[10px] font-bold ${isSaved ? 'text-[#ffb961]' : 'text-[#00d2d3]'} truncate">${escapeHtml(item.statusLabel)}</span>
          </div>
        </div>
      </a>
    `;
  }).join('');

  return `
    <section id="story-library-hero-shelf" class="flex flex-col gap-2" aria-label="${escapeHtml(heroName)}'s Shelf">
      <div class="flex items-center justify-between">
        <h3 class="text-xs font-headline font-black text-slate-200 tracking-wide uppercase">${escapeHtml(heroName)}'s Shelf</h3>
        <span class="text-[11px] font-bold text-[#00d2d3]">Saved &amp; Recent</span>
      </div>
      <div class="flex gap-2.5 overflow-x-auto pb-1">
        ${cardsHtml}
      </div>
    </section>
  `;
}

function renderBookCard(book, isSaved, isInterestMatch = false) {
  const cover = safeImageUrl(book.cover);
  const href = escapeHtml(storyWeaverBookUrl(book.slug));
  const authors = book.authors.length ? escapeHtml(book.authors.join(', ')) : 'Unknown author';
  const illustrators = book.illustrators.length ? escapeHtml(book.illustrators.join(', ')) : '';
  const trimmedTitle = String(book.title ?? '').trim();
  const readLinkContext = trimmedTitle ? `${trimmedTitle} (opens in a new tab)` : '(opens in a new tab)';
  const readLinkAriaLabel = escapeHtml(buildLabelInName('Read on StoryWeaver', readLinkContext));
  return `
    <article class="bg-[#09141e] border-2 ${isInterestMatch ? 'border-emerald-400/50' : 'border-surface-container-highest'} rounded-3xl overflow-hidden flex flex-col" data-book-slug="${escapeHtml(book.slug)}"${isInterestMatch ? ' data-interest-match="true"' : ''}>
      <div class="relative aspect-[4/3] bg-[#0f2334] overflow-hidden">
        <a href="${href}" target="_blank" rel="noopener noreferrer" class="story-library-read-link block w-full h-full" data-slug="${escapeHtml(book.slug)}" aria-label="Read ${escapeHtml(book.title)} on StoryWeaver">
          ${cover
            ? `<img src="${escapeHtml(cover)}" alt="Cover of ${escapeHtml(book.title)}" loading="lazy" class="w-full h-full object-cover" />`
            : `<div class="w-full h-full flex items-center justify-center text-5xl">📖</div>`}
        </a>
        <button
          type="button"
          class="story-library-bookmark-btn absolute top-2.5 right-2.5 w-11 h-11 rounded-full bg-[#050f18]/85 border-2 flex items-center justify-center shadow-md active:scale-95 transition-all ${
            isSaved
              ? 'border-[#ffb961] text-[#ffb961]'
              : 'border-slate-500/80 text-slate-200 hover:text-[#ffb961] hover:border-[#ffb961]/70'
          }"
          data-slug="${escapeHtml(book.slug)}"
          aria-pressed="${isSaved ? 'true' : 'false'}"
          aria-label="${isSaved ? `Remove ${escapeHtml(book.title)} from saved books` : `Bookmark ${escapeHtml(book.title)}`}"
          title="${isSaved ? 'Saved to shelf' : 'Bookmark this book'}"
        >
          ${renderIcon('bookmark', { className: 'text-xl', filled: Boolean(isSaved) })}
        </button>
      </div>
      <div class="p-3 flex flex-col gap-1.5 flex-1">
        <div class="flex items-center gap-1.5 flex-wrap">
          ${book.level ? `<span class="text-[10px] font-black px-2 py-0.5 rounded-full bg-[#00d2d3]/15 text-[#00d2d3] border border-[#00d2d3]/30">Level ${book.level}</span>` : ''}
          ${book.hasAudio ? `<span class="text-[10px] font-black px-2 py-0.5 rounded-full bg-[#ffb961]/15 text-[#ffb961] border border-[#ffb961]/30 inline-flex items-center gap-1">${renderIcon('volume_up', { className: 'text-xs' })}Read-along</span>` : ''}
          ${isInterestMatch ? `<span class="text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-400/35 inline-flex items-center gap-1">${renderIcon('auto_awesome', { className: 'text-xs' })}For you</span>` : ''}
        </div>
        <h3 class="font-headline font-black text-sm text-white leading-tight">${escapeHtml(book.title)}</h3>
        ${book.description ? `<p class="text-[11px] text-slate-400 leading-snug line-clamp-3">${escapeHtml(book.description)}</p>` : ''}
        <p class="text-[10px] text-slate-400 leading-snug mt-auto story-attribution" title="${escapeHtml(storyWeaverAttribution(book))}">
          Written by ${authors}${illustrators ? `, illustrated by ${illustrators}` : ''}.
          ${book.publisher ? `Published by ${escapeHtml(book.publisher)} on ` : 'From '}<a href="${href}" target="_blank" rel="noopener noreferrer" class="underline text-[#00d2d3]">StoryWeaver</a>.
          <a href="${STORYWEAVER_LICENSE.url}" target="_blank" rel="noopener noreferrer license" class="underline">${STORYWEAVER_LICENSE.name}</a>
        </p>
        <a href="${href}" target="_blank" rel="noopener noreferrer" class="story-library-read-link mt-1 w-full py-2 min-h-[44px] rounded-xl bg-linear-to-r from-[#00d2d3] to-primary-container text-surface-container-lowest font-headline font-black text-xs flex items-center justify-center gap-1.5 active:scale-95 transition-all" data-slug="${escapeHtml(book.slug)}" aria-label="${readLinkAriaLabel}">
          ${renderIcon('menu_book', { className: 'text-base' })}
          <span>Read on StoryWeaver</span>
          ${renderIcon('open_in_new', { className: 'text-sm' })}
        </a>
      </div>
    </article>
  `;
}

export function renderStoryLibraryView() {
  const { hero, heroId, prefs, heroTier } = syncLibraryWithActiveHero();
  const heroName = hero?.name || 'Little Hero';
  const personalization = resolveHeroPersonalization(hero, store.getState()?.parentSettings);
  const heroInterests = personalization.interests;
  const avoidTopics = getHouseholdBlockedTopics();
  const catalog = allCatalogBooks();
  const catalogSafety = filterSafeBooks(catalog, { avoidTopics, checkBaseline: false });
  const bookBySlug = buildBookLookup(catalog, prefs);
  const books = visibleBooks(catalog, prefs, heroInterests, libraryState.interestFilterOnly, avoidTopics);
  const savedSet = new Set(prefs.savedSlugs || []);
  const shelf = buildHeroShelfItems(prefs, bookBySlug, avoidTopics);

  if (catalogSafety.hiddenCount > 0 || shelf.hiddenCount > 0) {
    const reasons = [...new Set([...catalogSafety.reasons, ...shelf.reasons])];
    recordLibrarySafetyReasons(reasons, heroId);
  }

  const levelChip = (value, label) => {
    const active = String(prefs.preferredLevel) === String(value);
    return `
    <button type="button" class="story-library-level-btn px-4 py-2 min-h-[44px] rounded-full text-xs font-black border transition-all inline-flex items-center justify-center ${
      active
        ? 'bg-[#00d2d3] text-[#050f18] border-[#00d2d3]'
        : 'bg-surface-container-lowest text-slate-300 border-surface-container-highest'
    }" data-level="${value}" aria-pressed="${active ? 'true' : 'false'}">${label}</button>`;
  };

  const readAlongChip = `
    <button type="button" id="story-library-read-along-btn" class="px-4 py-2 min-h-[44px] rounded-full text-xs font-black border transition-all inline-flex items-center gap-1.5 ${
      prefs.readAlongOnly
        ? 'bg-[#ffb961]/15 text-[#ffb961] border-[#ffb961]/60'
        : 'bg-surface-container-lowest text-slate-300 border-surface-container-highest'
    }" aria-pressed="${prefs.readAlongOnly ? 'true' : 'false'}">
      ${renderIcon('volume_up', { className: 'text-sm' })}
      <span>Read-along</span>
    </button>`;

  const interestSummary = heroInterests.slice(0, 2).join(' & ');
  const interestChip = heroInterests.length > 0 ? `
    <button type="button" id="story-library-interest-btn" class="px-4 py-2 min-h-[44px] rounded-full text-xs font-black border transition-all inline-flex items-center gap-1.5 ${
      libraryState.interestFilterOnly
        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/70'
        : 'bg-surface-container-lowest text-emerald-300/85 border-emerald-500/35 hover:border-emerald-400/60'
    }" aria-pressed="${libraryState.interestFilterOnly ? 'true' : 'false'}">
      ${renderIcon('auto_awesome', { className: 'text-sm' })}
      <span>Interests: ${escapeHtml(interestSummary)}</span>
    </button>` : '';

  const canLoadMore = !libraryState.totalPages || libraryState.nextPage <= libraryState.totalPages;
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  const shelfHtml = renderHeroShelf(heroName, shelf.items);
  const emptyMessage = catalogSafety.hiddenCount > 0
    ? (canLoadMore
        ? 'Some books are tucked away for your family. Tap "More books" or try another reading level to find more stories!'
        : 'Some books are tucked away for your family. Try another reading level or ask a grown-up to help pick a new shelf!')
    : 'No books match these filters yet. Tap "More books" or try another level.';

  const backTarget = store.getSubViewReturnTarget('story_library');

  return `
    <div class="min-h-screen bg-[#050f18] px-3 pt-3 sm:px-6 sm:pt-5 flex flex-col gap-4 pb-safe-28">
      <header class="flex flex-wrap items-center gap-3">
        <button type="button" id="story-library-back-btn" class="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#16202e] hover:bg-[#1c283a] border border-slate-700/80 text-white font-semibold text-xs sm:text-sm min-h-[44px] active:scale-95 transition-colors cursor-pointer shrink-0"><span aria-hidden="true" class="text-[#34d399] font-black">←</span> <span>${escapeHtml(backTarget.label)}</span></button>
        <div class="min-w-0">
          <h2 class="font-headline font-black text-xl sm:text-2xl text-white">Picture Book Library</h2>
          <p class="text-xs font-bold text-[#00d2d3]">Picked for ${escapeHtml(heroName)} · Level ${heroTier}${interestSummary ? ` · ${escapeHtml(interestSummary)}` : ''}</p>
        </div>
      </header>

      <div class="flex gap-2 flex-wrap items-center">
        ${levelChip('all', 'All books')}
        ${[1, 2, 3].map(l => levelChip(l, LEVEL_LABELS[l])).join('')}
        ${readAlongChip}
        ${interestChip}
      </div>

      ${isOffline ? `<p ${statusLiveRegionAttrs()} class="text-xs text-[#ffb961] font-bold">You're offline. You can browse the shelf, but opening a book needs the internet.</p>` : ''}

      ${shelfHtml}

      <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
        ${books.length
          ? books.map(book => renderBookCard(book, savedSet.has(book.slug), heroInterests.length > 0 && matchesHeroInterests(book, heroInterests))).join('')
          : `<div id="story-library-empty-state" role="status" class="col-span-full bg-[#09141e] border border-surface-container-highest rounded-3xl p-6 text-center flex flex-col items-center gap-3">
              <span class="text-3xl" aria-hidden="true">📚</span>
              <p class="font-headline font-black text-base text-white">No books on this shelf right now</p>
              <p class="text-xs text-slate-300 max-w-md">${escapeHtml(emptyMessage)}</p>
              <button id="story-library-reset-filters-btn" type="button" class="mt-1 px-5 py-2.5 min-h-[44px] rounded-full bg-[#00d2d3] text-[#050f18] font-headline font-black text-xs inline-flex items-center justify-center gap-1.5 active:scale-95 transition-all">
                Reset filters
              </button>
            </div>`}
      </div>

      <div class="flex flex-col items-center gap-2">
        ${canLoadMore ? `
          <button id="story-library-more-btn" type="button" class="px-5 py-2.5 min-h-[44px] rounded-2xl bg-[#0f2334] text-[#00d2d3] border border-[#00d2d3]/40 font-headline font-black text-sm active:scale-95 transition-all ${libraryState.loading ? 'opacity-60' : ''}" ${libraryState.loading ? 'disabled' : ''}>
            ${libraryState.loading ? 'Looking for books…' : 'More books'}
          </button>` : ''}
        ${libraryState.error ? `<p ${alertLiveRegionAttrs()} class="text-xs text-[#ffb961]">${escapeHtml(libraryState.error)}</p>` : ''}
      </div>

      <footer class="text-[10px] text-muted-accessible leading-relaxed border-t border-surface-container-highest pt-3">
        Stories, illustrations and covers come from <a href="${STORYWEAVER_ORIGIN}" target="_blank" rel="noopener noreferrer" class="underline">StoryWeaver</a>,
        a Pratham Books platform, and are shared under the
        <a href="${STORYWEAVER_LICENSE.url}" target="_blank" rel="noopener noreferrer license" class="underline">Creative Commons Attribution 4.0 license</a>.
        Each book's credits are shown on its card. Little Heroes doesn't change the stories.
      </footer>
    </div>
  `;
}

export async function loadMoreStoryWeaverBooks(fetchImpl = globalThis.fetch) {
  const { heroId, prefs } = syncLibraryWithActiveHero();
  if (libraryState.loading) return;
  const token = ++libraryState.requestToken;
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  libraryState.abortController = controller;
  libraryState.loading = true;
  libraryState.error = '';
  store.notify();
  const isCurrentRequest = () =>
    libraryState.requestToken === token &&
    libraryState.heroId === heroId &&
    (store.getState()?.selectedHero?.id || '') === heroId;
  try {
    const avoidTopics = getHouseholdBlockedTopics();
    const level = prefs.preferredLevel === 'all' ? '' : `&level=${encodeURIComponent(prefs.preferredLevel)}`;
    const audioOnly = prefs.readAlongOnly ? '&audioOnly=1' : '';
    const topicsParam = avoidTopics.length > 0 ? `&avoidTopics=${encodeURIComponent(avoidTopics.join(','))}` : '';
    const init = controller ? { signal: controller.signal } : {};
    const resp = await tracedFetch(apiUrl(`/api/storyweaver/books?page=${libraryState.nextPage}${level}${audioOnly}${topicsParam}`), init, fetchImpl);
    if (!isCurrentRequest()) return;
    const json = await resp.json().catch(() => ({}));
    if (!isCurrentRequest()) return;
    if (!resp.ok || !json.ok) throw new Error(json.error || 'StoryWeaver is unreachable right now.');
    const liveSafety = filterSafeBooks(Array.isArray(json.books) ? json.books : [], {
      avoidTopics,
      checkBaseline: true
    });
    if (!isCurrentRequest()) return;
    libraryState.liveBooks.push(...liveSafety.books);
    const serverReasons = Array.isArray(json.safetyReasons) ? json.safetyReasons : [];
    const combinedReasons = [...new Set([...serverReasons, ...liveSafety.reasons])];
    if (combinedReasons.length > 0) {
      recordLibrarySafetyReasons(combinedReasons, heroId);
    }
    libraryState.totalPages = json.totalPages || libraryState.totalPages;
    const returnedPage = Number(json.page);
    libraryState.nextPage = Math.max(libraryState.nextPage + 1, Number.isFinite(returnedPage) && returnedPage > 0 ? returnedPage + 1 : libraryState.nextPage + 1);
  } catch (err) {
    if (err?.name === 'AbortError' || controller?.signal?.aborted || !isCurrentRequest()) {
      return;
    }
    libraryState.error = "Couldn't reach StoryWeaver just now. The books on the shelf still work.";
  } finally {
    if (libraryState.abortController === controller) {
      libraryState.abortController = null;
    }
    if (isCurrentRequest()) {
      libraryState.loading = false;
      store.notify();
    }
  }
}

export function attachStoryLibraryListeners() {
  const { heroId, prefs } = syncLibraryWithActiveHero();
  const catalog = allCatalogBooks();
  const bookBySlug = buildBookLookup(catalog, prefs);

  document.getElementById('story-library-back-btn')?.addEventListener('click', () => {
    Sound.bloop();
    store.returnFromSubView('story_library');
  });

  document.querySelectorAll('.story-library-level-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      Sound.bloop();
      const next = btn.getAttribute('data-level') || 'all';
      const current = store.getPictureBookLibrary(heroId);
      if (next !== String(current.preferredLevel)) {
        resetLivePagination();
        store.setPictureBookLibraryPrefs(heroId, { preferredLevel: next });
      }
    });
  });

  document.getElementById('story-library-read-along-btn')?.addEventListener('click', () => {
    Sound.bloop();
    const current = store.getPictureBookLibrary(heroId);
    resetLivePagination();
    store.setPictureBookLibraryPrefs(heroId, { readAlongOnly: !current.readAlongOnly });
  });

  document.getElementById('story-library-interest-btn')?.addEventListener('click', () => {
    Sound.bloop();
    libraryState.interestFilterOnly = !libraryState.interestFilterOnly;
    store.notify();
  });

  document.querySelectorAll('.story-library-bookmark-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      Sound.bloop();
      const slug = btn.getAttribute('data-slug') || '';
      if (slug) store.toggleSavedPictureBook(slug, heroId);
    });
  });

  document.querySelectorAll('.story-library-read-link').forEach(link => {
    link.addEventListener('click', () => {
      const slug = link.getAttribute('data-slug') || '';
      if (!slug) return;
      const book = bookBySlug.get(slug);
      store.recordPictureBookOpen(
        book || { slug, title: fallbackTitleFromSlug(slug), level: null, cover: '', hasAudio: false },
        heroId
      );
    });
  });

  document.getElementById('story-library-reset-filters-btn')?.addEventListener('click', () => {
    Sound.bloop();
    libraryState.interestFilterOnly = false;
    resetLivePagination();
    const resetResult = store.resetPictureBookLibraryPrefs(heroId);
    if (!resetResult) store.notify();
  });

  document.getElementById('story-library-more-btn')?.addEventListener('click', () => {
    Sound.bloop();
    loadMoreStoryWeaverBooks();
  });
}

export function __resetStoryLibraryStateForTests() {
  abortPendingLibraryFetch();
  Object.assign(libraryState, {
    heroId: null,
    liveBooks: [],
    nextPage: 1,
    totalPages: null,
    loading: false,
    error: '',
    interestFilterOnly: false,
    abortController: null
  });
}
