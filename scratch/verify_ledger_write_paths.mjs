/**
 * scratch/verify_ledger_write_paths.mjs
 *
 * Phase 3 Integration Tests:
 * 1. Persistent localStorage outbox (ledger_outbox_v1): FIFO retry on reconnect + 24h expiry.
 * 2. joinHouseholdOnStart runs in legacy mode too (S1).
 * 3. Every Section 3.13 store mutation routes through ledgerClient.run() in authoritative mode
 *    with deterministic IDs and zero local balance mutation.
 * 4. Per-kid Hero HQ: kid A places furniture; kid B's HQ is unchanged and kid B cannot equip kid A's paid item.
 * 5. Authoritative localStorage serialization & buildCloudStateSnapshot strip PIN and all ledger-owned keys.
 * 6. Legacy mode continues working unchanged.
 */

import './setup_mock_env.js';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { walletService } from '../src/services/walletService.js';
import { ledgerClient, OUTBOX_STORAGE_KEY, OUTBOX_MAX_AGE_MS } from '../src/services/ledgerClient.js';
import { buildCloudStateSnapshot, AUTHORITATIVE_FORBIDDEN_KEYS } from '../src/services/firestoreSyncService.js';
import { store } from '../src/state/store.js';

console.log('🧪 Running Phase 3 Ledger Write Paths & Outbox Tests...');

// Reset clean state
walletService._resetForTest();
ledgerClient._resetForTest();

const calls = [];
ledgerClient.setActiveHouseholdCode('TESTFAM');
ledgerClient.setCallableForTest(async (payload) => {
  calls.push(payload);
  return { ok: true, action: payload.action };
});

// 1. S1: joinHouseholdOnStart runs in legacy mode too (without inviteToken for already-enrolled devices)
walletService.setLedgerMode('legacy');
await ledgerClient.joinHouseholdOnStart('TESTFAM', 'dev_ipad_1', 'Apple iPad');
assert.equal(calls.length, 1);
assert.equal(calls[0].action, 'joinHousehold');
assert.equal(calls[0].args.deviceId, 'dev_ipad_1');
assert.equal('inviteToken' in calls[0].args, false, 'startup join omits inviteToken');

// 1b. Pairing helpers pass inviteToken and dispatch createInviteToken / revokeInviteTokens
await ledgerClient.joinHouseholdWithInvite('TESTFAM', 'tok_secret_123', 'dev_new_1', 'New Tablet');
assert.equal(calls[1].action, 'joinHousehold');
assert.equal(calls[1].args.inviteToken, 'tok_secret_123');
await ledgerClient.createInviteToken('TESTFAM');
assert.equal(calls[2].action, 'createInviteToken');
await ledgerClient.revokeInviteTokens('TESTFAM');
assert.equal(calls[3].action, 'revokeInviteTokens');
console.log('  ✅ joinHouseholdOnStart & invite token client helpers verified (S1)');

// 2. Persistent outbox FIFO retry & 24h expiry
calls.length = 0;
let failNetwork = true;
ledgerClient.setCallableForTest(async (payload) => {
  if (failNetwork) {
    const err = new Error('network unavailable');
    err.code = 'unavailable';
    throw err;
  }
  calls.push(payload);
  return { ok: true };
});

const q1 = await ledgerClient.run('recordActivity', { heroId: 'hero_a', activityType: 'habit', activityId: 'act_1' }, { idemId: 'act_1' });
const q2 = await ledgerClient.run('purchase', { heroId: 'hero_a', kind: 'pet', itemId: 'pet_2', clientUuid: 'buy_2' }, { idemId: 'buy_2' });
assert.equal(q1.queued, true);
assert.equal(q2.queued, true);
assert.equal(ledgerClient.readOutbox().length, 2);
assert.ok(localStorage.getItem(OUTBOX_STORAGE_KEY), 'outbox persisted in localStorage');

// Inject an expired (>24h) entry at the front
const expiredEntries = [];
ledgerClient.onOutboxExpired((entry) => expiredEntries.push(entry));
const raw = JSON.parse(localStorage.getItem(OUTBOX_STORAGE_KEY));
raw.unshift({ action: 'recordActivity', code: 'TESTFAM', args: { activityId: 'old_act' }, idemId: 'old_act', firstAttemptAt: Date.now() - OUTBOX_MAX_AGE_MS - 1000 });
localStorage.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(raw));

