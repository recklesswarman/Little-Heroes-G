import crypto from "node:crypto";
import { Firestore, Timestamp } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";

export const PIN_SESSION_TTL_MS = 20 * 60 * 1000;
export const LOCKOUT_DURATION_MS = 15 * 60 * 1000;
export const MAX_FAILED_ATTEMPTS = 5;
export const INVITE_TOKEN_TTL_MS = 15 * 60 * 1000;
export const MIN_INVITE_TTL_MS = 60 * 1000;
export const MAX_INVITE_TTL_MS = 60 * 60 * 1000;
export const MAX_ACTIVE_INVITES = 20;

export interface AuthContext {
  uid: string;
  email?: string | null;
  emailVerified?: boolean;
  // Firebase sign-in provider (token.firebase.sign_in_provider), e.g. "google.com"
  // or "anonymous". Unknown is treated like anonymous.
  signInProvider?: string | null;
}

// A shared family tablet signs in anonymously, so anything it can claim by
// itself (being in parentUids, or a bare uid) proves nothing. Only a real
// account sign-in counts as the parent's own identity.
export function isRealAccount(auth: AuthContext): boolean {
  const p = String(auth.signInProvider || "");
  return p !== "" && p !== "anonymous" && p !== "custom";
}

export function normalizeCode(raw: unknown): string {
  const code = String(raw || "").trim().toUpperCase();
  if (!/^[A-Za-z0-9_-]{4,32}$/.test(code)) {
    throw new HttpsError("invalid-argument", "Invalid household code");
  }
  return code;
}

export function hashPin(pin: string, saltHex?: string): { hash: string; salt: string } {
  const salt = saltHex || crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(pin, salt, 64);
  return { hash: derived.toString("hex"), salt };
}

