// The amounts a parent chooses have to reach the server's reward rules: it pays by those alone.
// verify_ledger_bridge_contract.mjs checks the same against the real server code in the emulator.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { store } from '../src/state/store.js';
import { ledgerClient } from '../src/services/ledgerClient.js';
import { walletService } from '../src/services/walletService.js';
import { addMissingRewardRules, dropRewardRule, saveRewardAmount, setRewardRuleReaderForTest } from '../src/services/rewardRules.js';
import { renderParentPortalView, mount as mountPortal } from '../src/views/ParentPortalView.js';
import { mount as mountStudio } from '../src/views/ParentStudioView.js';
import { mapRewardRules } from '../src/utils/mapRewardRules.js';
import { buildRewardRules } from '../scripts/ledger/seed_ledger.mjs';
import { HYGIENE_BOSSES } from '../src/data/hygieneBossesData.js';

const root = new URL('../', import.meta.url);
const read = (file) => fs.readFileSync(new URL(file, root), 'utf8');

// 1. The app only sends actions that the server knows.
const known = new Set([...read('functions-ledger/src/handler.ts').matchAll(/action === "(\w+)"/g)].map((m) => m[1]));
assert.ok(known.has('recordActivity') && known.has('upsertRewardRules'), 'the server list was read');
known.add('play'); // ledgerClient turns this one into recordActivity.
const sent = fs.readdirSync(new URL('src', root), { recursive: true }).filter((file) => file.endsWith('.js'))
  .flatMap((file) => [...read(`src/${file}`).matchAll(/ledgerClient\s*\.run\(\s*['"](\w+)['"]/g)].map((m) => ({ file, action: m[1] })));
assert.ok(sent.length > 50, 'the calls were found');
assert.deepEqual(sent.filter(({ action }) => !known.has(action)), [], 'the server has no such ledger action');
console.log(`  ✅ ${sent.length} ledger calls use actions that the server knows`);

// A small server: rules by ID, with the defaults that upsertRewardRules puts in fields that are left out.
const rules = new Map();
let calls = [];
let refuse = () => false;
const serverSaves = (args) => rules.set(args.ruleId, {
  activityType: args.activityType, tokens: args.tokens ?? 0, xp: args.xp ?? 0, sparks: args.sparks ?? 0, petXp: args.petXp ?? 0, points: args.points ?? 0,
  dailyCap: args.dailyCap ?? 20, maxBuffPercent: args.maxBuffPercent ?? 50, approvalGated: Boolean(args.approvalGated || (args.points ?? 0) > 0), active: args.active !== false
});
ledgerClient.run = async (action, args) => {
  calls.push({ action, args });
  if (refuse(args)) throw new Error('permission-denied');
  assert.equal(action, 'upsertRewardRules');
  serverSaves(args);
  return { saved: true };
};
const reader = async (ids) => new Map(ids.filter((id) => rules.has(id)).map((id) => [id, { ...rules.get(id) }]));
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0)); };
const legacy = walletService.isLegacyLedger;
walletService.isLegacyLedger = () => false;
store.isParentUnlocked = () => true;
setRewardRuleReaderForTest(reader);

// 2. A changed amount changes that one field, and the rest of the rule stays.
rules.set('habit:make_bed', { activityType: 'habit', tokens: 10, xp: 15, sparks: 12, petXp: 0, points: 5, dailyCap: 0, maxBuffPercent: 80, approvalGated: true, active: true, source: 'seed_v1' });
await saveRewardAmount('make_bed', 'coins', 25, { habit: { id: 'make_bed', coins: 25, xp: 1, sparks: 1, points: 1 } });
const { activityType, ...bed } = rules.get('habit:make_bed');
assert.equal(activityType, 'habit');
assert.deepEqual(bed, { tokens: 25, xp: 15, sparks: 12, petXp: 0, points: 5, dailyCap: 0, maxBuffPercent: 80, approvalGated: true, active: true });
await saveRewardAmount('new_chore', 'points', 30, { chore: { id: 'new_chore', coins: 8, xp: 9, sparks: 7, points: 30 } });
assert.deepEqual([rules.get('task:new_chore').tokens, rules.get('task:new_chore').points, rules.get('task:new_chore').approvalGated], [8, 30, true], 'a chore without a rule gets one');
console.log('  ✅ a changed amount keeps the rest of the rule');

// 3. The battle: the rule for all battles and every built-in villain's, but not a villain a parent made.
const villains = buildRewardRules({}).filter((r) => r.activityType === 'toothbrush_battle');
for (const { ruleId, ...rule } of villains) rules.set(ruleId, { petXp: 0, ...rule });
rules.set('toothbrush_battle:boss_parent_1', { activityType: 'toothbrush_battle', tokens: 77, points: 7, active: true });
const xpBefore = HYGIENE_BOSSES.map((b) => rules.get(`toothbrush_battle:${b.id}`).xp);
await saveRewardAmount('toothbrush_adventure_battle', 'coins', 65);
assert.ok(villains.every(({ ruleId }) => rules.get(ruleId).tokens === 65) && villains.length === HYGIENE_BOSSES.length + 1);
assert.deepEqual(HYGIENE_BOSSES.map((b) => rules.get(`toothbrush_battle:${b.id}`).xp), xpBefore);
assert.equal(rules.get('toothbrush_battle:boss_parent_1').tokens, 77);
// Also while the battle's own list holds it. Its gold points follow the others.
store.getState().parentCustomBosses = [{ id: 'boss_parent_1', rewardCoins: 77 }];
HYGIENE_BOSSES.unshift(store.getState().parentCustomBosses[0]);
await saveRewardAmount('toothbrush_adventure_battle', 'coins', 65);
await saveRewardAmount('toothbrush_adventure_battle', 'points', 9);
assert.deepEqual([rules.get('toothbrush_battle:boss_parent_1').tokens, rules.get('toothbrush_battle:boss_parent_1').points], [77, 9]);
HYGIENE_BOSSES.shift();
store.getState().parentCustomBosses = [];
console.log('  ✅ the battle amount goes to every built-in villain');

// 4. When the server stops halfway, the rules it already took are put back.
let left = 4;
refuse = (args) => args.tokens === 90 && left-- <= 0;
await assert.rejects(saveRewardAmount('toothbrush_adventure_battle', 'coins', 90), /permission-denied/);
assert.ok(villains.every(({ ruleId }) => rules.get(ruleId).tokens === 65), 'no villain is left with the new amount');
refuse = () => false;
console.log('  ✅ a refused amount changes nothing');

// 5. Chests, landmarks and chores: old ones get their rule once, and after that opening a page writes nothing.
const map = store.getWorldAdventureMapState();
map.parentHiddenChests = [{ id: 'chest_old', rewardCoins: 120, rewardSparks: 40 }];
map.customLandmarks = [{ id: 'landmark_old' }];
const state = store.getState();
state.habitIslands = [{ id: 'make_bed', coins: 99 }];
state.taskForest = [{ id: 'chore_old', coins: 12, xp: 30, points: 4 }];
document.body.innerHTML = renderParentPortalView();
calls = [];
mountPortal(document.body);
await settle();
const own = (id) => { const { tokens, sparks, points, dailyCap, active } = rules.get(id); return [tokens, sparks, points, dailyCap, active]; };
assert.deepEqual(own('world_chest:chest_old'), [120, 40, 60, 10, true]);
assert.deepEqual(own('custom_landmark:landmark_old'), [25, 10, 13, 20, true]);
assert.deepEqual([rules.get('task:chore_old').tokens, rules.get('task:chore_old').xp, rules.get('task:chore_old').sparks, rules.get('task:chore_old').points], [12, 30, 15, 4], 'a chore made before gets its rule');
assert.equal(rules.get('habit:make_bed').tokens, 25, 'a rule that is there stays');
assert.equal(calls.length, 3);
setRewardRuleReaderForTest(reader); // As after a restart.
rules.get('world_chest:chest_old').tokens = 5; // A rule that is there is never overwritten by opening a page.
mountPortal(document.body);
mountStudio(document.body);
await settle();
assert.equal(calls.length, 3, 'opening the parent pages again wrote nothing');

store.placeParentWorldChest({ id: 'chest_new', rewardCoins: 300 });
addMissingRewardRules();
map.parentHiddenChests = map.parentHiddenChests.filter((c) => c.id !== 'chest_old');
dropRewardRule('world_chest', 'chest_old');
await settle();
assert.deepEqual(own('world_chest:chest_new'), [300, 50, 150, 10, true]);
assert.equal(rules.get('world_chest:chest_old').active, false, 'a removed chest pays nothing');
// A new chore or habit, and a removed one.
store.addNewTask({ title: 'Feed the fish', zone: 'Habit Islands', coins: '35', points: '6' });
store.addNewTask({ title: 'Rake leaves', zone: 'Task Forest', coins: '45', points: '8' });
await addMissingRewardRules();
const [fish, leaves] = [state.habitIslands.at(-1).id, state.taskForest.at(-1).id];
assert.deepEqual([rules.get(`habit:${fish}`)?.tokens, rules.get(`task:${leaves}`)?.tokens], [35, 45], 'a new chore pays what the parent chose');
store.deleteTask(fish, 'Habit Islands');
await dropRewardRule('habit', fish);
assert.deepEqual([rules.get(`habit:${fish}`).active, rules.has(`task:${fish}`), rules.get(`task:${leaves}`).active], [false, false, true]);
const portal = read('src/views/ParentPortalView.js');
assert.ok(portal.split('store.addNewTask({')[1].slice(0, 500).includes('addMissingRewardRules();'));
assert.ok(portal.split('store.deleteTask(id, zone);')[1].slice(0, 100).includes("dropRewardRule(zone === 'Habit Islands' ? 'habit' : 'task', id);"));
// The parent's buttons do the same as the calls above.
const studio = read('src/views/ParentStudioView.js');
for (const [button, call] of [
  ['store.addCustomWorldLandmark(landmarkToPublish);', 'addMissingRewardRules();'], ['store.placeParentWorldChest(stashToPublish);', 'addMissingRewardRules();'],
  ['store.removeCustomWorldLandmark(landmarkId);', "dropRewardRule('custom_landmark', landmarkId);"], ['filter(c => c.id !== chestId);', "dropRewardRule('world_chest', chestId);"]
]) assert.ok(studio.split(button)[1]?.slice(0, 160).includes(call), `${button} is followed by ${call}`);
console.log('  ✅ every chest and landmark has the amount its parent chose');

// A villain a parent made pays their amount, and everything else as all battles do.
{
  const all = { ...rules.get('toothbrush_battle'), tokens: 55, xp: 80, sparks: 14, points: 11, dailyCap: 2, maxBuffPercent: 40, active: true, source: 'parent' };
  rules.set('toothbrush_battle', all);
  calls = [];
  state.parentCustomBosses = [{ id: 'v_90', rewardCoins: 90 }, { id: 'v_low', rewardCoins: 5 }, { id: 'v_high', rewardCoins: 900 }, { id: 'v_none' }, { id: 'v_bad', rewardCoins: 'many' }];
  await addMissingRewardRules();
  const coins = (id) => rules.get(`toothbrush_battle:${id}`)?.tokens;
  assert.deepEqual(['v_90', 'v_low', 'v_high', 'v_none', 'v_bad'].map(coins), [90, 20, 120, undefined, undefined], 'no guess for a villain without an amount');
  const { source, ruleId, ...rest } = all;
  const { activityType: type, ...mine } = rules.get('toothbrush_battle:v_90');
  assert.equal(type, 'toothbrush_battle');
  for (const field of ['xp', 'sparks', 'points', 'dailyCap', 'maxBuffPercent', 'approvalGated', 'active']) assert.equal(mine[field], rest[field], field);
  assert.equal(calls.length, 3);
  setRewardRuleReaderForTest(reader); // As after a restart.
  await addMissingRewardRules();
  assert.equal(calls.length, 3, 'a villain that has its rule is left alone');
  // Without a rule for all battles yet.
  rules.delete('toothbrush_battle');
  state.parentCustomBosses = [{ id: 'v_first', rewardCoins: 100 }];
  await addMissingRewardRules();
  assert.deepEqual(['tokens', 'xp', 'sparks', 'points', 'dailyCap', 'approvalGated'].map((f) => rules.get('toothbrush_battle:v_first')[f]), [100, 75, 15, 15, 2, true]);
  rules.set('toothbrush_battle', all);
  assert.ok(studio.split('store.publishCustomAIBoss(bossToPublish);')[1].slice(0, 80).includes('addMissingRewardRules();'));

  // It comes up in the random pick of the kid it is for, and of no other kid.
  state.heroes = [{ id: 'hero_x' }, { id: 'hero_y' }];
  const mineOnly = { id: 'v_for_x', name: 'Crumb Goblin', targetChildProfile: 'hero_x' };
  HYGIENE_BOSSES.unshift(mineOnly);
  // Every villain comes up once per round, and v_first is in the round too.
  const round = HYGIENE_BOSSES.length + state.parentCustomBosses.length;
  const drawn = (id) => new Set(Array.from({ length: round }, () => store.drawNextHygieneBossId(id)));
  assert.ok(drawn('hero_x').has('v_for_x'));
  assert.ok(!drawn('hero_y').has('v_for_x'));
  HYGIENE_BOSSES.shift();
  state.parentCustomBosses = [];
}
console.log('  ✅ a homemade villain pays its own coins, and visits only its own kid');

// 6. Without a parent, or before the server ledger, nothing is sent.
calls = [];
store.placeParentWorldChest({ id: 'chest_kid', rewardCoins: 999 });
store.isParentUnlocked = () => false;
await addMissingRewardRules();
store.isParentUnlocked = () => true;
walletService.isLegacyLedger = () => true;
await addMissingRewardRules();
assert.equal(calls.length, 0);
walletService.isLegacyLedger = legacy;

// 7. The ledger seed gives the same amounts.
const seeded = buildRewardRules({ worldAdventureMap: map }).filter((r) => ['world_chest', 'custom_landmark'].includes(r.activityType) && r.activityId);
const choreAmounts = (r) => [r.tokens, r.xp, r.sparks, r.points, r.dailyCap, r.approvalGated];
assert.deepEqual(choreAmounts(rules.get('task:chore_old')), choreAmounts(buildRewardRules({ taskForest: state.taskForest }).find((r) => r.ruleId === 'task:chore_old')));
assert.deepEqual(seeded.map((r) => [r.activityId, r.tokens, r.sparks, r.points, r.dailyCap]), mapRewardRules(map).map((r) => [r.activityId, r.tokens, r.sparks, r.points, r.dailyCap]));
console.log('🎉 Reward rules keep to what the parent chose.');
process.exit(0);
