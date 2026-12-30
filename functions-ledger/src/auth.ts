import crypto from "node:crypto";
import { FieldValue, Firestore, Timestamp } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { parentPinProblem } from "./core/parentPin.js";
import { hashIp, logSecurityEvent, markSecurityAudited, recordSecurityEvent } from "./securityAudit";

export const PIN_SESSION_TTL_MS = 20 * 60 * 1000;
export const LOCKOUT_DURATION_MS = 15 * 60 * 1000;
export const MAX_FAILED_ATTEMPTS = 5;
export const INVITE_TOKEN_TTL_MS = 15 * 60 * 1000;
export const MIN_INVITE_TTL_MS = 60 * 1000;
export const MAX_INVITE_TTL_MS = 60 * 60 * 1000;
export const MAX_ACTIVE_INVITES = 20;

export const JOIN_RATE_LIMIT_COLLECTION = "join_rate_limits";
export const JOIN_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
export const JOIN_UID_MAX_FAILURES = 5;
export const JOIN_IP_MAX_FAILURES = 20;
export const JOIN_LOCKOUT_BASE_MS = 15 * 60 * 1000;
export const JOIN_LOCKOUT_MAX_MS = 60 * 60 * 1000;
export const JOIN_DENIED_MESSAGE =
  "Could not join household. Check the household code and parent invite token and try again.";
export const DEVICE_SIGNED_OUT_MESSAGE =
  "This device was signed out of your family. A parent can sign in on it with their own account to use it again.";
// How long after signing in a parent can bring back a device that was signed out.
export const DEVICE_RETURN_WINDOW_MS = 10 * 60 * 1000;
export const JOIN_RATE_LIMITED_MESSAGE =
  "Too many failed join attempts. Please wait and try again.";

export interface AuthContext {
  uid: string;
  email?: string | null;
  emailVerified?: boolean;
  // Firebase sign-in provider (token.firebase.sign_in_provider), e.g. "google.com"
  // or "anonymous". Unknown is treated like anonymous.
  signInProvider?: string | null;
  // When this person last signed in themselves (token.auth_time). Refreshing a token keeps it.
  signedInAtMs?: number | null;
}

// A shared family tablet signs in anonymously, so anything it can claim by
// itself (being in parentUids, or a bare uid) proves nothing. Only a real
// account sign-in counts as the parent's own identity.
export function isRealAccount(auth: AuthContext): boolean {
  const p = String(auth.signInProvider || "");
  return p !== "" && p !== "anonymous" && p !== "custom";
}

// Household codes that were once handed out by the app as a shared default to
// every device without a code of its own, so unrelated families ended up in one
// household. Nobody new may join, be invited to or create one of these; existing
// member docs stay as they are. The app keeps the same list in
// src/utils/householdHeuristics.js (RETIRED_SHARED_HOUSEHOLD_CODES).
export const RETIRED_SHARED_HOUSEHOLD_CODES: ReadonlySet<string> = new Set(["HERO-8842"]);

export function isRetiredSharedHouseholdCode(code: unknown): boolean {
  return RETIRED_SHARED_HOUSEHOLD_CODES.has(String(code || "").trim().toUpperCase());
}

export const RETIRED_SHARED_HOUSEHOLD_MESSAGE =
  "This shared household code is retired. Create your own household or join your family's code.";

export function normalizeCode(raw: unknown): string {
  const code = String(raw || "").trim().toUpperCase();
  if (!/^[A-Za-z0-9_-]{4,32}$/.test(code)) {
    throw new HttpsError("invalid-argument", "Invalid household code");
  }
  return code;
}

function derivePinKey(pin: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(pin, salt, 64, (err, derivedKey) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(derivedKey);
    });
  });
}

export async function hashPin(pin: string, saltHex?: string): Promise<{ hash: string; salt: string }> {
  const salt = saltHex || crypto.randomBytes(16).toString("hex");
  const derived = await derivePinKey(pin, salt);
  return { hash: derived.toString("hex"), salt };
}

