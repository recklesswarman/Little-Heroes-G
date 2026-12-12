import { FieldPath, Firestore, QueryDocumentSnapshot, Timestamp } from "firebase-admin/firestore";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { ReconcileWalletCheckpoint, reconcileWalletIncremental } from "./handler";
import { extractRequestId, logLedgerError, logLedgerInfo, logLedgerWarn } from "./logging";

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
  details: Array<{ code: string; heroId: string; drifted: boolean; mismatches: string[] }>;
}

export interface RunNightlyReconcileOptions {
  householdPageSize?: number;
  householdConcurrency?: number;
  walletConcurrency?: number;
  txnPageSize?: number;
  requestId?: string;
}

interface HouseholdWalletResult {
  heroId: string;
  drifted: boolean;
  mismatches: string[];
  txnsReplayed: number;
  nextCheckpoint?: ReconcileWalletCheckpoint;
}

interface HouseholdReconcileOutcome {
  walletsChecked: number;
  driftsFound: number;
  details: Array<{ code: string; heroId: string; drifted: boolean; mismatches: string[] }>;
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
  walletConcurrency: number,
  txnPageSize: number,
  requestId: string,
  startMs: number
): Promise<HouseholdReconcileOutcome> {
  const code = hhDoc.id;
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
    async (wDoc): Promise<HouseholdWalletResult> => {
      const heroId = wDoc.id;
      const res = await reconcileWalletIncremental(db, code, heroId, {
        walletData: wDoc.data() || {},
        checkpoint: existingCheckpoints[heroId] ?? null,
        txnPageSize,
        deferCheckpointWrite: true
      });
      const drifted = !res.ok;
      const mismatches = Object.entries(res.drift || {}).map(([k, v]) => `${k}:${v}`);
      if (drifted) {
        logLedgerError("reconcile_drift", `Nightly reconcile drift detected for hero ${heroId}`, {
          requestId,
          householdCode: code,
          heroId,
          dateKey,
          mismatches,
          driftCount: mismatches.length,
          status: 500,
          latencyMs: Date.now() - startMs,
        });
      }
      return {
        heroId,
        drifted,
        mismatches,
        txnsReplayed: res.checkedCount,
        nextCheckpoint: res.nextCheckpoint
      };
    }
  );

  const hhResults: Array<{ heroId: string; drifted: boolean; mismatches: string[]; txnsReplayed: number }> = [];
  const hhDetails: Array<{ code: string; heroId: string; drifted: boolean; mismatches: string[] }> = [];
  const checkpointUpdates: Record<string, ReconcileWalletCheckpoint> = {};
  let hhDriftsFound = 0;

  for (const outcome of walletOutcomes) {
    if (outcome.drifted) {
      hhDriftsFound++;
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
      mismatches: outcome.mismatches
    });
  }

  const batch = db.batch();
  if (Object.keys(checkpointUpdates).length > 0) {
    batch.set(ckRef, { wallets: checkpointUpdates }, { merge: true });
  }
  batch.set(hhDoc.ref.collection("ledger_reports").doc(dateKey), {
    dateKey,
    checkedAt: Timestamp.now(),
    walletsChecked: hhResults.length,
    driftsFound: hhDriftsFound,
    results: hhResults
  });
  await batch.commit();

  return {
    walletsChecked: hhResults.length,
    driftsFound: hhDriftsFound,
    details: hhDetails
  };
}

/**
 * Reconciles all wallets for every household in `authoritative` mode and writes
 * a per-household report doc at households/{code}/ledger_reports/{dateKey}.
 */
export async function runNightlyReconcile(
  db: Firestore,
  dateKey: string = new Date().toISOString().slice(0, 10),
  optsOrRequestId: RunNightlyReconcileOptions | string = {}
): Promise<NightlyReconcileSummary> {
  const startMs = Date.now();
  const opts: RunNightlyReconcileOptions = typeof optsOrRequestId === "string"
    ? { requestId: optsOrRequestId }
    : (optsOrRequestId || {});
  const requestId = (typeof opts.requestId === "string" && opts.requestId.trim())
    ? opts.requestId.trim()
    : extractRequestId();
  const householdPageSize = Math.max(1, Math.trunc(opts.householdPageSize ?? DEFAULT_HOUSEHOLD_PAGE_SIZE));
  const householdConcurrency = Math.max(1, Math.trunc(opts.householdConcurrency ?? DEFAULT_HOUSEHOLD_CONCURRENCY));
  const walletConcurrency = Math.max(1, Math.trunc(opts.walletConcurrency ?? DEFAULT_WALLET_CONCURRENCY));
  const txnPageSize = Math.max(1, Math.trunc(opts.txnPageSize ?? DEFAULT_TXN_PAGE_SIZE));

  const baseHhQuery = db
    .collection("households")
    .where("ledgerMode", "==", "authoritative")
    .orderBy(FieldPath.documentId());

  let householdsChecked = 0;
  let walletsChecked = 0;
  let driftsFound = 0;
  const details: Array<{ code: string; heroId: string; drifted: boolean; mismatches: string[] }> = [];

  let lastHouseholdDoc: QueryDocumentSnapshot | null = null;
  for (;;) {
    let pageQuery = baseHhQuery.limit(householdPageSize);
    if (lastHouseholdDoc) {
      pageQuery = pageQuery.startAfter(lastHouseholdDoc);
    }
    const hhPageSnap = await pageQuery.get();
    if (hhPageSnap.empty) break;

    const pageOutcomes = await mapWithConcurrency(
      hhPageSnap.docs,
      householdConcurrency,
      (hhDoc) => reconcileHousehold(db, hhDoc, dateKey, walletConcurrency, txnPageSize, requestId, startMs)
    );

    householdsChecked += hhPageSnap.size;
    for (const outcome of pageOutcomes) {
      walletsChecked += outcome.walletsChecked;
      driftsFound += outcome.driftsFound;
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
    details
  };
}

export function createNightlyReconcileJob(getDb: () => Firestore) {
  return onSchedule(
    {
      schedule: "0 4 * * *",
      timeZone: "America/Los_Angeles",
      region: "us-central1",
      minInstances: 0,
      memory: "256MiB",
      timeoutSeconds: NIGHTLY_RECONCILE_TIMEOUT_SECONDS
    },
    async () => {
      const requestId = extractRequestId();
      const startMs = Date.now();
      const summary = await runNightlyReconcile(getDb(), undefined, requestId);
      const latencyMs = Date.now() - startMs;
      const fields = {
        requestId,
        dateKey: summary.dateKey,
        householdsChecked: summary.householdsChecked,
        walletsChecked: summary.walletsChecked,
        driftsFound: summary.driftsFound,
        status: 200,
        latencyMs,
      };
      const message = `Nightly reconcile ${summary.dateKey}: checked ${summary.householdsChecked} household(s), ${summary.walletsChecked} wallet(s), drifts=${summary.driftsFound}`;
      if (summary.driftsFound > 0) {
        logLedgerWarn("reconcile_nightly_complete", message, fields);
      } else {
        logLedgerInfo("reconcile_nightly_complete", message, fields);
      }
    }
  );
}
