import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const logger = require("firebase-functions/logger");
const { createReadAppVersion } = require("../lib/appUpdateAlert.js");
const release = { file: "little-heroes-4.apk", versionCode: 4, versionName: "0.1.0", sizeBytes: 10, sha256: "a".repeat(64), builtAt: "2027-01-02T03:04:05Z" };

/** Runs `read` and returns its answer with the warnings it wrote. */
async function reading(readFile) {
  const lines = [];
  const before = logger.warn;
  logger.warn = (words, entry) => lines.push(JSON.stringify([words, entry]));
  try {
    return [await createReadAppVersion(readFile)(), lines.filter((line) => line.includes("ledger_app_update_unreadable")).length];
  } finally {
    logger.warn = before;
  }
}

test("reads the version of the build that parents can download", async () => {
  const asked = [];
  assert.deepEqual(await reading(async (path) => { asked.push(path); return JSON.stringify(release); }), [4, 0]);
  assert.deepEqual(asked, ["android-releases/latest.json"]);
});

test("no build yet is quiet, and trouble is one warning and no version", async () => {
  const fail = (code) => async () => { throw Object.assign(new Error("no"), { code }); };
  assert.deepEqual(await reading(fail(404)), [null, 0]);
  assert.deepEqual(await reading(fail(403)), [null, 1]);
  assert.deepEqual(await reading(async () => "{ half a file"), [null, 1]);
  assert.deepEqual(await reading(async () => JSON.stringify({ ...release, file: "other.apk" })), [null, 1]);
});
