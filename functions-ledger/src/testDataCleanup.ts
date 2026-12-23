// Nightly removal of leftover TEST households and accounts from the live project.
//
// Browser tests and preview bots sign up with reserved example.com addresses. Those households, and
// anonymous accounts nobody uses any more, are deleted once they have been idle. The rules below only
// ever select data that is provably not a family's:
//   - a household is deleted only when at least one email is on it, EVERY email on it (including its
//     members' and parents' sign-in accounts) is a reserved test address, and it has been idle a day;
//   - a household with no email at all is only counted, never deleted (it could be a family's);
//   - an anonymous account is deleted only when it belongs to no household and has been idle a week.
// Everything is read before anything is deleted, so a failed read deletes nothing.
import { getApps, initializeApp } from "firebase-admin/app";
import { getAuth, type Auth } from "firebase-admin/auth";
import { FieldPath, type DocumentData, type DocumentReference, type Firestore, type QueryDocumentSnapshot } from "firebase-admin/firestore";
import { onSchedule } from "firebase-functions/v2/scheduler";
import {
  errorSummary,
  logLedgerError,
  logLedgerWarn,
  runLedgerScheduledWithTrace
} from "./logging";

const HOUR_MS = 60 * 60 * 1000;
export const TEST_HOUSEHOLD_IDLE_MS = 24 * HOUR_MS;
export const TEST_ACCOUNT_IDLE_MS = 24 * HOUR_MS;
export const ANONYMOUS_IDLE_MS = 7 * 24 * HOUR_MS;
export const MAX_HOUSEHOLDS_PER_RUN = 100;
export const MAX_ACCOUNTS_PER_RUN = 1000;
export const DEFAULT_HOUSEHOLD_PAGE_SIZE = 25;
export const DEFAULT_MEMBER_CONCURRENCY = 8;

const MAX_BATCH_OPS = 500;
const HOUSEHOLD_PROJECTION_FIELDS = ["parentEmails", "pendingParentEmails", "parents", "parentUids"] as const;

// Domains reserved by RFC 2606/6761: nobody can own a mailbox on them.
const TEST_EMAIL_RE = /^[^@\s]+@(?:[a-z0-9-]+\.)*(?:example\.(?:com|org|net)|example|test|invalid)$/i;

export function isTestEmail(email: unknown): boolean {
  return typeof email === "string" && TEST_EMAIL_RE.test(email.trim());
}

export interface CleanupAccount {
  uid: string;
  email: string | null;
  providerIds: string[];
  lastActiveMs: number;
}

export interface CleanupHousehold {
  code: string;
  data: DocumentData;
  memberUids: string[];
  updatedMs: number;
}

export interface CleanupAuth {
  listAccounts(): Promise<CleanupAccount[]>;
  deleteAccounts(uids: string[]): Promise<{ deleted: number; failed: number }>;
}

export type HouseholdVerdict = "delete" | "keep" | "recent-test" | "no-email";

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && v.trim().length > 0) : [];
}

/** Decide what to do with one household. Anything uncertain is kept. */
export function classifyHousehold(
  household: CleanupHousehold,
  accounts: Map<string, CleanupAccount>,
  nowMs: number
): HouseholdVerdict {
  const { data, memberUids } = household;
  const parents = Array.isArray(data.parents) ? data.parents : [];
  const emails = [
    ...strings(data.parentEmails),
    ...strings(data.pendingParentEmails),
    ...strings(parents.map((p: { email?: unknown } | null) => p?.email))
  ];
  for (const uid of new Set([...memberUids, ...strings(data.parentUids)])) {
    const account = accounts.get(uid);
    if (!account) continue;
    if (account.email) emails.push(account.email);
    // Signed in some other way, without an email we can check: treat as real.
    else if (account.providerIds.length > 0) return "keep";
  }
  if (emails.length === 0) return "no-email";
  if (!emails.every(isTestEmail)) return "keep";
  return nowMs - household.updatedMs >= TEST_HOUSEHOLD_IDLE_MS ? "delete" : "recent-test";
}

export interface TestDataCleanupSummary {
  dryRun: boolean;
  householdsChecked: number;
  accountsChecked: number;
  testHouseholds: string[];
  householdsWithoutEmail: string[];
  testAccounts: number;
  anonymousAccounts: number;
  householdsDeleted: number;
  accountsDeleted: number;
  errors: number;
}

export interface RunTestDataCleanupOptions {
  dryRun?: boolean;
  nowMs?: number;
  onError?: (err: unknown) => void;
  householdPageSize?: number;
  memberConcurrency?: number;
}

interface HouseholdDeleteCandidate {
  code: string;
  updatedMs: number;
  uids: string[];
}

