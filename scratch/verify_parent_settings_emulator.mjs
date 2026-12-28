/**
 * The settings a parent changes on their phone (saveParentSettings, saveKidLearning), against the
 * real ledger handler on the Firestore emulator. What it saves must read back on the website.
 *
 * Run inside `firebase emulators:exec --only firestore --project little-heroes-quest-8842`.
 */
import './_require_firestore_emulator.mjs';
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { store } from '../src/state/store.js';
import { STARTER_BATTLE_VIDEOS } from '../src/data/battleVideos.js';
import { mergeSafetyLogs } from '../shared/storyEngine/controls.js';
import { mergeStoryMemory } from '../shared/storyEngine/memory.js';

const ledgerRequire = createRequire(new URL('../functions-ledger/package.json', import.meta.url));
const { initializeApp, getApps } = ledgerRequire('firebase-admin/app');
const { getFirestore } = ledgerRequire('firebase-admin/firestore');
const { dispatchLedgerAction } = ledgerRequire('./lib/handler.js');

const CODE = 'SETTINGS1';
const PARENT = { uid: 'set_parent', email: 'parent@example.com', emailVerified: true, signInProvider: 'google.com' };
const KID = { uid: 'set_tablet', email: null, emailVerified: false, signInProvider: 'anonymous' };
const NOW = Date.parse('2026-12-25T12:00:00.000Z');

const db = getFirestore(getApps()[0] || initializeApp({ projectId: 'little-heroes-quest-8842' }));
const hRef = db.collection('households').doc(CODE);
const call = (auth, action, args = {}, nowMs = NOW) => dispatchLedgerAction(db, auth, { action, code: CODE, args }, { nowMs });
const save = (args, nowMs) => call(PARENT, 'saveParentSettings', args, nowMs);
const saveKid = (args, nowMs) => call(PARENT, 'saveKidLearning', { heroId: 'set_a', ...args }, nowMs);
const rejects = (promise, code) => assert.rejects(promise, (err) => err.code === code || assert.fail(`${err.code}: ${err.message}`));
const settings = async () => (await hRef.get()).data().parentSettings;
const kid = async () => (await hRef.collection('heroes').doc('set_a').get()).data();
const rex = async (id) => (await db.doc(`heroes/${id}/settings/aiCompanion`).get()).data();
const edit = (list, op, value) => ({ ops: [{ list, op, value }] });

await db.recursiveDelete(hRef);
for (const id of ['set_a', 'set_b']) await db.recursiveDelete(db.doc(`heroes/${id}`));
await call(PARENT, 'createHousehold', { timeZone: 'America/New_York', firstHero: { id: 'set_a', name: 'Kid A' } });
await call(PARENT, 'openWallet', { heroId: 'set_b', profile: { name: 'Kid B' } });
const { inviteToken } = await call(PARENT, 'createInviteToken');
await call(KID, 'joinHousehold', { deviceId: 'tablet', inviteToken });

// --- Only a parent, and only what is on the list ---
await rejects(call(KID, 'saveParentSettings', { patch: { battleVideoEnabled: false } }), 'permission-denied');
await rejects(call(KID, 'saveKidLearning', { heroId: 'set_a', gameDifficulty: 'easy' }), 'permission-denied');
for (const args of [
  {}, { ops: [] }, { ops: 'all' }, { ops: [{}] }, { ops: Array(31).fill({ op: 'clearStorySafetyLog' }) },
  { patch: { pin: '1234' } }, { patch: { battleVideoEnabled: 'no' } }, { patch: { battleVideoIntroDelaySec: 31 } },
  { patch: { battleVideoIntroDelaySec: 1.5 } }, { patch: { storyControls: { avoidTopics: [] } } },
  edit('pin', 'add', '1'), edit('blockedTopics', 'replace', 'ghosts'), edit('blockedTopics', 'add', '!'),
  edit('blockedTopics', 'add', { a: 1 }), edit('parentIdeas', 'add', 'See http://x.com 123'), edit('battleVideos', 'add', { id: 'nope' })
]) await rejects(save(args), 'invalid-argument');
assert.equal(await settings(), undefined, 'a refused change saves nothing');

