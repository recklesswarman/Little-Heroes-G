/**
 * scratch/verify_modal_registry_retry.mjs
 *
 * Verifies the unified lazy modal loading, failure, telemetry, force-retry,
 * payload replay, dismissal, and accessibility integration in modalRegistry.js,
 * DashboardView.js, and main.js.
 */

import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  LAZY_MODAL_KEYS,
  MODAL_LABELS,
  RETRY_AFTER_FAILURE_MS,
  LOADING_DIALOG_DELAY_MS,
  getModalLabel,
  getModalState,
  loadedModal,
  loadModal,
  requestModal,
  retryModal,
  dismissModalFallback,
  noteModalNotNeeded,
  getActiveModalFallback,
  modalLoadFailed,
  openChorePhotoProofModal,
  initLazyModalEventBridges,
  attachLiveRexShellListener,
  setModalLoaderForTests,
  resetModalRegistryForTests
} from '../src/components/modalRegistry.js';
import { resetTelemetryState } from '../src/services/telemetryService.js';
import {
  LIVE_REGION_POLITE_ID,
  initLiveRegions,
  announceStatus,
  cancelPendingAnnouncement
} from '../src/utils/liveAnnouncer.js';

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let passed = 0;
let failures = 0;

const windowListeners = new Map();
window.addEventListener = (type, fn, opts) => {
  if (!windowListeners.has(type)) windowListeners.set(type, new Set());
  windowListeners.get(type).add({ fn, once: Boolean(opts?.once) });
};
window.removeEventListener = (type, fn) => {
  const set = windowListeners.get(type);
  if (!set) return;
  for (const entry of set) {
    if (entry.fn === fn) set.delete(entry);
  }
};
window.dispatchEvent = (ev) => {
  const set = windowListeners.get(ev?.type);
  if (!set) return true;
  for (const entry of Array.from(set)) {
    if (entry.once) set.delete(entry);
    entry.fn(ev);
  }
  return true;
};

