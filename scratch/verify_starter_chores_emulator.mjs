/**
 * scratch/verify_starter_chores_emulator.mjs
 *
 * A new family's chores and habits live in their own collections from the start, each with its
 * reward rule. Run inside `firebase emulators:exec --only firestore`.
 */
import './_require_firestore_emulator.mjs'; // must stay first: refuses to run outside the emulator
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mergeRemoteDomain } from '../shared/domainSync.js';
import { rewardRuleItemDocId } from '../shared/ledger/ids.js';
import { buildStarterHabitIslands } from '../shared/heroPersonalizationPresets.js';
import { ROUTINES, HABIT_ISLANDS } from '../src/constants/routines.js';
import { starterListIds } from '../src/state/starterLists.js';
import { FIRST_CATALOG, FIRST_RULES } from '../shared/newFamily.js';

const ledgerRequire = createRequire(new URL('../functions-ledger/package.json', import.meta.url));
const { initializeApp, getApps } = ledgerRequire('firebase-admin/app');
const { getFirestore } = ledgerRequire('firebase-admin/firestore');
const { dispatchLedgerAction } = ledgerRequire('./lib/handler.js');

const PARENT = { uid: 'starter_parent', email: 'parent@example.com', emailVerified: true, signInProvider: 'google.com' };
const NOW = Date.parse('2026-12-25T12:00:00.000Z');
const db = getFirestore(getApps()[0] || initializeApp({ projectId: 'little-heroes-quest-8842' }));

const hRef = (code) => db.collection('households').doc(code);
const call = (code, action, args = {}) => dispatchLedgerAction(db, PARENT, { action, code, args }, { nowMs: NOW });
const create = async (code, starterLists) => {
  await db.recursiveDelete(hRef(code));
  await call(code, 'createHousehold', { timeZone: 'America/New_York', firstHero: { id: 'kid_a', name: 'Kid A' }, starterLists });
};
const listOf = async (code, name) => (await hRef(code).collection(name).get()).docs.map((d) => d.data());

// --- What the website holds after onboarding with two focus areas ---
const device = {
  taskForest: ROUTINES.map((r) => ({ ...r })),
  habitIslands: buildStarterHabitIslands(['reading_homework', 'brushing_teeth'])
};
await create('STARTER1', starterListIds(device));
assert.equal((await hRef('STARTER1').get()).data().domainSyncMode, 'subcollections');

// The first snapshot keeps the device's own items, and brings the built-in ones it lacks.
const kept = {};
for (const [name, local, builtIn] of [['tasks', device.taskForest, ROUTINES], ['habits', device.habitIslands, HABIT_ISLANDS]]) {
  const merged = mergeRemoteDomain(name, local, await listOf('STARTER1', name), { firstSnapshot: true });
  const ids = merged.items.map((item) => item.id);
  assert.deepEqual(ids, [...new Set([...local, ...builtIn].map((item) => item.id))]);
  assert.equal(merged.hasLocalPending, false);
  kept[name] = merged.items;
  for (const item of merged.items) {
    const def = [...builtIn, ...local].find((d) => d.id === item.id);
    assert.deepEqual([item.title, item.coins, item.points], [def.title, def.coins, def.points], item.id);
  }
}
assert.equal(kept.tasks.length, 5);
assert.ok(['reading_time', 'brush_teeth_am', ...HABIT_ISLANDS.map((h) => h.id)].every((id) => kept.habits.some((h) => h.id === id)));

// Every item has a rule with its amounts; of two that share one, the first counts.
for (const [kind, items] of [['task', kept.tasks], ['habit', kept.habits]]) {
  for (const item of items) {
    const ruleId = rewardRuleItemDocId(kind, item.id);
    const first = items.find((i) => rewardRuleItemDocId(kind, i.id) === ruleId);
    const rule = (await hRef('STARTER1').collection('reward_rules').doc(ruleId).get()).data();
    assert.deepEqual([rule.tokens, rule.points, rule.xp, rule.dailyCap, rule.approvalGated, rule.active],
      [first.coins, first.points, first.xp, 0, true, true], ruleId);
  }
}

