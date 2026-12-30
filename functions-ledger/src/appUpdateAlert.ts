// The alert for parents about a new version of the Android app.
//
// The release workflow puts each build in private storage and points latest.json at it. This
// looks at that one file every half hour, and queues an alert like the others (push.ts) in each
// household with a parent's phone that has an older version. Once a version, however many phones.
import { Firestore, Timestamp } from "firebase-admin/firestore";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { householdRef } from "./auth";
import { errorSummary, logLedgerError, logLedgerWarn, runLedgerScheduledWithTrace } from "./logging";
import { queueAlert, type ReadAppVersion } from "./push";
import { ANDROID_RELEASE_FOLDER, readRelease } from "./webRules/androidRelease.js";

const RELEASE_BUCKET = "little-heroes-quest-8842.firebasestorage.app";
const HOUSEHOLDS_AT_ONCE = 8;

export type ReadFile = (path: string) => Promise<string>;

const readFromStorage: ReadFile = async (path) => {
  // Only loaded here, so that the other functions start as fast as before.
  const { getStorage } = await import("firebase-admin/storage");
  const [bytes] = await getStorage().bucket(RELEASE_BUCKET).file(path).download();
  return bytes.toString("utf8");
};

/** Never throws: without this file there is no alert, and everything else goes on. */
export function createReadAppVersion(readFile: ReadFile): ReadAppVersion {
  return async () => {
    try {
      const release = readRelease(JSON.parse(await readFile(`${ANDROID_RELEASE_FOLDER}/latest.json`)));
      if (!release) throw new Error("latest.json is not usable");
      return release.versionCode;
    } catch (err) {
      // No build yet is nothing to warn about.
      if (Number((err as { code?: unknown } | null)?.code) === 404) return null;
      logLedgerWarn("ledger_app_update_unreadable", "The newest app version could not be read, so parents get no alert about it", { error: errorSummary(err) });
      return null;
    }
  };
}

export const readAppVersion = createReadAppVersion(readFromStorage);

/** Queues the alert unless this version, or a higher one, was announced before. */
async function announce(db: Firestore, code: string, versionCode: number, nowMs: number): Promise<boolean> {
  const hRef = householdRef(db, code);
  const last = hRef.collection("push_state").doc("app_update");
  return db.runTransaction(async (tx) => {
    const before = (await tx.get(last)).data()?.versionCode ?? 0;
    // A build that was pulled back, or the same one again.
    if (before >= versionCode) return false;
    queueAlert(tx, hRef, { to: "parent", heroId: null, kind: "app_update", text: "", refId: String(versionCode) }, nowMs);
    tx.set(last, { versionCode, at: Timestamp.fromMillis(nowMs) });
    return true;
  });
}

/** Queues the alert in every household with a parent's phone on an older version. Returns how many. */
export async function queueAppUpdateAlerts(db: Firestore, nowMs: number, readVersion: ReadAppVersion): Promise<number> {
  const versionCode = await readVersion();
  if (versionCode === null) return 0;
  // Only parents' phones have an appVersion.
  const older = await db.collectionGroup("push_devices").where("appVersion", "<", versionCode).select().get();
  const waiting = [...new Set(older.docs.map((device) => device.ref.parent.parent!.id))];
  let queued = 0;
  await Promise.all(Array.from({ length: Math.min(HOUSEHOLDS_AT_ONCE, waiting.length) }, async () => {
    for (let code = waiting.pop(); code; code = waiting.pop()) {
      try {
        if (await announce(db, code, versionCode, nowMs)) queued += 1;
      } catch (err) {
        // One household's trouble must not hold up the others.
        logLedgerError("ledger_push_error", "Queueing the app update alert failed", { householdCode: code, error: errorSummary(err) });
      }
    }
  }));
  return queued;
}

export function createAppUpdateAlertJob(getDb: () => Firestore) {
  return onSchedule(
    {
      schedule: "every 30 minutes",
      region: "us-central1",
      minInstances: 0,
      maxInstances: 1,
      memory: "256MiB",
      timeoutSeconds: 240
    },
    async () => {
      await runLedgerScheduledWithTrace("ledgerAppUpdateAlert", () => queueAppUpdateAlerts(getDb(), Date.now(), readAppVersion), {
        errorEvent: "ledger_push_error",
        errorMessage: "App update alert failed",
        summarize: () => null
      });
    }
  );
}
