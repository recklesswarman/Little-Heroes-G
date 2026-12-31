const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");

// Each run is a server of its own, because the settings of the database can be chosen only once.
const run = (env) => execFileSync(process.execPath, ["-e", `
  require(${JSON.stringify(path.join(__dirname, "../lib/index.js"))});
  const { initializeApp, getApps } = require("firebase-admin/app");
  const { getFirestore, initializeFirestore } = require("firebase-admin/firestore");
  const app = getApps()[0] || initializeApp();
  getFirestore(app); // What firebase-functions does for the event of a document trigger.
  try { initializeFirestore(app, { preferRest: true }); console.log("ok"); } catch (err) { console.log(err.message); }
`], { cwd: path.join(__dirname, ".."), encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME, GCLOUD_PROJECT: "demo-test", ...env } }).trim().split("\n").pop();

test("a document trigger finds the database with our settings", () => {
  assert.equal(run({ K_SERVICE: "ledgersendalert" }), "ok");
});

test("without that, the settings are refused", () => {
  assert.match(run({}), /different options/);
});
