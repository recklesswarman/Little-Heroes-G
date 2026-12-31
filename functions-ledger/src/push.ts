// Alerts for the Android app.
//
// An alert is a document in households/{code}/push_queue: while it exists, it is waiting.
// Delivering takes the due ones out of the queue and sends them. During the household's
// bedtime they stay in the queue until it ends. Devices are in households/{code}/push_devices,
// by Firebase installation ID. Clients can read neither.
//
// Messages carry data only (no names or photos), and the app writes the words, so it can
// keep them off the lock screen.
import { Firestore, Timestamp, Transaction } from "firebase-admin/firestore";
import { getMessaging, type BatchResponse, type FidMulticastMessage } from "firebase-admin/messaging";
import { onDocumentCreated } from "firebase-functions/v2/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { AuthContext, householdRef, requireMember, requireParentSession } from "./auth";
import { bedtimeEndsAt } from "./core/bedtime.js";
import { errorSummary, logLedgerError, logLedgerWarn, runLedgerScheduledWithTrace, runLedgerTriggerWithTrace } from "./logging";

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const RETRY_MS = 5 * MINUTE_MS;
/** New shop items wait this long, so several added together become one alert. */
const SHOP_WAIT_MS = 5 * MINUTE_MS;
export const DEFAULT_TIME_ZONE = "America/New_York";
const MAX_ALERTS_PER_RUN = 200;
const MAX_DEVICES = 100;
export const DEFAULT_SWEEP_HOUSEHOLD_CONCURRENCY = 8;
export const DEFAULT_ALERT_GROUP_CONCURRENCY = 4;
export const ALERT_SWEEP_TIMEOUT_SECONDS = 240;
const GONE_CODES = new Set(["messaging/installation-id-not-registered", "messaging/registration-token-not-registered"]);

export type AlertKind =
  | "request" | "reply" | "spelling" | "app_update" | "missed" | "weekly_theme" | "weekly_items" | "kid_message" // to parents
  | "approved" | "redo" | "reward_approved" | "reward_rejected" | "shop" | "message"; // to kids

/** The two alerts about the weekly shop items come at the time the parent chose, also at bedtime (the owner's decision, #1037). */
const ANY_TIME: ReadonlySet<unknown> = new Set<AlertKind>(["weekly_theme", "weekly_items"]);

export interface Alert {
  to: "parent" | "kid";
  /** The kid it is for or about. Null on a kid alert means every kid. */
  heroId: string | null;
  kind: AlertKind;
  /** The quest, reward, message or emoji it is about, or "" when the kind says it all. */
  text: string;
  /** The approval request, shop item or message to open. For app_update, the version's number. */
  refId: string;
}

export type SendPush = (message: FidMulticastMessage) => Promise<BatchResponse>;

/** The number of the Android app's version that parents can download now, or null when that can't be read. */
export type ReadAppVersion = () => Promise<number | null>;

export interface DeliverAlertsOptions {
  groupConcurrency?: number;
  readAppVersion?: ReadAppVersion;
}

export interface SweepAlertsOptions {
  householdConcurrency?: number;
  groupConcurrency?: number;
  readAppVersion?: ReadAppVersion;
}

function normalizeConcurrency(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.trunc(value));
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Number.isFinite(concurrency) ? Math.max(1, Math.trunc(concurrency)) : 1;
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

