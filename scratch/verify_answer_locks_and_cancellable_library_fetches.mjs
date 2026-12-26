// Verifies per-view answer locks in MathLabView, LetterSoundsView, and WorldAdventureMapView,
// plus AbortController + requestToken cancellation in StoryLibraryView.
// Run: node scratch/verify_answer_locks_and_cancellable_library_fetches.mjs
import './setup_mock_env.js';
import assert from 'node:assert/strict';

const { store } = await import('../src/state/store.js');
const {
  renderMathLabView,
  attachMathLabListeners,
  abandonSession: abandonMathLabSession
} = await import('../src/views/MathLabView.js');
const {
  renderLetterSoundsView,
  attachLetterSoundsListeners,
  abandonSession: abandonLetterSoundsSession
} = await import('../src/views/LetterSoundsView.js');
const {
  renderWorldAdventureMapView,
  attachWorldAdventureMapListeners,
  abandonSession: abandonWorldMapSession
} = await import('../src/views/WorldAdventureMapView.js');
const {
  renderStoryLibraryView,
  attachStoryLibraryListeners,
  loadMoreStoryWeaverBooks,
  __resetStoryLibraryStateForTests
} = await import('../src/views/StoryLibraryView.js');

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

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function mountHtml(html) {
  document.body.setMockHtml(html);
  return document.body;
}

console.log('\n🧪 Answer Locks & Cancellable Library Fetches');

// Seed clean heroes for testing
const heroA = store.addHero({ name: 'Nova', gameDifficulty: 'easy' });
const heroB = store.addHero({ name: 'Orion', gameDifficulty: 'hard' });
store.switchHero(heroA.id);

// ---------------------------------------------------------------------------
// 1. MathLabView answer lock
// ---------------------------------------------------------------------------
await test('MathLabView locks options after correct answer, ignores repeated/wrong clicks, and unlocks on Next Check', () => {
  store.switchHero(heroA.id);
  abandonMathLabSession();

  const calls = [];
  const origRecordSkillAttempt = store.recordSkillAttempt.bind(store);
  store.recordSkillAttempt = (args) => {
    calls.push(args);
    return origRecordSkillAttempt(args);
  };

  try {
    mountHtml(renderMathLabView());
    attachMathLabListeners();

    // First verify wrong-answer retries still work before solving:
    // In number-play easy prompts, answer index is 1, so index 0 is wrong.
    let opts = document.querySelectorAll('[data-math-check-option]');
    assert.ok(opts.length >= 3, 'MathLabView renders check options');
    assert.ok(opts.every((b) => !b.disabled), 'options start enabled');

    opts[0].click();
    assert.equal(calls.length, 1, 'wrong answer records 1 miss attempt');
    assert.equal(calls[0].firstTryCorrect, false);

    // Re-render after wrong click: buttons must remain enabled for retries
    mountHtml(renderMathLabView());
    attachMathLabListeners();
    opts = document.querySelectorAll('[data-math-check-option]');
    assert.ok(opts.every((b) => !b.disabled), 'options remain enabled after wrong click');

    // Now click the correct option (index 1) three times before re-render
    calls.length = 0;
    const correctBtn = opts[1];
    correctBtn.click();
    correctBtn.click();
    correctBtn.dispatchEvent({ type: 'click', target: correctBtn });
    assert.equal(calls.length, 1, 'clicking correct option 3 times records exactly 1 attempt');

    // Re-render in solved state: all option buttons must be disabled, Next Check visible
    const solvedHtml = renderMathLabView();
    assert.ok(solvedHtml.includes('data-math-check-next'), 'Next Check button is rendered');
    // setup_mock_env.js parses key="val" data-* attrs; normalize bare boolean data-math-check-next for click testing
    mountHtml(solvedHtml.replace('data-math-check-next', 'data-math-check-next="true"'));
    attachMathLabListeners();

    const solvedOpts = document.querySelectorAll('[data-math-check-option]');
    assert.ok(solvedOpts.length >= 3);
    assert.ok(solvedOpts.every((b) => b.disabled), 'all MathLabView option buttons are disabled when solved');

    // Click both correct and wrong options (both .click() and raw dispatchEvent)
    solvedOpts[1].click();
    solvedOpts[1].dispatchEvent({ type: 'click', target: solvedOpts[1] });
    solvedOpts[0].click();
    solvedOpts[0].dispatchEvent({ type: 'click', target: solvedOpts[0] });
    assert.equal(calls.length, 1, 'extra clicks after solving trigger zero extra recordSkillAttempt calls');

    const stillSolvedHtml = renderMathLabView();
    assert.ok(stillSolvedHtml.includes('data-math-check-next'), 'wrong click after solving does not hide Next Check');
    assert.ok(stillSolvedHtml.includes('bg-emerald-500'), 'correct highlight remains intact');

    // Clicking Next Check unlocks the next prompt
    const nextBtn = document.querySelector('[data-math-check-next]');
    assert.ok(nextBtn, 'Next Check button exists');
    nextBtn.click();

    mountHtml(renderMathLabView());
    const nextOpts = document.querySelectorAll('[data-math-check-option]');
    assert.ok(nextOpts.every((b) => !b.disabled), 'options are re-enabled after clicking Next Check');
  } finally {
    store.recordSkillAttempt = origRecordSkillAttempt;
    abandonMathLabSession();
  }
});