export async function verifyPinHash(pin: string, storedHash: string, storedSalt: string): Promise<boolean> {
  const { hash } = await hashPin(pin, storedSalt);
  const a = Buffer.from(hash, "hex");
  const b = Buffer.from(storedHash, "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function householdRef(db: Firestore, code: string) {
  return db.collection("households").doc(code);
}

export function sanitizeEmailKey(email: string): string {
  return "email_" + email.trim().toLowerCase().replace(/[^a-z0-9]/g, "_");
}

function legacyParentPlaceholderId(email: string): string {
  return "parent_" + email.trim().toLowerCase().replace(/[^a-z0-9]/g, "_");
}

export function isGoogleParentFromSnapshot(
  hSnap: FirebaseFirestore.DocumentSnapshot,
  auth: AuthContext
): boolean {
  if (!isRealAccount(auth)) return false;
  if (!hSnap.exists) return false;
  const data = hSnap.data() || {};
  const parentUids: string[] = Array.isArray(data.parentUids) ? data.parentUids : [];
  if (parentUids.includes(auth.uid)) return true;
  if (auth.emailVerified && auth.email && Array.isArray(data.parentEmails)) {
    const normalizedEmail = auth.email.trim().toLowerCase();
    return data.parentEmails.some((e) => String(e || "").trim().toLowerCase() === normalizedEmail);
  }
  return false;
}

const GOOGLE_PARENT_FIELD_MASK = ["parentUids", "parentEmails"];

export async function isGoogleParent(
  db: Firestore,
  code: string,
  auth: AuthContext
): Promise<boolean> {
  if (!isRealAccount(auth)) return false;
  const hRef = householdRef(db, code);
  const [snap] = typeof db.getAll === "function"
    ? await db.getAll(hRef, { fieldMask: GOOGLE_PARENT_FIELD_MASK })
    : [await hRef.get()];
  return isGoogleParentFromSnapshot(snap, auth);
}

function assertAuthoritativeLedgerMode(hSnap: FirebaseFirestore.DocumentSnapshot): void {
  const mode = String(hSnap.data()?.ledgerMode || "legacy");
  if (mode !== "authoritative") {
    throw new HttpsError(
      "failed-precondition",
      mode === "migrating"
        ? "The family ledger is updating. Try again in a few minutes."
        : "This household is not using the ledger."
    );
  }
}

export function assertMemberSnapshot(memSnap: FirebaseFirestore.DocumentSnapshot): FirebaseFirestore.DocumentData {
  if (!memSnap.exists) {
    throw new HttpsError("permission-denied", "Caller is not a household member");
  }
  return memSnap.data() || {};
}

function assertParentSessionSnapshot(sessSnap: FirebaseFirestore.DocumentSnapshot, nowMs: number): void {
  if (!sessSnap.exists) {
    throw new HttpsError("permission-denied", "Parent session required");
  }
  const expiresAt = sessSnap.data()?.expiresAt;
  const expMs = expiresAt instanceof Timestamp
    ? expiresAt.toMillis()
    : (typeof expiresAt === "number" ? expiresAt : Date.parse(String(expiresAt || "")));
  if (!Number.isFinite(expMs) || expMs <= nowMs) {
    throw new HttpsError("permission-denied", "Parent session expired");
  }
}

export async function requireMember(
  db: Firestore,
  code: string,
  auth: AuthContext
): Promise<FirebaseFirestore.DocumentData> {
  const memSnap = await householdRef(db, code).collection("members").doc(auth.uid).get();
  return assertMemberSnapshot(memSnap);
}

export async function requireParentSession(
  db: Firestore,
  code: string,
  auth: AuthContext,
  nowMs: number = Date.now()
): Promise<void> {
  const hRef = householdRef(db, code);
  const [memSnap, sessSnap] = await db.getAll(
    hRef.collection("members").doc(auth.uid),
    hRef.collection("parent_sessions").doc(auth.uid)
  );
  assertMemberSnapshot(memSnap);
  assertParentSessionSnapshot(sessSnap, nowMs);
}

function assertRealParentSessionSnapshots(
  auth: AuthContext,
  memSnap: FirebaseFirestore.DocumentSnapshot,
  sessSnap: FirebaseFirestore.DocumentSnapshot,
  nowMs: number
): void {
  if (!isRealAccount(auth)) {
    throw new HttpsError("permission-denied", "Sign in with a parent account to manage parents");
  }
  const member = assertMemberSnapshot(memSnap);
  if (member.role !== "parent") {
    throw new HttpsError("permission-denied", "Only a parent can manage parents");
  }
  assertParentSessionSnapshot(sessSnap, nowMs);
}

/**
 * For changing who the parents are: a real account (never the shared tablet's anonymous
 * sign-in or a PIN alone), whose membership is a parent one, with an unlocked parent session.
 */
export async function requireRealParentSession(
  db: Firestore,
  code: string,
  auth: AuthContext,
  nowMs: number = Date.now()
): Promise<void> {
  if (!isRealAccount(auth)) {
    throw new HttpsError("permission-denied", "Sign in with a parent account to manage parents");
  }
  const hRef = householdRef(db, code);
  const [memSnap, sessSnap] = await db.getAll(
    hRef.collection("members").doc(auth.uid),
    hRef.collection("parent_sessions").doc(auth.uid)
  );
  assertRealParentSessionSnapshots(auth, memSnap, sessSnap, nowMs);
}

/**
 * A parent's own account: a real sign-in whose membership is a parent's and whom the household still
 * lists as one. The list is checked too, because removing a parent who was only known by their email
 * leaves their membership behind.
 */
function isParentsOwnAccount(
  auth: AuthContext,
  hSnap: FirebaseFirestore.DocumentSnapshot,
  member: FirebaseFirestore.DocumentData
): boolean {
  const revokedUids: unknown = hSnap.data()?.revokedUids;
  if (Array.isArray(revokedUids) && revokedUids.includes(auth.uid)) return false;
  return member.role === "parent" && isGoogleParentFromSnapshot(hSnap, auth);
}

/**
 * [ownAccountIsEnough] lets a parent's own account go without an open parent session. Only for
 * answers that never pay: everything else keeps asking for the PIN.
 */
export async function requireLedgerAccess(
  db: Firestore,
  code: string,
  auth: AuthContext,
  options: { requireParent?: boolean; ownAccountIsEnough?: boolean; nowMs?: number } = {}
): Promise<FirebaseFirestore.DocumentData> {
  const { requireParent = false, ownAccountIsEnough = false, nowMs = Date.now() } = options;
  const hRef = householdRef(db, code);
  const memRef = hRef.collection("members").doc(auth.uid);
  if (requireParent) {
    const sessRef = hRef.collection("parent_sessions").doc(auth.uid);
    const [[hSnap], [memSnap, sessSnap]] = await Promise.all([
      db.getAll(hRef, {
        fieldMask: ownAccountIsEnough ? ["ledgerMode", "revokedUids", ...GOOGLE_PARENT_FIELD_MASK] : ["ledgerMode"]
      }),
      db.getAll(memRef, sessRef)
    ]);
    assertAuthoritativeLedgerMode(hSnap);
    const memData = assertMemberSnapshot(memSnap);
    if (!(ownAccountIsEnough && isParentsOwnAccount(auth, hSnap, memData))) {
      assertParentSessionSnapshot(sessSnap, nowMs);
    }
    return memData;
  }
  const [[hSnap], memSnap] = await Promise.all([
    db.getAll(hRef, { fieldMask: ["ledgerMode"] }),
    memRef.get()
  ]);
  assertAuthoritativeLedgerMode(hSnap);
  return assertMemberSnapshot(memSnap);
}

export function buildParentSession(
  uid: string,
  nowMs: number = Date.now()
): {
  doc: { uid: string; expiresAt: Timestamp; issuedAt: Timestamp };
  result: { expiresAt: string; expiresAtMs: number };
} {
  const expiresAtMs = nowMs + PIN_SESSION_TTL_MS;
  return {
    doc: {
      uid,
      expiresAt: Timestamp.fromMillis(expiresAtMs),
      issuedAt: Timestamp.fromMillis(nowMs)
    },
    result: { expiresAt: new Date(expiresAtMs).toISOString(), expiresAtMs }
  };
}

export async function issueParentSession(
  db: Firestore,
  code: string,
  uid: string,
  nowMs: number = Date.now()
): Promise<{ expiresAt: string; expiresAtMs: number }> {
  const { doc, result } = buildParentSession(uid, nowMs);
  await householdRef(db, code).collection("parent_sessions").doc(uid).set(doc);
  return result;
}

interface InviteRecord {
  tokenHash: string;
  createdAt: Timestamp | number | string;
  expiresAt: Timestamp | number | string;
  createdBy: string;
  usedAt?: Timestamp | number | string | null;
  usedBy?: string | null;
  revokedAt?: Timestamp | number | string | null;
}

function parseTimestampMs(raw: unknown): number {
  if (raw instanceof Timestamp) return raw.toMillis();
  if (typeof raw === "number") return raw;
  if (typeof raw === "string") return Date.parse(raw);
  if (raw && typeof raw === "object") {
    const rec = raw as Record<string, unknown>;
    if (typeof rec._seconds === "number") {
      return rec._seconds * 1000 + Math.floor((typeof rec._nanoseconds === "number" ? rec._nanoseconds : 0) / 1e6);
    }
    if (typeof rec.seconds === "number") {
      return rec.seconds * 1000 + Math.floor((typeof rec.nanoseconds === "number" ? rec.nanoseconds : 0) / 1e6);
    }
  }
  return NaN;
}

export function hashInviteToken(token: string): Buffer {
  return crypto.createHash("sha256").update(token, "utf8").digest();
}

async function requireParentOrGoogleParent(
  db: Firestore,
  code: string,
  auth: AuthContext,
  nowMs: number
): Promise<void> {
  const hRef = householdRef(db, code);
  const memRef = hRef.collection("members").doc(auth.uid);
  const sessRef = hRef.collection("parent_sessions").doc(auth.uid);
  const [[hSnap], [memSnap, sessSnap]] = await Promise.all([
    db.getAll(hRef, { fieldMask: ["revokedUids", "parentUids", "parentEmails"] }),
    db.getAll(memRef, sessRef)
  ]);
  if (!hSnap.exists) {
    throw new HttpsError("not-found", "Household not found");
  }
  const hData = hSnap.data() || {};
  const revokedUids: string[] = Array.isArray(hData.revokedUids) ? hData.revokedUids : [];
  if (revokedUids.includes(auth.uid)) {
    throw new HttpsError("permission-denied", "Device has been revoked");
  }
  if (isGoogleParentFromSnapshot(hSnap, auth)) {
    return;
  }
  assertMemberSnapshot(memSnap);
  assertParentSessionSnapshot(sessSnap, nowMs);
}

export async function handleCreateInviteToken(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number = Date.now()
) {
  if (isRetiredSharedHouseholdCode(code)) {
    throw new HttpsError("failed-precondition", RETIRED_SHARED_HOUSEHOLD_MESSAGE);
  }
  await requireParentOrGoogleParent(db, code, auth, nowMs);

  const requestedTtl = Number(args.ttlMs);
  const ttlMs = Number.isFinite(requestedTtl)
    ? Math.min(MAX_INVITE_TTL_MS, Math.max(MIN_INVITE_TTL_MS, Math.trunc(requestedTtl)))
    : INVITE_TOKEN_TTL_MS;
  const expiresAtMs = nowMs + ttlMs;
  const nowTs = Timestamp.fromMillis(nowMs);
  const expiresTs = Timestamp.fromMillis(expiresAtMs);

  const inviteToken = crypto.randomBytes(16).toString("base64url");
  const inviteId = crypto.randomBytes(8).toString("hex");
  const tokenHash = hashInviteToken(inviteToken).toString("hex");
  const invitesRef = householdRef(db, code).collection("private").doc("invites");

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(invitesRef);
    const existingTokens = (snap.exists && snap.data()?.tokens && typeof snap.data()?.tokens === "object")
      ? (snap.data()?.tokens as Record<string, InviteRecord>)
      : {};

    // Prune expired, used, or revoked invites to keep the document small
    const nextEntries: Array<[string, InviteRecord]> = [];
    for (const [id, rec] of Object.entries(existingTokens)) {
      if (!rec || rec.usedAt || rec.revokedAt) continue;
      const expMs = parseTimestampMs(rec.expiresAt);
      if (!Number.isFinite(expMs) || expMs <= nowMs) continue;
      nextEntries.push([id, rec]);
    }
    nextEntries.sort((a, b) => parseTimestampMs(a[1].createdAt) - parseTimestampMs(b[1].createdAt));
    while (nextEntries.length >= MAX_ACTIVE_INVITES) {
      nextEntries.shift();
    }

    const nextTokens: Record<string, InviteRecord> = Object.fromEntries(nextEntries);
    nextTokens[inviteId] = {
      tokenHash,
      createdAt: nowTs,
      expiresAt: expiresTs,
      createdBy: auth.uid,
      usedAt: null,
      usedBy: null,
      revokedAt: null
    };

    tx.set(invitesRef, {
      tokens: nextTokens,
      updatedAt: nowTs
    });
  });

  return {
    inviteToken,
    inviteId,
    expiresAt: new Date(expiresAtMs).toISOString(),
    expiresAtMs
  };
}

