/**
 * scratch/verify_service_error_reporting.mjs
 *
 * Verifies targeted reportError instrumentation and error-code deduplication across:
 * - src/services/telemetryService.js (makeSignature with errorCode)
 * - src/services/ledgerClient.js (_writeOutbox, flushOutbox expired/rejected, joinHouseholdOnStart, updateHeroProfileFields SDK load)
 * - src/services/ledgerStoreBridge.js (_writeProfiles, _syncProfiles, onRunError, onOutboxExpired, benign purchase race exclusion)
 * - src/services/walletService.js (refreshFromServer)
 * - src/services/firestoreSyncService.js (non-quota pushStateToCloud, domain list push failures)
 * - src/services/cloudFunctionsService.js (_getCallable, chatWithPet, verifyChoreSubmission, getParentInsights, updateCompanionSettings, generateDailyMicroQuests)
 * - src/utils/telemetrySchema.js (buildTelemetryRecord validation & zero PII leakage)
 */

import './setup_mock_env.js';
import assert from 'node:assert/strict';

import { reportError, resetTelemetryState } from '../src/services/telemetryService.js';
import { buildTelemetryRecord } from '../src/utils/telemetrySchema.js';
import { ledgerClient, OUTBOX_STORAGE_KEY, OUTBOX_MAX_AGE_MS } from '../src/services/ledgerClient.js';
import { attachLedgerBridge } from '../src/services/ledgerStoreBridge.js';
import { walletService } from '../src/services/walletService.js';
import { firestoreSync } from '../src/services/firestoreSyncService.js';
import { domainSyncService } from '../src/services/domainSyncService.js';
import { cloudFunctionsService } from '../src/services/cloudFunctionsService.js';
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

const PII_SENTINELS = ['Leo Smith', 'K7Q2ZP', 'HERO-9911', 'uid_secret_123', 'parent@example.com'];

function assertValidTelemetryPayload(payload, label) {
  const revalidated = buildTelemetryRecord(payload);
  assert.ok(revalidated, `${label}: payload must pass buildTelemetryRecord`);
  assert.deepEqual(revalidated, payload, `${label}: emitted payload must match allowlisted schema`);
  assert.equal(payload.message, undefined, `${label}: must not include free-text message`);
  assert.equal(payload.stack, undefined, `${label}: must not include raw stack`);
  const serialized = JSON.stringify(payload);
  for (const secret of PII_SENTINELS) {
    assert.ok(!serialized.includes(secret), `${label}: must not leak "${secret}" in ${serialized}`);
  }
}

console.log('🧪 Targeted Service Error Reporting & Error-Code Deduplication Suite');

// ---------------------------------------------------------------------------
// 1. telemetryService: errorCode in makeSignature
// ---------------------------------------------------------------------------
await test('makeSignature emits separate beacons for same service+op with different errorCode values', () => {
  const sent = [];
  resetTelemetryState({ transport: (_url, payload) => sent.push(payload) });
  try {
    const sharedStack = 'Error: failure\n    at opFn (https://app.example/assets/app.js:42:7)';
    const err1 = Object.assign(new Error('Failure for Leo Smith HERO-9911'), { code: 'permission-denied', stack: sharedStack });
    const err2 = Object.assign(new Error('Failure for Leo Smith HERO-9911'), { code: 'failed-precondition', stack: sharedStack });

    const r1 = reportError(err1, { service: 'ledgerClient', op: 'flushOutbox.rejected.recordActivity', severity: 'error', code: err1.code });
    const r2 = reportError(err2, { service: 'ledgerClient', op: 'flushOutbox.rejected.recordActivity', severity: 'error', code: err2.code });
    const r1Dup = reportError(err1, { service: 'ledgerClient', op: 'flushOutbox.rejected.recordActivity', severity: 'error', code: err1.code });

    assert.equal(r1.sent, true);
    assert.equal(r2.sent, true);
    assert.equal(r1Dup.sent, false);
    assert.equal(r1Dup.reason, 'deduplicated');
    assert.equal(sent.length, 2);
    assert.equal(sent[0].errorCode, 'permission-denied');
    assert.equal(sent[1].errorCode, 'failed-precondition');
    sent.forEach((p, idx) => assertValidTelemetryPayload(p, `dedupe[${idx}]`));
  } finally {
    resetTelemetryState();
  }
});

