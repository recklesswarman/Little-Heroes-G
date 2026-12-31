/**
 * The chores and habits a new family starts with, written by createHousehold into
 * households/{code}/tasks and /habits with their reward rules, so the family's lists live there
 * from the start. The items and amounts are the website's own lists, synced into webRules/.
 */
import { DocumentReference, Transaction } from "firebase-admin/firestore";
import * as ids from "./core/ids.js";
import { buildStarterHabitIslands } from "./webRules/heroPersonalizationPresets.js";
import { HABIT_ISLANDS, ROUTINES } from "./webRules/routines.js";

type Item = Record<string, unknown> & { id: string; coins: number; points: number };
export interface StarterLists { tasks: Item[]; habits: Item[] }

/** Every habit onboarding can give, by focus area. */
const FOCUS_HABITS = ["brushing_teeth", "cleaning_toys", "healthy_meals", "drinking_water", "reading_homework", "bedtime_rest"];

const byId = (items: Item[]) => new Map(items.map((item) => [item.id, item]));

/** The device's list, then whichever of the built-in items it lacks, as the website adds them on every start. */
function pick(named: unknown, known: Map<string, Item>, builtIn: Item[]): Item[] | null {
  if (!Array.isArray(named) || named.length > 30 || named.some((id) => typeof id !== "string" || !known.has(id))) return null;
  return [...new Set([...(named as string[]), ...builtIn.map((item) => item.id)])].map((id) => known.get(id)!);
}

/**
 * `asked` names the items on the device, which the website only sends while they are as they came.
 * Null when it sends none, or names one this server doesn't know: the lists then stay in the
 * household document, so nothing the device holds is lost.
 */
export function starterLists(asked: unknown): StarterLists | null {
  const lists = (asked ?? {}) as { tasks?: unknown; habits?: unknown };
  const builtInTasks = ROUTINES as Item[];
  const builtInHabits = HABIT_ISLANDS as Item[];
  const tasks = pick(lists.tasks, byId(builtInTasks), builtInTasks);
  const habits = pick(lists.habits, byId([...(buildStarterHabitIslands(FOCUS_HABITS) as Item[]), ...builtInHabits]), builtInHabits);
  return tasks && habits ? { tasks, habits } : null;
}

/**
 * What everything but chores, habits and games pays at first: the same rules for a whole kind as
 * scripts/ledger/seed_ledger.mjs, which gave them to the families from before the ledger.
 * verify_starter_chores_emulator.mjs keeps the two the same.
 */
const FIRST_RULES: Record<string, Record<string, unknown>> = {
  toothbrush_battle: { tokens: 50, xp: 75, sparks: 15, points: 15, dailyCap: 2, approvalGated: true },
  ai_quest: { tokens: 25, xp: 35, points: 10, dailyCap: 10 },
  adventure_game: { tokens: 30, xp: 40, sparks: 10, points: 15, dailyCap: 10 },
  movement_routine: { tokens: 40, xp: 60, sparks: 10, points: 10, dailyCap: 5 },
  expedition: { tokens: 35, xp: 35, sparks: 20, dailyCap: 10, maxBuffPercent: 150 },
  world_chest: { tokens: 50, sparks: 50, points: 25, dailyCap: 10 },
  waypoint_chore: { tokens: 15, xp: 10, sparks: 5, points: 8, dailyCap: 10 },
  world_secret: { tokens: 35, sparks: 15, points: 18, dailyCap: 20 },
  custom_landmark: { tokens: 25, sparks: 10, points: 13, dailyCap: 20 },
  pajamas_tidy: { tokens: 15, xp: 10, sparks: 10, points: 8, dailyCap: 1 },
  bedtime_story: { tokens: 30, xp: 20, sparks: 15, points: 15, dailyCap: 1 },
  pet_bath: { tokens: 25, xp: 35, sparks: 10, dailyCap: 5 },
  toy_box: { tokens: 2, dailyCap: 30 },
  pet_care: { sparks: 10, dailyCap: 30 },
  pet_training: { petXp: 25, dailyCap: 20 }
};

/** A new family has no rule for a battle, a trip or a story yet, and without one the server pays nothing. */
export function writeFirstRules(tx: Transaction, hRef: DocumentReference, nowIso: string): void {
  for (const [activityType, rule] of Object.entries(FIRST_RULES)) {
    const ruleId = ids.rewardRuleDocId(activityType);
    tx.set(hRef.collection("reward_rules").doc(ruleId), {
      ruleId, activityType, tokens: 0, xp: 0, sparks: 0, petXp: 0, points: 0, maxBuffPercent: 50, active: true, source: "seed_v1",
      ...rule, approvalGated: Number(rule.points ?? 0) > 0, updatedAt: nowIso
    });
  }
}

export function writeStarterLists(tx: Transaction, hRef: DocumentReference, lists: StarterLists, nowIso: string): void {
  const ruled = new Set<string>();
  for (const [kind, collection, items] of [["habit", "habits", lists.habits], ["task", "tasks", lists.tasks]] as const) {
    items.forEach((item, index) => {
      tx.set(hRef.collection(collection).doc(item.id), {
        ...item, completed: false, pointsApproved: false, _sortIndex: index, _domainUpdatedAt: nowIso
      });
      // Some items share a rule, and the first one's amounts count, as on the website.
      const ruleId = ids.rewardRuleItemDocId(kind, item.id);
      if (ruled.has(ruleId)) return;
      ruled.add(ruleId);
      // The same first amounts as the website's (src/services/rewardRules.js).
      tx.set(hRef.collection("reward_rules").doc(ruleId), {
        ruleId,
        activityType: kind,
        tokens: item.coins,
        xp: Number(item.xp ?? 15),
        sparks: Number(item.sparks ?? 15),
        petXp: 0,
        points: item.points,
        dailyCap: 0,
        maxBuffPercent: 50,
        approvalGated: kind === "task" || item.points > 0,
        active: true,
        source: "parent",
        updatedAt: nowIso
      });
    });
  }
}
