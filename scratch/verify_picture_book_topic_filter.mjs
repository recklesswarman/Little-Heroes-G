// Verifies shared client & server topic filtering for Picture Book Library:
// - shared/storyweaver/safety.js matcher (title, description, hyphen-normalized slug, baseline terms)
// - StoryLibraryView catalog, Saved & Recent shelf (including metadata-less slugs), empty state, CC BY 4.0 credits
// - server/storyweaverService.js proxy filtering, upstream raw-page caching, private Cache-Control, bounded page advancement
// - vite.config.js SW cache bypass when avoidTopics is sent
// - StoryControlsPanel updated copy & reason-code-only safety log recording
// Run: LITTLE_HEROES_OFFLINE_TESTS=1 node scratch/verify_picture_book_topic_filter.mjs
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

const safety = await import('../shared/storyweaver/safety.js');
const { SAFETY_KINDS } = await import('../shared/storyEngine/controls.js');
const swService = await import('../server/storyweaverService.js');
const { store } = await import('../src/state/store.js');
const {
  renderStoryLibraryView,
  visibleBooks,
  loadMoreStoryWeaverBooks,
  __resetStoryLibraryStateForTests
} = await import('../src/views/StoryLibraryView.js');
const { renderStoryControlsTab } = await import('../src/views/StoryControlsPanel.js');

const makeRawBook = (overrides = {}) => ({
  id: 20001,
  slug: '20001-sunny-garden-day',
  title: 'Sunny Garden Day',
  language: 'English',
  level: '2',
  description: 'A cheerful afternoon planting seeds in the backyard.',
  coverImage: {
    sizes: [1, 2, 3, 4].map((n) => ({
      url: `https://storage.googleapis.com/static.storyweaver.org.in/illustration_crops/20001/size${n}/cover.jpg`
    }))
  },
  authors: [{ name: 'Asha Rao' }],
  illustrators: [{ name: 'Dev Patel' }],
  publisher: { name: 'Pratham Books' },
  isAudio: true,
  ...overrides
});

console.log('\n--- Shared Picture Book Topic Filter ---');

await test('shared/storyweaver/safety.js matches title, description, hyphen-normalized slug, and baseline terms', () => {
  assert.deepEqual(safety.normalizeBlockedBookTopics([' Spiders ', 'spiders', 'a', 'big clowns, ghosts']), ['spiders', 'big clowns', 'ghosts']);
  assert.equal(safety.normalizeBookSlugText('98765-friendly-spider-parade'), 'friendly spider parade');

  // Matches title
  assert.deepEqual(
    safety.checkBookSafety({ slug: '100-nice', title: 'The Big Spider', description: 'Garden walk' }, { avoidTopics: ['spider'] }),
    { ok: false, reason: 'avoid-topic' }
  );
  // Matches description
  assert.deepEqual(
    safety.checkBookSafety({ slug: '101-nice', title: 'Garden Walk', description: 'Looking for tiny spiders on leaves' }, { avoidTopics: ['spiders'] }),
    { ok: false, reason: 'avoid-topic' }
  );
  // Matches hyphen-normalized slug even when title/description are absent
  assert.deepEqual(
    safety.checkBookSafety({ slug: '54321-friendly-spider-parade' }, { avoidTopics: ['spider parade'] }),
    { ok: false, reason: 'avoid-topic' }
  );
  assert.deepEqual(
    safety.checkBookSafety('54321-friendly-spider-parade', { avoidTopics: ['spider'] }),
    { ok: false, reason: 'avoid-topic' }
  );
  // Baseline blocked story terms checked when checkBaseline: true, returning reason code only
  const baselineHit = safety.checkBookSafety(
    { slug: '777-midnight-zombie-chase', title: 'Midnight Zombie Chase', description: 'A chase' },
    { avoidTopics: [], checkBaseline: true }
  );
  assert.equal(baselineHit.ok, false);
  assert.equal(baselineHit.reason, 'blocked-term');
  assert.ok(!baselineHit.reason.includes('zombie'), 'reason code never leaks blocked term');

  // Safe book passes
  assert.deepEqual(
    safety.checkBookSafety({ slug: '102-rainy-day', title: 'Rainy Day Puddles', description: 'Splashing in boots.' }, { avoidTopics: ['spiders'], checkBaseline: true }),
    { ok: true, reason: '' }
  );
});