// ---------------------------------------------------------------------------
// 2. ledgerClient: _writeOutbox, flushOutbox expired/rejected, joinHouseholdOnStart, updateHeroProfileFields SDK load
// ---------------------------------------------------------------------------
await test('ledgerClient._writeOutbox reports localStorage persistence failures', async () => {
  const sent = [];
  resetTelemetryState({ transport: (_url, payload) => sent.push(payload) });
  ledgerClient._resetForTest();
  const origSetItem = globalThis.localStorage.setItem;
  try {
    ledgerClient.setActiveHouseholdCode('K7Q2ZP');
    ledgerClient.setCallableForTest(async () => {
      const err = new Error('network unavailable');
      err.code = 'unavailable';
      throw err;
    });
    globalThis.localStorage.setItem = () => {
      const err = new Error('QuotaExceededError: storage full for Leo Smith');
      err.name = 'QuotaExceededError';
      err.code = 'storage-quota';
      throw err;
    };
    const res = await ledgerClient.run('recordActivity', { heroId: 'hero_1' }, { idemId: 'idem_write_fail' });
    assert.equal(res.queued, true, 'existing queued return behavior preserved');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].component, 'ledgerClient');
    assert.equal(sent[0].op, 'writeOutbox');
    assert.equal(sent[0].severity, 'error');
    assert.equal(sent[0].errorCode, 'storage-quota');
    assertValidTelemetryPayload(sent[0], 'writeOutbox');
  } finally {
    globalThis.localStorage.setItem = origSetItem;
    ledgerClient._resetForTest();
    resetTelemetryState();
  }
});

await test('ledgerClient.flushOutbox reports expired entries and avoids double-reporting in ledgerStoreBridge', async () => {
  const sent = [];
  resetTelemetryState({ transport: (_url, payload) => sent.push(payload) });
  ledgerClient._resetForTest();
  const prevMode = walletService.getLedgerMode();
  try {
    walletService.setLedgerMode('authoritative');
    const notices = [];
    const mockStore = { state: { heroes: [] }, showNotice(n) { notices.push(n); } };
    attachLedgerBridge(mockStore);

    const staleEntry = {
      action: 'recordActivity',
      code: 'K7Q2ZP',
      args: { heroId: 'hero_1' },
      idemId: 'idem_expired_1',
      firstAttemptAt: Date.now() - OUTBOX_MAX_AGE_MS - 5000
    };
    globalThis.localStorage.setItem(OUTBOX_STORAGE_KEY, JSON.stringify([staleEntry]));

    const result = await ledgerClient.flushOutbox(Date.now());
    assert.equal(result.expired, 1);
    assert.equal(notices.length, 1, 'UI notice still displayed');
    assert.equal(sent.length, 1, 'must emit exactly one beacon (no double-report from bridge)');
    assert.equal(sent[0].component, 'ledgerClient');
    assert.equal(sent[0].op, 'flushOutbox.expired.recordActivity');
    assert.equal(sent[0].severity, 'error');
    assert.equal(sent[0].errorCode, 'outbox-expired');
    assertValidTelemetryPayload(sent[0], 'flushOutbox.expired');
  } finally {
    walletService.setLedgerMode(prevMode);
    ledgerClient._resetForTest();
    resetTelemetryState();
  }
});

