import './setup_mock_env.js';
import { store } from '../src/state/store.js';
import {
  renderDancePartyView,
  attachDancePartyEvents,
  abandonDancePartyIfRunning,
  setArcadeSegment
} from '../src/views/DancePartyView.js';
import { getActiveDance3DInstance } from '../src/components/Dance3DViewer.js';
import { LIVE_REGION_POLITE_ID, initLiveRegions } from '../src/utils/ariaControls.js';

store.bedtime = { ...store.bedtime, enabled: false }; // games open at whatever hour the test runs

let passed = 0;
let failed = 0;
function assert(cond, msg) {
  if (cond) {
    console.log(`  ✅ PASS: ${msg}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${msg}`);
    failed++;
  }
}

// ---------------------------------------------------------------------------
// Deterministic Fake Clock (setTimeout / clearTimeout / setInterval / clearInterval)
// ---------------------------------------------------------------------------
const realSetTimeout = global.setTimeout;
const realClearTimeout = global.clearTimeout;
const realSetInterval = global.setInterval;
const realClearInterval = global.clearInterval;

let now = 0;
let nextTimerId = 1;
const timers = new Map();

global.setTimeout = (fn, delay = 0, ...args) => {
  const id = nextTimerId++;
  timers.set(id, { id, fn, args, at: now + Math.max(0, Number(delay) || 0), interval: null });
  return id;
};
global.clearTimeout = (id) => {
  timers.delete(id);
};
global.setInterval = (fn, delay = 0, ...args) => {
  const id = nextTimerId++;
  const ms = Math.max(1, Number(delay) || 1);
  timers.set(id, { id, fn, args, at: now + ms, interval: ms });
  return id;
};
global.clearInterval = (id) => {
  timers.delete(id);
};

function advanceTime(ms) {
  const target = now + ms;
  while (true) {
    let next = null;
    for (const t of timers.values()) {
      if (t.at <= target && (!next || t.at < next.at || (t.at === next.at && t.id < next.id))) {
        next = t;
      }
    }
    if (!next) break;
    now = next.at;
    if (next.interval !== null) {
      next.at = now + next.interval;
    } else {
      timers.delete(next.id);
    }
    next.fn(...next.args);
  }
  now = target;
}

// ---------------------------------------------------------------------------
// Setup test hero & store subscriber
// ---------------------------------------------------------------------------
store.state.heroes = [
  {
    id: 'hero_dance_test',
    name: 'Test Hero',
    avatar: 'assets/avatars/hero1.png',
    coins: 0,
    points: 0,
    xp: 0,
    level: 1,
    streak: 3,
    activePetId: '2',
    unlockedPetIds: ['2'],
    gameDifficulty: 'medium'
  }
];
store.state.selectedHero = store.state.heroes[0];
store.state.pets = [{ id: '2', name: 'Rex', species: 'dino', key: 'rex' }];

let notifyCount = 0;
const unsubscribe = store.subscribe(() => {
  notifyCount++;
});

function renderAndAttach() {
  document.body.setMockHtml(renderDancePartyView());
  attachDancePartyEvents();
}

// ===========================================================================
// 1. MOVEMENT SESSION: RHYTHM PADS & FEVER BURST
// ===========================================================================
console.log('\n--- 1. Movement Session: Rhythm Pads & Fever Burst in-place updates ---');
setArcadeSegment('move');
renderAndAttach();
const launchRoutineBtn = document.querySelector('.launch-routine-btn');
assert(!!launchRoutineBtn, 'Movement Hub renders a .launch-routine-btn');
launchRoutineBtn.click();
renderAndAttach();

// Wait for lazy initDance3DViewer() dynamic import to resolve (using realSetTimeout because fake clock is active)
for (let attempt = 0; attempt < 25 && !getActiveDance3DInstance('dance-coach-3d-canvas'); attempt++) {
  await new Promise((resolve) => realSetTimeout(resolve, 10));
}

// Spy on danceCoach.setFeverMode if active
const danceCoach = getActiveDance3DInstance('dance-coach-3d-canvas');
const feverModeCalls = [];
if (danceCoach && typeof danceCoach.setFeverMode === 'function') {
  const origSetFever = danceCoach.setFeverMode.bind(danceCoach);
  danceCoach.setFeverMode = (active) => {
    feverModeCalls.push(active);
    return origSetFever(active);
  };
}

