/**
 * Regression test for Bedtime Storybook stage lifecycle guards, error recovery,
 * auto-advance pill visibility/sync, and Bookshelf structured block rendering.
 */

import './setup_mock_env.js';
import assert from 'node:assert';

// Wire a real listener registry on window so bedtime-story-autoadvance-tick events
// propagate to BedtimeStoryView's window listener during tests.
const windowListeners = new Map();
globalThis.window.addEventListener = (type, fn) => {
  if (!windowListeners.has(type)) windowListeners.set(type, new Set());
  windowListeners.get(type).add(fn);
};
globalThis.window.removeEventListener = (type, fn) => {
  windowListeners.get(type)?.delete(fn);
};
globalThis.window.dispatchEvent = (evt) => {
  const fns = windowListeners.get(evt?.type);
  if (fns) {
    for (const fn of Array.from(fns)) fn(evt);
  }
  return true;
};

globalThis.window.speechSynthesis = {
  speaking: false,
  pending: false,
  cancel() { this.speaking = false; },
  getVoices() { return []; }
};
globalThis.speechSynthesis = globalThis.window.speechSynthesis;

const { store } = await import('../src/state/store.js');
const { Sound } = await import('../src/audio/sfx.js');
const { bedtimeStoryService } = await import('../src/services/bedtimeStoryService.js');
const { renderBedtimeStoryView, setupBedtimeStoryListeners } = await import('../src/views/BedtimeStoryView.js');
const { loadView, abandonViewSession } = await import('../src/views/viewRegistry.js');

const mainEl = document.createElement('div');
mainEl.id = 'main-content';
document.body.appendChild(mainEl);

function mountView() {
  mainEl.setMockHtml(renderBedtimeStoryView());
  setupBedtimeStoryListeners();
  return mainEl.innerHTML;
}

const origStartStory = bedtimeStoryService.startStory.bind(bedtimeStoryService);
const origAdvanceStory = bedtimeStoryService.advanceStory.bind(bedtimeStoryService);
const origCompleteBedtimeStory = store.completeBedtimeStory.bind(store);

console.log('🧪 Verifying Bedtime Storybook stage lifecycle, error recovery, auto-advance pill, and Bookshelf blocks...\n');

// ---------------------------------------------------------------------------
// 1. Launch loading card clears stale session and never renders blank stage
// ---------------------------------------------------------------------------
console.log('1) Verifying launch loading card clears prior session without blank stage...');
bedtimeStoryService.activeSession = {
  id: 'stale-session-001',
  realmId: 'space',
  realmName: 'Cosmic Starlight',
  moralId: 'brave_dark',
  moralName: 'Bravery in the Dark',
  narrationMode: 'rex',
  actNumber: 2,
  completed: false,
  acts: [
    { actNumber: 1, title: 'Old Chapter 1', text: 'STALE_PRIOR_CHAPTER_1' },
    { actNumber: 2, title: 'Old Chapter 2', text: 'STALE_PRIOR_CHAPTER_2' }
  ]
};

let resolveStart = null;
bedtimeStoryService.startStory = () => new Promise((resolve) => {
  resolveStart = () => {
    bedtimeStoryService.activeSession = {
      id: 'fresh-session-002',
      realmId: 'space',
      realmName: 'Cosmic Starlight',
      moralId: 'brave_dark',
      moralName: 'Bravery in the Dark',
      narrationMode: 'rex',
      actNumber: 1,
      completed: false,
      acts: [
        {
          actNumber: 1,
          chapterNumber: 1,
          title: 'Chapter 1: Starlight Trail',
          text: 'A gentle starlight trail opened ahead.',
          blocks: [
            { type: 'paragraph', text: 'A gentle starlight trail opened ahead.' },
            { type: 'dialogue', text: '“Let us follow the lantern,” Rex whispered.' },
            { type: 'whisper', text: 'The night sky is calm and safe.' },
            { type: 'breathCue', text: 'Take one slow, deep breath in.' }
          ]
        }
      ]
    };
    resolve(bedtimeStoryService.activeSession.acts[0]);
  };
});

