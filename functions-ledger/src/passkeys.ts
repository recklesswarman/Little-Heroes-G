import { Firestore, Timestamp } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse
} from "@simplewebauthn/server";
import type {
  RegistrationResponseJSON,
  AuthenticationResponseJSON,
  AuthenticatorTransport
} from "@simplewebauthn/server";
import {
  AuthContext,
  LOCKOUT_DURATION_MS,
  MAX_FAILED_ATTEMPTS,
  assertMemberSnapshot,
  buildParentSession,
  householdRef,
  requireMember,
  requireParentSession
} from "./auth";
import { ANDROID_CERT_SHA256 } from "./core/androidApp.js";
import { markSecurityAudited, recordSecurityEvent, SecuritySeverity } from "./securityAudit";

const CHALLENGE_TTL_MS = 5 * 60 * 1000;

interface StoredCredential {
  id: string;
  publicKey: string; // base64url
  counter: number;
  transports?: AuthenticatorTransport[];
  label: string;
  rpId: string;
  createdAt: string;
  // The signed-in user (Firebase uid) that registered it: the only one who may list or remove it.
  // Passkeys registered before this field existed have none until their next sign-in fills it in.
  ownerUid?: string;
}

// The app is served from one canonical host (Firebase App Hosting); the old static hosts only
// redirect there, so a passkey can't be used on them. localhost is for development. The rpId and
// origin come from the device, so only accept these. LEDGER_PASSKEY_RP_IDS (comma-separated)
// overrides the list. (recklesswarman.github.io is deliberately not here: every GitHub Pages site
// of that account shares that host, so any of them could ask for the family's passkeys.)
export const DEFAULT_PASSKEY_RP_IDS = Object.freeze([
  "littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app",
  "localhost"
]);

function passkeysDocRef(db: Firestore, code: string) {
  return householdRef(db, code).collection("private").doc("passkeys");
}

/**
 * Reads and deletes the caller's pending challenge in one transaction, so a challenge can be
 * used once even when two finish calls race. Returns null when there is none.
 */
async function consumeChallenge(
  db: Firestore,
  code: string,
  uid: string
): Promise<FirebaseFirestore.DocumentData | null> {
  const chalRef = householdRef(db, code).collection("passkey_challenges").doc(uid);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(chalRef);
    if (!snap.exists) return null;
    tx.delete(chalRef);
    return snap.data() || {};
  });
}

/** The uid a credential was registered under, from the WebAuthn user handle (`${code}:${uid}`). */
function ownerUidFromUserHandle(code: string, userHandle: unknown): string {
  if (typeof userHandle !== "string" || !userHandle) return "";
  let decoded = "";
  try {
    decoded = Buffer.from(userHandle, "base64url").toString("utf8");
  } catch {
    return "";
  }
  const prefix = `${code}:`;
  return decoded.startsWith(prefix) ? decoded.slice(prefix.length) : "";
}

async function hasActiveParentSession(db: Firestore, code: string, uid: string, nowMs: number): Promise<boolean> {
  const snap = await householdRef(db, code).collection("parent_sessions").doc(uid).get();
  if (!snap.exists) return false;
  const expiresAt = snap.data()?.expiresAt;
  const expMs = expiresAt instanceof Timestamp
    ? expiresAt.toMillis()
    : (typeof expiresAt === "number" ? expiresAt : Date.parse(String(expiresAt || "")));
  return Number.isFinite(expMs) && expMs > nowMs;
}

/**
 * Who may see or remove a credential: the user who registered it. A credential from before
 * owners were recorded (no ownerUid) can be managed by any parent with an unlocked session,
 * as before, until its next sign-in records its owner.
 */
function canManageCredential(cred: StoredCredential, uid: string, parentSessionActive: boolean): boolean {
  if (cred.ownerUid) return cred.ownerUid === uid;
  return parentSessionActive;
}

function allowedRpIds(): Set<string> {
  const fromEnv = String(process.env.LEDGER_PASSKEY_RP_IDS || "")
    .split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return new Set(fromEnv.length ? fromEnv : DEFAULT_PASSKEY_RP_IDS);
}

