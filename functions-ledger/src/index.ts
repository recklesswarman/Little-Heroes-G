import { initializeApp, getApps } from "firebase-admin/app";
import { getFirestore, initializeFirestore, Firestore } from "firebase-admin/firestore";
import { HttpsError, onCall, onRequest, type CallableRequest } from "firebase-functions/v2/https";
import { dispatchLedgerAction, type DispatchOptions } from "./handler";
import { runLedgerCallableWithTrace } from "./logging";
import { createLedgerHealthHandler } from "./health";
import { createMirrorWalletSummaryTrigger } from "./mirrorWalletSummary";
import { createAlertSweepJob, createAlertTrigger } from "./push";
import { createAppUpdateAlertJob, readAppVersion } from "./appUpdateAlert";
import { createSpellingReminderJob } from "./spellingReminder";
import { DRAWING, createWeeklyItemsJob, liveTools } from "./weeklyItems";
import { createNightlyReconcileJob } from "./reconcileNightly";
import { createTestDataCleanupJob } from "./testDataCleanup";

let dbInstance: Firestore | null = null;

function getDb(): Firestore {
  if (dbInstance) return dbInstance;
  const app = getApps().length > 0 ? getApps()[0] : initializeApp();
  // Use preferRest: true in production to cut Cloud Run v2 cold-start gRPC overhead;
  // fall back to standard getFirestore() when running against the local emulator.
  if (process.env.FIRESTORE_EMULATOR_HOST) {
    dbInstance = getFirestore(app);
  } else {
    dbInstance = initializeFirestore(app, { preferRest: true });
  }
  return dbInstance;
}

// A trigger on a document makes its own connection for the event before our code runs, and then
// these settings are refused. So on Google's servers ours is made first.
if (process.env.K_SERVICE) getDb();

function extractCallerIp(rawRequest?: {
  ip?: string;
  headers?: Record<string, unknown>;
  socket?: { remoteAddress?: string };
}): string | null {
  if (!rawRequest) return null;
  // Google's front end appends the real client address to X-Forwarded-For; earlier
  // entries (and therefore req.ip behind "trust proxy") are whatever the caller sent.
  const rawForwarded = rawRequest.headers?.["x-forwarded-for"];
  const forwarded = Array.isArray(rawForwarded) ? rawForwarded.join(",") : rawForwarded;
  if (typeof forwarded === "string" && forwarded.trim()) {
    const last = forwarded.split(",").pop()?.trim();
    if (last) return last;
  }
  if (typeof rawRequest.ip === "string" && rawRequest.ip.trim()) {
    return rawRequest.ip.trim();
  }
  const remote = rawRequest.socket?.remoteAddress;
  return typeof remote === "string" && remote.trim() ? remote.trim() : null;
}

function runLedger(request: CallableRequest, options: Pick<DispatchOptions, "weekly"> = {}) {
  const auth = request.auth
    ? {
        uid: request.auth.uid,
        email: request.auth.token?.email ?? null,
        emailVerified: Boolean(request.auth.token?.email_verified),
        signInProvider: request.auth.token?.firebase?.sign_in_provider ?? null,
        signedInAtMs: Number(request.auth.token?.auth_time) * 1000 || null
      }
    : null;
  const callerIp = extractCallerIp(request.rawRequest);
  return runLedgerCallableWithTrace(request, (traceCtx, cleanData) =>
    dispatchLedgerAction(getDb(), auth, cleanData, {
      requestId: traceCtx.requestId,
      callerIp,
      ...options
    })
  );
}

export const ledger = onCall(
  {
    region: "us-central1",
    minInstances: 0,
    maxInstances: 10,
    memory: "256MiB"
  },
  async (request) => runLedger(request)
);

/** Draws one of the weekly items again. Apart from `ledger`, because it needs more memory, more time and Gemma's secret. */
export const ledgerPictures = onCall(
  { ...DRAWING, maxInstances: 2, timeoutSeconds: 120 },
  async (request) => {
    if (request.data?.action !== "remakeWeeklyItem") throw new HttpsError("invalid-argument", "Unsupported action");
    return runLedger(request, { weekly: liveTools });
  }
);

export const ledgerMirrorWalletSummary = createMirrorWalletSummaryTrigger(getDb);
export const ledgerSendAlert = createAlertTrigger(getDb, readAppVersion);
export const ledgerAlertSweep = createAlertSweepJob(getDb, readAppVersion);
export const ledgerAppUpdateAlert = createAppUpdateAlertJob(getDb);
export const ledgerSpellingReminder = createSpellingReminderJob(getDb);
export const ledgerWeeklyItems = createWeeklyItemsJob(getDb);
export const ledgerReconcileNightly = createNightlyReconcileJob(getDb);
export const testDataCleanupNightly = createTestDataCleanupJob(getDb);
export const ledgerHealth = onRequest(
  {
    region: "us-central1",
    minInstances: 0,
    maxInstances: 10,
    memory: "256MiB",
  },
  createLedgerHealthHandler(getDb)
);
