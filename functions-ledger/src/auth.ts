import crypto from "node:crypto";
import { Firestore, Timestamp } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { markSecurityAudited, recordSecurityEvent } from "./securityAudit";

export const PIN_SESSION_TTL_MS = 20 * 60 * 1000;
export const LOCKOUT_DURATION_MS = 15 * 60 * 1000;
export const MAX_FAILED_ATTEMPTS = 5;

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

export async function handleJoinHousehold(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number = Date.now()
) {
  const deviceId = String(args.deviceId || "").trim();
  const deviceLabel = String(args.deviceLabel || "Hero Device").trim().slice(0, 80);
  const hRef = householdRef(db, code);
  const hSnap = await hRef.get();
  if (!hSnap.exists) {
    throw new HttpsError("not-found", "Household not found");
  }
  const hData = hSnap.data() || {};
  const revoked: string[] = Array.isArray(hData.revokedDeviceIds) ? hData.revokedDeviceIds : [];
  const revokedUids: string[] = Array.isArray(hData.revokedUids) ? hData.revokedUids : [];
  const matchedByDeviceId = Boolean(deviceId && revoked.includes(deviceId));
  const matchedByUid = revokedUids.includes(auth.uid);
  if (matchedByDeviceId || matchedByUid) {
    await recordSecurityEvent(db, code, auth, {
      event: "household_join_revoked",
      outcome: "denied",
      severity: "WARNING",
      deviceId: deviceId || null,
      nowMs,
      details: { matchedByDeviceId, matchedByUid }
    });
    throw markSecurityAudited(new HttpsError("permission-denied", "Device has been revoked"));
  }

  const parentUids: string[] = Array.isArray(hData.parentUids) ? hData.parentUids : [];
  const role = isRealAccount(auth) && parentUids.includes(auth.uid) ? "parent" : "device";
  const nowTs = Timestamp.fromMillis(nowMs);
  const memRef = hRef.collection("members").doc(auth.uid);
  const existing = await memRef.get();

  if (existing.exists) {
    const effectiveDeviceId = deviceId || existing.data()?.deviceId || "";
    await memRef.update({
      deviceId: effectiveDeviceId,
      deviceLabel,
      role,
      lastSeenAt: nowTs
    });
    await recordSecurityEvent(db, code, auth, {
      event: "household_join",
      outcome: "allowed",
      severity: "INFO",
      deviceId: effectiveDeviceId || null,
      nowMs,
      details: { role, alreadyMember: true, deviceLabel }
    });
    return { joined: true, alreadyMember: true, role };
  }

  await memRef.set({
    uid: auth.uid,
    role,
    deviceId,
    deviceLabel,
    joinedAt: nowTs,
    lastSeenAt: nowTs
  });
  await recordSecurityEvent(db, code, auth, {
    event: "household_join",
    outcome: "allowed",
    severity: "INFO",
    deviceId: deviceId || null,
    nowMs,
    details: { role, alreadyMember: false, deviceLabel }
  });
  return { joined: true, alreadyMember: false, role };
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

  const actorDeviceId = String(args.deviceId || "").trim() || null;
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
        return { status: "just_locked" as const, failedAttempts: nextFails };
      }
      tx.update(authRef, { failedAttempts: nextFails });
      return { status: "wrong" as const, failedAttempts: nextFails };
    }

    tx.update(authRef, { failedAttempts: 0, lockedUntil: null });
    return { status: "ok" as const };
  });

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
    const session = await issueParentSession(db, code, auth.uid, nowMs);
    await recordSecurityEvent(db, code, auth, {
      event: "pin_verify",
      outcome: "ok",
      severity: "INFO",
      deviceId: actorDeviceId,
      nowMs,
      details: { bypassLockout }
    });
    return { unlocked: true, ...session };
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
  if (!/^\d{4,8}$/.test(newPin)) {
    throw new HttpsError("invalid-argument", "PIN must be 4 to 8 digits");
  }

  const authRef = householdRef(db, code).collection("private").doc("parentAuth");
  const googleParent = await isGoogleParent(db, code, auth);
  await requireMember(db, code, auth);
  const existing = await authRef.get();
  const isFirstClaim = !(existing.exists && existing.data()?.pinHash);
  if (!googleParent && !isFirstClaim) {
    // First-time setup on the family tablet: no PIN exists yet, so any member
    // may set the first one (as in legacy mode). Changing an existing PIN needs
    // the current one (a parent session) or a real parent account.
    await requireParentSession(db, code, auth, nowMs);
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

  await recordSecurityEvent(db, code, auth, {
    event: isFirstClaim ? "pin_first_claim" : "pin_change",
    outcome: "allowed",
    severity: isFirstClaim ? "WARNING" : "INFO",
    deviceId: String(args.deviceId || "").trim() || null,
    nowMs,
    details: { isFirstClaim, googleParent }
  });

  return { updated: true };
}