async function test(name, fn) {
  windowListeners.clear();
  resetModalRegistryForTests();
  try {
    await fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

function flushMicrotasks() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

console.log('🧪 Verifying unified modal retry dialog & modalRegistry...\n');

// 1. Registry keys, labels, and plain family-friendly copy
await test('registers all expected lazy modals including chore_photo_proof with plain family-friendly labels', () => {
  const expectedKeys = [
    'landing_auth',
    'reward',
    'feedback_notice',
    'parent_lock',
    'household_link',
    'pet_selection',
    'onboarding_wizard',
    'pet_locker',
    'mystery_surprise',
    'live_rex',
    'gift_crate',
    'chore_photo_proof'
  ];
  for (const key of expectedKeys) {
    assert.ok(LAZY_MODAL_KEYS.includes(key), `LAZY_MODAL_KEYS must include ${key}`);
    const label = getModalLabel(key);
    assert.ok(typeof label === 'string' && label.length > 0, `MODAL_LABELS must define a label for ${key}`);
    assert.ok(MODAL_LABELS[key], `MODAL_LABELS must explicitly include ${key}`);
    assert.doesNotMatch(label, /\b(chunk|bundle|dynamic import|module)\b/i, `Label for ${key} must avoid technical jargon`);
    assert.equal(getModalState(key), 'idle', `${key} starts in idle state`);
  }
});

// 2. Explicit loading -> loaded and loading -> failed state transitions + telemetry
await test('tracks explicit loading/loaded/failed states and reports failures to reportError', async () => {
  const sent = [];
  resetTelemetryState({ transport: (_url, payload) => sent.push(payload) });

  let resolveReward;
  setModalLoaderForTests('reward', () => new Promise((res) => { resolveReward = res; }));

  const req = loadModal('reward');
  assert.equal(getModalState('reward'), 'loading');
  assert.equal(modalLoadFailed('reward'), false);

  resolveReward({ renderRewardModal: () => '<div>reward</div>' });
  await req;
  assert.equal(getModalState('reward'), 'loaded');
  assert.ok(loadedModal('reward'));
  assert.equal(sent.length, 0);

  // Now simulate a failed load for pet_locker
  setModalLoaderForTests('pet_locker', () => Promise.reject(new TypeError('Failed to fetch dynamically imported module')));
  await assert.rejects(() => loadModal('pet_locker'), /dynamically imported module/);
  assert.equal(getModalState('pet_locker'), 'failed');
  assert.equal(modalLoadFailed('pet_locker'), true);
  assert.equal(sent.length, 1, 'reportError must be called once on rejection');
  assert.equal(sent[0].component, 'modalRegistry');
  assert.equal(sent[0].op, 'loadModal:pet_locker');
  assert.equal(sent[0].kind, 'chunk_load');

  resetTelemetryState();
});

// 3. 15s cooldown respected by automatic requestModal, bypassed immediately by retryModal
await test('requestModal enforces 15s cooldown while retryModal bypasses cooldown immediately', async () => {
  const sent = [];
  resetTelemetryState({ transport: (_url, payload) => sent.push(payload) });

  let attempts = 0;
  let shouldFail = true;
  setModalLoaderForTests('mystery_surprise', async () => {
    attempts++;
    if (shouldFail) throw new Error('NetworkError when attempting to fetch resource');
    return { renderMysterySurpriseModal: () => '<div>mystery</div>' };
  });

  let renders = 0;
  const onReady = () => { renders++; };

  requestModal('mystery_surprise', onReady);
  await flushMicrotasks();
  assert.equal(attempts, 1);
  assert.equal(getModalState('mystery_surprise'), 'failed');
  assert.equal(modalLoadFailed('mystery_surprise'), true);
  assert.ok(renders >= 1);

  const fallback = getActiveModalFallback(['mystery_surprise']);
  assert.deepEqual(fallback, {
    key: 'mystery_surprise',
    status: 'failed',
    label: MODAL_LABELS.mystery_surprise
  });

  // Calling requestModal again within RETRY_AFTER_FAILURE_MS does NOT re-fetch
  assert.equal(RETRY_AFTER_FAILURE_MS, 15000);
  requestModal('mystery_surprise', onReady);
  await flushMicrotasks();
  assert.equal(attempts, 1, 'requestModal must respect 15s cooldown');

  // Explicit retryModal bypasses cooldown immediately and succeeds
  shouldFail = false;
  retryModal('mystery_surprise', onReady);
  await flushMicrotasks();
  assert.equal(attempts, 2, 'retryModal must bypass cooldown immediately');
  assert.equal(getModalState('mystery_surprise'), 'loaded');
  assert.equal(modalLoadFailed('mystery_surprise'), false);
  assert.equal(getActiveModalFallback(['mystery_surprise']), null);

  assert.equal(sent.length, 1);
  assert.equal(sent[0].op, 'loadModal:mystery_surprise');
  resetTelemetryState();
});

// 4. Retry failure also reports telemetry with retryModal:<key>
await test('retryModal failure reports telemetry with retryModal:<key> operation metadata', async () => {
  const sent = [];
  resetTelemetryState({ transport: (_url, payload) => sent.push(payload) });

  setModalLoaderForTests('feedback_notice', async () => {
    throw new Error('Failed to fetch');
  });

  requestModal('feedback_notice', () => {});
  await flushMicrotasks();
  retryModal('feedback_notice', () => {});
  await flushMicrotasks();

  assert.equal(sent.length, 2);
  assert.equal(sent[0].op, 'loadModal:feedback_notice');
  assert.equal(sent[1].op, 'retryModal:feedback_notice');
  resetTelemetryState();
});

// 5. Loading dialog delay: fast loads do not flash loading fallback; slow loads do
await test('shows loading fallback only after LOADING_DIALOG_DELAY_MS', async () => {
  let resolveLoader;
  setModalLoaderForTests('gift_crate', () => new Promise((res) => { resolveLoader = res; }));

  let renders = 0;
  requestModal('gift_crate', () => { renders++; });

  // Immediately after request, fallback should still be null (no flash on fast loads)
  assert.equal(getModalState('gift_crate'), 'loading');
  assert.equal(getActiveModalFallback(['gift_crate']), null);

  await wait(LOADING_DIALOG_DELAY_MS + 40);
  assert.deepEqual(getActiveModalFallback(['gift_crate']), {
    key: 'gift_crate',
    status: 'loading',
    label: MODAL_LABELS.gift_crate
  });
  assert.ok(renders >= 1, 'onReady should fire when loading fallback becomes visible');

  resolveLoader({ renderGiftCrateWidget: () => '', renderGiftCrateModal: () => '' });
  await flushMicrotasks();
  assert.equal(getModalState('gift_crate'), 'loaded');
  assert.equal(getActiveModalFallback(['gift_crate']), null);
});

// 6. Event-driven: open-parent-modal and open-household-modal preserve detail and replay on retry
await test('open-parent-modal and open-household-modal preserve event detail and replay on retryModal', async () => {
  const sent = [];
  resetTelemetryState({ transport: (_url, payload) => sent.push(payload) });

  let failParent = true;
  let parentInited = 0;
  const parentReplayedDetails = [];

  setModalLoaderForTests('parent_lock', async () => {
    if (failParent) throw new Error('Failed to fetch dynamically imported module');
    return {
      initParentLockModal: () => {
        parentInited++;
        window.addEventListener('open-parent-modal', (ev) => {
          parentReplayedDetails.push(ev?.detail);
        });
      }
    };
  });

  let failHousehold = true;
  let householdInited = 0;
  const householdReplayedDetails = [];

  setModalLoaderForTests('household_link', async () => {
    if (failHousehold) throw new Error('Failed to fetch dynamically imported module');
    return {
      initHouseholdModal: () => {
        householdInited++;
        window.addEventListener('open-household-modal', (ev) => {
          householdReplayedDetails.push(ev?.detail);
        });
      }
    };
  });

  let renders = 0;
  initLazyModalEventBridges(() => { renders++; });

  // Trigger parent modal with custom detail -> fails
  window.dispatchEvent(new CustomEvent('open-parent-modal', { detail: { targetView: 'parent_studio' } }));
  await flushMicrotasks();
  assert.equal(getModalState('parent_lock'), 'failed');
  assert.deepEqual(getActiveModalFallback([]), {
    key: 'parent_lock',
    status: 'failed',
    label: MODAL_LABELS.parent_lock
  });

  // Retry parent modal -> succeeds and replays detail
  failParent = false;
  retryModal('parent_lock', () => { renders++; });
  await flushMicrotasks();
  assert.equal(getModalState('parent_lock'), 'loaded');
  assert.equal(parentInited, 1);
  assert.deepEqual(parentReplayedDetails, [{ targetView: 'parent_studio' }]);
  assert.equal(getActiveModalFallback([]), null);

  // Trigger household modal with custom detail -> fails
  window.dispatchEvent(new CustomEvent('open-household-modal', { detail: { tab: 'join' } }));
  await flushMicrotasks();
  assert.equal(getModalState('household_link'), 'failed');
  assert.deepEqual(getActiveModalFallback([]), {
    key: 'household_link',
    status: 'failed',
    label: MODAL_LABELS.household_link
  });

  // Retry household modal -> succeeds and replays detail
  failHousehold = false;
  retryModal('household_link', () => { renders++; });
  await flushMicrotasks();
  assert.equal(getModalState('household_link'), 'loaded');
  assert.equal(householdInited, 1);
  assert.deepEqual(householdReplayedDetails, [{ tab: 'join' }]);
  assert.equal(getActiveModalFallback([]), null);

  assert.equal(sent.length, 2);
  assert.deepEqual(sent.map((e) => e.op), ['loadModal:parent_lock', 'loadModal:household_link']);
  resetTelemetryState();
});

// 7. Event-driven: chore_photo_proof preserves chore/habit item and replays on retry
await test('openChorePhotoProofModal preserves chore item across failure and replays on retryModal', async () => {
  const sent = [];
  resetTelemetryState({ transport: (_url, payload) => sent.push(payload) });

  let shouldFail = true;
  const openedItems = [];
  setModalLoaderForTests('chore_photo_proof', async () => {
    if (shouldFail) throw new Error('Failed to fetch');
    return {
      chorePhotoProofModal: {
        open: (item) => openedItems.push(item)
      }
    };
  });

  const targetTask = { id: 'task_clean_room', title: 'Clean Room', reward: 15 };
  let renders = 0;
  initLazyModalEventBridges(() => { renders++; });
  window.dispatchEvent(new CustomEvent('open-chore-photo-proof', { detail: targetTask }));
  await flushMicrotasks();

  assert.equal(getModalState('chore_photo_proof'), 'failed');
  assert.deepEqual(getActiveModalFallback([]), {
    key: 'chore_photo_proof',
    status: 'failed',
    label: MODAL_LABELS.chore_photo_proof
  });
  assert.equal(openedItems.length, 0);

  // Retry succeeds and opens the exact same chore item
  shouldFail = false;
  retryModal('chore_photo_proof', () => { renders++; });
  await flushMicrotasks();
  assert.equal(getModalState('chore_photo_proof'), 'loaded');
  assert.deepEqual(openedItems, [targetTask]);
  assert.equal(getActiveModalFallback([]), null);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].op, 'loadModal:chore_photo_proof');
  resetTelemetryState();
});

