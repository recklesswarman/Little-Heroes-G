import { Firestore, Timestamp } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { AuthContext, householdRef, requireMember, requireParentSession } from "./auth";
import { minutesOfTime, normalizeBedtime } from "./core/bedtime.js";
import { queueAlert, quietUntilMs } from "./push";
import { MAX_MESSAGE_LENGTH, MESSAGE_KEEP_DAYS, MESSAGE_REPLIES } from "./core/messages.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function requireId(raw: unknown, label: string): string {
  const id = String(raw ?? "").trim();
  if (!ID_PATTERN.test(id)) {
    throw new HttpsError("invalid-argument", `${label} must be 1 to 64 letters, digits, - or _`);
  }
  return id;
}

/** Saves the household's one bedtime. Everyone in the household can read it. */
export async function handleSetBedtime(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number
): Promise<Record<string, unknown>> {
  await requireParentSession(db, code, auth, nowMs);
  if (minutesOfTime(args.start) === null || minutesOfTime(args.end) === null) {
    throw new HttpsError("invalid-argument", "start and end must be times like 21:00");
  }
  if (args.start === args.end) {
    throw new HttpsError("invalid-argument", "start and end must be different");
  }
  if (args.enabled !== undefined && typeof args.enabled !== "boolean") {
    throw new HttpsError("invalid-argument", "enabled must be true or false");
  }
  const bedtime = normalizeBedtime(args);
  await householdRef(db, code).collection("ledger_config").doc("household").set({ bedtime }, { merge: true });
  return { saved: true, bedtime };
}

/**
 * Sends one message to one kid (heroId) or to every kid (no heroId). Each kid gets their
 * own document, so each can answer. Sending the same clientUuid again changes nothing.
 */
export async function handleSendKidMessage(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number
): Promise<Record<string, unknown>> {
  await requireParentSession(db, code, auth, nowMs);
  const clientUuid = requireId(args.clientUuid, "clientUuid");
  const text = typeof args.text === "string" ? args.text.trim() : "";
  if (!text || text.length > MAX_MESSAGE_LENGTH) {
    throw new HttpsError("invalid-argument", `text must be 1 to ${MAX_MESSAGE_LENGTH} characters`);
  }
  const hRef = householdRef(db, code);
  const heroes = hRef.collection("heroes");
  const forEveryone = args.heroId === undefined || args.heroId === null;
  const heroId = forEveryone ? null : requireId(args.heroId, "heroId");

  return db.runTransaction(async (tx) => {
    const profiles = heroId
      ? [await tx.get(heroes.doc(heroId))].filter((snap) => snap.exists)
      : (await tx.get(heroes)).docs;
    // Removing a kid archives the wallet and keeps the profile.
    const wallets = profiles.length > 0
      ? await tx.getAll(...profiles.map((kid) => hRef.collection("wallets").doc(kid.id)))
      : [];
    const kids = profiles.filter((_, i) => wallets[i].data()?.archived !== true);
    if (kids.length === 0) throw new HttpsError("not-found", "No kid to send this to");

    const household = await tx.get(hRef.collection("ledger_config").doc("household"));
    const refs = kids.map((kid) => hRef.collection("kid_messages").doc(`${clientUuid}_${kid.id}`));
    const existing = await tx.getAll(...refs);
    let created = 0;
    kids.forEach((kid, i) => {
      if (existing[i].exists) return;
      created += 1;
      tx.create(refs[i], {
        messageId: refs[i].id,
        heroId: kid.id,
        text,
        forEveryone,
        sentBy: auth.uid,
        sentAt: new Date(nowMs).toISOString(),
        // Deleted by the Firestore TTL policy on kid_messages.expireAt (firestore.indexes.json).
        expireAt: Timestamp.fromMillis(nowMs + MESSAGE_KEEP_DAYS * DAY_MS)
      });
      queueAlert(tx, hRef, { to: "kid", heroId: kid.id, kind: "message", text, refId: refs[i].id }, nowMs);
    });
    // At bedtime the alert waits, and the app tells the parent until when.
    const quietUntil = quietUntilMs(household.data(), nowMs);
    return {
      sent: true,
      alreadyDone: created === 0,
      messageIds: refs.map((ref) => ref.id),
      alertWaitsUntil: quietUntil === null ? null : new Date(quietUntil).toISOString()
    };
  });
}

/** A kid's one emoji answer. A tablet says which kid is using it, as it does for chores. */
export async function handleReplyToMessage(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number
): Promise<Record<string, unknown>> {
  await requireMember(db, code, auth);
  const messageId = String(args.messageId ?? "").trim();
  if (!/^[A-Za-z0-9_-]{1,130}$/.test(messageId)) {
    throw new HttpsError("invalid-argument", "messageId is required");
  }
  const heroId = requireId(args.heroId, "heroId");
  const reply = String(args.reply ?? "");
  if (!Object.keys(MESSAGE_REPLIES).includes(reply)) {
    throw new HttpsError("invalid-argument", `reply must be one of ${Object.keys(MESSAGE_REPLIES).join(", ")}`);
  }
  const hRef = householdRef(db, code);
  const ref = hRef.collection("kid_messages").doc(messageId);

  return db.runTransaction(async (tx) => {
    const message = (await tx.get(ref)).data();
    // The same answer for a missing message and another kid's, so neither is revealed.
    if (!message || message.heroId !== heroId || message.expireAt.toMillis() <= nowMs) {
      throw new HttpsError("not-found", "Message not found");
    }
    if (message.reply) {
      if (message.reply === reply) return { replied: true, alreadyDone: true };
      throw new HttpsError("failed-precondition", "This message already has an answer");
    }
    tx.update(ref, { reply, repliedAt: new Date(nowMs).toISOString() });
    queueAlert(tx, hRef, { to: "parent", heroId, kind: "reply", text: reply, refId: messageId }, nowMs);
    return { replied: true, alreadyDone: false };
  });
}