await test('ledgerClient.flushOutbox reports rejected entries and avoids double-reporting in ledgerStoreBridge', async () => {
  const sent = [];
  resetTelemetryState({ transport: (_url, payload) => sent.push(payload) });
  ledgerClient._resetForTest();
  const prevMode = walletService.getLedgerMode();
  try {
    walletService.setLedgerMode('authoritative');
    const notices = [];
    const mockStore = { state: { heroes: [] }, showNotice(n) { notices.push(n); } };
    attachLedgerBridge(mockStore);

    const entry = {
      action: 'recordActivity',
      code: 'K7Q2ZP',
      args: { heroId: 'hero_1' },
      idemId: 'idem_rejected_1',
      firstAttemptAt: Date.now()
    };
    globalThis.localStorage.setItem(OUTBOX_STORAGE_KEY, JSON.stringify([entry]));
    ledgerClient.setCallableForTest(async () => {
      const err = new Error('Permission denied for Leo Smith K7Q2ZP');
      err.code = 'functions/permission-denied';
      throw err;
    });

    const result = await ledgerClient.flushOutbox(Date.now());
    assert.equal(result.flushed, 0);
    assert.equal(result.remaining, 0);
    assert.equal(notices.length, 1, 'UI notice still displayed');
    assert.equal(sent.length, 1, 'must emit exactly one beacon (no double-report from bridge)');
    assert.equal(sent[0].component, 'ledgerClient');
    assert.equal(sent[0].op, 'flushOutbox.rejected.recordActivity');
    assert.equal(sent[0].severity, 'error');
    assert.equal(sent[0].errorCode, 'functions/permission-denied');
    assertValidTelemetryPayload(sent[0], 'flushOutbox.rejected');
  } finally {
    walletService.setLedgerMode(prevMode);
    ledgerClient._resetForTest();
    resetTelemetryState();
  }
});

await test('ledgerClient.joinHouseholdOnStart reports warning telemetry and returns null', async () => {
  const sent = [];
  resetTelemetryState({ transport: (_url, payload) => sent.push(payload) });
  ledgerClient._resetForTest();
  const prevMode = walletService.getLedgerMode();
  try {
    walletService.setLedgerMode('legacy');
    ledgerClient.setCallableForTest(async () => {
      const err = new Error('Join failed for K7Q2ZP');
      err.code = 'functions/unavailable';
      throw err;
    });
    const res = await ledgerClient.joinHouseholdOnStart('K7Q2ZP', 'dev_1', 'Tablet');
    assert.equal(res, null);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].component, 'ledgerClient');
    assert.equal(sent[0].op, 'joinHouseholdOnStart');
    assert.equal(sent[0].severity, 'warning');
    assert.equal(sent[0].errorCode, 'functions/unavailable');
    assertValidTelemetryPayload(sent[0], 'joinHouseholdOnStart');
  } finally {
    walletService.setLedgerMode(prevMode);
    ledgerClient._resetForTest();
    resetTelemetryState();
  }
});

await test('ledgerClient.updateHeroProfileFields reports SDK load errors and returns false', async () => {
  const sent = [];
  resetTelemetryState({ transport: (_url, payload) => sent.push(payload) });
  ledgerClient._resetForTest();
  try {
    ledgerClient._setFirebaseLoaderForTest(async () => {
      const err = new Error('Failed to fetch dynamically imported module for K7Q2ZP');
      err.code = 'sdk-load-failed';
      throw err;
    });
    const ok = await ledgerClient.updateHeroProfileFields('K7Q2ZP', 'hero_1', { name: 'Leo Smith' });
    assert.equal(ok, false);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].component, 'ledgerClient');
    assert.equal(sent[0].op, 'updateHeroProfileFields.sdkLoad');
    assert.equal(sent[0].severity, 'error');
    assert.equal(sent[0].errorCode, 'sdk-load-failed');
    assertValidTelemetryPayload(sent[0], 'updateHeroProfileFields.sdkLoad');
  } finally {
    ledgerClient._resetForTest();
    resetTelemetryState();
  }
});