mountView();
const startBtn = document.getElementById('start-custom-story-btn');
assert.ok(startBtn, '#start-custom-story-btn should exist on Sanctuary Hub');

// Capture HTML immediately after notify() during launch
let htmlDuringLaunch = '';
const origNotify = store.notify.bind(store);
store.notify = () => {
  origNotify();
  htmlDuringLaunch = renderBedtimeStoryView();
};

startBtn.click();
assert.strictEqual(bedtimeStoryService.getActiveSession(), null, 'Stale session must be cleared before startStory resolves');
assert.ok(htmlDuringLaunch.includes('story-launch-loading-card'), 'Launch loading card must render immediately when session is null');
assert.ok(!htmlDuringLaunch.includes('STALE_PRIOR_CHAPTER_2'), 'Prior story chapter must never flash during launch');

resolveStart();
await new Promise(r => setTimeout(r, 10));
store.notify = origNotify;

const liveHtml = mountView();
assert.ok(!liveHtml.includes('story-launch-loading-card'), 'Loading card should clear once Chapter 1 arrives');
assert.ok(liveHtml.includes('Chapter 1: Starlight Trail'), 'Fresh Chapter 1 should render on stage');
console.log('  ✅ PASS: launch loading card renders cleanly without blank stage or stale flash');

// ---------------------------------------------------------------------------
// 2. Auto-advance pill hidden by default, synced with tick events, hidden in Parent Mode
// ---------------------------------------------------------------------------
console.log('2) Verifying #autoadvance-pill visibility, tick sync, and Parent Mode suppression...');
const pill = document.getElementById('autoadvance-pill');
assert.ok(pill, '#autoadvance-pill should exist in story stage');
assert.strictEqual(pill.style.display, 'none', '#autoadvance-pill must be hidden by default on initial chapter render');
assert.ok(liveHtml.includes('id="autoadvance-pill" style="display: none;"'), 'Initial HTML should hide #autoadvance-pill');

// Simulate Rex narration finishing and countdown starting
window.dispatchEvent(new CustomEvent('bedtime-story-autoadvance-tick', {
  detail: { secondsRemaining: 3, active: true }
}));
assert.strictEqual(pill.style.display, 'flex', '#autoadvance-pill must appear when countdown ticks in Rex Mode');
assert.strictEqual(document.getElementById('autoadvance-text')?.textContent, 'Auto-Advance (3s)', 'Pill text must reflect remaining seconds');

// Re-render while active should preserve synced state
const activePillHtml = mountView();
assert.ok(activePillHtml.includes('id="autoadvance-pill" style="display: flex;"'), 'Synced autoAdvanceActive should persist across re-render');

// Simulate Parent Mode: narrateAct must dispatch inactive tick and hide pill
bedtimeStoryService.activeSession.narrationMode = 'parent';
const tickEvents = [];
const tickSpy = (e) => tickEvents.push(e.detail);
window.addEventListener('bedtime-story-autoadvance-tick', tickSpy);
bedtimeStoryService.narrateAct('Calm chapter text.', 'rex', 1);
window.removeEventListener('bedtime-story-autoadvance-tick', tickSpy);

assert.ok(
  tickEvents.some(d => d && d.active === false && d.secondsRemaining === 0),
  'narrateAct() in Parent Mode must dispatch bedtime-story-autoadvance-tick with { secondsRemaining: 0, active: false }'
);
const parentHtml = mountView();
assert.ok(parentHtml.includes('id="autoadvance-pill" style="display: none;"'), '#autoadvance-pill must stay hidden in Parent Mode');

// Even if an active tick arrives while in Parent Mode, pill must remain hidden
window.dispatchEvent(new CustomEvent('bedtime-story-autoadvance-tick', {
  detail: { secondsRemaining: 2, active: true }
}));
assert.strictEqual(document.getElementById('autoadvance-pill')?.style.display, 'none', 'Pill must never show in Parent Mode');
bedtimeStoryService.activeSession.narrationMode = 'rex';
console.log('  ✅ PASS: #autoadvance-pill stays hidden until active countdown and never appears in Parent Mode');

