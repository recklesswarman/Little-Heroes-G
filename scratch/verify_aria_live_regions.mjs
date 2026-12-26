import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  LIVE_REGION_POLITE_ID,
  LIVE_REGION_ASSERTIVE_ID,
  initLiveRegions,
  announceStatus,
  liveRegionAttrs,
  statusLiveRegionAttrs,
  alertLiveRegionAttrs,
  logLiveRegionAttrs
} from '../src/utils/ariaControls.js';
import * as liveAnnouncerDirect from '../src/utils/liveAnnouncer.js';
import {
  renderParentPortalView,
  attachParentPortalListeners,
  setActiveAdminTab,
  resetParentAnalyticsErrorStateForTest
} from '../src/views/ParentPortalView.js';
import { setEchartsLoaderForTest, disposeAnalyticsCharts } from '../src/components/ParentAnalyticsCharts.js';
import { cloudFunctionsService } from '../src/services/cloudFunctionsService.js';
import {
  renderStoryLibraryView,
  loadMoreStoryWeaverBooks,
  __resetStoryLibraryStateForTests
} from '../src/views/StoryLibraryView.js';
import {
  ROUTE_ANNOUNCER_ID,
  ensureRouteAnnouncer,
  announceRouteChange
} from '../src/components/AppShell.js';
import { store } from '../src/state/store.js';
import {
  renderLetterSoundsView,
  attachLetterSoundsListeners
} from '../src/views/LetterSoundsView.js';
import {
  renderWorldAdventureMapView,
  attachWorldAdventureMapListeners
} from '../src/views/WorldAdventureMapView.js';
import {
  renderHouseholdLinkModal,
  setHouseholdLinkModalState,
  attachHouseholdLinkModalListeners
} from '../src/components/HouseholdLinkModal.js';
import {
  triggerInteractiveCelebration,
  closeInteractiveCelebration
} from '../src/components/InteractiveCelebrationOverlay.js';
import {
  renderDinoWorkoutView,
  attachDinoWorkoutListeners,
  abandonDinoWorkoutIfRunning
} from '../src/views/DinoWorkoutView.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(repoRoot, relPath), 'utf8');
}

// Deterministic synchronous RAF queue so tests never flake on real timers
let rafQueue = [];
let nextRafId = 1;
globalThis.requestAnimationFrame = (cb) => {
  const id = nextRafId++;
  rafQueue.push({ id, cb });
  return id;
};
globalThis.cancelAnimationFrame = (id) => {
  rafQueue = rafQueue.filter((item) => item.id !== id);
};

function flushRaf() {
  const pending = rafQueue.splice(0, rafQueue.length);
  for (const item of pending) {
    item.cb(16);
  }
}

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`  ✅ ${name}`);
}
async function checkAsync(name, fn) {
  await fn();
  passed++;
  console.log(`  ✅ ${name}`);
}

console.log('🧪 Running Shared Persistent Live-Region Announcer Verification Suite...\n');

// 1. Shell mounting, persistence across app.innerHTML replacement, and idempotency
check('initLiveRegions mounts persistent polite and assertive sr-only regions on document.body outside #app', () => {
  let app = document.getElementById('app');
  if (!app) {
    app = document.createElement('div');
    app.id = 'app';
    document.body.appendChild(app);
  }

  const regions = initLiveRegions();
  assert.ok(regions, 'Expected initLiveRegions() to return region handles');
  const { polite, assertive } = regions;

  assert.equal(polite.id, LIVE_REGION_POLITE_ID);
  assert.equal(polite.className, 'sr-only');
  assert.equal(polite.getAttribute('role'), 'status');
  assert.equal(polite.getAttribute('aria-live'), 'polite');
  assert.equal(polite.getAttribute('aria-atomic'), 'true');
  assert.equal(polite.parentElement, document.body);

  assert.equal(assertive.id, LIVE_REGION_ASSERTIVE_ID);
  assert.equal(assertive.className, 'sr-only');
  assert.equal(assertive.getAttribute('role'), 'alert');
  assert.equal(assertive.getAttribute('aria-live'), 'assertive');
  assert.equal(assertive.getAttribute('aria-atomic'), 'true');
  assert.equal(assertive.parentElement, document.body);

  // Idempotent on repeat calls
  const again = initLiveRegions();
  assert.equal(again.polite, polite);
  assert.equal(again.assertive, assertive);
  const bodyLiveChildren = document.body.children.filter(
    (c) => c.id === LIVE_REGION_POLITE_ID || c.id === LIVE_REGION_ASSERTIVE_ID
  );
  assert.equal(bodyLiveChildren.length, 2);

  // Full app.innerHTML replacement never destroys the shell live regions
  app.innerHTML = '<main><h1>View 1</h1></main>';
  app.innerHTML = '<main><h1>View 2</h1></main>';
  assert.equal(document.getElementById(LIVE_REGION_POLITE_ID), polite);
  assert.equal(document.getElementById(LIVE_REGION_ASSERTIVE_ID), assertive);
  assert.equal(polite.parentElement, document.body);
  assert.equal(assertive.parentElement, document.body);
});

