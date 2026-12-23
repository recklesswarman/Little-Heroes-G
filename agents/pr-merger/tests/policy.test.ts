import assert from "node:assert/strict";
import {
  AGENT_LABELS,
  classifyBranch,
  evaluateCheckRuns,
  evaluateHoldback,
  REQUIRED_CI_CHECKS,
  selectNonOverlappingBatch,
  sortCandidatePrs,
  type CandidatePrSummary,
  type CheckRunLike,
} from "../agent/lib/policy.ts";

function allGreenChecks(): CheckRunLike[] {
  return REQUIRED_CI_CHECKS.map((name) => ({
    name,
    status: "completed",
    conclusion: "success",
  }));
}

// 1. Analyze (swift):CANCELLED and preview:FAILURE are non-blocking
{
  const checks: CheckRunLike[] = [
    ...allGreenChecks(),
    { name: "Analyze (javascript-typescript)", status: "completed", conclusion: "success" },
    { name: "Analyze (python)", status: "completed", conclusion: "success" },
    { name: "Analyze (actions)", status: "completed", conclusion: "success" },
    { name: "Analyze (swift)", status: "completed", conclusion: "cancelled" },
    { name: "preview", status: "completed", conclusion: "failure" },
  ];
  const res = evaluateCheckRuns(checks);
  assert.equal(res.classification, "green");
  assert.equal(res.failedChecks.length, 0);
  assert.ok(res.ignoredNonBlocking.includes("Analyze (swift):cancelled"));
  assert.ok(res.ignoredNonBlocking.includes("preview:failure"));
}

// 1b. Path-filtered skipped sub-jobs with test:success evaluate to green, while test:skipped fails
{
  const pathFilteredChecks: CheckRunLike[] = REQUIRED_CI_CHECKS.map((name) => ({
    name,
    status: "completed",
    conclusion: name === "test" || name === "root-tests" || name === "root-lint-build" ? "success" : "skipped",
  }));
  pathFilteredChecks.push({ name: "workflow-lint", status: "completed", conclusion: "skipped" });
  const resOk = evaluateCheckRuns(pathFilteredChecks);
  assert.equal(resOk.classification, "green");

  const testSkippedChecks: CheckRunLike[] = REQUIRED_CI_CHECKS.map((name) => ({
    name,
    status: "completed",
    conclusion: "skipped",
  }));
  const resFail = evaluateCheckRuns(testSkippedChecks);
  assert.equal(resFail.classification, "failed");
  assert.ok(resFail.failedChecks.includes("test:skipped"));

  // Folded `functions-ledger` job: absent on new branches => green; if present on older branches, still gated.
  assert.equal(REQUIRED_CI_CHECKS.includes("functions-ledger"), false);
  const legacyPass = evaluateCheckRuns([
    ...allGreenChecks(),
    { name: "functions-ledger", status: "completed", conclusion: "success" },
  ]);
  assert.equal(legacyPass.classification, "green");

  const legacySkipped = evaluateCheckRuns([
    ...allGreenChecks(),
    { name: "functions-ledger", status: "completed", conclusion: "skipped" },
  ]);
  assert.equal(legacySkipped.classification, "green");

  const legacyFail = evaluateCheckRuns([
    ...allGreenChecks(),
    { name: "functions-ledger", status: "completed", conclusion: "failure" },
  ]);
  assert.equal(legacyFail.classification, "failed");
  assert.ok(legacyFail.failedChecks.includes("functions-ledger:failure"));
}

// 2. Zero check runs (e.g. PR #444 from github-actions) => missing_ci (NOT green)
{
  const res = evaluateCheckRuns([]);
  assert.equal(res.classification, "missing_ci");
  assert.equal(res.missingRequired.length, REQUIRED_CI_CHECKS.length);
}

// 3. Failing root-tests/test => failed
{
  const checks = allGreenChecks().map((c) =>
    c.name === "root-tests" || c.name === "test" ? { ...c, conclusion: "failure" } : c,
  );
  const res = evaluateCheckRuns(checks);
  assert.equal(res.classification, "failed");
  assert.ok(res.failedChecks.includes("root-tests:failure"));
}

// 4. Blocking CodeQL JS failure => failed
{
  const checks: CheckRunLike[] = [
    ...allGreenChecks(),
    { name: "Analyze (javascript-typescript)", status: "completed", conclusion: "failure" },
  ];
  const res = evaluateCheckRuns(checks);
  assert.equal(res.classification, "failed");
  assert.ok(res.failedChecks.includes("Analyze (javascript-typescript):failure"));
}

