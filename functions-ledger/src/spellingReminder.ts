// The Monday reminder for parents: time to add the new spelling words.
//
// It is an alert like the others (push.ts), so it waits for the end of bedtime and says nothing
// about a kid or a word. One alert per household, however many kids need words.
import { Firestore, Timestamp } from "firebase-admin/firestore";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { householdRef } from "./auth";
import { errorSummary, logLedgerError, runLedgerScheduledWithTrace } from "./logging";
import { DEFAULT_TIME_ZONE, queueAlert } from "./push";
import { needsNewWords } from "./webRules/spelling.js";

/** 6 PM on Monday, when the new words have come home from school, on the family's own clock. */
export const REMINDER_HOUR = 18;
const HOUSEHOLDS_AT_ONCE = 8;

/** The day and hour in `timeZone`. */
function clockIn(timeZone: string, nowMs: number): { weekday: string; hour: number; day: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, weekday: "short", hour: "2-digit", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(new Date(nowMs));
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return { weekday: part("weekday"), hour: Number(part("hour")), day: `${part("year")}-${part("month")}-${part("day")}` };
}

/** The Monday it is time to remind on, such as "2026-12-28", or null at any other time. */
export function reminderDay(timeZone: unknown, nowMs: number): string | null {
  let now;
  try {
    now = clockIn(String(timeZone || DEFAULT_TIME_ZONE), nowMs);
  } catch {
    // A saved time zone that doesn't exist, as in quietUntilMs.
    now = clockIn(DEFAULT_TIME_ZONE, nowMs);
  }
  return now.weekday === "Mon" && now.hour === REMINDER_HOUR ? now.day : null;
}

/** Queues the household's reminder when it is time. False when it isn't, or when it was queued already. */
async function remindHousehold(db: Firestore, code: string, heroIds: string[], nowMs: number): Promise<boolean> {
  const hRef = householdRef(db, code);
  // Clients can't read this collection. The queue itself forgets an alert once it is sent.
  const last = hRef.collection("push_state").doc("spelling_reminder");
  return db.runTransaction(async (tx) => {
    const [household, before, ...wallets] = await tx.getAll(
      hRef.collection("ledger_config").doc("household"), last, ...heroIds.map((id) => hRef.collection("wallets").doc(id))
    );
    const day = reminderDay(household.data()?.timeZone, nowMs);
    if (!day || before.data()?.day === day) return false;
    // A removed kid's wallet stays, marked as archived.
    if (wallets.every((wallet) => wallet.data()?.archived === true)) return false;
    queueAlert(tx, hRef, { to: "parent", heroId: null, kind: "spelling", text: "", refId: day }, nowMs);
    tx.set(last, { day, at: Timestamp.fromMillis(nowMs) });
    return true;
  });
}

/** Queues the reminder in every household where it is due now. Returns how many. */
export async function queueSpellingReminders(db: Firestore, nowMs: number): Promise<number> {
  const asked = await db.collectionGroup("heroes").where("spelling.settings.newWordsReminder", "==", true).select("spelling").get();
  const households = new Map<string, string[]>();
  for (const hero of asked.docs) {
    const household = hero.ref.parent.parent;
    if (household?.parent.id !== "households" || !needsNewWords(hero.data().spelling, nowMs)) continue;
    households.set(household.id, [...(households.get(household.id) ?? []), hero.id]);
  }
  const waiting = [...households];
  let queued = 0;
  await Promise.all(Array.from({ length: Math.min(HOUSEHOLDS_AT_ONCE, waiting.length) }, async () => {
    for (let next = waiting.pop(); next; next = waiting.pop()) {
      const [code, heroIds] = next;
      try {
        if (await remindHousehold(db, code, heroIds, nowMs)) queued += 1;
      } catch (err) {
        // One household's trouble must not hold up the others.
        logLedgerError("ledger_push_error", "Queueing the spelling reminder failed", { householdCode: code, error: errorSummary(err) });
      }
    }
  }));
  return queued;
}

export function createSpellingReminderJob(getDb: () => Firestore) {
  return onSchedule(
    {
      // Each hour while it is Monday anywhere. Which hour counts is up to each family's clock.
      schedule: "0 * * * 1,2",
      timeZone: "Etc/UTC",
      region: "us-central1",
      minInstances: 0,
      maxInstances: 1,
      memory: "256MiB",
      timeoutSeconds: 240
    },
    async () => {
      await runLedgerScheduledWithTrace("ledgerSpellingReminder", () => queueSpellingReminders(getDb(), Date.now()), {
        errorEvent: "ledger_push_error",
        errorMessage: "Spelling reminder failed",
        summarize: () => null
      });
    }
  );
}
