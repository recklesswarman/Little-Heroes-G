import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { deflateRawSync } from "node:zlib";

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

const { extractFileFromZip, fetchPrUpdateResult, parsePrUpdateResult } = await import(
  "../agent/lib/github.ts"
);

function buildZip(
  fileName: string,
  content: string,
  options: { method: 0 | 8; useDataDescriptor?: boolean } = { method: 8 },
): Buffer {
  const nameBuf = Buffer.from(fileName, "utf8");
  const uncompressed = Buffer.from(content, "utf8");
  const compressed = options.method === 8 ? deflateRawSync(uncompressed) : uncompressed;
  const flags = options.useDataDescriptor ? 0x0008 : 0x0000;

  // Local File Header
  const lfh = Buffer.alloc(30);
  lfh.writeUInt32LE(0x04034b50, 0);
  lfh.writeUInt16LE(20, 4);
  lfh.writeUInt16LE(flags, 6);
  lfh.writeUInt16LE(options.method, 8);
  lfh.writeUInt32LE(options.useDataDescriptor ? 0 : compressed.length, 18);
  lfh.writeUInt32LE(options.useDataDescriptor ? 0 : uncompressed.length, 22);
  lfh.writeUInt16LE(nameBuf.length, 26);
  lfh.writeUInt16LE(0, 28);

  // Optional Data Descriptor (matches streaming uploads from actions/upload-artifact)
  const dd = options.useDataDescriptor ? Buffer.alloc(16) : Buffer.alloc(0);
  if (options.useDataDescriptor) {
    dd.writeUInt32LE(0x08074b50, 0);
    dd.writeUInt32LE(0, 4);
    dd.writeUInt32LE(compressed.length, 8);
    dd.writeUInt32LE(uncompressed.length, 12);
  }

  const cdOffset = lfh.length + nameBuf.length + compressed.length + dd.length;

  // Central Directory Header
  const cdh = Buffer.alloc(46);
  cdh.writeUInt32LE(0x02014b50, 0);
  cdh.writeUInt16LE(20, 4);
  cdh.writeUInt16LE(20, 6);
  cdh.writeUInt16LE(flags, 8);
  cdh.writeUInt16LE(options.method, 10);
  cdh.writeUInt32LE(compressed.length, 20);
  cdh.writeUInt32LE(uncompressed.length, 24);
  cdh.writeUInt16LE(nameBuf.length, 28);
  cdh.writeUInt16LE(0, 30);
  cdh.writeUInt16LE(0, 32);
  cdh.writeUInt32LE(0, 42); // localHeaderOffset

  const cdSize = cdh.length + nameBuf.length;

  // End of Central Directory Record
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  return Buffer.concat([lfh, nameBuf, compressed, dd, cdh, nameBuf, eocd]);
}

// 1. parsePrUpdateResult handles workflow_permission_denied
{
  const raw = JSON.stringify({
    status: "workflow_permission_denied",
    mode: "merge",
    head_sha: "abc1234",
    pushed: false,
    message:
      "remote: refusing to allow a GitHub App to create or update workflow '.github/workflows/ci.yml' without 'workflows' permission",
  });
  const parsed = parsePrUpdateResult(raw);
  assert.deepEqual(parsed, {
    status: "workflow_permission_denied",
    mode: "merge",
    head_sha: "abc1234",
    pushed: false,
    message:
      "remote: refusing to allow a GitHub App to create or update workflow '.github/workflows/ci.yml' without 'workflows' permission",
  });
}

// 2. parsePrUpdateResult handles push_failed
{
  const raw = JSON.stringify({
    status: "push_failed",
    mode: "rebase",
    head_sha: "def5678",
    pushed: false,
    message: "error: failed to push some refs (stale info)",
  });
  const parsed = parsePrUpdateResult(raw);
  assert.deepEqual(parsed, {
    status: "push_failed",
    mode: "rebase",
    head_sha: "def5678",
    pushed: false,
    message: "error: failed to push some refs (stale info)",
  });
}

// 2b. parsePrUpdateResult handles ci_already_exists
{
  const raw = JSON.stringify({
    status: "ci_already_exists",
    mode: "ci_only",
    head_sha: "84281ebe98fcbb269cf1cb1b3fa598b48a4c2431",
    pushed: false,
    message: "CI run 51082966120 already exists for 84281ebe98fcbb269cf1cb1b3fa598b48a4c2431",
  });
  const parsed = parsePrUpdateResult(raw);
  assert.deepEqual(parsed, {
    status: "ci_already_exists",
    mode: "ci_only",
    head_sha: "84281ebe98fcbb269cf1cb1b3fa598b48a4c2431",
    pushed: false,
    message: "CI run 51082966120 already exists for 84281ebe98fcbb269cf1cb1b3fa598b48a4c2431",
  });
}

// 3. parsePrUpdateResult handles updated, conflict, and rejects malformed inputs
{
  const conflict = parsePrUpdateResult(
    JSON.stringify({
      status: "conflict",
      mode: "rebase",
      head_sha: "1112223",
      pushed: false,
      conflicts: ["src/app.js", "package.json"],
    }),
  );
  assert.equal(conflict?.status, "conflict");
  assert.deepEqual(conflict?.conflicts, ["src/app.js", "package.json"]);

  assert.equal(parsePrUpdateResult("not-json"), null);
  assert.equal(parsePrUpdateResult("{}"), null);
  assert.equal(parsePrUpdateResult(JSON.stringify({ status: "   " })), null);
  assert.equal(parsePrUpdateResult("[]"), null);
}

