/**
 * Keeps the server's reward rules in step with the amounts a parent chooses. The server pays by its
 * rules and never by what a tablet says. Only the parent views load this file.
 *
 * `upsertRewardRules` puts a default in every field that is left out, so a change always starts from
 * the rule the server has now.
 */
import { store } from '../state/store.js';
import { ledgerClient } from './ledgerClient.js';
import { walletService } from './walletService.js';
import { ignoreExpectedError } from './telemetryService.js';
import { mapRewardRules } from '../utils/mapRewardRules.js';
import { rewardRuleDocId, rewardRuleItemDocId } from '../../shared/ledger/ids.js';

const BATTLE = 'toothbrush_battle';
const RULE_FIELDS = ['tokens', 'xp', 'sparks', 'petXp', 'points', 'dailyCap', 'maxBuffPercent', 'approvalGated', 'active'];

/** The server's copy of these rules, by ID. The ones it doesn't have are left out. */
async function readFromServer(ruleIds) {
  const [fs, { db, isFirebaseAvailable }] = await Promise.all([import('firebase/firestore'), import('../config/firebase.js')]);
  const household = ledgerClient.getActiveHouseholdCode();
  if (!isFirebaseAvailable || !db || !household) throw new Error('No connection to the family account');
  const snaps = await Promise.all(ruleIds.map((id) => fs.getDocFromServer(fs.doc(db, 'households', household, 'reward_rules', id))));
  return new Map(snaps.filter((snap) => snap.exists()).map((snap) => [snap.id, snap.data()]));
}

let readRules = readFromServer;
export function setRewardRuleReaderForTest(reader = null) {
  readRules = reader || readFromServer;
  known.clear();
}

const upsert = (ruleId, activityType, rule) => ledgerClient.run('upsertRewardRules', {
  ruleId,
  activityType,
  ...Object.fromEntries(RULE_FIELDS.filter((field) => rule[field] !== undefined).map((field) => [field, rule[field]]))
});

const amount = (value) => Math.max(0, Math.trunc(Number(value) || 0));

/** What all battles pay when the server has no rule for them yet. */
const FIRST_BATTLE_RULE = { tokens: 50, xp: 75, sparks: 15, points: 15, dailyCap: 2, approvalGated: true };

/** The villains a parent made, with the coins they chose. The Studio offers 20 to 120. Without an amount, a villain pays what all battles pay. */
const homemadeVillains = ({ parentCustomBosses }) => (Array.isArray(parentCustomBosses) ? parentCustomBosses : [])
  .filter((boss) => boss?.id && amount(boss.rewardCoins) > 0)
  .map((boss) => ({ ruleId: rewardRuleItemDocId(BATTLE, boss.id), tokens: Math.min(120, Math.max(20, amount(boss.rewardCoins))) }));

/** What a chore or habit pays when the server has no rule for it yet: the amounts the parent page shows, the rest as in the ledger seed. */
const firstRule = (item, approvalGated) => ({
  tokens: amount(item.coins), xp: amount(item.xp ?? 15), sparks: amount(item.sparks ?? 15), points: amount(item.points), dailyCap: 0, approvalGated
});
const choreRules = (activityType, items) => (Array.isArray(items) ? items : []).filter((item) => item?.id)
  .map((item) => ({ activityType, activityId: String(item.id), ...firstRule(item, activityType === 'task') }));

/** Everything a parent can add that has a rule of its own. */
const ownRules = ({ habitIslands, taskForest, worldAdventureMap }) => [
  ...choreRules('habit', habitIslands), ...choreRules('task', taskForest), ...mapRewardRules(worldAdventureMap)
].map((rule) => ({ rule, ruleId: rewardRuleItemDocId(rule.activityType, rule.activityId) }));

/**
 * Saves one amount a parent changed: `coins` or `points` of a habit, a chore, or both when they share an ID.
 * Everything else about the rule stays. Rejects when the server doesn't take it, and then nothing has changed.
 */
