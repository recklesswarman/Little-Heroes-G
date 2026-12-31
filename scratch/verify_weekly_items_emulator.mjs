/**
 * The weekly new shop items (#1037) against the real ledger handler and firestore.rules on the Firestore emulator: asking,
 * making, checking and approving, and that no kid's device can read a series. Pictures and Gemma are stand-ins.
 *
 * Run inside `firebase emulators:exec --only firestore --project little-heroes-quest-8842`.
 */
import './_require_firestore_emulator.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs } from 'firebase/firestore';

const ledgerRequire = createRequire(new URL('../functions-ledger/package.json', import.meta.url));
const { initializeApp, getApps } = ledgerRequire('firebase-admin/app');
const { getFirestore } = ledgerRequire('firebase-admin/firestore');
const { dispatchLedgerAction } = ledgerRequire('./lib/handler.js');
const { deliverAlerts } = ledgerRequire('./lib/push.js');
const { runWeeklyItems, MAX_DRAWINGS, MAX_REMAKES } = ledgerRequire('./lib/weeklyItems.js');
const { drawPicture } = ledgerRequire('./lib/weeklyPicture.js');
const { PARTS } = ledgerRequire('./lib/weeklyParts.js');

const PROJECT_ID = 'little-heroes-quest-8842';
const [host, port] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
const CODE = 'WEEKLY01';
const PARENT = { uid: 'weekly_parent', email: 'parent@example.com', emailVerified: true, signInProvider: 'google.com' };
const KID = { uid: 'weekly_tablet', email: null, emailVerified: false, signInProvider: 'anonymous' };
const db = getFirestore(getApps()[0] || initializeApp({ projectId: PROJECT_ID }));
const hRef = db.collection('households').doc(CODE);

// New York time in December. The clock below moves on by hand.
const SATURDAY = Date.parse('2026-12-27T02:30:00Z');
const SUNDAY = Date.parse('2026-12-28T02:30:00Z');
const HALF_HOUR = 1_800_000;
let clock = SATURDAY - 86_400_000;

// Storage, the picture service and Gemma.
const stored = new Map();
const files = {
  save: async (path, bytes) => void stored.set(path, bytes),
  read: async (path) => stored.get(path) ?? assert.fail(`no picture at ${path}`),
  publish: async (from, to, token) => { stored.set(to, stored.get(from) ?? assert.fail(`no picture at ${from}`)); return `https://pictures.example/${to}?token=${token}`; },
  remove: async (path) => void stored.delete(path)
};
let answer = () => ({ picture: Buffer.from('a picture') });
let drawings = [];
const draw = async (thing) => { drawings.push(thing.part); return answer(thing); };
let asked = [];
let say = null;
const ai = () => ({ models: { generateContent: async (request) => {
  asked.push(request);
  if (say) return { text: say(request) };
  if (/"theme"/.test(request.config.systemInstruction)) return { text: '{"theme":"Snow day"}' };
  const parts = [...String(request.contents).matchAll(/^- (\w+):/gm)].map((m) => m[1]);
  return { text: JSON.stringify({ items: Object.fromEntries(parts.map((p) => [p, { name: `Moon ${p === 'weapon' ? 'sprayer' : p.replace('_', ' ')}`, look: 'A round blue thing with a star.', story: 'It shines at night.' }])) }) };
} } });
const weekly = { draw, ai, files, now: () => clock };
const run = (at) => { clock = at; drawings = []; asked = []; return runWeeklyItems(db, weekly); };