export async function handleRevokeInviteTokens(
  db: Firestore,
  code: string,
  auth: AuthContext,
  nowMs: number = Date.now()
) {
  await requireParentOrGoogleParent(db, code, auth, nowMs);

  const nowTs = Timestamp.fromMillis(nowMs);
  const invitesRef = householdRef(db, code).collection("private").doc("invites");

  const revokedCount = await db.runTransaction(async (tx) => {
    const snap = await tx.get(invitesRef);
    if (!snap.exists) {
      return 0;
    }
    const existingTokens = (snap.data()?.tokens && typeof snap.data()?.tokens === "object")
      ? (snap.data()?.tokens as Record<string, InviteRecord>)
      : {};

    let activeCount = 0;
    for (const rec of Object.values(existingTokens)) {
      if (!rec || rec.usedAt || rec.revokedAt) continue;
      const expMs = parseTimestampMs(rec.expiresAt);
      if (Number.isFinite(expMs) && expMs > nowMs) {
        activeCount += 1;
      }
    }

    tx.set(invitesRef, {
      tokens: {},
      revokedAt: nowTs,
      revokedBy: auth.uid,
      updatedAt: nowTs
    });
    return activeCount;
  });

  return { revoked: true, revokedCount };
}

/**
 * Whether a new device needs a parent-issued invite token as well as the household code.
 * Off unless the Function is deployed with LEDGER_REQUIRE_INVITES=1. Revoked devices and
 * removed parents are refused either way.
 */
export function invitesRequired(): boolean {
  return process.env.LEDGER_REQUIRE_INVITES === "1";
}

function joinUidRateLimitDocId(uid: string): string {
  const digest = crypto.createHash("sha256").update("join-rl-uid:" + uid).digest("hex").slice(0, 32);
  return `uid_${digest}`;
}

interface JoinRateLimitState {
  attempts: number[];
  lockedUntilMs: number;
  lockoutCount: number;
  updatedAtMs: number;
}

function readJoinRateLimitState(
  snap: FirebaseFirestore.DocumentSnapshot | null | undefined,
  nowMs: number
): JoinRateLimitState {
  if (!snap || !snap.exists) {
    return { attempts: [], lockedUntilMs: 0, lockoutCount: 0, updatedAtMs: 0 };
  }
  const data = snap.data() || {};
  const rawAttempts = Array.isArray(data.attempts) ? data.attempts : [];
  const windowStart = nowMs - JOIN_RATE_LIMIT_WINDOW_MS;
  const attempts = rawAttempts
    .map((v) => (typeof v === "number" ? v : parseTimestampMs(v)))
    .filter((ts) => Number.isFinite(ts) && ts > windowStart && ts <= nowMs);
  const rawLockedUntil = data.lockedUntilMs !== undefined ? data.lockedUntilMs : data.lockedUntil;
  const parsedLockedUntil = parseTimestampMs(rawLockedUntil);
  const lockedUntilMs = Number.isFinite(parsedLockedUntil) ? parsedLockedUntil : 0;
  const rawUpdatedAt = data.updatedAtMs !== undefined ? data.updatedAtMs : data.updatedAt;
  const parsedUpdatedAt = parseTimestampMs(rawUpdatedAt);
  const updatedAtMs = Number.isFinite(parsedUpdatedAt) ? parsedUpdatedAt : 0;
  const rawLockoutCount = Number(data.lockoutCount) || 0;
  // Reset consecutive lockout escalation after a long quiet period.
  const lockoutCount = updatedAtMs > 0 && nowMs - updatedAtMs > JOIN_LOCKOUT_MAX_MS * 2
    ? 0
    : Math.max(0, Math.trunc(rawLockoutCount));
  return { attempts, lockedUntilMs, lockoutCount, updatedAtMs };
}

function isJoinRateLimited(state: JoinRateLimitState, maxFailures: number, nowMs: number): boolean {
  if (state.lockedUntilMs > nowMs) return true;
  return state.attempts.length >= maxFailures;
}

function recordJoinFailureInTx(
  tx: FirebaseFirestore.Transaction,
  ref: FirebaseFirestore.DocumentReference,
  state: JoinRateLimitState,
  maxFailures: number,
  nowMs: number
): { justLocked: boolean; lockedUntilMs: number; attemptsInWindow: number } {
  const nowTs = Timestamp.fromMillis(nowMs);
  const nextAttempts = [...state.attempts, nowMs];
  if (nextAttempts.length >= maxFailures) {
    const nextLockoutCount = state.lockoutCount + 1;
    const lockoutMs = Math.min(
      JOIN_LOCKOUT_MAX_MS,
      JOIN_LOCKOUT_BASE_MS * Math.pow(2, nextLockoutCount - 1)
    );
    const lockedUntilMs = nowMs + lockoutMs;
    tx.set(ref, {
      attempts: [],
      lockedUntilMs,
      lockoutCount: nextLockoutCount,
      updatedAtMs: nowMs,
      updatedAt: nowTs,
      expiresAt: Timestamp.fromMillis(lockedUntilMs + JOIN_RATE_LIMIT_WINDOW_MS)
    });
    return { justLocked: true, lockedUntilMs, attemptsInWindow: nextAttempts.length };
  }
  tx.set(ref, {
    attempts: nextAttempts,
    lockedUntilMs: 0,
    lockoutCount: state.lockoutCount,
    updatedAtMs: nowMs,
    updatedAt: nowTs,
    expiresAt: Timestamp.fromMillis(nowMs + JOIN_RATE_LIMIT_WINDOW_MS)
  });
  return { justLocked: false, lockedUntilMs: 0, attemptsInWindow: nextAttempts.length };
}

/**
 * Did this person sign in themselves just now, after the device was signed out? A sign-in the
 * browser still had from before doesn't count, so a lost phone can't let itself back in.
 */
function signedInSinceSignOut(auth: AuthContext, revokedAt: unknown, nowMs: number): boolean {
  const signedInAtMs = Number(auth.signedInAtMs) || 0;
  if (signedInAtMs <= nowMs - DEVICE_RETURN_WINDOW_MS) return false;
  const revokedAtMs = parseTimestampMs(revokedAt);
  return !Number.isFinite(revokedAtMs) || signedInAtMs > revokedAtMs;
}

