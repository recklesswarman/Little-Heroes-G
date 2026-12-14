// Every test that uses firebase-admin or @firebase/rules-unit-testing must refuse to run outside
// the Firestore emulator, so a hand-run test can never write into the live project.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRATCH = path.join(ROOT, 'scratch');
const GUARD = '_require_firestore_emulator.mjs';
// Files that load firebase-admin but replace it with an in-memory mock or a require hook.
const MOCK_ONLY = new Set(['verify_fail_closed_safety_telemetry.mjs', 'verify_subagents_auth_cooldown.mjs']);
const USES_FIREBASE = /firebase-admin\/(app|firestore)|@firebase\/rules-unit-testing|initializeTestEnvironment/;

let passed = 0;
const check = (cond, msg) => { assert.ok(cond, msg); passed++; console.log(`  ✅ ${msg}`); };

// A child environment that cannot find real credentials even if the guard were broken.
const emptyConfig = fs.mkdtempSync(path.join(os.tmpdir(), 'no-gcloud-'));
function childEnv(extra) {
  const env = { ...process.env, CLOUDSDK_CONFIG: emptyConfig, GOOGLE_APPLICATION_CREDENTIALS: path.join(emptyConfig, 'missing.json'), GCLOUD_PROJECT: 'demo-guard-test', GOOGLE_CLOUD_PROJECT: 'demo-guard-test', ...extra };
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete env[k];
  return env;
}

console.log('🧪 Firestore emulator guard');

// 1. Every Firebase-using test imports the guard as its very first import.
const files = fs.readdirSync(SCRATCH).filter((f) => /\.(mjs|js|cjs)$/.test(f) && f !== GUARD && f !== path.basename(fileURLToPath(import.meta.url)));
const guarded = [];
for (const f of files) {
  const src = fs.readFileSync(path.join(SCRATCH, f), 'utf8');
  if (!USES_FIREBASE.test(src) || MOCK_ONLY.has(f)) continue;
  const firstImport = src.split('\n').find((l) => /^import\s/.test(l)) || '';
  assert.ok(f.endsWith('.mjs'), `${f} uses Firebase but is not an ES module, so it cannot import the guard first`);
  assert.ok(firstImport.includes(`'./${GUARD}'`), `${f} uses Firebase but its first import is not './${GUARD}' (found: ${firstImport || 'no import'})`);
  guarded.push(f);
}
check(guarded.length >= 15, `all ${guarded.length} Firebase emulator tests import the guard first`);
check(guarded.includes('verify_ledger_seed.mjs') && guarded.includes('verify_household_admin_reader.mjs'), 'the two tests that wrote to the live project are guarded');

// 2. The guard itself: refuses missing or remote hosts, allows local emulators.
const runGuard = (host) => spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(new URL(`./${GUARD}`, import.meta.url).href)}); console.log('ALLOWED');`], { env: childEnv({ FIRESTORE_EMULATOR_HOST: host }), encoding: 'utf8' });
let r = runGuard(undefined);
check(r.status === 1 && /Refusing to run/.test(r.stderr) && !r.stdout.includes('ALLOWED'), 'guard stops when FIRESTORE_EMULATOR_HOST is unset');
r = runGuard('firestore.googleapis.com:443');
check(r.status === 1 && /local emulator/.test(r.stderr), 'guard stops when the host is not local');
for (const host of ['127.0.0.1:8080', 'localhost:8080', '[::1]:8080']) {
  r = runGuard(host);
  check(r.status === 0 && r.stdout.includes('ALLOWED'), `guard allows ${host}`);
}

// 3. A real ledger test exits before connecting when no emulator is set.
r = spawnSync(process.execPath, [path.join(SCRATCH, 'verify_ledger_seed.mjs')], { env: childEnv({ FIRESTORE_EMULATOR_HOST: undefined }), encoding: 'utf8', timeout: 30000 });
check(r.status === 1 && /Refusing to run verify_ledger_seed\.mjs/.test(r.stderr), 'verify_ledger_seed.mjs refuses to run without the emulator');

fs.rmSync(emptyConfig, { recursive: true, force: true });
console.log(`\nTEST RESULTS: ${passed} PASSED, 0 FAILED`);
