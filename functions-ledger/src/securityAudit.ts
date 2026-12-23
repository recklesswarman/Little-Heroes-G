import crypto from "node:crypto";
import { Firestore, Timestamp } from "firebase-admin/firestore";
import * as logger from "firebase-functions/logger";
import { getActiveLedgerTraceContext, householdTag } from "./logging";

export const AUDIT_TTL_DAYS = 90;
export const AUDIT_TTL_MS = AUDIT_TTL_DAYS * 24 * 60 * 60 * 1000;

function ignoreExpectedError(reason: string, error?: unknown): void {
  void reason;
  void error;
}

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

const SENSITIVE_KEY_PATTERN = /(^|[_-])(pin|newpin|pinhash|pinsalt|salt|token|secret|password|authorization|cookie|signature|apikey|attestation|clientdatajson|authenticatordata|publickey|email|label|devicelabel)($|[_-])/i;
// Account and device ids are personal identifiers: keep a short one-way tag
// (same scheme as householdTag in logging.ts) so entries still correlate.
const UID_KEY_PATTERN = /^(uid|uids|targetuid|actoruid|revokeduids)$/i;
const DEVICE_KEY_PATTERN = /^(deviceid|targetdeviceid|actordeviceid)$/i;
// Repeatable denials (a revoked tablet retrying on every start, a locked PIN
// pad tapped over and over) keep at most one audit document per actor, event
// and outcome in each window; the structured log still records every one.
export const AUDIT_THROTTLE_WINDOW_MS = 10 * 60 * 1000;
const THROTTLED_OUTCOMES = new Set(["locked", "not_configured", "denied"]);
const MAX_DETAIL_STRING_LEN = 160;
const SECURITY_AUDITED_SYMBOL = Symbol("securityAudited");

export function markSecurityAudited<T extends object>(err: T): T {
  (err as Record<symbol, unknown>)[SECURITY_AUDITED_SYMBOL] = true;
  return err;
}

export function isSecurityAudited(err: unknown): boolean {
  return Boolean(err && typeof err === "object" && (err as Record<symbol, unknown>)[SECURITY_AUDITED_SYMBOL]);
}

function idTag(prefix: string, value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  return prefix + crypto.createHash("sha256").update("little-heroes-log:" + String(value)).digest("hex").slice(0, 10);
}

export function uidTag(uid: unknown): string | null {
  return idTag("uid_", uid);
}

export function deviceTag(deviceId: unknown): string | null {
  return idTag("dev_", deviceId);
}