export async function handleJoinHousehold(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number = Date.now(),
  callerIp?: string | null
) {
  const deviceId = String(args.deviceId || "").trim();
  const deviceLabel = String(args.deviceLabel || "Hero Device").trim().slice(0, 80);
  const inviteToken = String(args.inviteToken || "").trim();
  const hRef = householdRef(db, code);
  const memRef = hRef.collection("members").doc(auth.uid);
  const invitesRef = hRef.collection("private").doc("invites");
  const uidLimitRef = db.collection(JOIN_RATE_LIMIT_COLLECTION).doc(joinUidRateLimitDocId(auth.uid));
  const ipHash = hashIp(callerIp);
  const ipLimitRef = ipHash ? db.collection(JOIN_RATE_LIMIT_COLLECTION).doc(ipHash) : null;
  const nowTs = Timestamp.fromMillis(nowMs);
  const nowIso = new Date(nowMs).toISOString();
  const requireInvite = invitesRequired();

  const txResult = await db.runTransaction(async (tx) => {
    const refs: FirebaseFirestore.DocumentReference[] = [hRef, memRef, uidLimitRef];
    const ipIdx = ipLimitRef ? refs.push(ipLimitRef) - 1 : -1;
    const invitesIdx = requireInvite && inviteToken ? refs.push(invitesRef) - 1 : -1;
    const snaps = await tx.getAll(...refs);
    const hSnap = snaps[0];
    const existing = snaps[1];
    const uidLimitSnap = snaps[2];
    const ipLimitSnap = ipIdx >= 0 ? snaps[ipIdx] : null;
    const prefetchedInvitesSnap = invitesIdx >= 0 ? snaps[invitesIdx] : null;

    const uidState = readJoinRateLimitState(uidLimitSnap, nowMs);
    const ipState = readJoinRateLimitState(ipLimitSnap, nowMs);
    const uidLocked = isJoinRateLimited(uidState, JOIN_UID_MAX_FAILURES, nowMs);
    const ipLocked = ipLimitRef ? isJoinRateLimited(ipState, JOIN_IP_MAX_FAILURES, nowMs) : false;

    type JoinFailureReason =
      | "not_found"
      | "missing_token"
      | "unmatched_token"
      | "used_token"
      | "revoked_token"
      | "expired_token";
    const recordFailure = (reason: JoinFailureReason) => {
      const uidRes = recordJoinFailureInTx(tx, uidLimitRef, uidState, JOIN_UID_MAX_FAILURES, nowMs);
      const ipRes = ipLimitRef
        ? recordJoinFailureInTx(tx, ipLimitRef, ipState, JOIN_IP_MAX_FAILURES, nowMs)
        : { justLocked: false, lockedUntilMs: 0, attemptsInWindow: 0 };
      return {
        status: "join_failed" as const,
        reason,
        justLocked: uidRes.justLocked || ipRes.justLocked,
        uidAttempts: uidRes.attemptsInWindow,
        ipAttempts: ipRes.attemptsInWindow
      };
    };

    if (!hSnap.exists) {
      if (uidLocked || ipLocked) {
        return { status: "rate_limited" as const, scope: uidLocked ? ("uid" as const) : ("ip" as const) };
      }
      return recordFailure("not_found");
    }
    // Existing members of a retired shared household keep their doc; nobody new is added.
    if (!existing.exists && isRetiredSharedHouseholdCode(code)) {
      return { status: "retired_code" as const };
    }

    const hData = hSnap.data() || {};
    const revoked: string[] = Array.isArray(hData.revokedDeviceIds) ? hData.revokedDeviceIds : [];
    const revokedUids: string[] = Array.isArray(hData.revokedUids) ? hData.revokedUids : [];

    const parentUids: string[] = Array.isArray(hData.parentUids) ? hData.parentUids : [];
    const parentEmails: string[] = Array.isArray(hData.parentEmails) ? hData.parentEmails : [];
    // Invites wait here until accepted, so they grant nothing (in Firestore rules or here) before then.
    const pendingParentEmails: string[] = Array.isArray(hData.pendingParentEmails) ? hData.pendingParentEmails : [];
    const realAccount = isRealAccount(auth);
    const normalizedEmail = (auth.email || "").trim().toLowerCase();
    const verifiedEmail = realAccount && auth.emailVerified === true && normalizedEmail.length > 0;
    const sameEmail = (e: unknown) => String(e || "").trim().toLowerCase() === normalizedEmail;
    const matchedByPendingInvite = verifiedEmail && pendingParentEmails.some(sameEmail);
    const matchedByUid = realAccount && parentUids.includes(auth.uid);
    const matchedByEmail = verifiedEmail && (parentEmails.some(sameEmail) || matchedByPendingInvite);

    // A removed parent stays out, unless a parent has invited them again since.
    const matchedByDeviceId = Boolean(deviceId && revoked.includes(deviceId));
    const uidRevoked = revokedUids.includes(auth.uid);
    const matchedByUidRevoked = uidRevoked && !matchedByPendingInvite;
    const isVerifiedParent = matchedByUid || matchedByEmail;
    // The block on a device (not the one on a person) ends when a listed parent signs in on it again.
    const deviceReturns = matchedByDeviceId && !matchedByUidRevoked && isVerifiedParent
      && signedInSinceSignOut(auth, hData.devices?.[deviceId]?.revokedAt, nowMs);
    if ((matchedByDeviceId && !deviceReturns) || matchedByUidRevoked) {
      return {
        status: "revoked" as const,
        matchedByDeviceId,
        matchedByUid: matchedByUidRevoked
      };
    }
    const role = isVerifiedParent ? "parent" : "device";

    // A lockout blocks new joins only: existing members (a kid tablet after a few typos,
    // a family behind one NAT) and verified parents can always re-join.
    if ((uidLocked || ipLocked) && !existing.exists && !isVerifiedParent) {
      return { status: "rate_limited" as const, scope: uidLocked ? ("uid" as const) : ("ip" as const) };
    }

    if (deviceReturns) {
      tx.update(hRef, {
        revokedDeviceIds: revoked.filter((id) => id !== deviceId),
        ...(/[.~*/[\]]/.test(deviceId) ? {} : {
          [`devices.${deviceId}.revoked`]: false,
          [`devices.${deviceId}.revokedAt`]: null
        }),
        updatedAt: nowIso
      });
    }

    if (matchedByEmail) {
      const placeholderId = legacyParentPlaceholderId(normalizedEmail);
      const nextParentUids = parentUids.filter((id) => id !== placeholderId);
      if (!nextParentUids.includes(auth.uid)) {
        nextParentUids.push(auth.uid);
      }

      const rawParents: Array<Record<string, unknown>> = Array.isArray(hData.parents) ? hData.parents : [];
      let parentEntryUpdated = false;
      const nextParents = rawParents.map((p) => {
        if (!p || typeof p !== "object") return p;
        const pEmail = String(p.email || "").trim().toLowerCase();
        const pUid = String(p.uid || "");
        if (pEmail === normalizedEmail || pUid === placeholderId) {
          parentEntryUpdated = true;
          return {
            ...p,
            uid: auth.uid,
            email: normalizedEmail,
            status: "active",
            joinedAt: p.joinedAt || nowIso
          };
        }
        return p;
      });

      const uidsChanged = nextParentUids.length !== parentUids.length
        || nextParentUids.some((id, idx) => parentUids[idx] !== id);
      if (uidsChanged || parentEntryUpdated || matchedByPendingInvite || uidRevoked) {
        // Accepting an invite moves the email from pending to parentEmails and lifts an old removal.
        const nextParentEmails = parentEmails.some(sameEmail) ? parentEmails : [...parentEmails, normalizedEmail];
        tx.update(hRef, {
          parentUids: nextParentUids,
          parents: nextParents,
          parentEmails: nextParentEmails,
          pendingParentEmails: pendingParentEmails.filter((e) => !sameEmail(e)),
          revokedUids: revokedUids.filter((id) => id !== auth.uid),
          updatedAt: nowIso
        });
      }

      const emailLinkRef = db.collection("user_households").doc(sanitizeEmailKey(normalizedEmail));
      tx.set(emailLinkRef, {
        userId: auth.uid,
        email: normalizedEmail,
        householdCode: code,
        status: "active",
        updatedAt: nowIso
      }, { merge: true });
    }

    if (existing.exists) {
      const effectiveDeviceId = deviceId || String(existing.data()?.deviceId || "");
      const roleChanged = existing.data()?.role !== role;
      tx.update(memRef, {
        deviceId: effectiveDeviceId,
        deviceLabel,
        role,
        lastSeenAt: nowTs
      });
      return { status: "joined" as const, alreadyMember: true, role, effectiveDeviceId, roleChanged, deviceReturns };
    }

    if (requireInvite && !isVerifiedParent) {
      if (!inviteToken) {
        return recordFailure("missing_token");
      }

      const providedHashBuf = hashInviteToken(inviteToken);
      const invitesSnap = prefetchedInvitesSnap ?? await tx.get(invitesRef);
      const tokens = (invitesSnap.exists && invitesSnap.data()?.tokens && typeof invitesSnap.data()?.tokens === "object")
        ? (invitesSnap.data()?.tokens as Record<string, InviteRecord>)
        : {};

      let matchedId: string | null = null;
      for (const [id, rec] of Object.entries(tokens)) {
        if (!rec || typeof rec.tokenHash !== "string") continue;
        const storedBuf = Buffer.from(rec.tokenHash, "hex");
        if (storedBuf.length === providedHashBuf.length && crypto.timingSafeEqual(providedHashBuf, storedBuf)) {
          matchedId = id;
        }
      }

      if (!matchedId) {
        return recordFailure("unmatched_token");
      }

      const matched = tokens[matchedId];
      const expMs = parseTimestampMs(matched.expiresAt);
      if (matched.usedAt) {
        return recordFailure("used_token");
      }
      if (matched.revokedAt) {
        return recordFailure("revoked_token");
      }
      if (!Number.isFinite(expMs) || expMs <= nowMs) {
        return recordFailure("expired_token");
      }

      const updatedTokens: Record<string, InviteRecord> = {
        ...tokens,
        [matchedId]: {
          ...matched,
          usedAt: nowTs,
          usedBy: auth.uid
        }
      };

      tx.set(invitesRef, {
        ...(invitesSnap?.data() || {}),
        tokens: updatedTokens,
        updatedAt: nowTs
      });
    }

    tx.set(memRef, {
      uid: auth.uid,
      role,
      deviceId,
      deviceLabel,
      joinedAt: nowTs,
      lastSeenAt: nowTs
    });
    if (uidLimitSnap.exists) {
      tx.delete(uidLimitRef);
    }
    return { status: "joined" as const, alreadyMember: false, role, effectiveDeviceId: deviceId, roleChanged: true, deviceReturns };
  });

  if (txResult.status === "rate_limited") {
    logSecurityEvent(code, auth, {
      event: "household_join_rate_limited",
      outcome: "locked",
      severity: "WARNING",
      deviceId: deviceId || null,
      ip: callerIp || null,
      nowMs,
      details: { scope: txResult.scope }
    });
    throw markSecurityAudited(new HttpsError("resource-exhausted", JOIN_RATE_LIMITED_MESSAGE));
  }

  if (txResult.status === "join_failed") {
    const isInviteRejection = txResult.reason !== "not_found";
    if (txResult.justLocked) {
      logSecurityEvent(code, auth, {
        event: "household_join_rate_limited",
        outcome: "just_locked",
        severity: "WARNING",
        deviceId: deviceId || null,
        ip: callerIp || null,
        nowMs,
        details: {
          action: "joinHousehold",
          reason: txResult.reason,
          uidAttempts: txResult.uidAttempts,
          ipAttempts: txResult.ipAttempts
        }
      });
      throw markSecurityAudited(new HttpsError("resource-exhausted", JOIN_RATE_LIMITED_MESSAGE));
    }
    if (isInviteRejection) {
      logSecurityEvent(code, auth, {
        event: "household_join_invite_rejected",
        outcome: "denied",
        severity: "WARNING",
        deviceId: deviceId || null,
        ip: callerIp || null,
        nowMs,
        details: {
          action: "joinHousehold",
          reason: txResult.reason,
          uidAttempts: txResult.uidAttempts,
          ipAttempts: txResult.ipAttempts
        }
      });
      throw markSecurityAudited(new HttpsError("permission-denied", JOIN_DENIED_MESSAGE));
    }
    logSecurityEvent(code, auth, {
      event: "household_join_denied",
      outcome: "denied",
      severity: "WARNING",
      deviceId: deviceId || null,
      ip: callerIp || null,
      nowMs,
      details: {
        action: "joinHousehold",
        reason: txResult.reason,
        uidAttempts: txResult.uidAttempts,
        ipAttempts: txResult.ipAttempts
      }
    });
    // With invites off a success already shows the household exists, so a mistyped code
    // keeps its plain "not found" answer (the app treats that as non-fatal).
    if (!requireInvite) {
      throw markSecurityAudited(new HttpsError("not-found", "Household not found"));
    }
    throw markSecurityAudited(new HttpsError("permission-denied", JOIN_DENIED_MESSAGE));
  }

  if (txResult.status === "retired_code") {
    logSecurityEvent(code, auth, {
      event: "retired_household_code",
      outcome: "denied",
      severity: "WARNING",
      deviceId: deviceId || null,
      nowMs,
      details: { action: "joinHousehold", reason: "retired_shared_household_code" }
    });
    throw new HttpsError("failed-precondition", RETIRED_SHARED_HOUSEHOLD_MESSAGE);
  }

  if (txResult.status === "revoked") {
    await recordSecurityEvent(db, code, auth, {
      event: "household_join_revoked",
      outcome: "denied",
      severity: "WARNING",
      deviceId: deviceId || null,
      nowMs,
      details: {
        matchedByDeviceId: txResult.matchedByDeviceId,
        matchedByUid: txResult.matchedByUid
      }
    });
    throw markSecurityAudited(
      new HttpsError("permission-denied", DEVICE_SIGNED_OUT_MESSAGE, { reason: "device_revoked" })
    );
  }

  if (txResult.deviceReturns) {
    await recordSecurityEvent(db, code, auth, {
      event: "device_restore",
      outcome: "allowed",
      severity: "WARNING",
      deviceId: deviceId || null,
      nowMs,
      details: { action: "joinHousehold" }
    });
  }

  // Every device re-joins on each app start; only a new member or a role change
  // is an audit event (otherwise each start would write a document).
  if (txResult.roleChanged) {
    await recordSecurityEvent(db, code, auth, {
      event: "household_join",
      outcome: "allowed",
      severity: "INFO",
      deviceId: txResult.effectiveDeviceId || null,
      nowMs,
      details: { role: txResult.role, alreadyMember: txResult.alreadyMember }
    });
  }
  return { joined: true, alreadyMember: txResult.alreadyMember, role: txResult.role };
}