// 8. Event-driven: Live Rex shell button fails with fallback and replays on retry
await test('attachLiveRexShellListener shows fallback on failure and replays click on retryModal', async () => {
  const sent = [];
  resetTelemetryState({ transport: (_url, payload) => sent.push(payload) });

  let shouldFail = true;
  setModalLoaderForTests('live_rex', async () => {
    if (shouldFail) throw new Error('Failed to fetch');
    return { renderLiveRexWidget: () => '', attachLiveRexWidgetListeners: () => {} };
  });

  document.body.innerHTML = '<button id="live-rex-floating-btn" type="button">Rex</button>';
  const origBtn = document.getElementById('live-rex-floating-btn');
  let upgradedClicks = 0;

  const onReady = () => {
    if (loadedModal('live_rex')) {
      // Simulate renderApp replacing the placeholder button with the upgraded widget button
      const upgraded = document.createElement('button');
      upgraded.id = 'live-rex-floating-btn';
      upgraded.addEventListener('click', () => { upgradedClicks++; });
      document.body.innerHTML = '';
      document.body.appendChild(upgraded);
    }
  };

  attachLiveRexShellListener(onReady);
  origBtn.click();
  await flushMicrotasks();

  assert.equal(getModalState('live_rex'), 'failed');
  assert.deepEqual(getActiveModalFallback([]), {
    key: 'live_rex',
    status: 'failed',
    label: MODAL_LABELS.live_rex
  });
  assert.equal(upgradedClicks, 0);

  shouldFail = false;
  retryModal('live_rex', onReady);
  await flushMicrotasks();

  assert.equal(getModalState('live_rex'), 'loaded');
  assert.equal(upgradedClicks, 1, 'upgraded Live Rex button must be clicked on retry success');
  assert.equal(getActiveModalFallback([]), null);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].op, 'loadModal:live_rex');
  resetTelemetryState();
});

