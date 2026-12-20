/**
 * scratch/verify_ledger_practice_flows.mjs
 *
 * The practice-run flows on a household set up exactly like the real switch:
 * chores and habits in their subcollections, seed_ledger, then backfill freeze and
 * cutover. Drives the real store as the family tablet, sending every ledger call to the
 * server on the emulator, and checks: a habit pays, a chore goes to the parent for
 * approval and approving pays its points, and a rewards-shop purchase (a sticker)
 * charges the kid and adds the right item.
 *
 * Run inside `firebase emulators:exec --only firestore`.
 */
import './_require_firestore_emulator.mjs'; // must stay first: refuses to run outside the emulator
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { walletService } from '../src/services/walletService.js';
import { ledgerClient } from '../src/services/ledgerClient.js';
import { store } from '../src/state/store.js';
import { seedHousehold } from '../scripts/ledger/seed_ledger.mjs';
import { backfillHousehold } from '../scripts/ledger/backfill.mjs';

const requireFromLedger = createRequire(new URL('../functions-ledger/package.json', import.meta.url));
const { initializeApp, getApps } = requireFromLedger('firebase-admin/app');
const { getFirestore } = requireFromLedger('firebase-admin/firestore');
const { dispatchLedgerAction } = requireFromLedger('./lib/handler.js');

const PROJECT_ID = 'little-heroes-quest-8842';
const CODE = 'PRACTICE1';
const TABLET = { uid: 'anon_family_tablet', email: null, emailVerified: false, signInProvider: 'anonymous' };
const SETUP = { uid: 'uid_parent', email: 'parent@example.com', emailVerified: true, signInProvider: 'google.com' };