export async function handleAddParent(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number = Date.now()
) {
  const actorDeviceId = String(args.actorDeviceId || args.deviceId || "").trim() || null;
  if (isRetiredSharedHouseholdCode(code)) {
    logSecurityEvent(code, auth, {
      event: "retired_household_code",
      outcome: "denied",
      severity: "WARNING",
      deviceId: actorDeviceId,
      nowMs,
      details: { action: "addParent", reason: "retired_shared_household_code" }
    });
    throw new HttpsError("failed-precondition", RETIRED_SHARED_HOUSEHOLD_MESSAGE);
  }
  if (!isRealAccount(auth)) {
    throw new HttpsError("permission-denied", "Sign in with a parent account to manage parents");
  }

  const hRef = householdRef(db, code);
  const memRef = hRef.collection("members").doc(auth.uid);
  const sessRef = hRef.collection("parent_sessions").doc(auth.uid);
  const [[hPreSnap], [memSnap, sessSnap]] = await Promise.all([
    db.getAll(hRef, { fieldMask: ["ledgerMode", "revokedUids", "parentUids", "parentEmails"] }),
    db.getAll(memRef, sessRef)
  ]);
  if (!hPreSnap.exists) {
    throw new HttpsError("not-found", "Household not found");
  }
  const hPreData = hPreSnap.data() || {};
  const ledgerMode = String(hPreData.ledgerMode || "legacy");
  if (ledgerMode === "legacy") {
    const revokedUids: string[] = Array.isArray(hPreData.revokedUids) ? hPreData.revokedUids : [];
    const allowedLegacyParent = !revokedUids.includes(auth.uid) && isGoogleParentFromSnapshot(hPreSnap, auth);
    if (!allowedLegacyParent) {
      throw new HttpsError("permission-denied", "Only a parent can manage parents");
    }
  } else {
    assertRealParentSessionSnapshots(auth, memSnap, sessSnap, nowMs);
  }

  const rawEmail = String(args.email || "").trim().toLowerCase();
  if (!rawEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) || rawEmail.length > 254) {
    throw new HttpsError("invalid-argument", "Please provide a valid parent email address");
  }
  const displayName = String(args.displayName || "").trim().slice(0, 80) || rawEmail.split("@")[0] || "Parent Admin";
  // The owner is whoever created the household; an invite never makes another owner.
  const role = "admin";
  const nowIso = new Date(nowMs).toISOString();
  const emailLinkRef = db.collection("user_households").doc(sanitizeEmailKey(rawEmail));

  const result = await db.runTransaction(async (tx) => {
    const hSnap = await tx.get(hRef);
    if (!hSnap.exists) {
      throw new HttpsError("not-found", "Household not found");
    }
    const hData = hSnap.data() || {};
    const existingParents: Array<Record<string, unknown>> = Array.isArray(hData.parents) ? [...hData.parents] : [];
    const existingEmails: string[] = Array.isArray(hData.parentEmails) ? [...hData.parentEmails] : [];
    const existingPending: string[] = Array.isArray(hData.pendingParentEmails) ? [...hData.pendingParentEmails] : [];
    const existingUids: string[] = Array.isArray(hData.parentUids) ? [...hData.parentUids] : [];

    // If a legacy/new household has no parents array yet, seed the calling parent so count stays accurate.
    const callerEmail = (auth.email || "").trim().toLowerCase();
    const callerMatchesExisting = existingUids.includes(auth.uid) || (
      auth.emailVerified === true && callerEmail.length > 0 &&
      existingEmails.some((e) => String(e || "").trim().toLowerCase() === callerEmail)
    );
    if (existingParents.length === 0 && callerMatchesExisting) {
      existingParents.push({
        uid: auth.uid,
        email: callerEmail,
        displayName: callerEmail ? callerEmail.split("@")[0] : "Household Owner",
        role: "owner",
        status: "active",
        addedAt: nowIso
      });
    }

    const alreadyExists = existingParents.some(
      (p) => p && typeof p === "object" && String(p.email || "").trim().toLowerCase() === rawEmail
    );
    if (alreadyExists) {
      throw new HttpsError("already-exists", "This parent is already added to the household");
    }

    const newParent = {
      uid: null,
      email: rawEmail,
      displayName,
      role,
      status: "pending",
      addedAt: nowIso,
      addedByUid: auth.uid
    };

    const nextParents = [...existingParents, newParent];
    const hasPending = existingPending.some((e) => String(e || "").trim().toLowerCase() === rawEmail);
    const nextPending = hasPending ? existingPending : [...existingPending, rawEmail];

    tx.update(hRef, {
      parents: nextParents,
      pendingParentEmails: nextPending,
      updatedAt: nowIso
    });

    // Only this function writes email index docs; drop any userId an older client left on it.
    tx.set(emailLinkRef, {
      email: rawEmail,
      displayName,
      householdCode: code,
      invitedByUid: auth.uid,
      status: "pending",
      userId: FieldValue.delete(),
      updatedAt: nowIso
    }, { merge: true });

    return {
      added: true,
      parent: newParent,
      parents: nextParents,
      parentEmails: existingEmails,
      pendingParentEmails: nextPending
    };
  });

  await recordSecurityEvent(db, code, auth, {
    event: "parent_added",
    outcome: "allowed",
    severity: "WARNING",
    deviceId: actorDeviceId,
    nowMs,
    details: {
      role,
      status: "pending",
      totalParents: result.parents.length,
      pendingCount: result.pendingParentEmails.length
    }
  });

  return result;
}

