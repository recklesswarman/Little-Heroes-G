import { FieldPath, FieldValue, Firestore, QueryDocumentSnapshot, Timestamp, Transaction } from "firebase-admin/firestore";
import { starterLists, writeFirstShopAndRules, writeStarterLists } from "./starterChores";
import { HttpsError } from "firebase-functions/v2/https";
import {
  AuthContext,
  buildParentSession,
  normalizeCode,
  householdRef,
  requireLedgerAccess,
  requireParentSession,
  handleJoinHousehold,
  handleCreateInviteToken,
  handleRevokeInviteTokens,
  handleAddParent,
  handleRemoveParent,
  handleRevokeDevice,
  handleGetParentPinStatus,
  handleVerifyParentPin,
  handleSetParentPin,
  isRealAccount,
  isRetiredSharedHouseholdCode,
  RETIRED_SHARED_HOUSEHOLD_MESSAGE
} from "./auth";
import {
  handlePasskeyRegisterBegin,
  handlePasskeyRegisterFinish,
  handlePasskeyAuthBegin,
  handlePasskeyAuthFinish,
  handleRemovePasskey,
  handleListPasskeys
} from "./passkeys";
import { handleReplyToMessage, handleSendKidMessage, handleSetBedtime } from "./family";
import { handleDeleteMessages, handleGetVoiceMessage, handleMarkMessagesSeen, handleSendParentMessage } from "./voiceMessages";
import { handleLogStorySafety, handleSaveKidLearning, handleSaveKidProfile, handleSaveParentSettings } from "./settings";
import { handleSaveScreenMinutes } from "./screenMinutes";
import { handleSaveSpelling } from "./spelling";
import { handleRemoveChore, handleSaveChore, waitingRequestsFor } from "./chores";
import {
  answerHabit, closeClaim, countHabit, habitGoalsRef, handleRemoveHabitGoal, handleSetHabitGoal, hasGift, openGoals, planClaim, readClaim,
  type OpenGoals
} from "./habitGoals";
import { approvalAlert, handleRegisterPush, handleUnregisterPush, queueAlert } from "./push";
import { handleRemoveMissedChore, handleReportMissedChore, missedChoreId, readLogLine } from "./missedChores";
import {
  handleAnswerWeeklyItems, handleChangeWeeklyItem, handleGetWeeklySeries, handleRemakeWeeklyItem, handleSaveWeeklyItems, handleSetWeeklyTheme,
  type Tools as WeeklyTools
} from "./weeklyItems";
import { isSecurityAudited, logSecurityEvent } from "./securityAudit";
import {
  errorSummary,
  extractRequestId,
  logLedgerError,
  logLedgerInfo,
  logLedgerWarn,
  statusFromError
} from "./logging";

import * as core from "./core/core.js";
import * as ids from "./core/ids.js";
import * as curvesMod from "./core/curves.js";
import { GOLDEN_VILLAIN_BONUS_TOKENS, isGoldenVillain } from "./core/goldenVillain.js";
import { playIsSpent, playRewardFor, playRewardRule } from "./core/playRewards.js";
import * as currenciesMod from "./core/currencies.js";

const MAX_BOUND = 100_000;
/** How late a chore done offline can arrive and still count for the day it was done. */
const MAX_LATE_MS = 72 * 60 * 60 * 1000;

export interface DispatchOptions {
  nowMs?: number;
  requestId?: string;
  callerIp?: string | null;
  verifyPasskeyAuth?: Parameters<typeof handlePasskeyAuthFinish>[5];
  verifyPasskeyRegister?: Parameters<typeof handlePasskeyRegisterFinish>[5];
  /** What draws and keeps the weekly items' pictures. Only `ledgerPictures` can draw, so only it sets this. */
  weekly?: WeeklyTools;
  /**
   * Set only by countMissedChore, never from a request: the refused chore a parent is counting.
   * It may be older than MAX_LATE_MS and go past the day's limit.
   */
  parentCount?: { key: string };
}

const DEFAULT_TIME_ZONE = "America/New_York";

function formatDayInTimeZone(nowMs: number, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(new Date(nowMs));
  } catch {
    return new Date(nowMs).toISOString().slice(0, 10);
  }
}

function assertBoundedInt(val: unknown, label: string, min = 0, max = MAX_BOUND): number {
  const num = Number(val);
  if (!Number.isSafeInteger(num) || num < min || num > max) {
    throw new HttpsError("invalid-argument", `${label} must be an integer in [${min}, ${max}]`);
  }
  return num;
}

/**
 * When a chore was really done, for one sent later from an offline queue. Null means now.
 * A clock that runs fast is treated as now, so a chore is never credited to a future day.
 */
function parseOccurredAtMs(raw: unknown, nowMs: number, maxLateMs: number = MAX_LATE_MS): number | null {
  if (raw === undefined || raw === null) return null;
  const ms = typeof raw === "string" ? Date.parse(raw) : NaN;
  if (!Number.isFinite(ms)) {
    throw new HttpsError("invalid-argument", "occurredAt must be an ISO date and time");
  }
  if (nowMs - ms > maxLateMs) {
    throw new HttpsError("invalid-argument", "occurredAt is too long ago");
  }
  return ms >= nowMs ? null : ms;
}

async function applyExtraWrites(
  tx: Transaction,
  hRef: FirebaseFirestore.DocumentReference,
  extraWrites: Array<{ collection: string; docId: string; op: string; data?: Record<string, unknown>; quiet?: boolean }>
) {
  for (const w of extraWrites) {
    const ref = hRef.collection(w.collection).doc(w.docId);
    if (w.op === "delete") {
      tx.delete(ref);
    } else {
      tx.set(ref, w.data || {}, { merge: false });
      const alert = w.collection === "approval_requests" && !w.quiet ? approvalAlert(w.data || {}) : null;
      if (alert) queueAlert(tx, hRef, alert, Date.parse(String(w.data?.resolvedAt ?? w.data?.createdAt)));
    }
  }
}

interface LedgerPlanSuccess {
  error?: undefined;
  txnDoc: Record<string, unknown>;
  walletAfter: Record<string, unknown>;
  extraWrites?: Array<{ collection: string; docId: string; op: string; data?: Record<string, unknown>; quiet?: boolean }>;
}

type LedgerPlanResult =
  | { error: string }
  | LedgerPlanSuccess;

interface PreparedLedgerTransaction<TCtx> {
  txnId: string;
  txnRef: FirebaseFirestore.DocumentReference;
  walletRef: FirebaseFirestore.DocumentReference;
  existing: FirebaseFirestore.DocumentSnapshot;
  wSnap: FirebaseFirestore.DocumentSnapshot;
  ctx: TCtx;
}

type ReadLedgerTransactionResult<TCtx> =
  | { earlyResult: Record<string, unknown> }
  | PreparedLedgerTransaction<TCtx>;

function earlyTransactionResult(earlyResult: Record<string, unknown>): { earlyResult: Record<string, unknown> } {
  return { earlyResult };
}

interface RunIdempotentLedgerTransactionOptions<TCtx> {
  requireWallet?: boolean;
  includeTxnDoc?: boolean;
  read: (tx: Transaction) => Promise<ReadLedgerTransactionResult<TCtx>>;
  plan: (prepared: PreparedLedgerTransaction<TCtx>) => LedgerPlanResult;
  /** Writes to make when the transaction turns out to be there already. */
  onAlreadyDone?: (tx: Transaction, prepared: PreparedLedgerTransaction<TCtx>) => void;
  afterWalletWrite?: (
    tx: Transaction,
    prepared: PreparedLedgerTransaction<TCtx>,
    res: LedgerPlanSuccess
  ) => void;
}

async function runIdempotentLedgerTransaction<TCtx>(
  db: Firestore,
  hRef: FirebaseFirestore.DocumentReference,
  options: RunIdempotentLedgerTransactionOptions<TCtx>
): Promise<Record<string, unknown>> {
  const requireWallet = options.requireWallet !== false;
  return db.runTransaction(async (tx) => {
    const readRes = await options.read(tx);
    if ("earlyResult" in readRes) {
      return readRes.earlyResult;
    }

    const { txnId, txnRef, walletRef, existing, wSnap } = readRes;
    if (existing.exists) {
      options.onAlreadyDone?.(tx, readRes);
      return { alreadyDone: true, wallet: wSnap.data(), txnId };
    }
    if (requireWallet && !wSnap.exists) {
      throw new HttpsError("not-found", "Wallet not found");
    }

    const res = options.plan(readRes);
    if ("error" in res && res.error !== undefined) {
      throw new HttpsError("failed-precondition", res.error);
    }

    tx.create(txnRef, res.txnDoc);
    tx.set(walletRef, res.walletAfter);
    if (options.afterWalletWrite) {
      options.afterWalletWrite(tx, readRes, res);
    }
    // Every successful core plan returns an extraWrites array (often empty).
    // Anything else means the plan is broken, so fail the whole transaction
    // rather than commit the wallet change without its side writes.
    if (res.extraWrites !== undefined && !Array.isArray(res.extraWrites)) {
      throw new Error("Ledger plan returned malformed extraWrites");
    }
    if (res.extraWrites && res.extraWrites.length > 0) {
      await applyExtraWrites(tx, hRef, res.extraWrites);
    }

    return options.includeTxnDoc
      ? { alreadyDone: false, wallet: res.walletAfter, txnId, txnDoc: res.txnDoc }
      : { alreadyDone: false, wallet: res.walletAfter, txnId };
  });
}

function parseCurvesSnapshot(snap: FirebaseFirestore.DocumentSnapshot): readonly number[] {
  const arr = snap.data()?.heroCumXp;
  return Array.isArray(arr) && arr.length >= 2 ? arr : curvesMod.DEFAULT_HERO_CUM_XP_TABLE;
}

function parseTimeZoneSnapshot(snap: FirebaseFirestore.DocumentSnapshot): string {
  // Same default as the app (src/services/ledgerStoreBridge.js _tz) and the plan.
  return String(snap.data()?.timeZone || DEFAULT_TIME_ZONE);
}

async function countOwnedPetsAndSlots(
  tx: Transaction,
  hRef: FirebaseFirestore.DocumentReference,
  heroId: string
): Promise<{ ownedPetCount: number; extraHabitatSlots: number }> {
  const invQuery = hRef.collection("inventory").where("ownerId", "==", heroId);
  const invSnap = await tx.get(invQuery);
  let ownedPetCount = 0;
  let extraHabitatSlots = 0;
  invSnap.forEach((d) => {
    const data = d.data();
    if (data.kind === "pet" && (data.qty ?? 0) > 0) {
      ownedPetCount += 1;
    } else if (data.kind === "habitat_slot") {
      extraHabitatSlots += Number(data.qty) || 0;
    }
  });
  return { ownedPetCount, extraHabitatSlots };
}

const DEFAULT_RECONCILE_TXN_PAGE_SIZE = 500;

