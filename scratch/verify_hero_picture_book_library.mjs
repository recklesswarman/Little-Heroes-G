// Verifies hero-scoped Picture Book Library: reading tier mapping, Read-along filter,
// per-hero bookmarks & recent history isolation, pagination reset on hero switch,
// homework readingSessions exclusion, audioOnly=1 proxy filtering, and 78-key invariant.
// Run: node scratch/verify_hero_picture_book_library.mjs
import './setup_mock_env.js';
import assert from 'assert';

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failed++;
    console.log(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

const {
  PICTURE_BOOK_SAVED_MAX,
  PICTURE_BOOK_RECENT_MAX,
  defaultReadingLevelForHero,
  normalizePictureBookLibrary,
  mergePictureBookLibrary
} = await import('../shared/storyweaver/library.js');
const { summarizeHeroWeek } = await import('../shared/familyInsights.js');
const swService = await import('../server/storyweaverService.js');
const { store } = await import('../src/state/store.js');
const {
  renderStoryLibraryView,
  loadMoreStoryWeaverBooks,
  __resetStoryLibraryStateForTests
} = await import('../src/views/StoryLibraryView.js');

console.log('\n--- Hero-Scoped Picture Book Library ---');

await test('preserves exact 78 top-level keys on initial store.getState() and adds zero new top-level keys', () => {
  const initialKeys = Object.keys(store.getState());
  assert.equal(initialKeys.length, 78);
  store.setPictureBookLibraryPrefs(store.state.selectedHero.id, { preferredLevel: '2', readAlongOnly: true });
  store.toggleSavedPictureBook('10118-ammachi-s-amazing-machines');
  store.recordPictureBookOpen({
    slug: '10118-ammachi-s-amazing-machines',
    title: "Ammachi's Amazing Machines",
    level: 2,
    cover: '',
    hasAudio: true
  });
  assert.equal(Object.keys(store.getState()).length, 78);
});

await test('maps reading tier from storyProfile.ageBand with fallback to gameDifficulty', () => {
  assert.equal(defaultReadingLevelForHero({ storyProfile: { ageBand: '3-4' }, gameDifficulty: 'hard' }), 1);
  assert.equal(defaultReadingLevelForHero({ storyProfile: { ageBand: '7-8' }, gameDifficulty: 'easy' }), 3);
  assert.equal(defaultReadingLevelForHero({ storyProfile: { ageBand: '5-6' }, gameDifficulty: 'medium' }), 2);
  assert.equal(defaultReadingLevelForHero({ storyProfile: { ageBand: '5-6' }, gameDifficulty: 'easy' }), 1);
  assert.equal(defaultReadingLevelForHero({ storyProfile: { ageBand: '5-6' }, gameDifficulty: 'hard' }), 3);
  assert.equal(defaultReadingLevelForHero({ gameDifficulty: 'easy' }), 1);
  assert.equal(defaultReadingLevelForHero({ gameDifficulty: 'medium' }), 2);
  assert.equal(defaultReadingLevelForHero({ gameDifficulty: 'hard' }), 3);
  assert.equal(defaultReadingLevelForHero(null), 2);
});

await test('normalizes pictureBookLibrary bounds (savedSlugs<=30, recentlyOpened<=20) and merges cloud history', () => {
  const manySaved = Array.from({ length: 40 }, (_, i) => `${1000 + i}-book-${i}`);
  const manyRecent = Array.from({ length: 30 }, (_, i) => ({
    slug: `${2000 + i}-recent-${i}`,
    title: `Recent Book ${i}`,
    level: (i % 3) + 1,
    cover: `https://storage.googleapis.com/static.storyweaver.org.in/illustration_crops/${i}/size4/a.jpg`,
    hasAudio: i % 2 === 0,
    openedAt: 1700000000000 + i * 1000
  }));

  const norm = normalizePictureBookLibrary(
    { preferredLevel: '2', readAlongOnly: false, savedSlugs: ['bad slug', ...manySaved], recentlyOpened: manyRecent },
    { gameDifficulty: 'easy' }
  );
  assert.equal(norm.preferredLevel, '2');
  assert.equal(norm.readAlongOnly, false);
  assert.equal(norm.savedSlugs.length, PICTURE_BOOK_SAVED_MAX);
  assert.equal(norm.recentlyOpened.length, PICTURE_BOOK_RECENT_MAX);

  const merged = mergePictureBookLibrary(
    {
      preferredLevel: '1',
      readAlongOnly: true,
      savedSlugs: ['16411-too-big-too-small'],
      recentlyOpened: [{ slug: '16411-too-big-too-small', title: 'Too Big! Too Small!', level: 1, cover: '', hasAudio: true, openedAt: 1000 }]
    },
    {
      preferredLevel: '2',
      readAlongOnly: false,
      savedSlugs: ['10118-ammachi-s-amazing-machines'],
      recentlyOpened: [{ slug: '10118-ammachi-s-amazing-machines', title: "Ammachi's Amazing Machines", level: 2, cover: '', hasAudio: true, openedAt: 2000 }]
    },
    { gameDifficulty: 'medium' }
  );
  assert.equal(merged.preferredLevel, '2');
  assert.equal(merged.readAlongOnly, false);
  assert.deepEqual(merged.savedSlugs, ['10118-ammachi-s-amazing-machines']);
  assert.deepEqual(merged.recentlyOpened.map(r => r.slug), ['10118-ammachi-s-amazing-machines', '16411-too-big-too-small']);
});

await test('easy hero defaults to Level 1 + Read-along enabled; hard hero defaults to Level 3 + Read-along disabled', () => {
  __resetStoryLibraryStateForTests();
  const toddler = store.addHero({ name: 'Mia', gameDifficulty: 'easy' });
  const bigKid = store.addHero({ name: 'Leo', gameDifficulty: 'hard' });

  // Switch to toddler (easy)
  store.switchHero(toddler.id);
  const toddlerPrefs = store.getPictureBookLibrary(toddler.id);
  assert.equal(toddlerPrefs.preferredLevel, '1');
  assert.equal(toddlerPrefs.readAlongOnly, true);

  const htmlToddler = renderStoryLibraryView();
  assert.ok(htmlToddler.includes('Picked for Mia · Level 1'), 'shows hero-specific subtitle');
  assert.ok(htmlToddler.includes('data-level="1" aria-pressed="true"'), 'Level 1 chip is active');
  assert.ok(htmlToddler.includes('id="story-library-read-along-btn"') && htmlToddler.includes('aria-pressed="true"'), 'Read-along chip is active');
  assert.ok(htmlToddler.includes('16411-too-big-too-small'), 'shows Level 1 read-along seed book');
  assert.ok(!htmlToddler.includes('59108-the-girl-who-could-not-stop-laughing'), 'does not show Level 3 non-audio book');

  // Bookmark & open a book for Mia
  const toggleRes = store.toggleSavedPictureBook('16411-too-big-too-small', toddler.id);
  assert.equal(toggleRes.saved, true);
  store.recordPictureBookOpen({
    slug: '48016-gappu-can-t-dance',
    title: "Gappu Can't Dance",
    level: 1,
    cover: '',
    hasAudio: true
  }, toddler.id);

  const htmlToddlerWithShelf = renderStoryLibraryView();
  assert.ok(htmlToddlerWithShelf.includes("Mia's Shelf"), 'renders Mia shelf');
  assert.ok(htmlToddlerWithShelf.includes('Too Big! Too Small!'));
  assert.ok(htmlToddlerWithShelf.includes("Gappu Can&#39;t Dance") || htmlToddlerWithShelf.includes("Gappu Can't Dance"));

  // Switch to older sibling (hard)
  store.switchHero(bigKid.id);
  const bigKidPrefs = store.getPictureBookLibrary(bigKid.id);
  assert.equal(bigKidPrefs.preferredLevel, '3');
  assert.equal(bigKidPrefs.readAlongOnly, false);
  assert.deepEqual(bigKidPrefs.savedSlugs, []);
  assert.deepEqual(bigKidPrefs.recentlyOpened, []);

  const htmlBigKid = renderStoryLibraryView();
  assert.ok(htmlBigKid.includes('Picked for Leo · Level 3'));
  assert.ok(htmlBigKid.includes('data-level="3" aria-pressed="true"'), 'Level 3 chip is active');
  assert.ok(htmlBigKid.includes('59108-the-girl-who-could-not-stop-laughing'), 'shows Level 3 seed book');
  assert.ok(!htmlBigKid.includes("Mia's Shelf"), 'does not leak toddler shelf into older sibling');
  assert.ok(!htmlBigKid.includes('id="story-library-hero-shelf"'), 'hides empty shelf for Leo');

  // Bookmark for Leo and verify Mia's saved book is still intact after switching back
  store.toggleSavedPictureBook('59108-the-girl-who-could-not-stop-laughing', bigKid.id);
  store.switchHero(toddler.id);
  assert.deepEqual(store.getPictureBookLibrary(toddler.id).savedSlugs, ['16411-too-big-too-small']);
  assert.equal(store.getPictureBookLibrary(toddler.id).recentlyOpened[0].slug, '48016-gappu-can-t-dance');

  // Unbookmark works and persists
  const untoggle = store.toggleSavedPictureBook('16411-too-big-too-small', toddler.id);
  assert.equal(untoggle.saved, false);
  assert.deepEqual(store.getPictureBookLibrary(toddler.id).savedSlugs, []);
});

await test('recording a picture book open does NOT write to taskCompletionLogs or increment homework readingSessions', () => {
  const hero = store.state.selectedHero;
  const beforeLogs = (store.state.taskCompletionLogs || []).length;
  store.recordPictureBookOpen({
    slug: '10118-ammachi-s-amazing-machines',
    title: "Ammachi's Amazing Machines",
    level: 2,
    cover: 'https://storage.googleapis.com/static.storyweaver.org.in/illustration_crops/712718/size4/9afb2c00f7a211ff4c8699e66ca7db0b.jpg',
    hasAudio: true
  }, hero.id);

  assert.equal((store.state.taskCompletionLogs || []).length, beforeLogs, 'taskCompletionLogs untouched');
  const summary = summarizeHeroWeek(store.getState(), hero);
  assert.equal(summary.readingSessions, 0, 'homework readingSessions remains 0');
});

await test('switching heroes resets live pagination and passes audioOnly=1 when Read-along is active', async () => {
  __resetStoryLibraryStateForTests();
  const h1 = store.addHero({ name: 'Sam', gameDifficulty: 'easy' });
  const h2 = store.addHero({ name: 'Alex', gameDifficulty: 'hard' });
  assert.notEqual(h1.id, h2.id, 'two heroes added back-to-back get different ids');
  store.switchHero(h1.id);

  const requestedUrls = [];
  const fakeFetch = async (url) => {
    requestedUrls.push(String(url));
    return {
      ok: true,
      json: async () => ({
        ok: true,
        page: 1,
        totalPages: 5,
        books: [{
          id: 99999,
          slug: '99999-live-audio-book',
          title: 'Live Audio Story',
          level: 1,
          authors: ['Test Author'],
          illustrators: [],
          publisher: 'Pratham Books',
          cover: '',
          hasAudio: true
        }]
      })
    };
  };

  await loadMoreStoryWeaverBooks(fakeFetch);
  assert.ok(requestedUrls[0].includes('page=1'), 'first request uses page=1');
  assert.ok(requestedUrls[0].includes('level=1'), 'first request uses hero level=1');
  assert.ok(requestedUrls[0].includes('audioOnly=1'), 'first request includes audioOnly=1');

  // Switch to h2 (Level 3, readAlongOnly: false) -> pagination must reset to page=1 and omit audioOnly=1
  store.switchHero(h2.id);
  await loadMoreStoryWeaverBooks(fakeFetch);
  assert.ok(requestedUrls[1].includes('page=1'), 'after hero switch, pagination resets to page=1');
  assert.ok(requestedUrls[1].includes('level=3'), 'second request uses new hero level=3');
  assert.ok(!requestedUrls[1].includes('audioOnly=1'), 'second request omits audioOnly=1 when disabled');
});

await test('/api/storyweaver/books?level=1&page=1&audioOnly=1 filters to hasAudio: true only', async () => {
  swService.__clearStoryWeaverCacheForTests();
  const audioBook = {
    id: 16411,
    title: 'Too Big! Too Small!',
    language: 'English',
    level: '1',
    slug: '16411-too-big-too-small',
    description: 'Audio story',
    authors: [{ name: 'Lavanya Karthik' }],
    illustrators: [{ name: 'Lavanya Karthik' }],
    publisher: { name: 'Pratham Books' },
    isAudio: true
  };
  const silentBook = {
    id: 59108,
    title: 'Silent Story',
    language: 'English',
    level: '1',
    slug: '59108-silent-story',
    description: 'No audio',
    authors: [{ name: 'Author' }],
    illustrators: [],
    publisher: { name: 'Pratham Books' },
    isAudio: false
  };

  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ ok: true, metadata: { page: 1, totalPages: 3 }, data: [audioBook, silentBook] })
  });

  let status = 0;
  let body = null;
  const res = { setHeader() {}, status(c) { status = c; return this; }, json(d) { body = d; } };
  await swService.handleStoryWeaverBooksRequest({ query: { level: '1', page: '1', audioOnly: '1' } }, res);
  assert.equal(status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.books.length, 1);
  assert.equal(body.books[0].slug, '16411-too-big-too-small');
  assert.equal(body.books[0].hasAudio, true);

  // Unfiltered request on same cached page still returns both books
  await swService.handleStoryWeaverBooksRequest({ query: { level: '1', page: '1' } }, res);
  globalThis.fetch = realFetch;
  assert.equal(status, 200);
  assert.equal(body.books.length, 2, 'cached full list is not mutated by audioOnly filtering');
});

console.log(`\nTEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
if (failed > 0) process.exit(1);