// ---------------------------------------------------------------------------
// 3. ledgerStoreBridge: _writeProfiles, _syncProfiles, onRunError, onOutboxExpired, purchase race exclusion
// ---------------------------------------------------------------------------
await test('ledgerStoreBridge._writeProfiles and _syncProfiles report profile save failures without PII', async () => {
  const sent = [];
  resetTelemetryState({ transport: (_url, payload) => sent.push(payload) });
  const prevMode = walletService.getLedgerMode();
  const prevRun = ledgerClient.run;
  const prevUpdateProfile = ledgerClient.updateHeroProfileFields;
  try {
    walletService.setLedgerMode('authoritative');
    ledgerClient.run = async () => ({ ok: true });
    ledgerClient.updateHeroProfileFields = async () => {
      const err = new Error('Write denied for Leo Smith K7Q2ZP');
      err.code = 'permission-denied';
      throw err;
    };

    const mockStore = {
      state: {
        household: { syncCode: 'K7Q2ZP' },
        heroes: [{ id: 'hero_1', name: 'Leo Smith', activePetId: '1' }],
        selectedHero: null,
        habitIslands: [{ id: 'brush_teeth', title: 'Brush Teeth', coins: 10, xp: 10, completed: false }]
      },
      getSelectedHero() { return this.state.heroes[0]; },
      toggleHabitIsland() {
        this.state.heroes[0].name = 'Leo Smith Updated';
        this.state.habitIslands[0].completed = true;
        return { ok: true };
      },
      saveState() {},
      notify() {}
    };
    mockStore.state.selectedHero = mockStore.state.heroes[0];
    walletService._injectSnapshotForTest({
      heroes: [{ id: 'hero_1', name: 'Leo Smith', activePetId: '1' }],
      fromCache: false
    });

    attachLedgerBridge(mockStore);
    // Trigger _writeProfiles via _wrapShadow
    mockStore.toggleHabitIsland('brush_teeth');
    await mockStore.__lastLedgerOp;
    // Trigger _syncProfiles directly
    mockStore.state.heroes[0].activePetId = '2';
    mockStore.__syncLedgerProfilesNow();
    await new Promise((r) => setTimeout(r, 20));

    const writeEvent = sent.find((p) => p.component === 'ledgerStoreBridge' && p.op === 'writeProfiles');
    const syncEvent = sent.find((p) => p.component === 'ledgerStoreBridge' && p.op === 'syncProfiles');
    assert.ok(writeEvent, '_writeProfiles must call reportError');
    assert.ok(syncEvent, '_syncProfiles must call reportError');
    assert.equal(writeEvent.severity, 'error');
    assert.equal(writeEvent.errorCode, 'permission-denied');
    assert.equal(syncEvent.severity, 'error');
    assert.equal(syncEvent.errorCode, 'permission-denied');
    assertValidTelemetryPayload(writeEvent, 'writeProfiles');
    assertValidTelemetryPayload(syncEvent, 'syncProfiles');
  } finally {
    walletService.setLedgerMode(prevMode);
    walletService._resetForTest();
    ledgerClient.run = prevRun;
    ledgerClient.updateHeroProfileFields = prevUpdateProfile;
    resetTelemetryState();
  }
});

await test('ledgerStoreBridge excludes benign double-tap purchase race from error telemetry and reports real refusals', async () => {
  const sent = [];
  resetTelemetryState({ transport: (_url, payload) => sent.push(payload) });
  ledgerClient._resetForTest();
  const prevMode = walletService.getLedgerMode();
  try {
    walletService.setLedgerMode('authoritative');
    const notices = [];
    const mockStore = {
      state: { heroes: [{ id: 'hero_1', name: 'Leo Smith' }], selectedHero: { id: 'hero_1', name: 'Leo Smith' } },
      showNotice(n) { notices.push(n); },
      notify() {}
    };
    attachLedgerBridge(mockStore);

    // 1. Benign double-tap purchase race via ledgerClient.run -> onRunError
    ledgerClient.setCallableForTest(async () => {
      const err = new Error('Hero already owns one-time item: rocket_bed');
      err.code = 'failed-precondition';
      throw err;
    });
    await assert.rejects(() => ledgerClient.run('purchase', { heroId: 'hero_1', itemId: 'rocket_bed' }, { code: 'K7Q2ZP', queueOnNetworkError: false }));
    assert.equal(sent.length, 0, 'benign already-owns purchase race must not emit error telemetry');
    assert.equal(notices.length, 1);
    assert.equal(notices[0].title, 'Already yours!');

    // 2. Real non-benign refusal via ledgerClient.run -> onRunError
    ledgerClient.setCallableForTest(async () => {
      const err = new Error('Insufficient funds for Leo Smith');
      err.code = 'failed-precondition';
      throw err;
    });
    await assert.rejects(() => ledgerClient.run('purchase', { heroId: 'hero_1', itemId: 'dragon_cape' }, { code: 'K7Q2ZP', queueOnNetworkError: false }));
    assert.equal(sent.length, 1, 'real refusal must emit error telemetry');
    assert.equal(sent[0].component, 'ledgerStoreBridge');
    assert.equal(sent[0].op, 'onRunError.purchase');
    assert.equal(sent[0].severity, 'error');
    assert.equal(sent[0].errorCode, 'failed-precondition');
    assertValidTelemetryPayload(sent[0], 'onRunError.purchase');
  } finally {
    walletService.setLedgerMode(prevMode);
    ledgerClient._resetForTest();
    resetTelemetryState();
  }
});