await test('StoryLibraryView immediately hides matching catalog books, saved slugs without metadata, and recent books without reload', () => {
  __resetStoryLibraryStateForTests();
  store.setUnifiedBlockedTopics([]);
  store.clearStorySafetyLog();

  const hero = store.addHero({ name: 'Maya', gameDifficulty: 'medium' });
  store.switchHero(hero.id);
  store.setPictureBookLibraryPrefs(hero.id, { preferredLevel: 'all', readAlongOnly: false });

  // Save a seed book ("Ammachi's Amazing Machines") and a metadata-less slug ("99123-friendly-spider-friends")
  store.toggleSavedPictureBook('10118-ammachi-s-amazing-machines', hero.id);
  store.toggleSavedPictureBook('99123-friendly-spider-friends', hero.id);
  // Record a recently opened book with "butterfly" in its title
  store.recordPictureBookOpen({
    slug: '11627-a-butterfly-smile',
    title: 'A Butterfly Smile',
    level: 3,
    cover: '',
    hasAudio: false
  }, hero.id);

  // Before blocking: all three are visible
  const beforeHtml = renderStoryLibraryView();
  assert.ok(beforeHtml.includes('10118-ammachi-s-amazing-machines'), 'seed book visible before blocking');
  assert.ok(beforeHtml.includes('99123-friendly-spider-friends'), 'saved metadata-less slug visible before blocking');
  assert.ok(beforeHtml.includes('11627-a-butterfly-smile'), 'recent book visible before blocking');

  // Parent adds blocked topics via store (same path as StoryControlsPanel)
  store.addBlockedTopic('machines');
  store.addBlockedTopic('spider');
  store.addBlockedTopic('butterfly');

  // visibleBooks filters matching books
  const filtered = visibleBooks(
    [
      { slug: '10118-ammachi-s-amazing-machines', title: "Ammachi's Amazing Machines", description: 'Simple machines', level: 2, hasAudio: true },
      { slug: '16411-too-big-too-small', title: 'Too Big! Too Small!', description: 'Growing up', level: 1, hasAudio: true }
    ],
    { preferredLevel: 'all', readAlongOnly: false },
    [],
    false,
    store.getUnifiedBlockedTopics()
  );
  assert.deepEqual(filtered.map((b) => b.slug), ['16411-too-big-too-small']);

  // Re-render without reloading app -> all three matching items hidden from catalog and shelf
  const afterHtml = renderStoryLibraryView();
  assert.ok(!afterHtml.includes('10118-ammachi-s-amazing-machines'), 'blocked seed book hidden from catalog and shelf');
  assert.ok(!afterHtml.includes('99123-friendly-spider-friends'), 'blocked saved slug without metadata hidden from shelf');
  assert.ok(!afterHtml.includes('11627-a-butterfly-smile'), 'blocked recent book hidden from shelf');
  assert.ok(!afterHtml.includes('id="story-library-hero-shelf"'), 'shelf hides when all saved/recent items are filtered');
  // CC BY 4.0 attribution and visible books remain intact
  assert.ok(afterHtml.includes('16411-too-big-too-small'), 'unrelated safe seed book stays visible');
  assert.ok(afterHtml.includes('https://creativecommons.org/licenses/by/4.0/'), 'CC BY 4.0 license link preserved');
  assert.ok(afterHtml.includes('Written by'), 'CC BY 4.0 author credits preserved');

  // Safety log records reason-code-only entry without storing blocked words
  assert.ok(SAFETY_KINDS.includes('library-book-filtered'));
  const log = store.getStorySafetyLog();
  assert.ok(log.some((e) => e.kind === 'library-book-filtered' && e.reason === 'avoid-topic'), 'records library-book-filtered reason code');
  const logJson = JSON.stringify(log).toLowerCase();
  for (const forbidden of ['machines', 'spider', 'butterfly', 'ammachi']) {
    assert.ok(!logJson.includes(forbidden), `safety log must not contain "${forbidden}"`);
  }

  store.setUnifiedBlockedTopics([]);
});

await test('StoryLibraryView shows a clear child-friendly empty state when filters leave no visible books', () => {
  __resetStoryLibraryStateForTests();
  store.setUnifiedBlockedTopics([]);
  const hero = store.addHero({ name: 'Eli', gameDifficulty: 'medium' });
  store.switchHero(hero.id);
  store.setPictureBookLibraryPrefs(hero.id, { preferredLevel: '3', readAlongOnly: true });

  // Block common words that match any Level 3 read-along seed books so 0 books remain
  store.setUnifiedBlockedTopics(['the', 'and', 'story', 'book', 'for']);
  const html = renderStoryLibraryView();
  assert.ok(html.includes('id="story-library-empty-state"'), 'renders empty state container');
  assert.ok(html.includes('No books on this shelf right now'), 'shows child-friendly empty state headline');
  assert.ok(!html.includes('story-library-bookmark-btn'), 'no book cards rendered');

  store.setUnifiedBlockedTopics([]);
});

