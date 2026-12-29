/**
 * Goals for days in a row (ledger_config/habit_goals). The rules are in core/habitGoals.js. This file reads
 * and writes the document inside the transactions that pay and answer, so a day and its pay are saved together.
 */
import { FieldPath, FieldValue, Firestore, Transaction } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import * as core from "./core/core.js";
import { HABIT_GOAL_REASON, servingsPerBuy } from "./core/currencies.js";
import {
  GOAL_ITEM_ID, HABIT_GOALS_DOC, MAX_GOAL_DAYS, MAX_HABIT_GOALS,
  countsForGoal, goalHabitId, isGoalFor, takeOverGoals, withAnswer, withDay
} from "./core/habitGoals.js";
import * as ids from "./core/ids.js";

type Fields = Record<string, unknown>;
type HouseholdRef = FirebaseFirestore.DocumentReference;
type Snapshot = FirebaseFirestore.DocumentSnapshot;

interface GoalKid {
  days?: string[];
  waiting?: Record<string, string>;
  carried?: { count: number; day: string };
  reachedAt?: string;
  claimedAt?: string;
}

export interface HabitGoal {
  itemId: string;
  kind: string;
  title: string;
  habitId: string;
  targetDays: number;
  heroId: string | null;
  createdAt: string;
  takenOver?: boolean;
  servings?: number;
  kids: Record<string, GoalKid>;
}

export interface OpenGoals {
  goals: Record<string, HabitGoal>;
  /** Not saved yet: the family's older goals were just taken over. */
  isNew: boolean;
}

const HABIT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const KINDS = ["studio_item", "hq_furniture"];
/** What the takeover needs from the household document. */
const OLD_GOALS = [
  "stateSnapshot.pendingBounties",
  ...["parentCustomWeapons", "parentCustomGear", "parentCustomFurniture", "parentCustomToys", "parentCustomFood"]
    .flatMap((list) => [list, `stateSnapshot.${list}`])
];

const invalid = (message: string) => new HttpsError("invalid-argument", message);

export const habitGoalsRef = (hRef: HouseholdRef) => hRef.collection("ledger_config").doc(HABIT_GOALS_DOC);

async function currentKids(tx: Transaction, hRef: HouseholdRef): Promise<string[]> {
  const wallets = await tx.get(hRef.collection("wallets"));
  return wallets.docs.filter((wallet) => wallet.data().archived !== true).map((wallet) => wallet.id);
}

/** The goals, taking over the older ones the first time. All reads, so call it before any write. */
export async function openGoals(
  tx: Transaction, hRef: HouseholdRef, snap: Snapshot, today: string, nowIso: string
): Promise<OpenGoals> {
  if (snap.exists) return { goals: (snap.data()?.goals ?? {}) as Record<string, HabitGoal>, isNew: false };
  const [[household], kids] = await Promise.all([tx.getAll(hRef, { fieldMask: OLD_GOALS }), currentKids(tx, hRef)]);
  return { goals: takeOverGoals(household.data() ?? {}, kids, today, nowIso) as Record<string, HabitGoal>, isNew: true };
}

/** Saves the kid's part of these goals, and nothing else, so two devices don't undo each other. */
function saveKids(tx: Transaction, hRef: HouseholdRef, open: OpenGoals, heroId: string, changed: Record<string, GoalKid>) {
  const ref = habitGoalsRef(hRef);
  if (open.isNew) {
    const goals = Object.fromEntries(Object.entries(open.goals).map(([id, goal]) => [
      id, changed[id] ? { ...goal, kids: { ...goal.kids, [heroId]: changed[id] } } : goal
    ]));
    tx.set(ref, { goals });
    return;
  }
  const [first, ...rest] = Object.entries(changed).map(([id, kid]) => [new FieldPath("goals", id, "kids", heroId), kid] as const);
  if (first) tx.update(ref, first[0], first[1], ...rest.flat());
}

/** Counts a habit that was just paid. With a `requestId` its day waits for a parent. */
export function countHabit(
  tx: Transaction,
  hRef: HouseholdRef,
  open: OpenGoals,
  done: { heroId: string; activityType: string; activityId: string; day: string; doneAtMs: number; requestId: string | null },
  nowIso: string
) {
  const changed: Record<string, GoalKid> = {};
  for (const [id, goal] of Object.entries(open.goals)) {
    const kid = goal.kids?.[done.heroId];
    if (!isGoalFor(goal, done.heroId) || kid?.reachedAt) continue;
    if (!countsForGoal(goal.habitId, done.activityType, done.activityId)) continue;
    // Done before the parent set the goal, and only sent later.
    if (done.doneAtMs < Date.parse(goal.createdAt)) continue;
    changed[id] = withDay(kid, done, goal.targetDays, nowIso) as GoalKid;
  }
  saveKids(tx, hRef, open, done.heroId, changed);
}