// ---------------------------------------------------------------------------
// 4. walletService: refreshFromServer
// ---------------------------------------------------------------------------
await test('walletService.refreshFromServer reports server fetch errors', async () => {
  const sent = [];
  resetTelemetryState({ transport: (_url, payload) => sent.push(payload) });
  walletService._resetForTest();
  try {
    walletService.setLedgerMode('authoritative');
    walletService._setTestHooks({
      firestore: { __mock: true },
      firestoreApi: {
        collection: () => ({}),
        query: () => ({}),
        where: () => ({}),
        onSnapshot: () => () => {},
        getDocsFromServer: async () => {
          const err = new Error('Wallet fetch failed for K7Q2ZP');
          err.code = 'unavailable';
          throw err;
        }
      }
    });
    await walletService.start('K7Q2ZP');
    await walletService.refreshFromServer({ force: true });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].component, 'walletService');
    assert.equal(sent[0].op, 'refreshFromServer');
    assert.equal(sent[0].severity, 'error');
    assert.equal(sent[0].errorCode, 'unavailable');
    assertValidTelemetryPayload(sent[0], 'walletService.refreshFromServer');
  } finally {
    walletService._resetForTest();
    resetTelemetryState();
  }
});

// ---------------------------------------------------------------------------
// 5. firestoreSyncService: non-quota pushStateToCloud & domain list push failures
// ---------------------------------------------------------------------------
await test('firestoreSyncService reports non-quota pushStateToCloud errors and skips quota errors', async () => {
  const sent = [];
  resetTelemetryState({ transport: (_url, payload) => sent.push(payload) });
  const prevSetDoc = firestoreSync._setDoc;
  const prevEnsureAuth = firestoreSync._ensureAuthReady;
  const prevCode = firestoreSync.currentCode;
  const prevScheduleRetry = firestoreSync._scheduleRetry;
  const prevMarkQuota = firestoreSync.markQuotaExhausted;
  const prevSyncCode = store.state.household.syncCode;
  const prevReady = firestoreSync.isReady;
  try {
    store.state.household.syncCode = 'K7Q2ZP';
    firestoreSync.currentCode = 'K7Q2ZP';
    firestoreSync.isReady = true;
    firestoreSync._ensureAuthReady = async () => ({ uid: 'uid_secret_123' });
    firestoreSync._scheduleRetry = () => {};
    firestoreSync.markQuotaExhausted = () => {};
    firestoreSync.resetSyncedBaseline();

    // Non-quota failure -> must reportError
    firestoreSync._setDoc = async () => {
      const err = new Error('Write denied for K7Q2ZP uid_secret_123');
      err.code = 'permission-denied';
      throw err;
    };
    await firestoreSync._doPush();
    const pushEvent = sent.find((p) => p.component === 'firestoreSyncService' && p.op === 'pushStateToCloud');
    assert.ok(pushEvent, 'non-quota pushStateToCloud must call reportError');
    assert.equal(pushEvent.severity, 'error');
    assert.equal(pushEvent.errorCode, 'permission-denied');
    assertValidTelemetryPayload(pushEvent, 'pushStateToCloud');

    // Quota failure -> handled by quota path, must NOT emit pushStateToCloud reportError
    const countBeforeQuota = sent.length;
    firestoreSync._setDoc = async () => {
      const err = new Error('Quota exceeded');
      err.code = 'resource-exhausted';
      throw err;
    };
    await firestoreSync._doPush();
    assert.equal(sent.length, countBeforeQuota, 'quota error must stay on quota branch without extra reportError');
  } finally {
    firestoreSync._setDoc = prevSetDoc;
    firestoreSync._ensureAuthReady = prevEnsureAuth;
    firestoreSync.currentCode = prevCode;
    firestoreSync._scheduleRetry = prevScheduleRetry;
    firestoreSync.markQuotaExhausted = prevMarkQuota;
    firestoreSync.isReady = prevReady;
    store.state.household.syncCode = prevSyncCode;
    resetTelemetryState();
  }
});