// --- Settings, and the stamps the website decides by ---
const future = NOW + 5 * 60_000;
await hRef.set({ parentSettings: { rexVoice: 'kept', battleVideoEnabled: true, fieldStamps: { battleVideoEnabled: future } } }, { merge: true });
await save({ patch: { battleVideoEnabled: false, battleVideoIntroDelaySec: 0, storyControls: { researchEnabled: false } } });
let now = await settings();
assert.equal(now.battleVideoEnabled, false);
assert.equal(now.battleVideoIntroDelaySec, 0);
assert.equal(now.storyControls.researchEnabled, false);
assert.equal(now.rexVoice, 'kept', 'other settings stay');
assert.equal(now.fieldStamps.battleVideoEnabled, future + 1, 'wins over a tablet whose clock runs fast');
assert.equal(now.fieldStamps.battleVideoIntroDelaySec, NOW);

// --- Blocked topics: one list for Rex and stories, for every kid ---
await hRef.set({ parentSettings: { restrictedTopics: ['Spiders'] } }, { merge: true });
await save(edit('blockedTopics', 'add', '  Café Ghosts! '));
now = await settings();
assert.deepEqual(now.restrictedTopics, ['spiders', 'café ghosts']);
assert.deepEqual(now.storyControls, { avoidTopics: ['spiders', 'café ghosts'], researchEnabled: false, parentIdeas: [] });
for (const id of ['set_a', 'set_b']) assert.deepEqual((await rex(id)).restrictedTopics, now.restrictedTopics);
await save(edit('blockedTopics', 'add', 'spiders'));
assert.deepEqual((await settings()).restrictedTopics, now.restrictedTopics, 'the same topic is there once');
await Promise.all([save(edit('blockedTopics', 'add', 'storms')), save(edit('blockedTopics', 'add', 'sharks'))]);
assert.deepEqual([...(await settings()).restrictedTopics].sort(), ['café ghosts', 'sharks', 'spiders', 'storms'], 'two phones at once');
await save(edit('blockedTopics', 'remove', 'Spiders'));
assert.equal((await rex('set_b')).restrictedTopics.includes('spiders'), false);
const letters = 'abcdefghijklmnopqrstu'.split('');
await rejects(save({ ops: letters.map((c) => ({ list: 'blockedTopics', op: 'add', value: `topic ${c}` })) }), 'failed-precondition');
assert.equal((await settings()).restrictedTopics.length, 3, 'a full list changes nothing');

await save(edit('parentIdeas', 'add', 'a Dragon who collects lullabies'));
assert.deepEqual((await settings()).storyControls.parentIdeas, ['A dragon who collects lullabies.']);
await save(edit('parentIdeas', 'remove', 'See http://x.com 123')); // no longer allowed, but never stuck
await save(edit('parentIdeas', 'remove', 'A dragon who collects lullabies.'));
assert.deepEqual((await settings()).storyControls.parentIdeas, []);

// --- Brushing songs start from the three starters ---
const starterIds = STARTER_BATTLE_VIDEOS.map((v) => v.id);
await save(edit('battleVideos', 'add', { id: 'abcdefghijk', title: ' New song ' }));
assert.deepEqual((await settings()).battleVideos.map((v) => v.id), [...starterIds, 'abcdefghijk']);
assert.equal((await settings()).battleVideos[3].title, 'New song');
await save({ ops: [...starterIds, 'abcdefghijk'].map((id) => ({ list: 'battleVideos', op: 'remove', value: { id } })) });
assert.deepEqual((await settings()).battleVideos, [], 'an emptied list stays empty');