// 5. Holdbacks: protected paths, Dependabot major bumps, package.json major bumps, override
{
  const h1 = evaluateHoldback({
    title: "Tighten rules",
    labels: [],
    changedFiles: ["firestore.rules"],
  });
  assert.equal(h1.hold, true);

  const h2 = evaluateHoldback({
    title: "Bump @google/genai from 2.23.0 to 3.9.0 in /functions",
    labels: ["dependencies"],
    changedFiles: ["functions/package.json"],
  });
  assert.equal(h2.hold, true);
  assert.ok(h2.reasons.some((r) => r.includes("2.x -> 3.x")));

  const h3 = evaluateHoldback({
    title: "Minor frontend tweak",
    labels: [],
    changedFiles: ["package.json"],
    packageJsonPatch: '-  "foo": "^1.2.3"\n+  "foo": "^2.0.0"',
  });
  assert.equal(h3.hold, true);
  assert.ok(h3.reasons.some((r) => r.includes("foo")));

  const h4 = evaluateHoldback({
    title: "Reviewed rules change",
    labels: [AGENT_LABELS.overrideApprove],
    changedFiles: ["firestore.rules"],
  });
  assert.equal(h4.hold, false);
  assert.equal(h4.overridden, true);

  const hWorkflow = evaluateHoldback({
    title: "Safe workflow timeout tweak",
    labels: ["ci-deploy"],
    changedFiles: [".github/workflows/ci.yml"],
  });
  assert.equal(hWorkflow.hold, false);

  const h5 = evaluateHoldback({
    title: "Safe Stitch UI fix",
    labels: ["frontend", "tests"],
    changedFiles: ["src/views/home.js", "scratch/verify_home.mjs"],
  });
  assert.equal(h5.hold, false);
}

// 6. Stitch prioritization (oldest-first) + non-overlapping batch of up to 5
{
  const mk = (
    number: number,
    isStitch: boolean,
    changedFiles: string[],
    overrides: Partial<CandidatePrSummary> = {},
  ): CandidatePrSummary => ({
    number,
    title: `PR ${number}`,
    headRefName: isStitch ? `stitch/task-${number}` : `feat/task-${number}`,
    headSha: `abc123${number}`,
    author: isStitch ? "app/google-labs-stitch" : "user",
    isStitch,
    createdAt: "2026-12-10T00:00:00Z",
    mergeable: true,
    mergeableState: "clean",
    labels: [],
    changedFiles,
    holdback: { hold: false, reasons: [], overridden: false },
    ci: {
      classification: "green",
      missingRequired: [],
      pendingChecks: [],
      failedChecks: [],
      ignoredNonBlocking: [],
    },
    ...overrides,
  });

  const sorted = sortCandidatePrs([mk(10, false, ["a"]), mk(30, true, ["b"]), mk(20, true, ["c"])]);
  assert.deepEqual(sorted.map((p) => p.number), [20, 30, 10]);

  const { batch, deferredForOverlap } = selectNonOverlappingBatch(
    [
      mk(1, true, ["a.js"]),
      mk(2, true, ["a.js", "b.js"]), // overlaps #1
      mk(3, true, ["c.js"]),
      mk(4, true, ["d.js"]),
      mk(5, true, ["e.js"]),
      mk(6, true, ["f.js"]),
      mk(7, true, ["g.js"]), // beyond max 5
      mk(8, true, ["h.js"], { holdback: { hold: true, reasons: ["protected"], overridden: false } }),
    ],
    5,
  );
  assert.deepEqual(batch.map((p) => p.number), [1, 3, 4, 5, 6]);
  assert.deepEqual(deferredForOverlap, [2]);
}

