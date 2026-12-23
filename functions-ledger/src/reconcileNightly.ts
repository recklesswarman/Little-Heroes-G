import { FieldPath, Firestore, QueryDocumentSnapshot, Timestamp } from "firebase-admin/firestore";
import { defineSecret } from "firebase-functions/params";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { ReconcileWalletCheckpoint, reconcileWalletIncremental } from "./handler";
import {
  buildLedgerLogPayload,
  extractRequestId,
  getActiveLedgerTraceContext,
  householdTag,
  LedgerLogFields,
  logLedgerError,
  logLedgerInfo,
  logLedgerWarn,
  redactHouseholdPaths,
  runLedgerScheduledWithTrace
} from "./logging";

export const NTFY_URL_SECRET = defineSecret("NTFY_URL");
export const NTFY_OPS_TOKEN_SECRET = defineSecret("NTFY_OPS_TOKEN");

export interface LoggerLike {
  info: (message: string, ...args: any[]) => void;
  warn: (message: string, ...args: any[]) => void;
  error: (message: string, ...args: any[]) => void;
}

export interface NightlyReconcileWalletResult {
  heroId: string;
  drifted: boolean;
  mismatches: string[];
  txnsReplayed: number;
  error?: string;
}

export interface NightlyReconcileWalletDetail {
  code: string;
  heroId: string;
  drifted: boolean;
  mismatches: string[];
  error?: string;
  consecutiveDriftDays?: number;
}

const DEFAULT_HOUSEHOLD_PAGE_SIZE = 25;
const DEFAULT_HOUSEHOLD_CONCURRENCY = 8;
const DEFAULT_WALLET_CONCURRENCY = 4;
const DEFAULT_TXN_PAGE_SIZE = 500;
const NIGHTLY_RECONCILE_TIMEOUT_SECONDS = 540;

export interface NightlyReconcileSummary {
  dateKey: string;
  householdsChecked: number;
  walletsChecked: number;
  driftsFound: number;
  errorsFound: number;
  maxConsecutiveDriftDays: number;
  details: NightlyReconcileWalletDetail[];
}

export interface RunNightlyReconcileOptions {
  householdPageSize?: number;
  householdConcurrency?: number;
  walletConcurrency?: number;
  txnPageSize?: number;
  logger?: LoggerLike;
  requestId?: string;
}

export interface LedgerNtfyConfig {
  enabled: boolean;
  url: string;
  topic: string;
  token: string;
}

export interface SendLedgerAlertOptions {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  logger?: LoggerLike;
}

export interface SendLedgerAlertResult {
  sent: boolean;
  reason?: string;
  status?: number;
  error?: string;
}

export interface CreateNightlyReconcileJobOptions extends SendLedgerAlertOptions {
  getDateKey?: () => string;
}

/** Error text for logs and reports, with any households/{code} path segment replaced by its hh_ tag. */
export function formatErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? (err.message || err.name) : String(err);
  return redactHouseholdPaths(raw);
}

function emitLedgerLog(
  level: "info" | "warn" | "error",
  event: string,
  message: string,
  fields: LedgerLogFields,
  customLogger?: LoggerLike
): void {
  if (customLogger) {
    customLogger[level](redactHouseholdPaths(message), buildLedgerLogPayload(event, fields));
    return;
  }
  if (level === "info") logLedgerInfo(event, message, fields);
  else if (level === "warn") logLedgerWarn(event, message, fields);
  else logLedgerError(event, message, fields);
}

/**
 * Compute the previous calendar day's YYYY-MM-DD key in UTC.
 */
export function getPreviousDateKey(dateKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey || "").trim());
  if (!match) {
    return new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const prev = new Date(Date.UTC(year, month - 1, day - 1));
  return prev.toISOString().slice(0, 10);
}

/**
 * Read optional ntfy operator alert configuration from environment variables
 * (NTFY_URL, NTFY_OPS_TOPIC, NTFY_OPS_TOKEN, NTFY_ENABLED), matching server/ntfyService.js.
 * Operational ledger alerts never default to the parent-facing "little-heroes" family topic.
 */
