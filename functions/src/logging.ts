// Self-contained structured logging helper for Firebase Functions (functions/src/).
// Wraps firebase-functions/logger so every entry emits Cloud Logging JSON with the
// canonical schema (severity, message, service, event, requestId, status, latencyMs)
// and redacts secrets / child message text.
import * as logger from "firebase-functions/logger";
import { HttpsError } from "firebase-functions/v2/https";
import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { setDefaultGeminiUsageLogFn } from "./storyEngine/geminiUsage";

export const SERVICE_NAME = "little-heroes-functions";

const REDACTED_KEY_RE = /^(authorization|cookie|set-cookie|pin|newpin|currentpin|parentpin|pinhash|pinsalt|salt|password|passcode|token|secret|apikey|api_key|credential|credentials|passkey|assertion|attestation|email|transcript|usertranscript|user_transcript|audio|audiobytes|audio_bytes|childmessage|child_message|messagetext|message_text|prompt)$/i;
const HOUSEHOLD_CODE_KEY_RE = /^(code|householdcode|household_code|synccode|sync_code|householdsynccode|householdid|household_id)$/i;
const UID_KEY_RE = /^(uid|uids|targetuid|actoruid|revokeduids)$/i;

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

const W3C_TRACEPARENT_RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;
const CLOUD_TRACE_CONTEXT_RE = /^([0-9a-f]{32})(?:\/(\d{1,20}))?(?:;o=([01]))?$/i;
const REQUEST_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;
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

export const traceStorage = new AsyncLocalStorage<TraceContext>();

export function getActiveTraceContext(): TraceContext | null {
  return traceStorage.getStore() ?? null;
}