// --- Who reads the stories, and the safety log ---
await save({ ops: [{ map: 'bedtimeNarratorPetIdByHero', heroId: 'set_a', petId: '7' }] });
await save({ ops: [{ map: 'bedtimeNarratorPetIdByHero', heroId: 'set_b', petId: null }] });
assert.deepEqual((await settings()).bedtimeNarratorPetIdByHero, { set_a: '7', set_b: null });
await rejects(save({ ops: [{ map: 'bedtimeNarratorPetIdByHero', heroId: 'nobody', petId: '7' }] }), 'not-found');
const oldEvent = { t: NOW - 1000, kind: 'wish-blocked', heroId: 'set_a', reason: 'scary' };
const newEvent = { ...oldEvent, t: NOW + 1000 };
await hRef.set({ parentSettings: { storySafetyLog: [oldEvent] } }, { merge: true });
await save({ ops: [{ op: 'clearStorySafetyLog' }] });
now = await settings();
assert.deepEqual(now.storySafetyLog, []);
assert.deepEqual(
  mergeSafetyLogs([newEvent, oldEvent], now.storySafetyLog, now.storySafetyLogClearedAt), [newEvent],
  "a tablet that still has the old log can't bring it back"
);

// --- Brushing, reminders and timers ---
for (const patch of [{ arBattleDuration: 90 }, { motionSensitivity: 'max' }, { timerMode: 'slow' }]) await rejects(save({ patch }), 'invalid-argument');
const remind = (heroId, type, date) => ({ map: 'hygieneReminderDates', heroId, type, date });
await rejects(save({ ops: [remind('set_a', 'brush', null)] }), 'invalid-argument');
await rejects(save({ ops: [remind('set_a', 'floss', 'today')] }), 'invalid-argument');
await rejects(save({ ops: [remind('nobody', 'floss', null)] }), 'not-found');
await save({ patch: { arBattleDuration: 180, motionSensitivity: 'high', timerMode: 'off' }, ops: [remind('set_a', 'floss', 'Fri Dec 25 2026'), remind('set_b', 'mouthwash', 'Fri Dec 25 2026')] });
await save({ ops: [remind('set_a', 'mouthwash', 'Fri Dec 25 2026'), remind('set_b', 'mouthwash', null)] });
now = await settings();
assert.deepEqual([now.arBattleDuration, now.motionSensitivity, now.timerMode], [180, 'high', 'off']);
assert.equal(now.rexVoice, 'kept', 'other settings stay');
assert.deepEqual(now.hygieneReminderDates, { set_a: { floss: 'Fri Dec 25 2026', mouthwash: 'Fri Dec 25 2026' }, set_b: { mouthwash: null } });
assert.equal(now.fieldStamps.timerMode >= NOW, true);

// --- A kid's tablet adds to the log, and never reads it ---
const log = (events, { nowMs = NOW + 1000, auth = KID, heroId = 'set_a' } = {}) => call(auth, 'logStorySafety', { heroId, events }, nowMs);
const book = { kind: 'library-book-filtered', reason: 'avoid-topic' };
const kinds = async () => (await settings()).storySafetyLog.map((e) => `${e.kind} ${e.heroId} ${e.reason}`);
await rejects(log([book], { auth: { ...KID, uid: 'set_stranger' } }), 'permission-denied');
assert.deepEqual(await log([{ kind: 'wish-blocked', reason: 'Scary: the whole wish' }, book]), { logged: true });
await log([book], { nowMs: NOW + 3600_000 });
await log([book], { heroId: 'set_b', nowMs: NOW + 3600_000 });
assert.deepEqual(await kinds(), [
  'library-book-filtered set_b avoid-topic', 'library-book-filtered set_a avoid-topic', 'wish-blocked set_a scary'
]);
await log([book], { nowMs: NOW + 25 * 3600_000 });
assert.equal((await kinds()).length, 4, 'the next day counts again');
assert.equal((await settings()).storySafetyLogClearedAt, now.storySafetyLogClearedAt, 'other settings stay');
for (const events of [[], Array(11).fill(book), [{ kind: 'made-up' }], [{ ...book, t: 1 }], 'x']) await rejects(log(events), 'invalid-argument');
await rejects(log([book], { heroId: 'nobody' }), 'not-found');