failNetwork = false;
const flushRes = await ledgerClient.flushOutbox();
assert.equal(flushRes.expired, 1);
assert.equal(flushRes.flushed, 2);
assert.equal(flushRes.remaining, 0);
assert.equal(expiredEntries.length, 1);
assert.equal(calls[0].args.activityId, 'act_1', 'FIFO order preserved');
assert.equal(calls[1].args.clientUuid, 'buy_2', 'FIFO order preserved');
console.log('  ✅ Persistent localStorage outbox FIFO retry & 24h expiry verified');

// 3. Authoritative mode: Section 3.13 store mutations route through ledgerClient.run with zero local mutation
calls.length = 0;
walletService.setLedgerMode('authoritative');
walletService._injectSnapshotForTest({
  wallets: {
    hero_a: { version: 5, balances: { HABIT_TOKENS: 500, GOLD_POINTS: 100, HERO_XP: 50 }, petSparks: { '1': 40 }, petXp: { '1': 80 } },
    hero_b: { version: 2, balances: { HABIT_TOKENS: 10, GOLD_POINTS: 0, HERO_XP: 0 } }
  },
  heroes: [
    { id: 'hero_a', name: 'Hero A', activePetId: '1', hq: { activeTheme: 'dino_treehouse', placedFurniture: {} } },
    { id: 'hero_b', name: 'Hero B', activePetId: '2', hq: { activeTheme: 'hero_loft', placedFurniture: {} } }
  ],
  approvals: [
    { id: 'appr_task_1', heroId: 'hero_a', status: 'pending', type: 'task_point_approval', lockKey: 'habit:brush_teeth' },
    { id: 'appr_reward_1', heroId: 'hero_a', status: 'pending', type: 'reward_redemption', holdId: 'hold_1' }
  ],
  inventory: [
    { heroId: 'hero_a', ownerId: 'hero_a', itemId: 'gift_del_1', kind: 'studio_item', qty: 1 },
    { heroId: 'hero_a', itemId: 'galaxy_bed', kind: 'hq_furniture', quantity: 1 }
  ],
  fromCache: false
});

const heroA = store.state.heroes[0];
heroA.id = 'hero_a';
heroA.coins = 500;
heroA.points = 100;
heroA.xp = 50;
heroA.activePetId = '1';
store.state.selectedHero = heroA;

// A reward a parent adds reaches the server's price list, or a kid could never ask for it.
{
  const rewardsBefore = store.state.realLifeRewards;
  store.state.realLifeRewards = [...rewardsBefore];
  store.addNewRealLifeReward({ title: 'Movie night', costPoints: 30, heroIds: ['hero_a'] });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const { id } = store.state.realLifeRewards.at(-1);
  await store.updateRealLifeRewardPrice(id, 45);
  const [added, repriced] = calls.filter((c) => c.action === 'upsertCatalog').map((c) => c.args);
  assert.deepEqual(
    [added.kind, added.itemId, added.title, added.costPoints, added.active, added.announce],
    ['reward', id, 'Movie night', 30, true, true]
  );
  assert.deepEqual([repriced.itemId, repriced.title, repriced.costPoints, repriced.announce], [id, 'Movie night', 45, undefined]);
  store.state.realLifeRewards = rewardsBefore;
  calls.length = 0;
}

// Gear the Shop also sells is bought as the Shop's item, so the server charges the Shop's price.
{
  const gearBefore = store.state.digitalGear;
  store.state.digitalGear = [{ id: 'crown_golden_horn', name: 'Golden Horn Crown', category: 'Pet Gear', costCoins: 240 }];
  const coinsBefore = heroA.coins;
  heroA.coins = 1000;
  await store.buyAndEquipGear('1', 'masks', { id: 'crown_golden_horn', name: 'Golden Horn Crown', level: 3 });
  const buys = calls.filter((c) => c.action === 'purchase').map((c) => [c.args.kind, c.args.itemId]);
  assert.deepEqual(buys, [['digital_gear', 'crown_golden_horn']]);
  heroA.coins = coinsBefore;
  store.state.digitalGear = gearBefore;
  calls.length = 0;
}

const snapBefore = { coins: heroA.coins, points: heroA.points, xp: heroA.xp };

