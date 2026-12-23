import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Allow Node's native TypeScript runner to resolve `.js` relative specifiers (used by `tsc`) to `.ts` files.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith(".") && specifier.endsWith(".js")) {
      try {
        return nextResolve(specifier.replace(/\.js$/, ".ts"), context);
      } catch {
        return nextResolve(specifier, context);
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  evaluateNetDiffAgainstTree,
  MAX_TRUNCATED_FALLBACK_FILES,
  resolveNetDiffAgainstMain,
} = await import("../agent/lib/net_diff.ts");

const compareBranchTool = (
  await import("../agent/subagents/branch_janitor/tools/compare_branch_with_main.ts")
).default;
const listAndClassifyTool = (
  await import("../agent/subagents/branch_janitor/tools/list_and_classify_branches.ts")
).default;
const openPrTool = (
  await import("../agent/subagents/branch_janitor/tools/open_pr_for_branch.ts")
).default;

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function unwrapToolResult<T>(value: T | AsyncIterable<T>): T {
  assert.equal(
    typeof value === "object" && value !== null && Symbol.asyncIterator in value,
    false,
    "Expected non-streaming tool result",
  );
  return value as T;
}

// 1. Identical blob SHAs on main (added & modified) => supersededOrEmpty: true
{
  const mainBlobs = new Map<string, string>([
    ["src/services/ledgerStoreBridge.js", "blob-aaa"],
    ["src/views/HeroHQView.js", "blob-bbb"],
  ]);

  const res = evaluateNetDiffAgainstTree(
    [
      { filename: "src/services/ledgerStoreBridge.js", status: "modified", sha: "blob-aaa" },
      { filename: "src/views/HeroHQView.js", status: "added", sha: "blob-bbb" },
    ],
    mainBlobs,
  );
  assert.equal(res.supersededOrEmpty, true);
  assert.equal(res.netChangedFileCount, 0);
  assert.deepEqual(res.netFiles, []);
}

// 2. Diverged file on main => supersededOrEmpty: false, lists only remaining net files
{
  const mainBlobs = new Map<string, string>([
    ["src/services/ledgerStoreBridge.js", "blob-aaa"],
    ["src/views/HeroHQView.js", "blob-newer-on-main"],
  ]);

  const res = evaluateNetDiffAgainstTree(
    [
      { filename: "src/services/ledgerStoreBridge.js", status: "modified", sha: "blob-aaa" },
      { filename: "src/views/HeroHQView.js", status: "modified", sha: "blob-bbb" },
      { filename: "src/new-feature.js", status: "added", sha: "blob-ccc" },
    ],
    mainBlobs,
  );
  assert.equal(res.supersededOrEmpty, false);
  assert.equal(res.netChangedFileCount, 2);
  assert.deepEqual(
    res.netFiles.map((f) => f.filename),
    ["src/views/HeroHQView.js", "src/new-feature.js"],
  );
}

// 3. Removed files: absent on main => landed; still present on main => not landed
{
  const mainBlobs = new Map<string, string>([["src/still-here.js", "blob-111"]]);

  const landed = evaluateNetDiffAgainstTree(
    [{ filename: "src/deleted.js", status: "removed", sha: "blob-old" }],
    mainBlobs,
  );
  assert.equal(landed.supersededOrEmpty, true);
  assert.equal(landed.netChangedFileCount, 0);

  const notLanded = evaluateNetDiffAgainstTree(
    [{ filename: "src/still-here.js", status: "removed", sha: "blob-111" }],
    mainBlobs,
  );
  assert.equal(notLanded.supersededOrEmpty, false);
  assert.equal(notLanded.netChangedFileCount, 1);
  assert.equal(notLanded.netFiles[0].filename, "src/still-here.js");
}

// 4. Renamed files: landed only when previous path absent AND new path matches blob SHA
{
  const landed = evaluateNetDiffAgainstTree(
    [
      {
        filename: "src/new-name.js",
        previous_filename: "src/old-name.js",
        status: "renamed",
        sha: "blob-renamed",
      },
    ],
    new Map([["src/new-name.js", "blob-renamed"]]),
  );
  assert.equal(landed.supersededOrEmpty, true);
  assert.equal(landed.netChangedFileCount, 0);

  // Old path still present on main => NOT landed
  const oldStillPresent = evaluateNetDiffAgainstTree(
    [
      {
        filename: "src/new-name.js",
        previous_filename: "src/old-name.js",
        status: "renamed",
        sha: "blob-renamed",
      },
    ],
    new Map([
      ["src/old-name.js", "blob-old"],
      ["src/new-name.js", "blob-renamed"],
    ]),
  );
  assert.equal(oldStillPresent.supersededOrEmpty, false);
  assert.equal(oldStillPresent.netChangedFileCount, 1);

  // New path has different SHA on main => NOT landed
  const newDiverged = evaluateNetDiffAgainstTree(
    [
      {
        filename: "src/new-name.js",
        previous_filename: "src/old-name.js",
        status: "renamed",
        sha: "blob-renamed",
      },
    ],
    new Map([["src/new-name.js", "blob-different"]]),
  );
  assert.equal(newDiverged.supersededOrEmpty, false);
  assert.equal(newDiverged.netChangedFileCount, 1);
}