// ---------------------------------------------------------------------------
// 3. Error recovery on advanceStory() failure + working Try Again and Back to Sanctuary
// ---------------------------------------------------------------------------
console.log('3) Verifying advanceStory() error recovery banner, spinner cleanup, and retry...');
bedtimeStoryService.advanceStory = async () => {
  throw new Error('INTERNAL_STACK_TRACE_SECRET_500');
};
mountView();
const turnBtn = document.getElementById('story-manual-turn-page-btn');
assert.ok(turnBtn, '#story-manual-turn-page-btn should exist');
turnBtn.click();
await new Promise(r => setTimeout(r, 15));

const errHtml = mountView();
assert.ok(errHtml.includes('id="story-error-banner"'), 'Inline recovery banner must render on advanceStory failure');
assert.ok(!errHtml.includes('INTERNAL_STACK_TRACE_SECRET_500'), 'Recovery banner must never leak raw error codes or stack traces');
assert.ok(!errHtml.includes('Rex is whispering Chapter'), 'Loading spinner overlay must be cleared in finally block');
assert.ok(!errHtml.includes('pink') && !errHtml.includes('purple'), 'Recovery UI must use Explorer night palette with zero pink or purple');
assert.ok(document.getElementById('story-error-retry-btn'), 'Try Again button must render');
assert.ok(document.getElementById('story-error-back-btn'), 'Back to Sanctuary button must render');

// Verify Try Again retries advanceStory and clears error on success
let retryCalled = 0;
bedtimeStoryService.advanceStory = async () => {
  retryCalled++;
  bedtimeStoryService.activeSession.actNumber = 2;
  bedtimeStoryService.activeSession.acts.push({
    actNumber: 2,
    chapterNumber: 2,
    title: 'Chapter 2: Moonlit Bridge',
    text: 'They crossed the glowing moonlit bridge.'
  });
  return bedtimeStoryService.activeSession.acts[1];
};
document.getElementById('story-error-retry-btn').click();
await new Promise(r => setTimeout(r, 15));
assert.strictEqual(retryCalled, 1, 'Try Again must retry advanceStory()');
const recoveredHtml = mountView();
assert.ok(!recoveredHtml.includes('id="story-error-banner"'), 'Error banner must clear after successful retry');
assert.ok(recoveredHtml.includes('Chapter 2: Moonlit Bridge'), 'Chapter 2 must render after retry');
console.log('  ✅ PASS: advanceStory() failure clears spinner, renders recovery banner, and retries cleanly');

// ---------------------------------------------------------------------------
// 4. Error recovery on startStory() failure + Back to Sanctuary resets state
// ---------------------------------------------------------------------------
console.log('4) Verifying startStory() failure recovery and Back to Sanctuary reset...');
document.getElementById('bedtime-back-btn').click();
mountView();

bedtimeStoryService.startStory = async () => {
  throw new Error('NETWORK_TIMEOUT_ERR_999');
};
document.getElementById('start-custom-story-btn').click();
await new Promise(r => setTimeout(r, 15));

const startErrHtml = mountView();
assert.ok(startErrHtml.includes('id="story-error-banner"'), 'Launch failure must render inline recovery banner instead of blank stage');
assert.ok(!startErrHtml.includes('story-launch-loading-card'), 'Launch loading spinner must clear in finally');
assert.ok(!startErrHtml.includes('NETWORK_TIMEOUT_ERR_999'), 'Raw error code must not appear in UI');

document.getElementById('story-error-back-btn').click();
const backHtml = mountView();
assert.ok(backHtml.includes('Evening Toothbrush'), 'Back to Sanctuary must return cleanly to Sanctuary Hub');
assert.ok(!backHtml.includes('id="story-error-banner"'), 'storyError must be cleared on Back to Sanctuary');
console.log('  ✅ PASS: startStory() failure recovers cleanly and Back to Sanctuary resets state');