await test('loadMoreStoryWeaverBooks sends avoidTopics query param, respects server-advanced page, and filters locally', async () => {
  __resetStoryLibraryStateForTests();
  store.setUnifiedBlockedTopics(['spiders']);
  store.clearStorySafetyLog();

  const hero = store.addHero({ name: 'Nora', gameDifficulty: 'medium' });
  store.switchHero(hero.id);
  store.setPictureBookLibraryPrefs(hero.id, { preferredLevel: '2', readAlongOnly: false });

  const requestedUrls = [];
  const fakeFetch = async (url) => {
    const parsed = new URL(String(url), 'http://localhost');
    requestedUrls.push(parsed);
    return {
      ok: true,
      json: async () => ({
        ok: true,
        page: 3, // server advanced across 2 extra upstream pages
        totalPages: 5,
        filteredCount: 4,
        safetyReasons: ['avoid-topic'],
        books: [
          {
            id: 30001,
            slug: '30001-safe-cloud-boat',
            title: 'Safe Cloud Boat',
            level: 2,
            description: 'Floating across fluffy clouds.',
            authors: ['Test Author'],
            illustrators: [],
            publisher: 'Pratham Books',
            cover: '',
            hasAudio: false
          },
          {
            // Even if a stale cache returned a blocked book, browser filter catches it locally
            id: 30002,
            slug: '30002-sneaky-spiders',
            title: 'Sneaky Spiders',
            level: 2,
            description: 'Spiders in the shed.',
            authors: ['Test Author'],
            illustrators: [],
            publisher: 'Pratham Books',
            cover: '',
            hasAudio: false
          }
        ]
      })
    };
  };

  await loadMoreStoryWeaverBooks(fakeFetch);
  assert.equal(requestedUrls.length, 1);
  assert.equal(requestedUrls[0].searchParams.get('page'), '1');
  assert.equal(requestedUrls[0].searchParams.get('avoidTopics'), 'spiders');

  const html = renderStoryLibraryView();
  assert.ok(html.includes('30001-safe-cloud-boat'), 'safe live book is rendered');
  assert.ok(!html.includes('30002-sneaky-spiders'), 'blocked live book is filtered locally too');

  // Next "More books" click starts at page 4 (past server-advanced page 3)
  await loadMoreStoryWeaverBooks(fakeFetch);
  assert.equal(requestedUrls[1].searchParams.get('page'), '4');

  store.setUnifiedBlockedTopics([]);
});

await test('StoryWeaver proxy filters household topics + baseline terms, sets Cache-Control: private, no-store, and preserves raw-page cache', async () => {
  swService.__clearStoryWeaverCacheForTests();
  let upstreamCalls = 0;

  const page1Books = [
    makeRawBook({ id: 21001, slug: '21001-sunny-garden', title: 'Sunny Garden', description: 'Planting flowers.' }),
    makeRawBook({ id: 21002, slug: '21002-friendly-spiders', title: 'Friendly Spiders', description: 'Webs in the barn.' }),
    makeRawBook({ id: 21003, slug: '21003-zombie-night', title: 'Zombie Night', description: 'A zombie story.' }),
    makeRawBook({ id: 21004, slug: '21004-rainy-boots', title: 'Rainy Boots', description: 'Jumping in puddles.' })
  ];

  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const parsed = new URL(String(url));
    assert.equal(parsed.hostname, 'storyweaver.org.in');
    upstreamCalls += 1;
    return {
      ok: true,
      json: async () => ({ ok: true, metadata: { page: 1, totalPages: 1 }, data: page1Books })
    };
  };

  try {
    // 1. Request WITH household avoidTopics -> removes spiders + zombie, returns private, no-store
    const headers1 = {};
    let status1 = 0;
    let body1 = null;
    const res1 = {
      setHeader(k, v) { headers1[k] = v; },
      status(c) { status1 = c; return this; },
      json(d) { body1 = d; }
    };
    await swService.handleStoryWeaverBooksRequest({ query: { level: '2', page: '1', avoidTopics: 'spiders' } }, res1);
    assert.equal(status1, 200);
    assert.equal(headers1['Cache-Control'], 'private, no-store');
    assert.deepEqual(body1.books.map((b) => b.slug), ['21001-sunny-garden', '21004-rainy-boots']);
    assert.equal(upstreamCalls, 1);

    // 2. Request WITHOUT household topics -> reuses same raw-page cache (upstreamCalls stays 1),
    //    still filters baseline blocked term ("zombie"), keeps spiders, returns public cache header
    const headers2 = {};
    let status2 = 0;
    let body2 = null;
    const res2 = {
      setHeader(k, v) { headers2[k] = v; },
      status(c) { status2 = c; return this; },
      json(d) { body2 = d; }
    };
    await swService.handleStoryWeaverBooksRequest({ query: { level: '2', page: '1' } }, res2);
    assert.equal(status2, 200);
    assert.equal(headers2['Cache-Control'], 'public, max-age=3600');
    assert.deepEqual(body2.books.map((b) => b.slug), ['21001-sunny-garden', '21002-friendly-spiders', '21004-rainy-boots']);
    assert.equal(upstreamCalls, 1, 'raw-page cache is shared across different household topic filters');
  } finally {
    globalThis.fetch = realFetch;
  }
});