await store.toggleHabitIsland('brush_teeth');
await store.toggleTaskForest('clean_room');
await store.completeToothbrushBattle('sugar_bandit');
await store.completeAiQuest('q_1');
await store.completeAdventureGame('math_1');
await store.completeMovementRoutine('stretch_1');
await store.unlockParentWorldChest('chest_1');
await store.completeWaypointChore('wp_1');
await store.completePajamasTidyStep();
await store.completeBedtimeStory({ id: 'story_1', title: 'Dino Dream' });
await store.completePetBathReward('1');
await store.recordArcadeResult('dino_run', 120);
await store.discoverWorldSecret('shrine_1');
await store.interactWithCustomLandmark('lm_1');
await store.recordToyBoxInteraction('ball');
await store.awardDancePartyRewards(25, 'memory_match');
await store.awardWorldMapRewards(25, 20, 'world_quiz_1');
await store.addPetSparks('1', 15);
await store.addEvolutionSparks('1', 10);
await store.addPetTrainingXp('1', 25);
await store.addPetCareXp('1', 15);
await store.approveParentRequest('appr_task_1');
await store.rejectParentRequest('appr_task_1');
await store.approveParentRequest('appr_reward_1');
await store.rejectParentRequest('appr_reward_1');
await store.buyPet('2');
await store.buyHabitatSlot();
await store.buyProfileTheme('theme_space');
await store.buyDigitalGear('gear_cape_1');
await store.buyAndEquipGear('1', 'masks', { id: 'mask_1' });
await store.buyTreatPack('apple_pack');
await store.startPetExpedition('1', 'fern_woods');
await store.feedAllPetsPicnic();
await store.feedSinglePet('1');
await store.choosePet('1', 'starter');
await store.adoptPetIntoSlot('2');
// A parent's custom pet arrives as an egg, and the kid hatches that egg.
await store.addCustomAIPet({ id: 'cp_1', name: 'Comet Pup', targetChildProfile: 'hero_a' }, 'egg');
await store.hatchMagicEgg(store.getPetSanctuaryState().unhatchedEggs.find((e) => e.petId === 'cp_1').id);
// Taking back a gift that nobody unwrapped yet.
store.state.pendingGiftCrates = [{ id: 'crate_del', item: { id: 'gift_del_1' }, category: 'toy', targetChildProfile: 'hero_a', openedByHeroIds: [] }];
await store.deleteCustomAIToy('gift_del_1');
await store.deleteCustomAIFurniture('furn_del_1');
await store.deleteCustomAIFood('food_del_1');
await store.feedPetConsumableSnack('snack_1');
await store.feedPetTreat('1', 'crunchy_apple');
// A real reward the kid can afford (the app's own code refuses unknown rewards).
await store.redeemRealLifeReward('screen_time_30');
await store.grantStudioItemToHero({ id: 'stud_1' }, 'furniture', 'hero_a');
await store.addHero({ id: 'hero_new', name: 'New Kid', coins: 10 });
await store.deleteHero('hero_new');
await ledgerClient.whenIdleForTest();

// Verify ZERO direct local balance mutation happened on heroA
assert.equal(heroA.coins, snapBefore.coins, 'hero.coins must not mutate locally in authoritative mode');
assert.equal(heroA.points, snapBefore.points, 'hero.points must not mutate locally in authoritative mode');
assert.equal(heroA.xp, snapBefore.xp, 'hero.xp must not mutate locally in authoritative mode');

const calledActions = new Set(calls.map((c) => c.action));
// Every action the bridge sends must exist on the server (functions-ledger/src/handler.ts).
const serverSrc = fs.readFileSync(new URL('../functions-ledger/src/handler.ts', import.meta.url), 'utf8');
const SERVER_ACTIONS = new Set([...serverSrc.matchAll(/action === "([a-zA-Z]+)"/g)].map((m) => m[1]));
for (const a of calledActions) {
  assert.ok(SERVER_ACTIONS.has(a), `Bridge sent "${a}", which the ledger server does not handle`);
}
for (const expected of [
  'recordActivity', 'approveTaskPoints', 'rejectTask',
  'approveReward', 'rejectReward', 'purchase',
  'requestReward', 'grantItem', 'revokeItem',
  'consume', 'openWallet', 'closeWallet'
]) {
  assert.ok(calledActions.has(expected), `Expected ledger action "${expected}" to be invoked`);
}

// Verify specific grantItem reasons from Section 3.13
const grantReasons = new Set(calls.filter((c) => c.action === 'grantItem').map((c) => c.args.reason));
for (const r of ['starter_pet', 'adopt', 'egg_hatch', 'parent_pet', 'parent_gift']) {
  assert.ok(grantReasons.has(r), `Expected grantItem reason "${r}"`);
}
// The Mint Knight Battle Crest is a 90-Token shop item, not a free battle prize.
assert.equal(calls.some((c) => c.action === 'grantItem' && c.args.itemId === 'mint_knight_badge'), false,
  'toothbrush battles do not hand out the paid crest');
