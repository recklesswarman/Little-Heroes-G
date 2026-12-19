// Regression verification for asynchronous character sheet + scene_a/scene_b hydration,
// SVG fallback -> AI illustration swap, sessionId event guards, and parallel prepareReferenceList.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { bedtimeStoryService } from '../src/services/bedtimeStoryService.js';
import { bedtimeIllustrationService, prepareReferenceList } from '../src/services/bedtimeIllustrationService.js';
import { renderBedtimeStoryView, setupBedtimeStoryListeners } from '../src/views/BedtimeStoryView.js';
import { store } from '../src/state/store.js';

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const flushMicrotasks = async (n = 8) => {
  for (let i = 0; i < n; i++) await Promise.resolve();
};

const fakeImage = (tag) => `data:image/jpeg;base64,${Buffer.from(`${tag}-`.repeat(300)).toString('base64')}`;

// Enable real window event delivery in setup_mock_env.js so view listeners run.
const windowListeners = new Map();
const origWinAdd = window.addEventListener;
const origWinRemove = window.removeEventListener;
const origWinDispatch = window.dispatchEvent;
window.addEventListener = (type, fn) => {
  if (!windowListeners.has(type)) windowListeners.set(type, new Set());
  windowListeners.get(type).add(fn);
};
window.removeEventListener = (type, fn) => {
  windowListeners.get(type)?.delete(fn);
};
window.dispatchEvent = (evt) => {
  const type = typeof evt === 'string' ? evt : evt?.type;
  for (const fn of [...(windowListeners.get(type) || [])]) fn(evt);
  return true;
};

console.log('🧪 Verifying asynchronous bedtime story visual hydration...\n');

await test('startStory() and advanceStory() return generatedAct and call narrateAct() without awaiting sheetJob or scene_a', async () => {
  const origWaitSheet = bedtimeStoryService.waitForCharacterSheet;
  const origGenIll = bedtimeIllustrationService.generateChapterIllustration;
  const origRunEngine = bedtimeStoryService.runEngineInBrowser;
  const origNarrate = bedtimeStoryService.narrateAct;
  const origSave = store.saveBedtimeStory;
  const origFetch = globalThis.fetch;

  const sheetDef1 = deferred();
  const sceneADef1 = deferred();
  const sceneBDef1 = deferred();
  const sheetDef2 = deferred();
  const sceneADef2 = deferred();
  const sceneBDef2 = deferred();

  let sheetCallCount = 0;
  const illustrationCalls = [];
  const narratedChapters = [];
  const savedCalls = [];
  const dispatchedEvents = [];

  const onSceneA = (e) => dispatchedEvents.push({ type: 'scene_a', detail: e.detail });
  const onSceneB = (e) => dispatchedEvents.push({ type: 'scene_b', detail: e.detail });
  window.addEventListener('bedtime-story-scene-a-loaded', onSceneA);
  window.addEventListener('bedtime-story-scene-b-loaded', onSceneB);

  try {
    globalThis.fetch = async () => { throw new Error('offline'); };
    bedtimeStoryService.runEngineInBrowser = async (_s, actNumber) => ({
      title: `Chapter ${actNumber}: Starlight`,
      chapterText: `Chapter ${actNumber} prose ready immediately.`
    });
    bedtimeStoryService.narrateAct = (_text, _petId, chapterNumber) => {
      narratedChapters.push(chapterNumber);
    };
    store.saveBedtimeStory = (session, heroId) => {
      savedCalls.push({ sessionId: session.id, heroId, actsCount: session.acts.length });
    };
    bedtimeStoryService.waitForCharacterSheet = () => {
      sheetCallCount++;
      return sheetCallCount === 1 ? sheetDef1.promise : sheetDef2.promise;
    };
    bedtimeIllustrationService.generateChapterIllustration = (params) => {
      illustrationCalls.push(params);
      if (params.chapterNumber === 1) {
        return params.sceneType === 'scene_a' ? sceneADef1.promise : sceneBDef1.promise;
      }
      return params.sceneType === 'scene_a' ? sceneADef2.promise : sceneBDef2.promise;
    };

    // Chapter 1: must resolve while sheetDef1 and sceneADef1 are still pending.
    const act1 = await bedtimeStoryService.startStory('space', 'brave_dark', '', 'rex');
    assert.equal(act1.chapterNumber, 1);
    assert.equal(act1.activeScene, 'scene_a');
    assert.ok(act1.svgArt && act1.svgArt.includes('<svg'), 'Chapter 1 must return synchronous svgArt');
    assert.equal(act1.imageUrl, undefined, 'scene_a must not have resolved yet');
    assert.deepEqual(narratedChapters, [1], 'narrateAct(1) must be called before sheetJob/scene_a resolve');
    assert.equal(illustrationCalls.length, 0, 'illustrations wait for sheetJob in background before launching');

    // Resolve sheetJob for Chapter 1 -> both scene_a and scene_b launch in parallel.
    sheetDef1.resolve(fakeImage('sheet1'));
    await flushMicrotasks();
    assert.equal(illustrationCalls.length, 2, 'scene_a and scene_b should start in parallel after sheetJob');
    assert.deepEqual(illustrationCalls.map(c => c.sceneType).sort(), ['scene_a', 'scene_b']);

    // Resolve scene_a for Chapter 1 -> attaches imageUrl, persists story, dispatches bedtime-story-scene-a-loaded.
    const imgA1 = fakeImage('ch1_scene_a');
    const sessionId = bedtimeStoryService.activeSession.id;
    const savesBeforeA1 = savedCalls.length;
    sceneADef1.resolve({ success: true, imageUrl: imgA1 });
    await flushMicrotasks();
    assert.equal(act1.imageUrl, imgA1);
    assert.equal(savedCalls.length, savesBeforeA1 + 1, 'store.saveBedtimeStory called on scene_a completion');
    assert.equal(dispatchedEvents.length, 1);
    assert.deepEqual(dispatchedEvents[0], {
      type: 'scene_a',
      detail: { sessionId, actNumber: 1, imageUrl: imgA1 }
    });

    // Advance to Chapter 2: must also return immediately without awaiting sheetDef2 or sceneADef2.
    const act2 = await bedtimeStoryService.advanceStory('');
    assert.equal(act2.chapterNumber, 2);
    assert.equal(act2.activeScene, 'scene_a');
    assert.ok(act2.svgArt && act2.svgArt.includes('<svg'), 'Chapter 2 must return synchronous svgArt');
    assert.deepEqual(narratedChapters, [1, 2], 'narrateAct(2) must be called before sheetJob/scene_a resolve');

    // Clean up pending promises
    sceneBDef1.resolve({ success: true, imageUrl: fakeImage('ch1_scene_b') });
    sheetDef2.resolve(fakeImage('sheet2'));
    sceneADef2.resolve({ success: true, imageUrl: fakeImage('ch2_scene_a') });
    sceneBDef2.resolve({ success: true, imageUrl: fakeImage('ch2_scene_b') });
    await flushMicrotasks();
  } finally {
    window.removeEventListener('bedtime-story-scene-a-loaded', onSceneA);
    window.removeEventListener('bedtime-story-scene-b-loaded', onSceneB);
    bedtimeStoryService.cancelAutoAdvance();
    bedtimeStoryService.activeSession = null;
    bedtimeStoryService.waitForCharacterSheet = origWaitSheet;
    bedtimeIllustrationService.generateChapterIllustration = origGenIll;
    bedtimeStoryService.runEngineInBrowser = origRunEngine;
    bedtimeStoryService.narrateAct = origNarrate;
    store.saveBedtimeStory = origSave;
    globalThis.fetch = origFetch;
  }
});