await test('StoryWeaver proxy advances up to 2 additional upstream pages when topic filtering removes most/all books', async () => {
  swService.__clearStoryWeaverCacheForTests();
  const fetchedPages = [];

  const pages = {
    1: [
      makeRawBook({ id: 41001, slug: '41001-spider-1', title: 'Spider One', description: 'Spiders' }),
      makeRawBook({ id: 41002, slug: '41002-spider-2', title: 'Spider Two', description: 'Spiders' })
    ],
    2: [
      makeRawBook({ id: 42001, slug: '42001-spider-3', title: 'Spider Three', description: 'Spiders' }),
      makeRawBook({ id: 42002, slug: '42002-spider-4', title: 'Spider Four', description: 'Spiders' })
    ],
    3: [
      makeRawBook({ id: 43001, slug: '43001-happy-cloud', title: 'Happy Cloud', description: 'A gentle cloud' }),
      makeRawBook({ id: 43002, slug: '43002-spider-5', title: 'Spider Five', description: 'Spiders' })
    ],
    4: [
      makeRawBook({ id: 44001, slug: '44001-should-not-fetch', title: 'Page Four Book', description: 'Beyond 2 extra pages' })
    ]
  };

  const fakeFetch = async (url) => {
    const parsed = new URL(String(url));
    const pageNum = Number(parsed.searchParams.get('page'));
    fetchedPages.push(pageNum);
    return {
      ok: true,
      json: async () => ({ ok: true, metadata: { page: pageNum, totalPages: 4 }, data: pages[pageNum] || [] })
    };
  };

  const result = await swService.searchStoryWeaverBooks({ level: 2, page: 1, avoidTopics: ['spider'] }, fakeFetch);
  assert.deepEqual(fetchedPages, [1, 2, 3], 'fetches initial page + at most 2 extra upstream pages');
  assert.equal(result.page, 3);
  assert.equal(result.totalPages, 4);
  assert.deepEqual(result.books.map((b) => b.slug), ['43001-happy-cloud']);
  assert.equal(result.filteredCount, 5);
  assert.deepEqual(result.safetyReasons, ['avoid-topic']);
});

await test('vite.config.js bypasses SW StaleWhileRevalidate cache when avoidTopics is sent', () => {
  const cfg = fs.readFileSync(new URL('../vite.config.js', import.meta.url), 'utf8');
  assert.ok(
    cfg.includes("url.pathname.endsWith('/api/storyweaver/books') && !url.searchParams.has('avoidTopics')"),
    'SW runtimeCaching must bypass lh-storyweaver-api when avoidTopics query param is present'
  );
});

await test('StoryControlsPanel copy states blocked topics apply to Stories, Picture Book Library, and Rex and renders library safety log events', () => {
  store.state.parentSettings = {
    ...store.state.parentSettings,
    storySafetyLog: [{ t: Date.now(), kind: 'library-book-filtered', heroId: store.state.selectedHero?.id || '', reason: 'avoid-topic' }]
  };
  const html = renderStoryControlsTab();
  assert.ok(html.includes('Stories, Picture Book Library &amp; Rex'), 'label mentions Stories, Picture Book Library & Rex');
  assert.ok(html.includes('Picture Book Library, and Rex'), 'description mentions Picture Book Library alongside stories and Rex');
  assert.ok(html.includes('Picture Book Library hid books matching a safety filter'), 'safety log renders human-readable label for library-book-filtered');
});

console.log(`\nTEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
if (failed > 0) process.exit(1);
process.exit(0);