function positiveIntOrDefault(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.trunc(value));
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

async function deleteRefsInBatches(
  db: Firestore,
  refs: readonly DocumentReference[],
  maxOpsPerBatch: number = MAX_BATCH_OPS
): Promise<void> {
  const chunkSize = Math.max(1, Math.min(MAX_BATCH_OPS, Math.trunc(maxOpsPerBatch)));
  for (let i = 0; i < refs.length; i += chunkSize) {
    const batch = db.batch();
    for (const ref of refs.slice(i, i + chunkSize)) {
      batch.delete(ref);
    }
    await batch.commit();
  }
}

export async function runTestDataCleanup(
  db: Firestore,
  auth: CleanupAuth,
  options: RunTestDataCleanupOptions = {}
): Promise<TestDataCleanupSummary> {
  const dryRun = options.dryRun === true;
  const nowMs = options.nowMs ?? Date.now();
  const householdPageSize = positiveIntOrDefault(options.householdPageSize, DEFAULT_HOUSEHOLD_PAGE_SIZE);
  const memberConcurrency = positiveIntOrDefault(options.memberConcurrency, DEFAULT_MEMBER_CONCURRENCY);

  // 1 & 2. Read and classify all households page-by-page before deleting anything.
  // A throw on any page or member read ends the run with nothing deleted.
  const accountList = await auth.listAccounts();
  const accounts = new Map(accountList.map((a) => [a.uid, a]));

  const baseHouseholdQuery = db
    .collection("households")
    .orderBy(FieldPath.documentId())
    .select(...HOUSEHOLD_PROJECTION_FIELDS);

  let householdsChecked = 0;
  const toDelete: HouseholdDeleteCandidate[] = [];
  const withoutEmail: string[] = [];
  const keptUids = new Set<string>();

  let lastDoc: QueryDocumentSnapshot | null = null;
  for (;;) {
    let pageQuery = baseHouseholdQuery.limit(householdPageSize);
    if (lastDoc) pageQuery = pageQuery.startAfter(lastDoc);
    const pageSnap = await pageQuery.get();
    if (pageSnap.docs.length === 0) break;

    const pageHouseholds = await mapWithConcurrency(
      pageSnap.docs,
      memberConcurrency,
      async (doc): Promise<CleanupHousehold> => {
        const members = await doc.ref.collection("members").select().get();
        return {
          code: doc.id,
          data: doc.data(),
          memberUids: members.docs.map((m) => m.id),
          updatedMs: doc.updateTime.toMillis()
        };
      }
    );

    householdsChecked += pageHouseholds.length;
    for (const household of pageHouseholds) {
      const verdict = classifyHousehold(household, accounts, nowMs);
      const householdUids = [...household.memberUids, ...strings(household.data.parentUids)];
      if (verdict === "delete" && toDelete.length < MAX_HOUSEHOLDS_PER_RUN) {
        toDelete.push({
          code: household.code,
          updatedMs: household.updatedMs,
          uids: householdUids
        });
        continue;
      }
      if (verdict === "no-email") withoutEmail.push(household.code);
      for (const uid of householdUids) keptUids.add(uid);
    }

    if (pageSnap.docs.length < householdPageSize) break;
    lastDoc = pageSnap.docs[pageSnap.docs.length - 1];
  }

  const summary: TestDataCleanupSummary = {
    dryRun,
    householdsChecked,
    accountsChecked: accountList.length,
    testHouseholds: toDelete.map((h) => h.code),
    householdsWithoutEmail: withoutEmail,
    testAccounts: 0,
    anonymousAccounts: 0,
    householdsDeleted: 0,
    accountsDeleted: 0,
    errors: 0
  };

  // 3. Delete the households. One that changed since it was read is in use again, so it stays.
  for (const household of toDelete) {
    if (dryRun) continue;
    const ref = db.collection("households").doc(household.code);
    try {
      const [fresh] = await db.getAll(ref, { fieldMask: [] });
      if (fresh?.exists && fresh.updateTime && fresh.updateTime.toMillis() !== household.updatedMs) {
        for (const uid of household.uids) keptUids.add(uid);
        continue;
      }
      await db.recursiveDelete(ref);
      const links = await db
        .collection("user_households")
        .where("householdCode", "==", household.code)
        .select()
        .get();
      await deleteRefsInBatches(db, links.docs.map((link) => link.ref));
      summary.householdsDeleted += 1;
    } catch (err) {
      summary.errors += 1;
      for (const uid of household.uids) keptUids.add(uid);
      options.onError?.(err);
    }
  }

  // 4. Delete idle accounts that no remaining household uses.
  const idleAccounts: string[] = [];
  for (const account of accountList) {
    if (keptUids.has(account.uid) || !Number.isFinite(account.lastActiveMs)) continue;
    const idleMs = nowMs - account.lastActiveMs;
    const anonymous = account.providerIds.length === 0 && !account.email;
    if (anonymous && idleMs >= ANONYMOUS_IDLE_MS) summary.anonymousAccounts += 1;
    else if (isTestEmail(account.email) && idleMs >= TEST_ACCOUNT_IDLE_MS) summary.testAccounts += 1;
    else continue;
    idleAccounts.push(account.uid);
    if (idleAccounts.length >= MAX_ACCOUNTS_PER_RUN) break;
  }
  if (!dryRun && idleAccounts.length > 0) {
    const accountDocRefs: DocumentReference[] = [];
    for (const uid of idleAccounts) {
      accountDocRefs.push(
        db.collection("user_households").doc(uid),
        db.collection("users").doc(uid)
      );
    }
    await deleteRefsInBatches(db, accountDocRefs);
    const result = await auth.deleteAccounts(idleAccounts);
    summary.accountsDeleted = result.deleted;
    summary.errors += result.failed;
  }
  return summary;
}