await test('stale session callbacks are ignored when the user exits or starts a new story', async () => {
  const origWaitSheet = bedtimeStoryService.waitForCharacterSheet;
  const origGenIll = bedtimeIllustrationService.generateChapterIllustration;
  const origRunEngine = bedtimeStoryService.runEngineInBrowser;
  const origNarrate = bedtimeStoryService.narrateAct;
  const origSave = store.saveBedtimeStory;
  const origFetch = globalThis.fetch;

  const sceneADef = deferred();
  const sceneBDef = deferred();
  let saveCallsAfterExit = 0;
  let exited = false;
  const staleEvents = [];

  const onSceneA = (e) => { if (exited) staleEvents.push(e); };
  const onSceneB = (e) => { if (exited) staleEvents.push(e); };
  window.addEventListener('bedtime-story-scene-a-loaded', onSceneA);
  window.addEventListener('bedtime-story-scene-b-loaded', onSceneB);

  try {
    globalThis.fetch = async () => { throw new Error('offline'); };
    bedtimeStoryService.runEngineInBrowser = async (_s, actNumber) => ({
      title: `Chapter ${actNumber}`,
      chapterText: 'Local prose.'
    });
    bedtimeStoryService.narrateAct = () => {};
    store.saveBedtimeStory = () => { if (exited) saveCallsAfterExit++; };
    bedtimeStoryService.waitForCharacterSheet = async () => '';
    bedtimeIllustrationService.generateChapterIllustration = (p) => (
      p.sceneType === 'scene_a' ? sceneADef.promise : sceneBDef.promise
    );

    const act1 = await bedtimeStoryService.startStory('space', 'brave_dark', '', 'parent');
    await flushMicrotasks();

    // User exits / starts a different session before illustrations return.
    exited = true;
    bedtimeStoryService.activeSession = { id: 'story_different_session', acts: [] };

    sceneADef.resolve({ success: true, imageUrl: fakeImage('stale_a') });
    sceneBDef.resolve({ success: true, imageUrl: fakeImage('stale_b') });
    await flushMicrotasks();

    assert.equal(act1.imageUrl, undefined, 'stale scene_a must not mutate exited act');
    assert.equal(act1.imageUrlB, undefined, 'stale scene_b must not mutate exited act');
    assert.equal(saveCallsAfterExit, 0, 'stale callbacks must not persist story');
    assert.equal(staleEvents.length, 0, 'stale callbacks must not dispatch events');
  } finally {
    window.removeEventListener('bedtime-story-scene-a-loaded', onSceneA);
    window.removeEventListener('bedtime-story-scene-b-loaded', onSceneB);
    bedtimeStoryService.cancelAutoAdvance();
    bedtimeStoryService.activeSession = null;
    bedtimeStoryService.waitForCharacterSheet = origWaitSheet;
    bedtimeIllustrationService.generateChapterIllustration = origGenIll;
    bedtimeStoryService.runEngineInBrowser = origRunEngine;
    bedtimeStoryService.narrateAct = origNarrate;
    store.saveBedtimeStory = origSave;
    globalThis.fetch = origFetch;
  }
});