// ---------------------------------------------------------------------------
// 2. LetterSoundsView answer lock
// ---------------------------------------------------------------------------
await test('LetterSoundsView locks options after correct answer, ignores repeated/wrong clicks, and unlocks on Next Sound', () => {
  store.switchHero(heroA.id);
  abandonLetterSoundsSession();

  const calls = [];
  const origRecordSkillAttempt = store.recordSkillAttempt.bind(store);
  store.recordSkillAttempt = (args) => {
    calls.push(args);
    return origRecordSkillAttempt(args);
  };

  try {
    mountHtml(renderLetterSoundsView());
    attachLetterSoundsListeners();

    let opts = document.querySelectorAll('[data-letter-check-option]');
    assert.equal(opts.length, 3, 'LetterSoundsView renders 3 sound-check options');
    assert.ok(opts.every((b) => !b.disabled), 'options start enabled');

    const targetLetter = opts[0].getAttribute('data-check-target');
    const correctBtn = opts.find((b) => b.getAttribute('data-letter-check-option') === targetLetter);
    const wrongBtn = opts.find((b) => b.getAttribute('data-letter-check-option') !== targetLetter);
    assert.ok(correctBtn && wrongBtn, 'found both correct and wrong letter options');

    // Wrong answer before solving still works and keeps options enabled
    wrongBtn.click();
    assert.equal(calls.length, 1, 'wrong letter records 1 miss attempt');
    assert.equal(calls[0].firstTryCorrect, false);

    mountHtml(renderLetterSoundsView());
    attachLetterSoundsListeners();
    opts = document.querySelectorAll('[data-letter-check-option]');
    assert.ok(opts.every((b) => !b.disabled), 'options remain enabled after wrong letter');

    // Click correct letter 3 times
    calls.length = 0;
    const correctBtn2 = opts.find((b) => b.getAttribute('data-letter-check-option') === targetLetter);
    correctBtn2.click();
    correctBtn2.click();
    correctBtn2.dispatchEvent({ type: 'click', target: correctBtn2 });
    assert.equal(calls.length, 1, 'clicking correct letter 3 times records exactly 1 attempt');

    // Re-render in solved state
    const solvedHtml = renderLetterSoundsView();
    assert.ok(solvedHtml.includes('data-letter-check-next'), 'Next Sound button is rendered');
    mountHtml(solvedHtml.replace('data-letter-check-next', 'data-letter-check-next="true"'));
    attachLetterSoundsListeners();

    const solvedOpts = document.querySelectorAll('[data-letter-check-option]');
    assert.ok(solvedOpts.every((b) => b.disabled), 'all LetterSoundsView option buttons are disabled when solved');

    // Clicking another letter afterward does not revert checkStatus or hide Next Sound
    const solvedWrongBtn = solvedOpts.find((b) => b.getAttribute('data-letter-check-option') !== targetLetter);
    solvedWrongBtn.click();
    solvedWrongBtn.dispatchEvent({ type: 'click', target: solvedWrongBtn });
    assert.equal(calls.length, 1, 'extra clicks after solving trigger zero extra recordSkillAttempt calls');

    const stillSolvedHtml = renderLetterSoundsView();
    assert.ok(stillSolvedHtml.includes('data-letter-check-next'), 'wrong click after solving does not hide Next Sound');

    // Clicking Next Sound advances and unlocks options
    const nextBtn = document.querySelector('[data-letter-check-next]');
    assert.ok(nextBtn, 'Next Sound button exists');
    nextBtn.click();

    mountHtml(renderLetterSoundsView());
    const nextOpts = document.querySelectorAll('[data-letter-check-option]');
    assert.ok(nextOpts.every((b) => !b.disabled), 'options are re-enabled after clicking Next Sound');
  } finally {
    store.recordSkillAttempt = origRecordSkillAttempt;
    abandonLetterSoundsSession();
  }
});

