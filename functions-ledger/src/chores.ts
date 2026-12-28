/**
 * A parent's chores and habits: households/{code}/tasks and /habits, each with the reward rule that
 * says what it pays. Both change in one transaction. The website writes the same documents itself,
 * so fields this file doesn't know about stay as they are.
 */
import { FieldValue, Firestore, Transaction } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { AuthContext, householdRef, requireParentSession } from "./auth";
import * as ids from "./core/ids.js";
import { nextStamp } from "./settings";
import { HYGIENE_BOSSES } from "./webRules/hygieneBossesData.js";

type Fields = Record<string, unknown>;
export type ChoreKind = "task" | "habit";

const KINDS = {
  task: { collection: "tasks", zone: "Task Forest", needsApproval: true },
  habit: { collection: "habits", zone: "Habit Islands", needsApproval: false }
} as const;

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const ICON_PATTERN = /^[a-z0-9_]{1,40}$/;
const MAX_AMOUNT = 10_000;
/** The "brush your teeth" habit, whose pay the brushing battle pays by rules of its own. */
const BATTLE_HABIT = "toothbrush_adventure_battle";
const BATTLE = "toothbrush_battle";
/** The rule for all battles when the household has none, as the website makes it (src/services/rewardRules.js). */
const FIRST_BATTLE_RULE = {
  tokens: 50, xp: 75, sparks: 15, petXp: 0, points: 15, dailyCap: 2, maxBuffPercent: 50, approvalGated: true, active: true
};

const invalid = (message: string) => new HttpsError("invalid-argument", message);

function choreKey(args: Fields): { kind: ChoreKind; id: string } {
  const { kind, id } = args;
  if (kind !== "task" && kind !== "habit") throw invalid("kind must be task or habit");
  if (typeof id !== "string" || !ID_PATTERN.test(id)) throw invalid("id must be 1 to 64 letters, digits, - or _");
  return { kind, id };
}

function text(value: unknown, max: number, label: string): string {
  if (typeof value !== "string" || value.length > max) throw invalid(`${label} must be text of up to ${max} characters`);
  return Array.from(value, (ch) => (ch < " " || ch === "\u007f" ? " " : ch)).join("").trim();
}

function amount(value: unknown, label: string): number {
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > MAX_AMOUNT) {
    throw invalid(`${label} must be a whole number from 0 to ${MAX_AMOUNT}`);
  }
  return value as number;
}

/**
 * The villains a parent made with coins of their own choosing, by rule ID. The website keeps them in
 * stateSnapshot; a list at the top wins unless it is empty.
 */
function homemadeRuleIds(household: Fields): string[] {
  const top = household.parentCustomBosses;
  const below = (household.stateSnapshot as Fields | undefined)?.parentCustomBosses;
  const list = Array.isArray(top) && (top.length > 0 || !Array.isArray(below)) ? top : below;
  return (Array.isArray(list) ? list : [])
    .filter((boss) => boss?.id && Math.trunc(Number(boss.rewardCoins)) > 0)
    .map((boss) => ids.rewardRuleItemDocId(BATTLE, String(boss.id)));
}

/** The lists stay in the household document until they have been moved, where this would write to nowhere. */
async function requireSplitHousehold(tx: Transaction, hRef: FirebaseFirestore.DocumentReference) {
  const household = (await tx.get(hRef)).data();
  if (household?.domainSyncMode !== "subcollections") {
    throw new HttpsError("failed-precondition", "This family's chores can only be changed on the website for now");
  }
}