// 2. Clear-before-RAF repeat announcement, politeness routing, empty guards, and no focus shift
check('announceStatus clears before RAF so repeated identical messages re-announce without moving focus', () => {
  const { polite, assertive } = initLiveRegions();
  let focusCalls = 0;
  polite.focus = () => { focusCalls++; };
  assertive.focus = () => { focusCalls++; };

  assert.equal(announceStatus('Copied!'), true);
  assert.equal(polite.textContent, '', 'Polite region must clear synchronously before RAF');
  flushRaf();
  assert.equal(polite.textContent, 'Copied!');

  // Second identical announcement must clear synchronously and re-populate on next frame
  assert.equal(announceStatus('Copied!'), true);
  assert.equal(polite.textContent, '', 'Repeated identical message must clear region before RAF');
  flushRaf();
  assert.equal(polite.textContent, 'Copied!');

  // Assertive routing
  assert.equal(announceStatus('Invalid email address', { politeness: 'assertive' }), true);
  assert.equal(assertive.textContent, '');
  flushRaf();
  assert.equal(assertive.textContent, 'Invalid email address');
  assert.equal(polite.textContent, 'Copied!', 'Assertive announcement must not clobber polite region');

  // Whitespace / empty message no-ops
  assert.equal(announceStatus('   '), false);
  assert.equal(announceStatus(''), false);
  assert.equal(focusCalls, 0, 'announceStatus must never shift keyboard focus');
});

// 3. Non-DOM safety guard
check('initLiveRegions and announceStatus are safe when document is undefined', () => {
  const savedDoc = globalThis.document;
  try {
    globalThis.document = undefined;
    assert.equal(initLiveRegions(), null);
    assert.equal(announceStatus('Safe in Node'), false);
  } finally {
    globalThis.document = savedDoc;
  }
});

// 4. HouseholdLinkModal clipboard copy announcement
await checkAsync('HouseholdLinkModal #household-copy-btn keeps text swap and announces Household code copied', async () => {
  const { polite } = initLiveRegions();
  polite.textContent = '';
  const app = document.getElementById('app');
  store.state.household.syncCode = 'HERO-4321';
  store.unlockParentSession();
  setHouseholdLinkModalState({ isOpen: true });
  app.innerHTML = renderHouseholdLinkModal();
  attachHouseholdLinkModalListeners();

  const prevNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: {
      ...(globalThis.navigator || {}),
      clipboard: { writeText: () => Promise.resolve() }
    }
  });
  try {
    const copyBtn = document.getElementById('household-copy-btn');
    assert.ok(copyBtn, 'Expected #household-copy-btn to render');
    const copyLabel = copyBtn.querySelector('[data-copy-label]') || copyBtn;
    copyBtn.click();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(copyLabel.textContent, 'Copied!');
    flushRaf();
    assert.equal(polite.textContent, 'Household code copied');
  } finally {
    if (prevNavDesc) Object.defineProperty(globalThis, 'navigator', prevNavDesc);
    setHouseholdLinkModalState({ isOpen: false });
    store.lockParentSession();
  }
});

// 5. LetterSoundsView phonics card announcement + role="status" aria-live="off"
check('LetterSoundsView announces selected phonics card politely and marks [data-letter-focus] aria-live="off"', () => {
  const { polite } = initLiveRegions();
  polite.textContent = '';
  const app = document.getElementById('app');
  app.innerHTML = renderLetterSoundsView();
  attachLetterSoundsListeners();

  const mBtn = document.querySelector('[data-letter="M"]');
  assert.ok(mBtn, 'Expected M letter card button');
  mBtn.click();
  flushRaf();
  assert.ok(
    polite.textContent.toLowerCase().includes('m'),
    `Expected polite announcement for letter M, got "${polite.textContent}"`
  );

  // The on-screen card is not a live region itself (the shared announcer reads it once)
  const html = renderLetterSoundsView();
  assert.ok(html.includes('data-letter-focus="M"'));
  assert.ok(!/data-letter-focus="M"[^>]*(role="(status|alert)"|aria-live=)/.test(html));
});

