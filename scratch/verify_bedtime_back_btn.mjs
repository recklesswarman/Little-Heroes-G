/**
 * Regression test for #bedtime-back-btn click handler in BedtimeStoryView.
 *
 * Verifies that clicking #bedtime-back-btn in sanctuary, story, and bookshelf
 * modes does not throw ReferenceError (from stale activeStage3D cleanup),
 * stops companion/story audio and cancels auto-advance timers, and performs
 * the expected state or dashboard navigation.
 */

import './setup_mock_env.js';
import assert from 'assert';

// Provide a minimal speechSynthesis mock to verify stopCompanionAudio / stopStoryAudio
let speechCancelCalls = 0;
globalThis.window.speechSynthesis = {
  speaking: true,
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
const { Sound } = await import('../src/audio/sfx.js');
const { bedtimeStoryService } = await import('../src/services/bedtimeStoryService.js');
const { renderBedtimeStoryView, setupBedtimeStoryListeners } = await import('../src/views/BedtimeStoryView.js');

console.log('🧪 Verifying #bedtime-back-btn across sanctuary, bookshelf, and story modes...\n');

// Ensure #main-content exists for attachWordHelper
const mainEl = document.createElement('div');
mainEl.id = 'main-content';
document.body.appendChild(mainEl);

function mountBedtimeView() {
  mainEl.setMockHtml(renderBedtimeStoryView());
  setupBedtimeStoryListeners();
}

// Track store.navigate, store.notify, Sound.bloop, and cancelAutoAdvance calls
let navigateCalls = [];
let notifyCalls = 0;
let bloopCalls = 0;
let cancelAutoAdvanceCalls = 0;

const origNavigate = store.navigate.bind(store);
store.navigate = (view, ...args) => {
  navigateCalls.push(view);
  return origNavigate(view, ...args);
};

const origNotify = store.notify.bind(store);
store.notify = (...args) => {
  notifyCalls++;
  return origNotify(...args);
};

const origBloop = Sound.bloop.bind(Sound);
Sound.bloop = (...args) => {
  bloopCalls++;
  return origBloop(...args);
};

const origCancelAutoAdvance = bedtimeStoryService.cancelAutoAdvance.bind(bedtimeStoryService);
bedtimeStoryService.cancelAutoAdvance = (...args) => {
  cancelAutoAdvanceCalls++;
  return origCancelAutoAdvance(...args);
};

function resetSpies() {
  navigateCalls = [];
  notifyCalls = 0;
  bloopCalls = 0;
  cancelAutoAdvanceCalls = 0;
  speechCancelCalls = 0;
  globalThis.window.speechSynthesis.speaking = true;
}

// 1. Sanctuary mode -> navigates to dashboard
console.log('1) Testing #bedtime-back-btn in sanctuary mode...');
store.state.activeView = 'bedtime_story';
mountBedtimeView();
assert(mainEl.innerHTML.includes('Evening Toothbrush'), 'Should initially render Sanctuary Hub');
resetSpies();

const backBtnSanctuary = document.getElementById('bedtime-back-btn');
assert(backBtnSanctuary, '#bedtime-back-btn must exist in sanctuary mode');
backBtnSanctuary.click();

assert(bloopCalls >= 1, 'Should play Sound.bloop() on back click');
assert.strictEqual(cancelAutoAdvanceCalls, 1, 'Should cancel auto-advance on back click');
assert(speechCancelCalls >= 1, 'Should stop companion/story speech synthesis audio');
assert.deepStrictEqual(navigateCalls, ['dashboard'], 'Sanctuary back click must navigate to dashboard');
assert.strictEqual(store.getState().activeView, 'dashboard', 'Store activeView should be dashboard');
console.log('  ✅ PASS: sanctuary mode navigates to dashboard without error');

// 2. Bookshelf mode (including reading a saved story) -> clears readingSavedStory and returns to sanctuary
console.log('2) Testing #bedtime-back-btn in bookshelf mode while reading a saved story...');
const savedStory = store.saveBedtimeStory({
  title: 'The Quiet Starlight Express',
  realmId: 'space',
  moralId: 'brave_dark',
  acts: [
    { title: 'Chapter 1', text: 'Once upon a starry evening.' },
    { title: 'Chapter 2', text: 'The gentle moon smiled softly.' }
  ]
});
assert(savedStory && savedStory.id, 'Saved story must be created');

store.state.activeView = 'bedtime_story';
mountBedtimeView();

// Enter Saved Stories tab
document.getElementById('bedtime-tab-saved').click();
mountBedtimeView();
const openSavedBtn = document.querySelector(`[data-open-saved-story="${savedStory.id}"]`);
assert(openSavedBtn, 'Saved story Read button must render in bookshelf mode');

// Open saved story reader
openSavedBtn.click();
mountBedtimeView();
assert(document.getElementById('close-reading-saved-btn'), 'Saved story reader should be active');

resetSpies();
document.getElementById('bedtime-back-btn').click();

assert.strictEqual(bloopCalls, 1, 'Should play Sound.bloop() on bookshelf back click');
assert.strictEqual(cancelAutoAdvanceCalls, 1, 'Should cancel auto-advance on bookshelf back click');
assert(speechCancelCalls >= 1, 'Should stop audio on bookshelf back click');
assert.deepStrictEqual(navigateCalls, [], 'Bookshelf back click must NOT navigate away to dashboard');
assert.strictEqual(notifyCalls, 1, 'Bookshelf back click must call store.notify()');

// Re-render and confirm we returned to sanctuary
mountBedtimeView();
assert(mainEl.innerHTML.includes('Evening Toothbrush'), 'Should return to Sanctuary Hub from bookshelf');

// Re-enter Saved Stories tab and confirm readingSavedStory was cleared (not stuck on saved story reader)
document.getElementById('bedtime-tab-saved').click();
mountBedtimeView();
assert.strictEqual(
  document.getElementById('close-reading-saved-btn'),
  null,
  'readingSavedStory must be cleared after clicking #bedtime-back-btn'
);
// Return to sanctuary for next test
document.getElementById('bedtime-back-btn').click();
mountBedtimeView();
console.log('  ✅ PASS: bookshelf mode clears readingSavedStory and returns to sanctuary');

// 3. Story mode (with active auto-advance timer) -> cancels timer, stops audio, returns to sanctuary
console.log('3) Testing #bedtime-back-btn in story mode with active auto-advance...');
const origStartStory = bedtimeStoryService.startStory.bind(bedtimeStoryService);
bedtimeStoryService.startStory = async () => {
  bedtimeStoryService.activeSession = {
    id: 'test-session-back-btn',
    realmId: 'space',
    moralId: 'brave_dark',
    heroName: store.getState().selectedHero?.name || 'Hero',
    petId: 'rex',
    petName: 'Rex',
    narrationMode: 'rex',
    actNumber: 1,
    completed: false,
    acts: [
      { actNumber: 1, chapterNumber: 1, title: 'Chapter 1', text: 'A peaceful journey begins.', isSleepingEnd: false }
    ]
  };
  return bedtimeStoryService.activeSession.acts[0];
};

const startStoryBtn = document.getElementById('start-custom-story-btn');
assert(startStoryBtn, '#start-custom-story-btn must exist in sanctuary mode');
startStoryBtn.click();
// Allow async startStory handler to resolve
await new Promise(resolve => setTimeout(resolve, 10));
bedtimeStoryService.startStory = origStartStory;

mountBedtimeView();
assert(!mainEl.innerHTML.includes('Evening Toothbrush'), 'Should now be in story mode, not sanctuary');

// Activate auto-advance timer
bedtimeStoryService.startAutoAdvance(() => {});
assert.notStrictEqual(bedtimeStoryService.autoAdvanceInterval, null, 'Auto-advance timer should be active');

resetSpies();
document.getElementById('bedtime-back-btn').click();

assert.strictEqual(bloopCalls, 1, 'Should play Sound.bloop() on story back click');
assert.strictEqual(cancelAutoAdvanceCalls, 1, 'Should call cancelAutoAdvance() on story back click');
assert.strictEqual(bedtimeStoryService.autoAdvanceInterval, null, 'Auto-advance interval must be cleared');
assert(speechCancelCalls >= 1, 'Should stop story audio on story back click');
assert.deepStrictEqual(navigateCalls, [], 'Story back click must NOT navigate away to dashboard');
assert.strictEqual(notifyCalls, 1, 'Story back click must call store.notify()');

mountBedtimeView();
assert(mainEl.innerHTML.includes('Evening Toothbrush'), 'Should return to Sanctuary Hub from story mode');
console.log('  ✅ PASS: story mode cancels auto-advance, stops audio, and returns to sanctuary');

// 4. Subsequent back click from sanctuary navigates to dashboard
console.log('4) Testing subsequent #bedtime-back-btn click from sanctuary...');
resetSpies();
document.getElementById('bedtime-back-btn').click();
assert.deepStrictEqual(navigateCalls, ['dashboard'], 'Second back click from sanctuary must navigate to dashboard');
console.log('  ✅ PASS: subsequent sanctuary back click navigates to dashboard');

bedtimeStoryService.clearSession();
console.log('\n🎉 ALL #bedtime-back-btn REGRESSION CHECKS PASSED!');
process.exit(0);