export async function saveRewardAmount(id, field, value, { habit = null, chore = null } = {}) {
  const change = { [field === 'coins' ? 'tokens' : 'points']: amount(value) };
  const wanted = [];
  if (id === 'toothbrush_adventure_battle') {
    // Every villain has a rule of its own, which goes before the one for all battles.
    // One that a parent made keeps the coins they chose for it.
    const { HYGIENE_BOSSES } = await import('../data/hygieneBossesData.js');
    wanted.push({ ruleId: rewardRuleDocId(BATTLE), activityType: BATTLE, first: FIRST_BATTLE_RULE });
    const homemade = homemadeVillains(store.getState()).map(({ ruleId }) => ruleId);
    // The list also holds the homemade ones while the battle is loaded.
    const builtIn = HYGIENE_BOSSES.map((boss) => rewardRuleItemDocId(BATTLE, boss.id)).filter((ruleId) => !homemade.includes(ruleId));
    for (const ruleId of field === 'points' ? [...builtIn, ...homemade] : builtIn) wanted.push({ ruleId, activityType: BATTLE });
  } else {
    if (habit) wanted.push({ ruleId: rewardRuleItemDocId('habit', habit.id), activityType: 'habit', first: firstRule(habit, false) });
    if (chore) wanted.push({ ruleId: rewardRuleItemDocId('task', chore.id), activityType: 'task', first: firstRule(chore, true) });
  }
  const now = await readRules(wanted.map((rule) => rule.ruleId));
  const done = [];
  try {
    for (const { ruleId, activityType, first } of wanted) {
      const before = now.get(ruleId);
      // A villain without a rule already gets what all battles get.
      if (!before && !first) continue;
      await upsert(ruleId, activityType, { ...(before || first), ...change });
      if (before) done.push([ruleId, activityType, before]);
    }
  } catch (err) {
    for (const [ruleId, activityType, before] of done) {
      await upsert(ruleId, activityType, before).catch((e) => ignoreExpectedError('A reward rule could not be put back', e));
    }
    throw err;
  }
}

// Items that the server is known to have a rule for, by household.
const known = new Set();
let queue = Promise.resolve();

// One after another: a chest that is placed and removed at once has to end up removed.
function next(step) {
  if (!walletService.isLegacyLedger() && store.isParentUnlocked()) {
    // Such as no connection. It is tried again the next time a parent opens their pages.
    queue = queue.then(step).catch((err) => ignoreExpectedError('The new rewards were not saved', err));
  }
  return queue;
}

/**
 * Gives chores, habits, chests, landmarks and homemade villains without a rule the amount their parent chose:
 * new ones, and those from before this existed. The server refuses a chore without a rule. A rule that is already there is left alone, so opening a page writes nothing.
 */
export const addMissingRewardRules = () => next(async () => {
  const household = ledgerClient.getActiveHouseholdCode();
  const isNew = ({ ruleId }) => !known.has(`${household} ${ruleId}`);
  const items = ownRules(store.getState()).filter(isNew);
  const villains = homemadeVillains(store.getState()).filter(isNew);
  if (items.length + villains.length === 0) return;
  const allBattles = rewardRuleDocId(BATTLE);
  const there = await readRules([...items, ...villains].map(({ ruleId }) => ruleId).concat(villains.length ? allBattles : []));
  for (const { ruleId, tokens } of villains) {
    items.push({ ruleId, rule: { ...(there.get(allBattles) || FIRST_BATTLE_RULE), activityType: BATTLE, tokens } });
  }
  for (const { rule, ruleId } of items) {
    // Of two items that share a rule, the first one counts, as in the ledger seed.
    if (!there.has(ruleId) && !known.has(`${household} ${ruleId}`)) await upsert(ruleId, rule.activityType, rule);
    known.add(`${household} ${ruleId}`);
  }
});

/** A removed item pays nothing any more, also on a tablet that still shows it. */
export function dropRewardRule(activityType, id) {
  const ruleId = rewardRuleItemDocId(activityType, id);
  // Some habits and chores share a rule, which stays while one of them does.
  if (ownRules(store.getState()).some((item) => item.ruleId === ruleId)) return queue;
  return next(() => upsert(ruleId, activityType, { active: false }));
}
