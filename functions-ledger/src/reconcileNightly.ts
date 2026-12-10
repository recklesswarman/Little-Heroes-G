import { Firestore, Timestamp } from "firebase-admin/firestore";
import * as logger from "firebase-functions/logger";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { reconcileWalletIncremental } from "./handler";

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
  logger?: LoggerLike;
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

function formatErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message || err.name;
  return String(err);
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
 * Read optional ntfy alert configuration from environment variables
 * (NTFY_URL, NTFY_TOPIC, NTFY_TOKEN, NTFY_ENABLED), matching server/ntfyService.js.
 */
export function getLedgerNtfyConfig(
  env: Record<string, string | undefined> = process.env
): LedgerNtfyConfig {
  const rawTopic = String(env.NTFY_TOPIC || "little-heroes")
    .replace(/[^A-Za-z0-9_-]/g, "")
    .slice(0, 64);
  return {
    enabled: String(env.NTFY_ENABLED ?? "true").toLowerCase() !== "false",
    url: String(env.NTFY_URL || "").trim().replace(/\/+$/, ""),
    topic: rawTopic || "little-heroes",
    token: env.NTFY_TOKEN ? String(env.NTFY_TOKEN).trim() : ""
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
      const target = d.heroId ? `${d.code}/${d.heroId}` : d.code;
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
  const log = options.logger ?? logger;
  if (summary.driftsFound <= 0 && summary.errorsFound <= 0) {
    return { sent: false, reason: "no-issues" };
  }

  const config = getLedgerNtfyConfig(options.env ?? process.env);
  if (!config.enabled) {
    return { sent: false, reason: "disabled" };
  }
  if (!config.url) {
    return { sent: false, reason: "unconfigured" };
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 5000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const headers: Record<string, string> = {
    Title: `Ledger reconcile alert (${summary.dateKey})`,
    Tags: summary.maxConsecutiveDriftDays > 1 || summary.errorsFound > 0 ? "rotating_light" : "warning",
    Priority: summary.maxConsecutiveDriftDays > 1 ? "5" : "4",
    "Content-Type": "text/plain; charset=utf-8"
  };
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
      signal: controller.signal
    });
    if (!resp.ok) {
      log.error("Failed to deliver ledger alert to ntfy", {
        event: "ledger_alert_delivery_error",
        dateKey: summary.dateKey,
        driftsFound: summary.driftsFound,
        errorsFound: summary.errorsFound,
        status: resp.status
      });
      return { sent: false, reason: "http-error", status: resp.status };
    }
    return { sent: true, status: resp.status };
  } catch (err) {
    const error = formatErrorMessage(err);
    log.error("Failed to deliver ledger alert to ntfy", {
      event: "ledger_alert_delivery_error",
      dateKey: summary.dateKey,
      driftsFound: summary.driftsFound,
      errorsFound: summary.errorsFound,
      error
    });
    return { sent: false, reason: "network-error", error };
  } finally {
    clearTimeout(timer);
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
  options: RunNightlyReconcileOptions = {}
): Promise<NightlyReconcileSummary> {
  const log = options.logger ?? logger;
  const prevDateKey = getPreviousDateKey(dateKey);

  const hhSnap = await db
    .collection("households")
    .where("ledgerMode", "==", "authoritative")
    .get();

  let householdsChecked = 0;
  let walletsChecked = 0;
  let driftsFound = 0;
  let errorsFound = 0;
  let maxConsecutiveDriftDays = 0;
  const details: NightlyReconcileWalletDetail[] = [];

  for (const hhDoc of hhSnap.docs) {
    const code = hhDoc.id;
    householdsChecked++;

    try {
      let prevConsecutiveDriftDays = 0;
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
        log.warn("Failed to read previous ledger report for consecutive drift count", {
          event: "ledger_reconcile_prev_report_error",
          dateKey,
          prevDateKey,
          code,
          error: formatErrorMessage(prevErr)
        });
      }

      const walletsSnap = await hhDoc.ref.collection("wallets").get();
      const hhResults: NightlyReconcileWalletResult[] = [];
      let hhDriftsFound = 0;
      let hhErrorsFound = 0;

      for (const wDoc of walletsSnap.docs) {
        const heroId = wDoc.id;
        walletsChecked++;
        try {
          const res = await reconcileWalletIncremental(db, code, heroId);
          const drifted = !res.ok;
          const mismatches = Object.entries(res.drift || {}).map(([k, v]) => `${k}:${v}`);
          if (drifted) {
            driftsFound++;
            hhDriftsFound++;
            const consecutiveDriftDays = prevConsecutiveDriftDays + 1;
            log.error("Ledger balance drift detected", {
              event: "ledger_reconcile_drift",
              dateKey,
              code,
              heroId,
              mismatches,
              driftsFound,
              errorsFound,
              consecutiveDriftDays
            });
          }
          hhResults.push({
            heroId,
            drifted,
            mismatches,
            txnsReplayed: res.checkedCount
          });
          details.push({
            code,
            heroId,
            drifted,
            mismatches,
            ...(drifted ? { consecutiveDriftDays: prevConsecutiveDriftDays + 1 } : {})
          });
        } catch (walletErr) {
          errorsFound++;
          hhErrorsFound++;
          const error = formatErrorMessage(walletErr);
          log.error("Ledger wallet reconciliation failed", {
            event: "ledger_reconcile_error",
            dateKey,
            code,
            heroId,
            mismatches: [],
            driftsFound,
            errorsFound,
            error
          });
          hhResults.push({
            heroId,
            drifted: false,
            mismatches: [],
            txnsReplayed: 0,
            error
          });
          details.push({
            code,
            heroId,
            drifted: false,
            mismatches: [],
            error
          });
        }
      }

      const consecutiveDriftDays = hhDriftsFound > 0 ? prevConsecutiveDriftDays + 1 : 0;
      if (consecutiveDriftDays > maxConsecutiveDriftDays) {
        maxConsecutiveDriftDays = consecutiveDriftDays;
      }

      await hhDoc.ref.collection("ledger_reports").doc(dateKey).set({
        dateKey,
        checkedAt: Timestamp.now(),
        walletsChecked: hhResults.length,
        driftsFound: hhDriftsFound,
        errorsFound: hhErrorsFound,
        consecutiveDriftDays,
        results: hhResults
      });
    } catch (hhErr) {
      errorsFound++;
      const error = formatErrorMessage(hhErr);
      log.error("Ledger household reconciliation failed", {
        event: "ledger_reconcile_error",
        dateKey,
        code,
        heroId: null,
        mismatches: [],
        driftsFound,
        errorsFound,
        error
      });
      details.push({
        code,
        heroId: "",
        drifted: false,
        mismatches: [],
        error
      });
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
        log.error("Failed to persist household reconciliation error report", {
          event: "ledger_reconcile_error",
          dateKey,
          code,
          heroId: null,
          mismatches: [],
          driftsFound,
          errorsFound,
          error: formatErrorMessage(reportErr)
        });
      }
    }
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
  const log = options.logger ?? logger;
  return onSchedule(
    {
      schedule: "0 4 * * *",
      timeZone: "America/Los_Angeles",
      region: "us-central1",
      minInstances: 0,
      memory: "256MiB"
    },
    async () => {
      const dateKey = options.getDateKey ? options.getDateKey() : undefined;
      const summary = await runNightlyReconcile(getDb(), dateKey, { logger: log });
      log.info("Nightly ledger reconciliation completed", {
        event: "ledger_reconcile_summary",
        dateKey: summary.dateKey,
        householdsChecked: summary.householdsChecked,
        walletsChecked: summary.walletsChecked,
        driftsFound: summary.driftsFound,
        errorsFound: summary.errorsFound,
        maxConsecutiveDriftDays: summary.maxConsecutiveDriftDays
      });
      if (summary.driftsFound > 0 || summary.errorsFound > 0) {
        await sendLedgerReconcileAlert(summary, options);
      }
    }
  );
}
