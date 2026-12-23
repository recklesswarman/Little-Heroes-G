import { Firestore, Timestamp, FieldValue } from "firebase-admin/firestore";
import { onDocumentWritten } from "firebase-functions/v2/firestore";
import {
  buildLedgerLogPayload,
  logLedgerWarn,
  runLedgerTriggerWithTrace
} from "./logging";

export const MAX_MIRROR_EVENT_AGE_MS = 10 * 60 * 1000;

export interface MirrorTriggerLogger {
  info?: (message: string, ...args: any[]) => void;
  warn: (message: string, ...args: any[]) => void;
  error: (message: string, ...args: any[]) => void;
}

export interface CreateMirrorWalletSummaryTriggerOptions {
  logger?: MirrorTriggerLogger;
  now?: () => number;
}

/**
 * Mirror a single hero's wallet balances into households/{code}/public/walletSummary
 * without ever touching the parent households/{code} document.
 */
export async function mirrorWalletSummaryForHero(
  db: Firestore,
  code: string,
  heroId: string,
  walletData: FirebaseFirestore.DocumentData | null | undefined
): Promise<void> {
  const summaryRef = db
    .collection("households")
    .doc(code)
    .collection("public")
    .doc("walletSummary");

  const nowTs = Timestamp.now();

  if (!walletData) {
    await summaryRef.set(
      {
        heroes: { [heroId]: FieldValue.delete() },
        updatedAt: nowTs
      },
      { merge: true }
    );
    return;
  }

  const balances = walletData.balances || {};
  const held = walletData.held || {};
  // The ledger keeps pet balances as pets[petId].{PET_SPARKS, PET_XP}; older wallets
  // used flat petSparks / petXp maps.
  const petSparks: Record<string, number> = { ...(walletData.petSparks || {}) };
  const petXp: Record<string, number> = { ...(walletData.petXp || {}) };
  for (const [pid, pet] of Object.entries((walletData.pets || {}) as Record<string, any>)) {
    if (!pet || typeof pet !== "object") continue;
    if (pet.PET_SPARKS !== undefined) petSparks[pid] = Math.max(0, Number(pet.PET_SPARKS) || 0);
    if (pet.PET_XP !== undefined) petXp[pid] = Math.max(0, Number(pet.PET_XP) || 0);
  }

  // Total sparks across pets (plus per-pet map for fridge display)
  let totalSparks = 0;
  for (const val of Object.values(petSparks)) {
    totalSparks += Number(val) || 0;
  }

  const heroEntry = {
    points: Math.max(0, Number(balances.GOLD_POINTS) || 0),
    heldPoints: Math.max(0, Number(held.GOLD_POINTS) || 0),
    coins: Math.max(0, Number(balances.HABIT_TOKENS) || 0),
    xp: Math.max(0, Number(balances.HERO_XP) || 0),
    level: Math.max(1, Number(walletData.heroLevel ?? walletData.level) || 1),
    sparks: totalSparks,
    petSparks,
    petXp,
    version: Number(walletData.version) || 0,
    updatedAt: nowTs
  };

  // A retried older event must never overwrite a newer summary: compare wallet versions in a transaction.
  await db.runTransaction(async (tx) => {
    const current = await tx.get(summaryRef);
    const storedVersion = Number(current.exists ? current.data()?.heroes?.[heroId]?.version : NaN);
    if (Number.isFinite(storedVersion) && storedVersion > heroEntry.version) return;
    tx.set(
      summaryRef,
      {
        heroes: { [heroId]: heroEntry },
        updatedAt: nowTs
      },
      { merge: true }
    );
  });
}

export function createMirrorWalletSummaryTrigger(
  getDb: () => Firestore,
  options: CreateMirrorWalletSummaryTriggerOptions = {}
) {
  const customLog = options.logger;
  const now = options.now ?? Date.now;
  return onDocumentWritten(
    {
      document: "households/{code}/wallets/{heroId}",
      region: "us-central1",
      minInstances: 0,
      memory: "256MiB",
      retry: true
    },
    async (event) => {
      const code = String(event.params.code || "").trim().toUpperCase();
      const heroId = String(event.params.heroId || "").trim();
      if (!code || !heroId) return;

      await runLedgerTriggerWithTrace(
        "ledgerMirrorWalletSummary",
        event,
        async () => {
          const eventTimeMs = typeof event.time === "string" ? Date.parse(event.time) : NaN;
          if (Number.isFinite(eventTimeMs)) {
            const ageMs = now() - eventTimeMs;
            if (ageMs > MAX_MIRROR_EVENT_AGE_MS) {
              const warnFields = {
                householdCode: code,
                heroId,
                eventId: event.id || null,
                eventTime: event.time,
                ageMs
              };
              if (customLog) {
                customLog.warn(
                  "Dropping stale wallet summary mirror event",
                  buildLedgerLogPayload("ledger_mirror_stale_event_dropped", warnFields)
                );
              } else {
                logLedgerWarn(
                  "ledger_mirror_stale_event_dropped",
                  "Dropping stale wallet summary mirror event",
                  warnFields
                );
              }
              return { skipped: true };
            }
          }

          const afterData = event.data?.after?.exists ? event.data.after.data() : null;
          await mirrorWalletSummaryForHero(getDb(), code, heroId, afterData);
          return { skipped: false };
        },
        {
          completionEvent: "ledger_mirror_complete",
          completionMessage: "Wallet summary mirror succeeded",
          errorEvent: "ledger_mirror_error",
          errorMessage: "Wallet summary mirror failed",
          fields: {
            householdCode: code,
            heroId
          },
          logger: customLog,
          shouldLogCompletion: (res) => !(res as { skipped?: boolean } | null)?.skipped
        }
      );
    }
  );
}
