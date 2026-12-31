/**
 * saveChore and removeChore against the real ledger handler on the Firestore emulator, and what
 * the website's list sync does with what they write.
 *
 * Run inside `firebase emulators:exec --only firestore --project little-heroes-quest-8842`.
 */
import './_require_firestore_emulator.mjs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mergeRemoteDomain, planDomainWrites } from '../shared/domainSync.js';
import { rewardRuleItemDocId } from '../shared/ledger/ids.js';

const ledgerRequire = createRequire(new URL('../functions-ledger/package.json', import.meta.url));
const { initializeApp, getApps } = ledgerRequire('firebase-admin/app');
const { getFirestore } = ledgerRequire('firebase-admin/firestore');
const { dispatchLedgerAction } = ledgerRequire('./lib/handler.js');

const CODE = 'CHORES1';
const PARENT = { uid: 'chore_parent', email: 'parent@example.com', emailVerified: true, signInProvider: 'google.com' };
const KID = { uid: 'chore_tablet', email: null, emailVerified: false, signInProvider: 'anonymous' };
const NOW = Date.parse('2026-12-25T12:00:00.000Z');

const db = getFirestore(getApps()[0] || initializeApp({ projectId: 'little-heroes-quest-8842' }));
const hRef = db.collection('households').doc(CODE);
const call = (auth, action, args = {}) => dispatchLedgerAction(db, auth, { action, code: CODE, args }, { nowMs: NOW });
const rejects = (promise, code) => assert.rejects(promise, (err) => err.code === code || assert.fail(`${err.code}: ${err.message}`));
const chore = (over = {}) => ({
  kind: 'task', id: 'task_a', title: 'Feed the fish', icon: 'pets', timeWindow: 'Morning', desc: '', schoolDaysOnly: false, heroIds: [], coins: 20, points: 10, ...over
});
const docOf = async (collection, id) => (await hRef.collection(collection).doc(id).get()).data();
const ruleOf = async (kind, id) => docOf('reward_rules', rewardRuleItemDocId(kind, id));
const listOf = async (collection) => (await hRef.collection(collection).get()).docs.map((d) => d.data());
const wallet = async (id) => (await docOf('wallets', id)).balances;

await db.recursiveDelete(hRef);
await call(PARENT, 'createHousehold', { timeZone: 'America/New_York', firstHero: { id: 'chore_a', name: 'Kid A' } });
await call(PARENT, 'openWallet', { heroId: 'chore_b', profile: { name: 'Kid B' } });
const { inviteToken } = await call(PARENT, 'createInviteToken');
await call(KID, 'joinHousehold', { deviceId: 'tablet', inviteToken });

// --- A household whose lists are still in its own document ---
await rejects(call(PARENT, 'saveChore', chore()), 'failed-precondition');
await rejects(call(PARENT, 'removeChore', { kind: 'task', id: 'task_a' }), 'failed-precondition');
assert.equal(await docOf('tasks', 'task_a'), undefined);
await hRef.set({ domainSyncMode: 'subcollections' }, { merge: true });

// --- Only a parent, and only what is on the list ---
await rejects(call(KID, 'saveChore', chore()), 'permission-denied');
await rejects(call(KID, 'removeChore', { kind: 'task', id: 'task_a' }), 'permission-denied');
for (const bad of [
  { kind: 'reward' }, { id: 'a/b' }, { title: '  ' }, { title: 'x'.repeat(81) }, { icon: 'Not an icon' },
  { schoolDaysOnly: 'yes' }, { heroIds: 'chore_a' }, { coins: -1 }, { points: 1.5 }, { coins: 10_001 }
]) await rejects(call(PARENT, 'saveChore', chore(bad)), 'invalid-argument');
await rejects(call(PARENT, 'saveChore', chore({ heroIds: ['nobody'] })), 'not-found');

// --- A new chore and what it pays ---
await call(PARENT, 'saveChore', chore({ heroIds: ['chore_a'], schoolDaysOnly: true }));
let task = await docOf('tasks', 'task_a');
assert.deepEqual([task.zone, task.title, task._sortIndex, task.heroIds, task.schoolDaysOnly, task.xp], ['Task Forest', 'Feed the fish', 0, ['chore_a'], true, 30]);
let rule = await ruleOf('task', 'task_a');
assert.deepEqual([rule.tokens, rule.points, rule.xp, rule.sparks, rule.dailyCap, rule.approvalGated, rule.active], [20, 10, 30, 15, 0, true, true]);