// 6. WorldAdventureMapView quiz hint banner announcement + role="status" aria-live="off"
check('WorldAdventureMapView announces new quiz hint politely and marks [data-quiz-hint-banner] aria-live="off"', () => {
  const { polite } = initLiveRegions();
  polite.textContent = '';
  const app = document.getElementById('app');
  store.setWorldMapTab('path');
  app.innerHTML = renderWorldAdventureMapView();
  attachWorldAdventureMapListeners();

  // Launch a multiple-choice learning realm game
  const launchBtn = document.querySelector('[data-launch-game="rex_word_wall"]')
    || document.querySelector('[data-launch-game]');
  assert.ok(launchBtn, 'Expected a mini-game launch button');
  // The quiz shuffles its questions with Math.random. Seed it so the same question (one that
  // has a hint) comes up on every run instead of failing whenever the shuffle picks one without.
  const realRandom = Math.random;
  let seed = 42;
  Math.random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  try {
  launchBtn.click();

  app.innerHTML = renderWorldAdventureMapView();
  attachWorldAdventureMapListeners();

  // Click options until one produces a hint (wrong answer)
  const optBtns = document.querySelectorAll('.world-game-opt-btn');
  assert.ok(optBtns.length >= 2, 'Expected multiple quiz options');

  let announcedHint = '';
  for (const opt of optBtns) {
    polite.textContent = '';
    opt.click();
    flushRaf();
    if (polite.textContent.startsWith("Rex's hint:")) {
      announcedHint = polite.textContent;
      break;
    }
  }
  assert.ok(announcedHint.startsWith("Rex's hint:"), 'Expected wrong quiz option to announce Rex hint politely');
  } finally {
    Math.random = realRandom;
  }

  const hintHtml = renderWorldAdventureMapView();
  assert.ok(hintHtml.includes('data-quiz-hint-banner'));
  assert.ok(!/data-quiz-hint-banner[^>]*(role="(status|alert)"|aria-live=)/.test(hintHtml));

  // Clean up active mini-game
  const exitBtn = document.getElementById('world-game-exit-btn');
  if (exitBtn) exitBtn.click();
});

// 7. InteractiveCelebrationOverlay throttled star counter (every 5) and timer milestones (start, 5s, completion)
check('InteractiveCelebrationOverlay throttles pop counter to every 5 stars and timer to start, 5s, and completion', () => {
  const { polite } = initLiveRegions();
  polite.textContent = '';

  const announcements = [];
  const captureAnnouncement = () => {
    const prev = polite.textContent;
    flushRaf();
    if (polite.textContent && polite.textContent !== prev) {
      announcements.push(polite.textContent);
    }
  };

  let intervalCb = null;
  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;

  globalThis.setInterval = (cb) => {
    intervalCb = cb;
    return 9991;
  };
  globalThis.clearInterval = () => { intervalCb = null; };
  globalThis.setTimeout = () => 9992;
  globalThis.clearTimeout = () => {};

  try {
    triggerInteractiveCelebration(15);
    captureAnnouncement();

    const overlay = document.getElementById('interactive-celebration-container');
    assert.ok(overlay, 'Expected celebration overlay');
    assert.ok(!/id="pop-counter-badge"[^>]*(role=|aria-live=)/.test(overlay.innerHTML));
    assert.ok(!/id="celebration-timer-display"[^>]*(role=|aria-live=)/.test(overlay.innerHTML));

    // Start milestone announced once
    assert.equal(announcements.length, 1);
    assert.ok(announcements[0].includes('15 seconds'));

    // Tick 14 -> 6: zero timer announcements
    assert.ok(typeof intervalCb === 'function', 'Expected timer interval callback');
    for (let s = 14; s >= 6; s--) {
      intervalCb();
      captureAnnouncement();
    }
    assert.equal(announcements.length, 1, 'Ticks 14..6 must not announce');

    // Tick 5: announce 5 seconds left
    intervalCb();
    captureAnnouncement();
    assert.equal(announcements.length, 2);
    assert.equal(announcements[1], '5 seconds left!');

    // Tick 4 -> 1: zero timer announcements
    for (let s = 4; s >= 1; s--) {
      intervalCb();
      captureAnnouncement();
    }
    assert.equal(announcements.length, 2, 'Ticks 4..1 must not announce');

    // Tick 0: completion milestone
    intervalCb();
    captureAnnouncement();
    assert.equal(announcements.length, 3);
    assert.ok(announcements[2].includes('Celebration complete!'));

    closeInteractiveCelebration();
  } finally {
    rafQueue.length = 0;
    globalThis.setInterval = origSetInterval;
    globalThis.clearInterval = origClearInterval;
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
  }

  // Verify every-5-stars throttling logic in InteractiveCelebrationOverlay.js
  const overlaySrc = readRepoFile('src/components/InteractiveCelebrationOverlay.js');
  assert.ok(overlaySrc.includes('poppedStarsCount > 0 && poppedStarsCount % 5 === 0'));
  assert.ok(overlaySrc.includes('announceStatus(`${poppedStarsCount} stars popped!`, { politeness: \'polite\' })'));
});

