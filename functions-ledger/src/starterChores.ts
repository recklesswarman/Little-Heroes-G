/**
 * The chores and habits a new family starts with, written by createHousehold into
 * households/{code}/tasks and /habits with their reward rules, so the family's lists live there
 * from the start. The items and amounts are the website's own lists, synced into webRules/.
 */
import { DocumentReference, Transaction } from "firebase-admin/firestore";
import * as ids from "./core/ids.js";
import { buildStarterHabitIslands } from "./webRules/heroPersonalizationPresets.js";
import { FIRST_CATALOG, FIRST_RULES } from "./webRules/newFamily.js";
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
 * What a new family's shop sells and what everything but chores, habits and games pays: the same
 * as the families from before the ledger got. Without an entry the server sells and pays nothing.
 */
export function writeFirstShopAndRules(tx: Transaction, hRef: DocumentReference, nowIso: string): void {
  for (const { docId, ...entry } of FIRST_CATALOG) {
    tx.set(hRef.collection("catalog").doc(docId), { ...entry, updatedAt: nowIso });
  }
  for (const rule of FIRST_RULES) {
    tx.set(hRef.collection("reward_rules").doc(rule.ruleId), { ...rule, updatedAt: nowIso });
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
