/**
 * Regression check: no scratch test may initialize the Firebase web SDK against the live
 * project. The web SDK ignores FIRESTORE_EMULATOR_HOST, so before this guard, tests that
 * imported src/config/firebase.js opened Firestore streams, Storage uploads, anonymous
 * sign-ins and Vertex AI calls against little-heroes-quest-8842.
 *
 * 1. Static: under Node, firebase.js wires Auth, Firestore, Storage and Functions to an
 *    unreachable local emulator (127.0.0.1:1) and keeps Firebase AI Logic off, unless
 *    LITTLE_HEROES_LIVE_FIREBASE=1; LITTLE_HEROES_OFFLINE_TESTS=1 always wins; and the switch
 *    can never be true in a browser.
 * 2. Static: run_all_tests.js passes LITTLE_HEROES_OFFLINE_TESTS=1 to every test, and the
 *    hand-run live tools refuse to run without the explicit opt-in.
 * 3. Probe: ensureAuthReady(), signInAnonymously(), the createHousehold callable and a
 *    Firestore read all fail locally, with no outbound connection.
 * 4. Runtime: representative household/sign-in tests run in child processes with all outbound
 *    network blocked and recorded (scratch/_block_network_preload.mjs, dead proxy, empty gcloud
 *    config) and no flags set. They must pass with no connection attempt (so no anonymous
 *    sign-in and no household write) and no "Firebase initialized" log.
 * 5. Canary: with the explicit live opt-in, the preload does catch the SDK's sign-in attempt,
 *    so checks 3 and 4 would fail if the guard regressed.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;
function check(cond, msg, detail) {
  if (cond) {
    console.log(`  ✅ PASS: ${msg}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${msg}${detail ? `\n     ${detail}` : ''}`);
    failed++;
  }
}

const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

// A child environment that cannot reach production even if the guard regressed.
const emptyGcloudDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lh-no-gcloud-'));
const DEAD_PROXY = 'http://127.0.0.1:1';
function blockedEnv(extra = {}) {
  const env = {
    ...process.env,
    NODE_USE_ENV_PROXY: '1',
    HTTP_PROXY: DEAD_PROXY,
    HTTPS_PROXY: DEAD_PROXY,
    http_proxy: DEAD_PROXY,
    https_proxy: DEAD_PROXY,
    grpc_proxy: DEAD_PROXY,
    NO_PROXY: 'localhost,127.0.0.1,::1',
    no_proxy: 'localhost,127.0.0.1,::1',
    CLOUDSDK_CONFIG: emptyGcloudDir,
    GOOGLE_APPLICATION_CREDENTIALS: '',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:1',
    GCLOUD_PROJECT: 'demo-test',
    GOOGLE_CLOUD_PROJECT: 'demo-test'
  };
  delete env.LITTLE_HEROES_OFFLINE_TESTS;
  delete env.LITTLE_HEROES_LIVE_FIREBASE;
  return { ...env, ...extra };
}

const PRELOAD = pathToFileURL(path.join(__dirname, '_block_network_preload.mjs')).href;
const netLogDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lh-netlog-'));
function runBlocked(args, logFile, extraEnv = {}) {
  return spawnSync(process.execPath, ['--import', PRELOAD, ...args], {
    cwd: REPO_ROOT, env: blockedEnv({ NETBLOCK_LOG: logFile, ...extraEnv }), encoding: 'utf8', timeout: 120000
  });
}
const readLog = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : []);

const NETWORK_ATTEMPT_PATTERNS = [
  /Failed to connect to proxy/i,
  /googleapis\.com/i,
  /firebaseio\.com/i,
  /identitytoolkit/i,
  /PERMISSION_DENIED/,
  /WebChannelConnection/
];
const LIVE_INIT_LOG = /Firebase initialized successfully for project: little-heroes-quest-8842/;

try {
  console.log('\n--- 1. firebase.js wires the web SDK offline under Node ---');
  const firebaseSrc = read('src/config/firebase.js');
  const fnMatch = firebaseSrc.match(/function detectNodeOfflineMode\(\) \{[\s\S]*?\n\}/);
  check(Boolean(fnMatch), 'firebase.js defines detectNodeOfflineMode()');
  check(/globalThis\.process/.test(firebaseSrc) && /versions\?\.node/.test(firebaseSrc), 'Node detection reads globalThis.process and process.versions.node');
  const firebaseCode = firebaseSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  check(!/(^|[^.\w])process\.env/m.test(firebaseCode), 'firebase.js never writes a bare process.env.X (nothing a bundler define could rewrite)');
  check(!/VITE_[A-Z_]*(OFFLINE|LIVE)/.test(firebaseSrc), 'The switch is not a VITE_ variable, so Vite never inlines it');
  // Under Node every service is pointed at an unreachable local emulator before first use.
  check(/connectAuthEmulator\(auth, `http:\/\/\$\{OFFLINE_EMULATOR_HOST\}:\$\{OFFLINE_EMULATOR_PORT\}`/.test(firebaseSrc), 'Auth is wired to the offline emulator under Node');
  check(/connectFirestoreEmulator\(db, OFFLINE_EMULATOR_HOST, OFFLINE_EMULATOR_PORT\)/.test(firebaseSrc), 'Firestore is wired to the offline emulator under Node');
  check(/connectStorageEmulator\(instance, OFFLINE_EMULATOR_HOST, OFFLINE_EMULATOR_PORT\)/.test(firebaseSrc), 'Storage is wired to the offline emulator under Node');
  check(/connectFunctionsEmulator\(instance, OFFLINE_EMULATOR_HOST, OFFLINE_EMULATOR_PORT\)/.test(firebaseSrc)
    && (firebaseSrc.match(/wireFunctionsForNode\(getFunctions\(/g) || []).length === 2, 'Every getFunctions() result (default and other regions) is wired to the offline emulator under Node');
  check(/const OFFLINE_EMULATOR_HOST = '127\.0\.0\.1';/.test(firebaseSrc) && /const OFFLINE_EMULATOR_PORT = 1;/.test(firebaseSrc), 'The offline emulator is 127.0.0.1:1 (nothing listens there)');
  const aiSrc = read('src/services/firebaseAILogicService.js');
  check(/if \(!isFirebaseAvailable \|\| !app \|\| isNodeOfflineMode\)/.test(aiSrc), 'Firebase AI Logic (no emulator exists) stays off under Node, so no Vertex AI calls');

  if (fnMatch) {
    // Evaluate the real function against fake globals to prove each branch.
    const evalWith = (fakeGlobal) => new Function('globalThis', `${fnMatch[0]}\nreturn detectNodeOfflineMode();`)(fakeGlobal);
    const node = (env) => ({ process: { versions: { node: '22.0.0' }, env } });
    check(evalWith({}) === false, 'Browser (no process): live Firebase initializes as before');
    check(evalWith({ process: { env: {} } }) === false, 'A process shim without versions.node (bundler polyfill) is not treated as Node');
    check(evalWith(node({})) === true, 'Node with no flags: offline by default');
    check(evalWith(node({ LITTLE_HEROES_LIVE_FIREBASE: '1' })) === false, 'Node with LITTLE_HEROES_LIVE_FIREBASE=1: live (explicit opt-in)');
    check(evalWith(node({ LITTLE_HEROES_OFFLINE_TESTS: '1', LITTLE_HEROES_LIVE_FIREBASE: '1' })) === true, 'LITTLE_HEROES_OFFLINE_TESTS=1 wins over the live opt-in');
  }

  const browserFn = firebaseSrc.match(/function detectTestBrowser\(win, env\) \{[\s\S]*?\n\}/);
  check(Boolean(browserFn) && /const isNodeOfflineMode = detectNodeOfflineMode\(\) \|\| isTestBrowser;/.test(firebaseSrc), 'Test browsers use the same offline wiring');
  if (browserFn) {
    const detect = new Function(`${browserFn[0]}\nreturn detectTestBrowser;`)();
    const win = (hostname, webdriver = false) => ({ location: { hostname }, navigator: { webdriver } });
    for (const host of ['localhost', '127.0.0.1', '[::1]', 'app.localhost']) check(detect(win(host), {}) === true, `Browser on ${host}: offline`);
    check(detect(win('littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app'), {}) === false, 'A family on the hosted app: live as before');
    check(detect(win('little-heroes-quest-8842.web.app'), undefined) === false, 'Other real hosts: live as before');
    check(detect(win('littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app', true), {}) === true, 'An automated browser on the hosted app: offline');
    check(detect(win('localhost'), { VITE_USE_PRODUCTION_FIREBASE: '1' }) === false, 'VITE_USE_PRODUCTION_FIREBASE=1 opts a local dev server in');
    check(detect(undefined, {}) === false, 'No window: left to the Node check');
  }

  console.log('\n--- 2. The suite runner and the live tools ---');
  const runnerSrc = read('scratch/run_all_tests.js');
  check(/LITTLE_HEROES_OFFLINE_TESTS: '1'/.test(runnerSrc) && /env: childEnv/.test(runnerSrc), 'run_all_tests.js passes LITTLE_HEROES_OFFLINE_TESTS=1 to every test');
  check(/delete childEnv\.LITTLE_HEROES_LIVE_FIREBASE/.test(runnerSrc), 'run_all_tests.js drops any LITTLE_HEROES_LIVE_FIREBASE from the shell');
  for (const tool of ['scratch/test_live_firestore.js', 'scratch/test_db_comparison.js']) {
    const firstLine = read(tool).split('\n')[0];
    check(firstLine.includes('_require_live_firebase_opt_in.mjs'), `${tool} imports the live opt-in guard first`);
    const res = runBlocked([tool], path.join(netLogDir, `${path.basename(tool)}.net`));
    check(res.status === 1 && /Refusing to run/.test(res.stderr || ''), `${tool} refuses to run without LITTLE_HEROES_LIVE_FIREBASE=1`);
  }

  console.log('\n--- 3. Sign-in, household creation and callables under Node (both flags set) ---');
  // Exercises the exact calls that created anonymous users and households in production.
  const probeLog = path.join(netLogDir, 'probe.net');
  const probe = runBlocked(['--input-type=module', '-e', `
    const within = (p) => Promise.race([Promise.resolve(p).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: e?.code || e?.message })), new Promise((r) => setTimeout(() => r({ ok: false, e: 'TIMEOUT' }), 8000))]);
    const fb = await import('./src/config/firebase.js');
    const { signInAnonymously } = await import('firebase/auth');
    const { httpsCallable } = await import('firebase/functions');
    const { doc, getDoc } = await import('firebase/firestore');
    const out = {
      offline: fb.isNodeOfflineMode,
      authEmulator: fb.auth?.emulatorConfig ? fb.auth.emulatorConfig.host + ':' + fb.auth.emulatorConfig.port : null,
      dbHost: fb.db?._settings?.host || null,
      ensureAuthReady: await within(fb.ensureAuthReady()),
      signInAnonymously: await within(signInAnonymously(fb.auth)),
      createHousehold: await within(fb.getFirebaseFunctions().then((f) => httpsCallable(f, 'createHousehold')({ householdName: 'Probe' }))),
      readHousehold: await within(getDoc(doc(fb.db, 'households', 'HERO-PROBE123')))
    };
    console.log('PROBE ' + JSON.stringify(out));
    process.exit(0);
  `], probeLog, { LITTLE_HEROES_OFFLINE_TESTS: '1', LITTLE_HEROES_LIVE_FIREBASE: '1' });
  const probeLine = (probe.stdout || '').split('\n').find((l) => l.startsWith('PROBE ')) || '';
  let p = null;
  try { p = JSON.parse(probeLine.slice(6)); } catch { /* reported below */ }
  check(Boolean(p) && p.offline === true, 'OFFLINE_TESTS=1 wins over LIVE_FIREBASE=1', `${probeLine} ${(probe.stderr || '').slice(-600)}`.trim());
  check(p?.authEmulator === '127.0.0.1:1' && p?.dbHost === '127.0.0.1:1', 'Auth and Firestore point at 127.0.0.1:1, not Google', JSON.stringify(p));
  check(p?.ensureAuthReady?.ok === true && p.ensureAuthReady.v === null, 'ensureAuthReady() resolves null: no anonymous user is created');
  check(p?.signInAnonymously?.ok === false, 'A direct signInAnonymously() fails locally', JSON.stringify(p?.signInAnonymously));
  check(p?.createHousehold?.ok === false, 'The createHousehold callable fails locally: no household is created', JSON.stringify(p?.createHousehold));
  check(p?.readHousehold?.ok === false, 'A Firestore household read never reaches a server', JSON.stringify(p?.readHousehold));
  check(readLog(probeLog).length === 0, 'None of those calls attempted an outbound connection', readLog(probeLog).slice(0, 5).join(' | '));
  check(!LIVE_INIT_LOG.test(probe.stdout || ''), 'No "Firebase initialized ... little-heroes-quest-8842" log');

  console.log('\n--- 4. Representative tests pass with all outbound network blocked ---');
  // verify_auth_wall_hardening creates/joins households and drives the sign-in wall;
  // verify_household_onboarding_validation creates households with the Nova/Leo fixtures.
  // Before the guard, both signed in anonymously against the live project.
  for (const testFile of ['scratch/verify_auth_wall_hardening.mjs', 'scratch/verify_household_onboarding_validation.mjs']) {
    const log = path.join(netLogDir, `${path.basename(testFile)}.net`);
    const res = runBlocked([testFile], log);
    const output = `${res.stdout || ''}\n${res.stderr || ''}`;
    const attempts = readLog(log);
    check(res.status === 0, `${testFile} exits 0 (no flags set, network blocked)`,
      res.error ? String(res.error.code || res.error.message) : `exit ${res.status}; tail:\n${output.slice(-1500)}`);
    check(attempts.length === 0, `${testFile} makes no outbound connection (no sign-in, no Firestore write)`, attempts.slice(0, 5).join(' | '));
    const pattern = NETWORK_ATTEMPT_PATTERNS.find((re) => re.test(output));
    check(!pattern, `${testFile} output shows no Google/Firebase connection attempt`, pattern ? `matched ${pattern}` : '');
    check(!LIVE_INIT_LOG.test(output), `${testFile} never logs "Firebase initialized ... little-heroes-quest-8842"`);
    check(/Firebase offline under Node/.test(output), `${testFile} logs that the Firebase web SDK is wired offline`);
  }

  console.log('\n--- 5. The check catches a regression (live opt-in, network still blocked) ---');
  // With the explicit live opt-in, the web SDK initializes and an anonymous sign-in is attempted.
  // The preload blocks and records it, proving section 4 would fail if the guard regressed.
  const canaryLog = path.join(netLogDir, 'canary.net');
  const canary = runBlocked(['--input-type=module', '-e',
    "const fb = await import('./src/config/firebase.js'); await Promise.race([fb.ensureAuthReady(), new Promise((r) => setTimeout(r, 8000))]); process.exit(0);"
  ], canaryLog, { LITTLE_HEROES_LIVE_FIREBASE: '1' });
  const canaryAttempts = readLog(canaryLog);
  check(LIVE_INIT_LOG.test(canary.stdout || ''), 'Canary: the live opt-in does initialize the web SDK');
  check(canaryAttempts.some((line) => /identitytoolkit\.googleapis\.com/.test(line)), 'Canary: its anonymous sign-in attempt is caught and blocked by the network preload',
    canaryAttempts.slice(0, 3).join(' | ') || 'no attempt recorded');
} finally {
  fs.rmSync(emptyGcloudDir, { recursive: true, force: true });
  fs.rmSync(netLogDir, { recursive: true, force: true });
}

console.log(`\nTEST RESULTS: ${passed} PASSED, ${failed} FAILED\n`);
process.exit(failed > 0 ? 1 : 0);
