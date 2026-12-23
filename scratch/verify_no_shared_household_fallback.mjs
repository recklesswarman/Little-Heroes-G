// Regression: no device may ever be assigned, join, sync to or link to a shared
// default household. HERO-8842 used to be a hard-coded fallback for any device
// without a household code, so unrelated families ended up in one household.
//
// Covers:
//   1. Static: no src/, server or Functions code falls back to a literal household code,
//      and the retired code only appears in its two constant definitions.
//   2. Helpers: a stored HERO-8842 is "no household"; new codes are never retired.
//   3. Boot/auth paths with no stored code, and with a stored HERO-8842: no code is
//      assigned, and no join, persistent-link write, ledger call or cloud sync happens.
//      Local heroes/progress are kept.
//   4. Every client entry point (join by code, startSync, ledger join, persistent link)
//      refuses HERO-8842.
//   5. The ledger Function refuses NEW members/invites/creation for HERO-8842 while
//      existing members and other households keep working (unit level, in-memory
//      Firestore; falls back to a static check when functions-ledger/lib isn't built).
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RETIRED = 'HERO-8842';
let passed = 0;
function pass(msg) {
  passed += 1;
  console.log(`  ✅ ${msg}`);
}

console.log('\n🧪 Verifying no shared household fallback...\n');

// ---------------------------------------------------------------------------
// 1. Static scan
// ---------------------------------------------------------------------------
const SCAN_ROOTS = ['src', 'server', 'shared', 'functions/src', 'functions-ledger/src'];
const SCAN_FILES = ['server.js'];
const CODE_EXT = /\.(?:m?js|cjs|ts)$/;
// The only places allowed to spell the retired code: the constant lists.
const RETIRED_CODE_HOMES = new Set([
  'src/utils/householdHeuristics.js',
  'functions/src/voiceApi.ts',
  'functions-ledger/src/auth.ts'
]);

function walk(dir, out) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'lib' || name === 'dist') continue;
    const full = path.join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (CODE_EXT.test(name)) out.push(full);
  }
  return out;
}

const files = [];
for (const r of SCAN_ROOTS) walk(path.join(ROOT, r), files);
for (const f of SCAN_FILES) if (existsSync(path.join(ROOT, f))) files.push(path.join(ROOT, f));
assert.ok(files.length > 50, `expected to scan the app sources, found ${files.length} files`);