// --- A finished chore pays once ---
const balances = async () => (await hRef('STARTER1').collection('wallets').doc('kid_a').get()).data().balances;
const before = await balances();
const done = { heroId: 'kid_a', petId: '1', activityType: 'task', activityId: 'make_bed', cycleId: '2026-12-25' };
const first = await call('STARTER1', 'recordActivity', done);
await call('STARTER1', 'recordActivity', done);
const pending = (await hRef('STARTER1').collection('approval_requests').where('status', '==', 'pending').get()).docs;
assert.equal(pending.length, 1);
await call('STARTER1', 'approveTaskPoints', { requestId: pending[0].id });
await call('STARTER1', 'recordActivity', done);
const after = await balances();
assert.deepEqual([after.HABIT_TOKENS - before.HABIT_TOKENS, after.GOLD_POINTS - before.GOLD_POINTS], [20, 10], JSON.stringify(first));

// --- A battle pays too, and every kind has the rule that older families got ---
const levelOf = async () => (await hRef('STARTER1').collection('wallets').doc('kid_a').get()).data().heroLevel;
const levelBefore = await levelOf();
const brushed = await call('STARTER1', 'recordActivity', { heroId: 'kid_a', petId: '1', activityType: 'toothbrush_battle', activityId: 'cookie_colossus', cycleId: '2026-12-25_morning_brush' });
// Each new level brings 50 coins of its own.
assert.equal((await balances()).HABIT_TOKENS - after.HABIT_TOKENS - 50 * ((await levelOf()) - levelBefore), 50, JSON.stringify(brushed));
const plain = ({ updatedAt, ...entry }) => entry;
const byId = (id) => (a, b) => a[id].localeCompare(b[id]);
const others = (await listOf('STARTER1', 'reward_rules')).filter((rule) => !['task', 'habit'].includes(rule.activityType));
assert.deepEqual(others.map(plain).sort(byId('ruleId')), [...FIRST_RULES].sort(byId('ruleId')));

// --- The whole shop is there from the start: a theme can be bought at once ---
const shop = (await hRef('STARTER1').collection('catalog').get()).docs.map((d) => ({ docId: d.id, ...plain(d.data()) }));
assert.deepEqual(shop.sort(byId('docId')), [...FIRST_CATALOG].sort(byId('docId')));
const theme = FIRST_CATALOG.filter((entry) => entry.kind === 'theme' && entry.costCoins > 0).sort((a, b) => a.costCoins - b.costCoins)[0];
await call('STARTER1', 'adjust', { heroId: 'kid_a', currency: 'HABIT_TOKENS', amount: theme.costCoins, memo: 'test', clientUuid: 'coins_1' });
const rich = await balances();
await call('STARTER1', 'purchase', { heroId: 'kid_a', kind: 'theme', itemId: theme.itemId, clientUuid: 'theme_1' });
assert.equal(rich.HABIT_TOKENS - (await balances()).HABIT_TOKENS, theme.costCoins);

// --- No list, or an item the server doesn't know: the lists stay where they were ---
for (const [code, asked] of [['STARTER2', undefined], ['STARTER3', { tasks: ['made_up'], habits: [] }]]) {
  await create(code, asked);
  assert.equal('domainSyncMode' in (await hRef(code).get()).data(), false);
  assert.equal((await listOf(code, 'tasks')).length, 0);
  assert.equal((await listOf(code, 'reward_rules')).filter((rule) => ['task', 'habit'].includes(rule.activityType)).length, 0);
}
assert.equal(starterListIds({ ...device, taskForest: [{ ...ROUTINES[0], coins: 99 }] }), null, 'a changed chore');

// --- A family that is already there is not touched ---
const old = (await hRef('STARTER2').get()).data();
await assert.rejects(call('STARTER2', 'createHousehold', { starterLists: starterListIds(device) }), (err) => err.code === 'already-exists');
assert.deepEqual((await hRef('STARTER2').get()).data(), old);
assert.equal((await listOf('STARTER2', 'tasks')).length, 0);

console.log('Starter chores: OK');
process.exit(0);