/**
 * The Android app sends its signing key's hash as the origin. Android reports it from the
 * installed app itself, so only an app signed with one of our keys can have this origin.
 */
export function isOwnAndroidOrigin(origin: string, fingerprints: readonly string[] = ANDROID_CERT_SHA256): boolean {
  return fingerprints.some((fingerprint) => {
    const hash = Buffer.from(fingerprint.replace(/:/g, ""), "hex").toString("base64url");
    return origin === `android:apk-key-hash:${hash}`;
  });
}

function getRpParams(args: Record<string, unknown>): { rpId: string; expectedOrigin: string } {
  const rpId = String(args.rpId || "").trim().toLowerCase();
  const expectedOrigin = String(args.origin || "").trim();
  if (!rpId || !expectedOrigin) {
    throw new HttpsError("invalid-argument", "rpId and origin are required for passkeys");
  }
  if (!allowedRpIds().has(rpId)) {
    throw new HttpsError("permission-denied", "Passkeys are not allowed on this site");
  }
  if (expectedOrigin.startsWith("android:")) {
    if (rpId === "localhost" || !isOwnAndroidOrigin(expectedOrigin)) {
      throw new HttpsError("permission-denied", "Passkeys are not allowed in this app");
    }
    return { rpId, expectedOrigin };
  }
  let originHost = "";
  let originProto = "";
  try {
    const u = new URL(expectedOrigin);
    originHost = u.hostname.toLowerCase();
    originProto = u.protocol;
  } catch {
    throw new HttpsError("invalid-argument", "origin must be a URL");
  }
  const secure = originProto === "https:" || (originProto === "http:" && rpId === "localhost");
  if (!secure || originHost !== rpId) {
    throw new HttpsError("permission-denied", "origin does not match the passkey site");
  }
  return { rpId, expectedOrigin };
}

export async function handlePasskeyRegisterBegin(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number = Date.now()
) {
  await requireParentSession(db, code, auth, nowMs);
  const { rpId } = getRpParams(args);

  const passkeysSnap = await householdRef(db, code).collection("private").doc("passkeys").get();
  const credentialsMap: Record<string, StoredCredential> = passkeysSnap.data()?.credentials || {};
  // Only the caller's own: another sign-in's passkey can't be listed or removed by them, so it must
  // not keep them from making one on the same phone.
  const excludeCredentials = Object.values(credentialsMap)
    .filter((c) => c.rpId === rpId && c.ownerUid === auth.uid)
    .map((c) => ({ id: c.id, transports: c.transports }));

  const options = await generateRegistrationOptions({
    rpName: "Little Hero Adventures",
    rpID: rpId,
    userName: `parent-${code}`,
    userID: new Uint8Array(Buffer.from(`${code}:${auth.uid}`)),
    attestationType: "none",
    authenticatorSelection: {
      userVerification: "required",
      residentKey: "preferred"
    },
    excludeCredentials
  });

  await householdRef(db, code).collection("passkey_challenges").doc(auth.uid).set({
    challenge: options.challenge,
    kind: "register",
    rpId,
    expiresAt: Timestamp.fromMillis(nowMs + CHALLENGE_TTL_MS)
  });

  return { options };
}