/** Firebase Auth behind the small interface above. */
export function createCleanupAuth(authInstance?: Auth): CleanupAuth {
  const auth = authInstance ?? getAuth(getApps().length > 0 ? getApps()[0] : initializeApp());
  return {
    async listAccounts() {
      const accounts: CleanupAccount[] = [];
      let pageToken: string | undefined;
      do {
        const page = await auth.listUsers(1000, pageToken);
        for (const user of page.users) {
          const { lastRefreshTime, lastSignInTime, creationTime } = user.metadata;
          accounts.push({
            uid: user.uid,
            email: user.email ?? null,
            providerIds: user.providerData.map((p) => p.providerId),
            lastActiveMs: Date.parse(lastRefreshTime || lastSignInTime || creationTime)
          });
        }
        pageToken = page.pageToken;
      } while (pageToken);
      return accounts;
    },
    async deleteAccounts(uids) {
      let deleted = 0;
      let failed = 0;
      for (let i = 0; i < uids.length; i += 1000) {
        const batchUids = uids.slice(i, i + 1000);
        const result = await auth.deleteUsers(batchUids);
        deleted += result.successCount;
        failed += result.failureCount;
        for (const entry of result.errors ?? []) {
          const failedUid = typeof entry.index === "number" ? (batchUids[entry.index] ?? null) : null;
          logLedgerWarn("test_data_cleanup_auth_delete_error", "Could not delete a test Auth account", {
            uid: failedUid,
            errorCode: entry.error?.code ?? "unknown",
            reason: errorSummary(entry.error)
          });
        }
      }
      return { deleted, failed };
    }
  };
}

export interface CreateTestDataCleanupJobOptions {
  authFactory?: () => CleanupAuth;
  nowMs?: number;
}

export function createTestDataCleanupJob(
  getDb: () => Firestore,
  options: CreateTestDataCleanupJobOptions = {}
) {
  const authFactory = options.authFactory ?? (() => createCleanupAuth());
  return onSchedule(
    {
      schedule: "30 4 * * *",
      timeZone: "America/Los_Angeles",
      region: "us-central1",
      minInstances: 0,
      maxInstances: 1,
      memory: "256MiB",
      timeoutSeconds: 540
    },
    async () => {
      await runLedgerScheduledWithTrace(
        "testDataCleanupNightly",
        async (ctx) =>
          runTestDataCleanup(getDb(), authFactory(), {
            nowMs: options.nowMs,
            onError: (err) => logLedgerError("test_data_cleanup_error", "Could not delete a test household", {
              requestId: ctx.requestId,
              reason: errorSummary(err)
            })
          }),
        {
          errorEvent: "test_data_cleanup_fatal_error",
          errorMessage: "Test data cleanup failed with fatal error",
          summarize: (summary, latencyMs, ctx) => ({
            level: summary.errors > 0 ? "warn" : "info",
            event: "test_data_cleanup_summary",
            message: `Test data cleanup: deleted ${summary.householdsDeleted} household(s) and ${summary.accountsDeleted} account(s), errors=${summary.errors}`,
            fields: {
              requestId: ctx.requestId,
              status: 200,
              latencyMs,
              householdsChecked: summary.householdsChecked,
              accountsChecked: summary.accountsChecked,
              householdsDeleted: summary.householdsDeleted,
              householdsWithoutEmail: summary.householdsWithoutEmail.length,
              accountsDeleted: summary.accountsDeleted,
              errors: summary.errors
            }
          })
        }
      );
    }
  );
}
