import type { Firestore } from "firebase-admin/firestore";
import {
  SERVICE_NAME,
  errorSummary,
  logLedgerWarn,
  runLedgerHttpWithTrace,
  type LedgerHttpRequestLike,
} from "./logging";

export const DEFAULT_LEDGER_HEALTH_TIMEOUT_MS = 2_500;
export const DEFAULT_LEDGER_HEALTH_CACHE_MS = 10_000;

export interface LedgerHealthResult {
  ok: boolean;
  status: "ok" | "degraded";
  checks: {
    firestore: {
      ok: boolean;
      error?: string;
    };
  };
}

export interface LedgerHealthOptions {
  timeoutMs?: number;
  cacheMs?: number;
  now?: () => number;
}

interface HealthResponseLike {
  statusCode?: number;
  setHeader(name: string, value: string): void;
  status(code: number): {
    json(body: unknown): unknown;
  };
}

async function runWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const err = new Error("timeout");
      err.name = "AbortError";
      reject(err);
    }, timeoutMs);
  });
  // Avoid unhandled rejection if the underlying Firestore call rejects after timeout.
  promise.catch(() => undefined);
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

export async function checkLedgerReadiness(
  getDb: () => Firestore,
  { timeoutMs = DEFAULT_LEDGER_HEALTH_TIMEOUT_MS }: Pick<LedgerHealthOptions, "timeoutMs"> = {}
): Promise<LedgerHealthResult> {
  try {
    const db = getDb();
    await runWithTimeout(
      Promise.resolve().then(() => db.collection("_health").doc("ping").get()),
      timeoutMs
    );
    return {
      ok: true,
      status: "ok",
      checks: {
        firestore: { ok: true },
      },
    };
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "AbortError";
    logLedgerWarn("ledger_health_firestore_failed", "Ledger Firestore readiness check failed", {
      error: timedOut ? "timeout" : errorSummary(err, "unavailable"),
    });
    return {
      ok: false,
      status: "degraded",
      checks: {
        firestore: { ok: false, error: timedOut ? "timeout" : "unavailable" },
      },
    };
  }
}

export function createLedgerHealthHandler(
  getDb: () => Firestore,
  {
    timeoutMs = DEFAULT_LEDGER_HEALTH_TIMEOUT_MS,
    cacheMs = DEFAULT_LEDGER_HEALTH_CACHE_MS,
    now = () => Date.now(),
  }: LedgerHealthOptions = {}
) {
  let cached: LedgerHealthResult | null = null;
  let cachedAt = 0;
  let inFlight: Promise<LedgerHealthResult> | null = null;

  return async function handleLedgerHealth(
    req: LedgerHttpRequestLike | unknown,
    res: HealthResponseLike
  ): Promise<void> {
    await runLedgerHttpWithTrace(
      req,
      res,
      async () => {
        res.setHeader("Cache-Control", "no-store");
        let result: LedgerHealthResult;
        if (cached && now() - cachedAt < cacheMs) {
          result = cached;
        } else {
          if (!inFlight) {
            inFlight = checkLedgerReadiness(getDb, { timeoutMs }).finally(() => {
              inFlight = null;
            });
          }
          result = await inFlight;
          cached = result;
          cachedAt = now();
        }
        res.status(result.ok ? 200 : 503).json({
          status: result.status,
          service: SERVICE_NAME,
          checks: result.checks,
        });
      },
      {
        functionName: "ledgerHealth",
        event: "ledger_health_request",
        path: "/ledgerHealth",
      }
    );
  };
}
