/**
 * scratch/verify_ledger_security.mjs
 *
 * Emulator checks for the ledger security fixes:
 *  - grantItem: a kid's device can't get a paid item free by claiming another
 *    kind or reason, and can't claim a second starter pet.
 *  - Parent identity: being listed in parentUids from an anonymous tablet does not
 *    skip the PIN lockout or let it change the PIN without the current one; a real
 *    signed-in parent still can. The anonymous parent tablet keeps working with the PIN.
 *  - Device revoke is by uid, so a revoked tablet can't rejoin with a new deviceId.
 *  - Rules: parent lists can't be changed by an anonymous tablet, nor by anyone
 *    from the client once the household is on the ledger.
 *
 * Run inside `firebase emulators:exec --only firestore`.
 */
import './_require_firestore_emulator.mjs'; // must stay first: refuses to run outside the emulator
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';

const ledgerRequire = createRequire(new URL('../functions-ledger/package.json', import.meta.url));
const { initializeApp } = ledgerRequire('firebase-admin/app');
const { getFirestore } = ledgerRequire('firebase-admin/firestore');
const { dispatchLedgerAction, reconcileWalletIncremental } = ledgerRequire('./lib/handler.js');
const { plan } = await import('../shared/ledger/core.js');
const { heroCumFrom, heroLevelFromCum } = await import('../shared/ledger/curves.js');

// Invites are off by default; this suite covers the enforced behavior.
process.env.LEDGER_REQUIRE_INVITES = '1';

const PROJECT_ID = 'little-heroes-quest-8842';
const [HOST, PORT] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
const CODE = 'SECURE01';
const NOW = Date.parse('2026-11-29T15:00:00.000Z');

// The family tablet created the household anonymously, so its uid is in parentUids.
const TABLET = { uid: 'anon_tablet', email: null, emailVerified: false, signInProvider: 'anonymous' };
const KID = { uid: 'anon_kid', email: null, emailVerified: false, signInProvider: 'anonymous' };
const GOOGLE_PARENT = { uid: 'google_parent', email: 'parent@example.com', emailVerified: true, signInProvider: 'google.com' };

async function rejects(promise, codeWanted, label) {
  try {
    await promise;
  } catch (err) {
    if (codeWanted) assert.equal(err.code, codeWanted, `${label}: wrong error (${err.message})`);
    return err;
  }
  assert.fail(`${label}: expected an error`);
}

