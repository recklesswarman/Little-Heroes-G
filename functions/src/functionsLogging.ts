// Canonical shared structured logging, trace context, and redaction helpers for
// Firebase Functions codebases (functions/ and functions-ledger/).
//
// Synced into:
//   - functions/src/functionsLogging.ts
//   - functions-ledger/src/functionsLogging.ts
//
// Edit this file and run:
//   node scripts/sync-functions-logging.mjs
// scratch/verify_functions_logging_sync.mjs fails if either synced copy drifts.
import * as logger from "firebase-functions/logger";
import { HttpsError } from "firebase-functions/v2/https";
import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";

export const REDACTED_KEY_RE = /^(authorization|cookie|set-cookie|pin|newpin|currentpin|parentpin|pinhash|pinsalt|salt|password|passcode|token|secret|apikey|api_key|credential|credentials|passkey|assertion|attestation|response|clientdatajson|authenticatordata|signature|publickey|email|transcript|usertranscript|user_transcript|transcripttext|audio|audiobytes|audio_bytes|audiobase64|audio_base64|childmessage|child_message|usermessage|user_message|messagetext|message_text|text|prompt|reply|childname|child_name|kidname|kid_name|idtoken|id_token|x-api-key)$/i;

// Household / sync codes are join credentials: log a short one-way tag instead, so lines still correlate.
export const HOUSEHOLD_CODE_KEY_RE = /^(code|householdcode|household_code|synccode|sync_code|householdsynccode|householdid|household_id)$/i;

// Firebase Auth UIDs are personal identifiers: pseudonymize consistently across all services.
export const UID_KEY_RE = /^(uid|uids|targetuid|actoruid|revokeduids)$/i;

export const HOUSEHOLD_PATH_RE = /households\/([^/\s"']+)/g;
export const HOUSEHOLD_TAG_RE = /^hh_[0-9a-f]{10}$/;

export const W3C_TRACEPARENT_RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;
export const CLOUD_TRACE_CONTEXT_RE = /^([0-9a-f]{32})(?:\/(\d{1,20}))?(?:;o=([01]))?$/i;
export const REQUEST_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;

const ZERO_TRACE_ID = "0".repeat(32);
const ZERO_SPAN_ID = "0".repeat(16);

export interface TraceContext {
  traceId: string;
  spanId: string;
  traceFlags: string;
  traceparent: string;
  requestId: string;
  gcpTrace: string;
}

export interface LogFields {
  event?: string;
  requestId?: string | null;
  status?: number | null;
  latencyMs?: number | null;
  [key: string]: unknown;
}

export const traceStorage = new AsyncLocalStorage<TraceContext>();

export function getActiveTraceContext(): TraceContext | null {
  return traceStorage.getStore() ?? null;
}

export function runWithTraceContext<T>(ctx: TraceContext, fn: () => T): T {
  return traceStorage.run(ctx, fn);
}

function idTag(prefix: string, value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  return prefix + crypto.createHash("sha256").update("little-heroes-log:" + String(value)).digest("hex").slice(0, 10);
}

export function householdTag(value: unknown): string | null {
  return idTag("hh_", value);
}

export function uidTag(value: unknown): string | null {
  return idTag("uid_", value);
}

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

export function redactHouseholdPaths(text: string): string {
  return text.replace(HOUSEHOLD_PATH_RE, (_m, code: string) =>
    HOUSEHOLD_TAG_RE.test(code) ? `households/${code}` : `households/${householdTag(code) || "hh_unknown"}`
  );
}

export function readHeaderValue(headers: Record<string, unknown> | undefined, name: string): string {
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

export function sanitizeHeaderId(value: unknown, maxLen = 128): string | null {
  if (typeof value !== "string") return null;
  let clean = "";
  const trimmed = value.trim();
  for (let i = 0; i < trimmed.length && clean.length < maxLen; i++) {
    const code = trimmed.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      clean += trimmed[i];
    }
  }
  return clean || null;
}

export function formatGcpTrace(traceId: string): string {
  const project = String(
    process.env.GOOGLE_CLOUD_PROJECT ||
    process.env.GCLOUD_PROJECT ||
    process.env.GCP_PROJECT ||
    ""
  ).trim();
  return project ? `projects/${project}/traces/${traceId}` : traceId;
}

export function parseTraceContext(
  headers?: Record<string, unknown>,
  tracePayload?: Record<string, unknown> | null
): TraceContext {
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

  const sanitizedReqId = sanitizeHeaderId(rawReqId);
  const requestId = sanitizedReqId && REQUEST_ID_RE.test(sanitizedReqId)
    ? sanitizedReqId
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

export function statusFromError(err: unknown): number {
  if (err instanceof HttpsError && err.httpErrorCode && typeof err.httpErrorCode.status === "number") {
    return err.httpErrorCode.status;
  }
  return 500;
}

export function errorSummary(err: unknown, fallback = "unknown"): string {
  if (err instanceof Error) return redactHouseholdPaths(err.message).slice(0, 300) || fallback;
  if (typeof err === "string") return redactHouseholdPaths(err).slice(0, 300) || fallback;
  return redactHouseholdPaths(String(err ?? fallback)).slice(0, 300);
}

export function redactFields(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (depth > 4) return "[Truncated]";
  if (typeof value === "string") {
    return redactHouseholdPaths(value);
  }
  if (value instanceof Error) {
    return {
      name: value.name || "Error",
      message: redactHouseholdPaths(String(value.message || "")).slice(0, 300),
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactFields(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (HOUSEHOLD_CODE_KEY_RE.test(key) && (typeof val === "string" || typeof val === "number")) {
        out[key] = householdTag(val);
      } else if (UID_KEY_RE.test(key)) {
        out[key] = Array.isArray(val) ? val.slice(0, 20).map(uidTag) : uidTag(val);
      } else if (REDACTED_KEY_RE.test(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = redactFields(val, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export function buildLogPayload(
  serviceName: string,
  event: string,
  fields: LogFields = {},
  storage: AsyncLocalStorage<TraceContext> = traceStorage
): Record<string, unknown> {
  const safe = redactFields(fields) as Record<string, unknown>;
  const active = storage.getStore() ?? null;
  const requestId = safe.requestId !== undefined
    ? safe.requestId
    : (active?.requestId ?? null);
  const payload: Record<string, unknown> = {
    service: serviceName,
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

export function emitStructuredLog(
  level: "info" | "warn" | "error",
  serviceName: string,
  event: string,
  message: string,
  fields: LogFields = {},
  storage: AsyncLocalStorage<TraceContext> = traceStorage
): void {
  const safeMessage = redactHouseholdPaths(message);
  const payload = buildLogPayload(serviceName, event, fields, storage);
  if (level === "info") {
    logger.info(safeMessage, payload);
  } else if (level === "warn") {
    logger.warn(safeMessage, payload);
  } else {
    logger.error(safeMessage, payload);
  }
}

export function measureLatencyMs(startNs: bigint): number {
  return Math.round(Number(process.hrtime.bigint() - startNs) / 1e4) / 100;
}