// 5. Truncated tree fallback: per-file /contents/{path}?ref=main lookups, 404 absence, error fail-safe, 50-file cap
{
  const requestedPaths: string[] = [];
  const res = await resolveNetDiffAgainstMain({
    owner: "recklesswarman",
    repo: "Little-Heroes-G",
    aheadBy: 1,
    files: [
      { filename: "src/a.js", status: "modified", sha: "sha-a" },
      { filename: "src/removed.js", status: "removed", sha: "sha-old" },
      {
        filename: "src/new-b.js",
        previous_filename: "src/old-b.js",
        status: "renamed",
        sha: "sha-b",
      },
      { filename: "src/diverged.js", status: "modified", sha: "sha-branch" },
      { filename: "src/error.js", status: "modified", sha: "sha-err" },
    ],
    request: async <T>(path: string): Promise<T> => {
      requestedPaths.push(path);
      if (path === "/repos/recklesswarman/Little-Heroes-G/git/trees/main?recursive=1") {
        return { sha: "tree-sha", tree: [], truncated: true } as T;
      }
      if (path === "/repos/recklesswarman/Little-Heroes-G/contents/src/a.js?ref=main") {
        return { type: "file", sha: "sha-a" } as T;
      }
      if (path === "/repos/recklesswarman/Little-Heroes-G/contents/src/removed.js?ref=main") {
        throw new Error("GitHub API 404 on GET /contents/src/removed.js?ref=main: Not Found");
      }
      if (path === "/repos/recklesswarman/Little-Heroes-G/contents/src/old-b.js?ref=main") {
        throw new Error("GitHub API 404 on GET /contents/src/old-b.js?ref=main: Not Found");
      }
      if (path === "/repos/recklesswarman/Little-Heroes-G/contents/src/new-b.js?ref=main") {
        return { type: "file", sha: "sha-b" } as T;
      }
      if (path === "/repos/recklesswarman/Little-Heroes-G/contents/src/diverged.js?ref=main") {
        return { type: "file", sha: "sha-main-different" } as T;
      }
      if (path === "/repos/recklesswarman/Little-Heroes-G/contents/src/error.js?ref=main") {
        throw new Error("GitHub API 500 on GET /contents/src/error.js?ref=main: Internal Error");
      }
      throw new Error(`Unexpected path: ${path}`);
    },
  });

  assert.equal(res.usedTruncatedFallback, true);
  assert.equal(res.supersededOrEmpty, false);
  assert.equal(res.unverifiedFileCount, 1);
  assert.deepEqual(
    res.netFiles.map((f) => f.filename),
    ["src/diverged.js", "src/error.js"],
  );
  assert.ok(requestedPaths.includes("/repos/recklesswarman/Little-Heroes-G/contents/src/a.js?ref=main"));
}

// 6. Truncated tree fallback caps lookups at 50 files and treats overflow files as non-superseded
{
  const totalFiles = MAX_TRUNCATED_FALLBACK_FILES + 3;
  const files = Array.from({ length: totalFiles }, (_, idx) => ({
    filename: `src/file-${idx}.js`,
    status: "modified",
    sha: `sha-${idx}`,
  }));

  let contentLookups = 0;
  const res = await resolveNetDiffAgainstMain({
    owner: "recklesswarman",
    repo: "Little-Heroes-G",
    aheadBy: 2,
    files,
    request: async <T>(path: string): Promise<T> => {
      if (path.includes("/git/trees/main?recursive=1")) {
        return { sha: "tree-sha", tree: [], truncated: true } as T;
      }
      contentLookups++;
      const match = /file-(\d+)\.js/.exec(path);
      return { type: "file", sha: `sha-${match?.[1] ?? ""}` } as T;
    },
  });

  assert.equal(res.usedTruncatedFallback, true);
  assert.equal(contentLookups, MAX_TRUNCATED_FALLBACK_FILES);
  assert.equal(res.unverifiedFileCount, 3);
  assert.equal(res.netChangedFileCount, 3);
  assert.equal(res.supersededOrEmpty, false);
  assert.deepEqual(
    res.netFiles.map((f) => f.filename),
    ["src/file-50.js", "src/file-51.js", "src/file-52.js"],
  );
}