// ---------------------------------------------------------------------------
// 3. WorldAdventureMapView double-tap lock during 450ms transition
// ---------------------------------------------------------------------------
await test('WorldAdventureMapView locks .world-game-opt-btn during 450ms transition so double-taps only grade 1 question', async () => {
  store.switchHero(heroA.id);
  abandonWorldMapSession();

  const calls = [];
  const origRecordSkillAttempt = store.recordSkillAttempt.bind(store);
  store.recordSkillAttempt = (args) => {
    calls.push(args);
    return origRecordSkillAttempt(args);
  };

  try {
    store.state.selectedAdventureGameId = 'phonics_forest';
    const initialHtml = renderWorldAdventureMapView();
    assert.ok(initialHtml.includes('world-game-opt-btn'), 'WorldAdventureMapView renders quiz options');
    mountHtml(initialHtml);
    attachWorldAdventureMapListeners();

    const opts = document.querySelectorAll('.world-game-opt-btn');
    assert.ok(opts.length >= 2, 'at least 2 quiz options rendered');

    // Find the correct option by trying options until one disables the buttons (wrong answers leave them enabled)
    let correctIdx = -1;
    for (let i = 0; i < opts.length; i++) {
      opts[i].click();
      if (opts.every((b) => b.disabled)) {
        correctIdx = i;
        break;
      }
      // Wrong answer: verify buttons remained enabled
      assert.ok(opts.every((b) => !b.disabled), 'wrong option leaves .world-game-opt-btn enabled for retry');
    }
    assert.ok(correctIdx >= 0, 'found and clicked correct option');

    const attemptsAfterFirstCorrect = calls.length;

    // Immediately double-tap within 450ms (both .click() and raw dispatchEvent on same & other buttons)
    opts[correctIdx].click();
    opts[correctIdx].dispatchEvent({ type: 'click', target: opts[correctIdx] });
    const otherIdx = (correctIdx + 1) % opts.length;
    opts[otherIdx].click();
    opts[otherIdx].dispatchEvent({ type: 'click', target: opts[otherIdx] });

    assert.equal(calls.length, attemptsAfterFirstCorrect, 'double-taps within 450ms record zero extra attempts');

    // Even if a re-render happens mid-transition, buttons stay disabled
    const midTransitionHtml = renderWorldAdventureMapView();
    mountHtml(midTransitionHtml);
    const midOpts = document.querySelectorAll('.world-game-opt-btn');
    assert.ok(midOpts.every((b) => b.disabled), 're-render during 450ms transition keeps buttons disabled');

    // Wait for the 450ms transition to complete
    await new Promise((r) => setTimeout(r, 520));

    // After transition, next question renders with buttons enabled (only advanced by 1 question)
    const nextHtml = renderWorldAdventureMapView();
    assert.ok(nextHtml.includes('world-game-opt-btn'), 'next question renders (advanced by 1, not skipped)');
    mountHtml(nextHtml);
    const nextOpts = document.querySelectorAll('.world-game-opt-btn');
    assert.ok(nextOpts.every((b) => !b.disabled), 'next question buttons are enabled after 450ms transition');
  } finally {
    store.recordSkillAttempt = origRecordSkillAttempt;
    abandonWorldMapSession();
  }
});