export interface ReconcileWalletCheckpoint {
  version: number;
  balances: {
    GOLD_POINTS: number;
    HABIT_TOKENS: number;
    HERO_XP: number;
  };
  held: {
    GOLD_POINTS: number;
  };
  pets: Record<string, { PET_SPARKS: number; PET_XP: number }>;
}

export interface ReconcileWalletOptions {
  /** Preloaded wallet document data; skips reading wallets/{heroId} when provided. */
  walletData?: Record<string, any>;
  /**
   * Preloaded checkpoint entry for this hero from ledger_config/reconcile.
   * Pass `null` when ledger_config/reconcile was already read and has no entry for this hero.
   * Leave `undefined` to read ledger_config/reconcile from Firestore.
   */
  checkpoint?: Partial<ReconcileWalletCheckpoint> | null;
  /** Maximum transactions fetched per page when streaming ledger_transactions. */
  txnPageSize?: number;
  /** When true, skips writing ledger_config/reconcile and returns `nextCheckpoint` for caller batching. */
  deferCheckpointWrite?: boolean;
}

export interface ReconcileWalletResult {
  ok: boolean;
  drift: Record<string, number>;
  checkedCount: number;
  newVersion: number;
  nextCheckpoint?: ReconcileWalletCheckpoint;
}

/**
 * Incremental wallet reconciliation helper (used by ledgerReconcileNightly and emulator tests).
 * Queries transactions by (heroId ASC, walletVersionAfter ASC) strictly above checkpointVersion
 * in fixed-size cursor pages.
 */
export async function reconcileWalletIncremental(
  db: Firestore,
  code: string,
  heroId: string,
  opts: ReconcileWalletOptions = {}
): Promise<ReconcileWalletResult> {
  const hRef = householdRef(db, code);
  let wallet: Record<string, any>;
  if (opts.walletData !== undefined) {
    wallet = opts.walletData || {};
  } else {
    const walletSnap = await hRef.collection("wallets").doc(heroId).get();
    if (!walletSnap.exists) {
      throw new HttpsError("not-found", `Wallet ${heroId} not found`);
    }
    wallet = walletSnap.data() || {};
  }

  const ckRef = hRef.collection("ledger_config").doc("reconcile");
  let rawCk: Partial<ReconcileWalletCheckpoint> | null | undefined;
  if (opts.checkpoint !== undefined) {
    rawCk = opts.checkpoint;
  } else {
    const ckSnap = await ckRef.get();
    rawCk = ckSnap.data()?.wallets?.[heroId];
  }
  const ck = rawCk || {
    version: 0,
    balances: { GOLD_POINTS: 0, HABIT_TOKENS: 0, HERO_XP: 0 },
    held: { GOLD_POINTS: 0 },
    pets: {}
  };

  const ckVersion = Number(ck.version) || 0;
  const pageSize = Math.max(1, Math.trunc(opts.txnPageSize ?? DEFAULT_RECONCILE_TXN_PAGE_SIZE));
  const baseQuery = hRef
    .collection("ledger_transactions")
    .where("heroId", "==", heroId)
    .where("walletVersionAfter", ">", ckVersion)
    .orderBy("walletVersionAfter", "asc");

  const running = {
    GOLD_POINTS: Number(ck.balances?.GOLD_POINTS) || 0,
    HABIT_TOKENS: Number(ck.balances?.HABIT_TOKENS) || 0,
    HERO_XP: Number(ck.balances?.HERO_XP) || 0
  };
  let runningHeld = Number(ck.held?.GOLD_POINTS) || 0;
  // Per-pet Sparks and Pet XP. Opening and backfill txns carry every pet in
  // metadata.pets; every other pet change names its pet in petId.
  const runningPets: Record<string, { PET_SPARKS: number; PET_XP: number }> = {};
  for (const [pid, v] of Object.entries((ck.pets || {}) as Record<string, { PET_SPARKS?: number; PET_XP?: number }>)) {
    runningPets[pid] = { PET_SPARKS: Number(v?.PET_SPARKS) || 0, PET_XP: Number(v?.PET_XP) || 0 };
  }
  let unattributedPetDelta = false;
  const petEntry = (pid: string) => (runningPets[pid] ||= { PET_SPARKS: 0, PET_XP: 0 });
  let expectedPrevVersion = ckVersion;
  let versionGap = false;
  let checkedCount = 0;

  let lastDoc: QueryDocumentSnapshot | null = null;
  for (;;) {
    let pageQuery = baseQuery.limit(pageSize);
    if (lastDoc) {
      pageQuery = pageQuery.startAfter(lastDoc);
    }
    const pageSnap = await pageQuery.get();
    if (pageSnap.empty) break;

    for (const docSnap of pageSnap.docs) {
      checkedCount++;
      const t = docSnap.data();
      if (t.walletVersionBefore !== expectedPrevVersion || t.walletVersionAfter !== expectedPrevVersion + 1) {
        versionGap = true;
      }
      expectedPrevVersion = Number(t.walletVersionAfter) || expectedPrevVersion + 1;
      running.GOLD_POINTS += Number(t.delta?.GOLD_POINTS) || 0;
      running.HABIT_TOKENS += Number(t.delta?.HABIT_TOKENS) || 0;
      running.HERO_XP += Number(t.delta?.HERO_XP) || 0;
      runningHeld += Number(t.heldDelta?.GOLD_POINTS) || 0;
      const metaPets = t.metadata?.pets;
      if (metaPets && typeof metaPets === "object") {
        for (const [pid, v] of Object.entries(metaPets as Record<string, { PET_SPARKS?: number; PET_XP?: number }>)) {
          petEntry(pid).PET_SPARKS += Number(v?.PET_SPARKS) || 0;
          petEntry(pid).PET_XP += Number(v?.PET_XP) || 0;
        }
      } else {
        const ds = Number(t.delta?.PET_SPARKS) || 0;
        const dx = Number(t.delta?.PET_XP) || 0;
        if (ds !== 0 || dx !== 0) {
          if (t.petId === undefined || t.petId === null) {
            unattributedPetDelta = true;
          } else {
            petEntry(String(t.petId)).PET_SPARKS += ds;
            petEntry(String(t.petId)).PET_XP += dx;
          }
        }
      }
    }

    if (pageSnap.size < pageSize) break;
    lastDoc = pageSnap.docs[pageSnap.docs.length - 1];
  }

  const drift: Record<string, number> = {};
  if (running.GOLD_POINTS !== (wallet.balances?.GOLD_POINTS ?? 0)) {
    drift.GOLD_POINTS = (wallet.balances?.GOLD_POINTS ?? 0) - running.GOLD_POINTS;
  }
  if (running.HABIT_TOKENS !== (wallet.balances?.HABIT_TOKENS ?? 0)) {
    drift.HABIT_TOKENS = (wallet.balances?.HABIT_TOKENS ?? 0) - running.HABIT_TOKENS;
  }
  if (running.HERO_XP !== (wallet.balances?.HERO_XP ?? 0)) {
    drift.HERO_XP = (wallet.balances?.HERO_XP ?? 0) - running.HERO_XP;
  }
  if (runningHeld !== (wallet.held?.GOLD_POINTS ?? 0)) {
    drift.HELD_GOLD_POINTS = (wallet.held?.GOLD_POINTS ?? 0) - runningHeld;
  }
  const walletPets = (wallet.pets || {}) as Record<string, { PET_SPARKS?: number; PET_XP?: number }>;
  for (const pid of new Set([...Object.keys(walletPets), ...Object.keys(runningPets)])) {
    const w = walletPets[pid] || {};
    const r = runningPets[pid] || { PET_SPARKS: 0, PET_XP: 0 };
    if ((Number(w.PET_SPARKS) || 0) !== r.PET_SPARKS) drift[`PET_SPARKS:${pid}`] = (Number(w.PET_SPARKS) || 0) - r.PET_SPARKS;
    if ((Number(w.PET_XP) || 0) !== r.PET_XP) drift[`PET_XP:${pid}`] = (Number(w.PET_XP) || 0) - r.PET_XP;
  }
  if (unattributedPetDelta) drift.PET_UNATTRIBUTED = 1;
  if (versionGap || expectedPrevVersion !== (wallet.version ?? 0)) {
    drift.VERSION = (wallet.version ?? 0) - expectedPrevVersion;
  }

  const ok = Object.keys(drift).length === 0;
  if (ok) {
    const nextCheckpoint: ReconcileWalletCheckpoint = {
      version: expectedPrevVersion,
      balances: running,
      held: { GOLD_POINTS: runningHeld },
      pets: runningPets
    };
    if (opts.deferCheckpointWrite) {
      return { ok, drift, checkedCount, newVersion: expectedPrevVersion, nextCheckpoint };
    }
    await ckRef.set(
      {
        wallets: {
          [heroId]: nextCheckpoint
        }
      },
      { merge: true }
    );
  }
  return { ok, drift, checkedCount, newVersion: expectedPrevVersion };
}

const LEDGER_MONEY_ACTIONS = new Set([
  "openWallet", "closeWallet", "recordActivity", "approveTaskPoints", "rejectTask", "requestReward",
  "approveReward", "rejectReward", "purchase", "grantItem", "revokeItem", "consume", "spend", "adjust",
  "setHabitGoal", "removeHabitGoal", "claimHabitGoal",
  "reportMissedChore", "countMissedChore", "removeMissedChore"
]);

/** At most this many items in one addCatalogItems call. */
const MAX_NEW_CATALOG_ITEMS = 200;

const LEDGER_AUTH_ACTIONS = new Set([
  "joinHousehold", "addParent", "removeParent", "revokeDevice", "getParentPinStatus", "verifyParentPin", "setParentPin",
  "passkeyRegisterBegin", "passkeyRegisterFinish", "passkeyAuthBegin", "passkeyAuthFinish", "removePasskey"
]);

const LEDGER_PARENT_MONEY_ACTIONS = new Set([
  "openWallet", "closeWallet", "approveTaskPoints", "rejectTask",
  "approveReward", "rejectReward", "revokeItem", "adjust", "setHabitGoal", "removeHabitGoal",
  "countMissedChore", "removeMissedChore"
]);

// Saying no never pays, so a parent's own account may do it without the PIN (the owner's decision).
const LEDGER_NO_PIN_ACTIONS = new Set(["rejectTask", "rejectReward", "removeMissedChore"]);

const LEDGER_FAMILY_ACTIONS = new Set(["setBedtime", "saveParentSettings", "saveKidLearning", "saveSpelling", "saveScreenMinutes", "saveKidProfile", "saveChore", "removeChore", "logStorySafety", "sendKidMessage", "replyToMessage", "registerPush", "unregisterPush",
  "saveWeeklyItems", "setWeeklyTheme", "getWeeklySeries", "changeWeeklyItem", "answerWeeklyItems", "remakeWeeklyItem",
  "sendParentMessage", "getVoiceMessage", "markMessagesSeen", "deleteMessages"]);