// --- A change keeps what the page doesn't show ---
await hRef.collection('tasks').doc('task_a').update({ image: 'data:image/svg+xml,x', fromWeb: 7, _sortIndex: 0 });
await hRef.collection('reward_rules').doc(rule.ruleId).update({ xp: 77, sparks: 4, dailyCap: 3, petXp: 9 });
await call(PARENT, 'saveChore', chore({ title: 'Feed both fish', coins: 25, heroIds: ['chore_a', 'chore_b'] }));
task = await docOf('tasks', 'task_a');
assert.deepEqual([task.title, task.image, task.fromWeb, task._sortIndex], ['Feed both fish', 'data:image/svg+xml,x', 7, 0]);
assert.equal('heroIds' in task, false, 'everyone is saved as no list');
assert.equal('schoolDaysOnly' in task, false);
rule = await ruleOf('task', 'task_a');
assert.deepEqual([rule.tokens, rule.points, rule.xp, rule.sparks, rule.dailyCap, rule.petXp, rule.approvalGated], [25, 10, 77, 4, 3, 9, true]);

// --- A habit with the same ID is its own thing ---
await call(PARENT, 'saveChore', chore({ kind: 'habit', title: 'Fish habit', points: 0 }));
assert.equal((await docOf('tasks', 'task_a')).title, 'Feed both fish');
assert.equal((await ruleOf('habit', 'task_a')).approvalGated, false);
for (const id of ['task_b', 'task_c']) await call(PARENT, 'saveChore', chore({ id, title: id }));
assert.deepEqual((await listOf('tasks')).map((t) => t._sortIndex).sort(), [0, 1, 2]);

// --- The brushing habit also sets what the battle pays ---
const BATTLE_ID = 'toothbrush_adventure_battle';
const battleRule = async (villain) => docOf('reward_rules', villain ? rewardRuleItemDocId('toothbrush_battle', villain) : 'toothbrush_battle');
const putRule = (ruleId, fields) => hRef.collection('reward_rules').doc(ruleId).set({ activityType: 'toothbrush_battle', ...fields });
const brush = (over) => call(PARENT, 'saveChore', chore({ kind: 'habit', id: BATTLE_ID, title: 'Brush your teeth', ...over }));
const stamps = async () => (await hRef.get()).data().parentSettings.fieldStamps;
await putRule(rewardRuleItemDocId('toothbrush_battle', 'sugar_bandit'), { tokens: 50, points: 15, xp: 75, active: true });
await putRule(rewardRuleItemDocId('toothbrush_battle', 'fizz_serpent'), { tokens: 50, points: 15, active: false });
await putRule(rewardRuleItemDocId('toothbrush_battle', 'homemade_1'), { tokens: 120, points: 30, active: true });
for (const ruleId of ['toothbrush_battle', rewardRuleItemDocId('toothbrush_battle', 'cookie_colossus')]) await hRef.collection('reward_rules').doc(ruleId).delete();
const later = NOW + 5 * 60_000;
await hRef.set({ parentSettings: { toothbrushBattleTokens: 50, toothbrushBattlePoints: 15, fieldStamps: { toothbrushBattleTokens: later } } }, { merge: true });

await brush({ coins: 40, points: 5 });
let all = await battleRule();
assert.deepEqual([all.tokens, all.points, all.xp, all.dailyCap, all.approvalGated, all.active], [40, 5, 75, 2, true, true], 'the missing rule is made');
assert.deepEqual([(await battleRule('sugar_bandit')).tokens, (await battleRule('sugar_bandit')).points, (await battleRule('sugar_bandit')).xp], [40, 5, 75]);
assert.deepEqual([(await battleRule('fizz_serpent')).tokens, (await battleRule('fizz_serpent')).active], [40, false], 'a removed villain stays off');
assert.deepEqual([(await battleRule('homemade_1')).tokens, (await battleRule('homemade_1')).points], [120, 30], 'a villain the parent made keeps its pay');
assert.equal(await battleRule('cookie_colossus'), undefined, 'a villain without a rule gets what all battles get');
assert.equal((await stamps()).toothbrushBattleTokens, later + 1);
assert.equal((await stamps()).toothbrushBattlePoints, NOW);

// A new name or picture touches no pay.
await putRule(rewardRuleItemDocId('toothbrush_battle', 'sugar_bandit'), { tokens: 99, points: 9, active: true });
const stamped = await stamps();
await brush({ coins: 40, points: 5, title: 'Brush, brush', icon: 'music_note' });
assert.equal((await battleRule('sugar_bandit')).tokens, 99);
assert.deepEqual(await stamps(), stamped);