async function run() {
  console.log('🧪 Running ledger practice-run flows...');
  const app = getApps().find((a) => a.name === 'practice-admin') || initializeApp({ projectId: PROJECT_ID }, 'practice-admin');
  const db = getFirestore(app);
  const hRef = db.collection('households').doc(CODE);
  await db.recursiveDelete(hRef);

  const kid = { id: 'hero_k', name: 'Kid K', coins: 500, points: 40, xp: 10, level: 3, sparks: 60, activePetId: '1', unlockedPetIds: ['1'], inventory: ['laser_toothbrush'] };
  await hRef.set({
    ledgerMode: 'legacy', syncCode: CODE, heroesMap: { hero_k: kid }, parentUids: [SETUP.uid],
    parentSettings: { timeZone: 'America/New_York' }, domainSyncMode: 'subcollections',
    // An older saved shop list: the app adds the newer items on start, so the seed must too.
    digitalGear: [{ id: 'laser_toothbrush', title: 'Laser Toothbrush', category: 'Weapons', costCoins: 30 }]
  });
  await hRef.collection('tasks').doc('clean_room').set({ id: 'clean_room', title: 'Clean Room', zone: 'Task Forest', coins: 20, points: 10, xp: 10, _sortIndex: 0 });
  await hRef.collection('tasks').doc('feed_fish').set({ id: 'feed_fish', title: 'Feed the Fish', zone: 'Task Forest', coins: 15, points: 6, xp: 10, _sortIndex: 1 });
  await hRef.collection('tasks').doc('morning_brush').set({ id: 'morning_brush', title: 'Brush Teeth', zone: 'Task Forest', coins: 10, points: 15, xp: 10, _sortIndex: 2 });
  await hRef.collection('habits').doc('drink_water').set({ id: 'drink_water', title: 'Drink Water', coins: 5, points: 0, xp: 5, _sortIndex: 0 });
  await hRef.collection('habits').doc('read_book').set({ id: 'read_book', title: 'Read a Book', coins: 8, points: 0, xp: 5, _sortIndex: 1 });
  await hRef.collection('members').doc(TABLET.uid).set({ deviceId: 'tablet_1', deviceLabel: 'Family Tablet', role: 'device' });
  await hRef.collection('members').doc(SETUP.uid).set({ deviceId: 'parent_phone', deviceLabel: 'Parent Phone', role: 'parent' });

  await seedHousehold(db, CODE, { apply: true });
  await backfillHousehold(db, CODE, { mode: 'freeze' });
  const cut = await backfillHousehold(db, CODE, { mode: 'cutover', nowMs: Date.now() + 61_000 });
  assert.equal(cut.newLedgerMode, 'authoritative');
  // The parent unlocks the tablet with the PIN (here: the setup parent approves).
  await dispatchLedgerAction(db, SETUP, { action: 'setParentPin', code: CODE, args: { newPin: '2580' } });
  await dispatchLedgerAction(db, TABLET, { action: 'verifyParentPin', code: CODE, args: { pin: '2580' } });

  const results = [];
  ledgerClient._resetForTest();
  ledgerClient.setActiveHouseholdCode(CODE);
  ledgerClient.setCallableForTest(async (payload) => {
    try {
      const res = await dispatchLedgerAction(db, TABLET, payload);
      results.push({ payload, ok: true, res });
      return res;
    } catch (err) {
      results.push({ payload, ok: false, err });
      throw err;
    }
  });
  ledgerClient.updateHeroProfileFields = async () => true;
  const messages = [];
  const realShow = store.showReward.bind(store);
  store.showReward = (title, msg, ...rest) => { messages.push(`${title}: ${msg}`); try { return realShow(title, msg, ...rest); } catch { return undefined; } };
  const realShowNotice = store.showNotice.bind(store);
  store.showNotice = (opts = {}) => { messages.push(`${opts.title || ''}: ${opts.message || ''}`); try { return realShowNotice(opts); } catch { return undefined; } };

  const wallet = async () => (await hRef.collection('wallets').doc('hero_k').get()).data();
  const sync = async () => {
    walletService.setLedgerMode('authoritative');
    walletService._injectSnapshotForTest({
      wallets: { hero_k: await wallet() },
      heroes: (await hRef.collection('heroes').get()).docs.map((d) => d.data()),
      approvals: (await hRef.collection('approval_requests').where('status', '==', 'pending').get()).docs.map((d) => ({ id: d.id, ...d.data() })),
      inventory: (await hRef.collection('inventory').get()).docs.map((d) => d.data()),
      fromCache: false
    });
  };
  const op = async (fn) => {
    store.__lastLedgerOp = null;
    const out = await fn();
    await store.__lastLedgerOp?.catch?.(() => {});
    await new Promise((r) => setTimeout(r, 0));
    await sync();
    return out;
  };
  const failures = () => results.filter((r) => !r.ok && !r.expected).map((r) => `${r.payload.action}: ${r.err.code} ${r.err.message}`);

  // The app's lists as a split household shows them.
  store.state.taskForest = [
    { id: 'clean_room', title: 'Clean Room', zone: 'Task Forest', coins: 20, points: 10, xp: 10, completed: false, pointsApproved: false },
    { id: 'feed_fish', title: 'Feed the Fish', zone: 'Task Forest', coins: 15, points: 6, xp: 10, completed: false, pointsApproved: false },
    { id: 'morning_brush', title: 'Brush Teeth', zone: 'Task Forest', coins: 10, points: 15, xp: 10, completed: false, pointsApproved: false }
  ];
  store.state.habitIslands = [
    { id: 'drink_water', title: 'Drink Water', coins: 5, points: 0, xp: 5, completed: false },
    { id: 'read_book', title: 'Read a Book', coins: 8, points: 0, xp: 5, completed: false }
  ];
  store.state.heroes = [{ ...kid }];
  store.state.selectedHero = store.state.heroes[0];
  store.state.parentSettings = { ...(store.state.parentSettings || {}), timeZone: 'America/New_York' };
  await sync();
  const start = (await wallet()).balances;

  // Habit
  await op(() => store.toggleHabitIsland('drink_water'));
  assert.deepEqual(failures(), [], 'habit accepted');
  assert.ok((await wallet()).balances.HABIT_TOKENS >= start.HABIT_TOKENS + 5, 'habit pays');
  console.log('  ✅ a habit pays');

  // Chore → parent approval
  await op(() => store.toggleTaskForest('clean_room'));
  assert.deepEqual(failures(), [], 'chore accepted');
  const pending = store.state.pendingApprovals.filter((r) => r.taskId === 'clean_room' && r.status === 'pending');
  assert.equal(pending.length, 1, 'the chore shows once in the parent\'s approvals');
  assert.equal(pending[0].type, 'task_point_approval');
  const pts = (await wallet()).balances.GOLD_POINTS;
  await op(() => store.approveParentRequest(pending[0].id));
  assert.deepEqual(failures(), [], 'approval accepted');
  assert.equal((await wallet()).balances.GOLD_POINTS, pts + 10, 'approving pays the chore\'s points');
  console.log('  ✅ a chore goes to the parent, and approving pays its points');

  // A second chore and a second habit the same day (a cap of 1 per type refused these).
  const tokensBefore2 = (await wallet()).balances.HABIT_TOKENS;
  await op(() => store.toggleTaskForest('feed_fish'));
  assert.deepEqual(failures(), [], 'second chore accepted');
  assert.equal(store.state.pendingApprovals.filter((r) => r.taskId === 'feed_fish' && r.status === 'pending').length, 1, 'the second chore goes to the parent');
  await op(() => store.toggleHabitIsland('read_book'));
  assert.deepEqual(failures(), [], 'second habit accepted');
  assert.ok((await wallet()).balances.HABIT_TOKENS >= tokensBefore2 + 15 + 8, 'both pay');
  // The same chore again today is still once only.
  const callsAgain = results.length;
  await op(() => store.toggleTaskForest('feed_fish'));
  assert.deepEqual(failures(), [], 'repeat tap is not an error');
  assert.equal((await wallet()).balances.HABIT_TOKENS >= tokensBefore2 + 15 + 8, true);
  assert.equal(results.slice(callsAgain).filter((r) => r.ok && r.res && r.res.alreadyDone === false).length, 0, 'a chore pays once a day');
  console.log('  ✅ a second chore and a second habit work the same day; a chore waiting for a parent can\'t be sent again');

  // Once the parent approves it, the same chore can be done again that day.
  const fish = store.state.pendingApprovals.find((r) => r.taskId === 'feed_fish' && r.status === 'pending');
  await op(() => store.approveParentRequest(fish.id));
  assert.deepEqual(failures(), [], 'second approval accepted');
  const tokensBefore3 = (await wallet()).balances.HABIT_TOKENS;
  // Logs a moment apart, as a kid would.
  await new Promise((r) => setTimeout(r, 5));
  await op(() => store.toggleTaskForest('feed_fish'));
  assert.deepEqual(failures(), [], 'the approved chore can be done again');
  assert.ok((await wallet()).balances.HABIT_TOKENS >= tokensBefore3 + 15, 'doing it again pays again');
  assert.equal(store.state.pendingApprovals.filter((r) => r.taskId === 'feed_fish' && r.status === 'pending').length, 1, 'and goes to the parent again');
  console.log('  ✅ after the parent approves a chore, the kid can do it again the same day');

  // A habit stays once a day.
  const habitCalls = results.length;
  await op(() => store.toggleHabitIsland('read_book'));
  assert.equal(results.slice(habitCalls).filter((r) => r.ok && r.res && r.res.alreadyDone === false).length, 0, 'a habit pays once a day');

  // Brushing is once a day, even after the parent approves it.
  await op(() => store.toggleTaskForest('morning_brush'));
  assert.deepEqual(failures(), [], 'brush accepted');
  const brush = store.state.pendingApprovals.find((r) => r.taskId === 'morning_brush' && r.status === 'pending');
  await op(() => store.approveParentRequest(brush.id));
  const tokensBefore4 = (await wallet()).balances.HABIT_TOKENS;
  messages.length = 0;
  await op(() => store.toggleTaskForest('morning_brush'));
  assert.equal((await wallet()).balances.HABIT_TOKENS, tokensBefore4, 'a second morning brush pays nothing');
  assert.ok(messages.some((m) => m.startsWith('Already Done Today')), 'the kid is told it is done for today');
  console.log('  ✅ habits and the morning brush stay once a day');

  // Toothbrush battle (the brush timer): the evening brush pays its Tokens and goes to
  // the parent for its points, like the app did before the switch.
  {
    const col = store.getBossColosseumState();
    col.hasAwardedVictory = false; col.victoryReward = null;
    store.state.activeWaypointChoreKey = 'brush_teeth_pm';
    const w0 = (await wallet()).balances;
    const calls0 = results.length;
    await op(() => store.completeToothbrushBattle('sugar_bandit', 120, 85, {}));
    console.log('    battle calls:', JSON.stringify(results.slice(calls0).map((r) => ({ a: r.payload.action, t: r.payload.args?.activityType, ok: r.ok, err: r.err?.message, done: r.res?.alreadyDone }))));
    assert.deepEqual(failures(), [], 'battle accepted');
    const w1 = (await wallet()).balances;
    assert.ok(w1.HABIT_TOKENS > w0.HABIT_TOKENS, 'the battle pays Tokens');
    const req = store.state.pendingApprovals.find((r) => r.kidId === 'hero_k' && r.status === 'pending' && /brush/i.test(String(r.taskId)));
    assert.ok(req, 'the evening brush goes to the parent');
    assert.equal(store.state.pendingApprovals.filter((r) => r.kidId === 'hero_k' && r.status === 'pending' && /brush/i.test(String(r.taskId))).length, 1, 'the brush shows once in the parent\'s approvals');
    assert.equal(req.taskId, 'bedtime_brush', 'as the evening brush');
    await op(() => store.approveParentRequest(req.id));
    assert.deepEqual(failures(), [], 'brush approval accepted');
    assert.equal((await wallet()).balances.GOLD_POINTS, w1.GOLD_POINTS + 15, 'approving pays the brush points');
    // A second evening battle today pays nothing.
    const col2 = store.getBossColosseumState();
    col2.hasAwardedVictory = false; col2.victoryReward = null;
    store.state.activeWaypointChoreKey = 'brush_teeth_pm';
    const w2 = (await wallet()).balances;
    await op(() => store.completeToothbrushBattle('sugar_bandit', 120, 85, {}));
    assert.deepEqual(failures(), [], 'a repeat battle is not an error');
    assert.equal((await wallet()).balances.HABIT_TOKENS, w2.HABIT_TOKENS, 'a second evening brush pays nothing');
    console.log('  ✅ the brush battle pays Tokens, sends its points to the parent, and stays once per evening');
  }

  // Rewards shop: a sticker
  const before = (await wallet()).balances.HABIT_TOKENS;
  messages.length = 0;
  const res = await op(() => store.buyDigitalGear('starlight_dino'));
  console.log('    buy result:', JSON.stringify(res && { success: res.success, reason: res.reason }), 'messages:', messages, 'failures:', failures());
  assert.deepEqual(failures(), [], 'sticker purchase accepted by the server');
  assert.equal((await wallet()).balances.HABIT_TOKENS, before - 40, 'the sticker costs 40 Tokens');
  const inv = (await hRef.collection('inventory').get()).docs.map((d) => d.data());
  assert.ok(inv.some((i) => i.itemId === 'starlight_dino' && i.ownerId === 'hero_k'), 'the sticker is in the kid\'s inventory');
  assert.ok(store.state.selectedHero.inventory.includes('starlight_dino'), 'the kid sees the sticker as owned');
  console.log('  ✅ a rewards-shop sticker charges 40 Tokens and lands in the kid\'s inventory');

  // Tapping it again only equips it: no second purchase.
  const callsBefore = results.length;
  await op(() => store.buyDigitalGear('starlight_dino'));
  assert.equal(results.slice(callsBefore).filter((r) => r.payload.action === 'purchase').length, 0, 'no purchase for an owned item');
  assert.equal((await wallet()).balances.HABIT_TOKENS, before - 40, 'not charged twice');
  console.log('  ✅ tapping an owned item equips it without buying it again');

  // A purchase the server refuses is put back: not owned, not equipped.
  const realCallable = results; // keep the log
  ledgerClient.setCallableForTest(async (payload) => {
    const err = new Error('Not enough Tokens'); err.code = 'failed-precondition';
    results.push({ payload, ok: false, err, expected: true });
    throw err;
  });
  const hero = store.state.selectedHero;
  const equippedBefore = hero.equippedPetGear;
  await op(() => store.buyDigitalGear('cosmic_rocket'));
  assert.equal(store.state.selectedHero.inventory.includes('cosmic_rocket'), false, 'refused item is not owned');
  assert.equal(store.state.selectedHero.equippedPetGear, equippedBefore, 'refused item is not equipped');
  assert.equal((await wallet()).balances.HABIT_TOKENS, before - 40, 'nothing charged');
  void realCallable;
  console.log('  ✅ a refused purchase is put back: not owned and not equipped');

  await db.recursiveDelete(hRef);
  console.log('🎉 Ledger practice-run flows passed.');
}

run().then(() => process.exit(0)).catch((err) => {
  console.error('❌ Ledger practice-run flows failed:', err);
  process.exit(1);
});