/** A parent approved or rejected the request. */
export function answerHabit(
  tx: Transaction, hRef: HouseholdRef, snap: Snapshot, heroId: string, requestId: string, isApproved: boolean, nowIso: string
) {
  if (!snap.exists) return;
  const goals = (snap.data()?.goals ?? {}) as Record<string, HabitGoal>;
  const changed: Record<string, GoalKid> = {};
  for (const [id, goal] of Object.entries(goals)) {
    const kid = withAnswer(goal.kids?.[heroId], requestId, isApproved, goal.targetDays, nowIso) as GoalKid | null;
    if (kid) changed[id] = kid;
  }
  saveKids(tx, hRef, { goals, isNew: false }, heroId, changed);
}

function itemIdOf(args: Fields): string {
  if (typeof args.itemId !== "string" || !GOAL_ITEM_ID.test(args.itemId)) throw invalid("itemId isn't valid");
  return args.itemId;
}

const wholeNumber = (value: unknown, min: number, max: number, label: string): number => {
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) {
    throw invalid(`${label} must be a whole number from ${min} to ${max}`);
  }
  return value as number;
};

/** A parent sets a goal. The caller has checked the parent's session. Again for the same thing changes nothing. */
export async function handleSetHabitGoal(
  db: Firestore, hRef: HouseholdRef, args: Fields, today: (household: Snapshot) => string, nowIso: string
): Promise<Fields> {
  const itemId = itemIdOf(args);
  const { kind, habitId } = args;
  if (typeof kind !== "string" || !KINDS.includes(kind)) throw invalid(`kind must be one of: ${KINDS.join(", ")}`);
  if (typeof habitId !== "string" || !HABIT_ID.test(habitId)) throw invalid("habitId isn't valid");
  const title = typeof args.title === "string" ? args.title.trim().slice(0, 120) : "";
  if (!title) throw invalid("title is required");
  const targetDays = wholeNumber(args.targetDays, 1, MAX_GOAL_DAYS, "targetDays");
  const servings = args.servings === undefined || args.servings === null ? null : wholeNumber(args.servings, 1, 100, "servings");
  const heroId = args.heroId ?? null;
  if (heroId !== null && typeof heroId !== "string") throw invalid("heroId must be a kid, or empty for all of them");

  return db.runTransaction(async (tx) => {
    const [snap, config] = await tx.getAll(habitGoalsRef(hRef), hRef.collection("ledger_config").doc("household"));
    const kids = await currentKids(tx, hRef);
    if (heroId !== null && !kids.includes(heroId)) throw new HttpsError("not-found", "No such kid");
    const open = await openGoals(tx, hRef, snap, today(config), nowIso);
    // A new goal that an older device had also put in the family's list has just been taken over.
    if (open.goals[itemId] && !open.isNew) return { saved: true, alreadyDone: true, itemId };
    if (!open.goals[itemId] && Object.keys(open.goals).length >= MAX_HABIT_GOALS) {
      throw new HttpsError("failed-precondition", `A family can have ${MAX_HABIT_GOALS} goals at once`);
    }
    const goal: HabitGoal = {
      itemId, kind, title, habitId: goalHabitId(habitId), targetDays, heroId, createdAt: nowIso, ...(servings ? { servings } : {}), kids: {}
    };
    if (open.isNew) tx.set(habitGoalsRef(hRef), { goals: { ...open.goals, [itemId]: goal } });
    else tx.update(habitGoalsRef(hRef), new FieldPath("goals", itemId), goal);
    // As for a gift. Nobody can buy it: the server refuses to sell what costs nothing.
    if (kind === "studio_item") {
      tx.set(hRef.collection("catalog").doc(ids.catalogDocId(kind, itemId)), {
        itemId, kind, title, costCoins: 0, active: true, heroIds: heroId ? [heroId] : [], updatedAt: nowIso,
        ...(servings ? { servingsPerPurchase: servings } : {})
      }, { merge: true });
    }
    return { saved: true, itemId };
  });
}