export async function handleSaveChore(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Fields,
  nowMs: number
): Promise<Fields> {
  await requireParentSession(db, code, auth, nowMs);
  const { kind, id } = choreKey(args);
  const title = text(args.title, 80, "title");
  if (!title) throw invalid("A chore needs a name");
  const icon = args.icon;
  if (typeof icon !== "string" || !ICON_PATTERN.test(icon)) throw invalid("icon must be an icon name");
  const timeWindow = text(args.timeWindow, 40, "timeWindow") || "Daily";
  const desc = text(args.desc ?? "", 200, "desc");
  if (typeof args.schoolDaysOnly !== "boolean") throw invalid("schoolDaysOnly must be true or false");
  const schoolDaysOnly = args.schoolDaysOnly;
  const picked = args.heroIds ?? [];
  if (!Array.isArray(picked) || picked.length > 30 || picked.some((hero) => typeof hero !== "string")) {
    throw invalid("heroIds must be a list of kids");
  }
  const coins = amount(args.coins, "coins");
  const points = amount(args.points, "points");

  const hRef = householdRef(db, code);
  const items = hRef.collection(KINDS[kind].collection);
  const itemRef = items.doc(id);
  const ruleId = ids.rewardRuleItemDocId(kind, id);
  const ruleRef = hRef.collection("reward_rules").doc(ruleId);
  const nowIso = new Date(nowMs).toISOString();

  return db.runTransaction(async (tx) => {
    await requireSplitHousehold(tx, hRef);
    const [snap, ruleSnap] = await tx.getAll(itemRef, ruleRef);
    // The rule for all battles, the built-in villains' and those of villains a parent made.
    const household: Fields = id === BATTLE_HABIT ? (await tx.get(hRef)).data() ?? {} : {};
    const homemade = homemadeRuleIds(household);
    const allBattles = ids.rewardRuleDocId(BATTLE);
    const battleIds = [...new Set([
      allBattles, ...HYGIENE_BOSSES.map((boss) => ids.rewardRuleItemDocId(BATTLE, boss.id)), ...homemade
    ])];
    const battle = id === BATTLE_HABIT
      ? {
        settings: (household.parentSettings ?? {}) as Fields,
        rules: await tx.getAll(...battleIds.map((battleId) => hRef.collection("reward_rules").doc(battleId)))
      }
      : null;
    const wallets = await tx.get(hRef.collection("wallets"));
    const kids = wallets.docs.filter((wallet) => wallet.data().archived !== true).map((wallet) => wallet.id);
    const heroIds = [...new Set(picked as string[])];
    if (heroIds.some((hero) => !kids.includes(hero))) throw new HttpsError("not-found", "No such kid");
    // For everyone is saved as no list, as the website does, so kids added later get it too.
    const forEveryone = heroIds.length === 0 || heroIds.length === kids.length;

    const change: Fields = { title, icon, timeWindow, coins, points, _domainUpdatedAt: nowIso };
    if (snap.exists) {
      tx.update(itemRef, {
        ...change,
        desc: desc || FieldValue.delete(),
        schoolDaysOnly: schoolDaysOnly || FieldValue.delete(),
        heroIds: forEveryone ? FieldValue.delete() : heroIds
      });
    } else {
      const all = await tx.get(items);
      const last = all.docs.reduce((max, doc) => Math.max(max, Number(doc.data()._sortIndex) || 0), -1);
      tx.set(itemRef, {
        ...change,
        id,
        zone: KINDS[kind].zone,
        desc: desc || "Custom parent-assigned task routine.",
        xp: 30,
        completed: false,
        pointsApproved: false,
        _sortIndex: last + 1,
        ...(schoolDaysOnly ? { schoolDaysOnly: true } : {}),
        ...(forEveryone ? {} : { heroIds })
      });
    }

    if (battle) {
      const saved = battle.settings;
      const pay: Fields = {};
      const settings: Fields = {};
      for (const [value, ruleField, key, itemField] of [
        [coins, "tokens", "toothbrushBattleTokens", "coins"],
        [points, "points", "toothbrushBattlePoints", "points"]
      ] as const) {
        if (value !== (saved[key] ?? snap.data()?.[itemField])) {
          pay[ruleField] = value;
          settings[key] = value;
        }
      }
      if (Object.keys(pay).length > 0) {
        // Only the amounts, so a villain a parent took away stays off.
        battle.rules.forEach((doc, index) => {
          // A villain a parent made keeps the coins they chose for it, also one with a built-in's ID.
          const theirs = homemade.includes(battleIds[index]);
          const change = theirs ? ("points" in pay ? { points: pay.points } : {}) : pay;
          if (Object.keys(change).length === 0) return;
          if (doc.exists) {
            tx.update(doc.ref, { ...change, updatedAt: nowIso });
          } else if (battleIds[index] === allBattles) {
            tx.set(doc.ref, {
              ruleId: allBattles, activityType: BATTLE, ...FIRST_BATTLE_RULE, ...change, source: "parent", updatedAt: nowIso
            });
          }
        });
        const stamps = (saved.fieldStamps ?? {}) as Fields;
        const fieldStamps = Object.fromEntries(Object.keys(settings).map((key) => [key, nextStamp(nowMs, stamps[key])]));
        tx.set(hRef, { parentSettings: { ...settings, fieldStamps } }, { merge: true });
      }
    }
    const rule = ruleSnap.data();
    if (rule) {
      tx.update(ruleRef, { tokens: coins, points, active: true, source: "parent", updatedAt: nowIso });
    } else {
      // The same first amounts as the website's (src/services/rewardRules.js).
      tx.set(ruleRef, {
        ruleId,
        activityType: kind,
        tokens: coins,
        xp: Number(snap.data()?.xp ?? 30),
        sparks: 15,
        petXp: 0,
        points,
        dailyCap: 0,
        maxBuffPercent: 50,
        approvalGated: KINDS[kind].needsApproval || points > 0,
        active: true,
        source: "parent",
        updatedAt: nowIso
      });
    }
    return { saved: true, kind, id };
  });
}