// The network (IPv4 /24, IPv6 /48) is hashed, not the address: a hash of a
// full IPv4 address can be reversed by trying all 2^32 of them.
export function hashIp(ip?: string | null): string | null {
  const raw = String(ip || "").trim();
  if (!raw || raw.toLowerCase() === "unknown") return null;
  let network = raw.replace(/^::ffff:/i, "");
  const v4 = network.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}$/);
  if (v4) {
    network = `${v4[1]}.${v4[2]}.${v4[3]}.0/24`;
  } else if (network.includes(":")) {
    network = `${network.toLowerCase().split(":").slice(0, 3).join(":")}::/48`;
  }
  const digest = crypto.createHash("sha256").update("little-heroes-log:" + network).digest("hex").slice(0, 16);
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
      if (UID_KEY_PATTERN.test(k)) {
        out[k] = Array.isArray(v) ? v.slice(0, 25).map(uidTag) : uidTag(v);
        continue;
      }
      if (DEVICE_KEY_PATTERN.test(k)) {
        out[k] = deviceTag(v);
        continue;
      }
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
  householdTag: string | null;
  actorUidTag: string | null;
  actorProvider: string | null;
  deviceTag: string | null;
  ipHash: string | null;
  requestId: string | null;
  traceId?: string;
  spanId?: string;
  "logging.googleapis.com/trace"?: string;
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
  let payload: SecurityLogPayload;
  try {
    const active = getActiveLedgerTraceContext();
    payload = {
      category: "security",
      service: "functions-ledger",
      event: String(input.event || "unknown").slice(0, 80),
      outcome: String(input.outcome || "unknown").slice(0, 60),
      severity,
      householdTag: code ? householdTag(String(code).slice(0, 32)) : null,
      actorUidTag: auth?.uid ? uidTag(String(auth.uid).slice(0, 128)) : null,
      actorProvider: auth?.signInProvider ? String(auth.signInProvider).slice(0, 64) : null,
      deviceTag: input.deviceId ? deviceTag(String(input.deviceId).trim().slice(0, 128)) : null,
      ipHash: hashIp(input.ip),
      requestId: active?.requestId ?? null,
      ...(active ? {
        traceId: active.traceId,
        spanId: active.spanId,
        "logging.googleapis.com/trace": active.gcpTrace
      } : {}),
      timestamp: new Date(nowMs).toISOString(),
      details: sanitizeDetails(input.details)
    };
  } catch {
    payload = {
      category: "security",
      service: "functions-ledger",
      event: "unknown",
      outcome: "unknown",
      severity,
      householdTag: null,
      actorUidTag: null,
      actorProvider: null,
      deviceTag: null,
      ipHash: null,
      requestId: null,
      timestamp: new Date(nowMs).toISOString(),
      details: {}
    };
  }

  try {
    if (severity === "ERROR") {
      logger.error("security_event", payload);
    } else if (severity === "WARNING") {
      logger.warn("security_event", payload);
    } else {
      logger.info("security_event", payload);
    }
  } catch (err) {
    ignoreExpectedError("best-effort security logger must never break auth flows", err);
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
  let payload: SecurityLogPayload | null = null;

  try {
    payload = logSecurityEvent(code, auth, { ...input, nowMs });
    // The household is the document path, so the audit doc doesn't repeat its tag
    // or Cloud Logging-only request/trace correlation fields.
    const {
      householdTag: _omit,
      requestId: _omitReqId,
      traceId: _omitTraceId,
      spanId: _omitSpanId,
      "logging.googleapis.com/trace": _omitGcpTrace,
      ...docFields
    } = payload;
    void _omit;
    void _omitReqId;
    void _omitTraceId;
    void _omitSpanId;
    void _omitGcpTrace;
    const auditDoc = {
      ...docFields,
      createdAt: Timestamp.fromMillis(nowMs),
      // Deleted by the Firestore TTL policy on security_audit.expireAt (firestore.indexes.json).
      expireAt: Timestamp.fromMillis(nowMs + AUDIT_TTL_MS)
    };
    const auditCol = db.collection("households").doc(code).collection("security_audit");
    if (THROTTLED_OUTCOMES.has(payload.outcome)) {
      const bucket = Math.floor(nowMs / AUDIT_THROTTLE_WINDOW_MS);
      const key = `${payload.event}|${payload.outcome}|${auth?.uid || "anon"}|${bucket}`;
      const docId = "t_" + crypto.createHash("sha256").update(key).digest("hex").slice(0, 32);
      try {
        await auditCol.doc(docId).create(auditDoc);
      } catch (err) {
        // ALREADY_EXISTS: this actor's denial is already on record for this window.
        if ((err as { code?: unknown })?.code !== 6) throw err;
      }
    } else {
      await auditCol.add(auditDoc);
    }
  } catch (err) {
    try {
      const originalEvent = payload?.event ?? String(input?.event || "unknown").slice(0, 80);
      const active = getActiveLedgerTraceContext();
      logger.error("security_audit_write_failed", {
        category: "security",
        service: "functions-ledger",
        severity: "ERROR",
        event: "security_audit_write_failed",
        outcome: "error",
        householdTag: householdTag(code),
        requestId: active?.requestId ?? null,
        ...(active ? {
          traceId: active.traceId,
          spanId: active.spanId,
          "logging.googleapis.com/trace": active.gcpTrace
        } : {}),
        error: err instanceof Error ? err.message.slice(0, 160) : String(err).slice(0, 160),
        details: {
          originalEvent
        }
      });
    } catch (logErr) {
      ignoreExpectedError("best-effort security audit error logger must never propagate errors", logErr);
    }
  }
}