notifyCount = 0;
const bouncePad = document.querySelector('.rhythm-pad-btn[data-rhythm-pad="bounce"]');
assert(!!bouncePad, 'Rhythm bounce pad exists in movement session');
assert(!document.getElementById('movement-pet-actor'), 'movement-pet-actor is replaced by 3D coach canvas');

const heroActor = document.getElementById('movement-hero-actor');
assert(!!heroActor, 'movement-hero-actor exists');

// Tap 1: grooveCombo -> 15%
bouncePad.click();
assert(notifyCount === 0, `First rhythm pad tap triggers 0 store.notify() calls (got ${notifyCount})`);
assert(
  heroActor.style.transform === 'scale(1.15) translateY(-8px)',
  `Hero actor bounce transform runs even without movement-pet-actor (got "${heroActor.style.transform}")`
);
assert(
  document.getElementById('movement-groove-combo-val')?.textContent === 'Groove Combo: 15%',
  `#movement-groove-combo-val updated in place to "Groove Combo: 15%" (got "${document.getElementById('movement-groove-combo-val')?.textContent}")`
);
assert(
  document.getElementById('movement-groove-status')?.textContent === '15% / 100%',
  `#movement-groove-status updated in place to "15% / 100%"`
);
assert(
  document.getElementById('movement-groove-bar')?.style.width === '15%',
  `#movement-groove-bar width updated in place to "15%"`
);

// After 250ms, hero bounce transform clears
advanceTime(250);
assert(heroActor.style.transform === '', 'Hero actor transform clears after 250 ms');
assert(notifyCount === 0, `Clearing hero transform triggers 0 store.notify() calls (got ${notifyCount})`);

// Tap 6 more times (15 -> 30 -> 45 -> 60 -> 75 -> 90 -> 100, triggering Fever Burst)
for (let i = 0; i < 6; i++) {
  bouncePad.click();
}
assert(notifyCount === 0, `7 rhythm taps including Fever Burst trigger 0 store.notify() calls (got ${notifyCount})`);
assert(
  document.getElementById('movement-sync-icon')?.textContent === '💥',
  `#movement-sync-icon switches to 💥 during Fever Burst`
);
assert(
  document.getElementById('movement-sync-label')?.textContent === 'FEVER!',
  `#movement-sync-label switches to FEVER! during Fever Burst`
);
assert(
  document.getElementById('movement-groove-status')?.textContent === '🔥 FEVER BURST ACTIVE! +10 SPARKS!',
  `#movement-groove-status shows active Fever Burst message`
);
assert(
  document.getElementById('movement-groove-bar')?.style.width === '100%',
  `#movement-groove-bar width is 100% during Fever Burst`
);

// Advance 4,500ms for Fever Burst to expire
advanceTime(4500);
assert(notifyCount === 0, `Fever Burst expiration after 4,500 ms triggers 0 store.notify() calls (got ${notifyCount})`);
assert(
  document.getElementById('movement-groove-combo-val')?.textContent === 'Groove Combo: 20%',
  `Groove combo resets to 20% in place after Fever Burst ends`
);
assert(
  document.getElementById('movement-sync-icon')?.textContent === '⚡',
  `#movement-sync-icon resets to ⚡ after Fever Burst ends`
);
assert(
  document.getElementById('movement-sync-label')?.textContent === 'IN SYNC',
  `#movement-sync-label resets to IN SYNC after Fever Burst ends`
);
assert(
  document.getElementById('movement-groove-bar')?.style.width === '20%',
  `#movement-groove-bar resets to 20% width after Fever Burst ends`
);
if (danceCoach) {
  assert(
    feverModeCalls.includes(true) && feverModeCalls[feverModeCalls.length - 1] === false,
    `danceCoach.setFeverMode(true) then setFeverMode(false) called on Fever Burst lifecycle (calls: ${JSON.stringify(feverModeCalls)})`
  );
}

// Verify cleanupMovementSession clears pending feverTimeout on exit
for (let i = 0; i < 6; i++) bouncePad.click(); // re-trigger fever
assert(document.getElementById('movement-sync-label')?.textContent === 'FEVER!', 'Fever Burst re-triggered before exit test');
abandonDancePartyIfRunning();
const comboBeforeExitWait = document.getElementById('movement-groove-combo-val')?.textContent;
advanceTime(5000);
assert(
  document.getElementById('movement-groove-combo-val')?.textContent === comboBeforeExitWait,
  'Pending feverTimeout was cleared by abandonDancePartyIfRunning() and did not mutate DOM after exit'
);

