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
import { getAuth } from "firebase-admin/auth";
import type { DocumentData, Firestore } from "firebase-admin/firestore";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { errorSummary, extractRequestId, logLedgerError, logLedgerInfo, logLedgerWarn } from "./logging";

const HOUR_MS = 60 * 60 * 1000;
export const TEST_HOUSEHOLD_IDLE_MS = 24 * HOUR_MS;
export const TEST_ACCOUNT_IDLE_MS = 24 * HOUR_MS;
export const ANONYMOUS_IDLE_MS = 7 * 24 * HOUR_MS;
export const MAX_HOUSEHOLDS_PER_RUN = 100;
export const MAX_ACCOUNTS_PER_RUN = 1000;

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

export async function runTestDataCleanup(
  db: Firestore,
  auth: CleanupAuth,
  options: { dryRun?: boolean; nowMs?: number; onError?: (err: unknown) => void } = {}
): Promise<TestDataCleanupSummary> {
  const dryRun = options.dryRun === true;
  const nowMs = options.nowMs ?? Date.now();

  // 1. Read everything first. A throw here ends the run with nothing deleted.
  const accountList = await auth.listAccounts();
  const accounts = new Map(accountList.map((a) => [a.uid, a]));
  const householdSnap = await db.collection("households").get();
  const households: CleanupHousehold[] = [];
  for (const doc of householdSnap.docs) {
    const members = await doc.ref.collection("members").get();
    households.push({
      code: doc.id,
      data: doc.data(),
      memberUids: members.docs.map((m) => m.id),
      updatedMs: doc.updateTime.toMillis()
    });
  }

  // 2. Decide.
  const toDelete: CleanupHousehold[] = [];
  const withoutEmail: string[] = [];
  const keptUids = new Set<string>();
  for (const household of households) {
    const verdict = classifyHousehold(household, accounts, nowMs);
    if (verdict === "delete" && toDelete.length < MAX_HOUSEHOLDS_PER_RUN) {
      toDelete.push(household);
      continue;
    }
    if (verdict === "no-email") withoutEmail.push(household.code);
    for (const uid of [...household.memberUids, ...strings(household.data.parentUids)]) keptUids.add(uid);
  }

  const summary: TestDataCleanupSummary = {
    dryRun,
    householdsChecked: households.length,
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
      const fresh = await ref.get();
      if (fresh.exists && fresh.updateTime && fresh.updateTime.toMillis() !== household.updatedMs) {
        for (const uid of [...household.memberUids, ...strings(household.data.parentUids)]) keptUids.add(uid);
        continue;
      }
      await db.recursiveDelete(ref);
      const links = await db.collection("user_households").where("householdCode", "==", household.code).get();
      for (const link of links.docs) await link.ref.delete();
      summary.householdsDeleted += 1;
    } catch (err) {
      summary.errors += 1;
      for (const uid of [...household.memberUids, ...strings(household.data.parentUids)]) keptUids.add(uid);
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
    for (const uid of idleAccounts) {
      await db.collection("user_households").doc(uid).delete();
      await db.collection("users").doc(uid).delete();
    }
    const result = await auth.deleteAccounts(idleAccounts);
    summary.accountsDeleted = result.deleted;
    summary.errors += result.failed;
  }
  return summary;
}

/** Firebase Auth behind the small interface above. */
export function createCleanupAuth(): CleanupAuth {
  const app = getApps().length > 0 ? getApps()[0] : initializeApp();
  const auth = getAuth(app);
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
        const result = await auth.deleteUsers(uids.slice(i, i + 1000));
        deleted += result.successCount;
        failed += result.failureCount;
      }
      return { deleted, failed };
    }
  };
}

export function createTestDataCleanupJob(getDb: () => Firestore) {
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
      const requestId = extractRequestId();
      const startMs = Date.now();
      const summary = await runTestDataCleanup(getDb(), createCleanupAuth(), {
        onError: (err) => logLedgerError("test_data_cleanup_error", "Could not delete a test household", {
          requestId,
          reason: errorSummary(err)
        })
      });
      const fields = {
        requestId,
        status: 200,
        latencyMs: Date.now() - startMs,
        householdsChecked: summary.householdsChecked,
        accountsChecked: summary.accountsChecked,
        householdsDeleted: summary.householdsDeleted,
        householdsWithoutEmail: summary.householdsWithoutEmail.length,
        accountsDeleted: summary.accountsDeleted,
        errors: summary.errors
      };
      const message = `Test data cleanup: deleted ${summary.householdsDeleted} household(s) and ${summary.accountsDeleted} account(s), errors=${summary.errors}`;
      if (summary.errors > 0) logLedgerWarn("test_data_cleanup_summary", message, fields);
      else logLedgerInfo("test_data_cleanup_summary", message, fields);
    }
  );
}
