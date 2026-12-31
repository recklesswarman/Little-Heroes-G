/**
 * scratch/verify_ledger_seed.mjs
 *
 * Emulator checks for scripts/ledger/seed_ledger.mjs: the seeded reward_rules,
 * catalog and ledger_config let every earn and purchase the app makes succeed
 * at today's amounts, per-item rules win over the activity type's rule, a
 * rerun keeps what a parent turned off, and a dry run writes nothing.
 *
 * Run inside `firebase emulators:exec --only firestore`.
 */
import './_require_firestore_emulator.mjs'; // must stay first: refuses to run outside the emulator
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildLedgerSeed, seedHousehold, waypointRewards } from '../scripts/ledger/seed_ledger.mjs';
import { PATH_OF_VALOR_WAYPOINTS } from '../src/data/worldMapData.js';

const ledgerRequire = createRequire(new URL('../functions-ledger/package.json', import.meta.url));
const { initializeApp } = ledgerRequire('firebase-admin/app');
const { getFirestore } = ledgerRequire('firebase-admin/firestore');
const { dispatchLedgerAction } = ledgerRequire('./lib/handler.js');

const PROJECT_ID = 'little-heroes-quest-8842';
const CODE = 'SEEDTEST1';
const NOW = Date.parse('2026-11-29T15:00:00.000Z');
const TABLET = { uid: 'anon_tablet', email: null, emailVerified: false, signInProvider: 'anonymous' };
const PARENT = { uid: 'google_parent', email: 'parent@example.com', emailVerified: true, signInProvider: 'google.com' };

const LEGACY_STATE = {
  parentSettings: { timeZone: 'America/Chicago' },
  habitIslands: [{ id: 'drink_water', title: 'Water', coins: 12, xp: 22, points: 4, sparks: 6 }],
  taskForest: [{ id: 'clean_room', title: 'Clean Room', coins: 40, xp: 30, points: 0 }, { id: 'homework', coins: 50, points: 30, xp: 20 }],
  realLifeRewards: [
    { id: 'screen_time_30', title: '30 Mins Screen Time', costPoints: 50 },
    { id: 'late_bedtime', title: 'Late Bedtime', costPoints: 60, heroIds: [' hero_a ', 'hero_a', ''] }
  ],
  parentCustomFurniture: [{ id: 'custom_rocket_lamp', name: 'Rocket Lamp', costCoins: 70 }],
  worldAdventureMap: { parentHiddenChests: [{ id: 'chest_x', rewardCoins: 40, rewardSparks: 20 }] }
};