// ---------------------------------------------------------------------------
// 5. Exit during generation resets isGeneratingScene & storyError cleanly
// ---------------------------------------------------------------------------
console.log('5) Verifying #bedtime-back-btn and #footer-goto-map-btn reset state during generation...');
let rejectPending = null;
bedtimeStoryService.startStory = () => new Promise((_, reject) => {
  rejectPending = () => reject(new Error('ABORTED_LATE'));
});
document.getElementById('start-custom-story-btn').click();
mountView();
assert.ok(mainEl.innerHTML.includes('story-launch-loading-card'), 'Should be showing launch loading card');

// Click back while in-flight
document.getElementById('bedtime-back-btn').click();
rejectPending();
await new Promise(r => setTimeout(r, 15));
const afterBackHtml = mountView();
assert.ok(afterBackHtml.includes('Evening Toothbrush'), 'Should be back on Sanctuary Hub');
assert.ok(!afterBackHtml.includes('story-launch-loading-card'), 'isGeneratingScene must be cleared');
assert.ok(!afterBackHtml.includes('id="story-error-banner"'), 'Late rejection after exit must not resurrect error banner');

// Also verify #footer-goto-map-btn resets state
let resolveMapPending = null;
bedtimeStoryService.startStory = () => new Promise((resolve) => { resolveMapPending = resolve; });
document.getElementById('start-custom-story-btn').click();
mountView();
document.getElementById('footer-goto-map-btn').click();
resolveMapPending();
await new Promise(r => setTimeout(r, 15));
assert.strictEqual(store.getState().activeView, 'world_map', 'Footer map button should navigate to world_map');
console.log('  ✅ PASS: exit handlers reset generation and error state cleanly');

// ---------------------------------------------------------------------------
// 6. store.completeBedtimeStory() errors inside advanceStory() are guarded
// ---------------------------------------------------------------------------
console.log('6) Verifying store.completeBedtimeStory() errors in advanceStory() do not reject...');
bedtimeStoryService.startStory = origStartStory;
bedtimeStoryService.advanceStory = origAdvanceStory;
bedtimeStoryService.activeSession = {
  id: 'ch4-guard-session',
  realmId: 'space',
  moralId: 'brave_dark',
  narrationMode: 'parent',
  actNumber: 4,
  completed: false,
  userChoices: [],
  acts: [
    { actNumber: 1, title: 'Ch 1', text: 'One.' },
    { actNumber: 2, title: 'Ch 2', text: 'Two.' },
    { actNumber: 3, title: 'Ch 3', text: 'Three.' },
    { actNumber: 4, title: 'Ch 4', text: 'Four.' }
  ]
};
store.completeBedtimeStory = () => {
  throw new Error('Simulated Firestore sync error');
};
const ch4Result = await bedtimeStoryService.advanceStory();
assert.ok(ch4Result && ch4Result.actNumber === 4, 'advanceStory() must resolve cleanly even if completeBedtimeStory() throws');
store.completeBedtimeStory = origCompleteBedtimeStory;
bedtimeStoryService.clearSession();
console.log('  ✅ PASS: completeBedtimeStory() sync error is caught and logged without rejecting page turn');

// ---------------------------------------------------------------------------
// 7. Bookshelf saved-story reader renders structured blocks & plain-text fallback
// ---------------------------------------------------------------------------
console.log('7) Verifying Bookshelf reader renders structured story blocks and plain-text fallback...');
store.state.activeView = 'bedtime_story';
// Ensure we are in sanctuary first
document.getElementById('bedtime-back-btn')?.click();
mountView();