await test('firestoreSyncService reports domain list push failures', async () => {
  const sent = [];
  resetTelemetryState({ transport: (_url, payload) => sent.push(payload) });
  const prevStart = domainSyncService.start;
  const prevSub = domainSyncService.subscribe;
  const prevPush = domainSyncService.pushDomains;
  const prevActive = domainSyncService.isDomainSyncActive;
  const prevSplit = firestoreSync.domainSplit;
  const prevUnsub = firestoreSync._domainUnsub;
  try {
    let subCb = null;
    firestoreSync.domainSplit = false;
    firestoreSync._domainUnsub = null;
    domainSyncService.isDomainSyncActive = () => false;
    domainSyncService.start = () => {};
    domainSyncService.subscribe = (cb) => {
      subCb = cb;
      return () => {};
    };
    domainSyncService.pushDomains = async () => {
      const err = new Error('Domain list write failed for K7Q2ZP');
      err.code = 'unavailable';
      throw err;
    };

    firestoreSync._applyDomainSyncMode('K7Q2ZP', { domainSyncMode: 'subcollections' });
    assert.equal(typeof subCb, 'function');
    subCb({ domain: 'tasks', stateKey: 'taskForest', items: [], hasLocalPending: true });
    await new Promise((r) => setTimeout(r, 20));

    const evt = sent.find((p) => p.component === 'firestoreSyncService' && p.op === 'pushDomains.tasks');
    assert.ok(evt, 'domain list push failure must call reportError');
    assert.equal(evt.severity, 'error');
    assert.equal(evt.errorCode, 'unavailable');
    assertValidTelemetryPayload(evt, 'pushDomains.tasks');
  } finally {
    domainSyncService.start = prevStart;
    domainSyncService.subscribe = prevSub;
    domainSyncService.pushDomains = prevPush;
    domainSyncService.isDomainSyncActive = prevActive;
    firestoreSync.domainSplit = prevSplit;
    firestoreSync._domainUnsub = prevUnsub;
    resetTelemetryState();
  }
});

// ---------------------------------------------------------------------------
// 6. cloudFunctionsService: _getCallable + all five callable wrappers
// ---------------------------------------------------------------------------
await test('cloudFunctionsService._getCallable reports warning and returns null on SDK load failure', async () => {
  const sent = [];
  resetTelemetryState({ transport: (_url, payload) => sent.push(payload) });
  const prevLoaded = cloudFunctionsService._functionsLoaded;
  const prevInstance = cloudFunctionsService._functionsInstance;
  const prevFactory = cloudFunctionsService.callableFactory;
  const prevGetter = cloudFunctionsService.getFirebaseFunctions;
  try {
    cloudFunctionsService._functionsLoaded = false;
    cloudFunctionsService._functionsInstance = null;
    cloudFunctionsService.callableFactory = null;
    cloudFunctionsService.getFirebaseFunctions = async () => {
      const err = new Error('Functions SDK chunk load failed');
      err.code = 'sdk-unavailable';
      throw err;
    };
    const callable = await cloudFunctionsService._getCallable('chatWithPet');
    assert.equal(callable, null);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].component, 'cloudFunctionsService');
    assert.equal(sent[0].op, 'getCallable.chatWithPet');
    assert.equal(sent[0].severity, 'warning');
    assert.equal(sent[0].errorCode, 'sdk-unavailable');
    assertValidTelemetryPayload(sent[0], '_getCallable');
  } finally {
    cloudFunctionsService._functionsLoaded = prevLoaded;
    cloudFunctionsService._functionsInstance = prevInstance;
    cloudFunctionsService.callableFactory = prevFactory;
    cloudFunctionsService.getFirebaseFunctions = prevGetter;
    resetTelemetryState();
  }
});