// 7. End-to-end branch_janitor tool checks with mocked fetch:
//    list_and_classify_branches, compare_branch_with_main, and open_pr_for_branch
{
  const originalFetch = globalThis.fetch;
  const originalToken = process.env.GITHUB_TOKEN;
  const originalRepo = process.env.GITHUB_REPO;

  process.env.GITHUB_TOKEN = "ghp_test_token";
  process.env.GITHUB_REPO = "recklesswarman/Little-Heroes-G";

  try {
    // 7a. list_and_classify_branches classifies squash-merged alias branch as merged_leftover
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/branches?")) {
        return jsonResponse([
          { name: "main", commit: { sha: "f4eaeb6e0040216f15feca73f20ea09ead204259" } },
          {
            name: "claude/fix-hq-furniture-double-purchase-1797887521",
            commit: { sha: "84281ebe98fcbb269cf1cb1b3fa598b48a4c2431" },
          },
          { name: "claude/alias-of-open", commit: { sha: "open-sha-700" } },
        ]);
      }
      if (url.includes("/pulls?state=open")) {
        return jsonResponse([
          {
            number: 700,
            title: "Open PR",
            draft: false,
            created_at: "2026-12-22T00:00:00Z",
            user: { login: "bot" },
            head: { ref: "claude/original-open", sha: "open-sha-700" },
            base: { ref: "main" },
            labels: [],
          },
        ]);
      }
      if (url.includes("/pulls?state=closed")) {
        return jsonResponse([
          {
            number: 632,
            merged_at: "2026-12-21T21:16:13Z",
            head: {
              ref: "claude/project-thread-xlaabt",
              sha: "84281ebe98fcbb269cf1cb1b3fa598b48a4c2431",
            },
          },
        ]);
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const listResult = unwrapToolResult(
      await listAndClassifyTool.execute(
        { includeOpenPrBranches: true },
        {} as never,
      ),
    );
    const aliasMerged = listResult.actionableBranches.find(
      (b) => b.name === "claude/fix-hq-furniture-double-purchase-1797887521",
    );
    assert.equal(aliasMerged?.category, "merged_leftover");
    assert.equal(aliasMerged?.safeToAutoDelete, true);
    assert.equal(aliasMerged?.associatedPrNumber, 632);

    const aliasOpen = listResult.actionableBranches.find((b) => b.name === "claude/alias-of-open");
    assert.equal(aliasOpen?.category, "open_pr");
    assert.equal(aliasOpen?.safeToAutoDelete, false);
    assert.equal(aliasOpen?.associatedPrNumber, 700);

    // 7b. compare_branch_with_main marks ahead_by > 0 branch with matching main blobs as supersededOrEmpty: true
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/compare/main...claude/amended-squash")) {
        return jsonResponse({
          status: "diverged",
          ahead_by: 1,
          behind_by: 3,
          total_commits: 1,
          commits: [{ sha: "amended-sha", commit: { message: "Fix HQ furniture double purchase" } }],
          files: [
            {
              filename: "src/services/ledgerStoreBridge.js",
              status: "modified",
              sha: "blob-1",
              additions: 10,
              deletions: 2,
            },
            {
              filename: "src/views/HeroHQView.js",
              status: "modified",
              sha: "blob-2",
              additions: 5,
              deletions: 1,
            },
          ],
        });
      }
      if (url.includes("/git/trees/main?recursive=1")) {
        return jsonResponse({
          sha: "main-tree",
          truncated: false,
          tree: [
            { path: "src/services/ledgerStoreBridge.js", type: "blob", sha: "blob-1" },
            { path: "src/views/HeroHQView.js", type: "blob", sha: "blob-2" },
          ],
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const cmpResult = unwrapToolResult(
      await compareBranchTool.execute(
        { branchName: "claude/amended-squash" },
        {} as never,
      ),
    );
    assert.equal(cmpResult.aheadBy, 1);
    assert.equal(cmpResult.totalFiles, 2);
    assert.equal(cmpResult.netChangedFileCount, 0);
    assert.deepEqual(cmpResult.netFiles, []);
    assert.equal(cmpResult.supersededOrEmpty, true);

    // 7c. open_pr_for_branch blocks when tip SHA matches a merged PR
    let postPrCalled = false;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (init?.method === "POST" && url.endsWith("/pulls")) {
        postPrCalled = true;
      }
      if (url.includes("/branches/claude/fix-hq-furniture-double-purchase-1797887521")) {
        return jsonResponse({
          name: "claude/fix-hq-furniture-double-purchase-1797887521",
          commit: { sha: "84281ebe98fcbb269cf1cb1b3fa598b48a4c2431" },
        });
      }
      if (url.includes("/pulls?state=open")) {
        return jsonResponse([]);
      }
      if (url.includes("/pulls?state=closed")) {
        return jsonResponse([
          {
            number: 632,
            merged_at: "2026-12-21T21:16:13Z",
            head: {
              ref: "claude/project-thread-xlaabt",
              sha: "84281ebe98fcbb269cf1cb1b3fa598b48a4c2431",
            },
          },
        ]);
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const blockedMerged = unwrapToolResult(
      await openPrTool.execute(
        {
          branchName: "claude/fix-hq-furniture-double-purchase-1797887521",
          title: "Duplicate PR",
          body: "Should be blocked",
        },
        {} as never,
      ),
    );
    assert.equal(blockedMerged.opened, false);
    assert.equal(blockedMerged.prNumber, 632);
    assert.match(blockedMerged.reason ?? "", /already merged in PR #632/);
    assert.equal(postPrCalled, false);

    // 7d. open_pr_for_branch blocks when tip SHA matches an open PR under another branch name
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (init?.method === "POST" && url.endsWith("/pulls")) {
        postPrCalled = true;
      }
      if (url.includes("/branches/claude/alias-open")) {
        return jsonResponse({
          name: "claude/alias-open",
          commit: { sha: "open-sha-701" },
        });
      }
      if (url.includes("/pulls?state=open")) {
        return jsonResponse([
          {
            number: 701,
            title: "Already open",
            draft: false,
            created_at: "2026-12-22T00:00:00Z",
            user: { login: "bot" },
            head: { ref: "claude/other-branch", sha: "open-sha-701" },
            base: { ref: "main" },
            labels: [],
          },
        ]);
      }
      if (url.includes("/pulls?state=closed")) {
        return jsonResponse([]);
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const blockedOpen = unwrapToolResult(
      await openPrTool.execute(
        {
          branchName: "claude/alias-open",
          title: "Duplicate Open PR",
          body: "Should be blocked",
        },
        {} as never,
      ),
    );
    assert.equal(blockedOpen.opened, false);
    assert.equal(blockedOpen.prNumber, 701);
    assert.match(blockedOpen.reason ?? "", /already has open PR #701/);
    assert.equal(postPrCalled, false);

    // 7e. open_pr_for_branch blocks when ahead_by > 0 but net changed files equal zero
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (init?.method === "POST" && url.endsWith("/pulls")) {
        postPrCalled = true;
      }
      if (url.includes("/branches/claude/zero-net-diff")) {
        return jsonResponse({
          name: "claude/zero-net-diff",
          commit: { sha: "amended-sha-999" },
        });
      }
      if (url.includes("/pulls?state=open") || url.includes("/pulls?state=closed")) {
        return jsonResponse([]);
      }
      if (url.includes("/compare/main...claude/zero-net-diff")) {
        return jsonResponse({
          ahead_by: 1,
          files: [
            { filename: "src/views/HeroHQView.js", status: "modified", sha: "blob-same" },
          ],
        });
      }
      if (url.includes("/git/trees/main?recursive=1")) {
        return jsonResponse({
          sha: "main-tree",
          truncated: false,
          tree: [{ path: "src/views/HeroHQView.js", type: "blob", sha: "blob-same" }],
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const blockedZeroNet = unwrapToolResult(
      await openPrTool.execute(
        {
          branchName: "claude/zero-net-diff",
          title: "Zero net diff PR",
          body: "Should be blocked",
        },
        {} as never,
      ),
    );
    assert.equal(blockedZeroNet.opened, false);
    assert.match(blockedZeroNet.reason ?? "", /0 net changed files/);
    assert.equal(postPrCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = originalToken;
    if (originalRepo === undefined) delete process.env.GITHUB_REPO;
    else process.env.GITHUB_REPO = originalRepo;
  }
}

console.log("PASS: all net-diff and branch_janitor guardrail assertions succeeded.");