const movementNotifies10s = notifyCount;

// Exit back to hub
const exitMoveBtn = document.getElementById('movement-exit-to-hub-btn');
exitMoveBtn.click();
renderAndAttach();

// ===========================================================================
// 2. COLOR DASH: PER-SECOND TIMER BAR IN-PLACE UPDATES
// ===========================================================================
console.log('\n--- 2. Color Dash: Timer bar updates in place, notifies only on round end ---');
document.getElementById('launch-color-dash-btn').click();
renderAndAttach();
document.getElementById('start-color-dash-btn').click();
const colorDashHtml = renderDancePartyView();
document.body.setMockHtml(colorDashHtml);
attachDancePartyEvents();

// Accessibility checks for Color Dash: target symbol + visible button labels, shape cues, type="button", focus-visible
assert(
  /<span id="color-dash-target-label"[\s\S]*?aria-hidden="true">[^<]+<\/span>[\s\S]*?<span>[A-Z]+<\/span>/.test(colorDashHtml),
  'Color Dash target pill renders a decorative shape symbol beside the target color name'
);
const colorDashBtnMatches = [...colorDashHtml.matchAll(/<button\b([^>]*class="[^"]*color-dash-choice-btn[^"]*"[^>]*)>([\s\S]*?)<\/button>/g)];
assert(colorDashBtnMatches.length === 5, `Color Dash medium renders 5 choice buttons (got ${colorDashBtnMatches.length})`);
const colorDashSymbols = new Set();
for (const [, attrs, inner] of colorDashBtnMatches) {
  assert(/\btype="button"/.test(attrs), 'Color Dash choice button has type="button"');
  assert(attrs.includes('focus-visible:ring-2'), 'Color Dash choice button has visible focus-visible ring');
  const symMatch = inner.match(/aria-hidden="true">([^<]+)<\/span>/);
  assert(!!symMatch && symMatch[1].trim().length > 0, 'Color Dash choice button renders a decorative aria-hidden shape symbol');
  if (symMatch) colorDashSymbols.add(symMatch[1].trim());
  assert(/<span>(Red|Blue|Yellow|Green|Cyan|Orange|Amber)<\/span>/.test(inner), 'Color Dash choice button renders visible color name text');
}
assert(colorDashSymbols.size === colorDashBtnMatches.length, `All ${colorDashBtnMatches.length} Color Dash buttons use distinct geometric shape symbols`);

notifyCount = 0;
// Medium difficulty = 5 seconds per round. First 4 ticks should update DOM in place with 0 notifies.
const expectedWidths = ['80%', '60%', '40%', '20%'];
for (let sec = 0; sec < 4; sec++) {
  advanceTime(1000);
  const width = document.getElementById('color-dash-timer-bar')?.style.width;
  assert(width === expectedWidths[sec], `Color Dash tick ${sec + 1}: #color-dash-timer-bar width is ${expectedWidths[sec]} (got "${width}")`);
}
assert(notifyCount === 0, `4 active Color Dash timer ticks trigger 0 store.notify() calls (got ${notifyCount})`);
const colorDashActiveTickNotifies = notifyCount;

// 5th tick expires the round -> advanceColorDashRound calls store.notify()
advanceTime(1000);
assert(notifyCount === 1, `Color Dash round expiration triggers 1 store.notify() call (got ${notifyCount})`);

// Simulate another 5s (total 10s run)
renderAndAttach();
advanceTime(4000);
assert(notifyCount === 1, `Next 4 active ticks in round 2 trigger 0 additional store.notify() calls (total ${notifyCount})`);
advanceTime(1000);
assert(notifyCount === 2, `End of round 2 triggers 1 store.notify() call (total ${notifyCount} over 10s vs 12 before)`);
const colorDashNotifies10s = notifyCount;

document.getElementById('game-exit-to-hub-btn').click();
renderAndAttach();