export async function handlePasskeyRegisterFinish(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number = Date.now(),
  verifyImpl = verifyRegistrationResponse
) {
  await requireParentSession(db, code, auth, nowMs);
  const { rpId, expectedOrigin } = getRpParams(args);
  const response = args.response as RegistrationResponseJSON;
  const label = String(args.label || "Parent Device").trim().slice(0, 80);
  const actorDeviceId = String(args.deviceId || "").trim() || null;
  if (!response) {
    throw new HttpsError("invalid-argument", "WebAuthn registration response is required");
  }

  // Single-use: consumed (read + deleted atomically) before anything else is checked.
  const chalData = await consumeChallenge(db, code, auth.uid);
  if (!chalData) {
    await recordSecurityEvent(db, code, auth, {
      event: "passkey_register_failed",
      outcome: "denied",
      severity: "WARNING",
      deviceId: actorDeviceId,
      nowMs,
      details: { rpId, reason: "no_pending_challenge" }
    });
    throw new HttpsError("failed-precondition", "No pending registration challenge");
  }

  const expMs = chalData.expiresAt instanceof Timestamp ? chalData.expiresAt.toMillis() : 0;
  if (chalData.kind !== "register" || chalData.rpId !== rpId || expMs <= nowMs) {
    await recordSecurityEvent(db, code, auth, {
      event: "passkey_register_failed",
      outcome: "denied",
      severity: "WARNING",
      deviceId: actorDeviceId,
      nowMs,
      details: { rpId, reason: "challenge_expired_or_invalid" }
    });
    throw new HttpsError("failed-precondition", "Registration challenge expired or invalid");
  }

  let verification;
  try {
    verification = await verifyImpl({
      response,
      expectedChallenge: String(chalData.challenge),
      expectedOrigin,
      expectedRPID: rpId,
      requireUserVerification: true
    });
  } catch (err) {
    await recordSecurityEvent(db, code, auth, {
      event: "passkey_register_failed",
      outcome: "denied",
      severity: "WARNING",
      deviceId: actorDeviceId,
      nowMs,
      details: { rpId, reason: "verification_error" }
    });
    throw err;
  }

  if (!verification.verified || !verification.registrationInfo) {
    await recordSecurityEvent(db, code, auth, {
      event: "passkey_register_failed",
      outcome: "denied",
      severity: "WARNING",
      deviceId: actorDeviceId,
      nowMs,
      details: { rpId, reason: "verification_unverified" }
    });
    throw markSecurityAudited(new HttpsError("permission-denied", "Passkey registration verification failed"));
  }

  const { credential } = verification.registrationInfo;
  const credEntry: StoredCredential = {
    id: credential.id,
    publicKey: Buffer.from(credential.publicKey).toString("base64url"),
    counter: credential.counter,
    transports: credential.transports as AuthenticatorTransport[] | undefined,
    label,
    rpId,
    createdAt: new Date(nowMs).toISOString(),
    ownerUid: auth.uid
  };

  const passkeysRef = passkeysDocRef(db, code);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(passkeysRef);
    const existing: Record<string, StoredCredential> = snap.data()?.credentials || {};
    const prior = existing[credential.id];
    if (prior && prior.ownerUid && prior.ownerUid !== auth.uid) {
      throw new HttpsError("already-exists", "This passkey is already registered to another parent");
    }
    existing[credential.id] = credEntry;
    tx.set(passkeysRef, { credentials: existing }, { merge: true });
  });

  await recordSecurityEvent(db, code, auth, {
    event: "passkey_register",
    outcome: "allowed",
    severity: "INFO",
    deviceId: actorDeviceId,
    nowMs,
    details: { credentialId: credential.id, rpId, label }
  });

  return { registered: true, credentialId: credential.id, label };
}

export async function handlePasskeyAuthBegin(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number = Date.now()
) {
  await requireMember(db, code, auth);
  const { rpId } = getRpParams(args);

  const passkeysSnap = await householdRef(db, code).collection("private").doc("passkeys").get();
  const passkeysData = passkeysSnap.data() || {};
  const lockedUntilMs = passkeysData.lockedUntil instanceof Timestamp
    ? passkeysData.lockedUntil.toMillis()
    : 0;
  if (lockedUntilMs > nowMs) {
    throw new HttpsError("resource-exhausted", "Passkey unlock is temporarily locked");
  }

  const credentialsMap: Record<string, StoredCredential> = passkeysData.credentials || {};
  const allowCredentials = Object.values(credentialsMap)
    .filter((c) => c.rpId === rpId)
    .map((c) => ({ id: c.id, transports: c.transports }));

  if (allowCredentials.length === 0) {
    throw new HttpsError("failed-precondition", "No passkeys registered for this address");
  }

  const options = await generateAuthenticationOptions({
    rpID: rpId,
    userVerification: "required",
    allowCredentials
  });

  await householdRef(db, code).collection("passkey_challenges").doc(auth.uid).set({
    challenge: options.challenge,
    kind: "authenticate",
    rpId,
    expiresAt: Timestamp.fromMillis(nowMs + CHALLENGE_TTL_MS)
  });

  return { options };
}

