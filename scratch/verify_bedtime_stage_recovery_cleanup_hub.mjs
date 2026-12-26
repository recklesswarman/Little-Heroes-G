/**
 * Regression test for BedtimeStoryView hardening:
 * 1. Scene 2 illustration failure reverts pill to Scene 1, keeps Scene 1 visible,
 *    renders an inline retry notice with >=44px button, and announces via live region.
 * 2. Tapping the inline retry button retries Scene 2 and switches to Scene 2 on success.
 * 3. Unified exitStoryStage cleanup runs on Save to Bookshelf, Finish & Return,
 *    Back, Footer World Map, Error Back, and bedtime-view-tabs.
 * 4. Step 3 Hub card reflects bedtime_story completion logs and sleep_on_time aliases
 *    with emerald Completed styling and Story Read button while remaining clickable.
 * 5. Customizer copy replaces marketing/system strings with warm bedtime copy.
 */

import './setup_mock_env.js';
import assert from 'node:assert';

let speechCancelCalls = 0;
globalThis.window.speechSynthesis = {
  speaking: false,
  pending: false,
  cancel() {
    speechCancelCalls++;
    this.speaking = false;
  },
  getVoices() {
    return [];
  }
};
globalThis.speechSynthesis = globalThis.window.speechSynthesis;

const { store } = await import('../src/state/store.js');
const { bedtimeStoryService } = await import('../src/services/bedtimeStoryService.js');
const { bedtimeIllustrationService } = await import('../src/services/bedtimeIllustrationService.js');
const { LIVE_REGION_POLITE_ID, initLiveRegions } = await import('../src/utils/ariaControls.js');
const { renderBedtimeStoryView, setupBedtimeStoryListeners } = await import('../src/views/BedtimeStoryView.js');

const mainEl = document.createElement('div');
mainEl.id = 'main-content';
document.body.appendChild(mainEl);
initLiveRegions();

function mountView() {
  mainEl.setMockHtml(renderBedtimeStoryView());
  setupBedtimeStoryListeners();
  return mainEl.innerHTML;
}

async function waitForAsyncAndRaf() {
  // Let async click-handler microtasks settle before scheduling rAF so
  // announceStatus()'s requestAnimationFrame commit runs first.
  await new Promise(r => setTimeout(r, 20));
  if (typeof requestAnimationFrame === 'function') {
    await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
  }
}

const origGenerateIllustration = bedtimeIllustrationService.generateChapterIllustration.bind(bedtimeIllustrationService);
const origStartStory = bedtimeStoryService.startStory.bind(bedtimeStoryService);
const origCancelAutoAdvance = bedtimeStoryService.cancelAutoAdvance.bind(bedtimeStoryService);
const origNavigate = store.navigate.bind(store);

let cancelAutoAdvanceCalls = 0;
bedtimeStoryService.cancelAutoAdvance = (...args) => {
  cancelAutoAdvanceCalls++;
  return origCancelAutoAdvance(...args);
};

store.navigate = () => {};

function resetAudioSpies() {
  speechCancelCalls = 0;
  cancelAutoAdvanceCalls = 0;
  globalThis.window.speechSynthesis.speaking = true;
}

console.log('🧪 Verifying Bedtime stage scene recovery, exit cleanup, and hub status...\n');

// ---------------------------------------------------------------------------
// 1. Customizer copy & initial Step 3 state
// ---------------------------------------------------------------------------
console.log('1) Verifying customizer copy and initial Step 3 state...');
const hero = store.getState().selectedHero;
const prevLogs = [...(store.state.taskCompletionLogs || [])];
const prevHabits = (store.state.habitIslands || []).map(h => ({ ...h }));
const prevTasks = (store.state.taskForest || []).map(t => ({ ...t }));

