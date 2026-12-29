import { Firestore } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { AuthContext, householdRef, requireLedgerAccess } from "./auth";

/** A day's minutes from each device, by the device's own counter. */
type Counters = Record<string, number>;
type KidMinutes = { from: string; days: Record<string, Counters> };
type Entry = { heroId: string; day: string; minutes: number };

/** Progress shows 30 days; a few more leave room for a tablet that was off. */
export const KEEP_DAYS = 35;
export const MAX_COUNTERS = 20;
/** Minutes of devices whose own counter had to make room. Too short to be a device's counter. */
export const REST = "rest";
const MAX_ENTRIES = 100;
const DAY_MINUTES = 24 * 60;
const COUNTER = /^[A-Za-z0-9_-]{8,64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function shiftDay(day: string, by: number): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + by);
  return date.toISOString().slice(0, 10);
}

/** Why this entry can't be kept, or null when it can. */
function refusal(entry: Partial<Entry>, kids: ReadonlySet<string>, today: string): string | null {
  if (typeof entry.heroId !== "string" || !kids.has(entry.heroId)) return "kid";
  const { day, minutes } = entry;
  if (typeof day !== "string" || !DAY.test(day)) return "day";
  // A tablet can be in a time zone where the next day has begun.
  if (day < shiftDay(today, -KEEP_DAYS) || day > shiftDay(today, 1)) return "day";
  if (!Number.isInteger(minutes) || (minutes as number) < 0 || (minutes as number) > DAY_MINUTES) return "minutes";
  return null;
}

/** Counts never go down, so sending the same total again, or an older one late, changes nothing. */
function keepHighest(counters: Counters, counter: string, minutes: number): void {
  // "in" would also be true for names that every object has, such as "toString".
  if (Object.prototype.hasOwnProperty.call(counters, counter)) {
    counters[counter] = Math.max(counters[counter], minutes);
    return;
  }
  const others = Object.keys(counters).filter((name) => name !== REST);
  if (others.length >= MAX_COUNTERS) {
    const smallest = others.reduce((a, b) => (counters[b] < counters[a] ? b : a));
    counters[REST] = (counters[REST] ?? 0) + counters[smallest];
    delete counters[smallest];
  }
  counters[counter] = minutes;
}

/**
 * The record after this device's totals. It holds only kids of the family and days that are still
 * shown. A kid's record starts with the first full day after the first save, because the minutes
 * of that day itself may be missing: an earlier day stays "Not recorded".
 */
export function addScreenMinutes(
  saved: Record<string, Partial<KidMinutes>>,
  kids: ReadonlySet<string>,
  counter: string,
  entries: Entry[],
  today: string
): Record<string, KidMinutes> {
  const oldest = shiftDay(today, -KEEP_DAYS);
  const next: Record<string, KidMinutes> = {};
  for (const id of [...kids].sort()) {
    const from = saved[id]?.from ?? shiftDay(today, 1);
    const days = Object.entries(saved[id]?.days ?? {}).filter(([day]) => day >= oldest);
    next[id] = { from, days: Object.fromEntries(days.map(([day, counters]) => [day, { ...counters }])) };
  }
  for (const { heroId, day, minutes } of entries) {
    const kid = next[heroId];
    if (minutes === 0 || day < kid.from) continue;
    keepHighest((kid.days[day] ??= {}), counter, minutes);
  }
  return next;
}

/**
 * Keeps each day's screen minutes for Progress: { counter, days: [{ heroId, day, minutes }] }, where
 * `minutes` is everything this device counted that day so far. Any device of the household may send
 * them. This never touches the minutes a kid has left or the daily limit.
 *
 * An entry that can't be kept (a removed kid, a day too long ago) is named in `refused`. The others
 * are saved, and the device needn't send it again.
 */
export async function handleSaveScreenMinutes(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  dayInTimeZone: (timeZone: string | undefined) => string
): Promise<Record<string, unknown>> {
  await requireLedgerAccess(db, code, auth);
  const { counter, days } = args;
  if (typeof counter !== "string" || !COUNTER.test(counter)) {
    throw new HttpsError("invalid-argument", "counter must be 8 to 64 letters, digits, - or _");
  }
  if (!Array.isArray(days) || days.length === 0 || days.length > MAX_ENTRIES) {
    throw new HttpsError("invalid-argument", `days must hold 1 to ${MAX_ENTRIES} entries`);
  }

  const hRef = householdRef(db, code);
  const config = hRef.collection("ledger_config");
  // Outside the transaction: other devices keep writing to these, and must not have to wait.
  const [heroes, removed, household] = await Promise.all([
    hRef.collection("heroes").select().get(),
    hRef.collection("wallets").where("archived", "==", true).select().get(),
    config.doc("household").get()
  ]);
  const gone = new Set(removed.docs.map((doc) => doc.id));
  const kids = new Set(heroes.docs.map((doc) => doc.id).filter((id) => !gone.has(id)));
  const today = dayInTimeZone(household.data()?.timeZone);

  const entries: Entry[] = [];
  const refused: Record<string, unknown>[] = [];
  days.forEach((raw, index) => {
    const entry = (raw && typeof raw === "object" ? raw : {}) as Partial<Entry>;
    const reason = refusal(entry, kids, today);
    if (reason) refused.push({ index, reason });
    else entries.push(entry as Entry);
  });

  if (kids.size > 0) {
    const ref = config.doc("screenMinutes");
    await db.runTransaction(async (tx) => {
      const saved = (await tx.get(ref)).data()?.kids ?? {};
      tx.set(ref, { kids: addScreenMinutes(saved, kids, counter, entries, today) });
    });
  }
  return { saved: entries.length, refused };
}