// 4. extractFileFromZip handles stored, deflated, and data-descriptor ZIP archives
{
  const payload = JSON.stringify({
    status: "workflow_permission_denied",
    pushed: false,
    message: "without 'workflows' permission",
  });

  const storedZip = buildZip("result.json", payload, { method: 0 });
  assert.equal(extractFileFromZip(storedZip, "result.json"), payload);

  const deflatedZip = buildZip("result.json", payload, { method: 8 });
  assert.equal(extractFileFromZip(deflatedZip, "result.json"), payload);

  const streamingZip = buildZip("result.json", payload, { method: 8, useDataDescriptor: true });
  assert.equal(extractFileFromZip(streamingZip, "result.json"), payload);

  assert.equal(extractFileFromZip(deflatedZip, "missing.json"), null);
  assert.equal(extractFileFromZip(Buffer.from("not a zip"), "result.json"), null);
}

// 5. fetchPrUpdateResult downloads redirected artifact without leaking Authorization and parses payloads
{
  const originalFetch = globalThis.fetch;
  const originalToken = process.env.GITHUB_TOKEN;
  const originalRepo = process.env.GITHUB_REPO;

  process.env.GITHUB_TOKEN = "ghp_test_token_value";
  process.env.GITHUB_REPO = "recklesswarman/Little-Heroes-G";

  try {
    // 5a. workflow_permission_denied via 302 redirect
    const deniedPayload = JSON.stringify({
      status: "workflow_permission_denied",
      mode: "merge",
      head_sha: "aaa1111",
      pushed: false,
      message:
        "refusing to allow a GitHub App to create or update workflow '.github/workflows/ci.yml' without 'workflows' permission",
    });
    const deniedZip = buildZip("result.json", deniedPayload, { method: 8, useDataDescriptor: true });

    let blobSawAuth = false;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/actions/runs/50713602214/artifacts?per_page=30")) {
        return new Response(
          JSON.stringify({
            artifacts: [
              {
                id: 999,
                name: "pr-agent-update-551",
                expired: false,
                created_at: "2026-12-21T00:00:00Z",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/actions/artifacts/999/zip")) {
        return new Response(null, {
          status: 302,
          headers: { location: "https://pipelines.actions.githubusercontent.com/blob/result.zip" },
        });
      }
      if (url === "https://pipelines.actions.githubusercontent.com/blob/result.zip") {
        const headers = new Headers(init?.headers);
        blobSawAuth = headers.has("authorization");
        return new Response(deniedZip, { status: 200 });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    }) as typeof fetch;

    const deniedResult = await fetchPrUpdateResult(50713602214, 551);
    assert.equal(blobSawAuth, false, "Authorization header must not be forwarded to blob redirect URL");
    assert.equal(deniedResult?.status, "workflow_permission_denied");
    assert.match(deniedResult?.message ?? "", /without 'workflows' permission/);

    // 5b. push_failed payload
    const failedPayload = JSON.stringify({
      status: "push_failed",
      mode: "patch",
      head_sha: "bbb2222",
      pushed: false,
      message: "! [rejected] HEAD -> refs/heads/fix (stale info)",
    });
    const failedZip = buildZip("result.json", failedPayload, { method: 8 });

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/actions/runs/50713602215/artifacts?per_page=30")) {
        return new Response(
          JSON.stringify({
            artifacts: [
              {
                id: 1000,
                name: "pr-agent-update-552",
                expired: false,
                created_at: "2026-12-21T00:01:00Z",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/actions/artifacts/1000/zip")) {
        return new Response(failedZip, { status: 200 });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    }) as typeof fetch;

    const failedResult = await fetchPrUpdateResult(50713602215, 552);
    assert.equal(failedResult?.status, "push_failed");
    assert.equal(failedResult?.pushed, false);
    assert.match(failedResult?.message ?? "", /stale info/);

    // 5c. ci_already_exists payload with existing CI run ID
    const ciExistsPayload = JSON.stringify({
      status: "ci_already_exists",
      mode: "ci_only",
      head_sha: "84281ebe98fcbb269cf1cb1b3fa598b48a4c2431",
      pushed: false,
      message: "CI run 51082966120 already exists for 84281ebe98fcbb269cf1cb1b3fa598b48a4c2431",
    });
    const ciExistsZip = buildZip("result.json", ciExistsPayload, { method: 8, useDataDescriptor: true });

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/actions/runs/51086025621/artifacts?per_page=30")) {
        return new Response(
          JSON.stringify({
            artifacts: [
              {
                id: 1001,
                name: "pr-agent-update-633",
                expired: false,
                created_at: "2026-12-22T14:44:35Z",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/actions/artifacts/1001/zip")) {
        return new Response(ciExistsZip, { status: 200 });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    }) as typeof fetch;

    const ciExistsResult = await fetchPrUpdateResult(51086025621, 633);
    assert.equal(ciExistsResult?.status, "ci_already_exists");
    assert.equal(ciExistsResult?.mode, "ci_only");
    assert.equal(ciExistsResult?.pushed, false);
    assert.match(ciExistsResult?.message ?? "", /51082966120/);

    // 5d. Missing artifact returns null gracefully
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ artifacts: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch;

    const missingResult = await fetchPrUpdateResult(50713602216, 553);
    assert.equal(missingResult, null);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = originalToken;
    if (originalRepo === undefined) delete process.env.GITHUB_REPO;
    else process.env.GITHUB_REPO = originalRepo;
  }
}

console.log("PASS: all update_pr_branch artifact and error-handling assertions succeeded.");
