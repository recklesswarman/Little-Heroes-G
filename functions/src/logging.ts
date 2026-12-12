// Self-contained structured logging helper for Firebase Functions (functions/src/).
// Wraps firebase-functions/logger so every entry emits Cloud Logging JSON with the
// canonical schema (severity, message, service, event, requestId, status, latencyMs)
// and redacts secrets / child message text.
import * as logger from "firebase-functions/logger";
import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";

export const SERVICE_NAME = "little-heroes-functions";

const REDACTED_KEY_RE = /^(authorization|cookie|set-cookie|pin|newpin|currentpin|parentpin|password|passcode|token|secret|apikey|api_key|credential|credentials|passkey|assertion|attestation|transcript|usertranscript|user_transcript|audio|audiobytes|audio_bytes|childmessage|child_message|messagetext|message_text|prompt)$/i;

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
      if (REDACTED_KEY_RE.test(key)) {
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
  return {
    service: SERVICE_NAME,
    event: typeof safe.event === "string" && safe.event ? safe.event : event,
    requestId: safe.requestId !== undefined ? safe.requestId : null,
    status: safe.status !== undefined ? safe.status : null,
    latencyMs: safe.latencyMs !== undefined ? safe.latencyMs : null,
    ...safe,
  };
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

export function createStoryLogger(requestId: string | null = null) {
  return {
    warn(message: string, fields: LogFields = {}) {
      logWarn(fields.event || "story_engine_warning", message, { ...fields, requestId });
    },
    error(message: string, fields: LogFields = {}) {
      logError(fields.event || "story_engine_error", message, { ...fields, requestId });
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
    const requestId = extractRequestIdFromHeaders(req.headers as Record<string, unknown>);
    const traceHeader = req.headers?.["x-cloud-trace-context"];
    const traceContext = sanitizeHeaderId(Array.isArray(traceHeader) ? traceHeader[0] : traceHeader, 256);
    (req as Request & { requestId?: string }).requestId = requestId;
    res.setHeader("X-Request-Id", requestId);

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
        requestId,
        status,
        latencyMs,
        method: req.method || "GET",
        path: pathOnly,
      };
      if (traceContext) {
        const traceId = traceContext.split("/")[0]?.trim();
        const project = process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || "";
        if (traceId) {
          payload["logging.googleapis.com/trace"] = project
            ? `projects/${project}/traces/${traceId}`
            : traceId;
        }
      }
      const msg = `${req.method || "GET"} ${pathOnly} ${status}`;
      if (status >= 500) {
        logError("http_request", msg, payload);
      } else if (status >= 400) {
        logWarn("http_request", msg, payload);
      } else {
        logInfo("http_request", msg, payload);
      }
    };

    res.on("finish", emit);
    res.on("close", emit);
    next();
  };
}