// ===========================================================================
// 3. DISCO CHALLENGE: PER-SECOND COUNTDOWN IN-PLACE UPDATES
// ===========================================================================
console.log('\n--- 3. Disco Challenge: Countdown updates in place, notifies only on expiration ---');
document.getElementById('launch-disco-party-btn').click();
renderAndAttach();
document.getElementById('disco-start-challenge-btn').click();
renderAndAttach();

notifyCount = 0;
// Medium difficulty = 30s time limit. Simulate 10 seconds of active play.
advanceTime(1000);
assert(
  document.getElementById('disco-challenge-timer-val')?.textContent === '⏱ 29s',
  `Disco Challenge tick 1 updates #disco-challenge-timer-val in place to "⏱ 29s" (got "${document.getElementById('disco-challenge-timer-val')?.textContent}")`
);
advanceTime(9000);
assert(
  document.getElementById('disco-challenge-timer-val')?.textContent === '⏱ 20s',
  `Disco Challenge after 10s updates #disco-challenge-timer-val in place to "⏱ 20s" (got "${document.getElementById('disco-challenge-timer-val')?.textContent}")`
);
assert(notifyCount === 0, `10 seconds of active Disco Challenge ticks trigger 0 store.notify() calls (got ${notifyCount})`);
const discoNotifies10s = notifyCount;

// Advance remaining 20s to expire countdown
advanceTime(20000);
assert(notifyCount === 1, `Disco Challenge expiration triggers 1 store.notify() call (got ${notifyCount})`);

document.getElementById('game-exit-to-hub-btn').click();
renderAndAttach();

// ===========================================================================
// 4. ECHO MATCH: SEQUENCE PLAYBACK, VALID TAPS, WIN/LOSS & SESSION TOKEN
// ===========================================================================
console.log('\n--- 4. Echo Match: In-place pad highlights, valid taps, loss notify & token cancellation ---');
const origRandom = Math.random;
// Force deterministic sequence: index 0 ('red') for every step (medium: startLength=3, stepMs=550)
Math.random = () => 0;

document.getElementById('launch-echo-match-btn').click();
renderAndAttach();
document.getElementById('start-echo-match-btn').click();
const echoStartHtml = renderDancePartyView();
document.body.setMockHtml(echoStartHtml);
attachDancePartyEvents();

notifyCount = 0;
const liveRegions = initLiveRegions();
if (liveRegions?.polite) liveRegions.polite.textContent = '';

assert(
  echoStartHtml.includes('<span id="echo-sequence-len">3</span>') && !!document.getElementById('echo-sequence-len'),
  'Initial render includes #echo-sequence-len with "3"'
);
assert(
  echoStartHtml.includes('id="echo-status-label"') && echoStartHtml.includes('>Watch closely...</span>') && !!document.getElementById('echo-status-label'),
  'Initial render includes #echo-status-label with "Watch closely..."'
);
assert(
  /<span id="echo-status-label"[^>]*role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"/.test(echoStartHtml),
  '#echo-status-label has role="status", aria-live="polite", and aria-atomic="true"'
);

// Accessibility checks for Echo Match pads: type="button", focus-visible, flex layout, number, shape, label
const echoPadMatches = [...echoStartHtml.matchAll(/<button\b([^>]*class="[^"]*echo-pad-btn[^"]*"[^>]*)>([\s\S]*?)<\/button>/g)];
assert(echoPadMatches.length === 4, `Echo Match medium renders 4 pad buttons (got ${echoPadMatches.length})`);
const expectedEchoPads = [
  { key: 'red', number: '1', label: 'Red' },
  { key: 'blue', number: '2', label: 'Blue' },
  { key: 'yellow', number: '3', label: 'Yellow' },
  { key: 'green', number: '4', label: 'Green' }
];
const echoPadSymbols = new Set();
echoPadMatches.forEach(([, attrs, inner], idx) => {
  const exp = expectedEchoPads[idx];
  assert(/\btype="button"/.test(attrs), `Echo pad ${exp.key} has type="button"`);
  assert(attrs.includes('focus-visible:ring-2'), `Echo pad ${exp.key} has visible focus-visible ring`);
  assert(
    attrs.includes('flex') && attrs.includes('flex-col') && attrs.includes('items-center') && attrs.includes('justify-center'),
    `Echo pad ${exp.key} has centered flex column layout classes`
  );
  assert(inner.includes(`>${exp.number}</span>`), `Echo pad ${exp.key} renders visible pad number ${exp.number}`);
  assert(inner.includes(`>${exp.label}</span>`), `Echo pad ${exp.key} renders visible color label "${exp.label}"`);
  const symMatch = inner.match(/aria-hidden="true">([^<]+)<\/span>/);
  assert(!!symMatch && symMatch[1].trim().length > 0, `Echo pad ${exp.key} renders decorative aria-hidden shape symbol`);
  if (symMatch) echoPadSymbols.add(symMatch[1].trim());
});
assert(echoPadSymbols.size === 4, 'All 4 Echo Match pads use distinct geometric shape symbols');