async function run() {
  console.log(`🧪 Running ledger security suite against ${HOST}:${PORT}...`);
  const testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { host: HOST, port: Number(PORT) || 8080, rules: readFileSync('firestore.rules', 'utf8') }
  });
  await testEnv.clearFirestore();
  const db = getFirestore(initializeApp({ projectId: PROJECT_ID }, 'security-admin'));
  const hRef = db.collection('households').doc(CODE);
  const call = (auth, action, args = {}, nowMs = NOW) => dispatchLedgerAction(db, auth, { action, code: CODE, args }, { nowMs });

  try {
    // Anonymous callers cannot create authoritative households
    await rejects(
      call(TABLET, 'createHousehold', {
        name: 'Secure Family', timeZone: 'America/New_York',
        firstHero: { id: 'hero_a', name: 'Hero A', coins: 500, points: 100, level: 1 }
      }),
      'permission-denied',
      'anonymous createHousehold'
    );
    assert.equal((await hRef.get()).exists, false, 'anonymous createHousehold must not create household doc');

    // Create household as a real parent account, then simulate a legacy anonymous tablet uid in parentUids
    await call(GOOGLE_PARENT, 'createHousehold', {
      name: 'Secure Family', timeZone: 'America/New_York',
      firstHero: { id: 'hero_a', name: 'Hero A', coins: 500, points: 100, level: 1 }
    });
    await hRef.update({ parentUids: [GOOGLE_PARENT.uid, TABLET.uid], parentEmails: ['parent@example.com'] });
    const tabletInvite = await call(GOOGLE_PARENT, 'createInviteToken', {});
    const tabletJoin = await call(TABLET, 'joinHousehold', { deviceId: 'tablet_1', deviceLabel: 'Family Tablet', inviteToken: tabletInvite.inviteToken });
    assert.equal(tabletJoin.role, 'device', 'an anonymous uid in parentUids joins as a device');
    // Uninvited anonymous caller is rejected with permission-denied and writes no member doc
    await rejects(call(KID, 'joinHousehold', { deviceId: 'kid_1', deviceLabel: 'Kid Tablet' }), 'permission-denied', 'uninvited anonymous join');
    assert.equal((await hRef.collection('members').doc(KID.uid).get()).exists, false, 'uninvited caller must not create member doc');
    // Uninvited anonymous caller cannot mint invite tokens
    await rejects(call(KID, 'createInviteToken', {}), 'permission-denied', 'non-parent mints invite token');
    // Verified Google parent can join without an invite token and mint invite tokens
    const gJoin = await call(GOOGLE_PARENT, 'joinHousehold', { deviceId: 'phone_1', deviceLabel: 'Parent Phone' });
    assert.equal(gJoin.role, 'parent', 'a real verified parent listed in parentEmails joins as a parent');
    const UNVERIFIED_PARENT = { uid: 'unverified_parent', email: 'parent@example.com', emailVerified: false, signInProvider: 'google.com' };
    await rejects(call(UNVERIFIED_PARENT, 'joinHousehold', { deviceId: 'unverified_1', deviceLabel: 'Unverified Phone' }), 'permission-denied', 'unverified email cannot bypass invite token');
    const unverifiedInvite = await call(GOOGLE_PARENT, 'createInviteToken', {});
    const uJoin = await call(UNVERIFIED_PARENT, 'joinHousehold', { deviceId: 'unverified_1', deviceLabel: 'Unverified Phone', inviteToken: unverifiedInvite.inviteToken });
    assert.equal(uJoin.role, 'device', 'an unverified email matching parentEmails joins as a device');
    const kidInvite = await call(GOOGLE_PARENT, 'createInviteToken', {});
    assert.ok(kidInvite.inviteToken && kidInvite.inviteToken.length >= 20, 'invite token has >=128 bits entropy');
    // Private invites doc stores only a SHA-256 hash, never the raw secret
    const invitesDoc = (await hRef.collection('private').doc('invites').get()).data();
    assert.equal(JSON.stringify(invitesDoc).includes(kidInvite.inviteToken), false, 'raw invite token must not be stored in Firestore');
    // Joining with an invalid token fails
    await rejects(call(KID, 'joinHousehold', { deviceId: 'kid_1', deviceLabel: 'Kid Tablet', inviteToken: 'wrong-token-value' }), 'permission-denied', 'invalid invite token');
    // Joining with the valid invite token succeeds once
    const kidJoin = await call(KID, 'joinHousehold', { deviceId: 'kid_1', deviceLabel: 'Kid Tablet', inviteToken: kidInvite.inviteToken });
    assert.equal(kidJoin.joined, true);
    assert.equal(kidJoin.alreadyMember, false);
    // Reusing the same single-use invite token from another anonymous UID fails
    const KID2 = { uid: 'anon_kid_2', email: null, emailVerified: false, signInProvider: 'anonymous' };
    await rejects(call(KID2, 'joinHousehold', { deviceId: 'kid_2', deviceLabel: 'Kid 2 Tablet', inviteToken: kidInvite.inviteToken }), 'permission-denied', 'reused invite token');
    assert.equal((await hRef.collection('members').doc(KID2.uid).get()).exists, false, 'reused token must not create member doc');
    // Expired invite token fails
    const expInvite = await call(GOOGLE_PARENT, 'createInviteToken', { ttlMs: 60_000 }, NOW);
    await rejects(call(KID2, 'joinHousehold', { deviceId: 'kid_2', inviteToken: expInvite.inviteToken }, NOW + 60_001), 'permission-denied', 'expired invite token');
    // revokeInviteTokens immediately invalidates active invite tokens
    const revInvite = await call(GOOGLE_PARENT, 'createInviteToken', {}, NOW);
    const revRes = await call(GOOGLE_PARENT, 'revokeInviteTokens', {}, NOW + 100);
    assert.equal(revRes.revoked, true);
    assert.ok(revRes.revokedCount >= 1);
    await rejects(call(KID2, 'joinHousehold', { deviceId: 'kid_2', inviteToken: revInvite.inviteToken }, NOW + 200), 'permission-denied', 'revoked invite token');
    // Concurrent race with one single-use invite token: only one caller succeeds
    const raceInvite = await call(GOOGLE_PARENT, 'createInviteToken', {}, NOW);
    const RACE_A = { uid: 'anon_race_a', email: null, emailVerified: false, signInProvider: 'anonymous' };
    const RACE_B = { uid: 'anon_race_b', email: null, emailVerified: false, signInProvider: 'anonymous' };
    const raceResults = await Promise.allSettled([
      call(RACE_A, 'joinHousehold', { deviceId: 'race_a', inviteToken: raceInvite.inviteToken }, NOW + 500),
      call(RACE_B, 'joinHousehold', { deviceId: 'race_b', inviteToken: raceInvite.inviteToken }, NOW + 500)
    ]);
    assert.equal(raceResults.filter((r) => r.status === 'fulfilled').length, 1, 'exactly one concurrent caller may consume a single-use invite');
    assert.equal(raceResults.filter((r) => r.status === 'rejected').length, 1, 'second concurrent caller must be rejected');
    console.log('  ✅ invite-token enforcement (create, single-use, race, expiry, revoke) verified');
    console.log('  ✅ anonymous creator and unverified accounts are not treated as signed-in parents');

    // --- PIN: first-time setup from the anonymous tablet still works ---
    await call(TABLET, 'setParentPin', { newPin: '2580' });
    await call(TABLET, 'verifyParentPin', { pin: '2580' });
    console.log('  ✅ family tablet can set the first PIN and unlock the Parent Portal with it');

    // Changing an existing PIN needs the current one (a parent session) or a real parent account.
    await rejects(call(KID, 'setParentPin', { newPin: '3579' }), 'permission-denied', 'kid changes PIN');
    await call(TABLET, 'setParentPin', { newPin: '3690' });
    await call(GOOGLE_PARENT, 'setParentPin', { newPin: '2580' });
    console.log('  ✅ only an unlocked session or a signed-in parent can change the PIN');

    // Lockout: 5 wrong guesses lock everyone on an anonymous device, including the creator tablet.
    for (let i = 0; i < 5; i++) {
      await rejects(call(KID, 'verifyParentPin', { pin: '0000' }, NOW + 1000 + i), null, 'wrong PIN');
    }
    await rejects(call(TABLET, 'verifyParentPin', { pin: '2580' }, NOW + 2000), 'resource-exhausted', 'tablet during lockout');
    const g = await call(GOOGLE_PARENT, 'verifyParentPin', { pin: '2580' }, NOW + 2000);
    assert.equal(g.unlocked, true, 'signed-in parent can get past the lockout');
    const after = await call(TABLET, 'verifyParentPin', { pin: '2580' }, NOW + 16 * 60 * 1000);
    assert.equal(after.unlocked, true, 'tablet works again after the 15-minute lockout');
    console.log('  ✅ lockout bypass needs a real parent sign-in; tablet recovers after the lockout');

    // --- grantItem ---
    const T = NOW + 16 * 60 * 1000;
    await call(TABLET, 'upsertCatalog', { kind: 'hq_furniture', itemId: 'gold_throne', title: 'Gold Throne', costCoins: 100 }, T);
    await call(TABLET, 'upsertCatalog', { kind: 'pet_gear', itemId: 'royal_cape', title: 'Royal Cape', costSparks: 40 }, T);

    await rejects(call(KID, 'grantItem', { heroId: 'hero_a', kind: 'badge', itemId: 'gold_throne', reason: 'battle_badge' }, T),
      'failed-precondition', 'paid furniture claimed as a badge');
    await rejects(call(KID, 'grantItem', { heroId: 'hero_a', kind: 'hq_furniture', itemId: 'sofa_free', reason: 'battle_badge' }, T),
      'failed-precondition', 'battle badge reason granting furniture');
    await rejects(call(KID, 'grantItem', { heroId: 'hero_a', kind: 'hq_furniture', itemId: 'gold_throne', reason: 'hq_milestone' }, T),
      'failed-precondition', 'paid furniture as a milestone without grantReasons');
    await rejects(call(KID, 'grantItem', { heroId: 'hero_a', kind: 'pet_gear', itemId: 'royal_cape', reason: 'expedition_drop' }, T),
      'failed-precondition', 'paid gear as an expedition drop');
    await rejects(call(KID, 'grantItem', { heroId: 'hero_a', kind: 'hq_furniture', itemId: 'gold_throne', reason: 'parent_gift' }, T),
      'permission-denied', 'kid uses a parent-only reason');

    const badge = await call(KID, 'grantItem', { heroId: 'hero_a', kind: 'badge', itemId: 'mint_knight_badge', reason: 'battle_badge', uniqueSuffix: 'b1' }, T);
    assert.equal(badge.alreadyDone, false, 'a free badge is granted');
    // A parent can mark a paid item as a milestone reward.
    await call(TABLET, 'upsertCatalog', { kind: 'hq_furniture', itemId: 'gold_throne', title: 'Gold Throne', costCoins: 100, grantReasons: ['hq_milestone', 'bogus'] }, T);
    const cat = (await hRef.collection('catalog').doc('hq_furniture:gold_throne').get()).data();
    assert.deepEqual(cat.grantReasons, ['hq_milestone'], 'unknown grant reasons are dropped');
    const ms = await call(KID, 'grantItem', { heroId: 'hero_a', kind: 'hq_furniture', itemId: 'gold_throne', reason: 'hq_milestone', uniqueSuffix: 'm1' }, T);
    assert.equal(ms.alreadyDone, false, 'milestone furniture listed for hq_milestone is granted');
    console.log('  ✅ kid devices cannot get paid items free through grantItem');

    const starter = await call(KID, 'grantItem', { heroId: 'hero_a', kind: 'pet', itemId: '1', reason: 'starter_pet', uniqueSuffix: 's1' }, T);
    assert.equal(starter.alreadyDone, false);
    await rejects(call(KID, 'grantItem', { heroId: 'hero_a', kind: 'pet', itemId: '4', reason: 'starter_pet', uniqueSuffix: 's2', allowAdditionalStarterSlot: true }, T),
      'failed-precondition', 'second starter pet');
    console.log('  ✅ only one starter pet, whatever the device sends');

    // --- Device revoke by uid ---
    await rejects(call(TABLET, 'revokeDevice', { targetUid: TABLET.uid }, T), 'invalid-argument', 'revoke own device');
    await call(TABLET, 'revokeDevice', { deviceId: 'kid_1' }, T);
    const hAfter = (await hRef.get()).data();
    assert.ok(hAfter.revokedUids.includes(KID.uid), 'revoking a device records its uid');
    await rejects(call(KID, 'joinHousehold', { deviceId: 'kid_new_id', deviceLabel: 'Kid Tablet' }, T), 'permission-denied', 'rejoin with a new deviceId');
    // Even with a fresh anonymous UID and new deviceId, cannot join without a parent-issued invite token
    const FRESH_ANON = { uid: 'anon_fresh_after_revoke', email: null, emailVerified: false, signInProvider: 'anonymous' };
    await rejects(call(FRESH_ANON, 'joinHousehold', { deviceId: 'fresh_dev_1', deviceLabel: 'Fresh Tablet' }, T), 'permission-denied', 'fresh anon join after revoke');
    assert.equal((await hRef.collection('members').doc(FRESH_ANON.uid).get()).exists, false, 'fresh uninvited anon must not create member doc');
    // Parent with active PIN session can also mint an invite token
    const pinSessionInvite = await call(TABLET, 'createInviteToken', {}, T);
    assert.ok(pinSessionInvite.inviteToken, 'unlocked parent PIN session can create invite token');
    // Even with a valid invite token, the revoked UID still cannot rejoin
    await rejects(call(KID, 'joinHousehold', { deviceId: 'kid_new_id', inviteToken: pinSessionInvite.inviteToken }, T), 'permission-denied', 'revoked uid with valid invite');
    await rejects(call(KID, 'recordActivity', { heroId: 'hero_a', activityType: 'habit', activityId: 'brush_teeth' }, T), 'permission-denied', 'revoked device earns');
    console.log('  ✅ a revoked tablet cannot rejoin by changing its deviceId or anonymous UID');

    // --- Acceptance probe: strictMemberReads household rejects uninvited anon-probe-1 ---
    const probeRef = db.collection('households').doc('TEST1234');
    await probeRef.set({
      syncCode: 'TEST1234',
      householdName: 'Probe Family',
      ledgerMode: 'authoritative',
      strictMemberReads: true,
      parentUids: ['parent-google-uid'],
      revokedDeviceIds: [],
      revokedUids: []
    });
    const anonProbe1 = { uid: 'anon-probe-1', email: null, emailVerified: false, signInProvider: 'anonymous' };
    await rejects(
      dispatchLedgerAction(db, anonProbe1, { action: 'joinHousehold', code: 'TEST1234', args: { deviceId: 'probe-device-1' } }, { nowMs: T }),
      'permission-denied',
      'acceptance probe anon-probe-1'
    );
    assert.equal((await probeRef.collection('members').doc('anon-probe-1').get()).exists, false, 'members/anon-probe-1 must not exist');
    console.log('  ✅ acceptance probe TEST1234 / anon-probe-1 rejected without creating member doc');

    // --- Passkeys only for the app's own sites ---
    await rejects(call(TABLET, 'passkeyRegisterBegin', { rpId: 'evil.example', origin: 'https://evil.example' }, T), 'permission-denied', 'passkey on another site');
    await rejects(call(TABLET, 'passkeyRegisterBegin', { rpId: 'littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app', origin: 'https://evil.example' }, T), 'permission-denied', 'origin not matching rpId');
    // The retired static hosts only redirect to App Hosting; github.io is shared by every Pages site of the account.
    await rejects(call(TABLET, 'passkeyRegisterBegin', { rpId: 'little-heroes-quest-8842.web.app', origin: 'https://little-heroes-quest-8842.web.app' }, T), 'permission-denied', 'retired static host');
    await rejects(call(TABLET, 'passkeyRegisterBegin', { rpId: 'recklesswarman.github.io', origin: 'https://recklesswarman.github.io' }, T), 'permission-denied', 'shared github.io host');
    const pk = await call(TABLET, 'passkeyRegisterBegin', { rpId: 'littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app', origin: 'https://littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app' }, T);
    assert.ok(pk, 'passkey registration starts on the app site');
    console.log('  ✅ passkeys only work on the app\'s own sites');

    // --- Balances only move while the household is on the ledger ---
    await hRef.update({ ledgerMode: 'migrating' });
    const frozen = await rejects(call(TABLET, 'recordActivity', { heroId: 'hero_a', activityType: 'habit', activityId: 'brush_teeth' }, T), 'failed-precondition', 'earn while migrating');
    assert.match(frozen.message, /updating/);
    await rejects(call(TABLET, 'purchase', { heroId: 'hero_a', kind: 'hq_furniture', itemId: 'gold_throne', clientUuid: 'p_frozen' }, T), 'failed-precondition', 'buy while migrating');
    await hRef.update({ ledgerMode: 'legacy' });
    await rejects(call(TABLET, 'recordActivity', { heroId: 'hero_a', activityType: 'habit', activityId: 'brush_teeth' }, T), 'failed-precondition', 'earn after a rollback');
    await hRef.update({ ledgerMode: 'authoritative' });
    console.log('  ✅ no earns or purchases while migrating or after a rollback');

    // --- Nightly reconcile checks every pet ---
    const rec = await reconcileWalletIncremental(db, CODE, 'hero_a');
    assert.equal(rec.ok, true, `clean wallet reconciles (${JSON.stringify(rec.drift)})`);
    await hRef.collection('wallets').doc('hero_a').update({ 'pets.1.PET_SPARKS': 999 });
    const rec2 = await reconcileWalletIncremental(db, CODE, 'hero_a');
    assert.equal(rec2.ok, false);
    assert.ok('PET_SPARKS:1' in rec2.drift, 'tampered pet sparks are caught');
    console.log('  ✅ reconcile catches per-pet Sparks drift');

    // --- Setting a level keeps the XP earned into it ---
    const xpInto = 37;
    const lvlWallet = { heroId: 'h', version: 1, balances: { GOLD_POINTS: 0, HABIT_TOKENS: 0, HERO_XP: heroCumFrom(3, xpInto) }, held: { GOLD_POINTS: 0 }, heroLevel: 3, pets: {}, activityCounts: {} };
    const adj = plan('adjust', { wallet: lvlWallet, targetLevel: 5, clientUuid: 'lvl5', now: new Date(T).toISOString(), actor: { uid: 'p' } });
    assert.equal(adj.error, undefined, adj.error);
    const lvlAfter = heroLevelFromCum(adj.walletAfter.balances.HERO_XP);
    assert.deepEqual([lvlAfter.level, lvlAfter.xpIntoLevel], [5, xpInto], 'level set to 5, XP into the level kept');
    console.log('  ✅ parent level edit keeps XP into the level');

    // --- Rules ---
    const anonDb = testEnv.authenticatedContext(TABLET.uid, { firebase: { sign_in_provider: 'anonymous' } }).firestore();
    const googleDb = testEnv.authenticatedContext(GOOGLE_PARENT.uid, {
      email: 'parent@example.com', email_verified: true, firebase: { sign_in_provider: 'google.com' }
    }).firestore();
    await hRef.update({ ledgerMode: 'legacy' });
    await assertFails(updateDoc(doc(anonDb, 'households', CODE), { parentEmails: ['someone@example.com'] }));
    await assertFails(updateDoc(doc(anonDb, 'households', CODE), { parentUids: [TABLET.uid, 'anon_friend'] }));
    await assertSucceeds(updateDoc(doc(anonDb, 'households', CODE), { mealPlan: { monday: 'tacos' } }));
    await assertSucceeds(updateDoc(doc(googleDb, 'households', CODE), { parentEmails: ['parent@example.com', 'other@example.com'] }));
    await hRef.update({ ledgerMode: 'authoritative' });
    await assertFails(updateDoc(doc(googleDb, 'households', CODE), { parentEmails: ['parent@example.com'] }));
    await assertFails(updateDoc(doc(googleDb, 'households', CODE), { revokedDeviceIds: [] }));
    await assertFails(updateDoc(doc(anonDb, 'households', CODE), { petSparkMap: { hero_a: { 1: 999 } } }));
    // Retired flat wardrobe & hero card mirrors must be blocked in authoritative mode (top-level and stateSnapshot).
    const flatWardrobeSamples = {
      equippedGearMap: { '1': 'cowl_hero' },
      equippedPetGear: 'cowl_hero',
      equippedPetGearSlots: { '1': { hat: 'Hero Cowl' } },
      equippedPetGearMap: { '1': { masks: 'cowl_hero' } },
      customGearDyesMap: { '1': { head: '#ff0000' } },
      savedHeroCards: [{ id: 'card_1', title: 'Test Card' }]
    };
    for (const [k, v] of Object.entries(flatWardrobeSamples)) {
      await assertFails(updateDoc(doc(googleDb, 'households', CODE), { [k]: v }));
      await assertFails(updateDoc(doc(anonDb, 'households', CODE), { [k]: v }));
      await assertFails(updateDoc(doc(googleDb, 'households', CODE), { stateSnapshot: { [k]: v } }));
    }
    await assertSucceeds(updateDoc(doc(googleDb, 'households', CODE), { mealPlan: { tuesday: 'pasta' } }));
    console.log('  ✅ rules: anonymous tablets cannot edit parent lists; nobody can write ledger or flat wardrobe/card mirrors on the ledger');

    // --- Co-parent invites: addParent, verified email reconciliation, and removeParent ---
    await rejects(
      call(KID, 'addParent', { email: 'coparent@example.com', displayName: 'Co-Parent' }, T),
      'permission-denied',
      'kid cannot add a parent'
    );
    // The shared tablet has an unlocked PIN session, but it is not a parent's own account.
    await rejects(
      call(TABLET, 'addParent', { email: 'attacker@example.com', displayName: 'Attacker', role: 'owner' }, T),
      'permission-denied',
      'anonymous tablet with the PIN cannot add a parent'
    );
    await call(GOOGLE_PARENT, 'verifyParentPin', { pin: '2580' }, T);
    const added = await call(GOOGLE_PARENT, 'addParent', { email: 'CoParent@Example.com', displayName: 'Co-Parent', role: 'owner' }, T);
    assert.equal(added.added, true);
    assert.equal(added.parent.email, 'coparent@example.com');
    assert.equal(added.parent.uid, null);
    assert.equal(added.parent.status, 'pending');
    assert.equal(added.parent.role, 'admin', 'an invite never creates another owner, whatever the client asks');
    const inviteLink = await db.collection('user_households').doc('email_coparent_example_com').get();
    assert.equal(inviteLink.exists, true, 'addParent indexes user_households/email_<sanitized>');
    assert.equal(inviteLink.data().householdCode, CODE);
    assert.equal(inviteLink.data().userId, undefined, 'the email index carries no userId anyone else could claim');
    const hAfterAdd = (await hRef.get()).data();
    assert.equal(hAfterAdd.parentUids.some((id) => String(id).startsWith('parent_')), false, 'no fabricated parent_* UID');
    assert.equal((hAfterAdd.parentEmails || []).includes('coparent@example.com'), false, 'a pending invite is not in parentEmails (grants nothing in rules)');
    assert.ok((hAfterAdd.pendingParentEmails || []).includes('coparent@example.com'), 'the invite waits in pendingParentEmails');

    // Rules: nobody can write an email index doc or the parent roster from the app.
    const attackerDb = testEnv.authenticatedContext('google_attacker', {
      email: 'attacker@example.com', email_verified: true, firebase: { sign_in_provider: 'google.com' }
    }).firestore();
    await assertFails(setDoc(doc(attackerDb, 'user_households', 'email_victim_example_com'), {
      email: 'attacker@example.com', userId: 'google_attacker', householdCode: 'EVIL1234', updatedAt: new Date().toISOString()
    }));
    await assertFails(setDoc(doc(attackerDb, 'user_households', 'email_attacker_example_com'), {
      email: 'attacker@example.com', userId: 'google_attacker', householdCode: 'EVIL1234', updatedAt: new Date().toISOString()
    }));
    // A verified-email attacker cannot create, update, or delete another user's uid-keyed link.
    const crossUidCreateErr = await assertFails(setDoc(doc(attackerDb, 'user_households', 'uid_victim'), {
      email: 'attacker@example.com', userId: 'google_attacker', householdCode: 'EVIL1234', updatedAt: new Date().toISOString()
    }));
    assert.equal(crossUidCreateErr.code, 'permission-denied', 'cross-UID create must fail with permission-denied');
    // Even if a document at uid_victim carries the attacker's userId/email, update and delete must fail.
    await db.collection('user_households').doc('uid_victim').set({
      email: 'attacker@example.com', userId: 'google_attacker', householdCode: 'EVIL1234', updatedAt: new Date().toISOString()
    });
    const crossUidUpdateErr = await assertFails(updateDoc(doc(attackerDb, 'user_households', 'uid_victim'), {
      householdCode: 'EVIL5678', updatedAt: new Date().toISOString()
    }));
    assert.equal(crossUidUpdateErr.code, 'permission-denied', 'cross-UID update must fail with permission-denied');
    const crossUidDeleteErr = await assertFails(deleteDoc(doc(attackerDb, 'user_households', 'uid_victim')));
    assert.equal(crossUidDeleteErr.code, 'permission-denied', 'cross-UID delete must fail with permission-denied');
    await db.collection('user_households').doc('uid_victim').delete();
    // A parent's own uid-keyed link still works from the app.
    await assertSucceeds(setDoc(doc(attackerDb, 'user_households', 'google_attacker'), {
      email: 'attacker@example.com', userId: 'google_attacker', householdCode: 'EVIL1234', updatedAt: new Date().toISOString()
    }));
    // Verified-email getDoc on the user's own server-created email_* invite document still works.
    await db.collection('user_households').doc('email_attacker_example_com').set({
      email: 'attacker@example.com', householdCode: CODE, updatedAt: new Date().toISOString()
    });
    const attackerEmailSnap = await assertSucceeds(getDoc(doc(attackerDb, 'user_households', 'email_attacker_example_com')));
    assert.equal(attackerEmailSnap.data().householdCode, CODE, 'verified-email user can read own email_* invite doc');
    await assertFails(getDoc(doc(attackerDb, 'user_households', 'email_coparent_example_com')));
    await db.collection('user_households').doc('email_attacker_example_com').delete();
    await assertFails(updateDoc(doc(googleDb, 'households', CODE), { parents: [] }));
    await assertFails(updateDoc(doc(googleDb, 'households', CODE), { pendingParentEmails: ['someone@example.com'] }));
    await assertFails(updateDoc(doc(googleDb, 'households', CODE), { revokedUids: [] }));
    console.log('  ✅ rules: email index docs and the parent roster are server-only');

    const CO_PARENT = { uid: 'google_coparent', email: 'coparent@example.com', emailVerified: true, signInProvider: 'google.com' };
    const cpJoin = await call(CO_PARENT, 'joinHousehold', { deviceId: 'cp_phone_1', deviceLabel: 'Co-Parent Phone' }, T);
    assert.equal(cpJoin.role, 'parent', 'invited co-parent with verified email joins as parent');
    const hAfterCpJoin = (await hRef.get()).data();
    assert.ok(hAfterCpJoin.parentUids.includes(CO_PARENT.uid), 'co-parent real UID reconciled into parentUids');
    assert.ok(hAfterCpJoin.parentEmails.includes('coparent@example.com'), 'accepting moves the email into parentEmails');
    assert.equal((hAfterCpJoin.pendingParentEmails || []).includes('coparent@example.com'), false, 'and out of pendingParentEmails');

    // A co-parent cannot remove the owner.
    await call(CO_PARENT, 'verifyParentPin', { pin: '2580' }, T);
    await rejects(
      call(CO_PARENT, 'removeParent', { uid: GOOGLE_PARENT.uid, email: 'parent@example.com' }, T),
      'permission-denied',
      'co-parent removes the owner'
    );

    const removed = await call(GOOGLE_PARENT, 'removeParent', { uid: CO_PARENT.uid, email: 'coparent@example.com' }, T);
    assert.equal(removed.removed, true);
    assert.equal((await hRef.collection('members').doc(CO_PARENT.uid).get()).exists, false, 'removed co-parent member doc deleted');
    assert.equal((await db.collection('user_households').doc('email_coparent_example_com').get()).exists, false, 'removed co-parent email index deleted');
    assert.ok((await hRef.get()).data().revokedUids.includes(CO_PARENT.uid), 'removed co-parent uid is revoked');
    await rejects(
      call(CO_PARENT, 'joinHousehold', { deviceId: 'cp_phone_1', deviceLabel: 'Co-Parent Phone' }, T),
      'permission-denied',
      'removed co-parent rejoins with the code'
    );

    // Inviting them again lifts the removal.
    await call(GOOGLE_PARENT, 'addParent', { email: 'coparent@example.com', displayName: 'Co-Parent' }, T);
    const cpRejoin = await call(CO_PARENT, 'joinHousehold', { deviceId: 'cp_phone_1', deviceLabel: 'Co-Parent Phone' }, T);
    assert.equal(cpRejoin.role, 'parent', 'a re-invited co-parent joins as a parent again');
    assert.equal((await hRef.get()).data().revokedUids.includes(CO_PARENT.uid), false, 'and is no longer revoked');
    console.log('  ✅ server-managed addParent, email reconciliation, owner protection and removeParent verified on emulator');

    console.log('🎉 Ledger security suite passed.');
  } finally {
    await testEnv.cleanup();
  }
}

run().then(() => process.exit(0)).catch((err) => {
  console.error('❌ Ledger security suite failed:', err);
  process.exit(1);
});