// 9. Dismissal clears failure state, suppresses re-request while still needed, and cancels in-flight event replay
await test('dismissModalFallback clears failure state, suppresses loop, and cancels in-flight event replay', async () => {
  // 9A. State-driven dismissal
  setModalLoaderForTests('onboarding_wizard', async () => {
    throw new Error('Failed to fetch');
  });
  requestModal('onboarding_wizard', () => {});
  await flushMicrotasks();
  assert.equal(getModalState('onboarding_wizard'), 'failed');
  assert.ok(getActiveModalFallback(['onboarding_wizard']));

  dismissModalFallback('onboarding_wizard');
  assert.equal(getModalState('onboarding_wizard'), 'idle');
  assert.equal(modalLoadFailed('onboarding_wizard'), false);
  assert.equal(getActiveModalFallback(['onboarding_wizard']), null);

  // Calling requestModal while still needed stays suppressed after dismissal
  requestModal('onboarding_wizard', () => {});
  await flushMicrotasks();
  assert.equal(getModalState('onboarding_wizard'), 'idle');

  // Once no longer needed, noteModalNotNeeded re-enables future requests
  noteModalNotNeeded('onboarding_wizard');
  let reRequested = false;
  setModalLoaderForTests('onboarding_wizard', async () => {
    reRequested = true;
    return { renderOnboardingWizardModal: () => '' };
  });
  requestModal('onboarding_wizard', () => {});
  await flushMicrotasks();
  assert.equal(reRequested, true);
  assert.equal(getModalState('onboarding_wizard'), 'loaded');

  // 9B. Cancelling an in-flight event-driven load does not pop open the modal when it later resolves
  let resolvePhoto;
  const openedAfterDismiss = [];
  setModalLoaderForTests('chore_photo_proof', () => new Promise((res) => { resolvePhoto = res; }));
  openChorePhotoProofModal({ id: 'task_1' }, () => {});
  assert.equal(getModalState('chore_photo_proof'), 'loading');

  dismissModalFallback('chore_photo_proof');
  resolvePhoto({ chorePhotoProofModal: { open: (item) => openedAfterDismiss.push(item) } });
  await flushMicrotasks();

  assert.equal(openedAfterDismiss.length, 0, 'dismissed in-flight modal must not unexpectedly open after resolving');
  assert.equal(getModalState('chore_photo_proof'), 'loaded', 'resolved module is still cached for the next tap');
});

