/**
 * Deterministic PR review, holdback, CI-gate, and batching policy for Little-Heroes-G.
 * Kept pure (no network calls) so both tools and local tests can reuse it cleanly.
 */

export const REPO_DEFAULT = "recklesswarman/Little-Heroes-G";
export const STATUS_ISSUE_LABEL = "pr-agent:status";
export const STATUS_ISSUE_TITLE = "PR Agent Status & Backlog Drain Report";

export const AGENT_LABELS = {
  hold: "pr-agent:hold",
  needsReview: "pr-agent:needs-review",
  conflict: "pr-agent:conflict",
  failed: "pr-agent:failed",
  autoFixed: "pr-agent:auto-fixed",
  overrideApprove: "pr-agent:override-approve",
  fromOrphan: "pr-agent:from-orphan",
} as const;

/**
 * Remote branches that the branch_janitor subagent must NEVER delete or open PRs for.
 */
export const PROTECTED_BRANCHES = new Set([
  "main",
  "master",
  "gh-pages",
  "stitch/pr-assets",
]);

export type BranchCategory =
  | "protected"
  | "open_pr"
  | "merged_leftover"
  | "closed_unmerged_pr"
  | "orphan_no_pr";

export interface BranchClassification {
  name: string;
  sha: string;
  category: BranchCategory;
  safeToAutoDelete: boolean;
  reason: string;
  associatedPrNumber?: number;
}

/**
 * Deterministically classify a remote branch so the branch_janitor subagent
 * never deletes protected branches, open-PR branches, or unverified orphan work.
 */
export function classifyBranch(input: {
  name: string;
  sha: string;
  openPrBranches: Set<string>;
  mergedPrByBranch: Map<string, number>;
  closedUnmergedPrByBranch: Map<string, number>;
  openPrBySha?: Map<string, number>;
  mergedPrBySha?: Map<string, number>;
  isAncestorOfMain?: boolean;
}): BranchClassification {
  if (PROTECTED_BRANCHES.has(input.name)) {
    return {
      name: input.name,
      sha: input.sha,
      category: "protected",
      safeToAutoDelete: false,
      reason: `Protected branch (${input.name})`,
    };
  }

  if (input.openPrBranches.has(input.name)) {
    return {
      name: input.name,
      sha: input.sha,
      category: "open_pr",
      safeToAutoDelete: false,
      reason: "Owned by an open pull request (handled by pr-merger)",
    };
  }

  const openPrForSha = input.openPrBySha?.get(input.sha);
  if (openPrForSha !== undefined) {
    return {
      name: input.name,
      sha: input.sha,
      category: "open_pr",
      safeToAutoDelete: false,
      reason: `Tip commit matches open PR #${openPrForSha} (handled by pr-merger)`,
      associatedPrNumber: openPrForSha,
    };
  }

  const mergedPr = input.mergedPrByBranch.get(input.name);
  if (mergedPr !== undefined) {
    return {
      name: input.name,
      sha: input.sha,
      category: "merged_leftover",
      safeToAutoDelete: true,
      reason: `Leftover branch from merged PR #${mergedPr}`,
      associatedPrNumber: mergedPr,
    };
  }

  const mergedPrForSha = input.mergedPrBySha?.get(input.sha);
  if (mergedPrForSha !== undefined) {
    return {
      name: input.name,
      sha: input.sha,
      category: "merged_leftover",
      safeToAutoDelete: true,
      reason: `Tip commit already merged via PR #${mergedPrForSha}`,
      associatedPrNumber: mergedPrForSha,
    };
  }

  if (input.isAncestorOfMain) {
    return {
      name: input.name,
      sha: input.sha,
      category: "merged_leftover",
      safeToAutoDelete: true,
      reason: "Tip commit is already contained in main",
    };
  }

  const closedPr = input.closedUnmergedPrByBranch.get(input.name);
  if (closedPr !== undefined) {
    return {
      name: input.name,
      sha: input.sha,
      category: "closed_unmerged_pr",
      safeToAutoDelete: false,
      reason: `PR #${closedPr} was closed without merging — inspect diff vs main before deleting`,
      associatedPrNumber: closedPr,
    };
  }

  return {
    name: input.name,
    sha: input.sha,
    category: "orphan_no_pr",
    safeToAutoDelete: false,
    reason: "No associated PR and commits are not yet on main — compare against main",
  };
}

/**
 * Exact file paths and path prefixes that automatically hold a PR for human approval.
 * Any PR touching these paths must NOT be auto-merged unless it carries `pr-agent:override-approve`.
 */
export const HOLDBACK_EXACT_PATHS = new Set([
  "firestore.rules",
  "storage.rules",
  "firestore.indexes.json",
  "apphosting.yaml",
]);

/**
 * Narrowed per maintainer policy: CI-green PRs in `functions/`, `functions-ledger/`,
 * `.github/workflows/`, `server/`, and `cloudflare-worker/` are allowed to merge
 * automatically unless they touch rules/apphosting, billing/secrets, or major bumps.
 */
export const HOLDBACK_PREFIXES: string[] = [];