// ---------------------------------------------------------------------------
// 4. StoryLibraryView cancellable fetches & stale response discarding
// ---------------------------------------------------------------------------
await test('StoryLibraryView aborts in-flight fetch on level switch, Read-along toggle, filter reset, and hero switch', async () => {
  __resetStoryLibraryStateForTests();
  store.switchHero(heroA.id);
  store.setPictureBookLibraryPrefs(heroA.id, { preferredLevel: '1', readAlongOnly: true });

  const makeLiveResponse = (slug, title, page = 1, totalPages = 5, safetyReasons = []) => ({
    ok: true,
    json: async () => ({
      ok: true,
      page,
      totalPages,
      safetyReasons,
      books: [{
        slug,
        title,
        level: 1,
        cover: '',
        hasAudio: true,
        authors: ['Test Author'],
        illustrators: ['Test Illustrator'],
        publisher: 'Pratham Books'
      }]
    })
  });

  // 4a. Level switch aborts in-flight fetch and discards late response (even if fetchImpl ignores signal)
  {
    const deferred = createDeferred();
    let capturedSignal = null;
    const slowFetch = (_url, init) => {
      capturedSignal = init?.signal || null;
      return deferred.promise;
    };

    const loadPromise = loadMoreStoryWeaverBooks(slowFetch);
    assert.ok(capturedSignal, 'tracedFetch forwards AbortSignal to fetchImpl');
    assert.equal(capturedSignal.aborted, false, 'signal starts unaborted');

    // Trigger level switch via UI listener
    mountHtml(renderStoryLibraryView());
    attachStoryLibraryListeners();
    const level2Btn = document.querySelectorAll('.story-library-level-btn').find((b) => b.getAttribute('data-level') === '2');
    assert.ok(level2Btn, 'level 2 filter button exists');
    level2Btn.click();

    assert.equal(capturedSignal.aborted, true, 'level switch aborts in-flight request');

    // Late response resolves anyway (simulating custom fetchImpl that ignores signal)
    deferred.resolve(makeLiveResponse('99901-stale-level1-book', 'Stale Level 1 Book', 1, 9, ['blocked_topic_stale']));
    await loadPromise;

    const htmlAfter = renderStoryLibraryView();
    assert.ok(!htmlAfter.includes('99901-stale-level1-book'), 'stale book from previous level is discarded');
    assert.ok(!htmlAfter.includes("Couldn't reach StoryWeaver"), 'aborted fetch does not show error banner');
  }

  // 4b. Read-along toggle aborts in-flight fetch and ignores AbortError rejection
  {
    const deferred = createDeferred();
    let capturedSignal = null;
    const abortingFetch = (_url, init) => {
      capturedSignal = init?.signal || null;
      capturedSignal?.addEventListener('abort', () => {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        deferred.reject(err);
      });
      return deferred.promise;
    };

    const loadPromise = loadMoreStoryWeaverBooks(abortingFetch);
    assert.equal(capturedSignal.aborted, false);

    mountHtml(renderStoryLibraryView());
    attachStoryLibraryListeners();
    document.getElementById('story-library-read-along-btn').click();

    assert.equal(capturedSignal.aborted, true, 'Read-along toggle aborts in-flight request');
    await loadPromise;

    const htmlAfter = renderStoryLibraryView();
    assert.ok(!htmlAfter.includes("Couldn't reach StoryWeaver"), 'AbortError does not set error state');
  }

  // 4c. Filter reset aborts in-flight fetch and lets a fresh fetch succeed without stale finally clobbering loading
  {
    // Level 3 + Read-along renders empty state with #story-library-reset-filters-btn when no Level 3 audio seeds match
    // (or toggle interestFilterOnly on a hero with an unmatched interest)
    store.state.selectedHero.storyProfile = { interests: ['xylophone_quantum_unmatched'] };
    store.setPictureBookLibraryPrefs(heroA.id, { preferredLevel: '3', readAlongOnly: true });
    mountHtml(renderStoryLibraryView());
    attachStoryLibraryListeners();
    document.getElementById('story-library-interest-btn')?.click();

    const staleDeferred = createDeferred();
    let staleSignal = null;
    const staleFetch = (_url, init) => {
      staleSignal = init?.signal || null;
      return staleDeferred.promise;
    };

    const stalePromise = loadMoreStoryWeaverBooks(staleFetch);

    mountHtml(renderStoryLibraryView());
    attachStoryLibraryListeners();
    const resetBtn = document.getElementById('story-library-reset-filters-btn');
    assert.ok(resetBtn, 'Reset filters button is rendered in empty state');
    resetBtn.click();
    assert.equal(staleSignal.aborted, true, 'Reset filters aborts in-flight request');

    // Start a fresh fetch while stale promise is still pending
    const freshDeferred = createDeferred();
    const freshPromise = loadMoreStoryWeaverBooks(() => freshDeferred.promise);

    // Stale promise resolves late while fresh fetch is still loading
    staleDeferred.resolve(makeLiveResponse('99902-stale-reset-book', 'Stale Reset Book', 1, 8));
    await stalePromise;

    // Fresh fetch resolves with the real book
    freshDeferred.resolve(makeLiveResponse('99903-fresh-book', 'Fresh After Reset Book', 1, 3));
    await freshPromise;

    const htmlAfter = renderStoryLibraryView();
    assert.ok(!htmlAfter.includes('99902-stale-reset-book'), 'stale book discarded');
    assert.ok(htmlAfter.includes('99903-fresh-book'), 'fresh book rendered');
  }

  // 4d. Hero switch aborts in-flight fetch and does not log safety reasons or append books for previous hero
  {
    __resetStoryLibraryStateForTests();
    store.switchHero(heroA.id);
    const safetyLogBefore = (store.getStorySafetyLog?.() || []).length;

    const deferred = createDeferred();
    let capturedSignal = null;
    const slowFetch = (_url, init) => {
      capturedSignal = init?.signal || null;
      return deferred.promise;
    };

    const loadPromise = loadMoreStoryWeaverBooks(slowFetch);
    assert.equal(capturedSignal.aborted, false);

    // Switch hero mid-flight
    store.switchHero(heroB.id);
    assert.equal(capturedSignal.aborted, true, 'hero switch aborts in-flight request');

    deferred.resolve(makeLiveResponse('99904-stale-hero-a-book', 'Stale Hero A Book', 1, 7, ['hero_a_blocked_reason']));
    await loadPromise;

    const htmlHeroB = renderStoryLibraryView();
    assert.ok(!htmlHeroB.includes('99904-stale-hero-a-book'), 'previous hero book does not leak into new hero shelf');
    assert.equal((store.getStorySafetyLog?.() || []).length, safetyLogBefore, 'discarded response does not log safety events');
  }

  // 4e. __resetStoryLibraryStateForTests() aborts active controller
  {
    const deferred = createDeferred();
    let capturedSignal = null;
    const loadPromise = loadMoreStoryWeaverBooks((_url, init) => {
      capturedSignal = init?.signal || null;
      return deferred.promise;
    });
    assert.equal(capturedSignal.aborted, false);
    __resetStoryLibraryStateForTests();
    assert.equal(capturedSignal.aborted, true, '__resetStoryLibraryStateForTests aborts active controller');
    deferred.resolve(makeLiveResponse('99905-post-reset-stale', 'Post Reset Stale', 1, 4));
    await loadPromise;
    assert.ok(!renderStoryLibraryView().includes('99905-post-reset-stale'), 'post-reset stale response discarded');
  }
});

if (failed > 0) {
  console.error(`\n❌ ${failed} test(s) failed (${passed} passed)`);
  process.exit(1);
}
console.log(`\n✅ All ${passed} answer-lock and cancellable-fetch tests passed`);
process.exit(0);