export function verifyPinHash(pin: string, storedHash: string, storedSalt: string): boolean {
  const { hash } = hashPin(pin, storedSalt);
  const a = Buffer.from(hash, "hex");
  const b = Buffer.from(storedHash, "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function householdRef(db: Firestore, code: string) {
  return db.collection("households").doc(code);
}

export async function isGoogleParent(
  db: Firestore,
  code: string,
  auth: AuthContext
): Promise<boolean> {
  const snap = await householdRef(db, code).get();
  if (!snap.exists) return false;
  const data = snap.data() || {};
  if (!isRealAccount(auth)) return false;
  const parentUids: string[] = Array.isArray(data.parentUids) ? data.parentUids : [];
  if (parentUids.includes(auth.uid)) return true;
  if (auth.emailVerified && auth.email && Array.isArray(data.parentEmails)) {
    return data.parentEmails.includes(auth.email);
  }
  return false;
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

function assertMemberSnapshot(memSnap: FirebaseFirestore.DocumentSnapshot): FirebaseFirestore.DocumentData {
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

export async function requireLedgerAccess(
  db: Firestore,
  code: string,
  auth: AuthContext,
  options: { requireParent?: boolean; nowMs?: number } = {}
): Promise<FirebaseFirestore.DocumentData> {
  const { requireParent = false, nowMs = Date.now() } = options;
  const hRef = householdRef(db, code);
  const memRef = hRef.collection("members").doc(auth.uid);
  if (requireParent) {
    const sessRef = hRef.collection("parent_sessions").doc(auth.uid);
    const [hSnap, memSnap, sessSnap] = await db.getAll(hRef, memRef, sessRef);
    assertAuthoritativeLedgerMode(hSnap);
    const memData = assertMemberSnapshot(memSnap);
    assertParentSessionSnapshot(sessSnap, nowMs);
    return memData;
  }
  const [hSnap, memSnap] = await db.getAll(hRef, memRef);
  assertAuthoritativeLedgerMode(hSnap);
  return assertMemberSnapshot(memSnap);
}

export async function issueParentSession(
  db: Firestore,
  code: string,
  uid: string,
  nowMs: number = Date.now()
): Promise<{ expiresAt: string; expiresAtMs: number }> {
  const expiresAtMs = nowMs + PIN_SESSION_TTL_MS;
  await householdRef(db, code).collection("parent_sessions").doc(uid).set({
    uid,
    expiresAt: Timestamp.fromMillis(expiresAtMs),
    issuedAt: Timestamp.fromMillis(nowMs)
  });
  return { expiresAt: new Date(expiresAtMs).toISOString(), expiresAtMs };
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
  return NaN;
}

export function hashInviteToken(token: string): Buffer {
  return crypto.createHash("sha256").update(token, "utf8").digest();
}

function isGoogleParentData(hData: FirebaseFirestore.DocumentData, auth: AuthContext): boolean {
  if (!isRealAccount(auth)) return false;
  const parentUids: string[] = Array.isArray(hData.parentUids) ? hData.parentUids : [];
  if (parentUids.includes(auth.uid)) return true;
  if (auth.emailVerified && auth.email && Array.isArray(hData.parentEmails)) {
    return hData.parentEmails.includes(auth.email);
  }
  return false;
}

async function requireParentOrGoogleParent(
  db: Firestore,
  code: string,
  auth: AuthContext,
  nowMs: number
): Promise<void> {
  const hSnap = await householdRef(db, code).get();
  if (!hSnap.exists) {
    throw new HttpsError("not-found", "Household not found");
  }
  const hData = hSnap.data() || {};
  const revokedUids: string[] = Array.isArray(hData.revokedUids) ? hData.revokedUids : [];
  if (revokedUids.includes(auth.uid)) {
    throw new HttpsError("permission-denied", "Device has been revoked");
  }
  if (isGoogleParentData(hData, auth)) {
    return;
  }
  await requireParentSession(db, code, auth, nowMs);
}

export async function handleCreateInviteToken(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number = Date.now()
) {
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

export async function handleJoinHousehold(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number = Date.now()
) {
  const deviceId = String(args.deviceId || "").trim();
  const deviceLabel = String(args.deviceLabel || "Hero Device").trim().slice(0, 80);
  const inviteToken = String(args.inviteToken || "").trim();
  const hRef = householdRef(db, code);
  const hSnap = await hRef.get();
  if (!hSnap.exists) {
    throw new HttpsError("not-found", "Household not found");
  }
  const hData = hSnap.data() || {};
  const revoked: string[] = Array.isArray(hData.revokedDeviceIds) ? hData.revokedDeviceIds : [];
  const revokedUids: string[] = Array.isArray(hData.revokedUids) ? hData.revokedUids : [];
  if ((deviceId && revoked.includes(deviceId)) || revokedUids.includes(auth.uid)) {
    throw new HttpsError("permission-denied", "Device has been revoked");
  }

  const parentUids: string[] = Array.isArray(hData.parentUids) ? hData.parentUids : [];
  const role = isRealAccount(auth) && parentUids.includes(auth.uid) ? "parent" : "device";
  const nowTs = Timestamp.fromMillis(nowMs);
  const memRef = hRef.collection("members").doc(auth.uid);
  const existing = await memRef.get();

  if (existing.exists) {
    await memRef.update({
      deviceId: deviceId || existing.data()?.deviceId || "",
      deviceLabel,
      role,
      lastSeenAt: nowTs
    });
    return { joined: true, alreadyMember: true, role };
  }

  if (isGoogleParentData(hData, auth)) {
    await memRef.set({
      uid: auth.uid,
      role,
      deviceId,
      deviceLabel,
      joinedAt: nowTs,
      lastSeenAt: nowTs
    });
    return { joined: true, alreadyMember: false, role };
  }

  if (!inviteToken) {
    throw new HttpsError("permission-denied", "An invite token from a parent is required to join this household");
  }

  const providedHashBuf = hashInviteToken(inviteToken);
  const invitesRef = hRef.collection("private").doc("invites");

  return db.runTransaction(async (tx) => {
    const txHSnap = await tx.get(hRef);
    if (!txHSnap.exists) {
      throw new HttpsError("not-found", "Household not found");
    }
    const txHData = txHSnap.data() || {};
    const txRevoked: string[] = Array.isArray(txHData.revokedDeviceIds) ? txHData.revokedDeviceIds : [];
    const txRevokedUids: string[] = Array.isArray(txHData.revokedUids) ? txHData.revokedUids : [];
    if ((deviceId && txRevoked.includes(deviceId)) || txRevokedUids.includes(auth.uid)) {
      throw new HttpsError("permission-denied", "Device has been revoked");
    }

    const txMemSnap = await tx.get(memRef);
    if (txMemSnap.exists) {
      tx.update(memRef, {
        deviceId: deviceId || txMemSnap.data()?.deviceId || "",
        deviceLabel,
        role,
        lastSeenAt: nowTs
      });
      return { joined: true, alreadyMember: true, role };
    }

    const invitesSnap = await tx.get(invitesRef);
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
      throw new HttpsError("permission-denied", "Invalid, expired, or already-used invite token");
    }

    const matched = tokens[matchedId];
    const expMs = parseTimestampMs(matched.expiresAt);
    if (matched.usedAt || matched.revokedAt || !Number.isFinite(expMs) || expMs <= nowMs) {
      throw new HttpsError("permission-denied", "Invalid, expired, or already-used invite token");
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
      ...(invitesSnap.data() || {}),
      tokens: updatedTokens,
      updatedAt: nowTs
    });

    tx.set(memRef, {
      uid: auth.uid,
      role,
      deviceId,
      deviceLabel,
      joinedAt: nowTs,
      lastSeenAt: nowTs
    });

    return { joined: true, alreadyMember: false, role };
  });
}

export async function handleRevokeDevice(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number = Date.now()
) {
  await requireParentSession(db, code, auth, nowMs);
  const targetUid = String(args.targetUid || "").trim();
  const targetDeviceId = String(args.deviceId || "").trim();
  if (!targetUid && !targetDeviceId) {
    throw new HttpsError("invalid-argument", "targetUid or deviceId is required");
  }

  const hRef = householdRef(db, code);
  const batch = db.batch();

  if (targetUid && targetUid === auth.uid) {
    throw new HttpsError("invalid-argument", "Cannot revoke the device you are using");
  }
  // The uid is what Firebase Auth vouches for; a deviceId is whatever the
  // device said when it joined. Block by uid so a revoked tablet can't rejoin
  // by sending a new deviceId.
  const uidsToRevoke = new Set<string>();
  if (targetUid) uidsToRevoke.add(targetUid);
  if (targetDeviceId) {
    const membersSnap = await hRef.collection("members").where("deviceId", "==", targetDeviceId).get();
    membersSnap.forEach((docSnap) => {
      if (docSnap.id !== auth.uid) uidsToRevoke.add(docSnap.id);
    });
  }
  for (const uid of uidsToRevoke) {
    batch.delete(hRef.collection("members").doc(uid));
    batch.delete(hRef.collection("parent_sessions").doc(uid));
  }

  const hSnap = await hRef.get();
  const prevDevices: string[] = Array.isArray(hSnap.data()?.revokedDeviceIds) ? hSnap.data()?.revokedDeviceIds : [];
  const prevUids: string[] = Array.isArray(hSnap.data()?.revokedUids) ? hSnap.data()?.revokedUids : [];
  batch.update(hRef, {
    revokedDeviceIds: targetDeviceId ? Array.from(new Set([...prevDevices, targetDeviceId])).slice(-150) : prevDevices,
    revokedUids: Array.from(new Set([...prevUids, ...uidsToRevoke])).slice(-150)
  });

  await batch.commit();
  return { revoked: true };
}

export async function handleVerifyParentPin(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number = Date.now()
) {
  await requireMember(db, code, auth);
  const pin = String(args.pin || "").trim();
  if (!/^\d{4,8}$/.test(pin)) {
    throw new HttpsError("invalid-argument", "PIN must be 4 to 8 digits");
  }

  const bypassLockout = await isGoogleParent(db, code, auth);
  const authRef = householdRef(db, code).collection("private").doc("parentAuth");

  const result = await db.runTransaction(async (tx) => {
    const authSnap = await tx.get(authRef);
    if (!authSnap.exists) {
      return { status: "not_configured" as const };
    }
    const data = authSnap.data() || {};
    const lockedUntilMs = data.lockedUntil instanceof Timestamp
      ? data.lockedUntil.toMillis()
      : (typeof data.lockedUntil === "number" ? data.lockedUntil : 0);

    if (!bypassLockout && lockedUntilMs > nowMs) {
      return { status: "locked" as const };
    }

    const ok = verifyPinHash(pin, String(data.pinHash || ""), String(data.pinSalt || ""));
    if (!ok) {
      const nextFails = (Number(data.failedAttempts) || 0) + 1;
      if (nextFails >= MAX_FAILED_ATTEMPTS) {
        tx.update(authRef, {
          failedAttempts: 0,
          lockedUntil: Timestamp.fromMillis(nowMs + LOCKOUT_DURATION_MS)
        });
        return { status: "just_locked" as const };
      }
      tx.update(authRef, { failedAttempts: nextFails });
      return { status: "wrong" as const };
    }

    tx.update(authRef, { failedAttempts: 0, lockedUntil: null });
    return { status: "ok" as const };
  });

  if (result.status === "not_configured") {
    throw new HttpsError("failed-precondition", "Parent PIN is not configured");
  }
  if (result.status === "locked") {
    throw new HttpsError("resource-exhausted", "PIN entry is temporarily locked");
  }
  if (result.status === "just_locked") {
    throw new HttpsError("resource-exhausted", "Too many wrong PIN attempts; locked for 15 minutes");
  }
  if (result.status === "ok") {
    const session = await issueParentSession(db, code, auth.uid, nowMs);
    return { unlocked: true, ...session };
  }
  throw new HttpsError("permission-denied", "Incorrect PIN");
}

export async function handleSetParentPin(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number = Date.now()
) {
  const newPin = String(args.newPin || "").trim();
  if (!/^\d{4,8}$/.test(newPin)) {
    throw new HttpsError("invalid-argument", "PIN must be 4 to 8 digits");
  }

  const authRef = householdRef(db, code).collection("private").doc("parentAuth");
  const googleParent = await isGoogleParent(db, code, auth);
  if (googleParent) {
    await requireMember(db, code, auth);
  } else {
    // First-time setup on the family tablet: no PIN exists yet, so any member
    // may set the first one (as in legacy mode). Changing an existing PIN needs
    // the current one (a parent session) or a real parent account.
    await requireMember(db, code, auth);
    const existing = await authRef.get();
    if (existing.exists && existing.data()?.pinHash) {
      await requireParentSession(db, code, auth, nowMs);
    }
  }

  const { hash, salt } = hashPin(newPin);
  await authRef.set({
    pinHash: hash,
    pinSalt: salt,
    algo: "scrypt",
    failedAttempts: 0,
    lockedUntil: null,
    updatedAt: Timestamp.fromMillis(nowMs)
  });

  return { updated: true };
}