export async function handleRemoveParent(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number = Date.now()
) {
  await requireRealParentSession(db, code, auth, nowMs);

  const targetUidArg = String(args.uid || args.targetUid || "").trim();
  const targetEmailArg = String(args.email || "").trim().toLowerCase();
  const targetIdArg = String(args.targetId || "").trim();
  if (!targetUidArg && !targetEmailArg && !targetIdArg) {
    throw new HttpsError("invalid-argument", "Target parent uid or email is required");
  }

  const actorDeviceId = String(args.actorDeviceId || args.deviceId || "").trim() || null;
  const nowIso = new Date(nowMs).toISOString();
  const hRef = householdRef(db, code);

  const txResult = await db.runTransaction(async (tx) => {
    const hSnap = await tx.get(hRef);
    if (!hSnap.exists) {
      throw new HttpsError("not-found", "Household not found");
    }
    const hData = hSnap.data() || {};
    const existingParents: Array<Record<string, unknown>> = Array.isArray(hData.parents) ? hData.parents : [];
    const existingUids: string[] = Array.isArray(hData.parentUids) ? hData.parentUids : [];
    const existingEmails: string[] = Array.isArray(hData.parentEmails) ? hData.parentEmails : [];
    const existingPending: string[] = Array.isArray(hData.pendingParentEmails) ? hData.pendingParentEmails : [];
    const existingRevokedUids: string[] = Array.isArray(hData.revokedUids) ? hData.revokedUids : [];

    if (existingParents.length <= 1) {
      throw new HttpsError("failed-precondition", "Cannot remove the last remaining parent administrator");
    }

    const targetIndex = existingParents.findIndex((p) => {
      if (!p || typeof p !== "object") return false;
      const pUid = String(p.uid || "").trim();
      const pEmail = String(p.email || "").trim().toLowerCase();
      if (targetUidArg && pUid && pUid === targetUidArg) return true;
      if (targetEmailArg && pEmail && pEmail === targetEmailArg) return true;
      if (targetIdArg && ((pUid && pUid === targetIdArg) || (pEmail && pEmail === targetIdArg.toLowerCase()))) {
        return true;
      }
      return false;
    });

    if (targetIndex === -1) {
      throw new HttpsError("not-found", "Parent administrator not found in household");
    }

    const target = existingParents[targetIndex];
    const targetUid = String(target.uid || targetUidArg || "").trim();
    const targetEmail = String(target.email || targetEmailArg || "").trim().toLowerCase();
    const targetRole = String(target.role || "admin");
    // Only an owner can remove an owner, and the last owner always stays.
    if (target.role === "owner") {
      const caller = existingParents.find((p) => p && typeof p === "object" && String(p.uid || "") === auth.uid);
      if (!caller || caller.role !== "owner") {
        return {
          status: "owner_removal_denied" as const,
          targetUid: targetUid || null,
          targetRole
        };
      }
      const owners = existingParents.filter((p) => p && typeof p === "object" && p.role === "owner");
      if (owners.length <= 1) {
        throw new HttpsError("failed-precondition", "The household needs at least one owner");
      }
    }
    const isRealTargetUid = Boolean(targetUid && !targetUid.startsWith("parent_"));

    const emailLinkRef = targetEmail
      ? db.collection("user_households").doc(sanitizeEmailKey(targetEmail))
      : null;
    const uidLinkRef = isRealTargetUid
      ? db.collection("user_households").doc(targetUid)
      : null;

    // Firestore transactions require all reads before writes
    const emailLinkSnap = emailLinkRef ? await tx.get(emailLinkRef) : null;
    const uidLinkSnap = uidLinkRef ? await tx.get(uidLinkRef) : null;

    const nextParents = existingParents.filter((_, idx) => idx !== targetIndex);
    if (nextParents.length === 0) {
      throw new HttpsError("failed-precondition", "Cannot remove the last remaining parent administrator");
    }

    const uidsToDrop = new Set<string>();
    if (targetUid) uidsToDrop.add(targetUid);
    if (targetEmail) uidsToDrop.add(legacyParentPlaceholderId(targetEmail));

    const nextParentUids = existingUids.filter((id) => !uidsToDrop.has(id));
    const nextParentEmails = targetEmail
      ? existingEmails.filter((e) => String(e || "").trim().toLowerCase() !== targetEmail)
      : existingEmails;

    const nextPending = targetEmail
      ? existingPending.filter((e) => String(e || "").trim().toLowerCase() !== targetEmail)
      : existingPending;
    // A removed parent can't rejoin with the household code (a fresh invite lifts this).
    const nextRevokedUids = isRealTargetUid
      ? Array.from(new Set([...existingRevokedUids, targetUid])).slice(-150)
      : existingRevokedUids;

    tx.update(hRef, {
      parents: nextParents,
      parentUids: nextParentUids,
      parentEmails: nextParentEmails,
      pendingParentEmails: nextPending,
      revokedUids: nextRevokedUids,
      updatedAt: nowIso
    });

    if (isRealTargetUid) {
      tx.delete(hRef.collection("members").doc(targetUid));
      tx.delete(hRef.collection("parent_sessions").doc(targetUid));
    }

    if (emailLinkRef && emailLinkSnap?.exists) {
      const linkedCode = String(emailLinkSnap.data()?.householdCode || "").trim().toUpperCase();
      if (linkedCode === code) {
        tx.delete(emailLinkRef);
      }
    }

    if (uidLinkRef && uidLinkSnap?.exists) {
      const linkedCode = String(uidLinkSnap.data()?.householdCode || "").trim().toUpperCase();
      if (linkedCode === code) {
        tx.delete(uidLinkRef);
      }
    }

    return {
      status: "removed" as const,
      targetUid: isRealTargetUid ? targetUid : null,
      targetRole,
      revokedUidsUpdated: isRealTargetUid,
      parents: nextParents,
      parentUids: nextParentUids,
      parentEmails: nextParentEmails
    };
  });

  if (txResult.status === "owner_removal_denied") {
    await recordSecurityEvent(db, code, auth, {
      event: "parent_removed",
      outcome: "denied",
      severity: "WARNING",
      deviceId: actorDeviceId,
      nowMs,
      details: {
        reason: "owner_removal_requires_owner",
        targetUid: txResult.targetUid,
        targetRole: txResult.targetRole
      }
    });
    throw markSecurityAudited(new HttpsError("permission-denied", "Only the household owner can remove an owner"));
  }

  await recordSecurityEvent(db, code, auth, {
    event: "parent_removed",
    outcome: "allowed",
    severity: "WARNING",
    deviceId: actorDeviceId,
    nowMs,
    details: {
      targetUid: txResult.targetUid,
      targetRole: txResult.targetRole,
      revokedUids: txResult.revokedUidsUpdated && txResult.targetUid ? [txResult.targetUid] : [],
      revokedUidsUpdated: txResult.revokedUidsUpdated,
      remainingParents: txResult.parents.length
    }
  });

  return {
    removed: true,
    parents: txResult.parents,
    parentUids: txResult.parentUids,
    parentEmails: txResult.parentEmails
  };
}

