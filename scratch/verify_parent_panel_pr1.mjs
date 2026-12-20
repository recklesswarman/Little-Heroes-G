// Regression test: Parent Panel safety fixes (Dec 2026 audit, PR 1).
//  - auto-lock after 10 idle minutes or when the server's parent session ends
//  - first-PIN detection (isPinNotConfiguredError)
//  - parent choices (narrator voice, floss/mouthwash reminders, Auto-wake Rex)
//    live in stamped parentSettings, so a kid's device can't undo them
//  - "Clear stuck approvals" rejects the requests on the server in ledger mode
//  - screen-time minutes are sent as server increments, not whole values
//  - two-tap confirmation helper for destructive buttons
import './setup_mock_env.js';
import { makeFS, makeDevice, makeRunner, sleep, LAT } from './parent_panel_device_harness.mjs';

const { check, expect, finish } = makeRunner('🔒 --- Verifying Parent Panel PR 1 fixes --- 🔒');

// ---------- store-level checks (one device, no sync) ----------
const D = makeDevice(makeFS(1), { sync: false });
const store = D.store;

await check('idle for 10 minutes locks the panel with reason "idle"', async () => {
  const t0 = 1_000_000;
  store.isParentSessionUnlocked = true;
  store.parentSessionExpiresAtMs = null;
  store.touchParentActivity(t0);
  expect(store.getParentSessionTimeoutReason(t0 + 9 * 60 * 1000) === null, 'locked before 10 minutes');
  expect(store.getParentSessionTimeoutReason(t0 + 10 * 60 * 1000 + 1) === 'idle', 'not idle after 10 minutes');
  store.checkParentSessionTimeout(t0 + 11 * 60 * 1000);
  expect(store.isParentSessionUnlocked === false, 'still unlocked after idle timeout');
  expect(store.parentLockReason === 'idle', `reason=${store.parentLockReason}`);
});

await check('activity resets the idle timer', async () => {
  const t0 = 2_000_000;
  store.isParentSessionUnlocked = true;
  store.touchParentActivity(t0);
  store.touchParentActivity(t0 + 8 * 60 * 1000);
  expect(store.getParentSessionTimeoutReason(t0 + 15 * 60 * 1000) === null, 'locked although parent was active');
});

await check('the server session ending locks the panel with reason "expired"', async () => {
  const t0 = 3_000_000;
  store.isParentSessionUnlocked = true;
  store.touchParentActivity(t0);
  store.parentSessionExpiresAtMs = t0 + 60 * 1000;
  expect(store.getParentSessionTimeoutReason(t0 + 60 * 1000 - 10 * 1000) === 'expired', 'not expired inside the safety margin');
  store.checkParentSessionTimeout(t0 + 60 * 1000);
  expect(store.isParentSessionUnlocked === false && store.parentLockReason === 'expired', `reason=${store.parentLockReason}`);
  store.parentSessionExpiresAtMs = null;
});

await check('a locked panel reports no timeout', async () => {
  store.isParentSessionUnlocked = false;
  expect(store.getParentSessionTimeoutReason(Date.now() + 99 * 60 * 1000) === null, 'timeout reported while locked');
});

await check('default settings never turn the PIN off', async () => {
  // pinLockEnabled stays in defaults for old data, but nothing reads it to skip the PIN.
  expect(store.state.parentSettings.pinLockEnabled !== false, 'default should not disable the PIN');
});

await check('hygiene reminder: parentSettings wins over the old record and is stamped', async () => {
  const kid = store.getState().heroes[0].id;
  store.setHygieneReminder(kid, 'floss', true);
  store.flushPendingLocalSave();
  const today = new Date().toDateString();
  expect(store.getHygieneReminderDate(kid, 'floss') === today, 'floss date not set');
  expect(store.state.parentSettings.hygieneReminderDates?.[kid]?.floss === today, 'not stored in parentSettings');
  expect(Number(store.state.parentSettings.fieldStamps?.hygieneReminderDates) > 0, 'hygieneReminderDates not stamped');
  // A kid device overwriting the old record must not switch it off.
  store.state.hygieneReminders[kid].flossDate = null;
  expect(store.isHygieneReminderActive(kid, 'floss'), 'old record turned the reminder off');
  store.setHygieneReminder(kid, 'floss', false);
  expect(!store.isHygieneReminderActive(kid, 'floss'), 'reminder still on after turning it off');
});