await test('cloudFunctionsService reports all five callable wrappers with right severity and preserves fallbacks/rethrows', async () => {
  const sent = [];
  resetTelemetryState({ transport: (_url, payload) => sent.push(payload) });
  const prevLoaded = cloudFunctionsService._functionsLoaded;
  const prevInstance = cloudFunctionsService._functionsInstance;
  const prevFactory = cloudFunctionsService.callableFactory;
  const prevEnsureAuth = cloudFunctionsService.ensureAuthReady;
  try {
    cloudFunctionsService._functionsInstance = { __mock: true };
    cloudFunctionsService._functionsLoaded = true;
    cloudFunctionsService.ensureAuthReady = async () => ({ uid: 'uid_secret_123' });
    cloudFunctionsService.callableFactory = (_inst, name) => async () => {
      const err = new Error(`Callable ${name} failed for Leo Smith K7Q2ZP`);
      err.code = `functions/${name}-failed`;
      throw err;
    };

    // 1. chatWithPet -> warning + fallback return
    const chatRes = await cloudFunctionsService.chatWithPet({
      householdCode: 'K7Q2ZP',
      petName: 'Rex',
      message: 'Hi!'
    });
    assert.equal(chatRes.fallback, true);
    assert.equal(chatRes.petName, 'Rex');

    // 2. verifyChoreSubmission -> error + rethrow
    await assert.rejects(
      () => cloudFunctionsService.verifyChoreSubmission({ householdCode: 'K7Q2ZP', taskId: 'clean_room' }),
      /verifyChoreSubmission failed/
    );

    // 3. getParentInsights -> error + rethrow
    await assert.rejects(
      () => cloudFunctionsService.getParentInsights({ householdCode: 'K7Q2ZP' }),
      /getParentInsights failed/
    );

    // 4. updateCompanionSettings -> warning + local fallback return
    const settingsRes = await cloudFunctionsService.updateCompanionSettings({
      householdCode: 'K7Q2ZP',
      heroId: 'hero_1',
      settings: { bedtimeHour: 20 }
    });
    assert.equal(settingsRes.status, 'local');
    assert.deepEqual(settingsRes.updated, { bedtimeHour: 20 });

    // 5. generateDailyMicroQuests -> warning + offline fallback return
    const questsRes = await cloudFunctionsService.generateDailyMicroQuests({
      householdCode: 'K7Q2ZP',
      heroId: 'hero_1'
    });
    assert.ok(Array.isArray(questsRes.quests) && questsRes.quests.length > 0);
    assert.equal(questsRes.source, 'offline');

    const expected = [
      { op: 'chatWithPet', severity: 'warning', code: 'functions/chatWithPet-failed' },
      { op: 'verifyChoreSubmission', severity: 'error', code: 'functions/verifyChoreSubmission-failed' },
      { op: 'getParentInsights', severity: 'error', code: 'functions/getParentInsights-failed' },
      { op: 'updateCompanionSettings', severity: 'warning', code: 'functions/updateCompanionSettings-failed' },
      { op: 'generateDailyMicroQuests', severity: 'warning', code: 'functions/generateDailyMicroQuests-failed' }
    ];
    assert.equal(sent.length, expected.length);
    for (let i = 0; i < expected.length; i++) {
      assert.equal(sent[i].component, 'cloudFunctionsService');
      assert.equal(sent[i].op, expected[i].op);
      assert.equal(sent[i].severity, expected[i].severity);
      assert.equal(sent[i].errorCode, expected[i].code);
      assertValidTelemetryPayload(sent[i], expected[i].op);
    }
  } finally {
    cloudFunctionsService._functionsLoaded = prevLoaded;
    cloudFunctionsService._functionsInstance = prevInstance;
    cloudFunctionsService.callableFactory = prevFactory;
    cloudFunctionsService.ensureAuthReady = prevEnsureAuth;
    resetTelemetryState();
  }
});

if (failures) {
  console.error(`\n❌ ${failures} service error reporting check(s) failed`);
  process.exit(1);
}
console.log('\n✅ All service error reporting & deduplication checks passed');
process.exit(0);