export async function handleRevokeDevice(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number = Date.now()
) {
  const targetUid = String(args.targetUid || "").trim();
  const targetDeviceId = String(args.deviceId || "").trim();
  const hRef = householdRef(db, code);
  const memRef = hRef.collection("members").doc(auth.uid);
  const sessRef = hRef.collection("parent_sessions").doc(auth.uid);
  const shouldQueryDeviceMembers = Boolean(targetDeviceId) && targetUid !== auth.uid;

  const [[memSnap, sessSnap], [hSnap], membersSnap] = await Promise.all([
    db.getAll(memRef, sessRef),
    db.getAll(hRef, { fieldMask: ["revokedDeviceIds", "revokedUids"] }),
    shouldQueryDeviceMembers
      ? hRef.collection("members").where("deviceId", "==", targetDeviceId).get()
      : Promise.resolve(null)
  ]);

  assertMemberSnapshot(memSnap);
  assertParentSessionSnapshot(sessSnap, nowMs);
  if (!targetUid && !targetDeviceId) {
    throw new HttpsError("invalid-argument", "targetUid or deviceId is required");
  }
  if (targetUid && targetUid === auth.uid) {
    throw new HttpsError("invalid-argument", "Cannot revoke the device you are using");
  }

  const batch = db.batch();
  // The uid is what Firebase Auth vouches for; a deviceId is whatever the
  // device said when it joined. Block by uid so a revoked tablet can't rejoin
  // by sending a new deviceId.
  const uidsToRevoke = new Set<string>();
  if (targetUid) uidsToRevoke.add(targetUid);
  if (membersSnap) {
    membersSnap.forEach((docSnap) => {
      if (docSnap.id !== auth.uid) uidsToRevoke.add(docSnap.id);
    });
  }
  for (const uid of uidsToRevoke) {
    batch.delete(hRef.collection("members").doc(uid));
    batch.delete(hRef.collection("parent_sessions").doc(uid));
  }

  const prevDevices: string[] = Array.isArray(hSnap.data()?.revokedDeviceIds) ? hSnap.data()?.revokedDeviceIds : [];
  const prevUids: string[] = Array.isArray(hSnap.data()?.revokedUids) ? hSnap.data()?.revokedUids : [];
  const householdUpdate: Record<string, unknown> = {
    revokedDeviceIds: targetDeviceId ? Array.from(new Set([...prevDevices, targetDeviceId])).slice(-150) : prevDevices,
    revokedUids: Array.from(new Set([...prevUids, ...uidsToRevoke])).slice(-150)
  };
  if (targetDeviceId && !/[.~*/[\]]/.test(targetDeviceId)) {
    householdUpdate[`devices.${targetDeviceId}.revoked`] = true;
    householdUpdate[`devices.${targetDeviceId}.revokedAt`] = new Date(nowMs).toISOString();
  }
  batch.update(hRef, householdUpdate);

  await batch.commit();
  await recordSecurityEvent(db, code, auth, {
    event: "device_revoke",
    outcome: "allowed",
    severity: "WARNING",
    deviceId: String(args.actorDeviceId || "").trim() || null,
    nowMs,
    details: {
      targetUid: targetUid || null,
      targetDeviceId: targetDeviceId || null,
      revokedUidCount: uidsToRevoke.size,
      revokedUids: Array.from(uidsToRevoke)
    }
  });
  return { revoked: true };
}

export async function handleGetParentPinStatus(
  db: Firestore,
  code: string,
  auth: AuthContext
): Promise<{ pinConfigured: boolean }> {
  const hRef = householdRef(db, code);
  const memRef = hRef.collection("members").doc(auth.uid);
  const authRef = hRef.collection("private").doc("parentAuth");
  const [memSnap, authSnap] = await db.getAll(memRef, authRef);
  assertMemberSnapshot(memSnap);
  const pinHash = authSnap.exists ? String(authSnap.data()?.pinHash || "").trim() : "";
  return { pinConfigured: pinHash.length > 0 };
}