const SECRET_OR_BILLING_PATH_RE =
  /(?:^|\/)(?:\.env(?:\.|$)|.*secret.*|.*credential.*|.*billing.*|.*payment.*|.*stripe.*|.*auth.*service.*|firebase-adminsdk.*\.json$)/i;

/**
 * Required CI check names from `.github/workflows/ci.yml` (plus workflow-lint when present).
 * A PR with NO matching CI check runs is classified as "missing_ci" (needs dispatch), never green.
 */
export const REQUIRED_CI_CHECKS = [
  "root-tests",
  "root-lint-build",
  "functions",
  "ledger-emulator",
  "agy-service",
  "test",
];

/**
 * Additional CodeQL checks that must pass when present.
 * Note: `Analyze (swift)` is explicitly excluded because it frequently cancels/times out on Stitch PRs.
 */
export const BLOCKING_CODEQL_CHECKS = [
  "Analyze (actions)",
  "Analyze (javascript-typescript)",
  "Analyze (python)",
];

/**
 * Checks whose cancellation or failure is explicitly non-blocking for auto-merge.
 */
export const NON_BLOCKING_CHECKS = new Set([
  "Analyze (swift)",
  "preview",
  "Deploy Preview",
  "cleanup",
]);

export interface CheckRunLike {
  name: string;
  status: string;
  conclusion: string | null;
  detailsUrl?: string;
}

export type CiClassification =
  | "green"
  | "pending"
  | "failed"
  | "missing_ci";

export interface CiEvaluation {
  classification: CiClassification;
  missingRequired: string[];
  pendingChecks: string[];
  failedChecks: string[];
  ignoredNonBlocking: string[];
}

export interface HoldbackResult {
  hold: boolean;
  reasons: string[];
  overridden: boolean;
}

export interface CandidatePrSummary {
  number: number;
  title: string;
  headRefName: string;
  headSha: string;
  author: string;
  isStitch: boolean;
  createdAt: string;
  mergeable: boolean | null;
  mergeableState: string;
  labels: string[];
  changedFiles: string[];
  holdback: HoldbackResult;
  ci: CiEvaluation;
}

/**
 * Evaluate whether a PR's changed files or title/labels trigger a mandatory human holdback.
 */
export function evaluateHoldback(input: {
  title: string;
  labels: string[];
  changedFiles: string[];
  packageJsonPatch?: string;
}): HoldbackResult {
  const overridden = input.labels.includes(AGENT_LABELS.overrideApprove);
  const reasons: string[] = [];

  if (input.labels.includes(AGENT_LABELS.hold)) {
    reasons.push(`Explicit hold label (${AGENT_LABELS.hold})`);
  }

  for (const file of input.changedFiles) {
    if (HOLDBACK_EXACT_PATHS.has(file)) {
      reasons.push(`Touches protected file: ${file}`);
      continue;
    }
    const matchedPrefix = HOLDBACK_PREFIXES.find((prefix) => file.startsWith(prefix));
    if (matchedPrefix) {
      reasons.push(`Touches protected area (${matchedPrefix}): ${file}`);
      continue;
    }
    if (SECRET_OR_BILLING_PATH_RE.test(file)) {
      reasons.push(`Touches sensitive auth/billing/secret path: ${file}`);
    }
  }

  // Detect major version bumps in Dependabot titles or package.json diffs.
  const majorBumpTitle = /\bbump\s+.+\s+from\s+(\d+)\.\S+\s+to\s+(\d+)\.\S+/i.exec(input.title);
  if (majorBumpTitle && Number(majorBumpTitle[2]) > Number(majorBumpTitle[1])) {
    reasons.push(
      `Major dependency bump detected in title (${majorBumpTitle[1]}.x -> ${majorBumpTitle[2]}.x)`,
    );
  }

  if (input.packageJsonPatch) {
    const majorFromPatch = detectPackageJsonMajorBump(input.packageJsonPatch);
    for (const msg of majorFromPatch) {
      reasons.push(msg);
    }
  }

  const uniqueReasons = Array.from(new Set(reasons));
  return {
    hold: uniqueReasons.length > 0 && !overridden,
    reasons: uniqueReasons,
    overridden: uniqueReasons.length > 0 && overridden,
  };
}

function detectPackageJsonMajorBump(patch: string): string[] {
  const removed = new Map<string, number>();
  const added = new Map<string, number>();
  const depLineRe = /^([+-])\s*"([^"]+)":\s*"[\^~>=<\s]*(\d+)\./;

  for (const line of patch.split(/\r?\n/)) {
    const match = depLineRe.exec(line);
    if (!match) continue;
    const [, sign, pkg, majorStr] = match;
    const major = Number(majorStr);
    if (sign === "-") removed.set(pkg, major);
    else added.set(pkg, major);
  }

  const bumps: string[] = [];
  for (const [pkg, newMajor] of added.entries()) {
    const oldMajor = removed.get(pkg);
    if (oldMajor !== undefined && newMajor > oldMajor) {
      bumps.push(`Major package.json bump for ${pkg} (${oldMajor}.x -> ${newMajor}.x)`);
    }
  }
  return bumps;
}