// 8. One shared announcer: route changes go through it, and nothing it announces is also
//    a live region of its own (that would read each message twice).
check('Route announcements use the shared polite region; there is no second route live region', () => {
  const regions = initLiveRegions();
  const before = document.body.children.length;
  assert.equal(ensureRouteAnnouncer(), regions.polite);
  assert.equal(ROUTE_ANNOUNCER_ID, LIVE_REGION_POLITE_ID);
  announceRouteChange('Hero Shop');
  flushRaf();
  assert.equal(regions.polite.textContent, 'Hero Shop');
  // Navigating to the same screen again is still read out (cleared, then set)
  announceRouteChange('Hero Shop');
  assert.equal(regions.polite.textContent, '');
  flushRaf();
  assert.equal(regions.polite.textContent, 'Hero Shop');
  // A newer polite message in the same frame replaces the queued one (no doubling)
  announceRouteChange('Pet Sanctuary');
  announceStatus('Household code copied');
  flushRaf();
  assert.equal(regions.polite.textContent, 'Household code copied');
  assert.equal(rafQueue.length, 0);
  assert.equal(document.body.children.length, before, 'no extra live region is created');
  assert.equal(document.getElementById('route-announcer'), null, 'the old #route-announcer is gone');

  const appShellSrc = readRepoFile('src/components/AppShell.js');
  assert.ok(appShellSrc.includes("from '../utils/liveAnnouncer.js'"));
  assert.ok(!/setAttribute\('aria-live'/.test(appShellSrc), 'AppShell must not build its own live region');
  const mainSrc = readRepoFile('src/main.js');
  assert.ok(mainSrc.includes('ensureRouteAnnouncer();'));
  assert.ok(!mainSrc.includes('initLiveRegions'), 'main.js mounts the regions once, via ensureRouteAnnouncer()');
});

check('Messages sent to the shared announcer are not also live regions on screen', () => {
  const noLive = (src, marker) => {
    const at = src.indexOf(marker);
    assert.ok(at >= 0, `missing ${marker}`);
    const tag = src.slice(src.lastIndexOf('<', at), src.indexOf('>', at) + 1);
    assert.ok(!/role="(status|alert)"|aria-live=/.test(tag), `${marker} must not be a live region: ${tag}`);
  };
  const portalSrc = readRepoFile('src/views/ParentPortalView.js');
  for (const id of ['steering-save-feedback', 'coparent-authorized-banner', 'add-parent-error', 'screentime-save-feedback']) {
    noLive(portalSrc, `id="${id}"`);
  }
  const studioSrc = readRepoFile('src/views/ParentStudioView.js');
  noLive(studioSrc, 'id="studio-spline-url-input-msg"');
  assert.ok(studioSrc.includes("announceStatus(text, { politeness: error ? 'assertive' : 'polite' });"));
  assert.ok(portalSrc.includes("announceStatus(text, { politeness: error ? 'assertive' : 'polite' });"));
  assert.ok(!portalSrc.includes("setAttribute('aria-live', 'off')"));
  assert.ok(portalSrc.includes("announceStatus(addParentError, { politeness: 'assertive' });"));
  assert.ok(portalSrc.includes("announceStatus(errMsg, { politeness: 'assertive' });"));
  // Passkey add/remove results are announced once each (success polite, failure assertive).
  assert.equal((portalSrc.match(/announceStatus\(passkeyActionFeedback\.text, \{ politeness: 'polite' \}\);/g) || []).length, 2);
  assert.equal((portalSrc.match(/announceStatus\(passkeyActionFeedback\.text, \{ politeness: 'assertive' \}\);/g) || []).length, 2);

  const settingsSrc = readRepoFile('src/views/SettingsTabPanel.js');
  for (const id of ['biometric-test-feedback', 'pin-save-feedback', 'pin-save-error']) {
    noLive(settingsSrc, `id="${id}"`);
  }

  const battleSrc = readRepoFile('src/views/BattleView.js');
  for (const id of ['deflect-flurry-banner', 'boss-shield-banner', 'mini-challenge-banner']) {
    noLive(battleSrc, `id="${id}"`);
  }
  assert.ok(battleSrc.includes('lastAnnouncedAlertSlot'));
  assert.ok(battleSrc.includes("nextSlotPoliteness = 'assertive';"));
  assert.ok(battleSrc.includes("nextSlotPoliteness = 'polite';"));
  const tickStart = battleSrc.indexOf('function updateMiniChallengeTick');
  const tickEnd = battleSrc.indexOf('function resolveMiniChallenge');
  assert.ok(tickStart > 0 && tickEnd > tickStart);
  const tickBody = battleSrc.slice(tickStart, tickEnd);
  assert.equal(tickBody.includes('announceStatus'), false, 'mini-challenge 1s tick must not announce');
  assert.equal(tickBody.includes('syncPriorityAlertSlot'), false, 'mini-challenge 1s tick must not re-sync slot');

  // Unrelated live regions stay as they were
  const indexHtml = readRepoFile('index.html');
  assert.ok(indexHtml.includes("toast.setAttribute('role', 'status');"));
  const welcomeAuthSrc = readRepoFile('src/components/welcomeAuthShell.js');
  assert.ok(welcomeAuthSrc.includes('id="auth-error-banner" role="alert"'));

  // DinoWorkoutView visible overlays must not duplicate the shared live region
  const workoutSrc = readRepoFile('src/views/DinoWorkoutView.js');
  for (const id of ['workout-ready-display', 'workout-rest-display', 'workout-phase-label']) {
    noLive(workoutSrc, `id="${id}"`);
  }
});

check('DinoWorkoutView announces countdown start/GO, halfway once, pause/resume/restart, water break, and completion with zero 1s tick announcements', () => {
  const { polite } = initLiveRegions();
  polite.textContent = '';

  const announcements = [];
  const capture = () => {
    flushRaf();
    if (polite.textContent) {
      announcements.push(polite.textContent);
      polite.textContent = '';
    }
  };

  const scheduled = new Map();
  let nextId = 1;
  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;
  globalThis.setInterval = (fn) => {
    const id = nextId++;
    scheduled.set(id, fn);
    return id;
  };
  globalThis.clearInterval = (id) => {
    scheduled.delete(id);
  };

  const tick = (times = 1) => {
    for (let i = 0; i < times; i++) {
      for (const [id, fn] of Array.from(scheduled.entries())) {
        if (scheduled.has(id)) fn();
      }
      capture();
    }
  };

  const mountWorkout = () => {
    document.body.setMockHtml(renderDinoWorkoutView());
    attachDinoWorkoutListeners();
  };

  try {
    abandonDinoWorkoutIfRunning();
    mountWorkout();

    // Choose 30s toddler tier & Practice mode for fast deterministic ticking
    document.querySelector('.duration-tier-btn[data-tier="toddler"]').click();
    mountWorkout();
    document.getElementById('btn-mode-practice').click();
    mountWorkout();

    // Start countdown -> announces Get ready
    announcements.length = 0;
    document.getElementById('btn-start-workout').click();
    capture();
    assert.equal(announcements.length, 1);
    assert.match(announcements[0], /^Get ready for /);

    // Countdown ticks 2 and 1 -> zero announcements
    tick(2);
    assert.equal(announcements.length, 1, 'Ready countdown ticks 2 and 1 must not announce');

    // Countdown GO! -> announces Go!
    tick(1);
    assert.equal(announcements.length, 2);
    assert.match(announcements[1], /^Go! /);

    // Transition into active timer (30s)
    tick(1);
    assert.equal(announcements.length, 2);

    // Ticks 29..16 -> zero per-second announcements
    tick(14);
    assert.equal(announcements.length, 2, 'Active 1s ticks before halfway must not announce');

    // Tick 15 -> halfway transition announced once
    tick(1);
    assert.equal(announcements.length, 3);
    assert.match(announcements[2], /^Halfway!/);

    // Ticks 14..12 -> zero per-second announcements after halfway
    tick(3);
    assert.equal(announcements.length, 3, 'Active 1s ticks after halfway must not re-announce');

    // Pause, Resume, Restart announcements
    document.getElementById('btn-pause-resume').click();
    capture();
    assert.equal(announcements.at(-1), 'Workout paused.');

    document.getElementById('btn-pause-resume').click();
    capture();
    assert.equal(announcements.at(-1), 'Workout resumed.');

    document.getElementById('btn-repeat-move').click();
    capture();
    assert.match(announcements.at(-1), /^Restarted /);

    // Tick full 30s restarted move to completion -> 1 halfway + 1 practice completion
    const beforeRun = announcements.length;
    tick(30);
    assert.equal(announcements.length, beforeRun + 2, 'Expected exactly halfway + completion announcements for 30s move');
    assert.match(announcements[beforeRun], /^Halfway!/);
    assert.match(announcements[beforeRun + 1], /complete! Claim your rewards!/);

    // Circuit mode: Move 1 completion -> 10s water break announcement, zero rest tick announcements
    abandonDinoWorkoutIfRunning();
    mountWorkout();
    document.getElementById('btn-mode-circuit').click();
    mountWorkout();
    document.querySelector('.duration-tier-btn[data-tier="toddler"]').click();
    mountWorkout();

    announcements.length = 0;
    document.getElementById('btn-start-workout').click();
    capture();
    tick(4); // ready -> active
    tick(30); // complete Move 1 -> water break
    assert.match(announcements.at(-1), /10-second water break!.*Next up: Move 2 of 8/);

    const countAtRestStart = announcements.length;
    tick(9); // rest ticks 9..1 -> zero announcements
    assert.equal(announcements.length, countAtRestStart, '1s water break ticks must not announce');

    // Jump to Move 8 and complete -> Grand Dino Circuit complete announcement
    abandonDinoWorkoutIfRunning();
    mountWorkout();
    document.querySelector('.duration-tier-btn[data-tier="toddler"]').click();
    mountWorkout();
    document.querySelector('.circuit-step-dot[data-index="7"]').click();
    mountWorkout();
    document.getElementById('btn-start-workout').click();
    capture();
    tick(4);
    tick(30);
    assert.match(announcements.at(-1), /^Grand Dino Circuit complete!/);
  } finally {
    abandonDinoWorkoutIfRunning();
    rafQueue.length = 0;
    globalThis.setInterval = origSetInterval;
    globalThis.clearInterval = origClearInterval;
  }
});

// 11. Shared live-region attribute helpers exported from liveAnnouncer.js and re-exported from ariaControls.js
check('liveAnnouncer.js exports shared live-region attribute helpers and ariaControls.js re-exports them', () => {
  assert.equal(liveRegionAttrs, liveAnnouncerDirect.liveRegionAttrs);
  assert.equal(statusLiveRegionAttrs, liveAnnouncerDirect.statusLiveRegionAttrs);
  assert.equal(alertLiveRegionAttrs, liveAnnouncerDirect.alertLiveRegionAttrs);
  assert.equal(logLiveRegionAttrs, liveAnnouncerDirect.logLiveRegionAttrs);

  assert.equal(statusLiveRegionAttrs(), 'role="status" aria-live="polite" aria-atomic="true"');
  assert.equal(statusLiveRegionAttrs({ busy: true }), 'role="status" aria-live="polite" aria-atomic="true" aria-busy="true"');
  assert.equal(statusLiveRegionAttrs({ atomic: false }), 'role="status" aria-live="polite" aria-atomic="false"');

  assert.equal(alertLiveRegionAttrs(), 'role="alert" aria-live="assertive" aria-atomic="true"');
  assert.equal(alertLiveRegionAttrs({ busy: true }), 'role="alert" aria-live="assertive" aria-atomic="true" aria-busy="true"');

  assert.equal(logLiveRegionAttrs(), 'role="log" aria-live="polite" aria-atomic="false"');
  assert.equal(logLiveRegionAttrs({ busy: true, relevant: 'additions text' }), 'role="log" aria-live="polite" aria-atomic="false" aria-busy="true" aria-relevant="additions text"');

  // Invalid inputs fall back safely
  assert.equal(liveRegionAttrs({ role: 'invalid', politeness: 'bogus' }), 'role="status" aria-live="polite"');
  assert.equal(liveRegionAttrs({ role: 'alert' }), 'role="alert" aria-live="assertive"');
});

// 12. ParentPortalView: #analytics-chat-thread (role="log"), #chat-streaming-bubble (aria-live="off"),
//     isLoadingInsights (role="status" aria-busy="true"), and terminal-only announceStatus in handleChatSubmit
await checkAsync('ParentPortalView exposes log/status live regions and announces chat outcomes once without chunk flooding', async () => {
  const { polite, assertive } = initLiveRegions();
  polite.textContent = '';
  assertive.textContent = '';

  const origGetParentInsights = cloudFunctionsService.getParentInsights;
  const origGetState = store.getState;
  const app = document.getElementById('app');

  setEchartsLoaderForTest(() => ({
    init: () => ({ setOption: () => {}, resize: () => {}, dispose: () => {} })
  }));
  store.unlockParentSession();
  resetParentAnalyticsErrorStateForTest();
  setActiveAdminTab('reports');

  try {
    const reportsHtml = renderParentPortalView();
    assert.ok(
      /<div id="analytics-chat-thread"[^>]*role="log"[^>]*aria-live="polite"/.test(reportsHtml),
      'Expected #analytics-chat-thread to have role="log" and aria-live="polite"'
    );
    assert.ok(
      /<div id="chat-streaming-bubble"[^>]*aria-live="off"/.test(reportsHtml),
      'Expected #chat-streaming-bubble to suppress per-chunk reads via aria-live="off"'
    );

    // Loading insights panel renders role="status" aria-live="polite" aria-busy="true"
    let resolveInsights;
    cloudFunctionsService.getParentInsights = () => new Promise((resolve) => {
      resolveInsights = resolve;
    });
    app.innerHTML = reportsHtml;
    attachParentPortalListeners();
    const genBtn = document.getElementById('admin-generate-insights-btn');
    assert.ok(genBtn, 'Expected #admin-generate-insights-btn to render');
    genBtn.click();
    const loadingHtml = renderParentPortalView();
    assert.ok(
      /<div[^>]*role="status"[^>]*aria-live="polite"[^>]*aria-busy="true"[^>]*>[\s\S]*Analyzing family habits and sibling consistency\.\.\./.test(loadingHtml),
      'Expected isLoadingInsights panel to render role="status", aria-live="polite", and aria-busy="true"'
    );
    resolveInsights({ insights: null });
    await new Promise((r) => setTimeout(r, 10));

    // Chat error path announces once via assertive channel (no double announcement)
    resetParentAnalyticsErrorStateForTest();
    app.innerHTML = renderParentPortalView();
    attachParentPortalListeners();
    const chatForm = document.getElementById('analytics-chat-form');
    const chatInput = document.getElementById('analytics-chat-input');
    const chatThread = document.getElementById('analytics-chat-thread');
    assert.ok(chatForm && chatInput && chatThread, 'Expected analytics chat controls');
    if (typeof chatThread.insertBefore !== 'function') {
      chatThread.insertBefore = (node) => chatThread.appendChild(node);
    }

    polite.textContent = '';
    assertive.textContent = '';
    chatInput.value = 'Check daily screen time';
    // Only the chat's own read fails. The Portal's timers also read the state, and one may run meanwhile.
    store.getState = (...args) => {
      if (new Error().stack.includes('buildGroundedHouseholdContext')) throw new Error('Simulated chat failure');
      return origGetState.apply(store, args);
    };
    chatForm.dispatchEvent({ type: 'submit', preventDefault: () => {} });
    await new Promise((r) => setTimeout(r, 10));
    store.getState = origGetState;
    flushRaf();
    assert.equal(
      assertive.textContent,
      'I encountered a temporary issue reading the records. Please try again.',
      'Expected handleChatSubmit error to announce once via assertive live region'
    );
    assert.equal(polite.textContent, '', 'Error path must not also write to polite live region');

    // Verify source structure: onChunk does not call announceStatus; onComplete & onError do
    const portalSrc = readRepoFile('src/views/ParentPortalView.js');
    const chatFnStart = portalSrc.indexOf('const handleChatSubmit = async');
    const chatFnEnd = portalSrc.indexOf('if (chatForm)', chatFnStart);
    assert.ok(chatFnStart > 0 && chatFnEnd > chatFnStart);
    const chatFnBody = portalSrc.slice(chatFnStart, chatFnEnd);
    const onChunkBlock = chatFnBody.slice(chatFnBody.indexOf('onChunk:'), chatFnBody.indexOf('onComplete:'));
    assert.equal(onChunkBlock.includes('announceStatus'), false, 'onChunk must never call announceStatus');
    assert.ok(chatFnBody.includes("announceStatus(fullText, { politeness: 'polite' });"), 'onComplete must announce reply politely');
    assert.ok(chatFnBody.includes("announceStatus(errReply, { politeness: 'assertive' });"), 'onError must announce failure assertively');
  } finally {
    store.getState = origGetState;
    cloudFunctionsService.getParentInsights = origGetParentInsights;
    resetParentAnalyticsErrorStateForTest();
    setEchartsLoaderForTest(null);
    disposeAnalyticsCharts();
    store.lockParentSession();
  }
});

// 13. StoryLibraryView: offline notice (status) and libraryState.error (alert), no double announceStatus
await checkAsync('StoryLibraryView renders polite status for offline notice and assertive alert for libraryState.error', async () => {
  __resetStoryLibraryStateForTests();
  const prevNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: { ...(globalThis.navigator || {}), onLine: false }
  });
  try {
    const offlineHtml = renderStoryLibraryView();
    assert.ok(
      /<p[^>]*role="status"[^>]*aria-live="polite"[^>]*>You're offline\./.test(offlineHtml),
      'Expected offline notice to render role="status" and aria-live="polite"'
    );
  } finally {
    if (prevNavDesc) Object.defineProperty(globalThis, 'navigator', prevNavDesc);
  }

  // Trigger libraryState.error via failing fetchImpl
  await loadMoreStoryWeaverBooks(() => Promise.reject(new Error('network down')));
  const errorHtml = renderStoryLibraryView();
  assert.ok(
    /<p[^>]*role="alert"[^>]*aria-live="assertive"[^>]*>Couldn&#39;t reach StoryWeaver just now\./.test(errorHtml)
    || /<p[^>]*role="alert"[^>]*aria-live="assertive"[^>]*>Couldn't reach StoryWeaver just now\./.test(errorHtml),
    'Expected libraryState.error to render role="alert" and aria-live="assertive"'
  );
  __resetStoryLibraryStateForTests();

  const storySrc = readRepoFile('src/views/StoryLibraryView.js');
  assert.equal(storySrc.includes('announceStatus'), false, 'StoryLibraryView inline live regions must not duplicate announceStatus');
});