await test('BedtimeStoryView swaps svgArt -> scene_a in-place on matching event and ignores stale/unsafe events', async () => {
  const origNotify = store.notify;
  const origStartStory = bedtimeStoryService.startStory;
  let notifyCalls = 0;

  try {
    const session = {
      id: 'story_active_100',
      heroId: store.getState().selectedHero?.id || 'hero_1',
      realmId: 'space',
      realmName: 'Cosmic Star Station',
      realmEmoji: '🚀',
      moralId: 'brave_dark',
      moralName: 'Bravery in the Dark',
      narrationMode: 'rex',
      actNumber: 2,
      acts: [
        { chapterNumber: 1, title: 'Chapter 1', text: 'First chapter.', svgArt: '<svg><circle r="5"/></svg>', activeScene: 'scene_a' },
        { chapterNumber: 2, title: 'Chapter 2', text: 'Second chapter.', svgArt: '<svg id="ch2-svg"><circle r="8"/></svg>', activeScene: 'scene_a' }
      ],
      completed: false
    };

    const root = document.createElement('div');
    store.notify = () => {
      notifyCalls++;
      root.innerHTML = renderBedtimeStoryView();
      setupBedtimeStoryListeners();
    };
    bedtimeStoryService.startStory = async () => {
      bedtimeStoryService.activeSession = session;
      store.state.activeBedtimeStory = session;
      return session.acts[1];
    };

    // Render Sanctuary and click the Launch Story button to enter story mode cleanly.
    root.innerHTML = renderBedtimeStoryView();
    setupBedtimeStoryListeners();
    const startBtn = document.getElementById('start-custom-story-btn');
    assert.ok(startBtn, 'start-custom-story-btn should exist in sanctuary view');
    startBtn.click();
    await flushMicrotasks();

    // Reset notify counter now that Chapter 2 stage is mounted with SVG fallback.
    notifyCalls = 0;
    assert.ok(document.getElementById('story-stage-visual-slot'), 'story stage visual slot should be mounted');
    assert.equal(document.getElementById('active-chapter-illustration-img'), null, 'SVG fallback should render before scene_a arrives');
    assert.equal(document.getElementById('dual-scene-toggle-pill'), null, 'dual-scene pill should not render before AI art arrives');

    // 1. Ignore wrong sessionId
    const imgWrongSession = fakeImage('wrong_session');
    window.dispatchEvent(new CustomEvent('bedtime-story-scene-a-loaded', {
      detail: { sessionId: 'story_old_99', actNumber: 2, imageUrl: imgWrongSession }
    }));
    assert.equal(document.getElementById('active-chapter-illustration-img'), null, 'wrong sessionId must be ignored');

    // 2. Ignore prior chapter number
    window.dispatchEvent(new CustomEvent('bedtime-story-scene-a-loaded', {
      detail: { sessionId: 'story_active_100', actNumber: 1, imageUrl: fakeImage('prior_ch') }
    }));
    assert.equal(document.getElementById('active-chapter-illustration-img'), null, 'prior actNumber must be ignored');

    // 3. Ignore unsafe image URL
    window.dispatchEvent(new CustomEvent('bedtime-story-scene-a-loaded', {
      detail: { sessionId: 'story_active_100', actNumber: 2, imageUrl: 'javascript:alert(1)' }
    }));
    assert.equal(document.getElementById('active-chapter-illustration-img'), null, 'unsafe URL must be blocked by safeImageUrl');

    // 4. Active session + active chapter updates stage in-place without calling store.notify()
    const imgGoodA = fakeImage('ch2_scene_a');
    session.acts[1].imageUrl = imgGoodA;
    window.dispatchEvent(new CustomEvent('bedtime-story-scene-a-loaded', {
      detail: { sessionId: 'story_active_100', actNumber: 2, imageUrl: imgGoodA }
    }));
    const imgEl = document.getElementById('active-chapter-illustration-img');
    assert.ok(imgEl, 'active-chapter-illustration-img should be rendered after scene_a loads');
    assert.equal(imgEl.src, imgGoodA, 'img.src should match sanitized scene_a imageUrl');
    assert.ok(document.getElementById('dual-scene-toggle-pill'), 'dual-scene toggle pill should appear after scene_a loads');
    assert.equal(notifyCalls, 0, 'in-place stage hydration must not call store.notify()');

    // 5. scene-b-loaded and scene-switch must reject mismatched or missing sessionId
    const imgGoodB = fakeImage('ch2_scene_b');
    session.acts[1].activeScene = 'scene_b';
    session.acts[1].imageUrlB = imgGoodB;

    window.dispatchEvent(new CustomEvent('bedtime-story-scene-b-loaded', {
      detail: { sessionId: 'story_other', actNumber: 2, imageUrlB: fakeImage('stale_b') }
    }));
    assert.equal(document.getElementById('active-chapter-illustration-img').src, imgGoodA, 'scene-b-loaded with wrong sessionId must not mutate img.src');

    window.dispatchEvent(new CustomEvent('bedtime-story-scene-b-loaded', {
      detail: { actNumber: 2, imageUrlB: fakeImage('missing_sid_b') }
    }));
    assert.equal(document.getElementById('active-chapter-illustration-img').src, imgGoodA, 'scene-b-loaded without sessionId must not mutate img.src');

    window.dispatchEvent(new CustomEvent('bedtime-story-scene-switch', {
      detail: { sessionId: 'story_other', actNumber: 2, scene: 'scene_b' }
    }));
    assert.equal(document.getElementById('active-chapter-illustration-img').style.opacity, undefined, 'scene-switch with wrong sessionId must not fade image');

    // Matching sessionId on scene-b-loaded updates img.src
    window.dispatchEvent(new CustomEvent('bedtime-story-scene-b-loaded', {
      detail: { sessionId: 'story_active_100', actNumber: 2, imageUrlB: imgGoodB }
    }));
    assert.equal(document.getElementById('active-chapter-illustration-img').src, imgGoodB, 'scene-b-loaded with matching sessionId should update img.src');
  } finally {
    store.notify = origNotify;
    bedtimeStoryService.startStory = origStartStory;
    bedtimeStoryService.activeSession = null;
    store.state.activeBedtimeStory = null;
  }
});