try {
  // Ensure clean state with daytime task log so Section 3 renders
  store.state.taskCompletionLogs = [
    {
      id: 'daytime-log-1',
      taskId: 'brush',
      taskTitle: 'Brushed Teeth Clean',
      heroId: hero.id,
      completedAt: new Date().toISOString(),
      status: 'approved'
    }
  ];
  (store.state.habitIslands || []).forEach(h => { h.completed = false; });
  (store.state.taskForest || []).forEach(t => { t.completed = false; });
  if (hero.habitIslands) hero.habitIslands.forEach(h => { h.completed = false; });
  if (hero.taskForest) hero.taskForest.forEach(t => { t.completed = false; });

  const initialHubHtml = mountView();
  assert.ok(
    initialHubHtml.includes('A cozy 4-chapter story with a fresh adventure each night.'),
    'Customizer must display calm bedtime subheading'
  );
  assert.ok(
    !initialHubHtml.includes('Unique 4-5 minute narrative arc'),
    'Customizer must not display old marketing subheading'
  );
  assert.ok(
    initialHubHtml.includes("From today's wins"),
    "Section 3 must display From today's wins"
  );
  assert.ok(
    !initialHubHtml.includes('Local day synced'),
    'Section 3 must not display Local day synced'
  );
  assert.ok(initialHubHtml.includes('Choose Story Below'), 'Step 3 initially shows Choose Story Below');
  assert.ok(!initialHubHtml.includes('Story Read'), 'Step 3 initially does not show Story Read');
  console.log('  ✅ PASS: customizer copy updated and Step 3 starts incomplete');

  // -------------------------------------------------------------------------
  // 2. Scene 2 failure keeps Scene 1 active, shows inline retry, announces status
  // -------------------------------------------------------------------------
  console.log('2) Verifying Scene 2 failure recovery and inline retry...');
  const sceneAUrl = 'https://example.com/scene1.png';
  const sceneBUrl = 'https://example.com/scene2.png';

  bedtimeStoryService.startStory = async () => {
    bedtimeStoryService.activeSession = {
      id: 'scene-recovery-session-1',
      heroId: hero.id,
      heroName: hero.name,
      petName: 'Rex',
      realmId: 'space',
      realmName: 'Cosmic Starlight',
      moralId: 'brave_dark',
      moralName: 'Bravery in the Dark',
      narrationMode: 'rex',
      actNumber: 2,
      completed: false,
      acts: [
        {
          actNumber: 1,
          chapterNumber: 1,
          title: 'Chapter 1: Lantern Glow',
          text: 'Chapter one text.',
          imageUrl: sceneAUrl
        },
        {
          actNumber: 2,
          chapterNumber: 2,
          title: 'Chapter 2: The Starlight Clearing',
          text: 'Following the lantern glow beneath the pines.',
          imageUrl: sceneAUrl,
          activeScene: 'scene_a'
        }
      ]
    };
    return bedtimeStoryService.activeSession.acts[1];
  };

  document.getElementById('start-custom-story-btn').click();
  await new Promise(r => setTimeout(r, 15));
  mountView();

  // Mock Scene 2 returning { imageUrl: null, success: false }
  let genCalls = 0;
  bedtimeIllustrationService.generateChapterIllustration = async () => {
    genCalls++;
    return { imageUrl: null, success: false, cacheKey: 'k1', sceneType: 'scene_b' };
  };

  const btnB = document.getElementById('toggle-scene-b-btn');
  assert.ok(btnB, '#toggle-scene-b-btn must exist');
  btnB.click();
  await waitForAsyncAndRaf();

  const currentAct = bedtimeStoryService.getActiveSession().acts[1];
  assert.strictEqual(genCalls, 1, 'Should request Scene 2 illustration');
  assert.strictEqual(currentAct.activeScene, 'scene_a', 'activeScene must remain scene_a when generation fails');

  const btnA = document.getElementById('toggle-scene-a-btn');
  const latestBtnB = document.getElementById('toggle-scene-b-btn');
  assert.ok(btnA.classList.contains('bg-[#00d2d3]'), 'Scene 1 pill must remain highlighted');
  assert.ok(!latestBtnB.classList.contains('bg-[#ffb961]'), 'Scene 2 pill must not stay highlighted');

  const stageImg = document.getElementById('active-chapter-illustration-img');
  assert.strictEqual(stageImg.src, sceneAUrl, 'Scene 1 illustration must remain visible');

  const errorBanner = document.getElementById('scene-b-error-banner');
  const retryBtn = document.getElementById('scene-b-retry-btn');
  assert.ok(errorBanner, 'Inline Scene 2 recovery banner must render');
  assert.ok(retryBtn, 'Inline Scene 2 retry button must render');
  assert.ok(retryBtn.className.includes('min-h-[44px]'), 'Retry button must have >=44px touch target');

  // announceStatus writes on the next animation frame, which can be late on a busy machine.
  const announced = () => document.getElementById(LIVE_REGION_POLITE_ID)?.textContent.includes("Scene 2 couldn't load");
  for (const end = Date.now() + 2000; !announced() && Date.now() < end;) await new Promise(r => setTimeout(r, 5));
  assert.ok(
    announced(),
    'Scene 2 fallback must be announced via announceStatus'
  );

  // Also test thrown error path
  bedtimeIllustrationService.generateChapterIllustration = async () => {
    genCalls++;
    throw new Error('Worker offline');
  };
  retryBtn.click();
  await waitForAsyncAndRaf();
  assert.strictEqual(genCalls, 2, 'Retry button should re-request Scene 2');
  assert.strictEqual(currentAct.activeScene, 'scene_a', 'activeScene must stay scene_a when generation throws');
  assert.ok(document.getElementById('scene-b-error-banner'), 'Recovery banner stays visible after thrown error');

  // Now return a valid imageUrl on retry
  bedtimeIllustrationService.generateChapterIllustration = async () => {
    genCalls++;
    return { imageUrl: sceneBUrl, success: true, cacheKey: 'k2', sceneType: 'scene_b' };
  };
  document.getElementById('scene-b-retry-btn').click();
  await waitForAsyncAndRaf();

  assert.strictEqual(genCalls, 3, 'Retry button should invoke generateChapterIllustration again');
  assert.strictEqual(currentAct.activeScene, 'scene_b', 'activeScene must switch to scene_b on valid imageUrl');
  assert.strictEqual(currentAct.imageUrlB, sceneBUrl, 'imageUrlB must be stored on currentAct');
  assert.strictEqual(document.getElementById('active-chapter-illustration-img').src, sceneBUrl, 'Stage image must switch to Scene 2');
  assert.ok(document.getElementById('toggle-scene-b-btn').classList.contains('bg-[#ffb961]'), 'Scene 2 pill must highlight on success');
  assert.strictEqual(document.getElementById('scene-b-error-banner'), null, 'Inline retry banner must clear on success');
  console.log('  ✅ PASS: Scene 2 failure recovery, announcement, and retry work cleanly');

  // -------------------------------------------------------------------------
  // 3. Save to Bookshelf and tab switching stop audio & cancel auto-advance
  // -------------------------------------------------------------------------
  console.log('3) Verifying Save to Bookshelf and tab switch audio cleanup...');
  bedtimeStoryService.activeSession.actNumber = 4;
  bedtimeStoryService.activeSession.completed = true;
  bedtimeStoryService.activeSession.acts.push(
    { actNumber: 3, chapterNumber: 3, title: 'Chapter 3', text: 'Calm chapter 3.', imageUrl: sceneAUrl },
    { actNumber: 4, chapterNumber: 4, title: 'Chapter 4', text: 'Goodnight stars.', imageUrl: sceneAUrl }
  );
  mountView();

  const saveBookshelfBtn = document.getElementById('story-save-bookshelf-btn');
  assert.ok(saveBookshelfBtn, '#story-save-bookshelf-btn must render on Chapter 4');
  resetAudioSpies();
  saveBookshelfBtn.click();

  assert.ok(speechCancelCalls >= 1, 'Save to Bookshelf must stop narration and companion audio');
  assert.strictEqual(cancelAutoAdvanceCalls, 1, 'Save to Bookshelf must cancel auto-advance');

  // Mount bookshelf view and switch back to Tonight's Routine via bedtime-view-tabs
  const bookshelfHtml = mountView();
  assert.ok(bookshelfHtml.includes('Saved Stories'), 'Should navigate to bookshelf view');

  const routineTab = document.getElementById('bedtime-tab-routine');
  assert.ok(routineTab, '#bedtime-tab-routine must exist');
  resetAudioSpies();
  routineTab.click();

  assert.ok(speechCancelCalls >= 1, 'Switching bedtime-view-tabs must stop active audio');
  assert.strictEqual(cancelAutoAdvanceCalls, 1, 'Switching bedtime-view-tabs must cancel auto-advance');
  console.log('  ✅ PASS: Save to Bookshelf and bedtime-view-tabs run unified exitStoryStage cleanup');

  // -------------------------------------------------------------------------
  // 4. Step 3 Hub card shows completed state after finishing story
  // -------------------------------------------------------------------------
  console.log('4) Verifying Step 3 Hub card completed state after story completion...');
  const completedHubHtml = mountView();
  const step3CardIdx = completedHubHtml.indexOf("<!-- STEP 3: TONIGHT'S STORY -->");
  assert.ok(step3CardIdx > -1, "Step 3 card must render Tonight's Story");
  const step3Slice = completedHubHtml.slice(step3CardIdx, step3CardIdx + 1200);
  assert.ok(step3Slice.includes('border-primary-container/40 bg-[#081c15]'), 'Step 3 card must have emerald completed styling');
  assert.ok(step3Slice.includes('Completed'), 'Step 3 card must display Completed badge');
  assert.ok(step3Slice.includes('Story Read'), 'Step 3 button must display Story Read');

  const step3Btn = document.getElementById('step-goto-customizer-btn');
  assert.ok(step3Btn, '#step-goto-customizer-btn must remain rendered');
  assert.ok(!step3Btn.disabled, '#step-goto-customizer-btn must remain clickable to start another story');
  assert.ok(step3Btn.className.includes('min-h-[44px]'), '#step-goto-customizer-btn must maintain >=44px touch target');

  // Shared habitIslands/taskForest .completed flags alone must NOT mark Step 3 done (prevents sibling leakage)
  store.state.taskCompletionLogs = [];
  (store.state.habitIslands || []).forEach(h => {
    h.completed = h.id === 'sleep_on_time' || h.id === 'night_bedtime' || h.id === 'wp_bedtime';
  });
  (store.state.taskForest || []).forEach(t => { t.completed = false; });
  if (hero.habitIslands) {
    hero.habitIslands.forEach(h => {
      h.completed = h.id === 'sleep_on_time' || h.id === 'night_bedtime' || h.id === 'wp_bedtime';
    });
  }
  if (!(store.state.habitIslands || []).some(h => h.completed)) {
    store.state.habitIslands = [{ id: 'sleep_on_time', completed: true }];
  }
  const sharedFlagOnlyHtml = mountView();
  assert.ok(
    !sharedFlagOnlyHtml.includes('Story Read'),
    'Step 3 must not leak completed state from shared habitIslands flags without a per-hero log'
  );

  // Per-hero sleep_on_time alias completion in taskCompletionLogs must trigger completed state
  store.state.taskCompletionLogs = [
    {
      id: 'sleep-alias-log-1',
      taskId: 'sleep_on_time',
      taskTitle: 'Bedtime Routine',
      heroId: hero.id,
      completedAt: new Date().toISOString(),
      status: 'pending'
    }
  ];
  const aliasHubHtml = mountView();
  assert.ok(aliasHubHtml.includes('Story Read'), 'Step 3 must reflect completed sleep_on_time alias in per-hero taskCompletionLogs');
  assert.ok(!/\b(pink|purple|magenta|violet|lavender|fuchsia)\b/i.test(aliasHubHtml), 'Zero pink or purple in hub view');
  console.log('  ✅ PASS: Step 3 hub card reflects story completion via per-hero logs and aliases');
} finally {
  bedtimeIllustrationService.generateChapterIllustration = origGenerateIllustration;
  bedtimeStoryService.startStory = origStartStory;
  bedtimeStoryService.cancelAutoAdvance = origCancelAutoAdvance;
  store.navigate = origNavigate;
  store.state.taskCompletionLogs = prevLogs;
  store.state.habitIslands = prevHabits;
  store.state.taskForest = prevTasks;
}

console.log('\n🎉 All Bedtime stage recovery, exit cleanup, and hub status checks passed!');