function ledgerActionCategory(action: string): string {
  if (LEDGER_MONEY_ACTIONS.has(action)) return "money";
  if (LEDGER_AUTH_ACTIONS.has(action)) return "auth";
  if (LEDGER_FAMILY_ACTIONS.has(action)) return "family";
  if (action === "createHousehold" || action === "upsertCatalog" || action === "addCatalogItems" || action === "upsertRewardRules") return "admin";
  return "unknown";
}

function safeHeroId(args: Record<string, unknown>): string | null {
  const raw = args.heroId;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().slice(0, 64);
  return trimmed || null;
}
const GRPC_ABORTED = 10;

/**
 * A transaction still ABORTED after the SDK's own retries lost a race for locks and was rolled
 * back. Report it as `unavailable`, which the clients queue and send again, not as `internal`,
 * which they treat as a server bug and drop.
 */
function toCallerError(err: unknown): unknown {
  if (err instanceof HttpsError || (err as { code?: unknown } | null)?.code !== GRPC_ABORTED) return err;
  return new HttpsError("unavailable", "The ledger is busy right now. Please try again.");
}

export async function dispatchLedgerAction(
  db: Firestore,
  auth: AuthContext | null,
  rawData: Record<string, unknown>,
  opts: DispatchOptions = {}
): Promise<Record<string, unknown>> {
  const startMs = Date.now();
  const requestId = (typeof opts.requestId === "string" && opts.requestId.trim())
    ? opts.requestId.trim().slice(0, 128)
    : extractRequestId();
  const action = String(rawData?.action || "").trim();
  const args = (rawData?.args && typeof rawData.args === "object")
    ? (rawData.args as Record<string, unknown>)
    : {};
  let householdCode: string | null = null;
  try {
    if (rawData?.code !== undefined && rawData?.code !== null && String(rawData.code).trim()) {
      householdCode = normalizeCode(rawData.code);
    }
  } catch {
    householdCode = null;
  }
  const heroId = safeHeroId(args);
  const category = ledgerActionCategory(action);

  try {
    const result = await executeLedgerAction(db, auth, rawData, opts);
    const latencyMs = Date.now() - startMs;
    const txnId = typeof result?.txnId === "string" ? result.txnId : undefined;
    const alreadyDone = typeof result?.alreadyDone === "boolean" ? result.alreadyDone : undefined;
    logLedgerInfo("ledger_action", `Ledger action ${action || "unknown"} succeeded`, {
      requestId,
      action: action || "unknown",
      actionCategory: category,
      householdCode,
      uid: auth?.uid ?? null,
      heroId,
      ...(txnId ? { txnId } : {}),
      ...(alreadyDone !== undefined ? { alreadyDone } : {}),
      status: 200,
      latencyMs,
    });
    return result;
  } catch (err) {
    const latencyMs = Date.now() - startMs;
    const callerErr = toCallerError(err);
    const status = statusFromError(callerErr);
    const errorCode = callerErr instanceof HttpsError ? callerErr.code : "internal";
    const fields = {
      requestId,
      action: action || "unknown",
      actionCategory: category,
      householdCode,
      uid: auth?.uid ?? null,
      heroId,
      status,
      errorCode,
      error: errorSummary(err),
      latencyMs,
    };
    const msg = `Ledger action ${action || "unknown"} failed (${errorCode})`;
    if (status >= 500) {
      logLedgerError("ledger_action_error", msg, fields);
    } else {
      logLedgerWarn("ledger_action_rejected", msg, fields);
    }
    throw callerErr;
  }
}

async function executeLedgerAction(
  db: Firestore,
  auth: AuthContext | null,
  rawData: Record<string, unknown>,
  opts: DispatchOptions = {}
): Promise<Record<string, unknown>> {
  const nowMs = opts.nowMs ?? Date.now();
  const action = String(rawData?.action || "").trim();
  if (!auth || !auth.uid) {
    const rawCode = typeof rawData?.code === "string"
      ? rawData.code.trim().toUpperCase().slice(0, 32)
      : null;
    logSecurityEvent(rawCode || null, null, {
      event: "auth_unauthenticated",
      outcome: "denied",
      severity: "WARNING",
      nowMs,
      details: { action: action || "unknown" }
    });
    throw new HttpsError("unauthenticated", "Authentication required");
  }
  const code = normalizeCode(rawData?.code);
  const args = (rawData?.args && typeof rawData.args === "object")
    ? (rawData.args as Record<string, unknown>)
    : {};
  const deviceId = String(args.deviceId || rawData?.deviceId || "client");

  try {
    return await dispatchLedgerActionInner(db, auth, action, code, args, deviceId, nowMs, opts);
  } catch (err) {
    if (
      err instanceof HttpsError &&
      (err.code === "permission-denied" || err.code === "unauthenticated") &&
      !isSecurityAudited(err)
    ) {
      // Log only: the code here is whatever the caller sent, so writing an audit
      // document would let anyone create documents under any household path.
      logSecurityEvent(code, auth, {
        event: "auth_denied",
        outcome: "denied",
        severity: "WARNING",
        deviceId,
        nowMs,
        details: {
          action: action || "unknown",
          errorCode: err.code
        }
      });
    }
    throw err;
  }
}

/** Why a chore sent late was refused, and what it pays, going by the household's own documents. */
async function lookAtRefused(
  tx: Transaction,
  hRef: FirebaseFirestore.DocumentReference,
  call: Record<string, unknown>,
  lockKey: string,
  nowMs: number
): Promise<{ reason: "late" | "gone" | "waiting" | "day_limit" | "error"; coins: number; points: number; alsoThatDay: boolean }> {
  const heroId = String(call.heroId);
  const type = String(call.activityType);
  const isHabitOrTask = type === "habit" || type === "task";
  const rawId = String(call.activityId || call.taskId || type);
  const activityId = isHabitOrTask ? ids.canonicalTaskId(rawId) : rawId;
  const rules = hRef.collection("reward_rules");
  const [specific, generic, lock, wallet, config] = await tx.getAll(
    rules.doc(isHabitOrTask ? ids.rewardRuleDocId(type, activityId) : ids.rewardRuleItemDocId(type, activityId)),
    rules.doc(ids.sanitizeIdSegment(type, "activityType")),
    hRef.collection("activity_locks").doc(ids.activityLockDocId(heroId, lockKey)),
    hRef.collection("wallets").doc(heroId),
    hRef.collection("ledger_config").doc("household")
  );
  const doneAtMs = Date.parse(String(call.occurredAt));
  const day = formatDayInTimeZone(doneAtMs, parseTimeZoneSnapshot(config));
  // A chore that can be done several times a day may have been paid for that day already.
  // The day is in the transaction's ID.
  const paidBefore = await tx.get(hRef.collection("ledger_transactions")
    .where("heroId", "==", heroId).where("refs.activityId", "==", activityId));
  const alsoThatDay = paidBefore.docs.some((txn) => txn.id.includes(`_${day}`));
  const rule = specific.exists ? specific.data() : isHabitOrTask ? undefined : generic.data();
  const play = playRewardFor(type, activityId);
  if (!play && (!rule || rule.active === false)) return { reason: "gone", coins: 0, points: 0, alsoThatDay };
  const coins = Number(rule?.tokens ?? play?.tokens) || 0;
  const points = Number(rule?.points) || 0;
  if (nowMs - doneAtMs > MAX_LATE_MS) return { reason: "late", coins, points, alsoThatDay };
  const needsParent = Boolean(rule?.approvalGated) || points > 0;
  // A brush waiting from an earlier day says nothing about this one, as in recordActivity.
  const oldBrush = (lockKey === "morning_brush" || lockKey === "bedtime_brush") && String(lock.data()?.cycleId || "").slice(0, 10) < day;
  if (needsParent && lock.exists && !oldBrush) return { reason: "waiting", coins, points, alsoThatDay };
  const count = wallet.data()?.activityCounts?.[type];
  const cap = Number(rule?.dailyCap ?? 20);
  if (cap > 0 && count?.day >= day && Number(count.count) >= cap) return { reason: "day_limit", coins, points, alsoThatDay };
  return { reason: "error", coins, points, alsoThatDay };
}

/** Records a refused chore as the parent who counts it, then approves it if it needs approval. */
async function countMissedChore(
  db: Firestore,
  auth: AuthContext,
  code: string,
  args: Record<string, unknown>,
  deviceId: string,
  nowMs: number,
  opts: DispatchOptions
): Promise<Record<string, unknown>> {
  const key = missedChoreId(args.key);
  const hRef = householdRef(db, code);
  const ref = hRef.collection("missed_chores").doc(key);
  const report = (await ref.get()).data();
  if (!report) throw new HttpsError("not-found", "That chore is no longer waiting");
  if (report.status === "removed") throw new HttpsError("failed-precondition", "That chore was removed");
  let result: Record<string, unknown> = { alreadyDone: true };
  if (report.status === "open") {
    if (report.expiresAt.toMillis() <= nowMs) throw new HttpsError("not-found", "That chore is no longer waiting");
    result = await dispatchLedgerActionInner(
      db, auth, "recordActivity", code, report.call, deviceId, nowMs, { ...opts, parentCount: { key } }
    );
  }
  const answered = (await ref.get()).data();
  if (answered?.status !== "counted") throw new HttpsError("failed-precondition", "That chore was removed");
  // A second tap after a lost connection finishes the approval, which is its own transaction.
  const requestId = answered.requestId;
  if (requestId) {
    const request = await hRef.collection("approval_requests").doc(String(requestId)).get();
    if (request.data()?.status === "pending") {
      await dispatchLedgerActionInner(db, auth, "approveTaskPoints", code, { requestId }, deviceId, nowMs, opts);
      await hRef.collection("task_logs").doc(`compl_${key}`).get().then((log) => log.exists
        ? log.ref.update({ status: "approved", approvedAt: new Date(nowMs).toISOString(), _domainUpdatedAt: new Date(nowMs).toISOString() })
        : null);
    }
  }
  return { ...result, counted: true, key };
}