const call = async (auth, action, args = {}) => {
  // The parent session lasts minutes, and this test lasts days.
  if (auth === PARENT) await hRef.collection('parent_sessions').doc(PARENT.uid).set({ ...session, expiresAt: new Date(clock + 600_000) }, { merge: true });
  return dispatchLedgerAction(db, auth, { action, code: CODE, args }, { nowMs: clock, weekly });
};
const rejects = (promise, code) => assert.rejects(promise, (err) => err.code === code || assert.fail(`${err.code}: ${err.message}`));
const config = async () => (await hRef.collection('ledger_config').doc('weekly_items').get()).data();
const series = async (week) => (await hRef.collection('series_drafts').doc(week).get()).data();
const alerts = async () => (await hRef.collection('push_queue').get()).docs.map((d) => `${d.data().to}:${d.data().kind}`).sort();
const clearAlerts = async () => Promise.all((await hRef.collection('push_queue').get()).docs.map((d) => d.ref.delete()));
let session = {};

const env = await initializeTestEnvironment({ projectId: PROJECT_ID, firestore: { host, port: Number(port), rules: readFileSync('firestore.rules', 'utf8') } });
try {
  await db.recursiveDelete(hRef);
  await dispatchLedgerAction(db, PARENT, { action: 'createHousehold', code: CODE, args: { timeZone: 'America/New_York', firstHero: { id: 'kid_a', name: 'Kid A', coins: 500 } } }, { nowMs: clock });
  session = (await hRef.collection('parent_sessions').doc(PARENT.uid).get()).data();
  const { inviteToken } = await call(PARENT, 'createInviteToken');
  await call(KID, 'joinHousehold', { deviceId: KID.uid, inviteToken });
  await call(PARENT, 'setBedtime', { bedtime: { enabled: true, start: '20:00', end: '07:00' } }).catch(() => hRef.collection('ledger_config').doc('household').set({ bedtime: { start: '20:00', end: '07:00', enabled: true } }, { merge: true }));

  // --- Off until a parent turns it on ---
  await run(SATURDAY);
  assert.equal((await hRef.collection('series_drafts').get()).size, 0);
  clock = SATURDAY - 3_600_000;
  await rejects(call(KID, 'saveWeeklyItems', { on: true }), 'permission-denied');
  for (const bad of [{ on: 'yes' }, { parts: [] }, { parts: ['music'] }, { maxPrice: 5 }, { askAt: { day: 6, minute: 7 } }, { makeAt: { day: 6, minute: 1290 } }, { more: 1 }]) {
    await rejects(call(PARENT, 'saveWeeklyItems', bad), 'invalid-argument');
  }
  await call(PARENT, 'saveWeeklyItems', { on: true });

  // --- Saturday: one question, whatever the job does twice ---
  await run(SATURDAY);
  await run(SATURDAY + HALF_HOUR);
  const WEEK = '2026-12-26';
  assert.deepEqual((await config()).weeks, { [WEEK]: { stage: 'ask', waiting: 0, trying: 0, leftOut: 0 } });
  assert.deepEqual(await alerts(), ['parent:weekly_theme']);
  assert.equal(asked.length + drawings.length, 0);

  // It comes at bedtime, and only that and its sister do.
  await call(PARENT, 'registerPush', { installationId: 'fid_parent_phone', role: 'parent' });
  await call(KID, 'registerPush', { installationId: 'fid_kid_tablet', role: 'kid', heroId: 'kid_a' });
  await hRef.collection('push_queue').doc('other').set({ to: 'parent', kind: 'spelling', heroId: null, text: '', refId: 'x', createdAt: new Date(clock), dueAt: new Date(clock) });
  const sent = [];
  const send = async (m) => { sent.push(`${m.fids}:${m.data.kind}`); return { responses: m.fids.map(() => ({ success: true })), successCount: m.fids.length, failureCount: 0 }; };
  await deliverAlerts(db, CODE, clock, send);
  assert.deepEqual(sent, ['fid_parent_phone:weekly_theme']);
  assert.deepEqual(await alerts(), ['parent:spelling'], 'the other one waits for the morning');
  await clearAlerts();

  // --- The theme ---
  await rejects(call(KID, 'setWeeklyTheme', { week: WEEK, theme: 'Space' }), 'permission-denied');
  await rejects(call(PARENT, 'setWeeklyTheme', { week: WEEK, theme: 'Blood and guns' }), 'invalid-argument');
  await call(PARENT, 'saveParentSettings', { ops: [{ list: 'blockedTopics', op: 'add', value: 'spiders' }] });
  await rejects(call(PARENT, 'setWeeklyTheme', { week: WEEK, theme: 'Spiders' }), 'invalid-argument');
  await call(PARENT, 'setWeeklyTheme', { week: WEEK, surprise: true });
  await call(PARENT, 'setWeeklyTheme', { week: WEEK, theme: '  Space ' });
  assert.equal((await config()).weeks[WEEK].stage, 'set');
  await run(SATURDAY + 4 * HALF_HOUR);
  assert.equal(drawings.length, 0, 'nothing is made before Sunday evening');

  // --- Sunday: the picture service is down at first. No try is used up, and nobody gets an alert ---
  const down = createServer((req, res) => { req.resume(); res.writeHead(502).end('{}'); });
  await new Promise((done) => { down.listen(0, '127.0.0.1', done); });
  process.env.CLOUDFLARE_IMAGE_API_URL = `http://127.0.0.1:${down.address().port}`;
  answer = (thing) => drawPicture(thing, 1, ai());
  await run(SUNDAY);
  delete process.env.CLOUDFLARE_IMAGE_API_URL;
  await new Promise((done) => { down.close(done); down.closeAllConnections(); });
  assert.equal(drawings.length, 3, 'three items in a row are enough to know');
  assert.equal(new Set(drawings).size, 3);
  assert.match(asked[0].contents, /theme is: Space/);
  assert.match(asked[0].config.systemInstruction, /never mention: spiders/);
  assert.ok(Object.values((await series(WEEK)).items).every((item) => item.status === 'new' && item.drawings === 0));
  assert.deepEqual((await config()).weeks[WEEK], { stage: 'making', waiting: 0, trying: 11, leftOut: 0 });
  assert.deepEqual(await alerts(), []);
  // One item that the service never draws doesn't hold up the others.
  answer = (thing) => ({ problem: thing.part === drawings[0] ? 'offline' : 'limit' });
  await run(SUNDAY);
  assert.equal(drawings.length, 2);

  // --- Then the limit is reached in the middle, and the next run goes on ---
  let left = 5;
  answer = (thing) => (thing.part === 'loot' ? { problem: 'bad' } : left-- > 0 ? { picture: Buffer.from(thing.part) } : { problem: 'limit' });
  await run(SUNDAY);
  assert.equal(drawings.length, 6);
  assert.deepEqual((await config()).weeks[WEEK], { stage: 'ready', waiting: 5, trying: 6, leftOut: 0 });
  assert.deepEqual(await alerts(), ['parent:weekly_items']);
  await clearAlerts();
  await rejects(call(PARENT, 'setWeeklyTheme', { week: WEEK, theme: 'Garden' }), 'failed-precondition');
  left = 99;
  await run(SUNDAY + HALF_HOUR);
  assert.equal(asked.length, 0, 'the names are kept');
  assert.equal(drawings.filter((p) => p === 'loot').length, MAX_DRAWINGS);
  assert.equal(drawings.length, 5 + MAX_DRAWINGS);
  assert.deepEqual((await config()).weeks[WEEK], { stage: 'ready', waiting: 10, trying: 0, leftOut: 1 });
  assert.deepEqual(await alerts(), [], 'one alert for a series');
  await run(SUNDAY + 2 * HALF_HOUR);
  assert.equal(drawings.length, 0, 'a part that fails three times is left out');
  // Two runs at once: the lease lets one through.
  await hRef.collection('series_drafts').doc(WEEK).update({ 'items.loot.status': 'new', 'items.loot.drawings': 2 });
  clock = SUNDAY + 3 * HALF_HOUR; drawings = [];
  await Promise.all([runWeeklyItems(db, weekly), runWeeklyItems(db, weekly)]);
  assert.equal(drawings.length, 1);

  // --- No kid's device sees a name or picture ---
  const kidDb = env.authenticatedContext(KID.uid, { firebase: { sign_in_provider: 'anonymous' } }).firestore();
  const parentDb = env.authenticatedContext(PARENT.uid, { email: PARENT.email, email_verified: true, firebase: { sign_in_provider: 'google.com' } }).firestore();
  for (const reader of [kidDb, parentDb]) {
    await assertFails(getDoc(doc(reader, `households/${CODE}/series_drafts/${WEEK}`)));
    await assertFails(getDocs(collection(reader, `households/${CODE}/series_drafts`)));
  }
  const seen = (await assertSucceeds(getDoc(doc(kidDb, `households/${CODE}/ledger_config/weekly_items`)))).data();
  assert.doesNotMatch(JSON.stringify(seen), /Moon|Space/i);
  await rejects(call(KID, 'getWeeklySeries', { week: WEEK }), 'permission-denied');
  assert.ok([...stored.keys()].every((path) => path.startsWith(`series_drafts/${CODE}/`)), 'drafts are where the rules close Storage');

  // --- The parent looks, changes and answers ---
  const got = await call(PARENT, 'getWeeklySeries', { week: WEEK });
  assert.equal(got.theme, 'Space');
  assert.equal(got.items.length, 10);
  assert.ok(got.items.every((i) => i.picture.startsWith('data:image/webp;base64,') && i.price <= 300 && i.name.startsWith('Moon')));
  await rejects(call(PARENT, 'changeWeeklyItem', { week: WEEK, part: 'weapon', name: 'Spider Blaster' }), 'invalid-argument');
  await rejects(call(PARENT, 'changeWeeklyItem', { week: WEEK, part: 'weapon', price: 0 }), 'invalid-argument');
  assert.equal((await call(PARENT, 'changeWeeklyItem', { week: WEEK, part: 'weapon', name: 'Star Foam Blaster', price: 140 })).item.price, 140);

  const oldFile = (await series(WEEK)).items.badge.file;
  answer = () => ({ picture: Buffer.from('a new badge') });
  const again = await call(PARENT, 'remakeWeeklyItem', { week: WEEK, part: 'badge' });
  assert.equal(Buffer.from(again.item.picture.split(',')[1], 'base64').toString(), 'a new badge');
  assert.ok(!stored.has(oldFile));
  answer = () => ({ problem: 'offline' });
  await rejects(call(PARENT, 'remakeWeeklyItem', { week: WEEK, part: 'badge' }), 'unavailable');
  assert.equal((await series(WEEK)).items.badge.remakes, 1, 'nothing was drawn, so it does not count');
  answer = () => ({ problem: 'bad' });
  for (let i = 1; i < MAX_REMAKES; i++) await rejects(call(PARENT, 'remakeWeeklyItem', { week: WEEK, part: 'badge' }), 'failed-precondition');
  drawings = [];
  await rejects(call(PARENT, 'remakeWeeklyItem', { week: WEEK, part: 'badge' }), 'failed-precondition');
  assert.equal(drawings.length, 0);
  assert.equal((await series(WEEK)).items.badge.status, 'waiting', 'the old picture stays');

  await rejects(call(KID, 'answerWeeklyItems', { week: WEEK, approve: true, parts: ['weapon'] }), 'permission-denied');
  assert.deepEqual((await call(PARENT, 'answerWeeklyItems', { week: WEEK, approve: true, parts: ['weapon'] })).answers, { weapon: 'approved' });
  // A second tap, another phone at the same time, and a late "no".
  await Promise.all([1, 2].map(() => call(PARENT, 'answerWeeklyItems', { week: WEEK, approve: true, parts: ['weapon', 'furniture'] })));
  assert.deepEqual((await call(PARENT, 'answerWeeklyItems', { week: WEEK, approve: false, parts: ['weapon', 'sticker'] })).answers, { weapon: 'approved', sticker: 'denied' });
  const home = (await hRef.get()).data();
  assert.deepEqual(home.digitalGear.map((i) => [i.id, i.name, i.costCoins]), [['weekly_20261226_weapon', 'Star Foam Blaster', 140]]);
  assert.equal(home.stateSnapshot.parentCustomFurniture.length, 1);
  assert.ok(stored.has(`households/${CODE}/studio/weekly_20261226_weapon.webp`));
  assert.match(home.digitalGear[0].image, /studio\/weekly_20261226_weapon\.webp\?token=/);
  const catalog = (await hRef.collection('catalog').where('source', '==', 'weekly_items').get()).docs.map((d) => d.id).sort();
  assert.deepEqual(catalog, ['digital_gear:weekly_20261226_weapon', 'hq_furniture:weekly_20261226_furniture']);
  assert.ok((await alerts()).every((a) => a === 'kid:shop'), 'the kids hear of it as of every new item');

  // A kid can buy it, for the price the parent set.
  await call(KID, 'purchase', { heroId: 'kid_a', kind: 'digital_gear', itemId: 'weekly_20261226_weapon', clientUuid: 'one' });
  assert.equal((await hRef.collection('wallets').doc('kid_a').get()).data().balances.HABIT_TOKENS, 360);

  // --- Everything answered: nothing is left to see ---
  await call(PARENT, 'answerWeeklyItems', { week: WEEK, approve: true, parts: PARTS.filter((p) => p !== 'loot') });
  await run(SUNDAY + 60 * HALF_HOUR);
  assert.deepEqual((await config()).weeks, {});
  assert.ok(![...stored.keys()].some((path) => path.startsWith('series_drafts/')), 'no draft stays behind');
  const snack = (await hRef.collection('catalog').doc('digital_gear:weekly_20261226_snack').get()).data();
  assert.equal(snack.servingsPerPurchase, 3);

  // --- The next week: no answer, unfit and repeated names ---
  await clearAlerts();
  answer = () => ({ picture: Buffer.from('a picture') });
  await call(PARENT, 'saveWeeklyItems', { parts: ['weapon', 'badge', 'loot'], maxPrice: 100 });
  await run(SATURDAY + 7 * 86_400_000);
  const NEXT = '2027-01-02';
  say = (request) => /"theme"/.test(request.config.systemInstruction) ? '{"theme":"Spiders"}'
    : JSON.stringify({ items: { weapon: { name: 'Moon Weapon', look: 'A blue thing.', story: 'It shines.' }, badge: { name: 'Bloody Knife', look: 'A knife.', story: 'It cuts.' }, loot: { name: 'Snow Gem', look: 'A blue gem.', story: 'It glitters.' } } });
  await run(SUNDAY + 7 * 86_400_000);
  const second = await series(NEXT);
  assert.ok(second.theme && !/spider/i.test(second.theme), 'a theme from the list instead');
  assert.deepEqual(Object.keys(second.items), ['loot'], 'last week\'s name and an unfit one are not used');
  assert.equal(second.items.loot.price, 100);
  assert.deepEqual((await config()).weeks[NEXT], { stage: 'ready', waiting: 1, trying: 2, leftOut: 0 });
  await run(SUNDAY + 9 * 86_400_000);
  assert.deepEqual((await config()).weeks[NEXT], { stage: 'ready', waiting: 1, trying: 0, leftOut: 2 }, 'after Monday nothing more is tried');

  // --- Off again: no new week, and what is in the shop stays ---
  await call(PARENT, 'saveWeeklyItems', { on: false });
  await run(SATURDAY + 14 * 86_400_000);
  assert.equal(await series('2027-01-09'), undefined);
  assert.equal((await hRef.get()).data().digitalGear.length, 8);
  // The ones that wait can still be answered.
  assert.deepEqual((await call(PARENT, 'answerWeeklyItems', { week: NEXT, approve: true, parts: ['loot'] })).answers, { loot: 'approved' });
  console.log('✅ PASS: weekly new shop items');
} finally {
  await db.recursiveDelete(hRef);
  await env.cleanup();
}