const structuredStory = store.saveBedtimeStory({
  title: 'Whispering Nebula Blocks',
  realmId: 'space',
  moralId: 'brave_dark',
  acts: [
    {
      title: 'Chapter 1: Structured Blocks',
      text: 'Fallback text that should be replaced by blocks.',
      blocks: [
        { type: 'paragraph', text: 'Silver dust shimmered across the sky.' },
        { type: 'dialogue', text: '“Look closely at the lantern,” Rex murmured.' },
        { type: 'whisper', text: 'Every star knows your name.' },
        { type: 'breathCue', text: 'Take one slow deep breath in' }
      ]
    },
    {
      title: 'Chapter 2: Legacy Plain Text',
      text: 'An older saved chapter without structured blocks.'
    }
  ]
});

document.getElementById('bedtime-tab-saved').click();
mountView();
const openBtn = document.querySelector(`[data-open-saved-story="${structuredStory.id}"]`);
assert.ok(openBtn, 'Saved story Read button should exist in Bookshelf');
openBtn.click();

const savedCh1Html = mountView();
assert.ok(savedCh1Html.includes('<div data-story-words>'), 'Bookshelf reader must wrap renderStoryBlocks in <div data-story-words>');
assert.ok(savedCh1Html.includes('border-l-2 border-[#00d2d3]/50'), 'Bookshelf reader must render cyan-bordered dialogue block');
assert.ok(savedCh1Html.includes('text-[#ffb961] italic'), 'Bookshelf reader must render centered amber italic whisper block');
assert.ok(savedCh1Html.includes('uppercase tracking-wider'), 'Bookshelf reader must render uppercase cyan breathCue block');
assert.ok(savedCh1Html.includes('lh-tap-word'), 'Tap-to-hear word spans must remain intact in Bookshelf reader');

// Advance to Chapter 2 (no blocks) and verify plain-text fallback
document.getElementById('saved-story-next-act').click();
const savedCh2Html = mountView();
assert.ok(savedCh2Html.includes('<div data-story-words>'), 'Fallback chapter must still have data-story-words');
assert.ok(savedCh2Html.includes('older') && savedCh2Html.includes('saved') && savedCh2Html.includes('chapter'), 'Older saved stories without blocks must fall back to plain text');
console.log('  ✅ PASS: Bookshelf renders structured blocks identically to live stage with plain-text fallback');

// ---------------------------------------------------------------------------
// 8. Auto-advance expiry invokes onAdvance; manual cancel blocks expiry,
//    clears sceneSwitchTimer, and restores ducked lullaby audio
// ---------------------------------------------------------------------------
console.log('8) Verifying auto-advance expiry progression and manual cancellation cleanup...');
const origDuckLullaby = Sound.duckLullaby.bind(Sound);
const duckCalls = [];
Sound.duckLullaby = (ducked) => {
  duckCalls.push(Boolean(ducked));
  return origDuckLullaby(ducked);
};

bedtimeStoryService.activeSession = {
  id: 'auto-advance-session-001',
  realmId: 'space',
  moralId: 'brave_dark',
  narrationMode: 'rex',
  actNumber: 1,
  completed: false,
  acts: [{ actNumber: 1, title: 'Ch 1', text: 'Gentle stars twinkled.' }]
};

let autoAdvancedCount = 0;
bedtimeStoryService.startAutoAdvance(() => {
  autoAdvancedCount++;
}, 0.04);
await new Promise(r => setTimeout(r, 120));
assert.strictEqual(autoAdvancedCount, 1, 'Auto-advance timer expiry must invoke onAdvance()');
assert.strictEqual(bedtimeStoryService.autoAdvanceTimer, null, 'autoAdvanceTimer must be cleared after expiry');

