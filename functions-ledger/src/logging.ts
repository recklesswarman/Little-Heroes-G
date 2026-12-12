// Self-contained structured logging helper for functions-ledger (256MiB cold-start friendly).
// Uses firebase-functions/logger with canonical Cloud Logging JSON fields and secret redaction.
import * as logger from "firebase-functions/logger";
import crypto from "node:crypto";
import { HttpsError } from "firebase-functions/v2/https";

export const SERVICE_NAME = "little-heroes-ledger";

const REDACTED_KEY_RE = /^(authorization|cookie|set-cookie|pin|newpin|currentpin|parentpin|password|passcode|token|secret|apikey|api_key|credential|credentials|passkey|assertion|attestation|response|clientdatajson|authenticatordata|signature|publickey|email|childname|child_name|kidname|kid_name|idtoken|id_token|x-api-key|usermessage|user_message|text|transcripttext|reply|audiobase64|audio_base64)$/i;
// Household / sync codes are join credentials: log a short one-way tag instead, so lines still correlate.
const HOUSEHOLD_CODE_KEY_RE = /^(code|householdcode|household_code|synccode|sync_code|householdsynccode|householdid|household_id)$/i;

export function householdTag(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  return "hh_" + crypto.createHash("sha256").update("little-heroes-log:" + String(value)).digest("hex").slice(0, 10);
}

export interface LedgerLogFields {
  event?: string;
  requestId?: string | null;
  status?: number | null;
  latencyMs?: number | null;
  action?: string | null;
  householdCode?: string | null;
  [key: string]: unknown;
}

export function extractRequestId(headers?: Record<string, unknown>): string {
  const raw = headers?.["x-request-id"];
  const candidate = Array.isArray(raw) ? raw[0] : raw;
  if (typeof candidate === "string") {
    let clean = "";
    const trimmed = candidate.trim();
    for (let i = 0; i < trimmed.length && clean.length < 128; i++) {
      const code = trimmed.charCodeAt(i);
      if (code >= 0x20 && code !== 0x7f) {
        clean += trimmed[i];
      }
    }
    if (clean) return clean;
  }
  return crypto.randomUUID();
}

export function errorSummary(err: unknown, fallback = "unknown"): string {
  if (err instanceof Error) return err.message.slice(0, 300) || fallback;
  if (typeof err === "string") return err.slice(0, 300) || fallback;
  return String(err ?? fallback).slice(0, 300);
}

export function statusFromError(err: unknown): number {
  if (err instanceof HttpsError && err.httpErrorCode && typeof err.httpErrorCode.status === "number") {
    return err.httpErrorCode.status;
  }
  return 500;
}

export function redactLedgerFields(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (depth > 4) return "[Truncated]";
  if (value instanceof Error) {
    return {
      name: value.name || "Error",
      message: String(value.message || "").slice(0, 300),
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactLedgerFields(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (HOUSEHOLD_CODE_KEY_RE.test(key) && (typeof val === "string" || typeof val === "number")) {
        out[key] = householdTag(val);
      } else if (REDACTED_KEY_RE.test(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = redactLedgerFields(val, depth + 1);
      }
    }
    return out;
  }
  return value;
}

function buildPayload(event: string, fields: LedgerLogFields = {}): Record<string, unknown> {
  const safe = redactLedgerFields(fields) as Record<string, unknown>;
  return {
    service: SERVICE_NAME,
    event: typeof safe.event === "string" && safe.event ? safe.event : event,
    requestId: safe.requestId !== undefined ? safe.requestId : null,
    status: safe.status !== undefined ? safe.status : null,
    latencyMs: safe.latencyMs !== undefined ? safe.latencyMs : null,
    ...safe,
  };
}

export function logLedgerInfo(event: string, message: string, fields: LedgerLogFields = {}): void {
  logger.info(message, buildPayload(event, fields));
}

export function logLedgerWarn(event: string, message: string, fields: LedgerLogFields = {}): void {
  logger.warn(message, buildPayload(event, fields));
}

export function logLedgerError(event: string, message: string, fields: LedgerLogFields = {}): void {
  logger.error(message, buildPayload(event, fields));
}