// 10. Static & contract checks across DashboardView.js, main.js, and TopHeader.js
await test('DashboardView.js, main.js, and TopHeader.js preserve integration and security contracts', () => {
  const dashboardSrc = read('src/views/DashboardView.js');
  assert.ok(
    dashboardSrc.includes("new CustomEvent('open-chore-photo-proof'"),
    'DashboardView.js must dispatch open-chore-photo-proof to modalRegistry'
  );
  assert.ok(
    dashboardSrc.includes('if (!bridge.handled)'),
    'DashboardView.js must only fall back to direct ChorePhotoProofModal import when modalRegistry bridge is not mounted'
  );

  const mainSrc = read('src/main.js');
  assert.ok(
    mainSrc.includes("modalDialogAttrs('lazy-modal-fallback', 'lazy-modal-fallback-title')"),
    'main.js must integrate the fallback dialog with modalDialogA11y'
  );
  assert.ok(
    mainSrc.includes("registerModalDismissHandler('lazy-modal-fallback'"),
    'main.js must register an Escape dismiss handler for lazy-modal-fallback'
  );
  assert.ok(mainSrc.includes('data-modal-fallback-retry'), 'main.js must wire Try again button');
  assert.ok(mainSrc.includes('data-modal-fallback-close'), 'main.js must wire Close button');
  assert.ok(mainSrc.includes('role="alert"'), 'main.js fallback dialog must include role="alert" on failure');
  assert.ok(
    mainSrc.includes("from './utils/liveAnnouncer.js'") && mainSrc.includes('announceStatus('),
    'main.js must import and call announceStatus from liveAnnouncer.js for loading fallback status'
  );
  assert.ok(
    mainSrc.includes('cancelPendingAnnouncement('),
    'main.js must cancel stale pending polite announcements when loading finishes before the next frame'
  );
  const fallbackFnMatch = mainSrc.match(/function renderModalFallbackDialog\(fallback\)[\s\S]*?\n\}/);
  assert.ok(fallbackFnMatch, 'main.js must define renderModalFallbackDialog');
  assert.ok(
    fallbackFnMatch[0].includes('aria-busy="true"'),
    'renderModalFallbackDialog must keep aria-busy="true" on the loading paragraph'
  );
  assert.ok(
    !fallbackFnMatch[0].includes('role="status"') && !fallbackFnMatch[0].includes('aria-live="polite"'),
    'renderModalFallbackDialog must not add a duplicate inline role="status" or aria-live="polite" inside #app'
  );
  assert.ok(mainSrc.includes('landing-retry-btn'), 'main.js must preserve landing_auth standalone retry screen');
  assert.ok(mainSrc.includes("'vite:preloadError'"), 'main.js must preserve vite:preloadError reload handler');

  const topHeaderSrc = read('src/components/TopHeader.js');
  const lockIdx = topHeaderSrc.indexOf('store.lockParentSession()');
  const dispatchIdx = topHeaderSrc.indexOf("new CustomEvent('open-parent-modal')");
  assert.ok(
    lockIdx !== -1 && dispatchIdx !== -1 && lockIdx < dispatchIdx,
    'TopHeader.js #header-lock-btn must always lock the parent session before dispatching open-parent-modal'
  );
});

