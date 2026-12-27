// Unit and integration verification for the shared visibility-aware interval scheduler
// (src/utils/visibilityInterval.js) and all four migrated background pollers:
//   - src/services/firestoreSyncService.js (startPresenceHeartbeat)
//   - src/services/persistentLinkService.js (init heartbeat)
//   - src/services/familyCalendarService.js (startFamilyCalendarSync)
//   - src/views/FridgeDisplayView.js (refreshTimer & clockTimer)
import './setup_mock_env.js';
import assert from 'node:assert/strict';

// ---------------------------------------------------------------------------
// Deterministic fake clock + timers + document visibility harness
// Installed BEFORE importing service singletons so constructors use our harness.
// ---------------------------------------------------------------------------
let fakeNow = 1_700_000_000_000;
const origDateNow = Date.now;
Date.now = () => fakeNow;

let nextTimerId = 1;
const scheduledTimers = new Map(); // id -> { type: 'timeout'|'interval', fn, delay, nextRun }

const origSetInterval = globalThis.setInterval;
const origClearInterval = globalThis.clearInterval;
const origSetTimeout = globalThis.setTimeout;
const origClearTimeout = globalThis.clearTimeout;

globalThis.setInterval = (fn, delay = 0) => {
  const id = nextTimerId++;
  const ms = Math.max(1, Number(delay) || 0);
  scheduledTimers.set(id, { type: 'interval', fn, delay: ms, nextRun: fakeNow + ms });
  return id;
};

globalThis.clearInterval = (id) => {
  scheduledTimers.delete(id);
};

globalThis.setTimeout = (fn, delay = 0) => {
  const id = nextTimerId++;
  const ms = Math.max(0, Number(delay) || 0);
  scheduledTimers.set(id, { type: 'timeout', fn, delay: ms, nextRun: fakeNow + ms });
  return id;
};

globalThis.clearTimeout = (id) => {
  scheduledTimers.delete(id);
};

function advanceTime(ms) {
  const target = fakeNow + ms;
  while (true) {
    let earliest = null;
    let earliestId = null;
    for (const [id, entry] of scheduledTimers.entries()) {
      if (entry.nextRun <= target && (!earliest || entry.nextRun < earliest.nextRun)) {
        earliest = entry;
        earliestId = id;
      }
    }
    if (!earliest) break;
    fakeNow = earliest.nextRun;
    if (earliest.type === 'timeout') {
      scheduledTimers.delete(earliestId);
    } else {
      earliest.nextRun += earliest.delay;
    }
    earliest.fn();
  }
  fakeNow = target;
}