export async function handlePasskeyAuthFinish(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number = Date.now(),
  verifyImpl = verifyAuthenticationResponse
) {
  const hRef = householdRef(db, code);
  const memRef = hRef.collection("members").doc(auth.uid);
  const passkeysRef = passkeysDocRef(db, code);
  const chalRef = hRef.collection("passkey_challenges").doc(auth.uid);
  const sessRef = hRef.collection("parent_sessions").doc(auth.uid);
  const actorDeviceId = String(args.deviceId || "").trim() || null;

  // Batch membership check, passkeys lookup, and single-use challenge consumption into one transaction.
  const preflight = await db.runTransaction(async (tx) => {
    const [memSnap, passkeysSnap, chalSnap] = await tx.getAll(memRef, passkeysRef, chalRef);
    // Preserve error precedence: non-members get permission-denied before invalid-argument.
    assertMemberSnapshot(memSnap);

    const { rpId, expectedOrigin } = getRpParams(args);
    const response = args.response as AuthenticationResponseJSON;
    if (!response || !response.id) {
      throw new HttpsError("invalid-argument", "WebAuthn authentication response is required");
    }

    const passkeysData = passkeysSnap.data() || {};
    const lockedUntilMs = passkeysData.lockedUntil instanceof Timestamp
      ? passkeysData.lockedUntil.toMillis()
      : 0;
    if (lockedUntilMs > nowMs) {
      // Do not consume a pending challenge while locked.
      return { status: "locked" as const, rpId, expectedOrigin, response };
    }

    const chalData = chalSnap.exists ? (chalSnap.data() || {}) : null;
    if (chalSnap.exists) {
      tx.delete(chalRef);
    }
    return { status: "ready" as const, rpId, expectedOrigin, response, passkeysData, chalData };
  });

  const { rpId, expectedOrigin, response } = preflight;

  if (preflight.status === "locked") {
    await recordSecurityEvent(db, code, auth, {
      event: "passkey_auth",
      outcome: "locked",
      severity: "WARNING",
      deviceId: actorDeviceId,
      nowMs,
      details: { rpId, credentialId: response.id }
    });
    throw new HttpsError("resource-exhausted", "Passkey unlock is temporarily locked");
  }

  const recordPasskeyFailure = async (
    reason: string,
    extraDetails: Record<string, unknown> = {},
    overrides?: { event?: string; outcome?: string; severity?: SecuritySeverity }
  ) => {
    const failState = await db.runTransaction(async (tx) => {
      const snap = await tx.get(passkeysRef);
      const data = snap.data() || {};
      const nextFails = (Number(data.failedAttempts) || 0) + 1;
      if (nextFails >= MAX_FAILED_ATTEMPTS) {
        tx.set(passkeysRef, {
          failedAttempts: 0,
          lockedUntil: Timestamp.fromMillis(nowMs + LOCKOUT_DURATION_MS)
        }, { merge: true });
        return { failedAttempts: nextFails, justLocked: true };
      }
      tx.set(passkeysRef, { failedAttempts: nextFails }, { merge: true });
      return { failedAttempts: nextFails, justLocked: false };
    });

    await recordSecurityEvent(db, code, auth, {
      event: overrides?.event ?? "passkey_auth",
      outcome: overrides?.outcome ?? (failState.justLocked ? "just_locked" : "failed"),
      severity: overrides?.severity ?? "WARNING",
      deviceId: actorDeviceId,
      nowMs,
      details: {
        reason,
        rpId,
        credentialId: response.id,
        failedAttempts: failState.failedAttempts,
        justLocked: failState.justLocked,
        ...(failState.justLocked ? { lockoutDurationMs: LOCKOUT_DURATION_MS } : {}),
        ...extraDetails
      }
    });
    return failState;
  };

  const { passkeysData, chalData } = preflight;
  if (!chalData) {
    await recordPasskeyFailure("no_pending_challenge");
    throw new HttpsError("failed-precondition", "No pending authentication challenge");
  }

  const expMs = chalData.expiresAt instanceof Timestamp ? chalData.expiresAt.toMillis() : 0;
  if (chalData.kind !== "authenticate" || chalData.rpId !== rpId || expMs <= nowMs) {
    await recordPasskeyFailure("challenge_expired_or_invalid");
    throw new HttpsError("failed-precondition", "Authentication challenge expired or invalid");
  }

  const credentialsMap: Record<string, StoredCredential> = passkeysData.credentials || {};
  const stored = credentialsMap[response.id];
  if (!stored || stored.rpId !== rpId) {
    await recordPasskeyFailure("unknown_credential");
    throw markSecurityAudited(new HttpsError("permission-denied", "Unknown passkey credential"));
  }

  let verification;
  try {
    verification = await verifyImpl({
      response,
      expectedChallenge: String(chalData.challenge),
      expectedOrigin,
      expectedRPID: rpId,
      requireUserVerification: true,
      credential: {
        id: stored.id,
        publicKey: new Uint8Array(Buffer.from(stored.publicKey, "base64url")),
        counter: stored.counter,
        transports: stored.transports
      }
    });
  } catch (err) {
    await recordPasskeyFailure("verification_error", { credentialId: stored.id });
    throw markSecurityAudited(new HttpsError("permission-denied", `Passkey verification failed: ${(err as Error).message}`));
  }

  if (!verification.verified) {
    await recordPasskeyFailure("signature_invalid", { credentialId: stored.id });
    throw markSecurityAudited(new HttpsError("permission-denied", "Passkey signature invalid"));
  }

  const newCounter = verification.authenticationInfo?.newCounter ?? 0;
  // WebAuthn spec: enforce strictly increasing counter ONLY when newCounter > 0 || stored.counter > 0
  // Synced platform passkeys (Apple Touch ID/Face ID, Google Password Manager) return 0 on every sign-in.
  if ((newCounter > 0 || stored.counter > 0) && newCounter <= stored.counter) {
    await recordPasskeyFailure(
      "clone_counter",
      { credentialId: stored.id, storedCounter: stored.counter, newCounter },
      { event: "passkey_clone_detected", outcome: "clone_detected", severity: "ERROR" }
    );
    throw markSecurityAudited(new HttpsError("permission-denied", "Passkey counter did not increase (possible clone)"));
  }

  // A passkey from before owners were recorded gets its owner from the user handle it signs with.
  const handleOwner = stored.ownerUid ? "" : ownerUidFromUserHandle(code, response.response?.userHandle);

  let cloneRaceCurrentCounter: number | null = null;
  const session = await db.runTransaction(async (tx) => {
    const snap = await tx.get(passkeysRef);
    const creds: Record<string, StoredCredential> = snap.data()?.credentials || {};
    const current = creds[stored.id];
    if (current) {
      // Another sign-in with this credential landed since we read it: never move the counter back.
      const currentCounter = Number(current.counter) || 0;
      if ((newCounter > 0 || currentCounter > 0) && newCounter <= currentCounter) {
        cloneRaceCurrentCounter = currentCounter;
        return null;
      }
      creds[stored.id] = {
        ...current,
        counter: newCounter,
        ...(handleOwner && !current.ownerUid ? { ownerUid: handleOwner } : {})
      };
    }
    tx.set(passkeysRef, { credentials: creds, failedAttempts: 0, lockedUntil: null }, { merge: true });
    const { doc: sessionDoc, result: sessionResult } = buildParentSession(auth.uid, nowMs);
    tx.set(sessRef, sessionDoc);
    return sessionResult;
  });

  if (cloneRaceCurrentCounter !== null || !session) {
    await recordPasskeyFailure(
      "clone_counter_race",
      { credentialId: stored.id, storedCounter: cloneRaceCurrentCounter ?? stored.counter, newCounter },
      { event: "passkey_clone_detected", outcome: "clone_detected", severity: "ERROR" }
    );
    throw markSecurityAudited(new HttpsError("permission-denied", "Passkey counter did not increase (possible clone)"));
  }
  await recordSecurityEvent(db, code, auth, {
    event: "passkey_auth",
    outcome: "ok",
    severity: "INFO",
    deviceId: actorDeviceId,
    nowMs,
    details: { rpId, credentialId: stored.id, label: stored.label, newCounter }
  });
  return { unlocked: true, ...session };
}