// Track #echo-status-label writes to verify syncEchoMatchUI does not rewrite unchanged turn text on every pad dim
const echoStatusEl = document.getElementById('echo-status-label');
let echoStatusWrites = 0;
let echoStatusValue = 'Watch closely...';
Object.defineProperty(echoStatusEl, 'textContent', {
  configurable: true,
  get: () => echoStatusValue,
  set: (val) => {
    echoStatusWrites++;
    echoStatusValue = val;
  }
});

// Advance 400ms lead-in -> first note ('red') lights up
advanceTime(400);
const redPad = document.querySelector('.echo-pad-btn[data-echo-pad-key="red"]');
const bluePad = document.querySelector('.echo-pad-btn[data-echo-pad-key="blue"]');
assert(!!redPad && !!bluePad, 'Echo Match pad buttons exist');
assert(
  redPad.className.includes('scale-105') && redPad.className.includes('border-white'),
  'First note highlights red pad with scale-105 and border-white in place'
);
assert(
  redPad.className.includes('flex') && redPad.className.includes('flex-col') && redPad.className.includes('items-center') && redPad.className.includes('justify-center') && redPad.className.includes('focus-visible:ring-2'),
  'syncEchoMatchUI preserves flex layout and focus-visible classes on active pad'
);
assert(
  redPad.style.backgroundColor === '#ef4444',
  `Active red pad backgroundColor has full opacity #ef4444 (got "${redPad.style.backgroundColor}")`
);
assert(
  bluePad.style.backgroundColor === '#3498dbcc',
  `Inactive blue pad backgroundColor has dimmed alpha #3498dbcc (got "${bluePad.style.backgroundColor}")`
);
assert(notifyCount === 0, `Highlighting first Echo note triggers 0 store.notify() calls (got ${notifyCount})`);

// Advance 385ms (550 * 0.7) -> first note dims (and step 1 RAF announcement has committed)
advanceTime(385);
assert(
  document.getElementById(LIVE_REGION_POLITE_ID)?.textContent === 'Step 1 of 3: Pad 1, Red',
  `playEchoSequence announces step 1 via announceStatus (got "${document.getElementById(LIVE_REGION_POLITE_ID)?.textContent}")`
);
assert(
  !redPad.className.includes('scale-105') && redPad.style.backgroundColor === '#ef4444cc',
  `Red pad dims in place after 70% of stepMs (got bg="${redPad.style.backgroundColor}")`
);
assert(
  redPad.className.includes('flex') && redPad.className.includes('flex-col') && redPad.className.includes('items-center') && redPad.className.includes('justify-center') && redPad.className.includes('focus-visible:ring-2'),
  'syncEchoMatchUI preserves flex layout and focus-visible classes after pad dims'
);
assert(
  echoStatusWrites === 0,
  `syncEchoMatchUI does not rewrite #echo-status-label when turn state is unchanged (writes=${echoStatusWrites})`
);
assert(notifyCount === 0, `Dimming first Echo note triggers 0 store.notify() calls (got ${notifyCount})`);

// Finish remaining 2 notes (note 2 + note 3)
advanceTime(165 + 550 + 550);
assert(
  document.getElementById('echo-status-label')?.textContent === 'Your turn!',
  `#echo-status-label switches to "Your turn!" after sequence ends (got "${document.getElementById('echo-status-label')?.textContent}")`
);
assert(
  echoStatusWrites === 1,
  `#echo-status-label updated exactly once when transitioning from Watch closely... to Your turn! (writes=${echoStatusWrites})`
);
assert(
  document.getElementById(LIVE_REGION_POLITE_ID)?.textContent === 'Step 3 of 3: Pad 1, Red',
  `playEchoSequence announces final step 3 without duplicating turn prompt (got "${document.getElementById(LIVE_REGION_POLITE_ID)?.textContent}")`
);
assert(notifyCount === 0, `Full 3-note Echo sequence playback triggers 0 store.notify() calls (got ${notifyCount})`);