await check('hygiene reminder: old data is still read when there is no new entry', async () => {
  const kid = 'legacy_kid';
  store.state.hygieneReminders[kid] = { mouthwashDate: 'Mon Jan 01 2001' };
  expect(store.getHygieneReminderDate(kid, 'mouthwash') === 'Mon Jan 01 2001', 'legacy date not read');
  delete store.state.hygieneReminders[kid];
});

await check('narrator voice: parentSettings wins over the kid-saved sanctuary state', async () => {
  store.updateBedtimeSanctuaryState({ bedtimeVoicePetId: 'old_pet' });
  delete store.state.parentSettings.bedtimeNarratorPetId;
  expect(store.getBedtimeNarratorPetId() === 'old_pet', 'legacy narrator not read');
  store.setBedtimeNarratorPetId('luna');
  store.updateBedtimeSanctuaryState({ bedtimeVoicePetId: 'kid_pet' });
  expect(store.getBedtimeNarratorPetId() === 'luna', `narrator=${store.getBedtimeNarratorPetId()}`);
  store.setBedtimeNarratorPetId(null);
  expect(store.getBedtimeNarratorPetId() === null, 'clearing the narrator fell back to the old value');
});

await check('Auto-wake Rex: parentSettings wins and liveRex is mirrored', async () => {
  delete store.state.parentSettings.rexAutoWake;
  expect(store.getRexAutoWake() === (store.state.liveRex?.autoListenInQuests !== false), 'legacy fallback wrong');
  store.setRexAutoWake(false);
  expect(store.getRexAutoWake() === false, 'not off');
  expect(store.state.liveRex.autoListenInQuests === false, 'liveRex not mirrored');
  store.state.liveRex = { ...store.state.liveRex, autoListenInQuests: true }; // kid device wholesale overwrite
  expect(store.getRexAutoWake() === false, 'liveRex overwrite undid the parent choice');
  store.setRexAutoWake(true);
});

await check('server screen-time increments are a no-op on the legacy system', async () => {
  const r = store.addScreenTimeMinutesOnServer(store.getState().heroes[0].id, 15);
  expect(r === null, `expected null, got ${r}`);
});

// ---------- two devices: a kid device can't undo the parent's choices ----------
await check('two devices: parent choices survive a kid device saving older values', async () => {
  const FS = makeFS(LAT);
  const K = makeDevice(FS); K.store.saveState(true); await sleep(LAT * 8);
  const P = makeDevice(FS); await sleep(LAT * 8);
  const kid = P.store.getState().heroes[0].id;
  P.store.setBedtimeNarratorPetId('luna');
  P.store.setRexAutoWake(false);
  P.store.setHygieneReminder(kid, 'mouthwash', true);
  await sleep(LAT * 10);
  // The kid device saves its own (older) bedtime + liveRex + hygiene state.
  K.store.updateBedtimeSanctuaryState({ bedtimeVoicePetId: 'kid_pet' });
  K.store.state.liveRex = { ...(K.store.state.liveRex || {}), autoListenInQuests: true };
  K.store.acknowledgeHygieneReminder(kid, 'mouthwash');
  K.store.saveState(true);
  await sleep(LAT * 12);
  for (const [name, dev] of [['parent', P], ['kid', K]]) {
    expect(dev.store.getBedtimeNarratorPetId() === 'luna', `${name}: narrator=${dev.store.getBedtimeNarratorPetId()}`);
    expect(dev.store.getRexAutoWake() === false, `${name}: auto-wake back on`);
    expect(dev.store.isHygieneReminderActive(kid, 'mouthwash'), `${name}: mouthwash reminder lost`);
  }
});

// ---------- modules used directly ----------
const { walletService } = await import('../src/services/walletService.js');
const { profilePatchesFromState, PROFILE_INCREMENT_KEYS } = await import('../src/services/ledgerShadow.js');
const { attachLedgerBridge } = await import('../src/services/ledgerStoreBridge.js');
const { isPinNotConfiguredError } = await import('../src/components/ParentLockModal.js');