// 11. Retry immediately returns loading fallback synchronously (no 250ms unmount gap) for state-driven and event-driven modals
await test('retryModal keeps loading fallback visible synchronously without waiting LOADING_DIALOG_DELAY_MS', async () => {
  // 11A. State-driven modal retry
  let failState = true;
  let resolveStateRetry;
  setModalLoaderForTests('pet_locker', () => {
    if (failState) return Promise.reject(new Error('NetworkError'));
    return new Promise((res) => { resolveStateRetry = res; });
  });

  requestModal('pet_locker', () => {});
  await flushMicrotasks();
  assert.deepEqual(getActiveModalFallback(['pet_locker']), {
    key: 'pet_locker',
    status: 'failed',
    label: MODAL_LABELS.pet_locker
  });

  failState = false;
  retryModal('pet_locker', () => {});
  // Synchronous check immediately after retryModal (simulating immediate renderApp() in main.js)
  assert.equal(getModalState('pet_locker'), 'loading');
  assert.deepEqual(
    getActiveModalFallback(['pet_locker']),
    { key: 'pet_locker', status: 'loading', label: MODAL_LABELS.pet_locker },
    'state-driven retryModal must return loading fallback immediately without 250ms gap'
  );

  resolveStateRetry({ renderPetLockerModal: () => '<div>locker</div>' });
  await flushMicrotasks();
  assert.equal(getModalState('pet_locker'), 'loaded');
  assert.equal(getActiveModalFallback(['pet_locker']), null);

  // 11B. Event-driven modal retry
  let failEvent = true;
  let resolveEventRetry;
  setModalLoaderForTests('chore_photo_proof', () => {
    if (failEvent) return Promise.reject(new Error('NetworkError'));
    return new Promise((res) => { resolveEventRetry = res; });
  });

  openChorePhotoProofModal({ id: 'task_retry_sync' }, () => {});
  await flushMicrotasks();
  assert.deepEqual(getActiveModalFallback([]), {
    key: 'chore_photo_proof',
    status: 'failed',
    label: MODAL_LABELS.chore_photo_proof
  });

  failEvent = false;
  retryModal('chore_photo_proof', () => {});
  // Synchronous check immediately after retryModal
  assert.equal(getModalState('chore_photo_proof'), 'loading');
  assert.deepEqual(
    getActiveModalFallback([]),
    { key: 'chore_photo_proof', status: 'loading', label: MODAL_LABELS.chore_photo_proof },
    'event-driven retryModal must return loading fallback immediately without 250ms gap'
  );

  resolveEventRetry({ chorePhotoProofModal: { open: () => {} } });
  await flushMicrotasks();
  assert.equal(getModalState('chore_photo_proof'), 'loaded');
  assert.equal(getActiveModalFallback([]), null);
});

// 12. Shared polite live region announces loading status and supports sub-frame cancellation
await test('announceStatus uses #lh-live-region-polite and cancelPendingAnnouncement prevents stale sub-frame speech', async () => {
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancelRaf = globalThis.cancelAnimationFrame;
  const rafQueue = new Map();
  let nextRafId = 1;
  globalThis.requestAnimationFrame = (cb) => {
    const id = nextRafId++;
    rafQueue.set(id, cb);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    rafQueue.delete(id);
  };

  try {
    const regions = initLiveRegions();
    assert.ok(regions?.polite, 'initLiveRegions must mount polite region');
    assert.equal(regions.polite.id, LIVE_REGION_POLITE_ID);
    assert.equal(regions.polite.getAttribute('role'), 'status');
    assert.equal(regions.polite.getAttribute('aria-live'), 'polite');
    assert.equal(regions.polite.getAttribute('aria-atomic'), 'true');

    // Queued polite loading announcement commits on next animation frame
    assert.equal(announceStatus('Opening the Pet Locker…', { politeness: 'polite' }), true);
    assert.equal(regions.polite.textContent, '', 'region is cleared synchronously before rAF commit');
    for (const [id, cb] of Array.from(rafQueue.entries())) {
      rafQueue.delete(id);
      cb();
    }
    assert.equal(regions.polite.textContent, 'Opening the Pet Locker…');

    // Sub-frame resolution cancels stale loading announcement before rAF fires
    assert.equal(announceStatus('Opening your reward…', { politeness: 'polite' }), true);
    assert.equal(
      cancelPendingAnnouncement({ politeness: 'polite', message: 'Different message' }),
      false,
      'cancelPendingAnnouncement must not cancel an unrelated message'
    );
    assert.equal(
      cancelPendingAnnouncement({ politeness: 'polite', message: 'Opening your reward…' }),
      true,
      'cancelPendingAnnouncement must cancel matching pending loading message'
    );
    assert.equal(rafQueue.size, 0, 'cancelled rAF must be removed from queue');
    assert.equal(regions.polite.textContent, '', 'cancelled loading message must not commit');
  } finally {
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancelRaf;
  }
});

console.log(`\nMODAL REGISTRY RETRY RESULTS: ${passed} PASSED, ${failures} FAILED`);
process.exit(failures > 0 ? 1 : 0);