// --- A kid's learning level: the same reading, story age and books the website sets ---
await hRef.collection('heroes').doc('set_a').set({
  coins: 12, pictureBookLibrary: { savedSlugs: ['a-book'], preferredLevel: '2' }, profileFieldStamps: { readingLevel: future }
}, { merge: true });
for (const gameDifficulty of ['easy', 'hard', 'medium']) {
  await saveKid({ gameDifficulty });
  const saved = await kid();
  const web = { id: 'web', gameDifficulty: 'medium', pictureBookLibrary: null };
  store._applyHeroTierUpdate(web, { gameDifficulty }, { forceSyncPictureBook: true });
  assert.equal(saved.gameDifficulty, gameDifficulty);
  assert.equal(saved.readingLevel, web.readingLevel);
  assert.equal(saved.storyProfile.ageBand, web.storyProfile.ageBand);
  assert.equal(saved.pictureBookLibrary.preferredLevel, web.pictureBookLibrary.preferredLevel);
  assert.equal(saved.pictureBookLibrary.readAlongOnly, web.pictureBookLibrary.readAlongOnly);
  assert.deepEqual(saved.pictureBookLibrary.savedSlugs, ['a-book']);
  assert.equal(saved.coins, 12);
  assert.ok(saved.profileFieldStamps.readingLevel > future);
}
assert.equal((await hRef.get()).data().gameProgress.set_a.tiersResetAt, NOW);

// A story age picked by hand changes reading, not games, and a later level leaves it alone.
await saveKid({ storyProfile: { ageBand: '7-8', tone: 'silly' } });
let a = await kid();
assert.deepEqual([a.gameDifficulty, a.readingLevel, a.storyProfile.ageBand, a.storyAgeBandOverride], ['medium', 'independent', '7-8', true]);
await saveKid({ gameDifficulty: 'easy' });
a = await kid();
assert.deepEqual([a.gameDifficulty, a.storyProfile.ageBand], ['easy', '7-8']);
await saveKid({ storyProfile: { pronouns: 'she' } });
assert.deepEqual([(await kid()).storyProfile.pronouns, (await kid()).storyProfile.ageBand], ['she', '7-8']);

// --- Story memory ---
const friend = (name) => ({ name, role: 'owl', trait: 'kind', count: 2, lastSeen: NOW - 5000 });
const memory = { ledger: [{ id: 's1', t: NOW - 5000, title: 'One' }], recurringCharacters: [friend('Pip'), friend('Mo')] };
await hRef.collection('heroes').doc('set_a').set({ storyMemory: memory }, { merge: true });
await saveKid({ storyMemory: { removeFriendId: 'pip' } });
assert.deepEqual((await kid()).storyMemory.recurringCharacters.map((f) => f.name), ['Mo']);
assert.deepEqual(mergeStoryMemory(memory, (await kid()).storyMemory).recurringCharacters.map((f) => f.name), ['Mo'], 'stays forgotten');
await saveKid({ storyMemory: { clear: true } });
const cleared = mergeStoryMemory(memory, (await kid()).storyMemory);
assert.deepEqual([cleared.ledger, cleared.recurringCharacters], [[], []]);

for (const args of [
  {}, { gameDifficulty: 'expert' }, { gameDifficulty: null }, { storyProfile: {} }, { storyProfile: { name: 'x' } },
  { storyProfile: { ageBand: '9-10' } }, { storyMemory: {} }, { storyMemory: { clear: 'yes' } }, { heroId: 'a/b', gameDifficulty: 'easy' }
]) await rejects(saveKid(args), 'invalid-argument');
await rejects(saveKid({ heroId: 'nobody', gameDifficulty: 'easy' }), 'not-found');

// --- "Adjust by itself" and "Start again" ---
const progressOf = async (id) => (await hRef.get()).data().gameProgress?.[id];
await rejects(call(KID, 'saveKidLearning', { heroId: 'set_a', autoAdaptive: false }), 'permission-denied');
for (const args of [{ autoAdaptive: 'off' }, { resetAdaptive: false }]) await rejects(saveKid(args), 'invalid-argument');
await hRef.set({ gameProgress: { set_a: { tiers: { math: 'hard' }, autoAdaptiveUpdatedAt: future, tiersResetAt: future } } }, { merge: true });
const before = await kid();
await saveKid({ autoAdaptive: false });
assert.equal((await progressOf('set_a')).autoAdaptive, false);
assert.equal((await progressOf('set_a')).autoAdaptiveUpdatedAt, future + 1);
assert.equal((await progressOf('set_a')).tiers.math, 'hard', 'the switch resets nothing');
await saveKid({ resetAdaptive: true });
assert.deepEqual((await progressOf('set_a')).tiers, { math: null, reading: null, general: null });
assert.equal((await progressOf('set_a')).tiersResetAt, future + 1);
assert.deepEqual(await kid(), before, 'neither touches the profile');

