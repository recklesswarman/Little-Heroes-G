// Service-specific structured logging adapter for Firebase Functions (functions/src/).
// Core trace parsing, redaction, and Cloud Logging payload assembly live in
// shared/functionsLogging.ts (synced to ./functionsLogging.ts).
import * as logger from "firebase-functions/logger";
import { HttpsError } from "firebase-functions/v2/https";
import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { setDefaultGeminiUsageLogFn } from "./storyEngine/geminiUsage";
import {
  type LogFields,
  type TraceContext,
  emitStructuredLog,
  errorSummary,
  extractCallableTracePayload,
  getActiveTraceContext,
  hashIp,
  householdTag,
  measureLatencyMs,
  parseTraceContext,
  readHeaderValue,
  redactFields,
  redactHouseholdPaths,
  runWithTraceContext,
  sanitizeHeaderId,
  statusFromError,
  stripCallableTrace,
  traceStorage,
  uidTag,
} from "./functionsLogging";

export const SERVICE_NAME = "little-heroes-functions";

export type { LogFields, TraceContext };
export {
  errorSummary,
  extractCallableTracePayload,
  getActiveTraceContext,
  hashIp,
  householdTag,
  parseTraceContext,
  redactFields,
  redactHouseholdPaths,
  runWithTraceContext,
  sanitizeHeaderId,
  statusFromError,
  stripCallableTrace,
  traceStorage,
  uidTag,
};

export function logInfo(event: string, message: string, fields: LogFields = {}): void {
  emitStructuredLog("info", SERVICE_NAME, event, message, fields);
}

export function logWarn(event: string, message: string, fields: LogFields = {}): void {
  emitStructuredLog("warn", SERVICE_NAME, event, message, fields);
}

export function logError(event: string, message: string, fields: LogFields = {}): void {
  emitStructuredLog("error", SERVICE_NAME, event, message, fields);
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
      const latencyMs = measureLatencyMs(startNs);
      logInfo("callable_request", `Callable ${fnName} succeeded`, {
        functionName: fnName,
        status: 200,
        latencyMs,
        requestId: ctx.requestId,
        traceId: ctx.traceId,
      });
      return result;
    } catch (err) {
      const latencyMs = measureLatencyMs(startNs);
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
      reason: input.reason ? redactHouseholdPaths(String(input.reason)).slice(0, 120) : null,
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
  const raw = readHeaderValue(headers, "x-request-id");
  return sanitizeHeaderId(raw) || crypto.randomUUID();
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
      const latencyMs = measureLatencyMs(startNs);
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