export function runWithTraceContext<T>(ctx: TraceContext, fn: () => T): T {
  return traceStorage.run(ctx, fn);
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

function formatGcpTrace(traceId: string): string {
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

export async function runCallableWithTrace<T>(
  request: { rawRequest?: { headers?: Record<string, unknown> }; data?: unknown },
  fn: (ctx: TraceContext, cleanData: Record<string, unknown>) => Promise<T> | T,
  functionName = "unknown"
): Promise<T> {
  const tracePayload = extractCallableTracePayload(request?.data);
  const ctx = parseTraceContext(
    request?.rawRequest?.headers as Record<string, unknown> | undefined,
    tracePayload
  );
  const cleanData = (request?.data && typeof request.data === "object" && !Array.isArray(request.data))
    ? stripCallableTrace(request.data as Record<string, unknown>)
    : {};
  const fnName = (typeof functionName === "string" && functionName.trim()) ? functionName.trim() : "unknown";
  const startNs = process.hrtime.bigint();
  return traceStorage.run(ctx, async () => {
    try {
      const result = await fn(ctx, cleanData);
      const latencyMs = Math.round(Number(process.hrtime.bigint() - startNs) / 1e4) / 100;
      logInfo("callable_request", `Callable ${fnName} succeeded`, {
        functionName: fnName,
        status: 200,
        latencyMs,
        requestId: ctx.requestId,
        traceId: ctx.traceId,
      });
      return result;
    } catch (err) {
      const latencyMs = Math.round(Number(process.hrtime.bigint() - startNs) / 1e4) / 100;
      const status = statusFromError(err);
      const errorCode = err instanceof HttpsError ? err.code : "internal";
      const fields: LogFields = {
        functionName: fnName,
        status,
        latencyMs,
        requestId: ctx.requestId,
        traceId: ctx.traceId,
        errorCode,
        error: errorSummary(err),
      };
      const msg = `Callable ${fnName} failed (${errorCode})`;
      if (status >= 500) {
        logError("callable_error", msg, fields);
      } else {
        logWarn("callable_rejected", msg, fields);
      }
      throw err;
    }
  });
}

export interface LogFields {
  event?: string;
  requestId?: string | null;
  status?: number | null;
  latencyMs?: number | null;
  [key: string]: unknown;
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

export function errorSummary(err: unknown, fallback = "unknown"): string {
  if (err instanceof Error) return err.message.slice(0, 300) || fallback;
  if (typeof err === "string") return err.slice(0, 300) || fallback;
  return String(err ?? fallback).slice(0, 300);
}

export function redactFields(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (depth > 4) return "[Truncated]";
  if (value instanceof Error) {
    return {
      name: value.name || "Error",
      message: String(value.message || "").slice(0, 300),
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

function buildPayload(event: string, fields: LogFields = {}): Record<string, unknown> {
  const safe = redactFields(fields) as Record<string, unknown>;
  const active = getActiveTraceContext();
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

export function logInfo(event: string, message: string, fields: LogFields = {}): void {
  logger.info(message, buildPayload(event, fields));
}

export function logWarn(event: string, message: string, fields: LogFields = {}): void {
  logger.warn(message, buildPayload(event, fields));
}

export function logError(event: string, message: string, fields: LogFields = {}): void {
  logger.error(message, buildPayload(event, fields));
}

// Route shared geminiUsage telemetry through the AsyncLocalStorage-aware Cloud Functions logger by default.
setDefaultGeminiUsageLogFn((payload: Record<string, unknown>) => {
  const event = typeof payload?.event === "string" && payload.event ? payload.event : "gemini_usage";
  if (payload?.severity === "WARNING") {
    logWarn(event, "Gemini API usage", payload);
  } else {
    logInfo(event, "Gemini API usage", payload);
  }
});

export type SecuritySeverity = "INFO" | "WARNING" | "ERROR";

export interface SecurityEventInput {
  event: string;
  outcome?: string;
  severity?: SecuritySeverity;
  reason?: string;
  errorCode?: string;
  functionName?: string;
  householdCode?: string | null;
  uid?: string | null;
  ip?: string | null;
  requestId?: string | null;
  details?: Record<string, unknown>;
}

/**
 * Emits a structured security log with category: "security", hashed identifiers,
 * and secret redaction. Best-effort: never throws or alters caller responses.
 */
export function logSecurityEvent(input: SecurityEventInput): void {
  const severity: SecuritySeverity = input.severity ?? "WARNING";
  let payload: Record<string, unknown>;
  try {
    const active = getActiveTraceContext();
    const safeDetails = input.details && typeof input.details === "object"
      ? (redactFields(input.details) as Record<string, unknown>)
      : {};
    payload = {
      category: "security",
      service: SERVICE_NAME,
      event: String(input.event || "auth_denied").slice(0, 80),
      outcome: String(input.outcome || "denied").slice(0, 60),
      severity,
      reason: input.reason ? String(input.reason).slice(0, 120) : null,
      errorCode: input.errorCode ? String(input.errorCode).slice(0, 60) : null,
      functionName: input.functionName ? String(input.functionName).slice(0, 80) : null,
      householdTag: input.householdCode ? householdTag(String(input.householdCode).slice(0, 32)) : null,
      actorUidTag: input.uid ? uidTag(String(input.uid).slice(0, 128)) : null,
      ipHash: hashIp(input.ip),
      requestId: input.requestId || active?.requestId || null,
      ...(active ? {
        traceId: active.traceId,
        spanId: active.spanId,
        "logging.googleapis.com/trace": active.gcpTrace,
      } : {}),
      details: safeDetails,
    };
  } catch {
    payload = {
      category: "security",
      service: SERVICE_NAME,
      event: "auth_denied",
      outcome: "denied",
      severity,
      reason: null,
      errorCode: null,
      functionName: null,
      householdTag: null,
      actorUidTag: null,
      ipHash: null,
      requestId: null,
      details: {},
    };
  }

  try {
    if (severity === "ERROR") {
      logger.error("security_event", payload);
    } else if (severity === "INFO") {
      logger.info("security_event", payload);
    } else {
      logger.warn("security_event", payload);
    }
  } catch {
    // Best-effort: logging failures must never block or alter responses.
    return;
  }
}

export function createStoryLogger(requestId: string | null = null) {
  const withRequestId = (fields: LogFields): LogFields =>
    requestId !== null ? { ...fields, requestId } : fields;
  return {
    info(message: string, fields: LogFields = {}) {
      logInfo(fields.event || "story_engine_info", message, withRequestId(fields));
    },
    warn(message: string, fields: LogFields = {}) {
      logWarn(fields.event || "story_engine_warning", message, withRequestId(fields));
    },
    error(message: string, fields: LogFields = {}) {
      logError(fields.event || "story_engine_error", message, withRequestId(fields));
    },
  };
}

export function extractRequestIdFromHeaders(headers: Record<string, unknown> | undefined): string {
  const raw = headers?.["x-request-id"];
  const candidate = Array.isArray(raw) ? raw[0] : raw;
  return sanitizeHeaderId(candidate) || crypto.randomUUID();
}

export function createRequestLoggingMiddleware() {
  return function requestLoggingMiddleware(req: Request, res: Response, next: NextFunction): void {
    const ctx = parseTraceContext(req.headers as Record<string, unknown>);
    const reqWithTrace = req as Request & { requestId?: string; traceContext?: TraceContext };
    reqWithTrace.requestId = ctx.requestId;
    reqWithTrace.traceContext = ctx;
    res.setHeader("X-Request-Id", ctx.requestId);
    res.setHeader("traceparent", ctx.traceparent);

    const startNs = process.hrtime.bigint();
    const pathOnly = String(req.originalUrl || req.url || req.path || "/").split("?")[0] || "/";
    let logged = false;

    const emit = () => {
      if (logged) return;
      logged = true;
      const status = Number(res.statusCode) || 200;
      const latencyMs = Math.round(Number(process.hrtime.bigint() - startNs) / 1e4) / 100;
      const payload: LogFields = {
        event: "http_request",
        requestId: ctx.requestId,
        traceId: ctx.traceId,
        spanId: ctx.spanId,
        "logging.googleapis.com/trace": ctx.gcpTrace,
        status,
        latencyMs,
        method: req.method || "GET",
        path: pathOnly,
      };
      const msg = `${req.method || "GET"} ${pathOnly} ${status}`;
      traceStorage.run(ctx, () => {
        if (status >= 500) {
          logError("http_request", msg, payload);
        } else if (status >= 400) {
          logWarn("http_request", msg, payload);
        } else {
          logInfo("http_request", msg, payload);
        }
      });
    };

    res.on("finish", emit);
    res.on("close", emit);
    traceStorage.run(ctx, () => next());
  };
}
