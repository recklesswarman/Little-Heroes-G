// Messages from a kid to the parents, and hearing, marking and deleting messages of both kinds.
//
// A kid's message is in kid_messages too, with fromHeroId in place of heroId, so that apps and
// pages that only know a parent's messages leave it out. A recording is in voice_clips.
// No device can read those: getVoiceMessage hands one out to a parent or to the kid it is to or from.
import { FieldValue, Firestore, Timestamp } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { AuthContext, householdRef, requireLedgerAccess, requireMember, requireParentSession } from "./auth";
import { requireId } from "./family";
import { alertId, DEFAULT_TIME_ZONE, queueAlert } from "./push";
import { readVoice, voiceClip } from "./voiceClip";
import { MAX_KID_VOICE_A_DAY, MAX_MESSAGE_LENGTH, MESSAGE_KEEP_DAYS, VOICE_MESSAGE_TEXT, VOICE_REPLY } from "./core/messages.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const MESSAGE_ID = /^[A-Za-z0-9_-]{1,140}$/;
const MAX_IDS = 50;

function requireMessageId(raw: unknown): string {
  const id = String(raw ?? "").trim();
  if (!MESSAGE_ID.test(id)) throw new HttpsError("invalid-argument", "messageId is required");
  return id;
}

function requireMessageIds(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_IDS) {
    throw new HttpsError("invalid-argument", `messageIds must be a list of 1 to ${MAX_IDS}`);
  }
  return [...new Set(raw.map(requireMessageId))];
}

const isGone = (message: FirebaseFirestore.DocumentData | undefined, nowMs: number): boolean =>
  !message || message.expireAt.toMillis() <= nowMs;

/** Seeing what is in the inbox takes no PIN on a parent's own account, like saying no to a request. */
const requireParentWithoutPin = (db: Firestore, code: string, auth: AuthContext, nowMs: number) =>
  requireLedgerAccess(db, code, auth, { requireParent: true, ownAccountIsEnough: true, nowMs });

/**
 * A kid tells the parents something, out loud or in writing. With replyTo it answers a parent's
 * message, which takes one answer. Sending the same clientUuid again changes nothing.
 */
export async function handleSendParentMessage(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number,
  dayIn: (nowMs: number, timeZone: string) => string
): Promise<Record<string, unknown>> {
  await requireMember(db, code, auth);
  const clientUuid = requireId(args.clientUuid, "clientUuid");
  const heroId = requireId(args.heroId, "heroId");
  const replyTo = args.replyTo === undefined || args.replyTo === null ? null : requireMessageId(args.replyTo);
  const voice = readVoice(args.audio);
  const written = typeof args.text === "string" ? args.text.trim() : "";
  const text = written || (voice ? VOICE_MESSAGE_TEXT : "");
  if (!text || text.length > MAX_MESSAGE_LENGTH) {
    throw new HttpsError("invalid-argument", `text must be 1 to ${MAX_MESSAGE_LENGTH} characters`);
  }
  if (replyTo && !voice) throw new HttpsError("invalid-argument", "An answer in replyTo must be a recording");

  const hRef = householdRef(db, code);
  const messages = hRef.collection("kid_messages");
  const ref = messages.doc(`${clientUuid}_from_${heroId}`);
  const clipId = ref.id;
  const count = hRef.collection("voice_counts").doc(heroId);

  return db.runTransaction(async (tx) => {
    const [existing, hero, wallet, household, counted, ...answered] = await tx.getAll(
      ref,
      hRef.collection("heroes").doc(heroId),
      hRef.collection("wallets").doc(heroId),
      hRef.collection("ledger_config").doc("household"),
      count,
      ...(replyTo ? [messages.doc(replyTo)] : [])
    );
    if (existing.exists) return { sent: true, alreadyDone: true, messageId: ref.id };
    // Removing a kid archives the wallet and keeps the profile.
    if (!hero.exists || wallet.data()?.archived === true) throw new HttpsError("not-found", "Kid not found");

    const question = answered[0]?.data();
    if (replyTo) {
      if (!question || isGone(question, nowMs) || question.heroId !== heroId) {
        throw new HttpsError("not-found", "Message not found");
      }
      if (question.reply) throw new HttpsError("failed-precondition", "This message already has an answer");
    }
    if (voice) {
      let day: string;
      try {
        day = dayIn(nowMs, String(household.data()?.timeZone || DEFAULT_TIME_ZONE));
      } catch {
        day = dayIn(nowMs, DEFAULT_TIME_ZONE);
      }
      const today = counted.data()?.day === day ? Number(counted.data()?.count) || 0 : 0;
      if (today >= MAX_KID_VOICE_A_DAY) {
        throw new HttpsError("resource-exhausted", "That's all the voice messages for today");
      }
      tx.set(count, { day, count: today + 1 });
    }

    const expireAt = Timestamp.fromMillis(nowMs + MESSAGE_KEEP_DAYS * DAY_MS);
    const sentAt = new Date(nowMs).toISOString();
    tx.create(ref, {
      messageId: ref.id,
      fromHeroId: heroId,
      // The app asks for these by themselves, newest first.
      toParent: true,
      text,
      sentBy: auth.uid,
      sentAt,
      seenBy: [],
      // Deleted by the Firestore TTL policy on kid_messages.expireAt (firestore.indexes.json).
      expireAt,
      ...(voice ? { voice: { clipId, seconds: voice.seconds } } : {}),
      ...(replyTo ? { replyTo, replyToText: String(question?.text ?? "") } : {})
    });
    if (voice) tx.set(hRef.collection("voice_clips").doc(clipId), voiceClip(voice, [heroId], expireAt));
    // The recording is the news, so the parents get one alert, about that.
    if (replyTo) tx.update(messages.doc(replyTo), { reply: VOICE_REPLY, repliedAt: sentAt });
    queueAlert(tx, hRef, { to: "parent", heroId, kind: "kid_message", text: voice ? "" : text, refId: ref.id }, nowMs);
    return { sent: true, alreadyDone: false, messageId: ref.id };
  });
}

