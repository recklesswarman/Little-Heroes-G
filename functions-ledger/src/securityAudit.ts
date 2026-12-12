import crypto from "node:crypto";
import { Firestore, Timestamp } from "firebase-admin/firestore";
import * as logger from "firebase-functions/logger";

export const AUDIT_TTL_DAYS = 90;
export const AUDIT_TTL_MS = AUDIT_TTL_DAYS * 24 * 60 * 60 * 1000;

export type SecuritySeverity = "INFO" | "WARNING" | "ERROR";

export interface SecurityActor {
  uid?: string | null;
  signInProvider?: string | null;
}

export interface SecurityEventInput {
  event: string;
  outcome: string;
  severity?: SecuritySeverity;
  deviceId?: string | null;
  ip?: string | null;
  nowMs?: number;
  details?: Record<string, unknown>;
}

const SENSITIVE_KEY_PATTERN = /(^|[_-])(pin|newpin|pinhash|pinsalt|salt|token|secret|password|authorization|cookie|signature|apikey|attestation|clientdatajson|authenticatordata|publickey)($|[_-])/i;
const MAX_DETAIL_STRING_LEN = 160;
const SECURITY_AUDITED_SYMBOL = Symbol("securityAudited");

export function markSecurityAudited<T extends object>(err: T): T {
  (err as Record<symbol, unknown>)[SECURITY_AUDITED_SYMBOL] = true;
  return err;
}

export function isSecurityAudited(err: unknown): boolean {
  return Boolean(err && typeof err === "object" && (err as Record<symbol, unknown>)[SECURITY_AUDITED_SYMBOL]);
}

export function hashIp(ip?: string | null): string | null {
  const raw = String(ip || "").trim();
  if (!raw || raw.toLowerCase() === "unknown") return null;
  const digest = crypto.createHash("sha256").update(raw).digest("hex").slice(0, 16);
  return `ip_${digest}`;
}

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean" || typeof value === "number") {
    return Number.isFinite(value as number) || typeof value === "boolean" ? value : null;
  }
  if (typeof value === "string") {
    return value.slice(0, MAX_DETAIL_STRING_LEN);
  }
  if (depth >= 2) return "[truncated]";
  if (Array.isArray(value)) {
    return value.slice(0, 25).map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) continue;
      if (v === undefined) continue;
      out[k] = sanitizeValue(v, depth + 1);
    }
    return out;
  }
  return String(value).slice(0, MAX_DETAIL_STRING_LEN);
}

export function sanitizeDetails(details?: Record<string, unknown>): Record<string, unknown> {
  if (!details || typeof details !== "object") return {};
  const cleaned = sanitizeValue(details, 0);
  return (cleaned && typeof cleaned === "object" && !Array.isArray(cleaned))
    ? (cleaned as Record<string, unknown>)
    : {};
}

export interface SecurityLogPayload {
  category: "security";
  service: "functions-ledger";
  event: string;
  outcome: string;
  severity: SecuritySeverity;
  householdCode: string | null;
  actorUid: string | null;
  actorProvider: string | null;
  deviceId: string | null;
  ipHash: string | null;
  timestamp: string;
  details: Record<string, unknown>;
}

/**
 * Emits a structured security log via firebase-functions/logger.
 * Best-effort: never throws.
 */
export function logSecurityEvent(
  code: string | null,
  auth: SecurityActor | null | undefined,
  input: SecurityEventInput
): SecurityLogPayload {
  const nowMs = input.nowMs ?? Date.now();
  const severity: SecuritySeverity = input.severity ?? "INFO";
  const payload: SecurityLogPayload = {
    category: "security",
    service: "functions-ledger",
    event: String(input.event || "unknown").slice(0, 80),
    outcome: String(input.outcome || "unknown").slice(0, 60),
    severity,
    householdCode: code ? String(code).slice(0, 32) : null,
    actorUid: auth?.uid ? String(auth.uid).slice(0, 128) : null,
    actorProvider: auth?.signInProvider ? String(auth.signInProvider).slice(0, 64) : null,
    deviceId: input.deviceId ? String(input.deviceId).trim().slice(0, 128) : null,
    ipHash: hashIp(input.ip),
    timestamp: new Date(nowMs).toISOString(),
    details: sanitizeDetails(input.details)
  };

  try {
    if (severity === "ERROR") {
      logger.error("security_event", payload);
    } else if (severity === "WARNING") {
      logger.warn("security_event", payload);
    } else {
      logger.info("security_event", payload);
    }
  } catch {
    // Best-effort: logging must never break auth flows or mask rejections.
  }

  return payload;
}

/**
 * Writes an immutable audit document to households/{code}/security_audit/{id}
 * with a 90-day TTL (expireAt) and emits a structured JSON log via firebase-functions/logger.
 * Best-effort: failures are caught so audit logging never blocks an authorized unlock
 * or hides a security rejection.
 */
export async function recordSecurityEvent(
  db: Firestore,
  code: string,
  auth: SecurityActor | null | undefined,
  input: SecurityEventInput
): Promise<void> {
  const nowMs = input.nowMs ?? Date.now();
  const payload = logSecurityEvent(code, auth, { ...input, nowMs });

  try {
    const auditDoc = {
      ...payload,
      createdAt: Timestamp.fromMillis(nowMs),
      expireAt: Timestamp.fromMillis(nowMs + AUDIT_TTL_MS)
    };
    await db.collection("households").doc(code).collection("security_audit").add(auditDoc);
  } catch (err) {
    try {
      logger.warn("security_audit_write_failed", {
        category: "security",
        service: "functions-ledger",
        householdCode: payload.householdCode,
        event: payload.event,
        error: err instanceof Error ? err.message.slice(0, 160) : String(err).slice(0, 160)
      });
    } catch {
      // Never propagate logging errors.
    }
  }
}