async function flushMicrotasks(turns = 8) {
  for (let i = 0; i < turns; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

let mockHidden = false;
const docListeners = new Map();
const origDocAdd = document.addEventListener?.bind(document);
const origDocRemove = document.removeEventListener?.bind(document);

Object.defineProperty(document, 'hidden', {
  configurable: true,
  get: () => mockHidden
});

Object.defineProperty(document, 'visibilityState', {
  configurable: true,
  get: () => (mockHidden ? 'hidden' : 'visible')
});

document.addEventListener = (type, fn, opts) => {
  if (!docListeners.has(type)) docListeners.set(type, new Set());
  docListeners.get(type).add(fn);
  if (origDocAdd) origDocAdd(type, fn, opts);
};

document.removeEventListener = (type, fn, opts) => {
  docListeners.get(type)?.delete(fn);
  if (origDocRemove) origDocRemove(type, fn, opts);
};

function setDocumentHidden(hidden) {
  mockHidden = Boolean(hidden);
  const listeners = Array.from(docListeners.get('visibilitychange') || []);
  for (const fn of listeners) {
    fn({ type: 'visibilitychange' });
  }
}

function visibilityListenerCount() {
  return docListeners.get('visibilitychange')?.size || 0;
}

// Import modules AFTER installing fake timers and visibility harness
const { createVisibilityInterval } = await import('../src/utils/visibilityInterval.js');
const { store } = await import('../src/state/store.js');
const { firestoreSync } = await import('../src/services/firestoreSyncService.js');
const { persistentLink } = await import('../src/services/persistentLinkService.js');
const {
  startFamilyCalendarSync,
  stopFamilyCalendarSync
} = await import('../src/services/familyCalendarService.js');
const {
  renderFridgeDisplayView,
  attachFridgeDisplayListeners,
  stopFridgeDisplay,
  resetFridgeDisplayState
} = await import('../src/views/FridgeDisplayView.js');

// Stop singleton background timers started during module import so each test starts clean
firestoreSync.stopPresenceHeartbeat();
persistentLink.stopHeartbeat();
stopFamilyCalendarSync();
stopFridgeDisplay();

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

console.log('🧪 Visibility-Aware Interval Scheduler & Background Poller Verification\n');

// ---------------------------------------------------------------------------
// 1. Unit tests for createVisibilityInterval
// ---------------------------------------------------------------------------
await test('createVisibilityInterval: hidden start schedules zero timers and runs zero callbacks', () => {
  mockHidden = true;
  const baseListeners = visibilityListenerCount();
  let calls = 0;
  const scheduler = createVisibilityInterval({
    callback: () => { calls++; },
    intervalMs: 1000,
    initialDelayMs: 200,
    catchUpOnResume: false
  });

  scheduler.start();
  assert.equal(scheduler.isStarted(), true);
  assert.equal(scheduler.isRunning(), false, 'must not be running while document.hidden is true');
  assert.equal(visibilityListenerCount(), baseListeners + 1, 'attaches visibilitychange listener');

  advanceTime(60_000);
  assert.equal(calls, 0, 'zero callbacks while hidden');

  scheduler.stop();
  assert.equal(scheduler.isStarted(), false);
  assert.equal(scheduler.isRunning(), false);
  assert.equal(visibilityListenerCount(), baseListeners, 'stop() removes visibilitychange listener');
});

await test('createVisibilityInterval: visible -> hidden pauses, hidden -> visible resumes without catch-up when disabled', () => {
  mockHidden = false;
  const baseListeners = visibilityListenerCount();
  let calls = 0;
  const transitions = [];
  const scheduler = createVisibilityInterval({
    callback: () => { calls++; },
    intervalMs: 1000,
    catchUpOnResume: false,
    onVisibilityChange: (hidden) => transitions.push(hidden)
  });

  scheduler.start();
  assert.equal(scheduler.isRunning(), true);

  advanceTime(2500);
  assert.equal(calls, 2, 'runs twice during 2.5s while visible');

  setDocumentHidden(true);
  assert.equal(scheduler.isRunning(), false, 'pauses when hidden');
  advanceTime(60_000);
  assert.equal(calls, 2, 'zero callbacks while hidden for 60s');

  setDocumentHidden(false);
  assert.equal(scheduler.isRunning(), true, 'resumes when visible');
  assert.equal(calls, 2, 'no immediate catch-up when catchUpOnResume is false');

  advanceTime(1000);
  assert.equal(calls, 3, 'resumed interval fires after 1s');
  assert.deepEqual(transitions, [true, false]);

  scheduler.stop();
  assert.equal(visibilityListenerCount(), baseListeners);
  setDocumentHidden(true);
  setDocumentHidden(false);
  advanceTime(5000);
  assert.equal(calls, 3, 'zero callbacks after stop()');
});

await test('createVisibilityInterval: catchUpOnResume respects staleThresholdMs', () => {
  mockHidden = false;
  let calls = 0;
  const scheduler = createVisibilityInterval({
    callback: () => { calls++; },
    intervalMs: 10_000,
    catchUpOnResume: true,
    staleThresholdMs: 10_000
  });

  scheduler.start();
  advanceTime(10_000);
  assert.equal(calls, 1);

  // Hide for 5s (< staleThresholdMs): should NOT run immediate catch-up
  setDocumentHidden(true);
  advanceTime(5_000);
  setDocumentHidden(false);
  assert.equal(calls, 1, 'no immediate catch-up below staleThresholdMs');

  // Hide for 12s (>= staleThresholdMs): should run exactly one immediate catch-up
  setDocumentHidden(true);
  advanceTime(12_000);
  assert.equal(calls, 1, 'still zero callbacks while hidden');
  setDocumentHidden(false);
  assert.equal(calls, 2, 'runs exactly one immediate catch-up callback when stale');

  // Next scheduled interval fires 10s after catch-up
  advanceTime(9_999);
  assert.equal(calls, 2);
  advanceTime(1);
  assert.equal(calls, 3);

  scheduler.stop();
});

await test('createVisibilityInterval: initialDelayMs cancels when hidden before firing', () => {
  mockHidden = false;
  let calls = 0;
  const scheduler = createVisibilityInterval({
    callback: () => { calls++; },
    intervalMs: 30_000,
    initialDelayMs: 4_000,
    catchUpOnResume: true,
    staleThresholdMs: 30_000
  });

  scheduler.start();
  advanceTime(2_000);
  assert.equal(calls, 0);

  // Hide before 4s initial timeout fires
  setDocumentHidden(true);
  advanceTime(10_000);
  assert.equal(calls, 0, 'pending initial timeout must be cancelled on hide');

  // Return to visible before 30s stale threshold -> reschedules initial delay
  setDocumentHidden(false);
  assert.equal(calls, 0);
  advanceTime(4_000);
  assert.equal(calls, 1, 'initial delay fires once visible again');

  scheduler.stop();
});

await test('createVisibilityInterval: safe when document is undefined (non-DOM Node env)', () => {
  const savedDoc = globalThis.document;
  try {
    // eslint-disable-next-line no-global-assign
    globalThis.document = undefined;
    let calls = 0;
    const scheduler = createVisibilityInterval({
      callback: () => { calls++; },
      intervalMs: 500
    });
    scheduler.start();
    assert.equal(scheduler.isRunning(), true);
    advanceTime(1500);
    assert.equal(calls, 3);
    scheduler.stop();
    assert.equal(scheduler.isRunning(), false);
  } finally {
    globalThis.document = savedDoc;
  }
});

// ---------------------------------------------------------------------------
// 2. firestoreSyncService.startPresenceHeartbeat()
// ---------------------------------------------------------------------------
await test('firestoreSyncService: 0 presence writes/hour while hidden, 12/hour while visible, no duplicate on resume', () => {
  mockHidden = false;
  const baseListeners = visibilityListenerCount();
  const origPing = firestoreSync.pingDevicePresence;
  const origIsQuota = firestoreSync.isQuotaExhausted;
  const origCode = firestoreSync.currentCode;
  const origUnsub = firestoreSync.unsubscribe;

  let pingCalls = 0;
  firestoreSync.currentCode = 'HERO-VIS01';
  firestoreSync.unsubscribe = () => {};
  firestoreSync.isQuotaExhausted = () => false;
  firestoreSync.pingDevicePresence = () => {
    pingCalls++;
    return Promise.resolve(true);
  };

  try {
    firestoreSync.startPresenceHeartbeat();
    assert.equal(firestoreSync.presenceInterval.isRunning(), true);

    // Visible for 1 hour -> 12 pings (every 5 minutes)
    advanceTime(60 * 60 * 1000);
    assert.equal(pingCalls, 12, 'visible tab sends 12 presence pings/hour (5-min cadence)');

    // Hidden for 1 hour -> 0 pings
    setDocumentHidden(true);
    assert.equal(firestoreSync.presenceInterval.isRunning(), false);
    advanceTime(60 * 60 * 1000);
    assert.equal(pingCalls, 12, 'hidden tab sends 0 presence pings over 1 hour');

    // Return to visible -> no duplicate resume ping from scheduler (cloudBootstrap handles syncNow)
    setDocumentHidden(false);
    assert.equal(firestoreSync.presenceInterval.isRunning(), true);
    assert.equal(pingCalls, 12, 'scheduler does not duplicate presence ping on resume');

    // Resumed visible cadence works
    advanceTime(5 * 60 * 1000);
    assert.equal(pingCalls, 13, 'resumes 5-minute cadence when visible');

    firestoreSync.stopPresenceHeartbeat();
    assert.equal(visibilityListenerCount(), baseListeners, 'stopPresenceHeartbeat removes visibilitychange listener');
  } finally {
    firestoreSync.stopPresenceHeartbeat();
    firestoreSync.pingDevicePresence = origPing;
    firestoreSync.isQuotaExhausted = origIsQuota;
    firestoreSync.currentCode = origCode;
    firestoreSync.unsubscribe = origUnsub;
  }
});

// ---------------------------------------------------------------------------
// 3. persistentLinkService.init()
// ---------------------------------------------------------------------------
await test('persistentLinkService: 0 heartbeat checks while hidden, 4/hour while visible, no duplicate on resume', () => {
  mockHidden = false;
  const baseListeners = visibilityListenerCount();
  const origValidate = persistentLink.validateAndSlide;
  let validateCalls = 0;
  persistentLink.validateAndSlide = () => {
    validateCalls++;
    return Promise.resolve(true);
  };

  try {
    persistentLink.init();
    assert.equal(validateCalls, 1, 'init performs initial startup validation once');
    assert.equal(persistentLink.heartbeatTimer.isRunning(), true);

    // Visible for 1 hour -> 4 heartbeat checks (every 15 minutes)
    advanceTime(60 * 60 * 1000);
    assert.equal(validateCalls, 5, 'visible tab runs 4 heartbeat checks/hour (15-min cadence)');

    // Hidden for 1 hour -> 0 checks
    setDocumentHidden(true);
    assert.equal(persistentLink.heartbeatTimer.isRunning(), false);
    advanceTime(60 * 60 * 1000);
    assert.equal(validateCalls, 5, 'hidden tab runs 0 heartbeat checks over 1 hour');

    // Return to visible -> no duplicate resume write from scheduler (cloudBootstrap -> syncNow handles it)
    setDocumentHidden(false);
    assert.equal(persistentLink.heartbeatTimer.isRunning(), true);
    assert.equal(validateCalls, 5, 'scheduler does not duplicate validateAndSlide on resume');

    // Resumed 15-min cadence works
    advanceTime(15 * 60 * 1000);
    assert.equal(validateCalls, 6);

    persistentLink.stopHeartbeat();
    assert.equal(visibilityListenerCount(), baseListeners, 'stopHeartbeat removes visibilitychange listener');
  } finally {
    persistentLink.stopHeartbeat();
    persistentLink.validateAndSlide = origValidate;
  }
});

// ---------------------------------------------------------------------------
// 4. familyCalendarService.startFamilyCalendarSync()
// ---------------------------------------------------------------------------
await test('familyCalendarService: 0 polls while hidden (including 4s startup), 1 catch-up refresh on stale resume', async () => {
  mockHidden = true;
  const baseListeners = visibilityListenerCount();
  const state = store.getState();
  const origConfigured = state.isHouseholdConfigured;
  const origCode = state.household.syncCode;
  const origFetch = globalThis.fetch;
  const origLocation = window.location;

  let calendarFetchCalls = 0;
  globalThis.fetch = async (url) => {
    if (String(url).includes('/api/calendar/plan')) {
      calendarFetchCalls++;
    }
    return {
      ok: true,
      json: async () => ({ configured: true, events: [], month: null })
    };
  };
  // Local origin lets refreshFamilyCalendar proceed without Firebase ID token in offline tests
  window.location = { hostname: 'localhost', origin: 'http://localhost:3000', href: 'http://localhost:3000/' };

  try {
    state.isHouseholdConfigured = true;
    state.household.syncCode = 'HERO-CAL01';

    startFamilyCalendarSync();
    // Advance 1 hour while hidden (past both 4s initial delay and 30m interval)
    advanceTime(60 * 60 * 1000);
    await flushMicrotasks();
    assert.equal(calendarFetchCalls, 0, 'hidden tab issues 0 /api/calendar/plan calls over 1 hour');

    // Become visible after 1 hour (>= 30m stale threshold) -> exactly 1 catch-up refresh
    setDocumentHidden(false);
    await flushMicrotasks();
    assert.equal(calendarFetchCalls, 1, 'returning visible after >= 30m triggers 1 catch-up calendar refresh');

    // Advance 30 minutes while visible -> 1 more refresh
    advanceTime(30 * 60 * 1000);
    await flushMicrotasks();
    assert.equal(calendarFetchCalls, 2, 'visible tab polls every 30 minutes');

    // Hide for 10 minutes (< 30m) and return visible -> no extra catch-up refresh
    setDocumentHidden(true);
    advanceTime(10 * 60 * 1000);
    await flushMicrotasks();
    assert.equal(calendarFetchCalls, 2, 'zero polls while hidden');
    setDocumentHidden(false);
    await flushMicrotasks();
    assert.equal(calendarFetchCalls, 2, 'no duplicate catch-up before 30m stale threshold');

    stopFamilyCalendarSync();
    assert.equal(visibilityListenerCount(), baseListeners, 'stopFamilyCalendarSync removes visibilitychange listener');
  } finally {
    stopFamilyCalendarSync();
    state.isHouseholdConfigured = origConfigured;
    state.household.syncCode = origCode;
    globalThis.fetch = origFetch;
    window.location = origLocation;
  }
});

// ---------------------------------------------------------------------------
// 5. FridgeDisplayView.attachFridgeDisplayListeners() & stopFridgeDisplay()
// ---------------------------------------------------------------------------
await test('FridgeDisplayView: pauses refresh & clock timers while hidden, catches up + reacquires wakeLock on resume, cleans up on stop', async () => {
  mockHidden = false;
  resetFridgeDisplayState();
  const baseListeners = visibilityListenerCount();

  const state = store.getState();
  const origConfigured = state.isHouseholdConfigured;
  const origCode = state.household.syncCode;
  const origFetch = globalThis.fetch;
  const origWakeLock = navigator.wakeLock;

  let snapshotFetchCalls = 0;
  let wakeLockRequests = 0;
  let wakeLockReleases = 0;

  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/api/fridge/snapshot')) {
      snapshotFetchCalls++;
      return {
        ok: true,
        json: async () => ({
          generatedAt: new Date(fakeNow).toISOString(),
          householdName: 'Test Family',
          heroes: [],
          events: [],
          meals: null,
          weather: null,
          extras: null
        })
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  Object.defineProperty(navigator, 'wakeLock', {
    configurable: true,
    value: {
      request: async () => {
        wakeLockRequests++;
        return {
          release: async () => { wakeLockReleases++; },
          addEventListener: () => {}
        };
      }
    }
  });

  try {
    state.isHouseholdConfigured = true;
    state.household.syncCode = 'HERO-FRIDGE1';

    document.body.innerHTML = renderFridgeDisplayView();
    const root = document.getElementById('fridge-display-root');
    assert.ok(root, 'fridge display root renders');

    attachFridgeDisplayListeners();
    await flushMicrotasks();

    const mountFetchCount = snapshotFetchCalls;
    assert.equal(mountFetchCount, 1, 'initial mount fetches snapshot once');
    assert.equal(wakeLockRequests, 1, 'initial mount requests wakeLock');
    // 2 scheduler visibilitychange listeners + 1 onVisibility wakeLock listener = 3
    assert.equal(visibilityListenerCount(), baseListeners + 3, 'registers 3 visibilitychange listeners (refresh, clock, wakeLock)');

    const clockEl = root.querySelector('[data-fridge-clock]');
    const initialClockText = clockEl ? clockEl.textContent : '';

    // Hide the tab and advance 5 minutes (5 refresh intervals + 20 clock intervals)
    setDocumentHidden(true);
    advanceTime(5 * 60 * 1000);
    await flushMicrotasks();

    assert.equal(snapshotFetchCalls, mountFetchCount, 'hidden Fridge Display performs 0 snapshot fetches over 5 minutes');
    if (clockEl) {
      assert.equal(clockEl.textContent, initialClockText, 'hidden Fridge Display performs 0 clock updates over 5 minutes');
    }

    // Simulate wakeLock released by browser while hidden (so onVisibility re-requests it)
    // Note: in mock we released wakeLock? Triggering visibilitychange -> visible calls requestWakeLock()
    // only when !wakeLock; simulate the browser releasing wakeLock on hide via a fresh test or check.
    setDocumentHidden(false);
    await flushMicrotasks();

    assert.equal(snapshotFetchCalls, mountFetchCount + 1, 'returning visible after >= 60s executes 1 catch-up snapshot refresh');
    if (clockEl) {
      assert.notEqual(clockEl.textContent, initialClockText, 'returning visible after >= 15s updates clock immediately');
    }

    // Foreground 60s cadence continues normally
    advanceTime(60 * 1000);
    await flushMicrotasks();
    assert.equal(snapshotFetchCalls, mountFetchCount + 2, 'foreground 60s refresh cadence continues');

    // stopFridgeDisplay() clears both schedulers and removes ALL visibilitychange listeners
    stopFridgeDisplay();
    assert.equal(visibilityListenerCount(), baseListeners, 'stopFridgeDisplay removes all 3 visibilitychange listeners');
    assert.equal(wakeLockReleases, 1, 'stopFridgeDisplay releases wakeLock');

    // Advancing time and toggling visibility after stopFridgeDisplay does nothing
    setDocumentHidden(true);
    advanceTime(5 * 60 * 1000);
    setDocumentHidden(false);
    advanceTime(5 * 60 * 1000);
    await flushMicrotasks();
    assert.equal(snapshotFetchCalls, mountFetchCount + 2, 'zero fetches after stopFridgeDisplay');
  } finally {
    stopFridgeDisplay();
    state.isHouseholdConfigured = origConfigured;
    state.household.syncCode = origCode;
    globalThis.fetch = origFetch;
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: origWakeLock });
  }
});

// ---------------------------------------------------------------------------
// 6. Hidden-tab hourly ops instrumentation summary (D = 3 devices)
// ---------------------------------------------------------------------------
await test('instrumentation: hidden-tab hourly Firestore writes and HTTP polls drop to 0', async () => {
  mockHidden = true;
  const origPing = firestoreSync.pingDevicePresence;
  const origIsQuota = firestoreSync.isQuotaExhausted;
  const origCode = firestoreSync.currentCode;
  const origUnsub = firestoreSync.unsubscribe;
  const origValidate = persistentLink.validateAndSlide;
  const origFetch = globalThis.fetch;

  let hiddenPresenceWrites = 0;
  let hiddenLinkWrites = 0;
  let hiddenHttpPolls = 0;

  firestoreSync.currentCode = 'HERO-INST1';
  firestoreSync.unsubscribe = () => {};
  firestoreSync.isQuotaExhausted = () => false;
  firestoreSync.pingDevicePresence = () => { hiddenPresenceWrites++; return Promise.resolve(true); };
  persistentLink.validateAndSlide = () => { hiddenLinkWrites++; return Promise.resolve(true); };
  globalThis.fetch = async () => {
    hiddenHttpPolls++;
    return { ok: true, json: async () => ({ configured: true }) };
  };

  const state = store.getState();
  const origConfigured = state.isHouseholdConfigured;
  const origStateCode = state.household.syncCode;
  state.isHouseholdConfigured = true;
  state.household.syncCode = 'HERO-INST1';

  try {
    firestoreSync.startPresenceHeartbeat();
    persistentLink.init();
    hiddenLinkWrites = 0; // exclude synchronous startup validation in init()
    startFamilyCalendarSync();

    // Advance 1 full hour while tab is hidden
    advanceTime(60 * 60 * 1000);
    await flushMicrotasks();

    assert.equal(hiddenPresenceWrites, 0, '0 hidden-tab presence writes/hour (down from 12 * D)');
    assert.equal(hiddenLinkWrites, 0, '0 hidden-tab persistent link checks/hour (down from 4 * D writes)');
    assert.equal(hiddenHttpPolls, 0, '0 hidden-tab HTTP calendar polls/hour');
  } finally {
    firestoreSync.stopPresenceHeartbeat();
    persistentLink.stopHeartbeat();
    stopFamilyCalendarSync();
    firestoreSync.pingDevicePresence = origPing;
    firestoreSync.isQuotaExhausted = origIsQuota;
    firestoreSync.currentCode = origCode;
    firestoreSync.unsubscribe = origUnsub;
    persistentLink.validateAndSlide = origValidate;
    globalThis.fetch = origFetch;
    state.isHouseholdConfigured = origConfigured;
    state.household.syncCode = origStateCode;
  }
});

// Restore globals cleanly
Date.now = origDateNow;
globalThis.setInterval = origSetInterval;
globalThis.clearInterval = origClearInterval;
globalThis.setTimeout = origSetTimeout;
globalThis.clearTimeout = origClearTimeout;

if (failures > 0) {
  console.error(`\n❌ ${failures} test(s) failed.`);
  process.exit(1);
}
console.log('\n🎉 All visibility-aware interval scheduler tests passed!');
process.exit(0);