/** A parent takes the goal back. A gift that nobody unwrapped yet goes with it; kids keep what they have. */
export async function handleRemoveHabitGoal(
  db: Firestore, hRef: HouseholdRef, args: Fields, today: (household: Snapshot) => string, nowIso: string
): Promise<Fields> {
  const itemId = itemIdOf(args);
  return db.runTransaction(async (tx) => {
    const [snap, config] = await tx.getAll(habitGoalsRef(hRef), hRef.collection("ledger_config").doc("household"));
    const open = await openGoals(tx, hRef, snap, today(config), nowIso);
    if (open.isNew) {
      delete open.goals[itemId];
      tx.set(habitGoalsRef(hRef), { goals: open.goals });
    } else if (open.goals[itemId]) {
      tx.update(habitGoalsRef(hRef), new FieldPath("goals", itemId), FieldValue.delete());
    }
    return { removed: true, itemId };
  });
}

interface Claim {
  txnId: string;
  txnRef: FirebaseFirestore.DocumentReference;
  walletRef: FirebaseFirestore.DocumentReference;
  existing: Snapshot;
  wSnap: Snapshot;
  ctx: { goal: HabitGoal; catalogItem: Fields | null; inventory: Fields | null; isLast: boolean };
}

/** Everything a claim needs, read in the transaction that gives the gift. */
export async function readClaim(
  tx: Transaction, hRef: HouseholdRef, heroId: string, itemId: string
): Promise<Claim | { earlyResult: Fields }> {
  const txnId = ids.grantTxnId(heroId, itemId, HABIT_GOAL_REASON);
  const txnRef = hRef.collection("ledger_transactions").doc(txnId);
  const walletRef = hRef.collection("wallets").doc(heroId);
  const invRef = hRef.collection("inventory").doc(ids.inventoryDocId(heroId, itemId));
  const [existing, wSnap, invSnap, goalsSnap] = await tx.getAll(txnRef, walletRef, invRef, habitGoalsRef(hRef));
  if (existing.exists) return { earlyResult: { alreadyDone: true, wallet: wSnap.data(), txnId } };

  const goal = (goalsSnap.data()?.goals ?? {})[itemId] as HabitGoal | undefined;
  if (!goal || !isGoalFor(goal, heroId) || !goal.kids?.[heroId]?.reachedAt || !wSnap.exists || wSnap.data()?.archived === true) {
    throw new HttpsError("failed-precondition", "This goal isn't reached yet");
  }
  const [entries, kids] = await Promise.all([
    tx.get(hRef.collection("catalog").where("itemId", "==", itemId)),
    goal.heroId ? Promise.resolve([heroId]) : currentKids(tx, hRef)
  ]);
  const catalog = entries.docs.map((entry) => entry.data());
  // An older goal came from a list that devices can write, so it never gives something that is for sale.
  if (goal.takenOver && catalog.some((entry) => ["costCoins", "costSparks", "costPoints"].some((cost) => Number(entry[cost]) > 0))) {
    throw new HttpsError("failed-precondition", "This gift is for sale in the shop");
  }
  const entry = catalog.find((one) => one.kind === goal.kind) ?? null;
  const catalogItem = goal.servings ? { ...entry, servingsPerPurchase: entry?.servingsPerPurchase ?? goal.servings } : entry;
  const isLast = kids.every((id) => id === heroId || Boolean(goal.kids[id]?.claimedAt));
  return { txnId, txnRef, walletRef, existing, wSnap, ctx: { goal, catalogItem, inventory: invSnap.data() ?? null, isLast } };
}

/** The kid has it already, such as from a gift. Then there is nothing to give, and the goal is done. */
export const hasGift = ({ ctx }: Claim): boolean =>
  Number(ctx.inventory?.qty) > 0 && servingsPerBuy(ctx.goal.itemId, ctx.catalogItem) === 0;

export const planClaim = ({ txnId, wSnap, ctx }: Claim, actor: Fields, nowIso: string) => core.plan("grantItem", {
  wallet: wSnap.data(),
  itemId: ctx.goal.itemId,
  kind: ctx.goal.kind,
  reason: HABIT_GOAL_REASON,
  isGoalReached: true,
  catalogItem: ctx.catalogItem,
  existingInventory: ctx.inventory,
  txnId,
  now: nowIso,
  actor
});

/** A goal ends when its last kid has the gift. */
export function closeClaim(tx: Transaction, hRef: HouseholdRef, heroId: string, { ctx }: Claim, nowIso: string) {
  const path = ["goals", ctx.goal.itemId];
  if (ctx.isLast) tx.update(habitGoalsRef(hRef), new FieldPath(...path), FieldValue.delete());
  else tx.update(habitGoalsRef(hRef), new FieldPath(...path, "kids", heroId, "claimedAt"), nowIso);
}