async function run() {
  console.log('🧪 Running ledger seed suite...');

  // --- Pure checks ---
  const plan = buildLedgerSeed({ stateSnapshot: LEGACY_STATE });
  const rule = (id) => plan.rewardRules.find((r) => r.ruleId === id);
  const item = (id) => plan.catalog.find((c) => c.docId === id);
  assert.equal(plan.timeZone, 'America/Chicago');
  assert.deepEqual(
    { t: rule('habit:drink_water').tokens, x: rule('habit:drink_water').xp, p: rule('habit:drink_water').points, s: rule('habit:drink_water').sparks },
    { t: 12, x: 22, p: 4, s: 6 }, 'habit rule uses the parent\'s own amounts'
  );
  assert.equal(rule('habit:drink_water').approvalGated, true, 'gold points wait for a parent');
  assert.equal(rule('task:clean_room').approvalGated, true, 'every chore goes to a parent (one waiting at a time), even one with no points');
  assert.ok(rule('toothbrush_battle:sugar_bandit'), 'per-boss rule');
  assert.ok(rule('toothbrush_battle'), 'generic fallback rule');
  assert.ok(rule('world_chest:chest_x'), 'household chest rule');
  assert.ok(rule('expedition:expedition_fern_woods'), 'expedition biome rule matches the app activity id');
  const homeworkWp = PATH_OF_VALOR_WAYPOINTS.find((w) => w.id === 'wp_homework');
  assert.deepEqual(waypointRewards(homeworkWp, LEGACY_STATE.taskForest).points, 30, 'waypoint follows the parent\'s custom chore points');
  assert.equal(item('pet:1').costCoins, 150);
  assert.ok(item('pet:1').grantReasons.includes('starter_pet'), 'starter pets can still be granted');
  assert.equal(item('habitat_slot:habitat_slot').costCoins, 250);
  assert.equal(item('hq_furniture:custom_rocket_lamp').costCoins, 70);
  assert.equal(item('reward:screen_time_30').costPoints, 50);
  assert.equal(item('reward:screen_time_30').heroIds, undefined, 'unrestricted seeded reward omits heroIds');
  assert.deepEqual(item('reward:late_bedtime').heroIds, ['hero_a'], 'targeted seeded reward copies normalized heroIds');
  assert.equal(item('fee:expedition_snack').costCoins, 5, 'expeditions are free; a packed snack costs 5');
  console.log(`  ✅ plan: ${plan.rewardRules.length} rules, ${plan.catalog.length} catalog items`);

  // --- Emulator ---
  const db = getFirestore(initializeApp({ projectId: PROJECT_ID }, 'seed-admin'));
  const hRef = db.collection('households').doc(CODE);
  const call = (auth, action, args = {}, nowMs = NOW) => dispatchLedgerAction(db, auth, { action, code: CODE, args }, { nowMs });

  await call(PARENT, 'createHousehold', {
    name: 'Seed Family', timeZone: 'America/New_York',
    firstHero: { id: 'hero_a', name: 'Hero A', coins: 1000, points: 200, level: 1 }
  });
  await hRef.update({ stateSnapshot: LEGACY_STATE });
  const { inviteToken: tabletInvite } = await call(PARENT, 'createInviteToken', {});
  await call(TABLET, 'joinHousehold', { deviceId: 'tablet_1', deviceLabel: 'Family Tablet', inviteToken: tabletInvite });

  const rulesNow = async () => (await hRef.collection('reward_rules').get()).docs.map((d) => d.data());
  const firstRules = await rulesNow();
  const dry = await seedHousehold(db, CODE, { nowMs: NOW });
  assert.equal(dry.apply, false);
  assert.deepEqual(await rulesNow(), firstRules, 'dry run writes nothing');

  const applied = await seedHousehold(db, CODE, { apply: true, nowMs: NOW });
  assert.equal(applied.applied, true);
  assert.equal((await hRef.collection('reward_rules').get()).size, plan.rewardRules.length);
  assert.equal((await hRef.collection('ledger_config').doc('household').get()).data().timeZone, 'America/Chicago');
  console.log('  ✅ dry run writes nothing; apply writes rules, catalog and time zone');

  await hRef.update({ ledgerMode: 'authoritative' });
  const wallet = async () => (await hRef.collection('wallets').doc('hero_a').get()).data();
  const before = (await wallet()).balances;

  await call(TABLET, 'recordActivity', { heroId: 'hero_a', activityType: 'habit', activityId: 'drink_water', petId: '1' });
  let w = await wallet();
  assert.equal(w.balances.HABIT_TOKENS, before.HABIT_TOKENS + 12, 'habit pays the parent\'s amount');

  // Tokens earned, minus the 50-token bonus for each level crossed.
  const earned = async (args) => {
    const b = await wallet();
    await call(TABLET, 'recordActivity', { heroId: 'hero_a', petId: '1', ...args });
    const a = await wallet();
    return (a.balances.HABIT_TOKENS - b.balances.HABIT_TOKENS) - 50 * (a.heroLevel - b.heroLevel);
  };
  assert.equal(await earned({ activityType: 'toothbrush_battle', activityId: 'sugar_bandit', cycleId: 'tb_1', taskId: 'morning_brush' }),
    rule('toothbrush_battle:sugar_bandit').tokens, 'boss rule pays the boss amount');
  const bossTwo = plan.rewardRules.find((r) => r.activityType === 'toothbrush_battle' && r.activityId && r.tokens !== rule('toothbrush_battle').tokens);
  if (bossTwo) {
    assert.equal(await earned({ activityType: 'toothbrush_battle', activityId: bossTwo.activityId, cycleId: 'tb_3', taskId: 'bedtime_brush' }), bossTwo.tokens, 'each boss pays its own amount');
  }
  // Two brushes a day (morning and evening): a third battle that day pays nothing.
  if (bossTwo) {
    assert.equal(await earned({ activityType: 'toothbrush_battle', activityId: 'unknown_boss', cycleId: 'tb_2', taskId: 'bedtime_brush' }), 0, 'only one evening brush a day');
    assert.equal(await earned({ activityType: 'toothbrush_battle', activityId: 'unknown_boss', cycleId: 'tb_2', taskId: 'morning_brush' }), 0, 'only one morning brush a day');
  }
  // Each battle sends its points to a parent.
  const brushReqs = (await hRef.collection('approval_requests').where('heroId', '==', 'hero_a').get()).docs.map((d) => d.data()).filter((r) => /brush/.test(r.taskId));
  assert.deepEqual(brushReqs.map((r) => r.taskId).sort(), bossTwo ? ['bedtime_brush', 'morning_brush'] : ['morning_brush'], 'each brush goes to a parent once');
  assert.ok(brushReqs.every((r) => r.amount === rule('toothbrush_battle').points && r.amount > 0), 'with the brush points');
  // The parent approves them, so the next day's brushes are open again.
  await hRef.collection('parent_sessions').doc(PARENT.uid).set({ expiresAt: NOW + 10 * 24 * 60 * 60 * 1000 });
  const ptsBefore = (await wallet()).balances.GOLD_POINTS;
  for (const r of brushReqs) await call(PARENT, 'approveTaskPoints', { requestId: r.requestId });
  assert.equal((await wallet()).balances.GOLD_POINTS, ptsBefore + brushReqs.reduce((a, r) => a + r.amount, 0), 'approving pays the brush points');
  const DAY = 24 * 60 * 60 * 1000;
  const bBefore = await wallet();
  await call(TABLET, 'recordActivity', { heroId: 'hero_a', petId: '1', activityType: 'toothbrush_battle', activityId: 'unknown_boss', cycleId: 'tb_2' }, NOW + DAY);
  const bAfter = await wallet();
  assert.equal((bAfter.balances.HABIT_TOKENS - bBefore.balances.HABIT_TOKENS) - 50 * (bAfter.heroLevel - bBefore.heroLevel),
    rule('toothbrush_battle').tokens, 'unknown item falls back to the activity type rule');

  for (const [type, id] of [['ai_quest', 'q1'], ['movement_routine', 'morning_wake_up'], ['pet_care', '1'], ['pet_training', '1'], ['toy_box', 'tree_apple_1'], ['expedition', 'expedition_fern_woods'], ['bedtime_story', 'story_1'], ['arcade', 'snake']]) {
    await call(TABLET, 'recordActivity', { heroId: 'hero_a', activityType: type, activityId: id, cycleId: `c_${type}`, petId: '1' });
  }
  console.log('  ✅ habit, boss (item and fallback) and every other app activity earn');

  const c0 = (await wallet()).balances.HABIT_TOKENS;
  await call(TABLET, 'purchase', { heroId: 'hero_a', kind: 'pet', itemId: '2', clientUuid: 'buy_pet_2' });
  assert.equal(c0 - (await wallet()).balances.HABIT_TOKENS, 150, 'pet costs 150 like the app');
  await call(TABLET, 'purchase', { heroId: 'hero_a', kind: 'habitat_slot', itemId: 'habitat_slot', clientUuid: 'buy_slot' });
  await call(TABLET, 'purchase', { heroId: 'hero_a', kind: 'fee', itemId: 'picnic', clientUuid: 'picnic_1' });
  await call(TABLET, 'purchase', { heroId: 'hero_a', kind: 'fee', itemId: 'expedition_snack', petId: '1', clientUuid: 'exp_fee_1' });
  await call(TABLET, 'grantItem', { heroId: 'hero_a', kind: 'badge', itemId: 'enamel_guardian', reason: 'battle_badge', uniqueSuffix: 'b1' });
  await assert.rejects(call(TABLET, 'grantItem', { heroId: 'hero_a', kind: 'badge', itemId: 'mint_knight_badge', reason: 'battle_badge', uniqueSuffix: 'b2' }), /paid/, 'the 90-Token crest is not a free battle prize');
  await call(TABLET, 'requestReward', { heroId: 'hero_a', rewardId: 'screen_time_30', requestId: 'rw_1' });
  console.log('  ✅ pet, habitat slot, fees, badge and reward requests work at app prices');

  // A parent turns something off; a rerun keeps it off.
  await hRef.collection('catalog').doc('pet:3').update({ active: false });
  const rerun = await seedHousehold(db, CODE, { apply: true, nowMs: NOW + 1000 });
  assert.equal(rerun.keptOff >= 1, true);
  assert.equal((await hRef.collection('catalog').doc('pet:3').get()).data().active, false, 'rerun keeps a parent\'s off switch');
  console.log('  ✅ rerun keeps what a parent turned off');

  console.log('🎉 Ledger seed suite passed.');
}

run().then(() => process.exit(0)).catch((err) => {
  console.error('❌ Ledger seed suite failed:', err);
  process.exit(1);
});