export function getLedgerNtfyConfig(
  env: Record<string, string | undefined> = process.env
): LedgerNtfyConfig {
  const sanitize = (raw: string | undefined): string =>
    String(raw || "")
      .replace(/[^A-Za-z0-9_-]/g, "")
      .slice(0, 64);
  const opsTopic = sanitize(env.NTFY_OPS_TOPIC);
  const legacyTopic = sanitize(env.NTFY_TOPIC);
  const resolvedTopic =
    (opsTopic && opsTopic !== "little-heroes" ? opsTopic : "") ||
    (legacyTopic && legacyTopic !== "little-heroes" ? legacyTopic : "") ||
    "little-heroes-ops";
  let url = String(env.NTFY_URL || "").trim();
  while (url.endsWith("/")) url = url.slice(0, -1);
  const token = String(env.NTFY_OPS_TOKEN || env.NTFY_TOKEN || "").trim();
  return {
    enabled: String(env.NTFY_ENABLED ?? "true").toLowerCase() !== "false",
    url,
    topic: resolvedTopic,
    token
  };
}

/**
 * Build a PII-free plain-text alert body containing only household codes,
 * hero IDs, mismatch keys, and counts.
 */
export function buildReconcileAlertMessage(summary: NightlyReconcileSummary): string {
  const lines: string[] = [
    `Nightly ledger reconcile (${summary.dateKey}): ${summary.driftsFound} drift(s), ${summary.errorsFound} error(s) across ${summary.householdsChecked} household(s) / ${summary.walletsChecked} wallet(s).`
  ];
  if (summary.maxConsecutiveDriftDays > 0) {
    lines.push(`Consecutive drift days: ${summary.maxConsecutiveDriftDays}`);
  }
  const affected = summary.details
    .filter((d) => d.drifted || Boolean(d.error))
    .slice(0, 10)
    .map((d) => {
      // The household code is a join credential: ntfy only ever sees its hh_ tag.
      const tag = householdTag(d.code) || "hh_unknown";
      const target = d.heroId ? `${tag}/${d.heroId}` : tag;
      if (d.error) return `${target} (error)`;
      const keys = d.mismatches.map((m) => m.replace(/:[^:]+$/, ""));
      return `${target} [${keys.join(", ")}]`;
    });
  if (affected.length > 0) {
    lines.push(`Affected: ${affected.join("; ")}`);
  }
  return lines.join("\n");
}

/**
 * Post an alert to ntfy when driftsFound > 0 or errorsFound > 0.
 * Never throws: delivery failures or timeouts log `ledger_alert_delivery_error`.
 */
