/**
 * Chores a tablet saved without a connection that the server then refused, kept in
 * households/{code}/missed_chores until a parent counts or removes them. A report comes from a
 * kid's tablet, so only the fields below are stored and reporting never pays.
 */
import { FieldValue, Firestore, Timestamp, Transaction } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { AuthContext, householdRef } from "./auth";
import { queueAlert } from "./push";
import * as ids from "./core/ids.js";

type Fields = Record<string, unknown>;

/** Cards nobody answered go away after this long. */
export const MISSED_KEPT_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_OPEN_MISSED_PER_KID = 20;

const KEY = /^[A-Za-z0-9-]{8,64}$/;
const invalid = (message: string) => new HttpsError("invalid-argument", message);

const text = (value: unknown, max: number): string =>
  typeof value === "string"
    ? Array.from(value.slice(0, max), (ch) => (ch < " " || ch === "\u007f" ? " " : ch)).join("").trim()
    : "";
const percent = (value: unknown): number => Math.min(1000, Math.max(0, Math.trunc(Number(value)) || 0));

export function missedChoreId(key: unknown): string {
  if (typeof key !== "string" || !KEY.test(key)) throw invalid("key must be 8 to 64 letters, digits or -");
  return key;
}

/** The recordActivity call to make if a parent counts it: a fixed list of fields, each cut to size. */
function storedCall(raw: Fields, doneAt: string): Fields {
  const call: Fields = { occurredAt: doneAt };
  const fields = [["heroId", 64], ["activityType", 40], ["activityId", 80], ["taskId", 80], ["cycleId", 80], ["title", 80], ["petId", 64]] as const;
  for (const [name, max] of fields) {
    const value = text(raw[name], max);
    if (value) call[name] = value;
  }
  for (const name of ["buffPercentTokens", "buffPercentXp"]) {
    if (percent(raw[name])) call[name] = percent(raw[name]);
  }
  const photo = raw.photoProof as Fields | undefined;
  if (photo && typeof photo === "object") {
    call.photoProof = {
      hasPhotoProof: true,
      photoUrl: text(photo.photoUrl, 2000),
      aiConfidence: percent(photo.aiConfidence),
      aiFeedback: text(photo.aiFeedback, 500),
      badgeEarned: text(photo.badgeEarned, 60)
    };
  }
  if ((raw.metadata as { combatStats?: { goldenVillain?: unknown } } | undefined)?.combatStats?.goldenVillain === true) {
    call.metadata = { combatStats: { goldenVillain: true } };
  }
  return call;
}

/** The chore that the waiting list and a parent's approval know it by. */
function lockKeyOf(call: Fields): string {
  if (call.activityType === "toothbrush_battle") {
    return ids.canonicalTaskId(String(call.taskId || "")) === "bedtime_brush" ? "bedtime_brush" : "morning_brush";
  }
  return ids.canonicalTaskId(String(call.activityId || call.taskId || call.activityType));
}

/**
 * Stores the report once: sending the same key again changes nothing. [look] says why it was
 * refused and what it would pay, from the household's own documents.
 */
export async function handleReportMissedChore(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Fields,
  look: (tx: Transaction, call: Fields, lockKey: string) => Promise<{ reason: string; coins: number; points: number; alsoThatDay: boolean }>,
  nowMs: number
): Promise<Fields> {
  const key = missedChoreId(args.key);
  const raw = args.call;
  if (!raw || typeof raw !== "object") throw invalid("call is required");
  const doneMs = Date.parse(String((raw as Fields).occurredAt ?? ""));
  if (!Number.isFinite(doneMs)) throw invalid("call.occurredAt must be an ISO date and time");
  const doneAt = new Date(Math.min(doneMs, nowMs)).toISOString();
  const call = storedCall(raw as Fields, doneAt);
  const heroId = String(call.heroId || "");
  if (!heroId || heroId.includes("/") || !call.activityType) throw invalid("call needs heroId and activityType");

  const hRef = householdRef(db, code);
  const list = hRef.collection("missed_chores");
  const ref = list.doc(key);
  return db.runTransaction(async (tx) => {
    const [existing, wallet] = await tx.getAll(ref, hRef.collection("wallets").doc(heroId));
    if (existing.exists) return { reported: true, key };
    if (!wallet.exists || wallet.data()?.archived === true) throw new HttpsError("not-found", "No such kid");
    const open = await tx.get(list.where("heroId", "==", heroId).where("status", "==", "open"));
    const expired = open.docs.filter((doc) => doc.data().expiresAt.toMillis() <= nowMs);
    if (open.size - expired.length >= MAX_OPEN_MISSED_PER_KID) {
      throw new HttpsError("resource-exhausted", "Too many chores are waiting for a parent already");
    }
    const lockKey = lockKeyOf(call);
    const seen = await look(tx, call, lockKey);
    const title = String(call.title || call.activityId || call.activityType);
    for (const doc of expired) tx.delete(doc.ref);
    tx.create(ref, {
      key,
      heroId,
      title,
      lockKey,
      doneAt,
      ...seen,
      status: "open",
      call,
      reportedAt: new Date(nowMs).toISOString(),
      expiresAt: Timestamp.fromMillis(nowMs + MISSED_KEPT_MS),
      reportedBy: auth.uid
    });
    queueAlert(tx, hRef, { to: "parent", heroId, kind: "missed", text: title, refId: key }, nowMs);
    return { reported: true, key };
  });
}

/**
 * The report's line for the reports (task_logs/compl_{key}, written by the tablet) follows the
 * parent's answer, so a chore that was removed doesn't show as done. Read before any write.
 */
export function readLogLine(tx: Transaction, hRef: FirebaseFirestore.DocumentReference, key: string) {
  return tx.get(hRef.collection("task_logs").doc(`compl_${key}`));
}

export async function handleRemoveMissedChore(
  db: Firestore,
  code: string,
  args: Fields,
  nowMs: number
): Promise<Fields> {
  const key = missedChoreId(args.key);
  const hRef = householdRef(db, code);
  const ref = hRef.collection("missed_chores").doc(key);
  const nowIso = new Date(nowMs).toISOString();
  return db.runTransaction(async (tx) => {
    const [report, log] = [await tx.get(ref), await readLogLine(tx, hRef, key)];
    const status = report.data()?.status;
    if (!report.exists) throw new HttpsError("not-found", "That chore is no longer waiting");
    if (status !== "open") return { removed: status === "removed", status };
    tx.update(ref, { status: "removed", answeredAt: nowIso, call: FieldValue.delete() });
    if (log.exists) tx.update(log.ref, { status: "rejected", rejectedAt: nowIso, _domainUpdatedAt: nowIso });
    return { removed: true, status: "removed" };
  });
}
