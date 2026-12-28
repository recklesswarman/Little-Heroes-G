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
    // Every built-in villain has a rule of its own, which goes before the one for all battles.
    const { HYGIENE_BOSSES } = await import('../data/hygieneBossesData.js');
    wanted.push({ ruleId: rewardRuleDocId(BATTLE), activityType: BATTLE, first: { tokens: 50, xp: 75, sparks: 15, points: 15, dailyCap: 2, approvalGated: true } });
    for (const boss of HYGIENE_BOSSES) wanted.push({ ruleId: rewardRuleItemDocId(BATTLE, boss.id), activityType: BATTLE });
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
 * Gives chores, habits, chests and landmarks without a rule the amount their parent chose: new ones, and
 * those from before this existed. The server refuses a chore without a rule. A rule that is already there is left alone, so opening a page writes nothing.
 */
export const addMissingRewardRules = () => next(async () => {
  const household = ledgerClient.getActiveHouseholdCode();
  const items = ownRules(store.getState()).filter(({ ruleId }) => !known.has(`${household} ${ruleId}`));
  if (items.length === 0) return;
  const there = await readRules(items.map(({ ruleId }) => ruleId));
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