// --- Name, picture and likes ---
const profile = (args, auth = PARENT) => call(auth, 'saveKidProfile', { heroId: 'set_a', ...args });
await rejects(profile({ name: 'Zed' }, KID), 'permission-denied');
const jpeg = (bytes) => `data:image/jpeg;base64,${Buffer.from(bytes).toString('base64')}`;
for (const args of [
  {}, { name: '  ' }, { name: 'x'.repeat(61) }, { role: 7 }, { interests: 'trains' }, { interests: Array(9).fill('a') },
  { focusHabits: Array(7).fill('reading') }, { readingLevel: 'expert' }, { avatar: 'https://example.com/me.jpg' },
  { avatar: 'data:image/svg+xml;base64,PHN2Zz4=' }, { avatar: jpeg([1, 2, 3, 4]) },
  { avatar: jpeg(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(100_001)])) }, { heroId: 'a/b', name: 'Zed' }
]) await rejects(profile(args), 'invalid-argument');
await rejects(profile({ heroId: 'nobody', name: 'Zed' }), 'not-found');
assert.deepEqual(await kid(), before, 'a refused change saves nothing');

const photo = jpeg([0xff, 0xd8, 0xff, 0xe0, 1, 2]);
await profile({ name: ' Juniper ', role: 'Dragon Explorer', avatar: photo, interests: ['Trains', 'trains', '<b>Space'], focusHabits: ['Reading'] });
a = await kid();
assert.deepEqual([a.name, a.role, a.avatar], ['Juniper', 'Dragon Explorer', photo]);
assert.deepEqual([a.interests, a.focusHabits], [['Trains', 'bSpace'], ['reading']]);
assert.ok(a.profileFieldStamps.interests >= NOW && a.profileFieldStamps.focusHabits >= NOW);
await profile({ avatar: 'assets/avatars/super-pup.svg' });
await profile({ readingLevel: 'independent' });
a = await kid();
assert.deepEqual([a.readingLevel, a.gameDifficulty, a.storyProfile.ageBand], ['independent', 'easy', '7-8'], 'the game level stays');
assert.equal(a.pictureBookLibrary.preferredLevel, '3');
assert.equal((await progressOf('set_a')).tiers.reading, null);
assert.equal(a.coins, 12);

// --- A removed kid stays removed on the website ---
await hRef.set({ deletedHeroIds: ['gone_before'], heroesMap: { set_a: { id: 'set_a' }, set_b: { id: 'set_b', name: 'Kid B' } } }, { merge: true });
await call(PARENT, 'closeWallet', { heroId: 'set_b', clientUuid: 'remove-1' });
await call(PARENT, 'closeWallet', { heroId: 'set_b', clientUuid: 'remove-1' });
const home = (await hRef.get()).data();
assert.deepEqual(home.deletedHeroIds, ['gone_before', 'set_b']);
assert.deepEqual(Object.keys(home.heroesMap), ['set_a']);
assert.equal((await hRef.collection('wallets').doc('set_b').get()).data().archived, true);
assert.equal((await hRef.collection('heroes').doc('set_b').get()).exists, true, 'history stays');

// A tablet that still shows the kid takes the household's word, also with the kid's own profile in hand.
const stale = { id: 'set_b', name: 'Kid B' };
store.state.heroes = [{ id: 'set_a', name: 'Kid A' }, stale];
store.state.deletedHeroIds = [];
await store.hydrateFromCloud({ ...home, heroes: [stale] });
assert.equal(store.state.heroes.some((h) => h.id === 'set_b'), false);
assert.ok(store.state.deletedHeroIds.includes('set_b'), 'and what it saves next says so too');

console.log('Parent and kid settings: all checks passed.');
process.exit(0);