/** Takes the chore away and stops its pay. Waiting requests are answered by the caller. */
export async function handleRemoveChore(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Fields,
  nowMs: number
): Promise<{ kind: ChoreKind; id: string }> {
  await requireParentSession(db, code, auth, nowMs);
  const { kind, id } = choreKey(args);
  const hRef = householdRef(db, code);
  const items = hRef.collection(KINDS[kind].collection);
  const ruleId = ids.rewardRuleItemDocId(kind, id);
  const ruleRef = hRef.collection("reward_rules").doc(ruleId);

  await db.runTransaction(async (tx) => {
    await requireSplitHousehold(tx, hRef);
    const all = await tx.get(items);
    const rule = await tx.get(ruleRef);
    // Some chores share a rule with another, which keeps paying while that one is there.
    const shared = all.docs.some((doc) => doc.id !== id && ids.rewardRuleItemDocId(kind, doc.id) === ruleId);
    tx.delete(items.doc(id));
    // The website numbers its list from 0 without gaps. A gap would make an open tab think its
    // chores had moved and write them all again, the removed one too.
    all.docs
      .filter((doc) => doc.id !== id)
      .sort((x, y) => (Number(x.data()._sortIndex) || 0) - (Number(y.data()._sortIndex) || 0))
      .forEach((doc, index) => {
        if (doc.data()._sortIndex !== index) tx.update(doc.ref, { _sortIndex: index });
      });
    if (rule.exists && !shared) tx.update(ruleRef, { active: false, updatedAt: new Date(nowMs).toISOString() });
  });
  return { kind, id };
}

/** The waiting requests for a removed chore. A habit and a chore can share an ID, so the kind must match. */
export async function waitingRequestsFor(db: Firestore, code: string, kind: ChoreKind, id: string): Promise<string[]> {
  const hRef = householdRef(db, code);
  const pending = await hRef.collection("approval_requests").where("status", "==", "pending").get();
  const wanted = ids.canonicalTaskId(id);
  const found: string[] = [];
  for (const request of pending.docs) {
    const { taskId, earnTxnId } = request.data();
    if (!taskId || !earnTxnId || ids.canonicalTaskId(String(taskId)) !== wanted) continue;
    const earn = await hRef.collection("ledger_transactions").doc(String(earnTxnId)).get();
    if (earn.data()?.refs?.activityType === kind) found.push(request.id);
  }
  return found;
}