export async function handleRemovePasskey(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number = Date.now()
) {
  await requireParentSession(db, code, auth, nowMs);
  const credentialId = String(args.credentialId || "").trim();
  if (!credentialId) {
    throw new HttpsError("invalid-argument", "credentialId is required");
  }

  const passkeysRef = passkeysDocRef(db, code);
  const parentAuthRef = householdRef(db, code).collection("private").doc("parentAuth");
  const removedMeta = await db.runTransaction(async (tx) => {
    const [snap, parentAuthSnap] = await tx.getAll(passkeysRef, parentAuthRef);
    const creds: Record<string, StoredCredential> = snap.data()?.credentials || {};
    const target = creds[credentialId];
    // Same answer for "no such passkey" and "someone else's", so ids can't be probed.
    if (!target || !canManageCredential(target, auth.uid, true)) {
      throw new HttpsError("not-found", "Passkey not found");
    }
    // Never remove the last way to unlock the Parent Portal: with no PIN set, the last passkey stays.
    const othersLeft = Object.keys(creds).some((id) => id !== credentialId && Boolean(creds[id]?.id));
    const pinSet = Boolean(parentAuthSnap.exists && parentAuthSnap.data()?.pinHash);
    if (!othersLeft && !pinSet) {
      throw new HttpsError(
        "failed-precondition",
        "Set a Parent PIN before removing your last passkey, so you can still unlock the Parent Portal."
      );
    }
    delete creds[credentialId];
    // set() without merge so the removed credential's map entry really goes away.
    tx.set(passkeysRef, { ...(snap.data() || {}), credentials: creds });
    return {
      existed: true,
      label: target.label ?? null,
      rpId: target.rpId ?? null
    };
  });

  await recordSecurityEvent(db, code, auth, {
    event: "passkey_remove",
    outcome: "allowed",
    severity: "WARNING",
    deviceId: String(args.deviceId || "").trim() || null,
    nowMs,
    details: {
      credentialId,
      existed: removedMeta.existed,
      label: removedMeta.label,
      rpId: removedMeta.rpId
    }
  });

  return { removed: true };
}

