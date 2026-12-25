// Service-specific structured logging adapter for functions-ledger (256MiB cold-start friendly).
// Core trace parsing, redaction, and Cloud Logging payload assembly live in
// shared/functionsLogging.ts (synced to ./functionsLogging.ts).
import crypto from "node:crypto";
import {
  type LogFields,
  type TraceContext,
  buildLogPayload,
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

export const SERVICE_NAME = "little-heroes-ledger";

export type LedgerTraceContext = TraceContext;

export const ledgerTraceStorage = traceStorage;
export const getActiveLedgerTraceContext = getActiveTraceContext;
export const runWithLedgerTraceContext = runWithTraceContext;

export interface LedgerLogFields extends LogFields {
  action?: string | null;
  householdCode?: string | null;
}

export {
  errorSummary,
  extractCallableTracePayload,
  hashIp,
  householdTag,
  redactHouseholdPaths,
  statusFromError,
  stripCallableTrace,
  uidTag,
};

export function parseLedgerTraceContext(
  headers?: Record<string, unknown>,
  data?: unknown
): LedgerTraceContext {
  return parseTraceContext(headers, extractCallableTracePayload(data));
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
  const tracePayload = extractCallableTracePayload(data);
  const raw = readHeaderValue(headers, "x-request-id") ||
    (typeof tracePayload?.requestId === "string" ? tracePayload.requestId.trim() : "");
  return sanitizeHeaderId(raw) || crypto.randomUUID();
}

export function redactLedgerFields(value: unknown, depth = 0): unknown {
  return redactFields(value, depth);
}

export function buildLedgerLogPayload(event: string, fields: LedgerLogFields = {}): Record<string, unknown> {
  return buildLogPayload(SERVICE_NAME, event, fields, ledgerTraceStorage);
}

export function logLedgerInfo(event: string, message: string, fields: LedgerLogFields = {}): void {
  emitStructuredLog("info", SERVICE_NAME, event, message, fields, ledgerTraceStorage);
}

export function logLedgerWarn(event: string, message: string, fields: LedgerLogFields = {}): void {
  emitStructuredLog("warn", SERVICE_NAME, event, message, fields, ledgerTraceStorage);
}

export function logLedgerError(event: string, message: string, fields: LedgerLogFields = {}): void {
  emitStructuredLog("error", SERVICE_NAME, event, message, fields, ledgerTraceStorage);
}

export interface LedgerCustomLogger {
  info?: (message: string, ...args: any[]) => void;
  warn?: (message: string, ...args: any[]) => void;
  error?: (message: string, ...args: any[]) => void;
}

function emitWrappedLog(
  level: "info" | "warn" | "error",
  event: string,
  message: string,
  fields: LedgerLogFields,
  customLogger?: LedgerCustomLogger
): void {
  if (customLogger) {
    const fn = customLogger[level];
    if (typeof fn === "function") {
      fn(redactHouseholdPaths(message), buildLedgerLogPayload(event, fields));
    }
    return;
  }
  if (level === "info") logLedgerInfo(event, message, fields);
  else if (level === "warn") logLedgerWarn(event, message, fields);
  else logLedgerError(event, message, fields);
}

export interface LedgerHttpRequestLike {
  headers?: Record<string, unknown>;
  method?: string;
  originalUrl?: string;
  url?: string;
  path?: string;
}

export interface LedgerHttpResponseLike {
  statusCode?: number;
  setHeader(name: string, value: string): void;
}

export interface RunLedgerHttpOptions {
  functionName?: string;
  event?: string;
  path?: string;
  logger?: LedgerCustomLogger;
}

export async function runLedgerHttpWithTrace<T>(
  req: LedgerHttpRequestLike | unknown,
  res: LedgerHttpResponseLike,
  fn: (ctx: LedgerTraceContext) => Promise<T> | T,
  options: RunLedgerHttpOptions = {}
): Promise<T> {
  const reqObj = (req && typeof req === "object" ? req : {}) as LedgerHttpRequestLike;
  const ctx = parseLedgerTraceContext(reqObj.headers);
  res.setHeader("X-Request-Id", ctx.requestId);
  res.setHeader("traceparent", ctx.traceparent);

  const method = typeof reqObj.method === "string" && reqObj.method.trim() ? reqObj.method.trim().toUpperCase() : "GET";
  const rawPath = reqObj.originalUrl || reqObj.url || reqObj.path || options.path || "/";
  const pathOnly = String(rawPath).split("?")[0] || "/";
  const event = options.event || "http_request";
  const fnName = options.functionName || "unknown";
  const startNs = process.hrtime.bigint();

  return ledgerTraceStorage.run(ctx, async () => {
    try {
      const result = await fn(ctx);
      const latencyMs = measureLatencyMs(startNs);
      const status = Number(res.statusCode) || 200;
      const fields: LedgerLogFields = {
        functionName: fnName,
        requestId: ctx.requestId,
        status,
        latencyMs,
        method,
        path: pathOnly,
      };
      const msg = `${method} ${pathOnly} ${status}`;
      const level = status >= 500 ? "error" : status >= 400 ? "warn" : "info";
      emitWrappedLog(level, event, msg, fields, options.logger);
      return result;
    } catch (err) {
      const latencyMs = measureLatencyMs(startNs);
      const status = statusFromError(err);
      emitWrappedLog(
        "error",
        event,
        `${method} ${pathOnly} ${status}`,
        {
          functionName: fnName,
          requestId: ctx.requestId,
          status,
          latencyMs,
          method,
          path: pathOnly,
          error: errorSummary(err),
        },
        options.logger
      );
      throw err;
    }
  });
}

export interface LedgerTriggerEventLike {
  id?: string;
  time?: string;
}

export interface RunLedgerTriggerOptions {
  completionEvent?: string;
  completionMessage?: string;
  errorEvent?: string;
  errorMessage?: string;
  fields?: LedgerLogFields;
  logger?: LedgerCustomLogger;
  shouldLogCompletion?: (result: unknown) => boolean;
}

export async function runLedgerTriggerWithTrace<T>(
  triggerName: string,
  event: LedgerTriggerEventLike | undefined,
  fn: (ctx: LedgerTraceContext) => Promise<T> | T,
  options: RunLedgerTriggerOptions = {}
): Promise<T> {
  const ctx = parseLedgerTraceContext();
  const startNs = process.hrtime.bigint();
  const baseFields: LedgerLogFields = {
    functionName: triggerName,
    eventId: event?.id || null,
    ...(options.fields || {}),
  };

  return ledgerTraceStorage.run(ctx, async () => {
    try {
      const result = await fn(ctx);
      if (!options.shouldLogCompletion || options.shouldLogCompletion(result)) {
        const latencyMs = measureLatencyMs(startNs);
        emitWrappedLog(
          "info",
          options.completionEvent || "ledger_trigger_complete",
          options.completionMessage || `Trigger ${triggerName} succeeded`,
          {
            ...baseFields,
            requestId: ctx.requestId,
            status: 200,
            latencyMs,
          },
          options.logger
        );
      }
      return result;
    } catch (err) {
      const latencyMs = measureLatencyMs(startNs);
      emitWrappedLog(
        "error",
        options.errorEvent || "ledger_trigger_error",
        options.errorMessage || `Trigger ${triggerName} failed`,
        {
          ...baseFields,
          requestId: ctx.requestId,
          eventTime: event?.time || null,
          status: 500,
          latencyMs,
          error: errorSummary(err),
        },
        options.logger
      );
      throw err;
    }
  });
}

export interface ScheduledSummaryLog {
  level?: "info" | "warn";
  event?: string;
  message: string;
  fields?: LedgerLogFields;
}

export interface RunLedgerScheduledOptions<T> {
  completionEvent?: string;
  errorEvent?: string;
  errorMessage?: string;
  logger?: LedgerCustomLogger;
  summarize?: (result: T, latencyMs: number, ctx: LedgerTraceContext) => ScheduledSummaryLog | null;
}

export async function runLedgerScheduledWithTrace<T>(
  jobName: string,
  fn: (ctx: LedgerTraceContext) => Promise<T> | T,
  options: RunLedgerScheduledOptions<T> = {}
): Promise<T> {
  const ctx = parseLedgerTraceContext();
  const startNs = process.hrtime.bigint();

  return ledgerTraceStorage.run(ctx, async () => {
    try {
      const result = await fn(ctx);
      const latencyMs = measureLatencyMs(startNs);
      if (options.summarize) {
        const summaryLog = options.summarize(result, latencyMs, ctx);
        if (summaryLog) {
          emitWrappedLog(
            summaryLog.level || "info",
            summaryLog.event || options.completionEvent || "ledger_scheduled_complete",
            summaryLog.message,
            {
              functionName: jobName,
              requestId: ctx.requestId,
              status: 200,
              latencyMs,
              ...(summaryLog.fields || {}),
            },
            options.logger
          );
        }
      } else {
        emitWrappedLog(
          "info",
          options.completionEvent || "ledger_scheduled_complete",
          `Scheduled job ${jobName} succeeded`,
          {
            functionName: jobName,
            requestId: ctx.requestId,
            status: 200,
            latencyMs,
          },
          options.logger
        );
      }
      return result;
    } catch (err) {
      const latencyMs = measureLatencyMs(startNs);
      emitWrappedLog(
        "error",
        options.errorEvent || "ledger_scheduled_error",
        options.errorMessage || `Scheduled job ${jobName} failed`,
        {
          functionName: jobName,
          requestId: ctx.requestId,
          status: 500,
          latencyMs,
          error: errorSummary(err),
        },
        options.logger
      );
      throw err;
    }
  });
}
