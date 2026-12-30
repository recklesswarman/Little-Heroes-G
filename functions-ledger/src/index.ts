import { initializeApp, getApps } from "firebase-admin/app";
import { getFirestore, initializeFirestore, Firestore } from "firebase-admin/firestore";
import { onCall, onRequest } from "firebase-functions/v2/https";
import { dispatchLedgerAction } from "./handler";
import { runLedgerCallableWithTrace } from "./logging";
import { createLedgerHealthHandler } from "./health";
import { createMirrorWalletSummaryTrigger } from "./mirrorWalletSummary";
import { createAlertSweepJob, createAlertTrigger } from "./push";
import { createAppUpdateAlertJob, readAppVersion } from "./appUpdateAlert";
import { createSpellingReminderJob } from "./spellingReminder";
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

export const ledger = onCall(
  {
    region: "us-central1",
    minInstances: 0,
    maxInstances: 10,
    memory: "256MiB"
  },
  async (request) => {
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
        callerIp
      })
    );
  }
);

export const ledgerMirrorWalletSummary = createMirrorWalletSummaryTrigger(getDb);
export const ledgerSendAlert = createAlertTrigger(getDb, readAppVersion);
export const ledgerAlertSweep = createAlertSweepJob(getDb, readAppVersion);
export const ledgerAppUpdateAlert = createAppUpdateAlertJob(getDb);
export const ledgerSpellingReminder = createSpellingReminderJob(getDb);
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