/**
 * The caller's own passkeys (metadata only), plus how many passkeys the household has for the
 * site, which is all the Parent Lock screen needs to offer fingerprint unlock (passkeyAuthBegin
 * already tells any member which credentials exist).
 */
export async function handleListPasskeys(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number = Date.now()
) {
  await requireMember(db, code, auth);
  const rpIdFilter = String(args.rpId || "").trim().toLowerCase();

  const passkeysSnap = await passkeysDocRef(db, code).get();
  const credentialsMap: Record<string, StoredCredential> = passkeysSnap.data()?.credentials || {};
  const forSite = Object.values(credentialsMap)
    .filter((c) => Boolean(c && c.id) && (!rpIdFilter || String(c.rpId || "").toLowerCase() === rpIdFilter));

  const hasUnowned = forSite.some((c) => !c.ownerUid);
  const parentSessionActive = hasUnowned ? await hasActiveParentSession(db, code, auth.uid, nowMs) : false;

  const passkeys = forSite
    .filter((c) => canManageCredential(c, auth.uid, parentSessionActive))
    .map((c) => ({
      id: String(c.id),
      label: String(c.label || "Parent Device"),
      rpId: String(c.rpId || ""),
      createdAt: String(c.createdAt || ""),
      legacy: !c.ownerUid
    }))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  return { passkeys, householdPasskeyCount: forSite.length };
}