async function dispatchLedgerActionInner(
  db: Firestore,
  auth: AuthContext,
  action: string,
  code: string,
  args: Record<string, unknown>,
  deviceId: string,
  nowMs: number,
  opts: DispatchOptions
): Promise<Record<string, unknown>> {
  const nowIso = new Date(nowMs).toISOString();
  const hRef = householdRef(db, code);

  // --- Auth & membership actions ---
  if (action === "joinHousehold") {
    return handleJoinHousehold(db, code, auth, args, nowMs, opts.callerIp);
  }
  if (action === "createInviteToken") {
    return handleCreateInviteToken(db, code, auth, args, nowMs);
  }
  if (action === "revokeInviteTokens") {
    return handleRevokeInviteTokens(db, code, auth, nowMs);
  }
  if (action === "addParent") {
    return handleAddParent(db, code, auth, args, nowMs);
  }
  if (action === "removeParent") {
    return handleRemoveParent(db, code, auth, args, nowMs);
  }
  if (action === "revokeDevice") {
    return handleRevokeDevice(db, code, auth, args, nowMs);
  }
  if (action === "getParentPinStatus") {
    return handleGetParentPinStatus(db, code, auth);
  }
  if (action === "verifyParentPin") {
    return handleVerifyParentPin(db, code, auth, args, nowMs);
  }
  if (action === "setParentPin") {
    return handleSetParentPin(db, code, auth, args, nowMs);
  }
  if (action === "passkeyRegisterBegin") {
    return handlePasskeyRegisterBegin(db, code, auth, args, nowMs);
  }
  if (action === "passkeyRegisterFinish") {
    return handlePasskeyRegisterFinish(db, code, auth, args, nowMs, opts.verifyPasskeyRegister);
  }
  if (action === "passkeyAuthBegin") {
    return handlePasskeyAuthBegin(db, code, auth, args, nowMs);
  }
  if (action === "passkeyAuthFinish") {
    return handlePasskeyAuthFinish(db, code, auth, args, nowMs, opts.verifyPasskeyAuth);
  }
  if (action === "removePasskey") {
    return handleRemovePasskey(db, code, auth, args, nowMs);
  }
  if (action === "listPasskeys") {
    return handleListPasskeys(db, code, auth, args, nowMs);
  }

  // --- Bedtime & messages ---
  if (action === "setBedtime") {
    return handleSetBedtime(db, code, auth, args, nowMs);
  }
  if (action === "saveParentSettings") {
    return handleSaveParentSettings(db, code, auth, args, nowMs);
  }
  if (action === "saveKidLearning") {
    return handleSaveKidLearning(db, code, auth, args, nowMs);
  }
  if (action === "saveSpelling") {
    return handleSaveSpelling(db, code, auth, args, nowMs);
  }
  if (action === "saveScreenMinutes") {
    return handleSaveScreenMinutes(db, code, auth, args, (timeZone) =>
      formatDayInTimeZone(nowMs, timeZone || DEFAULT_TIME_ZONE));
  }
  if (action === "saveChore") {
    return handleSaveChore(db, code, auth, args, nowMs);
  }
  if (action === "removeChore") {
    const { kind, id } = await handleRemoveChore(db, code, auth, args, nowMs);
    // Answered the usual way, so holds are released and the kid hears about it. Safe to run again.
    const waiting = await waitingRequestsFor(db, code, kind, id);
    for (const requestId of waiting) {
      await dispatchLedgerAction(db, auth, { action: "rejectTask", code, args: { requestId } }, { nowMs });
    }
    return { removed: true, kind, id, rejected: waiting.length };
  }
  if (action === "saveKidProfile") {
    return handleSaveKidProfile(db, code, auth, args, nowMs);
  }
  if (action === "logStorySafety") {
    return handleLogStorySafety(db, code, auth, args, nowMs);
  }
  if (action === "sendKidMessage") {
    return handleSendKidMessage(db, code, auth, args, nowMs);
  }
  if (action === "replyToMessage") {
    return handleReplyToMessage(db, code, auth, args, nowMs);
  }
  if (action === "sendParentMessage") {
    return handleSendParentMessage(db, code, auth, args, nowMs, formatDayInTimeZone);
  }
  if (action === "getVoiceMessage") {
    return handleGetVoiceMessage(db, code, auth, args, nowMs);
  }
  if (action === "markMessagesSeen") {
    return handleMarkMessagesSeen(db, code, auth, args, nowMs);
  }
  if (action === "deleteMessages") {
    return handleDeleteMessages(db, code, auth, args, nowMs);
  }

  if (action === "registerPush") {
    return handleRegisterPush(db, code, auth, args, nowMs);
  }
  if (action === "unregisterPush") {
    return handleUnregisterPush(db, code, auth, args);
  }

  // --- Weekly new shop items ---
  if (action === "saveWeeklyItems") {
    return handleSaveWeeklyItems(db, code, auth, args, nowMs);
  }
  if (action === "setWeeklyTheme") {
    return handleSetWeeklyTheme(db, code, auth, args, nowMs);
  }
  if (action === "getWeeklySeries") {
    return handleGetWeeklySeries(db, code, auth, args, nowMs, opts.weekly?.files);
  }
  if (action === "changeWeeklyItem") {
    return handleChangeWeeklyItem(db, code, auth, args, nowMs);
  }
  if (action === "answerWeeklyItems") {
    return handleAnswerWeeklyItems(db, code, auth, args, nowMs, opts.weekly?.files);
  }
  if (action === "remakeWeeklyItem" && opts.weekly) {
    return handleRemakeWeeklyItem(db, code, auth, args, opts.weekly);
  }

  // --- Household creation ---
  if (action === "createHousehold") {
    if (!isRealAccount(auth)) {
      throw new HttpsError("permission-denied", "Sign in with a parent account to create a household");
    }
    // A retired shared code is never a new household's code (it already exists anyway).
    if (isRetiredSharedHouseholdCode(code)) {
      logSecurityEvent(code, auth, {
        event: "retired_household_code",
        outcome: "denied",
        severity: "WARNING",
        deviceId,
        nowMs,
        details: { action: "createHousehold", reason: "retired_shared_household_code" }
      });
      throw new HttpsError("invalid-argument", RETIRED_SHARED_HOUSEHOLD_MESSAGE);
    }
    const name = String(args.name || "The Hero Family").trim().slice(0, 100);
    const timeZone = String(args.timeZone || "America/New_York").trim();
    const firstHero = args.firstHero as Record<string, unknown> | undefined;
    const nowTs = Timestamp.fromMillis(nowMs);

    const starter = starterLists(args.starterLists);

    return db.runTransaction(async (tx) => {
      const hSnap = await tx.get(hRef);
      if (hSnap.exists) {
        throw new HttpsError("already-exists", "Household code already exists");
      }
      const parentEmails = auth.emailVerified && auth.email ? [auth.email] : [];
      tx.set(hRef, {
        syncCode: code,
        householdName: name,
        ledgerMode: "authoritative",
        ...(starter ? { domainSyncMode: "subcollections" } : {}),
        parentUids: [auth.uid],
        ...(parentEmails.length > 0 ? { parentEmails } : {}),
        revokedDeviceIds: [],
        createdAt: nowTs,
        updatedAt: nowIso
      });
      tx.set(hRef.collection("members").doc(auth.uid), {
        uid: auth.uid,
        role: "parent",
        deviceId,
        deviceLabel: String(args.deviceLabel || "Parent Device"),
        joinedAt: nowTs,
        lastSeenAt: nowTs
      });
      tx.set(hRef.collection("ledger_config").doc("curves"), {
        heroCumXp: [...curvesMod.DEFAULT_HERO_CUM_XP_TABLE],
        petMaxLevel: curvesMod.PET_MAX_LEVEL,
        levelUpBonusTokens: curvesMod.HERO_LEVEL_UP_BONUS_TOKENS
      });
      tx.set(hRef.collection("ledger_config").doc("household"), { timeZone });
      writeFirstShopAndRules(tx, hRef, nowIso);
      if (starter) writeStarterLists(tx, hRef, starter, nowIso);

      if (firstHero && firstHero.id) {
        const heroId = String(firstHero.id);
        const planRes = core.plan("openWallet", {
          heroId,
          starting: {
            points: Number(firstHero.points) || 0,
            coins: Number(firstHero.coins) || 0,
            level: Number(firstHero.level) || 1
          },
          curves: curvesMod.DEFAULT_HERO_CUM_XP_TABLE,
          now: nowIso,
          actor: { uid: auth.uid, deviceId, role: "parent" }
        });
        if ("error" in planRes) throw new HttpsError("failed-precondition", planRes.error);
        tx.create(hRef.collection("ledger_transactions").doc(planRes.txnDoc.txnId), planRes.txnDoc);
        tx.set(hRef.collection("wallets").doc(heroId), planRes.walletAfter);
        tx.set(hRef.collection("heroes").doc(heroId), {
          id: heroId,
          name: String(firstHero.name || "Little Hero"),
          role: String(firstHero.role || "Adventurer"),
          avatar: String(firstHero.avatar || ""),
          updatedAt: nowIso
        });
      }
      const { doc: sessionDoc, result: session } = buildParentSession(auth.uid, nowMs);
      tx.set(hRef.collection("parent_sessions").doc(auth.uid), sessionDoc);
      return { created: true, code, ...session };
    });
  }

  // Balances only move while the household is on the ledger. During a freeze
  // ("migrating") or after a rollback ("legacy") the household doc is the source
  // of truth, so a call here would be lost or paid twice.
  if (LEDGER_MONEY_ACTIONS.has(action)) {
    const needsParentSession = LEDGER_PARENT_MONEY_ACTIONS.has(action) ||
      (action === "grantItem" && currenciesMod.PARENT_GRANT_REASONS.has(String(args.reason || "").trim()));
    await requireLedgerAccess(db, code, auth, {
      requireParent: needsParentSession,
      ownAccountIsEnough: LEDGER_NO_PIN_ACTIONS.has(action),
      nowMs
    });
  }

  // --- Parent-only catalog & reward_rules upserts ---
  if (action === "upsertCatalog") {
    await requireParentSession(db, code, auth, nowMs);
    const kind = String(args.kind || "").trim();
    const itemId = String(args.itemId || "").trim();
    if (!kind || !itemId) throw new HttpsError("invalid-argument", "kind and itemId required");
    const docId = ids.catalogDocId(kind, itemId);
    const normalizedHeroIds = args.heroIds !== undefined
      ? (Array.isArray(args.heroIds)
        ? [...new Set((args.heroIds as unknown[])
          .filter((id): id is string => typeof id === "string")
          .map((id) => id.trim())
          .filter(Boolean))]
          .slice(0, 20)
        : [])
      : undefined;
    const entry = {
      itemId,
      kind,
      // A price change sends no title, and must not replace the saved one.
      ...(args.title ? { title: String(args.title).trim().slice(0, 120) } : {}),
      // Nor must a new coin price clear the Sparks price. Everything that reads a missing price takes 0.
      ...Object.fromEntries(["costCoins", "costSparks", "costPoints"]
        .filter((field) => args[field] !== undefined && args[field] !== null)
        .map((field) => [field, assertBoundedInt(args[field], field)])),
      ...(args.servingsPerPurchase !== undefined
        ? { servingsPerPurchase: assertBoundedInt(args.servingsPerPurchase, "servingsPerPurchase") }
        : {}),
      ...(args.milestoneRequirement ? { milestoneRequirement: String(args.milestoneRequirement) } : {}),
      ...(Array.isArray(args.grantReasons)
        ? {
          grantReasons: (args.grantReasons as unknown[])
            .map((r) => String(r))
            .filter((r) => currenciesMod.MEMBER_GRANT_REASONS.has(r))
        }
        : {}),
      ...(normalizedHeroIds !== undefined ? { heroIds: normalizedHeroIds } : {}),
      active: args.active !== false,
      updatedAt: nowIso
    };
    const catRef = hRef.collection("catalog").doc(docId);
    if (args.announce !== true) {
      await catRef.set(entry, { merge: true });
      return { saved: true, docId, entry };
    }
    // A new shop item: tell the kids it is for, once.
    const forHeroIds: Array<string | null> = normalizedHeroIds && normalizedHeroIds.length > 0
      ? normalizedHeroIds
      : [null];
    await db.runTransaction(async (tx) => {
      const isNew = !(await tx.get(catRef)).exists;
      tx.set(catRef, entry, { merge: true });
      if (!isNew || !entry.active) return;
      for (const heroId of forHeroIds) {
        queueAlert(tx, hRef, { to: "kid", heroId, kind: "shop", text: entry.title ?? itemId, refId: docId }, nowMs);
      }
    });
    return { saved: true, docId, entry };
  }

  // Items that are new in the app. An entry that is there stays exactly as it is: its price, and whether it is turned off.
  if (action === "addCatalogItems") {
    await requireParentSession(db, code, auth, nowMs);
    // Either `items` for the Shop or `furniture` for Hero HQ.
    const kind = args.items === undefined && args.furniture !== undefined ? "hq_furniture" : "digital_gear";
    const given = kind === "hq_furniture" ? args.furniture : args.items;
    const items = Array.isArray(given) ? given as Array<Record<string, unknown> | null> : [];
    if (items.length === 0 || items.length > MAX_NEW_CATALOG_ITEMS) {
      throw new HttpsError("invalid-argument", `items must be a list of 1 to ${MAX_NEW_CATALOG_ITEMS}`);
    }
    const entries = new Map(items.map((item) => {
      const itemId = String(item?.itemId || "").trim();
      const title = String(item?.title || "").trim().slice(0, 120);
      if (!itemId || !title) throw new HttpsError("invalid-argument", "itemId and title required");
      const entry = {
        itemId,
        kind,
        title,
        costCoins: assertBoundedInt(item?.costCoins ?? 0, "costCoins"),
        costSparks: assertBoundedInt(item?.costSparks ?? 0, "costSparks"),
        costPoints: 0,
        active: true,
        source: "new_item",
        updatedAt: nowIso
      };
      // Without a price every kid could take it for nothing.
      if (entry.costCoins + entry.costSparks === 0) throw new HttpsError("invalid-argument", "costCoins or costSparks required");
      return [ids.catalogDocId(kind, itemId), entry] as const;
    }));
    return db.runTransaction(async (tx) => {
      const found = await tx.getAll(...[...entries.keys()].map((docId) => hRef.collection("catalog").doc(docId)));
      const missing = found.filter((snap) => !snap.exists);
      for (const snap of missing) tx.create(snap.ref, entries.get(snap.id)!);
      return {
        added: missing.map((snap) => entries.get(snap.id)!.itemId),
        turnedOff: found.filter((snap) => snap.data()?.active === false).map((snap) => entries.get(snap.id)!.itemId)
      };
    });
  }

  if (action === "upsertRewardRules") {
    await requireParentSession(db, code, auth, nowMs);
    const activityType = String(args.activityType || "").trim();
    const activityId = String(args.activityId || "").trim();
    if (!activityType) throw new HttpsError("invalid-argument", "activityType required");
    const ruleId = String(args.ruleId || (activityId ? ids.rewardRuleItemDocId(activityType, activityId) : ids.rewardRuleDocId(activityType)));
    const entry = {
      ruleId,
      activityType,
      tokens: assertBoundedInt(args.tokens ?? 0, "tokens"),
      xp: assertBoundedInt(args.xp ?? 0, "xp"),
      sparks: assertBoundedInt(args.sparks ?? 0, "sparks"),
      petXp: assertBoundedInt(args.petXp ?? 0, "petXp"),
      points: assertBoundedInt(args.points ?? 0, "points"),
      dailyCap: assertBoundedInt(args.dailyCap ?? 20, "dailyCap"),
      maxBuffPercent: assertBoundedInt(args.maxBuffPercent ?? 50, "maxBuffPercent", 0, 200),
      approvalGated: Boolean(args.approvalGated || (Number(args.points) || 0) > 0),
      active: args.active !== false,
      source: "parent",
      updatedAt: nowIso
    };
    await hRef.collection("reward_rules").doc(ruleId).set(entry, { merge: true });
    return { saved: true, ruleId, entry };
  }

  // --- Wallet lifecycle (parent session required) ---
  if (action === "openWallet") {
    const heroId = String(args.heroId || "").trim();
    if (!heroId) throw new HttpsError("invalid-argument", "heroId is required");
    const txnId = ids.openWalletTxnId(heroId);
    const txnRef = hRef.collection("ledger_transactions").doc(txnId);
    const walletRef = hRef.collection("wallets").doc(heroId);
    const curvesRef = hRef.collection("ledger_config").doc("curves");

    return runIdempotentLedgerTransaction(db, hRef, {
      requireWallet: false,
      read: async (tx) => {
        const [existing, wSnap, curvesSnap] = await tx.getAll(txnRef, walletRef, curvesRef);
        return { txnId, txnRef, walletRef, existing, wSnap, ctx: { curvesSnap } };
      },
      plan: ({ ctx }) => core.plan("openWallet", {
        heroId,
        starting: (args.starting as Record<string, unknown>) || {},
        curves: parseCurvesSnapshot(ctx.curvesSnap),
        txnId,
        now: nowIso,
        actor: { uid: auth.uid, deviceId, role: "parent" }
      }),
      afterWalletWrite: (tx) => {
        const profile = (args.profile as Record<string, unknown>) || {};
        tx.set(hRef.collection("heroes").doc(heroId), {
          id: heroId,
          name: String(profile.name || "Little Hero"),
          role: String(profile.role || "Adventurer"),
          avatar: String(profile.avatar || ""),
          hq: profile.hq || { themeId: "dino_fortress", isNightMode: false, equippedFurniture: {} },
          updatedAt: nowIso
        });
      }
    });
  }

  if (action === "closeWallet") {
    const heroId = String(args.heroId || "").trim();
    const clientUuid = String(args.clientUuid || "close");
    if (!heroId) throw new HttpsError("invalid-argument", "heroId is required");
    const txnId = ids.closeWalletTxnId(heroId, clientUuid);
    const txnRef = hRef.collection("ledger_transactions").doc(txnId);
    const walletRef = hRef.collection("wallets").doc(heroId);

    return runIdempotentLedgerTransaction(db, hRef, {
      read: async (tx) => {
        const mine = (collection: string, status: string) =>
          hRef.collection(collection).where("heroId", "==", heroId).where("status", "==", status);
        const [[existing, wSnap], requests, holds] = await Promise.all([
          tx.getAll(txnRef, walletRef),
          tx.get(mine("approval_requests", "pending")),
          tx.get(mine("holds", "authorized"))
        ]);
        return { txnId, txnRef, walletRef, existing, wSnap, ctx: { requests, holds } };
      },
      plan: ({ wSnap }) => core.plan("closeWallet", {
        wallet: wSnap.data(),
        clientUuid,
        txnId,
        now: nowIso,
        actor: { uid: auth.uid, deviceId, role: "parent" }
      }),
      // An empty wallet can't answer them, so they would wait in the parent's inbox for good.
      // Written here and not as extraWrites, because those would alert the kid.
      afterWalletWrite: (tx, { ctx }) => {
        ctx.requests.forEach((d) => {
          tx.update(d.ref, { status: "rejected", resolvedBy: auth.uid, resolvedAt: nowIso });
        });
        ctx.holds.forEach((d) => {
          tx.update(d.ref, { status: "voided", updatedAt: nowIso });
        });
        // The website's own record of who was removed, so no device brings the kid back.
        tx.update(
          hRef,
          "deletedHeroIds", FieldValue.arrayUnion(heroId),
          new FieldPath("heroesMap", heroId), FieldValue.delete(),
          "updatedAt", nowIso
        );
      }
    });
  }

  // --- Chores refused after being done offline ---
  if (action === "reportMissedChore") {
    return handleReportMissedChore(db, code, auth, args, (tx, call, lockKey) => lookAtRefused(tx, hRef, call, lockKey, nowMs), nowMs);
  }
  if (action === "removeMissedChore") {
    return handleRemoveMissedChore(db, code, args, nowMs);
  }
  if (action === "countMissedChore") {
    return countMissedChore(db, auth, code, args, deviceId, nowMs, opts);
  }

  // --- Member earn/spend/hold/grant/consume actions ---
  if (action === "recordActivity") {
    const heroId = String(args.heroId || "").trim();
    const activityType = String(args.activityType || "").trim();
    const isHabitOrTask = activityType === "habit" || activityType === "task";
    // Habits and chores are identified by their canonical alias-group id, so
    // "brush_teeth" from the habit card and "morning_brush" from the map are one.
    const rawActivityId = String(args.activityId || args.taskId || activityType).trim();
    const activityId = isHabitOrTask ? ids.canonicalTaskId(rawActivityId) : rawActivityId;
    const clientCycleId = String(args.cycleId || "").trim();
    if (!heroId || !activityType || (!isHabitOrTask && !clientCycleId)) {
      throw new HttpsError("invalid-argument", "heroId, activityType, and cycleId are required");
    }
    const parentCount = opts.parentCount;
    const occurredAtMs = parseOccurredAtMs(args.occurredAt, nowMs, parentCount ? Infinity : MAX_LATE_MS);
    const doneAtMs = occurredAtMs ?? nowMs;

    const walletRef = hRef.collection("wallets").doc(heroId);
    const householdConfigRef = hRef.collection("ledger_config").doc("household");
    const curvesRef = hRef.collection("ledger_config").doc("curves");
    // A toothbrush battle is the kid's morning or bedtime brush: it shares that
    // chore's once-a-day claim and its parent approval, and pays the boss's amounts.
    const isBrushBattle = activityType === "toothbrush_battle";
    const brushSlot = isBrushBattle
      ? (ids.canonicalTaskId(String(args.taskId || "")) === "bedtime_brush" ? "bedtime_brush" : "morning_brush")
      : null;
    const lockKey = brushSlot || ids.canonicalTaskId(activityId);
    const lockRef = hRef.collection("activity_locks").doc(ids.activityLockDocId(heroId, lockKey));

    // Habits and chores need their own rule; other activities use the item's rule
    // (a boss, game or routine) when one is seeded, else the activity type's rule.
    const specificRuleId = isHabitOrTask
      ? ids.rewardRuleDocId(activityType, activityId)
      : (activityId && activityId !== activityType ? ids.rewardRuleItemDocId(activityType, activityId) : null);
    const genericRuleRef = hRef.collection("reward_rules").doc(ids.sanitizeIdSegment(activityType, "activityType"));
    const specificRuleRef = specificRuleId ? hRef.collection("reward_rules").doc(specificRuleId) : null;

    // Games, quizzes and exercises pay by the table in playRewards.js, unless a parent
    // set (or turned off) their rule. The seeded copies are only the app's old amounts.
    const play = playRewardFor(activityType, activityId);
    const playUnlessRuled = (
      specific: FirebaseFirestore.DocumentSnapshot | null,
      generic: FirebaseFirestore.DocumentSnapshot | null
    ) => {
      const own = specific?.exists ? specific.data() : generic?.exists ? generic.data() : null;
      return own && (own.active === false || own.source !== "seed_v1") ? null : play;
    };

    // Brushing is once a day. A brush still waiting for a parent from an earlier day, or
    // turned down then, says nothing about today's.
    const isDailyBrush = lockKey === "morning_brush" || lockKey === "bedtime_brush";
    const isFromEarlierDay = (cycleId: unknown, day: string) =>
      isDailyBrush && /^\d{4}-\d{2}-\d{2}/.test(String(cycleId || "")) && String(cycleId).slice(0, 10) < day;
    const todaysRedo = (wallet: FirebaseFirestore.DocumentSnapshot, day: string) => {
      const redo = (wallet.data()?.needsRedo || {})[lockKey];
      return isDailyBrush && redo && !String(redo.requestId || "").includes(`_${day}`) ? undefined : redo;
    };

    // Habits, chores and brushing can count for a goal.
    const goalsRef = isHabitOrTask || isBrushBattle ? habitGoalsRef(hRef) : null;

    // Marked as counted in the same transaction that pays it.
    const reportRef = parentCount ? hRef.collection("missed_chores").doc(parentCount.key) : null;
    const answerReport = (
      tx: Transaction,
      logRef: FirebaseFirestore.DocumentSnapshot | null,
      paid: { coins: number; xp: number; sparks: number; requestId: string | null }
    ) => {
      if (!reportRef) return;
      tx.update(reportRef, { status: "counted", answeredAt: nowIso, requestId: paid.requestId, call: FieldValue.delete() });
      if (logRef?.exists) {
        tx.update(logRef.ref, {
          coinsAwarded: paid.coins,
          xpAwarded: paid.xp,
          sparksAwarded: paid.sparks,
          approvalRequestId: paid.requestId,
          _domainUpdatedAt: nowIso
        });
      }
    };
    const nothingPaid = { coins: 0, xp: 0, sparks: 0, requestId: null };
    let logLine: FirebaseFirestore.DocumentSnapshot | null = null;

    return runIdempotentLedgerTransaction(db, hRef, {
      includeTxnDoc: true,
      onAlreadyDone: (tx) => answerReport(tx, null, nothingPaid),
      read: async (tx) => {
        if (reportRef) {
          const report = await tx.get(reportRef);
          if (report.data()?.status !== "open") return earlyTransactionResult({ alreadyDone: true });
          logLine = await readLogLine(tx, hRef, reportRef.id);
        }
        let goals: OpenGoals | null = null;
        let wSnap: FirebaseFirestore.DocumentSnapshot;
        let householdConfigSnap: FirebaseFirestore.DocumentSnapshot;
        let curvesSnap: FirebaseFirestore.DocumentSnapshot;
        let lockSnap: FirebaseFirestore.DocumentSnapshot;
        let specificSnap: FirebaseFirestore.DocumentSnapshot | null = null;
        let genericSnap: FirebaseFirestore.DocumentSnapshot | null = null;
        let existing: FirebaseFirestore.DocumentSnapshot;
        let claimRef: FirebaseFirestore.DocumentReference | null = null;
        let claimSnap: FirebaseFirestore.DocumentSnapshot | null = null;
        let day: string;
        let cycleId: string;
        let txnId: string;
        let txnRef: FirebaseFirestore.DocumentReference;

        const includeSpecific = Boolean(specificRuleRef && specificRuleRef.path !== genericRuleRef.path);
        if (!isHabitOrTask && !isBrushBattle && !play?.oncePerDay) {
          // Activities that aren't once a day know their cycleId and txnId upfront,
          // so all required documents are fetched in 1 batched transaction wave.
          cycleId = clientCycleId;
          txnId = ids.activityTxnId(heroId, activityType, activityId, cycleId);
          txnRef = hRef.collection("ledger_transactions").doc(txnId);
          const wave1Refs: FirebaseFirestore.DocumentReference[] = [
            walletRef,
            householdConfigRef,
            curvesRef,
            lockRef,
            txnRef,
            genericRuleRef
          ];
          if (includeSpecific && specificRuleRef) {
            wave1Refs.push(specificRuleRef);
          }
          const wave1Snaps = await tx.getAll(...wave1Refs);
          wSnap = wave1Snaps[0];
          householdConfigSnap = wave1Snaps[1];
          curvesSnap = wave1Snaps[2];
          lockSnap = wave1Snaps[3];
          existing = wave1Snaps[4];
          genericSnap = wave1Snaps[5];
          specificSnap = includeSpecific ? wave1Snaps[6] : null;
          day = formatDayInTimeZone(doneAtMs, parseTimeZoneSnapshot(householdConfigSnap));

          // Pajamas and stories also wait for a parent. After "one more try" the same
          // cycle opens once more, as it does for chores. The lock is shared with other
          // activities, so only a request that came from this very one counts.
          const redo = (wSnap.data()?.needsRedo || {})[lockKey];
          if (existing.exists && redo?.rejectedAt && String(redo.requestId || "").startsWith(`req_${txnId}`)) {
            cycleId = `${cycleId}_redo_${ids.sanitizeIdSegment(String(redo.rejectedAt), "rejectedAt")}`;
            txnId = ids.activityTxnId(heroId, activityType, activityId, cycleId);
            txnRef = hRef.collection("ledger_transactions").doc(txnId);
            existing = await tx.get(txnRef);
          }
        } else {
          // Wave 1: fetch all upfront documents in a single batch.
          const wave1Refs: FirebaseFirestore.DocumentReference[] = [
            walletRef,
            householdConfigRef,
            curvesRef,
            lockRef
          ];
          if (isHabitOrTask) {
            wave1Refs.push(specificRuleRef!);
          } else {
            wave1Refs.push(genericRuleRef);
            if (includeSpecific && specificRuleRef) {
              wave1Refs.push(specificRuleRef);
            }
          }
          if (goalsRef) wave1Refs.push(goalsRef);
          const wave1Snaps = await tx.getAll(...wave1Refs);
          wSnap = wave1Snaps[0];
          householdConfigSnap = wave1Snaps[1];
          curvesSnap = wave1Snaps[2];
          lockSnap = wave1Snaps[3];
          if (isHabitOrTask) {
            specificSnap = wave1Snaps[4];
          } else {
            genericSnap = wave1Snaps[4];
            specificSnap = includeSpecific ? wave1Snaps[5] : null;
          }

          const timeZone = parseTimeZoneSnapshot(householdConfigSnap);
          day = formatDayInTimeZone(doneAtMs, timeZone);
          const specificRule = specificSnap?.exists ? specificSnap.data() : null;

          // Habits and brushing are once per household day per kid. Any other chore that
          // goes to a parent can be done again once the parent has approved or rejected
          // the last one: the app sends each completion's own id, and the activity lock
          // allows one waiting at a time. A client that sends just the day keeps the
          // once-a-day rule.
          const repeatSubmission = activityType === "task" &&
            !ids.ONCE_A_DAY_CHORE_KEYS.has(lockKey) &&
            Boolean(specificRule?.approvalGated || (Number(specificRule?.points) || 0) > 0) &&
            clientCycleId !== "" && clientCycleId !== day;

          // Once per household day per kid for habits, chores, and toothbrush battles.
          // The server picks the cycle (the day, or the day plus the Needs Redo request
          // after a parent rejects), so retries and repeat taps resolve to the same txn.
          if (repeatSubmission) {
            cycleId = `${day}_${ids.sanitizeIdSegment(clientCycleId, "cycleId").slice(0, 60)}`;
          } else {
            const redo = todaysRedo(wSnap, day);
            cycleId = redo?.requestId ? `${day}_redo_${ids.sanitizeIdSegment(String(redo.requestId), "requestId")}` : day;
            if (brushSlot) cycleId = `${cycleId}_${brushSlot}`;
            claimRef = hRef.collection("daily_claims").doc(ids.activityLockDocId(heroId, `${lockKey}__${day}`));
          }

          txnId = ids.activityTxnId(heroId, activityType, activityId, cycleId);
          txnRef = hRef.collection("ledger_transactions").doc(txnId);

          // Wave 2: fetch dependent txnRef and optional daily claim doc together, and once
          // per family what the takeover of its older goals needs.
          const today = formatDayInTimeZone(nowMs, timeZone);
          const [wave2Snaps, open] = await Promise.all([
            claimRef ? tx.getAll(txnRef, claimRef) : tx.getAll(txnRef),
            goalsRef ? openGoals(tx, hRef, wave1Snaps[wave1Snaps.length - 1], today, nowIso) : null
          ]);
          existing = wave2Snaps[0];
          claimSnap = wave2Snaps[1] ?? null;
          goals = open;
        }

        if (!existing.exists && claimSnap?.exists) {
          // Only a Needs Redo that came after today's claim reopens the habit.
          const redo = todaysRedo(wSnap, day);
          const reopenedByRedo = Boolean(redo) && claimSnap.data()?.cycleId !== cycleId;
          if (!reopenedByRedo) {
            answerReport(tx, null, nothingPaid);
            return earlyTransactionResult({
              alreadyDone: true,
              alreadyPaidToday: true,
              wallet: wSnap.data(),
              txnId: String(claimSnap.data()?.txnId || "")
            });
          }
        }

        const paidPlay = playUnlessRuled(specificSnap, genericSnap);
        const counts = wSnap.data()?.activityCounts || {};
        const today = (key: string) => {
          const c = counts[key];
          return c && c.day >= day ? { count: Number(c.count) || 0, tokens: Number(c.tokens) || 0 } : { count: 0, tokens: 0 };
        };
        if (paidPlay && !existing.exists && playIsSpent(paidPlay, activityType, today)) {
          // Playing on after the day's last paid round is fine: it just pays nothing.
          answerReport(tx, null, nothingPaid);
          return earlyTransactionResult({ alreadyDone: true, alreadyPaidToday: true, wallet: wSnap.data(), txnId });
        }

        return {
          txnId,
          txnRef,
          walletRef,
          existing,
          wSnap,
          ctx: { curvesSnap, lockSnap, specificSnap, genericSnap, claimRef, day, cycleId, paidPlay, goals }
        };
      },
      plan: ({ txnId, wSnap, ctx }) => {
        const curves = parseCurvesSnapshot(ctx.curvesSnap);

        let ruleSnap = ctx.specificSnap;
        if (!ruleSnap || !ruleSnap.exists) {
          if (isHabitOrTask) {
            throw new HttpsError("failed-precondition", `Missing reward rule for ${specificRuleId}`);
          }
          ruleSnap = ctx.genericSnap;
        }
        if (!ctx.paidPlay && (!ruleSnap || !ruleSnap.exists || ruleSnap.data()?.active === false)) {
          throw new HttpsError("failed-precondition", `Missing or inactive reward rule for ${activityType}`);
        }

        // Bonuses (streaks, pet gear, weekly challenges) arrive as what the app worked
        // out; the server turns them into a buff on the rule's own amount, capped by
        // the rule's maxBuffPercent, so a tablet can never pay more than that.
        let rule: FirebaseFirestore.DocumentData = ctx.paidPlay
          ? playRewardRule(ctx.paidPlay, args)
          : ruleSnap?.data() || {};
        // The app says it showed a golden villain; the bonus is paid only when this
        // brush really is a golden one.
        if (
          brushSlot &&
          (args.metadata as { combatStats?: { goldenVillain?: unknown } } | undefined)?.combatStats?.goldenVillain === true &&
          isGoldenVillain(ctx.day, brushSlot)
        ) {
          rule = { ...rule, tokens: (Number(rule.tokens) || 0) + GOLDEN_VILLAIN_BONUS_TOKENS };
        }
        const maxBuff = Math.max(0, Math.trunc(Number(rule.maxBuffPercent ?? 50)) || 0);
        const buffFor = (explicit: unknown, observed: unknown, base: unknown): number => {
          const fromArgs = Math.max(0, Math.trunc(Number(explicit)) || 0);
          const fromObserved = observed === undefined || observed === null
            ? 0
            : curvesMod.buffPercentFromObserved(Math.max(0, Math.trunc(Number(base)) || 0), observed, maxBuff);
          return Math.min(maxBuff, Math.max(fromArgs, fromObserved));
        };

        const photoProof = args.photoProof && typeof args.photoProof === "object"
          ? args.photoProof
          : null;

        return core.plan("recordActivity", {
          wallet: wSnap.data(),
          rule,
          activityType,
          activityId,
          cycleId: ctx.cycleId,
          petId: args.petId ?? null,
          buffPercentTokens: buffFor(args.buffPercentTokens, args.observedTokens, rule.tokens ?? 0),
          buffPercentXp: buffFor(args.buffPercentXp, args.observedXp, rule.xp ?? 0),
          day: ctx.day,
          title: String(args.title || rawActivityId),
          existingLock: ctx.lockSnap.exists && !isFromEarlierDay(ctx.lockSnap.data()?.cycleId, ctx.day) ? ctx.lockSnap.data() : null,
          lockTaskId: brushSlot,
          photoProof,
          occurredAt: occurredAtMs === null ? null : new Date(occurredAtMs).toISOString(),
          ignoreDailyCap: Boolean(parentCount),
          curves,
          txnId,
          now: nowIso,
          actor: { uid: auth.uid, deviceId, role: parentCount ? "parent" : "device" }
        });
      },
      afterWalletWrite: (tx, { txnId, ctx }, res) => {
        const requestId = res.extraWrites?.find((write) => write.collection === "approval_requests")?.docId ?? null;
        const added = (res.txnDoc.delta ?? {}) as Record<string, number>;
        answerReport(tx, logLine, {
          coins: added.HABIT_TOKENS ?? 0, xp: added.HERO_XP ?? 0, sparks: added.PET_SPARKS ?? 0, requestId
        });
        // The parent counting it is the one the request would ask.
        if (parentCount) {
          res.extraWrites = res.extraWrites?.map((write) =>
            write.collection === "approval_requests" ? { ...write, quiet: true } : write);
        }
        if (ctx.goals) {
          countHabit(tx, hRef, ctx.goals, {
            heroId, activityType, activityId: brushSlot || activityId, day: ctx.day, doneAtMs, requestId
          }, nowIso);
        }
        if (ctx.claimRef) {
          tx.set(ctx.claimRef, {
            heroId,
            lockKey,
            day: ctx.day,
            cycleId: ctx.cycleId,
            txnId,
            createdAt: nowIso
          });
        }
      }
    });
  }

  if (action === "approveTaskPoints" || action === "rejectTask") {
    const requestId = String(args.requestId || "").trim();
    if (!requestId) throw new HttpsError("invalid-argument", "requestId is required");

    const txnId = action === "approveTaskPoints" ? ids.approveTxnId(requestId) : ids.rejectTxnId(requestId);
    const txnRef = hRef.collection("ledger_transactions").doc(txnId);
    const reqRef = hRef.collection("approval_requests").doc(requestId);
    const curvesRef = hRef.collection("ledger_config").doc("curves");

    return runIdempotentLedgerTransaction(db, hRef, {
      includeTxnDoc: true,
      read: async (tx) => {
        // Wave 1: fetch txn, approval request, and (for rejectTask) curves upfront.
        const wave1Refs: FirebaseFirestore.DocumentReference[] = action === "rejectTask"
          ? [txnRef, reqRef, habitGoalsRef(hRef), curvesRef]
          : [txnRef, reqRef, habitGoalsRef(hRef)];
        const [existing, reqSnap, goalsSnap, curvesSnap] = await tx.getAll(...wave1Refs);

        if (existing.exists) {
          const heroId = String(reqSnap.data()?.heroId || existing.data()?.heroId || "");
          const wSnap = heroId ? await tx.get(hRef.collection("wallets").doc(heroId)) : null;
          return earlyTransactionResult({ alreadyDone: true, wallet: wSnap?.data(), txnId });
        }
        if (!reqSnap.exists) throw new HttpsError("not-found", "Approval request not found");
        const reqData = reqSnap.data() || {};
        const heroId = String(reqData.heroId || "");
        const walletRef = hRef.collection("wallets").doc(heroId);

        // Wave 2: fetch wallet and (for rejectTask) original earnTxn together.
        let wSnap: FirebaseFirestore.DocumentSnapshot;
        let earnTxn = null;
        if (action === "rejectTask" && reqData.earnTxnId) {
          const earnRef = hRef.collection("ledger_transactions").doc(String(reqData.earnTxnId));
          const [fetchedWallet, earnSnap] = await tx.getAll(walletRef, earnRef);
          wSnap = fetchedWallet;
          earnTxn = earnSnap.exists ? earnSnap.data() : null;
        } else {
          wSnap = await tx.get(walletRef);
        }

        return { txnId, txnRef, walletRef, existing, wSnap, ctx: { reqData, earnTxn, curvesSnap, goalsSnap } };
      },
      plan: ({ wSnap, ctx }) => {
        const curves = action === "rejectTask"
          ? parseCurvesSnapshot(ctx.curvesSnap)
          : curvesMod.DEFAULT_HERO_CUM_XP_TABLE;

        return core.plan(action, {
          wallet: wSnap.data(),
          request: ctx.reqData,
          earnTxn: ctx.earnTxn,
          curves,
          txnId,
          now: nowIso,
          actor: { uid: auth.uid, deviceId, role: "parent" }
        });
      },
      afterWalletWrite: (tx, { ctx }) => {
        answerHabit(tx, hRef, ctx.goalsSnap, String(ctx.reqData.heroId), requestId, action === "approveTaskPoints", nowIso);
      }
    });
  }

  if (action === "setHabitGoal" || action === "removeHabitGoal") {
    const handle = action === "setHabitGoal" ? handleSetHabitGoal : handleRemoveHabitGoal;
    return handle(db, hRef, args, (config) => formatDayInTimeZone(nowMs, parseTimeZoneSnapshot(config)), nowIso);
  }

  if (action === "claimHabitGoal") {
    const heroId = String(args.heroId || "").trim();
    const itemId = String(args.itemId || "").trim();
    if (!heroId || !itemId) throw new HttpsError("invalid-argument", "heroId and itemId are required");

    return runIdempotentLedgerTransaction(db, hRef, {
      read: async (tx) => {
        const claim = await readClaim(tx, hRef, heroId, itemId);
        if ("txnId" in claim && hasGift(claim)) {
          closeClaim(tx, hRef, heroId, claim, nowIso);
          return earlyTransactionResult({ alreadyDone: true, wallet: claim.wSnap.data(), txnId: claim.txnId });
        }
        return claim;
      },
      plan: (claim) => planClaim(claim, { uid: auth.uid, deviceId, role: "device" }, nowIso),
      afterWalletWrite: (tx, claim) => closeClaim(tx, hRef, heroId, claim, nowIso)
    });
  }

  if (action === "requestReward") {
    const heroId = String(args.heroId || "").trim();
    const rewardId = String(args.rewardId || "").trim();
    const requestId = String(args.requestId || "").trim();
    if (!heroId || !rewardId || !requestId) {
      throw new HttpsError("invalid-argument", "heroId, rewardId, and requestId are required");
    }

    const txnId = ids.rewardHoldTxnId(requestId);
    const txnRef = hRef.collection("ledger_transactions").doc(txnId);
    const walletRef = hRef.collection("wallets").doc(heroId);
    const catRef = hRef.collection("catalog").doc(ids.catalogDocId("reward", rewardId));

    return runIdempotentLedgerTransaction(db, hRef, {
      read: async (tx) => {
        const [existing, wSnap, catSnap] = await tx.getAll(txnRef, walletRef, catRef);
        return { txnId, txnRef, walletRef, existing, wSnap, ctx: { catSnap } };
      },
      plan: ({ wSnap, ctx }) => {
        if (!ctx.catSnap.exists) throw new HttpsError("not-found", "Reward not found in catalog");

        return core.plan("requestReward", {
          wallet: wSnap.data(),
          catalogItem: ctx.catSnap.data(),
          requestId,
          txnId,
          now: nowIso,
          actor: { uid: auth.uid, deviceId, role: "device" }
        });
      }
    });
  }

  if (action === "approveReward" || action === "rejectReward") {
    const requestId = String(args.requestId || "").trim();
    if (!requestId) throw new HttpsError("invalid-argument", "requestId is required");

    const txnId = action === "approveReward" ? ids.rewardCaptureTxnId(requestId) : ids.rewardVoidTxnId(requestId);
    const txnRef = hRef.collection("ledger_transactions").doc(txnId);
    const holdRef = hRef.collection("holds").doc(requestId);
    const reqRef = hRef.collection("approval_requests").doc(requestId);

    return runIdempotentLedgerTransaction(db, hRef, {
      read: async (tx) => {
        // Wave 1: fetch txn, hold, and approval request together.
        const [existing, holdSnap, reqSnap] = await tx.getAll(txnRef, holdRef, reqRef);
        if (existing.exists) {
          const heroId = String(holdSnap.data()?.heroId || existing.data()?.heroId || "");
          const wSnap = heroId ? await tx.get(hRef.collection("wallets").doc(heroId)) : null;
          return earlyTransactionResult({ alreadyDone: true, wallet: wSnap?.data(), txnId });
        }
        if (!holdSnap.exists || !reqSnap.exists) {
          throw new HttpsError("not-found", "Reward hold or request not found");
        }
        const heroId = String(holdSnap.data()?.heroId || "");
        const walletRef = hRef.collection("wallets").doc(heroId);
        // Wave 2: fetch wallet using heroId from the hold document.
        const wSnap = await tx.get(walletRef);

        return { txnId, txnRef, walletRef, existing, wSnap, ctx: { holdSnap, reqSnap } };
      },
      plan: ({ wSnap, ctx }) => core.plan(action, {
        wallet: wSnap.data(),
        hold: ctx.holdSnap.data(),
        request: ctx.reqSnap.data(),
        txnId,
        now: nowIso,
        actor: { uid: auth.uid, deviceId, role: "parent" }
      })
    });
  }

  if (action === "purchase") {
    const heroId = String(args.heroId || "").trim();
    const kind = String(args.kind || "").trim();
    const itemId = String(args.itemId || "").trim();
    const clientUuid = String(args.clientUuid || "").trim();
    if (!heroId || !kind || !itemId || !clientUuid) {
      throw new HttpsError("invalid-argument", "heroId, kind, itemId, and clientUuid are required");
    }

    const txnId = ids.purchaseTxnId(heroId, itemId, clientUuid);
    const txnRef = hRef.collection("ledger_transactions").doc(txnId);
    const walletRef = hRef.collection("wallets").doc(heroId);
    const catRef = hRef.collection("catalog").doc(ids.catalogDocId(kind, itemId));
    const invRef = hRef.collection("inventory").doc(ids.inventoryDocId(heroId, itemId));

    return runIdempotentLedgerTransaction(db, hRef, {
      read: async (tx) => {
        const docRefs: FirebaseFirestore.DocumentReference[] = kind === "fee"
          ? [txnRef, walletRef, catRef]
          : [txnRef, walletRef, catRef, invRef];
        const [docSnaps, petSlotInfo] = await Promise.all([
          tx.getAll(...docRefs),
          kind === "pet"
            ? countOwnedPetsAndSlots(tx, hRef, heroId)
            : Promise.resolve({ ownedPetCount: 0, extraHabitatSlots: 0 })
        ]);
        const [existing, wSnap, catSnap, invSnap] = docSnaps;
        return { txnId, txnRef, walletRef, existing, wSnap, ctx: { catSnap, invSnap, petSlotInfo } };
      },
      plan: ({ wSnap, ctx }) => {
        if (!ctx.catSnap.exists) throw new HttpsError("not-found", "Catalog item not found");

        return core.plan("purchase", {
          wallet: wSnap.data(),
          catalogItem: ctx.catSnap.data(),
          existingInventory: ctx.invSnap?.exists ? ctx.invSnap.data() : null,
          petId: args.petId ?? null,
          ...ctx.petSlotInfo,
          clientUuid,
          txnId,
          now: nowIso,
          actor: { uid: auth.uid, deviceId, role: "device" }
        });
      }
    });
  }

  if (action === "grantItem") {
    const reason = String(args.reason || "").trim();
    const isParentReason = currenciesMod.PARENT_GRANT_REASONS.has(reason);

    const heroId = String(args.heroId || "").trim();
    const itemId = String(args.itemId || "").trim();
    const kind = String(args.kind || "").trim();
    const uniqueSuffix = String(args.uniqueSuffix || "");
    if (!heroId || !itemId || !kind) {
      throw new HttpsError("invalid-argument", "heroId, itemId, and kind are required");
    }

    const txnId = ids.grantTxnId(heroId, itemId, uniqueSuffix);
    const txnRef = hRef.collection("ledger_transactions").doc(txnId);
    const walletRef = hRef.collection("wallets").doc(heroId);
    const invRef = hRef.collection("inventory").doc(ids.inventoryDocId(heroId, itemId));
    const catRef = hRef.collection("catalog").doc(ids.catalogDocId(kind, itemId));
    const eggItemId = String(args.eggItemId || "");
    const eggRef = reason === "egg_hatch" && eggItemId
      ? hRef.collection("inventory").doc(ids.inventoryDocId(heroId, eggItemId))
      : null;

    return runIdempotentLedgerTransaction(db, hRef, {
      read: async (tx) => {
        const sameEggAsInv = Boolean(eggRef && eggRef.path === invRef.path);
        const docRefs: FirebaseFirestore.DocumentReference[] = eggRef && !sameEggAsInv
          ? [txnRef, walletRef, invRef, catRef, eggRef]
          : [txnRef, walletRef, invRef, catRef];

        // Look the item up under every kind, so a device can't dodge the price by
        // claiming a different kind for a paid itemId. Run queries in parallel with tx.getAll.
        const [docSnaps, sameItemSnap, petSlotInfo] = await Promise.all([
          tx.getAll(...docRefs),
          isParentReason
            ? Promise.resolve(null)
            : tx.get(hRef.collection("catalog").where("itemId", "==", itemId)),
          kind === "pet" || reason === "starter_pet"
            ? countOwnedPetsAndSlots(tx, hRef, heroId)
            : Promise.resolve({ ownedPetCount: 0, extraHabitatSlots: 0 })
        ]);
        const [existing, wSnap, invSnap, catSnap, fetchedEggSnap] = docSnaps;
        const eggSnap = sameEggAsInv ? invSnap : (fetchedEggSnap ?? null);
        return { txnId, txnRef, walletRef, existing, wSnap, ctx: { invSnap, catSnap, eggSnap, sameItemSnap, petSlotInfo } };
      },
      plan: ({ wSnap, ctx }) => core.plan("grantItem", {
        wallet: wSnap.data(),
        itemId,
        kind,
        reason,
        catalogItem: ctx.catSnap.exists ? ctx.catSnap.data() : null,
        existingInventory: ctx.invSnap.exists ? ctx.invSnap.data() : null,
        eggInventory: ctx.eggSnap?.exists ? ctx.eggSnap.data() : null,
        ...ctx.petSlotInfo,
        catalogEntriesForItem: ctx.sameItemSnap ? ctx.sameItemSnap.docs.map((d) => d.data()) : [],
        isParentSession: isParentReason,
        uniqueSuffix,
        txnId,
        now: nowIso,
        actor: { uid: auth.uid, deviceId, role: isParentReason ? "parent" : "device" }
      })
    });
  }

  if (action === "revokeItem") {
    const heroId = String(args.heroId || "").trim();
    const itemId = String(args.itemId || "").trim();
    const clientUuid = String(args.clientUuid || "revoke");
    if (!heroId || !itemId) throw new HttpsError("invalid-argument", "heroId and itemId required");

    const txnId = ids.revokeTxnId(heroId, itemId, clientUuid);
    const txnRef = hRef.collection("ledger_transactions").doc(txnId);
    const walletRef = hRef.collection("wallets").doc(heroId);
    const invRef = hRef.collection("inventory").doc(ids.inventoryDocId(heroId, itemId));

    return runIdempotentLedgerTransaction(db, hRef, {
      read: async (tx) => {
        const [existing, wSnap, invSnap] = await tx.getAll(txnRef, walletRef, invRef);
        return { txnId, txnRef, walletRef, existing, wSnap, ctx: { invSnap } };
      },
      plan: ({ wSnap, ctx }) => {
        if (!ctx.invSnap.exists) throw new HttpsError("not-found", "Inventory item not found");

        return core.plan("revokeItem", {
          wallet: wSnap.data(),
          existingInventory: ctx.invSnap.data(),
          qty: Number(args.qty) || 1,
          clientUuid,
          txnId,
          now: nowIso,
          actor: { uid: auth.uid, deviceId, role: "parent" }
        });
      }
    });
  }

  if (action === "consume") {
    const heroId = String(args.heroId || "").trim();
    const itemId = String(args.itemId || "").trim();
    const clientUuid = String(args.clientUuid || "").trim();
    if (!heroId || !itemId || !clientUuid) {
      throw new HttpsError("invalid-argument", "heroId, itemId, and clientUuid required");
    }

    const txnId = ids.consumeTxnId(heroId, itemId, clientUuid);
    const txnRef = hRef.collection("ledger_transactions").doc(txnId);
    const walletRef = hRef.collection("wallets").doc(heroId);
    const invRef = hRef.collection("inventory").doc(ids.inventoryDocId(heroId, itemId));

    return runIdempotentLedgerTransaction(db, hRef, {
      read: async (tx) => {
        const [existing, wSnap, invSnap] = await tx.getAll(txnRef, walletRef, invRef);
        return { txnId, txnRef, walletRef, existing, wSnap, ctx: { invSnap } };
      },
      plan: ({ wSnap, ctx }) => {
        if (!ctx.invSnap.exists) throw new HttpsError("not-found", "Consumable not found");

        return core.plan("consume", {
          wallet: wSnap.data(),
          existingInventory: ctx.invSnap.data(),
          clientUuid,
          txnId,
          now: nowIso,
          actor: { uid: auth.uid, deviceId, role: "device" }
        });
      }
    });
  }

  if (action === "spend") {
    const heroId = String(args.heroId || "").trim();
    const reason = String(args.reason || "").trim();
    const clientUuid = String(args.clientUuid || "").trim();
    if (!heroId || !reason || !clientUuid) {
      throw new HttpsError("invalid-argument", "heroId, reason, and clientUuid required");
    }

    const txnId = ids.spendTxnId(heroId, reason, clientUuid);
    const txnRef = hRef.collection("ledger_transactions").doc(txnId);
    const walletRef = hRef.collection("wallets").doc(heroId);

    return runIdempotentLedgerTransaction(db, hRef, {
      read: async (tx) => {
        const [existing, wSnap] = await tx.getAll(txnRef, walletRef);
        return { txnId, txnRef, walletRef, existing, wSnap, ctx: undefined };
      },
      plan: ({ wSnap }) => core.plan("spend", {
        wallet: wSnap.data(),
        currency: args.currency,
        amount: Number(args.amount),
        reason,
        petId: args.petId ?? null,
        clientUuid,
        txnId,
        now: nowIso,
        actor: { uid: auth.uid, deviceId, role: "device" }
      })
    });
  }

  if (action === "adjust") {
    const heroId = String(args.heroId || "").trim();
    const clientUuid = String(args.clientUuid || "").trim();
    if (!heroId || !clientUuid) throw new HttpsError("invalid-argument", "heroId and clientUuid required");

    const txnId = ids.adjustTxnId(heroId, clientUuid);
    const txnRef = hRef.collection("ledger_transactions").doc(txnId);
    const walletRef = hRef.collection("wallets").doc(heroId);
    const curvesRef = hRef.collection("ledger_config").doc("curves");

    return runIdempotentLedgerTransaction(db, hRef, {
      read: async (tx) => {
        const [existing, wSnap, curvesSnap] = await tx.getAll(txnRef, walletRef, curvesRef);
        return { txnId, txnRef, walletRef, existing, wSnap, ctx: { curvesSnap } };
      },
      plan: ({ wSnap, ctx }) => core.plan("adjust", {
        wallet: wSnap.data(),
        currency: args.currency,
        amount: args.amount !== undefined ? Number(args.amount) : undefined,
        targetLevel: args.targetLevel !== undefined ? Number(args.targetLevel) : null,
        petId: args.petId ?? null,
        memo: String(args.memo || ""),
        clientUuid,
        curves: parseCurvesSnapshot(ctx.curvesSnap),
        txnId,
        now: nowIso,
        actor: { uid: auth.uid, deviceId, role: "parent" }
      })
    });
  }

  throw new HttpsError("invalid-argument", `Unsupported ledger action: ${action}`);
}