export async function sendLedgerReconcileAlert(
  summary: NightlyReconcileSummary,
  options: SendLedgerAlertOptions = {}
): Promise<SendLedgerAlertResult> {
  if (summary.driftsFound <= 0 && summary.errorsFound <= 0) {
    return { sent: false, reason: "no-issues" };
  }

  const config = getLedgerNtfyConfig(options.env ?? process.env);
  if (!config.enabled) {
    emitLedgerLog(
      "warn",
      "ledger_alert_skipped",
      "Ledger reconcile alert not sent: ntfy alerts are disabled",
      { reason: "disabled", driftsFound: summary.driftsFound, errorsFound: summary.errorsFound },
      options.logger
    );
    return { sent: false, reason: "disabled" };
  }
  if (!config.url) {
    emitLedgerLog(
      "warn",
      "ledger_alert_skipped",
      "Ledger reconcile alert not sent: no ntfy URL is configured",
      { reason: "unconfigured", driftsFound: summary.driftsFound, errorsFound: summary.errorsFound },
      options.logger
    );
    return { sent: false, reason: "unconfigured" };
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 5000;

  const headers: Record<string, string> = {
    Title: `Ledger reconcile alert (${summary.dateKey})`,
    Tags: summary.maxConsecutiveDriftDays > 1 || summary.errorsFound > 0 ? "rotating_light" : "warning",
    Priority: summary.maxConsecutiveDriftDays > 1 ? "5" : "4",
    "Content-Type": "text/plain; charset=utf-8"
  };
  const activeTrace = getActiveLedgerTraceContext();
  if (activeTrace) {
    headers["X-Request-Id"] = activeTrace.requestId;
    headers.traceparent = activeTrace.traceparent;
  }
  if (config.token) {
    headers.Authorization = `Bearer ${config.token}`;
  }

  const url = `${config.url}/${config.topic}`;
  const body = buildReconcileAlertMessage(summary);

  try {
    const resp = await fetchImpl(url, {
      method: "POST",
      headers,
      body,
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!resp.ok) {
      emitLedgerLog(
        "error",
        "ledger_alert_delivery_error",
        "Failed to deliver ledger alert to ntfy",
        {
          dateKey: summary.dateKey,
          driftsFound: summary.driftsFound,
          errorsFound: summary.errorsFound,
          status: resp.status
        },
        options.logger
      );
      return { sent: false, reason: "http-error", status: resp.status };
    }
    return { sent: true, status: resp.status };
  } catch (err) {
    const error = formatErrorMessage(err);
    emitLedgerLog(
      "error",
      "ledger_alert_delivery_error",
      "Failed to deliver ledger alert to ntfy",
      {
        dateKey: summary.dateKey,
        driftsFound: summary.driftsFound,
        errorsFound: summary.errorsFound,
        error
      },
      options.logger
    );
    return { sent: false, reason: "network-error", error };
  }
}

interface HouseholdWalletOutcome extends NightlyReconcileWalletResult {
  nextCheckpoint?: ReconcileWalletCheckpoint;
}

interface HouseholdReconcileOutcome {
  walletsChecked: number;
  driftsFound: number;
  errorsFound: number;
  consecutiveDriftDays: number;
  details: NightlyReconcileWalletDetail[];
}

interface ReconcileRunCounters {
  driftsFound: number;
  errorsFound: number;
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.trunc(concurrency));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workerCount = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

async function reconcileHousehold(
  db: Firestore,
  hhDoc: QueryDocumentSnapshot,
  dateKey: string,
  prevDateKey: string,
  walletConcurrency: number,
  txnPageSize: number,
  requestId: string,
  startMs: number,
  counters: ReconcileRunCounters,
  customLog?: LoggerLike
): Promise<HouseholdReconcileOutcome> {
  const code = hhDoc.id;

  try {
    const ckRef = hhDoc.ref.collection("ledger_config").doc("reconcile");
    const [walletsSnap, ckSnap] = await Promise.all([
      hhDoc.ref.collection("wallets").get(),
      ckRef.get()
    ]);

    const existingCheckpoints = (ckSnap.data()?.wallets || {}) as Record<
      string,
      Partial<ReconcileWalletCheckpoint> | undefined
    >;

    const walletOutcomes = await mapWithConcurrency(
      walletsSnap.docs,
      walletConcurrency,
      async (wDoc): Promise<HouseholdWalletOutcome> => {
        const heroId = wDoc.id;
        try {
          const walletData = wDoc.data();
          const res = await reconcileWalletIncremental(db, code, heroId, {
            ...(walletData !== undefined ? { walletData } : {}),
            checkpoint: existingCheckpoints[heroId] ?? null,
            txnPageSize,
            deferCheckpointWrite: true
          });
          const drifted = !res.ok;
          const mismatches = Object.entries(res.drift || {}).map(([k, v]) => `${k}:${v}`);
          return {
            heroId,
            drifted,
            mismatches,
            txnsReplayed: res.checkedCount,
            nextCheckpoint: res.nextCheckpoint
          };
        } catch (walletErr) {
          counters.errorsFound++;
          const error = formatErrorMessage(walletErr);
          emitLedgerLog(
            "error",
            "ledger_reconcile_error",
            `Ledger wallet reconciliation failed for hero ${heroId}`,
            {
              requestId,
              householdCode: code,
              heroId,
              dateKey,
              mismatches: [],
              driftsFound: counters.driftsFound,
              errorsFound: counters.errorsFound,
              error,
              status: 500,
              latencyMs: Date.now() - startMs
            },
            customLog
          );
          return {
            heroId,
            drifted: false,
            mismatches: [],
            txnsReplayed: 0,
            error
          };
        }
      }
    );

    const hasDrift = walletOutcomes.some((o) => o.drifted);
    let prevConsecutiveDriftDays = 0;
    if (hasDrift) {
      try {
        const prevReportSnap = await hhDoc.ref
          .collection("ledger_reports")
          .doc(prevDateKey)
          .get();
        if (prevReportSnap.exists) {
          const prevData = prevReportSnap.data() || {};
          if (typeof prevData.consecutiveDriftDays === "number" && prevData.consecutiveDriftDays > 0) {
            prevConsecutiveDriftDays = prevData.consecutiveDriftDays;
          } else if (Number(prevData.driftsFound) > 0) {
            prevConsecutiveDriftDays = 1;
          }
        }
      } catch (prevErr) {
        emitLedgerLog(
          "warn",
          "ledger_reconcile_prev_report_error",
          "Failed to read previous ledger report for consecutive drift count",
          {
            requestId,
            householdCode: code,
            dateKey,
            prevDateKey,
            error: formatErrorMessage(prevErr)
          },
          customLog
        );
      }
    }

    const hhResults: NightlyReconcileWalletResult[] = [];
    const hhDetails: NightlyReconcileWalletDetail[] = [];
    const checkpointUpdates: Record<string, ReconcileWalletCheckpoint> = {};
    let hhDriftsFound = 0;
    let hhErrorsFound = 0;

    for (const outcome of walletOutcomes) {
      if (outcome.error) {
        hhErrorsFound++;
        hhResults.push({
          heroId: outcome.heroId,
          drifted: false,
          mismatches: [],
          txnsReplayed: 0,
          error: outcome.error
        });
        hhDetails.push({
          code,
          heroId: outcome.heroId,
          drifted: false,
          mismatches: [],
          error: outcome.error
        });
        continue;
      }

      if (outcome.drifted) {
        hhDriftsFound++;
        counters.driftsFound++;
        const consecutiveDriftDays = prevConsecutiveDriftDays + 1;
        const driftFields: LedgerLogFields = {
          requestId,
          householdCode: code,
          heroId: outcome.heroId,
          dateKey,
          mismatches: outcome.mismatches,
          driftCount: outcome.mismatches.length,
          driftsFound: counters.driftsFound,
          errorsFound: counters.errorsFound,
          consecutiveDriftDays,
          status: 500,
          latencyMs: Date.now() - startMs
        };
        if (customLog) {
          customLog.error(
            `Nightly reconcile drift detected for hero ${outcome.heroId}`,
            buildLedgerLogPayload("reconcile_drift", driftFields)
          );
        } else {
          logLedgerError("reconcile_drift", `Nightly reconcile drift detected for hero ${outcome.heroId}`, driftFields);
        }
      } else if (outcome.nextCheckpoint) {
        checkpointUpdates[outcome.heroId] = outcome.nextCheckpoint;
      }

      hhResults.push({
        heroId: outcome.heroId,
        drifted: outcome.drifted,
        mismatches: outcome.mismatches,
        txnsReplayed: outcome.txnsReplayed
      });
      hhDetails.push({
        code,
        heroId: outcome.heroId,
        drifted: outcome.drifted,
        mismatches: outcome.mismatches,
        ...(outcome.drifted ? { consecutiveDriftDays: prevConsecutiveDriftDays + 1 } : {})
      });
    }

    const consecutiveDriftDays = hhDriftsFound > 0 ? prevConsecutiveDriftDays + 1 : 0;

    const batch = db.batch();
    if (Object.keys(checkpointUpdates).length > 0) {
      batch.set(ckRef, { wallets: checkpointUpdates }, { merge: true });
    }
    batch.set(hhDoc.ref.collection("ledger_reports").doc(dateKey), {
      dateKey,
      checkedAt: Timestamp.now(),
      walletsChecked: hhResults.length,
      driftsFound: hhDriftsFound,
      errorsFound: hhErrorsFound,
      consecutiveDriftDays,
      results: hhResults
    });
    await batch.commit();

    return {
      walletsChecked: hhResults.length,
      driftsFound: hhDriftsFound,
      errorsFound: hhErrorsFound,
      consecutiveDriftDays,
      details: hhDetails
    };
  } catch (hhErr) {
    counters.errorsFound++;
    const error = formatErrorMessage(hhErr);
    emitLedgerLog(
      "error",
      "ledger_reconcile_error",
      "Ledger household reconciliation failed",
      {
        requestId,
        householdCode: code,
        heroId: null,
        dateKey,
        mismatches: [],
        driftsFound: counters.driftsFound,
        errorsFound: counters.errorsFound,
        error,
        status: 500,
        latencyMs: Date.now() - startMs
      },
      customLog
    );
    try {
      await hhDoc.ref.collection("ledger_reports").doc(dateKey).set({
        dateKey,
        checkedAt: Timestamp.now(),
        walletsChecked: 0,
        driftsFound: 0,
        errorsFound: 1,
        consecutiveDriftDays: 0,
        error,
        results: []
      });
    } catch (reportErr) {
      emitLedgerLog(
        "error",
        "ledger_reconcile_error",
        "Failed to persist household reconciliation error report",
        {
          requestId,
          householdCode: code,
          heroId: null,
          dateKey,
          mismatches: [],
          driftsFound: counters.driftsFound,
          errorsFound: counters.errorsFound,
          error: formatErrorMessage(reportErr),
          status: 500,
          latencyMs: Date.now() - startMs
        },
        customLog
      );
    }
    return {
      walletsChecked: 0,
      driftsFound: 0,
      errorsFound: 1,
      consecutiveDriftDays: 0,
      details: [
        {
          code,
          heroId: "",
          drifted: false,
          mismatches: [],
          error
        }
      ]
    };
  }
}

/**
 * Reconciles all wallets for every household in `authoritative` mode and writes
 * a per-household report doc at households/{code}/ledger_reports/{dateKey}.
 * Failures are isolated per wallet and per household so one error never aborts others.
 */
export async function runNightlyReconcile(
  db: Firestore,
  dateKey: string = new Date().toISOString().slice(0, 10),
  optionsOrRequestId: RunNightlyReconcileOptions | string = {}
): Promise<NightlyReconcileSummary> {
  const opts: RunNightlyReconcileOptions =
    typeof optionsOrRequestId === "string"
      ? { requestId: optionsOrRequestId }
      : optionsOrRequestId || {};
  const requestId = (typeof opts.requestId === "string" && opts.requestId.trim())
    ? opts.requestId.trim()
    : extractRequestId();
  const customLog = opts.logger;
  const startMs = Date.now();
  const prevDateKey = getPreviousDateKey(dateKey);
  const householdPageSize = Math.max(1, Math.trunc(opts.householdPageSize ?? DEFAULT_HOUSEHOLD_PAGE_SIZE));
  const householdConcurrency = Math.max(1, Math.trunc(opts.householdConcurrency ?? DEFAULT_HOUSEHOLD_CONCURRENCY));
  const walletConcurrency = Math.max(1, Math.trunc(opts.walletConcurrency ?? DEFAULT_WALLET_CONCURRENCY));
  const txnPageSize = Math.max(1, Math.trunc(opts.txnPageSize ?? DEFAULT_TXN_PAGE_SIZE));

  const baseHhQuery = db
    .collection("households")
    .where("ledgerMode", "==", "authoritative")
    .orderBy(FieldPath.documentId())
    .select();

  let householdsChecked = 0;
  let walletsChecked = 0;
  let driftsFound = 0;
  let errorsFound = 0;
  let maxConsecutiveDriftDays = 0;
  const details: NightlyReconcileWalletDetail[] = [];
  const counters: ReconcileRunCounters = { driftsFound: 0, errorsFound: 0 };

  let lastHouseholdDoc: QueryDocumentSnapshot | null = null;
  for (;;) {
    let pageQuery = baseHhQuery.limit(householdPageSize);
    if (lastHouseholdDoc) {
      pageQuery = pageQuery.startAfter(lastHouseholdDoc);
    }

    let hhPageSnap: FirebaseFirestore.QuerySnapshot;
    try {
      hhPageSnap = await pageQuery.get();
    } catch (err) {
      // Without the household list nothing can be checked: log the error event the alert policy watches.
      emitLedgerLog(
        "error",
        "ledger_reconcile_error",
        "Nightly reconcile could not list households",
        { dateKey, stage: "list_households", error: formatErrorMessage(err), requestId },
        customLog
      );
      throw err;
    }

    if (hhPageSnap.empty) break;

    const pageOutcomes = await mapWithConcurrency(
      hhPageSnap.docs,
      householdConcurrency,
      (hhDoc) =>
        reconcileHousehold(
          db,
          hhDoc,
          dateKey,
          prevDateKey,
          walletConcurrency,
          txnPageSize,
          requestId,
          startMs,
          counters,
          customLog
        )
    );

    householdsChecked += hhPageSnap.size;
    for (const outcome of pageOutcomes) {
      walletsChecked += outcome.walletsChecked;
      driftsFound += outcome.driftsFound;
      errorsFound += outcome.errorsFound;
      if (outcome.consecutiveDriftDays > maxConsecutiveDriftDays) {
        maxConsecutiveDriftDays = outcome.consecutiveDriftDays;
      }
      details.push(...outcome.details);
    }

    if (hhPageSnap.size < householdPageSize) break;
    lastHouseholdDoc = hhPageSnap.docs[hhPageSnap.docs.length - 1];
  }

  return {
    dateKey,
    householdsChecked,
    walletsChecked,
    driftsFound,
    errorsFound,
    maxConsecutiveDriftDays,
    details
  };
}

export function createNightlyReconcileJob(
  getDb: () => Firestore,
  options: CreateNightlyReconcileJobOptions = {}
) {
  return onSchedule(
    {
      schedule: "0 4 * * *",
      timeZone: "America/Los_Angeles",
      region: "us-central1",
      minInstances: 0,
      memory: "256MiB",
      timeoutSeconds: NIGHTLY_RECONCILE_TIMEOUT_SECONDS,
      secrets: [NTFY_URL_SECRET, NTFY_OPS_TOKEN_SECRET]
    },
    async () => {
      await runLedgerScheduledWithTrace(
        "ledgerReconcileNightly",
        async (ctx) => {
          const startMs = Date.now();
          const dateKey = options.getDateKey ? options.getDateKey() : undefined;
          const summary = await runNightlyReconcile(getDb(), dateKey, {
            logger: options.logger,
            requestId: ctx.requestId
          });
          const latencyMs = Date.now() - startMs;
          const fields: LedgerLogFields = {
            requestId: ctx.requestId,
            dateKey: summary.dateKey,
            householdsChecked: summary.householdsChecked,
            walletsChecked: summary.walletsChecked,
            driftsFound: summary.driftsFound,
            errorsFound: summary.errorsFound,
            maxConsecutiveDriftDays: summary.maxConsecutiveDriftDays,
            status: 200,
            latencyMs
          };
          const message = `Nightly reconcile ${summary.dateKey}: checked ${summary.householdsChecked} household(s), ${summary.walletsChecked} wallet(s), drifts=${summary.driftsFound}, errors=${summary.errorsFound}`;
          if (summary.driftsFound > 0 || summary.errorsFound > 0) {
            emitLedgerLog("warn", "ledger_reconcile_summary", message, fields, options.logger);
            const alertOptions: SendLedgerAlertOptions = options.env
              ? options
              : {
                  ...options,
                  env: {
                    ...process.env,
                    NTFY_URL: NTFY_URL_SECRET.value() || process.env.NTFY_URL,
                    NTFY_OPS_TOKEN: NTFY_OPS_TOKEN_SECRET.value() || process.env.NTFY_OPS_TOKEN
                  }
                };
            await sendLedgerReconcileAlert(summary, alertOptions);
          } else {
            emitLedgerLog("info", "ledger_reconcile_summary", message, fields, options.logger);
          }
          return summary;
        },
        {
          errorEvent: "ledger_reconcile_fatal_error",
          errorMessage: "Nightly ledger reconcile failed with fatal error",
          logger: options.logger,
          // Summary log is emitted above before outbound alert delivery so latencyMs excludes alert network time.
          summarize: () => null
        }
      );
    }
  );
}