console.log(`  ✅ All Section 3.13 authoritative write paths invoked (${calls.length} ledger calls, 0 local mutations)`);

// 4. Per-kid Hero HQ isolation
assert.equal(store.isHQFurnitureOwnedByHero('hero_a', 'galaxy_bed'), true);
assert.equal(store.isHQFurnitureOwnedByHero('hero_b', 'galaxy_bed'), false);
store.state.selectedHero = { id: 'hero_b', name: 'Hero B' };
const equipDenied = store.equipHQFurniture('bed', 'galaxy_bed');
// The app's own code refuses (it returns false, as in legacy mode).
assert.ok(equipDenied === false || equipDenied?.success === false, 'kid B cannot equip kid A paid furniture');
assert.equal(store.getHeroHQ('hero_b').activeTheme, 'hero_loft');
assert.equal(store.getHeroHQ('hero_a').activeTheme, 'dino_treehouse');
console.log('  ✅ Per-kid Hero HQ isolation enforced (kid B cannot equip kid A paid item)');

// 5. Authoritative localStorage & cloud snapshot strip PIN and ledger-owned keys
store.state.parentSettings.pin = '9999';
const persisted = JSON.parse(store._serializeStateForLocalStorage(store.state));
assert.equal('pin' in (persisted.parentSettings || {}), false, 'plain-text PIN stripped from localStorage');
assert.equal('pendingApprovals' in persisted, false, 'pendingApprovals stripped from localStorage');
assert.equal('inventory' in persisted, false, 'inventory stripped from localStorage');
assert.equal('heroHQ' in persisted, false, 'heroHQ stripped from localStorage');
assert.equal('coins' in (persisted.heroes?.[0] || {}), false, 'hero.coins stripped from localStorage');

const cloudSnap = buildCloudStateSnapshot(store.state, { authoritative: true });
assert.equal('pin' in (cloudSnap.parentSettings || {}), false, 'plain-text PIN stripped from cloud snapshot');
for (const k of AUTHORITATIVE_FORBIDDEN_KEYS) {
  assert.equal(k in cloudSnap, false, `forbidden key ${k} stripped from authoritative cloud snapshot`);
}
console.log('  ✅ Authoritative localStorage & cloud snapshot strip PIN and ledger-owned keys');

// 6. Legacy mode pin check still works; authoritative mode local verifyParentPin returns false
assert.equal(store.verifyParentPin('9999'), false, 'local PIN compare disabled in authoritative mode');
walletService.setLedgerMode('legacy');
assert.equal(store.verifyParentPin('9999'), true, 'legacy PIN compare works in legacy mode');
console.log('  ✅ Legacy/authoritative PIN verification guard verified');

// 7. Server bugs ('internal') are shown, not queued; refusals reach one error handler
const errors = [];
ledgerClient.onRunError((e) => errors.push(e));
ledgerClient.setCallableForTest(async () => {
  const err = new Error('boom');
  err.code = 'functions/internal';
  throw err;
});
const outboxBefore = ledgerClient.readOutbox().length;
await assert.rejects(ledgerClient.run('recordActivity', { heroId: 'hero_a', activityType: 'habit', activityId: 'x' }, { idemId: 'int_1' }));
assert.equal(ledgerClient.readOutbox().length, outboxBefore, 'internal errors are not queued for 24h of silent retries');
assert.equal(errors.length, 1);
assert.equal(errors[0].action, 'recordActivity');
console.log('  ✅ server errors are reported once and not queued');

// 8. While migrating, nothing that moves balances is sent, and the kid sees a message
const shown = [];
const realShow = store.showNotice;
store.showNotice = (opts) => { shown.push(opts || {}); };
const migratingCalls = [];
ledgerClient.setCallableForTest(async (payload) => { migratingCalls.push(payload); return { ok: true }; });
walletService.setLedgerMode('migrating');
const res = await store.buyPet('2');
assert.equal(res?.error, 'ledger_migrating');
assert.equal(migratingCalls.length, 0, 'no ledger call while migrating');
assert.ok(shown.some((m) => /updated/i.test(m.message || '')), 'kid sees a "being updated" message');
store.showNotice = realShow;
console.log('  ✅ migrating mode blocks balance changes with a message');

