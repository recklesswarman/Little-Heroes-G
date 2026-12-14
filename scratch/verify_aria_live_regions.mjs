import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  LIVE_REGION_POLITE_ID,
  LIVE_REGION_ASSERTIVE_ID,
  initLiveRegions,
  announceStatus
} from '../src/utils/ariaControls.js';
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
check('HouseholdLinkModal #household-copy-btn keeps text swap and announces Household code copied', () => {
  const { polite } = initLiveRegions();
  polite.textContent = '';
  const app = document.getElementById('app');
  store.state.household.syncCode = 'HERO-8842';
  store.unlockParentSession();
  setHouseholdLinkModalState({ isOpen: true });
  app.innerHTML = renderHouseholdLinkModal();
  attachHouseholdLinkModalListeners();

  const copyBtn = document.getElementById('household-copy-btn');
  assert.ok(copyBtn, 'Expected #household-copy-btn to render');
  copyBtn.click();
  assert.equal(copyBtn.textContent, 'Copied!');
  flushRaf();
  assert.equal(polite.textContent, 'Household code copied');

  setHouseholdLinkModalState({ isOpen: false });
  store.lockParentSession();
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

  // Re-render to inspect [data-letter-focus]
  const html = renderLetterSoundsView();
  assert.ok(html.includes('data-letter-focus="M" role="status" aria-live="off"'));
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

  const hintHtml = renderWorldAdventureMapView();
  assert.ok(hintHtml.includes('data-quiz-hint-banner role="status" aria-live="off"'));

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
    assert.ok(overlay.innerHTML.includes('id="pop-counter-badge" role="status" aria-live="off"'));
    assert.ok(overlay.innerHTML.includes('id="celebration-timer-display" aria-live="off"'));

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

// 8. Static coverage check across all 7 active files + guardrails
check('All 7 active files wire the 17 status elements cleanly and preserve existing live regions & QuestMapView', () => {
  const mainSrc = readRepoFile('src/main.js');
  assert.ok(mainSrc.includes("import { initLiveRegions } from './utils/ariaControls.js';"));
  assert.ok(mainSrc.includes('initLiveRegions();'));

  const portalSrc = readRepoFile('src/views/ParentPortalView.js');
  assert.ok(portalSrc.includes("announceStatus(text, { politeness: error ? 'assertive' : 'polite' });"));
  assert.ok(portalSrc.includes("el.setAttribute('aria-live', 'off');"));
  assert.ok(portalSrc.includes('id="steering-save-feedback" role="status" aria-live="off"'));
  assert.ok(portalSrc.includes('id="coparent-authorized-banner" role="status" aria-live="off"'));
  assert.ok(portalSrc.includes('id="studio-spline-url-input-msg" role="alert" aria-live="off"'));
  assert.ok(portalSrc.includes('id="add-parent-error" role="alert" aria-live="off"'));
  assert.ok(portalSrc.includes("announceStatus('Household code copied', { politeness: 'polite' });"));
  assert.ok(portalSrc.includes("announceStatus('Instructions copied', { politeness: 'polite' });"));
  assert.ok(portalSrc.includes("announceStatus(steeringSaveFeedback, { politeness: 'polite' });"));
  assert.ok(portalSrc.includes("announceStatus(addParentError, { politeness: 'assertive' });"));
  assert.ok(portalSrc.includes("announceStatus(msg, { politeness: 'polite' });"));
  assert.ok(portalSrc.includes("announceStatus(errMsg, { politeness: 'assertive' });"));

  const settingsSrc = readRepoFile('src/views/SettingsTabPanel.js');
  assert.ok(settingsSrc.includes('id="biometric-test-feedback" role="status" aria-live="off"'));
  // Existing live regions at L249-L250 remain intact
  assert.ok(settingsSrc.includes('id="pin-save-feedback" role="status"'));
  assert.ok(settingsSrc.includes('id="pin-save-error" role="alert"'));

  const battleSrc = readRepoFile('src/views/BattleView.js');
  assert.ok(battleSrc.includes('id="deflect-flurry-banner" role="alert" aria-live="off"'));
  assert.ok(battleSrc.includes('id="boss-shield-banner" role="alert" aria-live="off"'));
  assert.ok(battleSrc.includes('id="mini-challenge-banner" role="status" aria-live="off"'));
  assert.ok(battleSrc.includes('lastAnnouncedAlertSlot'));
  assert.ok(battleSrc.includes("nextSlotPoliteness = 'assertive';"));
  assert.ok(battleSrc.includes("nextSlotPoliteness = 'polite';"));
  // Verify updateMiniChallengeTick does not call announceStatus
  const tickStart = battleSrc.indexOf('function updateMiniChallengeTick');
  const tickEnd = battleSrc.indexOf('function resolveMiniChallenge');
  assert.ok(tickStart > 0 && tickEnd > tickStart);
  const tickBody = battleSrc.slice(tickStart, tickEnd);
  assert.equal(tickBody.includes('announceStatus'), false, 'mini-challenge 1s tick must not announce');
  assert.equal(tickBody.includes('syncPriorityAlertSlot'), false, 'mini-challenge 1s tick must not re-sync slot');

  // Preservation checks
  const indexHtml = readRepoFile('index.html');
  assert.ok(indexHtml.includes("toast.setAttribute('role', 'status');"));
  const landingSrc = readRepoFile('src/components/LandingAuthModal.js');
  assert.ok(landingSrc.includes('id="auth-error-banner" role="alert"'));
  const questMapSrc = readRepoFile('src/views/QuestMapView.js');
  assert.equal(questMapSrc.includes('announceStatus'), false, 'Unreachable QuestMapView.js must remain unmodified');
});

console.log(`\n✅ All ${passed} live-region announcer checks passed!\n`);
process.exit(0);