// A household code literal used as a fallback / default / assignment.
const LITERAL_CODE = String.raw`(['"\x60])HERO-[A-Z0-9]{4,}\1`;
const FALLBACK_PATTERNS = [
  { name: '|| / ?? fallback to a literal code', re: new RegExp(String.raw`(?:\|\||\?\?)\s*` + LITERAL_CODE) },
  { name: 'ternary fallback to a literal code', re: new RegExp(String.raw`:\s*` + LITERAL_CODE + String.raw`\s*[;,)]`) },
  { name: 'literal code assigned to syncCode/householdCode', re: new RegExp(String.raw`(?:syncCode|householdCode|targetCode|resolvedCode|activeCode)\s*[:=]\s*` + LITERAL_CODE) },
  { name: 'retired code assembled from parts', re: /['"`]HERO-?['"`]\s*\+\s*['"`]?8842|8842['"`]?\s*\]\s*\.join|\$\{[^}]*\}8842|HERO-\$\{\s*['"`]?8842/ }
];

const violations = [];
for (const file of files) {
  const rel = path.relative(ROOT, file).split(path.sep).join('/');
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((line, i) => {
    const where = `${rel}:${i + 1}`;
    if (line.includes(RETIRED) && !RETIRED_CODE_HOMES.has(rel)) {
      violations.push(`${where} mentions ${RETIRED}: ${line.trim()}`);
    }
    // "8842" outside the Firebase project id (little-heroes-quest-8842) is suspicious.
    const stripped = line.replace(/quest-8842/g, '');
    if (/8842/.test(stripped) && !RETIRED_CODE_HOMES.has(rel)) {
      violations.push(`${where} mentions 8842 outside the project id: ${line.trim()}`);
    }
    for (const p of FALLBACK_PATTERNS) {
      if (p.re.test(line)) violations.push(`${where} ${p.name}: ${line.trim()}`);
    }
  });
}
assert.deepEqual(violations, [], `Shared household fallback found:\n${violations.join('\n')}`);
pass(`No literal household-code fallback in ${files.length} src/server/Functions files`);

for (const home of RETIRED_CODE_HOMES) {
  const src = readFileSync(path.join(ROOT, home), 'utf8');
  assert.match(src, /RETIRED_SHARED_HOUSEHOLD_CODES/, `${home} defines RETIRED_SHARED_HOUSEHOLD_CODES`);
}
pass('Retired code only appears in the RETIRED_SHARED_HOUSEHOLD_CODES lists (app + ledger)');

// ---------------------------------------------------------------------------
// Browser-ish globals so the store and services load under Node
// ---------------------------------------------------------------------------
class LocalStorageMock {
  constructor() { this.store = {}; }
  getItem(k) { return Object.prototype.hasOwnProperty.call(this.store, k) ? this.store[k] : null; }
  setItem(k, v) { this.store[k] = String(v); }
  removeItem(k) { delete this.store[k]; }
  clear() { this.store = {}; }
}
globalThis.localStorage = new LocalStorageMock();
const windowListeners = {};
globalThis.window = {
  location: { hostname: 'localhost', origin: 'http://localhost:3000', pathname: '/', search: '' },
  addEventListener: (type, fn) => { (windowListeners[type] ||= []).push(fn); },
  removeEventListener: (type, fn) => { windowListeners[type] = (windowListeners[type] || []).filter((f) => f !== fn); },
  dispatchEvent: (event) => {
    const type = typeof event === 'string' ? event : event?.type;
    (windowListeners[type] || []).forEach((fn) => fn(event));
  },
  matchMedia: () => ({ matches: false }),
  speechSynthesis: { cancel: () => {}, speak: () => {}, getVoices: () => [] }
};
globalThis.document = {
  getElementById: () => null,
  querySelector: () => null,
  addEventListener: () => {},
  removeEventListener: () => {},
  visibilityState: 'visible'
};

const heuristics = await import('../src/utils/householdHeuristics.js');
const { store, STORAGE_KEY } = await import('../src/state/store.js');
const { firebaseAuth } = await import('../src/services/firebaseAuthService.js');
const { persistentLink } = await import('../src/services/persistentLinkService.js');
const { firestoreSync, markQuotaExhaustedGlobal } = await import('../src/services/firestoreSyncService.js');
const { ledgerClient } = await import('../src/services/ledgerClient.js');
const { renderLandingAuthModal } = await import('../src/components/LandingAuthModal.js');
const { renderHouseholdLinkModal, initHouseholdModal } = await import('../src/components/HouseholdLinkModal.js');

// ---------------------------------------------------------------------------
// 2. Helpers
// ---------------------------------------------------------------------------
assert.deepEqual([...heuristics.RETIRED_SHARED_HOUSEHOLD_CODES], [RETIRED]);
for (const v of [RETIRED, ' hero-8842 ', 'HERO- 8842', '', null, undefined, 'AB', 'HERO/8842']) {
  assert.equal(heuristics.usableHouseholdCode(v), '', `usableHouseholdCode(${JSON.stringify(v)}) is no household`);
}
assert.equal(heuristics.isRetiredSharedHouseholdCode('hero-8842'), true);
assert.equal(heuristics.usableHouseholdCode(' hero-4321 '), 'HERO-4321', 'other legacy codes still work');
assert.equal(heuristics.usableHouseholdCode('HERO-8K4M9P2X'), 'HERO-8K4M9P2X');
for (let i = 0; i < 200; i++) {
  const code = heuristics.generateHouseholdCode();
  assert.match(code, /^HERO-[A-HJ-NP-Z2-9]{8}$/);
  assert.equal(heuristics.isRetiredSharedHouseholdCode(code), false);
}
assert.equal(
  heuristics.isExistingActiveHousehold({ isHouseholdConfigured: true, household: { syncCode: RETIRED }, heroes: [{ id: 'hero_1', name: 'Little Hero' }] }),
  false,
  'a stored retired code (plus a bare isHouseholdConfigured flag) is not a household'
);
pass('Helpers treat HERO-8842 as no household and never generate it');

// ---------------------------------------------------------------------------
// Instrument every way a device could reach a household
// ---------------------------------------------------------------------------
markQuotaExhaustedGlobal(24 * 60 * 60 * 1000); // keep the real cloud paths offline
const calls = { join: [], startSync: [], linkWrite: [], ledger: [], lookup: [] };
const realJoinHousehold = firestoreSync.joinHousehold.bind(firestoreSync);
const realStartSync = firestoreSync.startSync.bind(firestoreSync);
firestoreSync.joinHousehold = async (code, opts) => { calls.join.push(code); return { success: false, code: 'TEST_BLOCKED' }; };
firestoreSync.startSync = (code, cb) => { calls.startSync.push(code); if (cb) cb(null); };
firestoreSync.pushStateToCloud = () => {};
persistentLink.syncPersistentLinkToCloud = async (session) => { calls.linkWrite.push(session?.householdCode); };
ledgerClient.setCallableForTest(async (payload) => { calls.ledger.push(payload); return { joined: true }; });

let cloudLinkCode = null;
persistentLink.lookupHouseholdForUser = async (key) => {
  calls.lookup.push(key);
  return cloudLinkCode ? { householdCode: cloudLinkCode, data: { householdCode: cloudLinkCode } } : null;
};

function resetCalls() {
  for (const k of Object.keys(calls)) calls[k].length = 0;
}
function assertNoHouseholdReached(label) {
  const startedWithCode = calls.startSync.filter((c) => String(c || '').trim());
  assert.deepEqual(calls.join, [], `${label}: no joinHousehold`);
  assert.deepEqual(startedWithCode, [], `${label}: no cloud sync started`);
  assert.deepEqual(calls.linkWrite, [], `${label}: no persistent link written`);
  assert.deepEqual(calls.ledger, [], `${label}: no ledger call (joinHousehold etc.)`);
  const st = store.getState();
  assert.equal(st.household.syncCode, '', `${label}: no household code assigned`);
  const linkRaw = localStorage.getItem('stitch_persistent_link_session');
  assert.ok(!linkRaw || !linkRaw.includes(RETIRED), `${label}: no persistent link to ${RETIRED}`);
}
function freshDevice(saved) {
  localStorage.clear();
  persistentLink.clearSession();
  if (saved) localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
  store.loadState();
  resetCalls();
}
const GOOGLE_PARENT = { uid: 'google_parent_1', email: 'parent@example.com', displayName: 'Parent', isAnonymous: false };
const ANON = { uid: 'anon_1', email: null, displayName: null, isAnonymous: true };

// ---------------------------------------------------------------------------
// 3a. Brand-new device, no stored code
// ---------------------------------------------------------------------------
freshDevice(null);
let state = store.getState();
assert.equal(state.householdSetupStep, 'auth');
assert.equal(state.isHouseholdConfigured, false);
assertNoHouseholdReached('fresh boot');
await firebaseAuth.handleAuthUser(null);
assert.equal(store.getState().householdSetupStep, 'auth');
assertNoHouseholdReached('fresh device, no auth session');
await firebaseAuth.handleAuthUser(ANON);
assert.equal(store.getState().householdSetupStep, 'auth');
assertNoHouseholdReached('fresh device, anonymous session');
cloudLinkCode = null;
await firebaseAuth.handleAuthUser(GOOGLE_PARENT);
state = store.getState();
assert.equal(state.householdSetupStep, 'choice', 'new parent is sent to create-or-join');
assert.equal(state.isHouseholdConfigured, false);
assertNoHouseholdReached('fresh device, new Google parent');
pass('Fresh device: auth wall / create-or-join choice; nothing joined, linked or synced');

// ---------------------------------------------------------------------------
// 3b. Stored HERO-8842 and nothing else of value -> treated as a fresh device
// ---------------------------------------------------------------------------
freshDevice({ isHouseholdConfigured: true, isAuthenticated: true, householdSetupStep: 'ready', household: { syncCode: RETIRED, name: 'The Hero Family' } });
state = store.getState();
assert.equal(state.householdSetupStep, 'auth', 'stored HERO-8842 alone is not a household');
assert.equal(state.isHouseholdConfigured, false);
assertNoHouseholdReached('stored HERO-8842 boot');
await firebaseAuth.handleAuthUser(ANON);
assert.equal(store.getState().householdSetupStep, 'auth');
assertNoHouseholdReached('stored HERO-8842, anonymous session');
const wallHtml = renderLandingAuthModal();
assert.ok(!wallHtml.includes(RETIRED), 'auth wall never shows the retired code');
pass('Stored HERO-8842 with no local progress: back to the auth wall, nothing joined or linked');

// ---------------------------------------------------------------------------
// 3c. Stored HERO-8842 plus real local progress -> local-only, progress kept
// ---------------------------------------------------------------------------
const PROGRESS_DEVICE = {
  isHouseholdConfigured: true,
  isAuthenticated: true,
  householdSetupStep: 'ready',
  household: { syncCode: RETIRED, name: 'The Rivera Family' },
  heroes: [{ id: 'hero_1', name: 'Maya', points: 120, coins: 350, level: 3 }],
  selectedHero: { id: 'hero_1', name: 'Maya', points: 120, coins: 350, level: 3 },
  taskCompletionLogs: [{ id: 't1', heroId: 'hero_1', taskId: 'brush_teeth_am' }]
};
freshDevice(PROGRESS_DEVICE);
// An old persistent-link session pointing at the retired code is ignored and dropped.
localStorage.setItem('stitch_persistent_link_session', JSON.stringify({ householdCode: RETIRED, status: 'linked', expiresAt: Date.now() + 86400000, refreshToken: 'tok' }));
assert.equal(persistentLink.loadLocalSession(), null, 'retired-code link session is not loaded');
assert.equal(localStorage.getItem('stitch_persistent_link_session'), null, 'retired-code link session metadata removed');
store.loadState();
state = store.getState();
assert.equal(state.householdSetupStep, 'ready', 'kids keep playing');
assert.equal(state.isHouseholdConfigured, true);
assert.equal(state.heroes[0].name, 'Maya', 'hero kept');
assert.equal(Number(state.heroes[0].coins), 350, 'coins kept');
assert.equal(state.taskCompletionLogs.length, 1, 'history kept');
assertNoHouseholdReached('stored HERO-8842 + progress boot');

await firebaseAuth.handleAuthUser(null);
assert.equal(store.getState().householdSetupStep, 'ready');
assertNoHouseholdReached('stored HERO-8842 + progress, no auth session');
await firebaseAuth.handleAuthUser(ANON);
assert.equal(store.getState().householdSetupStep, 'ready');
assertNoHouseholdReached('stored HERO-8842 + progress, anonymous session');

// A parent whose cloud link (user_households) still points at the retired code.
cloudLinkCode = RETIRED;
await firebaseAuth.handleAuthUser(GOOGLE_PARENT);
cloudLinkCode = null;
state = store.getState();
assert.ok(calls.lookup.length > 0, 'cloud link lookup ran');
assert.equal(state.householdSetupStep, 'ready', 'parent keeps the local heroes');
assert.equal(state.heroes[0].name, 'Maya');
assertNoHouseholdReached('stored HERO-8842 + progress, Google parent with HERO-8842 cloud link');

const resumeHtml = renderLandingAuthModal();
assert.ok(!resumeHtml.includes(RETIRED), 'resume button never shows the retired code');
initHouseholdModal();
store.unlockParentSession();
window.dispatchEvent({ type: 'open-household-modal' });
const linkHtml = renderHouseholdLinkModal();
assert.ok(!linkHtml.includes(RETIRED), 'Household Link never shows the retired code');
assert.match(linkHtml, /Not linked yet/, 'Household Link says the device is not linked');
assert.match(linkHtml, /household-create-fresh-btn/, 'create is offered');
assert.match(linkHtml, /household-join-input/, 'join by code is offered');
pass('Stored HERO-8842 with progress: local-only, heroes kept, cloud HERO-8842 link ignored');

// Creating a household from there gives a fresh unique code and keeps the heroes.
const syncSvcStarts = [];
const prevSyncService = store.syncService;
store.setSyncService({ startSync: (c) => syncSvcStarts.push(c), pushStateToCloud: () => {} });
const createRes = await store.createNewHousehold('The Rivera Family');
const newCode = createRes?.syncCode;
store.setSyncService(prevSyncService);
assert.equal(createRes?.success, true);
assert.match(newCode, /^HERO-[A-HJ-NP-Z2-9]{8}$/);
assert.notEqual(newCode, RETIRED);
assert.deepEqual(syncSvcStarts, [newCode], 'sync starts only for the new household');
assert.equal(store.getState().household.syncCode, newCode);
assert.equal(store.getState().heroes[0].name, 'Maya', 'heroes move into the new household');
pass('Create from a local-only device: fresh unique code, local heroes carried over');

// ---------------------------------------------------------------------------
// 4. Every client entry point refuses the retired code
// ---------------------------------------------------------------------------
resetCalls();
const joinRes = await realJoinHousehold(' hero-8842 ');
assert.equal(joinRes.success, false);
assert.equal(joinRes.code, 'RETIRED_CODE');

store.setSyncService({ joinHousehold: async (c) => { calls.join.push(c); return { success: true }; }, getDeviceId: () => 'dev', getDeviceName: () => 'Dev' });
const storeJoin = await store.joinExistingHousehold('hero-8842');
store.setSyncService(prevSyncService);
assert.equal(storeJoin.success, false);
assert.equal(storeJoin.code, 'RETIRED_CODE');
assert.ok(!/HERO-8842 or|e\.g\. HERO-8842/.test(String(storeJoin.error)), 'no example suggests the retired code');
const invalidJoin = await store.joinExistingHousehold('x');
assert.ok(!String(invalidJoin.error).includes(RETIRED), 'validation example does not suggest the retired code');

assert.equal(await ledgerClient.joinHouseholdOnStart(RETIRED, 'dev', 'Dev'), null);
const prevCurrent = firestoreSync.currentCode;
realStartSync(RETIRED);
assert.equal(firestoreSync.currentCode, prevCurrent, 'startSync ignores the retired code');
assert.equal(await persistentLink.establishPersistentLink({ userId: 'u1', email: 'p@example.com', householdCode: RETIRED }), null);
assert.equal(await persistentLink.isSessionCurrent({ userId: 'u1', householdCode: RETIRED }), false);
assert.deepEqual(calls.join, [], 'store join never reached the sync service');
assert.deepEqual(calls.ledger, [], 'no ledger call for the retired code');
assert.deepEqual(calls.linkWrite, [], 'no link written for the retired code');
pass('Join by code, startSync, ledger join and persistent link all refuse HERO-8842');

// A normal household code still joins (guards are specific to the retired code).
store.setSyncService({ joinHousehold: async (c) => { calls.join.push(c); return { success: true }; }, getDeviceId: () => 'dev', getDeviceName: () => 'Dev', pushStateToCloud: () => {} });
const okJoin = await store.joinExistingHousehold('hero-4321');
store.setSyncService(prevSyncService);
assert.equal(okJoin.success, true);
assert.deepEqual(calls.join, ['HERO-4321']);
await new Promise((r) => setTimeout(r, 0));
assert.ok(calls.ledger.some((c) => c.action === 'joinHousehold' && c.code === 'HERO-4321'), 'ledger membership join still runs for real codes');
ledgerClient._resetForTest();
pass('Join by code still works for other (legacy and new) codes');

// ---------------------------------------------------------------------------
// 5. Ledger Function guard
// ---------------------------------------------------------------------------
const ledgerLib = path.join(ROOT, 'functions-ledger', 'lib', 'handler.js');
if (existsSync(ledgerLib)) {
  const ledgerRequire = createRequire(path.join(ROOT, 'functions-ledger', 'package.json'));
  const { dispatchLedgerAction } = ledgerRequire('./lib/handler.js');
  const auth = ledgerRequire('./lib/auth.js');
  assert.equal(auth.isRetiredSharedHouseholdCode('hero-8842'), true);
  assert.deepEqual([...auth.RETIRED_SHARED_HOUSEHOLD_CODES], [...heuristics.RETIRED_SHARED_HOUSEHOLD_CODES], 'app and ledger lists match');

  const db = createMockFirestore();
  const NOW = Date.parse('2026-12-14T12:00:00.000Z');
  await db.doc(`households/${RETIRED}`).set({ syncCode: RETIRED, parentUids: ['uid_old_parent'], parentEmails: ['old@example.com'], revokedDeviceIds: [] });
  await db.doc(`households/${RETIRED}/members/uid_old_device`).set({ uid: 'uid_old_device', role: 'device', deviceId: 'dev_old' });
  await db.doc('households/HERO-4321').set({ syncCode: 'HERO-4321', parentUids: ['uid_new_parent'], revokedDeviceIds: [] });

  const newDevice = { uid: 'uid_new_device', signInProvider: 'anonymous' };
  const newParent = { uid: 'uid_new_parent', email: 'old@example.com', emailVerified: true, signInProvider: 'google.com' };
  const expectCode = async (promise, code, label) => {
    let err = null;
    try { await promise; } catch (e) { err = e; }
    assert.ok(err, `${label} must be refused`);
    assert.equal(err.code, code, `${label}: ${err && err.message}`);
  };

  await expectCode(dispatchLedgerAction(db, newDevice, { action: 'joinHousehold', code: RETIRED, args: { deviceId: 'dev_new' } }, { nowMs: NOW }), 'failed-precondition', 'new device join');
  await expectCode(dispatchLedgerAction(db, newParent, { action: 'joinHousehold', code: 'hero-8842', args: { deviceId: 'dev_p' } }, { nowMs: NOW }), 'failed-precondition', 'new parent join (email match)');
  assert.equal((await db.doc(`households/${RETIRED}/members/uid_new_device`).get()).exists, false, 'no member doc created');
  assert.equal((await db.doc(`households/${RETIRED}/members/uid_new_parent`).get()).exists, false, 'no parent member doc created');
  assert.deepEqual((await db.doc(`households/${RETIRED}`).get()).data().parentUids, ['uid_old_parent'], 'parentUids unchanged');
  assert.equal((await db.doc('user_households/email_old_example_com').get()).exists, false, 'no email link written');

  const oldDevice = { uid: 'uid_old_device', signInProvider: 'anonymous' };
  const rejoin = await dispatchLedgerAction(db, oldDevice, { action: 'joinHousehold', code: RETIRED, args: { deviceId: 'dev_old' } }, { nowMs: NOW });
  assert.equal(rejoin.alreadyMember, true, 'existing member docs stay usable');

  await expectCode(dispatchLedgerAction(db, newParent, { action: 'addParent', code: RETIRED, args: { email: 'someone@example.com' } }, { nowMs: NOW }), 'failed-precondition', 'invite into retired household');
  await expectCode(dispatchLedgerAction(db, newParent, { action: 'createInviteToken', code: RETIRED, args: {} }, { nowMs: NOW }), 'failed-precondition', 'invite token for retired household');
  await db.doc(`households/${RETIRED}`).delete();
  await expectCode(dispatchLedgerAction(db, newParent, { action: 'createHousehold', code: RETIRED, args: { name: 'X' } }, { nowMs: NOW }), 'invalid-argument', 'createHousehold with the retired code');
  assert.equal((await db.doc(`households/${RETIRED}`).get()).exists, false, 'retired household not recreated');

  const { inviteToken } = await dispatchLedgerAction(db, newParent, { action: 'createInviteToken', code: 'HERO-4321', args: {} }, { nowMs: NOW });
  const okLedgerJoin = await dispatchLedgerAction(db, newDevice, { action: 'joinHousehold', code: 'HERO-4321', args: { deviceId: 'dev_new', inviteToken } }, { nowMs: NOW });
  assert.equal(okLedgerJoin.joined, true, 'other households still accept new members');
  const created = await dispatchLedgerAction(db, newParent, { action: 'createHousehold', code: 'HERO-ABCD2345', args: { name: 'Fresh' } }, { nowMs: NOW });
  assert.equal(created.created, true, 'creating a fresh household still works');
  pass('Ledger refuses new members, invites and creation for HERO-8842; existing members and other households unaffected');
} else {
  const authSrc = readFileSync(path.join(ROOT, 'functions-ledger/src/auth.ts'), 'utf8');
  const handlerSrc = readFileSync(path.join(ROOT, 'functions-ledger/src/handler.ts'), 'utf8');
  assert.match(authSrc, /RETIRED_SHARED_HOUSEHOLD_CODES[^\n]*new Set\(\["HERO-8842"\]\)/);
  assert.match(authSrc, /!existing\.exists && isRetiredSharedHouseholdCode\(code\)/, 'joinHousehold refuses new members');
  assert.match(authSrc, /export async function handleAddParent[\s\S]{0,400}isRetiredSharedHouseholdCode\(code\)/, 'addParent refuses');
  assert.match(handlerSrc, /action === "createHousehold"\) \{[\s\S]{0,300}isRetiredSharedHouseholdCode\(code\)/, 'createHousehold refuses');
  console.log('  ℹ️ functions-ledger/lib not built: checked the ledger guard statically (functions-ledger npm test runs it for real)');
  pass('Ledger guard present for joinHousehold, addParent and createHousehold (static)');
}

console.log(`\n🎉 No shared household fallback: ${passed} checks passed\n`);
process.exit(0);

// Minimal in-memory Firestore (docs, subcollections, transactions) for the ledger handler.
function createMockFirestore() {
  const docs = new Map();
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  function docRef(p) {
    return {
      path: p,
      id: p.split('/').pop(),
      collection: (sub) => collRef(`${p}/${sub}`),
      async get() {
        const exists = docs.has(p);
        const data = exists ? clone(docs.get(p)) : undefined;
        return { exists, id: p.split('/').pop(), data: () => data };
      },
      async set(data, opts) {
        docs.set(p, opts?.merge && docs.has(p) ? { ...clone(docs.get(p)), ...clone(data) } : clone(data));
      },
      async create(data) {
        if (docs.has(p)) throw Object.assign(new Error('already exists'), { code: 6 });
        docs.set(p, clone(data));
      },
      async update(data) {
        if (!docs.has(p)) throw new Error(`Document ${p} does not exist`);
        docs.set(p, { ...clone(docs.get(p)), ...clone(data) });
      },
      async delete() { docs.delete(p); }
    };
  }
  function collRef(p) {
    let autoId = 0;
    return {
      path: p,
      doc: (id) => docRef(`${p}/${id}`),
      async add(data) {
        const ref = docRef(`${p}/auto_${++autoId}`);
        await ref.set(data);
        return ref;
      }
    };
  }
  return {
    collection: (name) => collRef(name),
    doc: (p) => docRef(p),
    async getAll(...refs) { return Promise.all(refs.filter((r) => typeof r.get === 'function').map((r) => r.get())); },
    async runTransaction(fn) {
      const writes = [];
      const tx = {
        get: (ref) => ref.get(),
        getAll: (...refs) => Promise.all(refs.filter((r) => typeof r.get === 'function').map((r) => r.get())),
        set: (ref, data, opts) => { writes.push(() => ref.set(data, opts)); },
        create: (ref, data) => { writes.push(() => ref.create(data)); },
        update: (ref, data) => { writes.push(() => ref.update(data)); },
        delete: (ref) => { writes.push(() => ref.delete()); }
      };
      const result = await fn(tx);
      for (const w of writes) await w();
      return result;
    }
  };
}