/**
 * Evaluate CI check runs using the tuned Little-Heroes-G gate policy:
 * - Requires core `ci.yml` jobs (including `test`) to exist and pass.
 * - Requires CodeQL `actions`, `javascript-typescript`, and `python` to pass when present.
 * - Treats `Analyze (swift)` (frequently cancelled) and opt-in `preview` / `Deploy Preview` as non-blocking.
 * - Deduplicates by check name keeping the latest completed/in-progress entry.
 */
export function evaluateCheckRuns(checks: CheckRunLike[]): CiEvaluation {
  const latestByName = new Map<string, CheckRunLike>();
  for (const check of checks) {
    // GitHub returns check runs newest-first in some endpoints; keeping last-seen or completed overwrite
    // is handled by callers passing sorted newest-last, so we overwrite unconditionally here.
    latestByName.set(check.name, check);
  }

  const missingRequired: string[] = [];
  const pendingChecks: string[] = [];
  const failedChecks: string[] = [];
  const ignoredNonBlocking: string[] = [];

  for (const required of REQUIRED_CI_CHECKS) {
    const run = latestByName.get(required);
    if (!run) {
      missingRequired.push(required);
      continue;
    }
    if (run.status !== "completed") {
      pendingChecks.push(required);
    } else if (
      required === "test"
        ? run.conclusion !== "success"
        : run.conclusion !== "success" && run.conclusion !== "skipped"
    ) {
      failedChecks.push(`${required}:${run.conclusion ?? "unknown"}`);
    }
  }

  // `workflow-lint` is present on newer branches; `functions-ledger` is present on older branches
  // (before its checks were folded into `ledger-emulator`). Gate on each when it appears (skipped allowed by path-filtered ci.yml).
  for (const optionalCheck of ["workflow-lint", "functions-ledger"] as const) {
    const run = latestByName.get(optionalCheck);
    if (!run) continue;
    if (run.status !== "completed") {
      pendingChecks.push(optionalCheck);
    } else if (run.conclusion !== "success" && run.conclusion !== "skipped") {
      failedChecks.push(`${optionalCheck}:${run.conclusion ?? "unknown"}`);
    }
  }

  for (const codeqlName of BLOCKING_CODEQL_CHECKS) {
    const run = latestByName.get(codeqlName);
    if (!run) continue;
    if (run.status !== "completed") {
      pendingChecks.push(codeqlName);
    } else if (run.conclusion !== "success" && run.conclusion !== "neutral" && run.conclusion !== "skipped") {
      failedChecks.push(`${codeqlName}:${run.conclusion ?? "unknown"}`);
    }
  }

  for (const [name, run] of latestByName.entries()) {
    if (!NON_BLOCKING_CHECKS.has(name)) continue;
    if (run.status !== "completed" || (run.conclusion !== "success" && run.conclusion !== "skipped" && run.conclusion !== "neutral")) {
      ignoredNonBlocking.push(`${name}:${run.status === "completed" ? (run.conclusion ?? "unknown") : run.status}`);
    }
  }

  let classification: CiClassification;
  if (failedChecks.length > 0) {
    classification = "failed";
  } else if (pendingChecks.length > 0) {
    classification = "pending";
  } else if (missingRequired.length === REQUIRED_CI_CHECKS.length) {
    classification = "missing_ci";
  } else if (missingRequired.length > 0) {
    classification = "missing_ci";
  } else {
    classification = "green";
  }

  return {
    classification,
    missingRequired,
    pendingChecks,
    failedChecks,
    ignoredNonBlocking,
  };
}

/**
 * Sort candidate PRs: Stitch Loop (`stitch/*`) PRs first, then oldest-first by PR number.
 */
export function sortCandidatePrs<T extends { isStitch: boolean; number: number }>(prs: T[]): T[] {
  return [...prs].sort((a, b) => {
    if (a.isStitch !== b.isStitch) return a.isStitch ? -1 : 1;
    return a.number - b.number;
  });
}

/**
 * Select up to `maxBatchSize` (default 5) non-overlapping PRs that are green,
 * mergeable, and not held back for human review.
 */
export function selectNonOverlappingBatch(
  prs: CandidatePrSummary[],
  maxBatchSize = 5,
): { batch: CandidatePrSummary[]; deferredForOverlap: number[] } {
  const ordered = sortCandidatePrs(prs);
  const claimedFiles = new Set<string>();
  const batch: CandidatePrSummary[] = [];
  const deferredForOverlap: number[] = [];

  for (const pr of ordered) {
    if (pr.holdback.hold) continue;
    if (pr.ci.classification !== "green") continue;
    if (pr.mergeable === false || pr.mergeableState === "dirty") continue;

    const overlaps = pr.changedFiles.some((file) => claimedFiles.has(file));
    if (overlaps) {
      deferredForOverlap.push(pr.number);
      continue;
    }

    batch.push(pr);
    for (const file of pr.changedFiles) claimedFiles.add(file);
    if (batch.length >= maxBatchSize) break;
  }

  return { batch, deferredForOverlap };
}