// One amount changes: the other stays as each rule has it.
await brush({ coins: 40, points: 8 });
assert.deepEqual([(await battleRule('sugar_bandit')).tokens, (await battleRule('sugar_bandit')).points], [99, 8]);
assert.equal((await stamps()).toothbrushBattleTokens, stamped.toothbrushBattleTokens);
assert.ok((await stamps()).toothbrushBattlePoints > stamped.toothbrushBattlePoints);

// Villains a parent made take new points, never new coins, and none gets a rule it didn't have.
await hRef.set({
  stateSnapshot: {
    parentCustomBosses: [
      { id: 'homemade_1', rewardCoins: 120 }, { id: 'homemade_off', rewardCoins: 60 }, { id: 'homemade_new', rewardCoins: 40 },
      { id: 'cavity_knight', rewardCoins: 80 }
    ]
  }
}, { merge: true });
await putRule(rewardRuleItemDocId('toothbrush_battle', 'homemade_off'), { tokens: 60, points: 30, active: false });
await putRule(rewardRuleItemDocId('toothbrush_battle', 'cavity_knight'), { tokens: 80, points: 30, active: true });
await brush({ coins: 45, points: 12 });
const pays = async (villain) => { const r = await battleRule(villain); return r && [r.tokens, r.points, r.active]; };
assert.deepEqual(await pays('homemade_1'), [120, 12, true]);
assert.deepEqual(await pays('homemade_off'), [60, 12, false]);
assert.deepEqual(await pays('cavity_knight'), [80, 12, true], 'the parent\'s villain under a built-in ID keeps its coins');
assert.equal(await battleRule('homemade_new'), undefined);
assert.deepEqual(await pays('sugar_bandit'), [45, 12, true]);
await brush({ coins: 55, points: 12 });
assert.deepEqual([(await pays('homemade_1'))[0], (await pays('cavity_knight'))[0], (await pays(undefined))[0]], [120, 80, 55]);

// --- A website tab that still has the chore ---
const before = await listOf('tasks');
const tab = mergeRemoteDomain('tasks', [], before, { firstSnapshot: true });
const stale = () => planDomainWrites('tasks', tab.items, { synced: tab.synced, syncedSort: tab.syncedSort });
assert.deepEqual(stale().upserts, [], 'nothing to write before the removal');

// --- Removing turns down what is waiting and stops the pay ---
const done = await call(KID, 'recordActivity', { heroId: 'chore_a', activityType: 'task', activityId: 'task_b', cycleId: '2026-12-25', title: 'task_b', petId: '1' });
assert.ok(done);
const pending = async () => (await hRef.collection('approval_requests').where('status', '==', 'pending').get()).size;
assert.equal(await pending(), 1);
const coins = (await wallet('chore_a')).HABIT_TOKENS;
const otherKind = await call(PARENT, 'removeChore', { kind: 'habit', id: 'task_b' });
assert.equal(otherKind.rejected, 0, 'the chore\'s request is not the habit\'s');
assert.equal(await pending(), 1);
assert.equal((await call(PARENT, 'removeChore', { kind: 'task', id: 'task_b' })).rejected, 1);
assert.equal(await pending(), 0);
assert.ok((await wallet('chore_a')).HABIT_TOKENS <= coins);
assert.equal(await docOf('tasks', 'task_b'), undefined);
assert.equal((await ruleOf('task', 'task_b')).active, false);
assert.deepEqual((await listOf('tasks')).map((t) => [t.id, t._sortIndex]).sort(), [['task_a', 0], ['task_c', 1]]);
assert.equal((await call(PARENT, 'removeChore', { kind: 'task', id: 'task_b' })).rejected, 0, 'safe to run again');
await rejects(call(KID, 'recordActivity', { heroId: 'chore_a', activityType: 'task', activityId: 'task_b', cycleId: '2026-12-26', title: 'x', petId: '1' }), 'failed-precondition');

// The tab pushes before it has heard, and after: the chore stays gone.
assert.deepEqual(stale().upserts.map((u) => u.id), []);
assert.deepEqual(stale().deletes, []);
const heard = mergeRemoteDomain('tasks', tab.items, await listOf('tasks'), { synced: tab.synced });
assert.equal(heard.items.some((t) => t.id === 'task_b'), false);
assert.equal(planDomainWrites('tasks', heard.items, { synced: heard.synced, syncedSort: heard.syncedSort }).upserts.some((u) => u.id === 'task_b'), false);

console.log('Chores and habits: all checks passed.');
process.exit(0);