// Tap all 3 valid pads ('red', 'red', 'red')
redPad.click();
assert(
  redPad.className.includes('scale-105') && redPad.style.backgroundColor === '#ef4444',
  'Valid tap highlights red pad in place'
);
advanceTime(200);
assert(
  !redPad.className.includes('scale-105') && redPad.style.backgroundColor === '#ef4444cc',
  'Valid tap highlight clears in place after 200 ms'
);
redPad.click();
advanceTime(200);
redPad.click(); // Completes 3-step round -> extends sequence to 4
assert(
  document.getElementById('echo-sequence-len')?.textContent === '4',
  `Completing round updates #echo-sequence-len in place to "4" (got "${document.getElementById('echo-sequence-len')?.textContent}")`
);
assert(
  document.getElementById('echo-status-label')?.textContent === 'Watch closely...',
  `Completing round updates #echo-status-label in place to "Watch closely..."`
);
assert(notifyCount === 0, `Valid Echo Match taps and round advancement trigger 0 store.notify() calls (got ${notifyCount})`);
const echoNotifies10s = notifyCount;

// Let the 4-note sequence play out (700ms delay + 4 * 550ms)
advanceTime(700 + 4 * 550);
assert(notifyCount === 0, `4-note Echo sequence playback triggers 0 store.notify() calls (got ${notifyCount})`);
assert(
  document.getElementById('echo-status-label')?.textContent === 'Your turn!',
  '#echo-status-label switches back to "Your turn!" after 4-note sequence'
);

// Tap WRONG pad ('blue' instead of 'red') -> triggers loss & store.notify()
bluePad.click();
assert(notifyCount === 1, `Wrong Echo Match tap triggers 1 store.notify() call via finishEchoMatchGame (got ${notifyCount})`);

// Verify echoSessionToken cancels pending playback timeouts on exit/abandon
renderAndAttach();
document.getElementById('start-echo-match-btn').click();
renderAndAttach();
notifyCount = 0;
advanceTime(400); // first note lights up
const padRefAfterStart = document.querySelector('.echo-pad-btn[data-echo-pad-key="red"]');
assert(padRefAfterStart.className.includes('scale-105'), 'Echo pad lit up before exit');
abandonDancePartyIfRunning();
const classAfterAbandon = padRefAfterStart.className;
advanceTime(5000);
assert(
  padRefAfterStart.className === classAfterAbandon,
  'Pending Echo Match timeouts aborted via echoSessionToken after abandonDancePartyIfRunning()'
);
assert(notifyCount === 0, `Aborted Echo Match timeouts trigger 0 store.notify() calls (got ${notifyCount})`);

Math.random = origRandom;

// ===========================================================================
// 5. BEFORE-VS-AFTER 10-SECOND SUMMARY
// ===========================================================================
console.log('\n--- 5. Simulated 10-second active-play store.notify() comparison ---');
console.log(`  Movement Rhythm Pads (7 taps + Fever lifecycle): before = 8, after = ${movementNotifies10s}`);
console.log(`  Color Dash (10s / 2 rounds, active ticks only):  before = 8 ticks (+2 round ends = 10), after = ${colorDashActiveTickNotifies} ticks (+2 round ends = ${colorDashNotifies10s})`);
console.log(`  Disco Challenge (10s active countdown):          before = 10, after = ${discoNotifies10s}`);
console.log(`  Echo Match (playback + 3 valid taps + 4-note):   before = 22, after = ${echoNotifies10s}`);
assert(
  movementNotifies10s === 0 && colorDashActiveTickNotifies === 0 && discoNotifies10s === 0 && echoNotifies10s === 0,
  'All four mini-games emit 0 store.notify() calls during active play'
);

// Restore globals
unsubscribe();
global.setTimeout = realSetTimeout;
global.clearTimeout = realClearTimeout;
global.setInterval = realSetInterval;
global.clearInterval = realClearInterval;

console.log('\n=============================================');
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('=============================================');
process.exit(failed > 0 ? 1 : 0);