// Manual cancellation before expiry must block onAdvance(), clear sceneSwitchTimer, and unduck lullaby
let cancelledAdvanceCount = 0;
let sceneSwitchFired = false;
duckCalls.length = 0;
bedtimeStoryService.sceneSwitchTimer = setTimeout(() => {
  sceneSwitchFired = true;
}, 40);
bedtimeStoryService.startAutoAdvance(() => {
  cancelledAdvanceCount++;
}, 0.05);
// Re-schedule sceneSwitchTimer to simulate an active mid-chapter scene switch when cancelAutoAdvance runs
bedtimeStoryService.sceneSwitchTimer = setTimeout(() => {
  sceneSwitchFired = true;
}, 40);
duckCalls.length = 0;
bedtimeStoryService.cancelAutoAdvance();
assert.strictEqual(bedtimeStoryService.sceneSwitchTimer, null, 'cancelAutoAdvance() must clear sceneSwitchTimer');
assert.ok(duckCalls.includes(false), 'cancelAutoAdvance() must call Sound.duckLullaby(false)');
await new Promise(r => setTimeout(r, 120));
assert.strictEqual(cancelledAdvanceCount, 0, 'Manual cancelAutoAdvance() must block onAdvance() on expiry');
assert.strictEqual(sceneSwitchFired, false, 'Cleared sceneSwitchTimer must not fire after cancelAutoAdvance()');
console.log('  ✅ PASS: auto-advance expiry invokes onAdvance and manual cancel clears timers and restores lullaby');

// ---------------------------------------------------------------------------
// 9. abandonViewSession('bedtime_story') tears down audio, timers, and listening
// ---------------------------------------------------------------------------
console.log('9) Verifying abandonViewSession("bedtime_story") runs full view teardown...');
await loadView('bedtime_story');

let recognitionStopCalls = 0;
let abandonedAdvanceCount = 0;
let abandonedSceneSwitchFired = false;
let speechCancelCalls = 0;
const origSpeechCancel = globalThis.window.speechSynthesis.cancel.bind(globalThis.window.speechSynthesis);
globalThis.window.speechSynthesis.cancel = () => {
  speechCancelCalls++;
  return origSpeechCancel();
};

bedtimeStoryService.recognition = {
  stop() {
    recognitionStopCalls++;
  }
};
bedtimeStoryService.isListening = true;
bedtimeStoryService.startAutoAdvance(() => {
  abandonedAdvanceCount++;
}, 0.05);
bedtimeStoryService.sceneSwitchTimer = setTimeout(() => {
  abandonedSceneSwitchFired = true;
}, 40);
duckCalls.length = 0;

const abandoned = abandonViewSession('bedtime_story');
assert.strictEqual(abandoned, true, 'abandonViewSession("bedtime_story") must return true');
assert.strictEqual(bedtimeStoryService.autoAdvanceTimer, null, 'abandonViewSession must cancel autoAdvanceTimer');
assert.strictEqual(bedtimeStoryService.sceneSwitchTimer, null, 'abandonViewSession must clear sceneSwitchTimer');
assert.strictEqual(bedtimeStoryService.isListening, false, 'abandonViewSession must stop voice listening');
assert.strictEqual(recognitionStopCalls, 1, 'abandonViewSession must invoke recognition.stop() when listening');
assert.ok(speechCancelCalls >= 1, 'abandonViewSession must stop active speech audio');
assert.ok(duckCalls.includes(false), 'abandonViewSession must restore ducked lullaby audio');

await new Promise(r => setTimeout(r, 120));
assert.strictEqual(abandonedAdvanceCount, 0, 'Auto-advance must not fire after abandonViewSession');
assert.strictEqual(abandonedSceneSwitchFired, false, 'sceneSwitchTimer must not fire after abandonViewSession');

// Calling abandonViewSession when no session is active must succeed without throwing
bedtimeStoryService.clearSession();
assert.strictEqual(abandonViewSession('bedtime_story'), true, 'abandonViewSession("bedtime_story") must be safe with no active session');

globalThis.window.speechSynthesis.cancel = origSpeechCancel;
Sound.duckLullaby = origDuckLullaby;
console.log('  ✅ PASS: abandonViewSession("bedtime_story") stops audio, timers, and listening cleanly');

console.log('\n🎉 ALL BEDTIME STAGE LIFECYCLE & BLOCK RENDERING CHECKS PASSED!');
process.exit(0);