/** Where an alert waits. The same change always gets the same one, so nobody is alerted twice. */
export function alertId(alert: Pick<Alert, "kind" | "refId" | "heroId">): string {
  return [alert.kind, alert.refId, alert.heroId ?? "all"].join("_").replace(/\//g, "_");
}

/** Adds an alert to the queue in the same transaction as the change it is about. */
export function queueAlert(
  tx: Transaction,
  hRef: FirebaseFirestore.DocumentReference,
  alert: Alert,
  nowMs: number
): void {
  tx.set(hRef.collection("push_queue").doc(alertId(alert)), {
    ...alert,
    createdAt: Timestamp.fromMillis(nowMs),
    dueAt: Timestamp.fromMillis(nowMs + (alert.kind === "shop" ? SHOP_WAIT_MS : 0)),
    // Deleted by the Firestore TTL policy on push_queue.expireAt if it was never delivered.
    expireAt: Timestamp.fromMillis(nowMs + 2 * DAY_MS)
  });
}

/** The alert for a new or answered approval request. */
export function approvalAlert(request: Record<string, unknown>): Alert | null {
  const base = {
    heroId: String(request.heroId || "") || null,
    text: String(request.title || ""),
    refId: String(request.requestId || "")
  };
  const isReward = request.kind === "reward";
  if (request.status === "pending") return { ...base, to: "parent", kind: "request" };
  // A kid alert without a kid would go to every kid.
  if (!base.heroId) return null;
  if (request.status === "approved") return { ...base, to: "kid", kind: isReward ? "reward_approved" : "approved" };
  if (request.status === "rejected") return { ...base, to: "kid", kind: isReward ? "reward_rejected" : "redo" };
  return null;
}

/** When the household's bedtime ends, or null when it isn't bedtime. */
export function quietUntilMs(household: FirebaseFirestore.DocumentData | undefined, nowMs: number): number | null {
  try {
    return bedtimeEndsAt(household?.bedtime, nowMs, String(household?.timeZone || DEFAULT_TIME_ZONE));
  } catch {
    // A saved time zone that doesn't exist must not hold every alert back for good.
    return bedtimeEndsAt(household?.bedtime, nowMs, DEFAULT_TIME_ZONE);
  }
}

function requireInstallationId(raw: unknown): string {
  const id = String(raw ?? "").trim();
  if (!/^[A-Za-z0-9_-]{10,64}$/.test(id)) {
    throw new HttpsError("invalid-argument", "installationId is required");
  }
  return id;
}

/** The version of the app on the device. Null from versions that don't say. */
function readAppVersionArg(raw: unknown): number | null {
  if (raw === undefined || raw === null) return null;
  if (!Number.isSafeInteger(raw) || Number(raw) < 1) {
    throw new HttpsError("invalid-argument", "appVersion must be a version number");
  }
  return Number(raw);
}

/** Signs a device up for alerts: a parent's phone, or the tablet of one kid. */
export async function handleRegisterPush(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>,
  nowMs: number
): Promise<Record<string, unknown>> {
  const role = args.role;
  if (role === "parent") {
    await requireParentSession(db, code, auth, nowMs);
  } else if (role === "kid") {
    await requireMember(db, code, auth);
  } else {
    throw new HttpsError("invalid-argument", "role must be parent or kid");
  }
  const installationId = requireInstallationId(args.installationId);
  const hRef = householdRef(db, code);
  const heroId = role === "kid" ? String(args.heroId ?? "").trim() : null;
  // Only parents install new versions, so a kid's tablet is never looked up by its version.
  const appVersion = role === "parent" ? readAppVersionArg(args.appVersion) : null;
  if (role === "kid") {
    if (!heroId || heroId.includes("/")) throw new HttpsError("invalid-argument", "heroId is required");
    if (!(await hRef.collection("heroes").doc(heroId).get()).exists) {
      throw new HttpsError("not-found", "Kid not found");
    }
  }
  await hRef.collection("push_devices").doc(installationId).set({
    uid: auth.uid,
    role,
    heroId,
    ...(appVersion === null ? {} : { appVersion }),
    updatedAt: Timestamp.fromMillis(nowMs)
  });
  return { registered: true };
}

export async function handleUnregisterPush(
  db: Firestore,
  code: string,
  auth: AuthContext,
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  await requireMember(db, code, auth);
  const ref = householdRef(db, code).collection("push_devices").doc(requireInstallationId(args.installationId));
  const device = await ref.get();
  if (device.exists && device.data()?.uid === auth.uid) await ref.delete();
  return { registered: false };
}

/**
 * Takes the due alerts out of the queue. Runs in a transaction, so an alert that two runs
 * both see is taken once. At bedtime all but ANY_TIME wait until it ends.
 */
async function takeDueAlerts(
  db: Firestore,
  hRef: FirebaseFirestore.DocumentReference,
  nowMs: number
): Promise<FirebaseFirestore.DocumentData[]> {
  return db.runTransaction(async (tx) => {
    const [queue, household] = await Promise.all([
      tx.get(hRef.collection("push_queue").orderBy("dueAt").limit(MAX_ALERTS_PER_RUN)),
      tx.get(hRef.collection("ledger_config").doc("household"))
    ]);
    const isDue = (d: FirebaseFirestore.DocumentSnapshot) => d.data()?.dueAt.toMillis() <= nowMs;
    const shopDue = queue.docs.some((d) => d.data().kind === "shop" && isDue(d));
    const due = queue.docs.filter((d) => isDue(d) || (shopDue && d.data().kind === "shop"));
    const quietUntil = quietUntilMs(household.data(), nowMs);
    if (quietUntil !== null) {
      const now = due.filter((d) => d.data().to === "parent" && ANY_TIME.has(d.data().kind));
      for (const d of due) {
        if (now.includes(d)) tx.delete(d.ref);
        else tx.update(d.ref, { dueAt: Timestamp.fromMillis(quietUntil) });
      }
      return now.map((d) => d.data());
    }
    for (const d of due) tx.delete(d.ref);
    return due.map((d) => d.data());
  });
}

/** The household's devices, without those that have left or been removed from it. */
async function currentDevices(db: Firestore, hRef: FirebaseFirestore.DocumentReference) {
  const devices = (await hRef.collection("push_devices").limit(MAX_DEVICES).get()).docs;
  if (devices.length === 0) return [];
  const members = await db.getAll(...devices.map((d) => hRef.collection("members").doc(String(d.data().uid))));
  await Promise.all(devices.filter((_, i) => !members[i].exists).map((d) => d.ref.delete()));
  return devices.filter((_, i) => members[i].exists);
}

/** Sends a household's due alerts. Alerts of one kind for one person go out as one. */
export async function deliverAlerts(
  db: Firestore,
  code: string,
  nowMs: number,
  send: SendPush,
  options: DeliverAlertsOptions = {}
): Promise<number> {
  const hRef = householdRef(db, code);
  const alerts = await takeDueAlerts(db, hRef, nowMs);
  if (alerts.length === 0) return 0;
  const devices = await currentDevices(db, hRef);
  if (devices.length === 0) return 0;

  const groups = new Map<string, FirebaseFirestore.DocumentData[]>();
  for (const alert of alerts) {
    // A parent gets one alert for all kids' requests; each kid gets their own.
    const key = alert.to === "parent" ? alert.kind : `${alert.kind}/${alert.heroId ?? ""}`;
    groups.set(key, [...(groups.get(key) ?? []), alert]);
  }

  const groupConcurrency = normalizeConcurrency(options.groupConcurrency, DEFAULT_ALERT_GROUP_CONCURRENCY);
  const sentCounts = await mapWithConcurrency(
    Array.from(groups.values()),
    groupConcurrency,
    async (group): Promise<number> => {
      let latest = group[group.length - 1];
      let count = group.length;
      if (latest.kind === "request") {
        // Some may have been answered while the alert waited, and older ones may still be open.
        const requests = hRef.collection("approval_requests");
        const [snaps, open] = await Promise.all([
          db.getAll(...group.map((a) => requests.doc(String(a.refId)))),
          requests.where("status", "==", "pending").count().get()
        ]);
        const waiting = group.filter((_, i) => snaps[i].data()?.status === "pending");
        if (waiting.length === 0) return 0;
        latest = waiting[waiting.length - 1];
        count = open.data().count;
      }
      if (latest.kind === "app_update") {
        // The alert may have waited all night, and that version may be gone or replaced since.
        const offered = await options.readAppVersion?.() ?? null;
        const version = Math.max(...group.map((a) => Number(a.refId)));
        if (offered !== null && offered !== version) return 0;
        latest = { ...latest, refId: String(version) };
        count = 1;
      }
      const targets = devices.filter((d) => {
        const device = d.data();
        if (latest.kind === "app_update" && !(device.appVersion < Number(latest.refId))) return false;
        return device.role === latest.to &&
          (latest.to === "parent" || latest.heroId === null || device.heroId === latest.heroId);
      });
      if (targets.length === 0) return 0;

      let groupSent = 0;
      let retry = false;
      try {
        const result = await send({
          fids: targets.map((d) => d.id),
          data: {
            kind: String(latest.kind),
            count: String(count),
            text: String(latest.text),
            refId: String(latest.refId),
            heroId: String(latest.heroId ?? "")
          },
          android: { priority: "high", ttl: DAY_MS }
        });
        groupSent = result.successCount;
        const failed = result.responses.flatMap((r, i) => (r.success ? [] : [{ device: targets[i], error: r.error }]));
        const gone = failed.filter((f) => GONE_CODES.has(String(f.error?.code)));
        await Promise.all(gone.map((f) => f.device.ref.delete()));
        if (failed.length > gone.length) {
          // Sending again would alert the devices that did get it twice.
          retry = result.successCount === 0;
          logLedgerWarn("ledger_push_failed", "Some alerts were not delivered", {
            householdCode: code,
            errorCode: failed.find((f) => !gone.includes(f))?.error?.code ?? "unknown",
            failedCount: failed.length - gone.length
          });
        }
      } catch (err) {
        retry = true;
        logLedgerError("ledger_push_error", "Sending alerts failed", { householdCode: code, error: errorSummary(err) });
      }
      if (retry) await requeue(db, hRef, group, nowMs);
      return groupSent;
    }
  );
  return sentCounts.reduce((total, count) => total + count, 0);
}

/** Puts alerts back to try again in a few minutes, for up to a day. */
async function requeue(
  db: Firestore,
  hRef: FirebaseFirestore.DocumentReference,
  alerts: FirebaseFirestore.DocumentData[],
  nowMs: number
): Promise<void> {
  const batch = db.batch();
  for (const alert of alerts) {
    if (nowMs - alert.createdAt.toMillis() > DAY_MS) continue;
    batch.set(hRef.collection("push_queue").doc(), { ...alert, dueAt: Timestamp.fromMillis(nowMs + RETRY_MS) });
  }
  await batch.commit();
}

/** Delivers what has come due in any household: after bedtime, after a shop wait, or a retry. */
export async function sweepAlerts(
  db: Firestore,
  nowMs: number,
  send: SendPush,
  options: SweepAlertsOptions = {}
): Promise<number> {
  const due = await db.collectionGroup("push_queue")
    .where("dueAt", "<=", Timestamp.fromMillis(nowMs))
    .orderBy("dueAt")
    .limit(500)
    .select()
    .get();
  const codes = Array.from(new Set(due.docs.map((d) => d.ref.parent.parent!.id)));
  const householdConcurrency = normalizeConcurrency(options.householdConcurrency, DEFAULT_SWEEP_HOUSEHOLD_CONCURRENCY);
  const groupConcurrency = normalizeConcurrency(options.groupConcurrency, DEFAULT_ALERT_GROUP_CONCURRENCY);
  const { readAppVersion } = options;
  const sentCounts = await mapWithConcurrency(codes, householdConcurrency, async (code): Promise<number> => {
    try {
      return await deliverAlerts(db, code, nowMs, send, { groupConcurrency, readAppVersion });
    } catch (err) {
      // One household's trouble must not hold up the others.
      logLedgerError("ledger_push_error", "Delivering alerts failed", { householdCode: code, error: errorSummary(err) });
      return 0;
    }
  });
  return sentCounts.reduce((total, count) => total + count, 0);
}

const sendWithFirebase: SendPush = (message) => getMessaging().sendEachForMulticast(message);

/** Sends an alert as soon as it is queued. */
export function createAlertTrigger(getDb: () => Firestore, readAppVersion: ReadAppVersion, send: SendPush = sendWithFirebase) {
  return onDocumentCreated(
    { document: "households/{code}/push_queue/{id}", region: "us-central1", minInstances: 0, memory: "256MiB" },
    async (event) => {
      // Shop items and retries are not due yet; the sweep sends them.
      if (!event.data || event.data.data().dueAt.toMillis() > Date.now()) return;
      const code = String(event.params.code);
      await runLedgerTriggerWithTrace("ledgerSendAlert", event, () => deliverAlerts(getDb(), code, Date.now(), send, { readAppVersion }), {
        completionEvent: "ledger_push_complete",
        errorEvent: "ledger_push_error",
        fields: { householdCode: code }
      });
    }
  );
}

export function createAlertSweepJob(getDb: () => Firestore, readAppVersion: ReadAppVersion, send: SendPush = sendWithFirebase) {
  return onSchedule(
    {
      schedule: "every 5 minutes",
      region: "us-central1",
      minInstances: 0,
      maxInstances: 1,
      memory: "256MiB",
      timeoutSeconds: ALERT_SWEEP_TIMEOUT_SECONDS
    },
    async () => {
      await runLedgerScheduledWithTrace("ledgerAlertSweep", () => sweepAlerts(getDb(), Date.now(), send, { readAppVersion }), {
        errorEvent: "ledger_push_error",
        errorMessage: "Alert sweep failed",
        summarize: () => null
      });
    }
  );
}