await test('prepareReferenceList() runs concurrently, deduplicates, and enforces the 2-image limit', async () => {
  let inFlight = 0;
  let maxConcurrent = 0;
  const seen = [];
  const stubPrepare = async (url) => {
    seen.push(url);
    inFlight++;
    maxConcurrent = Math.max(maxConcurrent, inFlight);
    await new Promise((r) => setTimeout(r, 40));
    inFlight--;
    if (url === 'bad') return '';
    if (url === 'dup_output_2') return 'small_1';
    return `small_${url}`;
  };

  const t0 = performance.now();
  const result = await prepareReferenceList(['1', '1', 'bad', 'dup_output_2', '2', '3'], stubPrepare);
  const elapsed = performance.now() - t0;

  assert.deepEqual(result, ['small_1', 'small_2'], 'must deduplicate raw/resized URLs, skip blanks, and cap at 2');
  assert.ok(maxConcurrent >= 2, `expected concurrent preparation (maxConcurrent >= 2), got ${maxConcurrent}`);
  assert.ok(elapsed < 140, `expected parallel completion (< 140ms for 5x40ms tasks), got ${elapsed.toFixed(1)}ms`);
  assert.equal(seen.filter(u => u === '1').length, 1, 'duplicate raw URL should only be prepared once');
  assert.equal(await prepareReferenceList([], stubPrepare), undefined, 'empty list returns undefined');
  assert.equal(await prepareReferenceList(['bad'], stubPrepare), undefined, 'all-invalid list returns undefined');
});

window.addEventListener = origWinAdd;
window.removeEventListener = origWinRemove;
window.dispatchEvent = origWinDispatch;

if (failures) {
  console.error(`\n❌ ${failures} bedtime async hydration test(s) failed`);
  process.exit(1);
}
console.log('\n✅ All bedtime async hydration regression tests passed');
process.exit(0);
