/**
 * Verification for bounded parent session minting on household creation,
 * Family Handoff -> Continue as Parent / Hand to Child lifecycle,
 * idle/expiry auto-lock, expired/missing session gate fallback,
 * offline/legacy idle auto-lock, and Parent PIN session refresh.
 */
import assert from 'node:assert/strict';
import './setup_mock_env.js';

// Provide window.dispatchEvent / addEventListener / setInterval / clearInterval on the mock window
const windowListeners = new Map();
const dispatchedEvents = [];
let nextTimerId = 1;
const activeIntervals = new Map();

global.window.addEventListener = (type, fn) => {
  if (!windowListeners.has(type)) windowListeners.set(type, new Set());
  windowListeners.get(type).add(fn);
};
global.window.removeEventListener = (type, fn) => {
  windowListeners.get(type)?.delete(fn);
};
global.window.dispatchEvent = (ev) => {
  dispatchedEvents.push(ev.type);
  const fns = windowListeners.get(ev.type);
  if (fns) {
    for (const fn of fns) fn(ev);
  }
  return true;
};
global.window.setInterval = (fn, ms) => {
  const id = nextTimerId++;
  activeIntervals.set(id, { fn, ms });
  return id;
};
global.window.clearInterval = (id) => {
  activeIntervals.delete(id);
};
global.CustomEvent = class CustomEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.detail = init.detail ?? null;
  }
};

const { store, PARENT_IDLE_LOCK_MS, PARENT_SESSION_EXPIRY_MARGIN_MS } = await import('../src/state/store.js');
const { ledgerClient } = await import('../src/services/ledgerClient.js');
const { walletService } = await import('../src/services/walletService.js');
const { renderLandingAuthModal, attachLandingAuthModalListeners } = await import('../src/components/LandingAuthModal.js');