/** The recording of one message: for a parent, or for the kid it is to or from. */
export async function handleGetVoiceMessage(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number
): Promise<Record<string, unknown>> {
  const messageId = requireMessageId(args.messageId);
  // A tablet says which kid is using it, as it does for chores.
  const heroId = args.heroId === undefined || args.heroId === null ? null : requireId(args.heroId, "heroId");
  if (heroId) await requireMember(db, code, auth);
  else await requireParentWithoutPin(db, code, auth, nowMs);

  const hRef = householdRef(db, code);
  const message = (await hRef.collection("kid_messages").doc(messageId).get()).data();
  // The same answer for a missing message and another kid's, so neither is revealed.
  const notFound = () => new HttpsError("not-found", "Message not found");
  if (!message || isGone(message, nowMs) || !message.voice) throw notFound();
  if (heroId && (message.heroId ?? message.fromHeroId) !== heroId) throw notFound();
  const clip = (await hRef.collection("voice_clips").doc(String(message.voice.clipId)).get()).data();
  if (!clip) throw notFound();
  return { audio: Buffer.from(clip.audio).toString("base64"), seconds: clip.seconds };
}

/** The calling parent has read or heard these. The unread mark counts the others. */
export async function handleMarkMessagesSeen(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number
): Promise<Record<string, unknown>> {
  await requireParentWithoutPin(db, code, auth, nowMs);
  const ids = requireMessageIds(args.messageIds);
  const messages = householdRef(db, code).collection("kid_messages");
  return db.runTransaction(async (tx) => {
    // One may have been deleted a moment ago: writing to it would bring back half a message.
    const found = (await tx.getAll(...ids.map((id) => messages.doc(id)))).filter((snap) => snap.exists);
    for (const snap of found) tx.update(snap.ref, { seenBy: FieldValue.arrayUnion(auth.uid) });
    return { seen: found.length };
  });
}

/** Deletes messages for good, with their recordings and any alert that still waits. */
export async function handleDeleteMessages(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number
): Promise<Record<string, unknown>> {
  await requireParentSession(db, code, auth, nowMs);
  const ids = requireMessageIds(args.messageIds);
  const hRef = householdRef(db, code);
  return db.runTransaction(async (tx) => {
    const found = (await tx.getAll(...ids.map((id) => hRef.collection("kid_messages").doc(id)))).filter((snap) => snap.exists);
    // One recording can be for several kids: it goes with the last of them.
    const listeners = new Map<string, string[]>();
    for (const snap of found) {
      const message = snap.data()!;
      if (!message.voice) continue;
      const clipId = String(message.voice.clipId);
      listeners.set(clipId, [...(listeners.get(clipId) ?? []), String(message.heroId ?? message.fromHeroId)]);
    }
    const clips = listeners.size > 0
      ? await tx.getAll(...[...listeners.keys()].map((id) => hRef.collection("voice_clips").doc(id)))
      : [];
    for (const clip of clips) {
      if (!clip.exists) continue;
      const removed = listeners.get(clip.id) ?? [];
      const left = (clip.data()!.heroIds as string[]).filter((id) => !removed.includes(id));
      if (left.length === 0) tx.delete(clip.ref);
      else tx.update(clip.ref, { heroIds: left });
    }
    for (const snap of found) {
      const message = snap.data()!;
      const kinds = message.fromHeroId ? ["kid_message" as const] : ["message" as const, "reply" as const];
      for (const kind of kinds) {
        const alert = { kind, refId: snap.id, heroId: String(message.heroId ?? message.fromHeroId) };
        tx.delete(hRef.collection("push_queue").doc(alertId(alert)));
      }
      tx.delete(snap.ref);
    }
    return { deleted: found.length };
  });
}
