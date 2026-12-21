// Self-contained structured logging helper for functions-ledger (256MiB cold-start friendly).
// Uses firebase-functions/logger with canonical Cloud Logging JSON fields and secret redaction.
import * as logger from "firebase-functions/logger";
import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";
import { HttpsError } from "firebase-functions/v2/https";

export const SERVICE_NAME = "little-heroes-ledger";

const W3C_TRACEPARENT_RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;
const CLOUD_TRACE_CONTEXT_RE = /^([0-9a-f]{32})(?:\/(\d{1,20}))?(?:;o=([01]))?$/i;
const REQUEST_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;
const ZERO_TRACE_ID = "0".repeat(32);
const ZERO_SPAN_ID = "0".repeat(16);

export interface LedgerTraceContext {
  traceId: string;
  spanId: string;
  traceFlags: string;
  traceparent: string;
  requestId: string;
  gcpTrace: string;
}

export const ledgerTraceStorage = new AsyncLocalStorage<LedgerTraceContext>();

export function getActiveLedgerTraceContext(): LedgerTraceContext | null {
  return ledgerTraceStorage.getStore() ?? null;
}

export function runWithLedgerTraceContext<T>(ctx: LedgerTraceContext, fn: () => T): T {
  return ledgerTraceStorage.run(ctx, fn);
}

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

function readHeaderValue(headers: Record<string, unknown> | undefined, name: string): string {
  if (!headers) return "";
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      const first = Array.isArray(v) ? v[0] : v;
      return typeof first === "string" ? first.trim() : "";
    }
  }
  return "";
}

function sanitizeId(candidate: unknown): string {
  if (typeof candidate !== "string") return "";
  let clean = "";
  const trimmed = candidate.trim();
  for (let i = 0; i < trimmed.length && clean.length < 128; i++) {
    const code = trimmed.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      clean += trimmed[i];
    }
  }
  return clean;
}

function formatGcpTrace(traceId: string): string {
  const project = String(
    process.env.GOOGLE_CLOUD_PROJECT ||
    process.env.GCLOUD_PROJECT ||
    process.env.GCP_PROJECT ||
    ""
  ).trim();
  return project ? `projects/${project}/traces/${traceId}` : traceId;
}

export function extractCallableTracePayload(data: unknown): Record<string, unknown> | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const candidate = (data as Record<string, unknown>)._trace;
  return candidate && typeof candidate === "object" && !Array.isArray(candidate)
    ? (candidate as Record<string, unknown>)
    : null;
}

export function stripCallableTrace<T>(data: T): T {
  if (!data || typeof data !== "object" || Array.isArray(data)) return data;
  if (!Object.prototype.hasOwnProperty.call(data, "_trace")) return data;
  const clone = { ...(data as Record<string, unknown>) };
  delete clone._trace;
  return clone as T;
}

export function parseLedgerTraceContext(
  headers?: Record<string, unknown>,
  data?: unknown
): LedgerTraceContext {
  const tracePayload = extractCallableTracePayload(data);
  const rawTp = readHeaderValue(headers, "traceparent") ||
    (typeof tracePayload?.traceparent === "string" ? tracePayload.traceparent.trim() : "");
  const rawCloudTrace = readHeaderValue(headers, "x-cloud-trace-context");
  const rawReqId = readHeaderValue(headers, "x-request-id") ||
    (typeof tracePayload?.requestId === "string" ? tracePayload.requestId.trim() : "");

  let traceId = "";
  let spanId = "";
  let traceFlags = "01";
  let traceparent = "";

  const tpMatch = W3C_TRACEPARENT_RE.exec(rawTp);
  if (tpMatch && tpMatch[1] !== ZERO_TRACE_ID && tpMatch[2] !== ZERO_SPAN_ID) {
    traceId = tpMatch[1];
    spanId = tpMatch[2];
    traceFlags = tpMatch[3];
    traceparent = rawTp;
  } else {
    const gcpMatch = CLOUD_TRACE_CONTEXT_RE.exec(rawCloudTrace);
    if (gcpMatch && gcpMatch[1].toLowerCase() !== ZERO_TRACE_ID) {
      traceId = gcpMatch[1].toLowerCase();
      if (gcpMatch[2]) {
        try {
          const dec = BigInt(gcpMatch[2]);
          const hex = dec > 0n ? dec.toString(16).padStart(16, "0").slice(-16) : "";
          spanId = hex && hex !== ZERO_SPAN_ID ? hex : crypto.randomBytes(8).toString("hex");
        } catch {
          spanId = crypto.randomBytes(8).toString("hex");
        }
      } else {
        spanId = crypto.randomBytes(8).toString("hex");
      }
      traceFlags = gcpMatch[3] === "0" ? "00" : "01";
      traceparent = `00-${traceId}-${spanId}-${traceFlags}`;
    } else {
      traceId = crypto.randomBytes(16).toString("hex");
      spanId = crypto.randomBytes(8).toString("hex");
      traceFlags = "01";
      traceparent = `00-${traceId}-${spanId}-${traceFlags}`;
    }
  }

  const cleanReqId = sanitizeId(rawReqId);
  const requestId = cleanReqId && REQUEST_ID_RE.test(cleanReqId)
    ? cleanReqId
    : crypto.randomUUID();

  return {
    traceId,
    spanId,
    traceFlags,
    traceparent,
    requestId,
    gcpTrace: formatGcpTrace(traceId),
  };
}

export function runLedgerCallableWithTrace<T>(
  request: { rawRequest?: { headers?: Record<string, unknown> }; data?: unknown },
  fn: (ctx: LedgerTraceContext, cleanData: Record<string, unknown>) => T
): T {
  const ctx = parseLedgerTraceContext(
    request?.rawRequest?.headers as Record<string, unknown> | undefined,
    request?.data
  );
  const cleanData = (request?.data && typeof request.data === "object" && !Array.isArray(request.data))
    ? stripCallableTrace(request.data as Record<string, unknown>)
    : {};
  return ledgerTraceStorage.run(ctx, () => fn(ctx, cleanData));
}

export function extractRequestId(headers?: Record<string, unknown>, data?: unknown): string {
  const raw = readHeaderValue(headers, "x-request-id") ||
    (typeof extractCallableTracePayload(data)?.requestId === "string"
      ? String(extractCallableTracePayload(data)?.requestId).trim()
      : "");
  const clean = sanitizeId(raw);
  if (clean) return clean;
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
  const active = getActiveLedgerTraceContext();
  const requestId = safe.requestId !== undefined
    ? safe.requestId
    : (active?.requestId ?? null);
  const payload: Record<string, unknown> = {
    service: SERVICE_NAME,
    event: typeof safe.event === "string" && safe.event ? safe.event : event,
    requestId,
    ...(active ? {
      traceId: active.traceId,
      spanId: active.spanId,
      "logging.googleapis.com/trace": active.gcpTrace,
    } : {}),
    status: safe.status !== undefined ? safe.status : null,
    latencyMs: safe.latencyMs !== undefined ? safe.latencyMs : null,
    ...safe,
  };
  payload.requestId = requestId;
  return payload;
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