await check('isPinNotConfiguredError matches only the server\'s "no PIN yet" error', async () => {
  expect(isPinNotConfiguredError({ code: 'failed-precondition', message: 'Parent PIN is not configured.' }), 'failed-precondition not matched');
  expect(isPinNotConfiguredError({ message: 'Parent PIN not configured' }), 'code-less not matched');
  expect(!isPinNotConfiguredError({ code: 'permission-denied', message: 'Incorrect PIN.' }), 'wrong PIN treated as not configured');
  expect(!isPinNotConfiguredError({ code: 'resource-exhausted', message: 'Too many tries.' }), 'lockout treated as not configured');
  expect(!isPinNotConfiguredError(null), 'null matched');
});

await check('profile patches never send screenTimeMinutes as a whole value once the server has one', async () => {
  expect(PROFILE_INCREMENT_KEYS.includes('screenTimeMinutes'), 'screenTimeMinutes not an increment key');
  const realGet = walletService.getHeroProfile;
  try {
    walletService.getHeroProfile = (id) => (id === 'k1' ? { id: 'k1', screenTimeMinutes: 30, name: 'Old' } : null);
    const out = profilePatchesFromState({ state: { heroes: [{ id: 'k1', screenTimeMinutes: 90, name: 'New' }], selectedHero: null } });
    expect(out.k1 && out.k1.name === 'New', 'normal field not patched');
    expect(!('screenTimeMinutes' in out.k1), 'screenTimeMinutes sent as a whole value');
    walletService.getHeroProfile = (id) => (id === 'k1' ? { id: 'k1', name: 'New' } : null);
    const first = profilePatchesFromState({ state: { heroes: [{ id: 'k1', screenTimeMinutes: 90, name: 'New' }], selectedHero: null } });
    expect(first.k1?.screenTimeMinutes === 90, 'first value not seeded when the server has none');
  } finally {
    walletService.getHeroProfile = realGet;
  }
});

await check('Clear stuck approvals rejects each pending request on the server in ledger mode', async () => {
  let legacyCalls = 0;
  const fake = {
    state: { heroes: [] },
    clearAllPendingApprovals() { legacyCalls += 1; },
    rejectParentRequest() {},
  };
  attachLedgerBridge(fake);
  const rejected = [];
  fake.rejectParentRequest = (id) => { rejected.push(id); return Promise.resolve({ success: true }); };
  walletService._injectSnapshotForTest({ approvals: [{ id: 'a1' }, { id: 'a2' }] });
  walletService.setLedgerMode('authoritative');
  try {
    await fake.clearAllPendingApprovals();
    expect(legacyCalls === 0, 'legacy local clear ran in ledger mode');
    expect(rejected.join(',') === 'a1,a2', `rejected=${rejected.join(',')}`);
    walletService.setLedgerMode('legacy');
    await fake.clearAllPendingApprovals();
    expect(legacyCalls === 1, 'legacy clear did not run on the legacy system');
  } finally {
    walletService.setLedgerMode('legacy');
    walletService._injectSnapshotForTest({ approvals: [] });
  }
});

await check('two-tap confirm: first tap arms, second tap runs, it disarms after the window', async () => {
  const { attachTwoTapConfirm } = await import('../src/views/ParentPortalView.js');
  const label = { textContent: 'Clear All Pending Approvals' };
  let handler = null;
  const btn = { dataset: {}, querySelector: () => label, addEventListener: (t, fn) => { if (t === 'click') handler = fn; } };
  let runs = 0;
  attachTwoTapConfirm(btn, () => { runs += 1; }, { windowMs: 30 });
  handler();
  expect(runs === 0 && btn.dataset.confirmArmed === '1' && label.textContent === 'Tap again to confirm', 'first tap did not arm');
  handler();
  expect(runs === 1 && label.textContent === 'Clear All Pending Approvals', 'second tap did not run or restore');
  handler();
  await sleep(60);
  expect(!btn.dataset.confirmArmed && label.textContent === 'Clear All Pending Approvals', 'did not disarm after the window');
  handler();
  expect(runs === 1, 'a tap after the window ran without confirmation');
});

finish('Parent Panel PR 1');