// Stub cloud sync / persistent link so offline tests never block on 127.0.0.1:1 Firestore writes
store.persistentLinkService = {
  establishPersistentLink: async () => ({ linked: true })
};
store.syncService = {
  startSync() {},
  pushStateToCloud() {},
  getDeviceId: () => 'dev_test_handoff',
  getDeviceName: () => 'Test Parent Tablet'
};

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ ${name}:`, err?.stack || err);
    failed++;
  }
}

const REAL_PARENT = {
  uid: 'uid_parent_handoff_1',
  email: 'parent@example.com',
  emailVerified: true,
  displayName: 'Alex Parent',
  isAnonymous: false
};

const PIN_TTL_MS = 20 * 60 * 1000;

function resetEventsAndTimers() {
  dispatchedEvents.length = 0;
  store._stopParentSessionWatch();
  activeIntervals.clear();
}

console.log('\n🧪 Verifying Family Handoff & Parent PIN Bounded Session Lifecycle\n');

// 1. Online single-hero createHousehold -> Continue as Parent unlocks via unlockParentSession with timer + event
await test('online single-hero initNewHousehold + #handoff-to-parent-btn unlocks with expiry, activity tracking, timer, and event', async () => {
  resetEventsAndTimers();
  const baseNow = Date.now();
  const serverExpiresAtMs = baseNow + PIN_TTL_MS;

  ledgerClient.setCallableForTest(async (payload) => {
    if (payload.action === 'createHousehold') {
      return {
        created: true,
        code: payload.code,
        expiresAt: new Date(serverExpiresAtMs).toISOString(),
        expiresAtMs: serverExpiresAtMs
      };
    }
    return {};
  });

  try {
    const res = await store.initNewHousehold({
      familyName: 'The Nova Family',
      childName: 'Nova',
      parentUser: REAL_PARENT
    });

    assert.equal(res.ledgerMode, 'authoritative', 'online single-hero household must be authoritative');
    assert.equal(res.parentSessionExpiresAtMs, serverExpiresAtMs, 'provisionHousehold must return parentSessionExpiresAtMs');
    assert.equal(store._pendingHandoffParentSessionExpiresAtMs, serverExpiresAtMs);
    assert.equal(store.isParentUnlocked(), false, 'must stay locked while on Family Handoff screen');

    // Render Family Handoff and click #handoff-to-parent-btn
    document.body.setMockHtml(renderLandingAuthModal());
    attachLandingAuthModalListeners();
    const continueBtn = document.getElementById('handoff-to-parent-btn');
    assert.ok(continueBtn, '#handoff-to-parent-btn must render on Family Handoff');
    continueBtn.click();

    assert.equal(store.isParentUnlocked(), true, 'Parent Portal must be unlocked');
    assert.equal(store.state.activeView, 'parent_portal', 'must navigate to parent_portal');
    assert.equal(store.parentSessionExpiresAtMs, serverExpiresAtMs, 'parentSessionExpiresAtMs must match server expiry');
    assert.ok(Number.isFinite(store.parentLastActivityMs) && store.parentLastActivityMs > 0, 'parentLastActivityMs must be set');
    assert.ok(store._parentSessionTimer !== null, '_parentSessionTimer must be started');
    assert.ok(activeIntervals.has(store._parentSessionTimer), 'interval watcher must be registered');
    assert.ok(dispatchedEvents.includes('parent-panel-unlocked'), 'parent-panel-unlocked event must be dispatched');
    assert.equal(store._pendingHandoffParentSessionExpiresAtMs, null, 'pending onboarding expiry must be consumed');

    // Simulated 10 minutes of inactivity -> 'idle'
    const idleTime = store.parentLastActivityMs + PARENT_IDLE_LOCK_MS;
    assert.equal(store.getParentSessionTimeoutReason(idleTime), 'idle', '10m inactivity must report idle');

    // Simulated 20 minutes elapsed (with recent activity) -> 'expired'
    const nearExpiry = serverExpiresAtMs - PARENT_SESSION_EXPIRY_MARGIN_MS;
    store.touchParentActivity(nearExpiry - 1000);
    assert.equal(store.getParentSessionTimeoutReason(nearExpiry), 'expired', '20m elapsed must report expired');

    // checkParentSessionTimeout locks Parent Portal back to dashboard
    const reason = store.checkParentSessionTimeout(nearExpiry);
    assert.equal(reason, 'expired');
    assert.equal(store.isParentUnlocked(), false, 'must lock after timeout');
    assert.equal(store.state.activeView, 'dashboard', 'must return to dashboard on lock');
  } finally {
    ledgerClient.setCallableForTest(null);
  }
});

// 2. Expired onboarding session in authoritative mode -> opens ParentLockModal instead of unlocking locally
await test('expired onboarding session in authoritative mode opens ParentLockModal instead of unlocking locally', async () => {
  resetEventsAndTimers();
  const expiredAtMs = Date.now() - 1000;

  ledgerClient.setCallableForTest(async (payload) => {
    if (payload.action === 'createHousehold') {
      return {
        created: true,
        code: payload.code,
        expiresAt: new Date(expiredAtMs).toISOString(),
        expiresAtMs: expiredAtMs
      };
    }
    return {};
  });

  try {
    await store.initNewHousehold({
      familyName: 'The Late Family',
      childName: 'Sam',
      parentUser: REAL_PARENT
    });

    document.body.setMockHtml(renderLandingAuthModal());
    attachLandingAuthModalListeners();
    const continueBtn = document.getElementById('handoff-to-parent-btn');
    continueBtn.click();

    assert.equal(store.isParentUnlocked(), false, 'expired onboarding session must NOT unlock locally');
    assert.equal(store.state.activeView, 'dashboard', 'must stay on dashboard when gate opens');
    assert.equal(store.state.pendingHouseholdHandoff, false, 'handoff must be marked complete');
    assert.ok(dispatchedEvents.includes('open-parent-modal'), 'must dispatch open-parent-modal to open ParentLockModal');
    assert.equal(dispatchedEvents.includes('parent-panel-unlocked'), false, 'must NOT dispatch parent-panel-unlocked');
  } finally {
    ledgerClient.setCallableForTest(null);
  }
});

// 3. Missing expiresAtMs in authoritative mode -> opens ParentLockModal instead of unlocking locally
await test('missing expiresAtMs in authoritative mode opens ParentLockModal instead of unlocking locally', async () => {
  resetEventsAndTimers();
  walletService.setLedgerMode('authoritative');
  store._clearParentSession();
  store.state.pendingHouseholdHandoff = true;
  store.state.householdSetupStep = 'handoff';
  store._pendingHandoffParentSessionExpiresAtMs = null;

  const res = store.completeHouseholdHandoff('parent_portal');
  assert.equal(res.unlocked, false);
  assert.equal(res.requiresAuth, true);
  assert.equal(store.isParentUnlocked(), false);
  assert.equal(store.state.activeView, 'dashboard');
  assert.ok(dispatchedEvents.includes('open-parent-modal'), 'must open ParentLockModal when expiresAtMs is missing');
});

// 4. Offline / legacy fallback -> Continue as Parent unlocks locally and starts 10-minute idle watcher
await test('offline / legacy mode handoff still unlocks via unlockParentSession and enforces 10-minute idle lock', async () => {
  resetEventsAndTimers();
  ledgerClient.setCallableForTest(async () => {
    throw new Error('network unavailable');
  });

  try {
    const res = await store.initNewHousehold({
      familyName: 'The Offline Family',
      childName: 'Maya',
      parentUser: REAL_PARENT
    });
    assert.equal(res.ledgerMode, 'legacy', 'failed createHousehold must fall back to legacy mode');

    document.body.setMockHtml(renderLandingAuthModal());
    attachLandingAuthModalListeners();
    document.getElementById('handoff-to-parent-btn').click();

    assert.equal(store.isParentUnlocked(), true, 'legacy handoff must unlock Parent Portal');
    assert.equal(store.state.activeView, 'parent_portal');
    assert.equal(store.parentSessionExpiresAtMs, null, 'legacy mode has no server expiry');
    assert.ok(store._parentSessionTimer !== null, 'legacy handoff must still start idle auto-lock watcher');
    assert.ok(dispatchedEvents.includes('parent-panel-unlocked'));

    const idleTime = store.parentLastActivityMs + PARENT_IDLE_LOCK_MS;
    assert.equal(store.getParentSessionTimeoutReason(idleTime), 'idle');
    store.checkParentSessionTimeout(idleTime);
    assert.equal(store.isParentUnlocked(), false);
    assert.equal(store.state.activeView, 'dashboard');
  } finally {
    ledgerClient.setCallableForTest(null);
  }
});

// 5. Clicking #handoff-to-child-btn clears pending onboarding session state and opens dashboard locked
await test('#handoff-to-child-btn clears pending onboarding parent session state and opens dashboard locked', async () => {
  resetEventsAndTimers();
  const serverExpiresAtMs = Date.now() + PIN_TTL_MS;

  ledgerClient.setCallableForTest(async (payload) => {
    if (payload.action === 'createHousehold') {
      return {
        created: true,
        code: payload.code,
        expiresAt: new Date(serverExpiresAtMs).toISOString(),
        expiresAtMs: serverExpiresAtMs
      };
    }
    return {};
  });

  try {
    await store.initNewHousehold({
      familyName: 'The Child First Family',
      childName: 'Zoe',
      parentUser: REAL_PARENT
    });
    assert.equal(store._pendingHandoffParentSessionExpiresAtMs, serverExpiresAtMs);

    document.body.setMockHtml(renderLandingAuthModal());
    attachLandingAuthModalListeners();
    document.getElementById('handoff-to-child-btn').click();

    assert.equal(store._pendingHandoffParentSessionExpiresAtMs, null, 'pending onboarding expiry must be cleared');
    assert.equal(store.isParentUnlocked(), false, 'must be locked');
    assert.equal(store.parentSessionExpiresAtMs, null);
    assert.equal(store.state.activeView, 'dashboard');
    assert.equal(store.state.pendingHouseholdHandoff, false);
  } finally {
    ledgerClient.setCallableForTest(null);
  }
});

// 6. Saving a first PIN inside Parent Portal refreshes server session and updates client expiry
await test('store.setParentPin in authoritative mode refreshes parentSessionExpiresAtMs without lock/unlock cycle', async () => {
  resetEventsAndTimers();
  const initialExpiry = Date.now() + 5 * 60 * 1000;
  const refreshedExpiry = Date.now() + PIN_TTL_MS;

  walletService.setLedgerMode('authoritative');
  store.unlockParentSession(initialExpiry);
  assert.equal(store.parentSessionExpiresAtMs, initialExpiry);

  ledgerClient.setCallableForTest(async (payload) => {
    if (payload.action === 'setParentPin') {
      return {
        updated: true,
        expiresAt: new Date(refreshedExpiry).toISOString(),
        expiresAtMs: refreshedExpiry
      };
    }
    return {};
  });

  try {
    const res = await store.setParentPin('4821');
    assert.equal(res.success, true);
    assert.equal(res.expiresAtMs, refreshedExpiry);
    assert.equal(store.isParentUnlocked(), true);
    assert.equal(store.parentSessionExpiresAtMs, refreshedExpiry, 'client session expiry must refresh to server expiresAtMs');
    assert.equal(store.getParentSessionTimeoutReason(initialExpiry), null, 'session must remain valid past old expiry');
  } finally {
    ledgerClient.setCallableForTest(null);
    store._stopParentSessionWatch();
  }
});

console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