export async function handleVerifyParentPin(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number = Date.now()
) {
  const pin = String(args.pin || "").trim();
  const hRef = householdRef(db, code);
  const memRef = hRef.collection("members").doc(auth.uid);
  const authRef = hRef.collection("private").doc("parentAuth");
  const sessRef = hRef.collection("parent_sessions").doc(auth.uid);
  const checkGoogleParent = isRealAccount(auth);

  const actorDeviceId = String(args.deviceId || "").trim() || null;

  // Phase 1: Batch-read membership, parentAuth, and (for real accounts only) projected household fields outside any transaction.
  const [[memSnap, authSnap], hSnap] = checkGoogleParent
    ? await Promise.all([
        db.getAll(memRef, authRef),
        db.getAll(hRef, { fieldMask: GOOGLE_PARENT_FIELD_MASK }).then(([snap]) => snap)
      ])
    : [await db.getAll(memRef, authRef), null];

  // Preserve exact error precedence before hashing:
  // 1) non-members get permission-denied before invalid-argument
  // 2) PIN format validation
  // 3) not_configured
  // 4) locked (respecting bypassLockout)
  assertMemberSnapshot(memSnap);
  if (!/^\d{4,8}$/.test(pin)) {
    throw new HttpsError("invalid-argument", "PIN must be 4 to 8 digits");
  }

  const bypassLockout = hSnap ? isGoogleParentFromSnapshot(hSnap, auth) : false;
  const getLockedUntilMs = (data: Record<string, unknown>): number => (
    data.lockedUntil instanceof Timestamp
      ? data.lockedUntil.toMillis()
      : (typeof data.lockedUntil === "number" ? data.lockedUntil : 0)
  );

  type VerifyResult =
    | { status: "not_configured" }
    | { status: "locked" }
    | { status: "just_locked"; failedAttempts: number }
    | { status: "wrong"; failedAttempts: number }
    | { status: "ok"; session: { expiresAtMs: number } };

  type CommitAttemptResult =
    | VerifyResult
    | { status: "pin_rotated"; pinHash: string; pinSalt: string };

  let result: VerifyResult | null = null;

  if (!authSnap.exists) {
    result = { status: "not_configured" };
  } else {
    const preData = authSnap.data() || {};
    if (!bypassLockout && getLockedUntilMs(preData) > nowMs) {
      result = { status: "locked" };
    } else {
      let expectedHash = String(preData.pinHash || "");
      let expectedSalt = String(preData.pinSalt || "");

      // Phase 2 & 3: Derive scrypt asynchronously outside the transaction, then commit inside a short transaction.
      // If pinHash or pinSalt rotated concurrently, abort the stale result and re-verify once against fresh values.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const ok = await verifyPinHash(pin, expectedHash, expectedSalt);

        const txResult: CommitAttemptResult = await db.runTransaction(async (tx) => {
          const freshSnap = await tx.get(authRef);
          if (!freshSnap.exists) {
            return { status: "not_configured" as const };
          }
          const data = freshSnap.data() || {};
          if (!bypassLockout && getLockedUntilMs(data) > nowMs) {
            return { status: "locked" as const };
          }

          const freshHash = String(data.pinHash || "");
          const freshSalt = String(data.pinSalt || "");
          if (freshHash !== expectedHash || freshSalt !== expectedSalt) {
            return { status: "pin_rotated" as const, pinHash: freshHash, pinSalt: freshSalt };
          }

          if (!ok) {
            const nextFails = (Number(data.failedAttempts) || 0) + 1;
            if (nextFails >= MAX_FAILED_ATTEMPTS) {
              tx.update(authRef, {
                failedAttempts: 0,
                lockedUntil: Timestamp.fromMillis(nowMs + LOCKOUT_DURATION_MS)
              });
              return { status: "just_locked" as const, failedAttempts: nextFails };
            }
            tx.update(authRef, { failedAttempts: nextFails });
            return { status: "wrong" as const, failedAttempts: nextFails };
          }

          tx.update(authRef, { failedAttempts: 0, lockedUntil: null });
          const { doc: sessionDoc, result: session } = buildParentSession(auth.uid, nowMs);
          tx.set(sessRef, sessionDoc);
          return { status: "ok" as const, session };
        });

        if (txResult.status === "pin_rotated") {
          if (attempt === 0) {
            expectedHash = txResult.pinHash;
            expectedSalt = txResult.pinSalt;
            continue;
          }
          throw new HttpsError("aborted", "Parent PIN changed during verification; please try again");
        }

        result = txResult;
        break;
      }
    }
  }

  if (!result) {
    throw new HttpsError("aborted", "Parent PIN changed during verification; please try again");
  }

  if (result.status === "not_configured") {
    await recordSecurityEvent(db, code, auth, {
      event: "pin_verify",
      outcome: "not_configured",
      severity: "WARNING",
      deviceId: actorDeviceId,
      nowMs
    });
    throw new HttpsError("failed-precondition", "Parent PIN is not configured");
  }
  if (result.status === "locked") {
    await recordSecurityEvent(db, code, auth, {
      event: "pin_verify",
      outcome: "locked",
      severity: "WARNING",
      deviceId: actorDeviceId,
      nowMs,
      details: { bypassLockout: false }
    });
    throw new HttpsError("resource-exhausted", "PIN entry is temporarily locked");
  }
  if (result.status === "just_locked") {
    await recordSecurityEvent(db, code, auth, {
      event: "pin_verify",
      outcome: "just_locked",
      severity: "WARNING",
      deviceId: actorDeviceId,
      nowMs,
      details: { failedAttempts: result.failedAttempts, lockoutDurationMs: LOCKOUT_DURATION_MS }
    });
    throw new HttpsError("resource-exhausted", "Too many wrong PIN attempts; locked for 15 minutes");
  }
  if (result.status === "ok") {
    await recordSecurityEvent(db, code, auth, {
      event: "pin_verify",
      outcome: "ok",
      severity: "INFO",
      deviceId: actorDeviceId,
      nowMs,
      details: { bypassLockout }
    });
    return { unlocked: true, ...result.session };
  }
  await recordSecurityEvent(db, code, auth, {
    event: "pin_verify",
    outcome: "wrong",
    severity: "WARNING",
    deviceId: actorDeviceId,
    nowMs,
    details: { failedAttempts: result.failedAttempts }
  });
  throw markSecurityAudited(new HttpsError("permission-denied", "Incorrect PIN"));
}

export async function handleSetParentPin(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number = Date.now()
) {
  const newPin = String(args.newPin || "").trim();
  const problem = parentPinProblem(newPin);
  if (problem) throw new HttpsError("invalid-argument", problem);

  const hRef = householdRef(db, code);
  const memRef = hRef.collection("members").doc(auth.uid);
  const authRef = hRef.collection("private").doc("parentAuth");
  const sessRef = hRef.collection("parent_sessions").doc(auth.uid);
  const checkGoogleParent = isRealAccount(auth);

  const [[memSnap, existing, sessSnap], hSnap] = checkGoogleParent
    ? await Promise.all([
        db.getAll(memRef, authRef, sessRef),
        db.getAll(hRef, { fieldMask: GOOGLE_PARENT_FIELD_MASK }).then(([snap]) => snap)
      ])
    : [await db.getAll(memRef, authRef, sessRef), null];

  assertMemberSnapshot(memSnap);
  const googleParent = hSnap ? isGoogleParentFromSnapshot(hSnap, auth) : false;
  const isFirstClaim = !(existing.exists && existing.data()?.pinHash);
  if (!googleParent && !isFirstClaim) {
    // First-time setup on the family tablet: no PIN exists yet, so any member
    // may set the first one (as in legacy mode). Changing an existing PIN needs
    // the current one (a parent session) or a real parent account.
    assertParentSessionSnapshot(sessSnap, nowMs);
  }

  const { hash, salt } = await hashPin(newPin);
  const { doc: sessionDoc, result: session } = buildParentSession(auth.uid, nowMs);
  await Promise.all([
    authRef.set({
      pinHash: hash,
      pinSalt: salt,
      algo: "scrypt",
      failedAttempts: 0,
      lockedUntil: null,
      updatedAt: Timestamp.fromMillis(nowMs)
    }),
    sessRef.set(sessionDoc)
  ]);

  await recordSecurityEvent(db, code, auth, {
    event: isFirstClaim ? "pin_first_claim" : "pin_change",
    outcome: "allowed",
    severity: isFirstClaim ? "WARNING" : "INFO",
    deviceId: String(args.deviceId || "").trim() || null,
    nowMs,
    details: { isFirstClaim, googleParent }
  });

  return { updated: true, ...session };
}