// 9. Authoritative pet catalog prices govern store.getPetPrice, buyPet checks, and optimistic deltas
{
  walletService._resetForTest();
  ledgerClient._resetForTest();
  ledgerClient.setActiveHouseholdCode('TESTFAM');
  walletService.setLedgerMode('authoritative');
  walletService._injectSnapshotForTest({
    wallets: {
      hero_a: { version: 10, balances: { HABIT_TOKENS: 100, GOLD_POINTS: 0, HERO_XP: 0 } }
    },
    heroes: [
      { id: 'hero_a', name: 'Hero A', activePetId: '1', unlockedPetIds: ['1'] }
    ],
    catalog: [
      { docId: 'pet:3', kind: 'pet', itemId: '3', costCoins: 80, active: true },
      { docId: 'pet:4', kind: 'pet', itemId: '4', costCoins: 250, active: true },
      { docId: 'pet:5', kind: 'pet', itemId: '5', costCoins: 60, active: false }
    ],
    fromCache: false
  });

  const testHero = store.state.heroes.find((h) => h.id === 'hero_a') || store.state.heroes[0];
  testHero.id = 'hero_a';
  testHero.coins = 100;
  testHero.unlockedPetIds = ['1'];
  store.state.selectedHero = testHero;

  assert.equal(store.getPetPrice('3'), 80, 'lowered catalog price used');
  assert.equal(store.getPetPrice('4'), 250, 'raised catalog price used');
  assert.equal(store.getPetPrice('5'), 150, 'inactive catalog doc falls back to 150');
  assert.equal(store.getPetPrice('6'), 150, 'missing catalog doc falls back to 150');

  // Lowered price (80): child with 100 coins can buy pet 3 and gets -80 optimistic debit
  const petCalls = [];
  let inFlightBalance = null;
  ledgerClient.setCallableForTest(async (payload) => {
    petCalls.push(payload);
    inFlightBalance = walletService.balanceOf('hero_a', 'HABIT_TOKENS');
    return { ok: true, action: payload.action };
  });

  await store.buyPet('3');
  await ledgerClient.whenIdleForTest();
  assert.equal(petCalls.length, 1, 'lowered pet price purchase sent to ledger');
  assert.equal(petCalls[0].action, 'purchase');
  assert.equal(petCalls[0].args.kind, 'pet');
  assert.equal(petCalls[0].args.itemId, '3');
  assert.equal(inFlightBalance, 20, 'optimistic delta deducted lowered price (100 - 80 = 20)');

  // Raised price (250): child with 200 coins (> 150 default, < 250 raised) is blocked with notice
  walletService._injectSnapshotForTest({
    wallets: {
      hero_a: { version: 11, balances: { HABIT_TOKENS: 200, GOLD_POINTS: 0, HERO_XP: 0 } }
    },
    fromCache: false
  });
  testHero.coins = 200;
  petCalls.length = 0;
  const notices = [];
  const origShowNotice = store.showNotice;
  store.showNotice = (opts) => { notices.push(opts || {}); };
  const blockedRes = await store.buyPet('4');
  await ledgerClient.whenIdleForTest();
  store.showNotice = origShowNotice;
  assert.equal(blockedRes, false, 'raised pet price blocks purchase when coins < 250');
  assert.equal(petCalls.length, 0, 'blocked raised-price purchase sends no ledger call');
  assert.ok(notices.some((n) => String(n.message || '').includes('250')), 'notice quotes raised price 250');

  // Raised price (250): child with 300 coins succeeds with -250 optimistic debit
  walletService._injectSnapshotForTest({
    wallets: {
      hero_a: { version: 12, balances: { HABIT_TOKENS: 300, GOLD_POINTS: 0, HERO_XP: 0 } }
    },
    fromCache: false
  });
  testHero.coins = 300;
  inFlightBalance = null;
  await store.buyPet('4');
  await ledgerClient.whenIdleForTest();
  assert.equal(petCalls.length, 1, 'raised pet price purchase sent when affordable');
  assert.equal(petCalls[0].args.itemId, '4');
  assert.equal(inFlightBalance, 50, 'optimistic delta deducted raised price (300 - 250 = 50)');

  // Legacy mode falls back to 150
  walletService.setLedgerMode('legacy');
  assert.equal(store.getPetPrice('3'), 150, 'legacy mode falls back to 150');
  assert.equal(store.getPetPrice('4'), 150, 'legacy mode falls back to 150');
}
console.log('  ✅ Authoritative pet catalog prices, buyPet checks, and optimistic deltas verified');

ledgerClient.onRunError(null);
walletService._resetForTest();
ledgerClient._resetForTest();
console.log('✅ All Phase 3 ledger write path tests passed!');
process.exit(0);