// 14. HouseholdLinkModal & ParentLockModal: shared alert/status helpers with no double announceStatus
check('HouseholdLinkModal and ParentLockModal use shared live-region helpers without double announcements', () => {
  const householdSrc = readRepoFile('src/components/HouseholdLinkModal.js');
  assert.ok(
    householdSrc.includes('<span ${alertLiveRegionAttrs()} class="text-[10px] text-error font-bold">${escapeHtml(activeInviteState.error)}</span>'),
    'Expected HouseholdLinkModal activeInviteState.error to use alertLiveRegionAttrs()'
  );
  assert.ok(
    householdSrc.includes('<span ${statusLiveRegionAttrs()} class="text-[10px] text-primary font-bold">${escapeHtml(activeInviteState.status)}</span>'),
    'Expected HouseholdLinkModal activeInviteState.status to use statusLiveRegionAttrs()'
  );
  // Invite generate/revoke handlers must not double-announce alongside inline live regions
  const inviteStart = householdSrc.indexOf("document.getElementById('household-generate-invite-btn')");
  const inviteEnd = householdSrc.indexOf("document.getElementById('household-copy-invite-btn')", inviteStart);
  assert.ok(inviteStart > 0 && inviteEnd > inviteStart);
  const inviteHandlersBody = householdSrc.slice(inviteStart, inviteEnd);
  assert.equal(inviteHandlersBody.includes('announceStatus'), false, 'Invite error/status handlers must not double-announce via announceStatus');

  const lockSrc = readRepoFile('src/components/ParentLockModal.js');
  assert.ok(
    lockSrc.includes('<p ${alertLiveRegionAttrs()} class="text-xs font-bold text-error bg-error/10 border border-error/30 rounded-xl py-2 px-3 w-full">${escapeHtml(passkeyStatusMsg)}</p>'),
    'Expected ParentLockModal passkeyStatusMsg to use alertLiveRegionAttrs()'
  );
  assert.equal(lockSrc.includes('announceStatus'), false, 'ParentLockModal inline alert must not duplicate announceStatus');
});

console.log(`\n✅ All ${passed} live-region announcer checks passed!\n`);
process.exit(0);