// 7. Branch classification rules for branch_janitor subagent
{
  const openPrBranches = new Set(["stitch/open-1"]);
  const mergedPrByBranch = new Map([["stitch/merged-1", 101]]);
  const closedUnmergedPrByBranch = new Map([["stitch/closed-268", 268]]);

  const cMain = classifyBranch({
    name: "main",
    sha: "111",
    openPrBranches,
    mergedPrByBranch,
    closedUnmergedPrByBranch,
  });
  assert.equal(cMain.category, "protected");
  assert.equal(cMain.safeToAutoDelete, false);

  const cAssets = classifyBranch({
    name: "stitch/pr-assets",
    sha: "222",
    openPrBranches,
    mergedPrByBranch,
    closedUnmergedPrByBranch,
  });
  assert.equal(cAssets.category, "protected");
  assert.equal(cAssets.safeToAutoDelete, false);

  const cOpen = classifyBranch({
    name: "stitch/open-1",
    sha: "333",
    openPrBranches,
    mergedPrByBranch,
    closedUnmergedPrByBranch,
  });
  assert.equal(cOpen.category, "open_pr");
  assert.equal(cOpen.safeToAutoDelete, false);

  const cMerged = classifyBranch({
    name: "stitch/merged-1",
    sha: "444",
    openPrBranches,
    mergedPrByBranch,
    closedUnmergedPrByBranch,
  });
  assert.equal(cMerged.category, "merged_leftover");
  assert.equal(cMerged.safeToAutoDelete, true);

  const cAncestor = classifyBranch({
    name: "feat/already-in-main",
    sha: "555",
    openPrBranches,
    mergedPrByBranch,
    closedUnmergedPrByBranch,
    isAncestorOfMain: true,
  });
  assert.equal(cAncestor.category, "merged_leftover");
  assert.equal(cAncestor.safeToAutoDelete, true);

  const cClosed = classifyBranch({
    name: "stitch/closed-268",
    sha: "666",
    openPrBranches,
    mergedPrByBranch,
    closedUnmergedPrByBranch,
  });
  assert.equal(cClosed.category, "closed_unmerged_pr");
  assert.equal(cClosed.safeToAutoDelete, false);

  const cOrphan = classifyBranch({
    name: "stitch/orphan-xyz",
    sha: "777",
    openPrBranches,
    mergedPrByBranch,
    closedUnmergedPrByBranch,
  });
  assert.equal(cOrphan.category, "orphan_no_pr");
  assert.equal(cOrphan.safeToAutoDelete, false);

  // 7b. SHA-based matching catches alias branches pointing to open or squash-merged PR commits
  const openPrBySha = new Map([["open-sha-900", 900]]);
  const mergedPrBySha = new Map([["84281ebe98fcbb269cf1cb1b3fa598b48a4c2431", 632]]);

  const cAliasMerged = classifyBranch({
    name: "claude/fix-hq-furniture-double-purchase-1797887521",
    sha: "84281ebe98fcbb269cf1cb1b3fa598b48a4c2431",
    openPrBranches,
    mergedPrByBranch,
    closedUnmergedPrByBranch,
    openPrBySha,
    mergedPrBySha,
  });
  assert.equal(cAliasMerged.category, "merged_leftover");
  assert.equal(cAliasMerged.safeToAutoDelete, true);
  assert.equal(cAliasMerged.associatedPrNumber, 632);

  const cAliasOpen = classifyBranch({
    name: "claude/alias-of-open-pr",
    sha: "open-sha-900",
    openPrBranches,
    mergedPrByBranch,
    closedUnmergedPrByBranch,
    openPrBySha,
    mergedPrBySha,
  });
  assert.equal(cAliasOpen.category, "open_pr");
  assert.equal(cAliasOpen.safeToAutoDelete, false);
  assert.equal(cAliasOpen.associatedPrNumber, 900);

  // Open PR by SHA takes precedence over mergedPrByBranch / closedUnmergedPrByBranch
  const cOpenShaPrecedence = classifyBranch({
    name: "stitch/closed-268",
    sha: "open-sha-900",
    openPrBranches,
    mergedPrByBranch,
    closedUnmergedPrByBranch,
    openPrBySha,
    mergedPrBySha,
  });
  assert.equal(cOpenShaPrecedence.category, "open_pr");
  assert.equal(cOpenShaPrecedence.safeToAutoDelete, false);
  assert.equal(cOpenShaPrecedence.associatedPrNumber, 900);

  // Protected branches remain protected even if their SHA matches a merged PR
  const cProtectedPrecedence = classifyBranch({
    name: "main",
    sha: "84281ebe98fcbb269cf1cb1b3fa598b48a4c2431",
    openPrBranches,
    mergedPrByBranch,
    closedUnmergedPrByBranch,
    openPrBySha,
    mergedPrBySha,
  });
  assert.equal(cProtectedPrecedence.category, "protected");
  assert.equal(cProtectedPrecedence.safeToAutoDelete, false);
}

console.log("PASS: all PR agent policy assertions succeeded.");
