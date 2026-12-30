/**
 * scratch/verify_ledger_bridge_contract.mjs
 *
 * End-to-end contract check between the app and the ledger server.
 * Drives the real store methods in authoritative mode, and forwards every
 * ledgerClient payload straight into dispatchLedgerAction on the Firestore
 * emulator. Fails if the server rejects any call for its shape (unknown action,
 * missing or wrong argument), and checks the main money flows actually move
 * balances: earn, task approve/reject, reward request/approve/reject,
 * purchase, consume, spend and parent adjust.
 *
 * Run inside `firebase emulators:exec --only firestore`.
 */
import './_require_firestore_emulator.mjs'; // must stay first: refuses to run outside the emulator
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { walletService } from '../src/services/walletService.js';
import { ledgerClient } from '../src/services/ledgerClient.js';
import { store } from '../src/state/store.js';
import { addMissingRewardRules, dropRewardRule, saveRewardAmount, setRewardRuleReaderForTest } from '../src/services/rewardRules.js';
import { findMissingGifts, giveAgain, kidsStillWaiting, setGiftReaderForTest } from '../src/services/giveAgain.js';
import { kidsWithoutGift } from '../src/utils/giftDelivery.js';
import { HYGIENE_BOSSES } from '../src/data/hygieneBossesData.js';
import { buildRewardRules } from '../scripts/ledger/seed_ledger.mjs';
import { recordWorkoutCompletion } from '../src/state/workflows/workoutWorkflow.js';
import { applyBuffPercent, buffPercentFromObserved } from '../shared/ledger/curves.js';

const ledgerRequire = createRequire(new URL('../functions-ledger/package.json', import.meta.url));
const { initializeApp } = ledgerRequire('firebase-admin/app');
const { getFirestore } = ledgerRequire('firebase-admin/firestore');
const { dispatchLedgerAction } = ledgerRequire('./lib/handler.js');

const PROJECT_ID = 'little-heroes-quest-8842';
const [HOST, PORT] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
const CODE = 'BRIDGE01';
// The parent uses the same anonymous tablet as the kids, unlocked with the PIN.
const TABLET = { uid: 'anon_family_tablet', email: null, emailVerified: false, signInProvider: 'anonymous' };
const SETUP_PARENT = { uid: 'uid_parent', email: 'parent@example.com', emailVerified: true, signInProvider: 'google.com' };

// Errors that mean the request itself was malformed for the server.
function isShapeError(err) {
  const code = String(err?.code || '');
  return code === 'invalid-argument' || code === 'functions/invalid-argument';
}

async function run() {
  console.log(`🧪 Running app ↔ ledger contract suite against ${HOST}:${PORT}...`);
  const testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { host: HOST, port: Number(PORT) || 8080, rules: readFileSync('firestore.rules', 'utf8') }
  });
  await testEnv.clearFirestore();
  const db = getFirestore(initializeApp({ projectId: PROJECT_ID }, 'bridge-contract-admin'));
  const hRef = db.collection('households').doc(CODE);

  try {
    // --- Seed a household the way production looks after a correct cutover ---
    await dispatchLedgerAction(db, SETUP_PARENT, {
      action: 'createHousehold',
      code: CODE,
      args: { name: 'Bridge Family', timeZone: 'America/New_York', firstHero: { id: 'hero_a', name: 'Hero A', coins: 500, points: 300, level: 1 } }
    });
    const { inviteToken: tabletInvite } = await dispatchLedgerAction(db, SETUP_PARENT, { action: 'createInviteToken', code: CODE, args: {} });
    await dispatchLedgerAction(db, TABLET, { action: 'joinHousehold', code: CODE, args: { deviceId: 'tablet_1', deviceLabel: 'Family Tablet', inviteToken: tabletInvite } });
    await dispatchLedgerAction(db, SETUP_PARENT, { action: 'setParentPin', code: CODE, args: { newPin: '2580' } });
    await dispatchLedgerAction(db, TABLET, { action: 'verifyParentPin', code: CODE, args: { pin: '2580' } });
    await hRef.update({ ledgerMode: 'authoritative' });

    const parent = (action, args) => dispatchLedgerAction(db, TABLET, { action, code: CODE, args });
    await parent('upsertRewardRules', { activityType: 'habit', activityId: 'brush_teeth', tokens: 10, xp: 10, points: 5 });
    await parent('upsertRewardRules', { activityType: 'task', activityId: 'clean_room', tokens: 10, xp: 10, points: 5, approvalGated: true });
    await parent('upsertCatalog', { kind: 'pet', itemId: '2', title: 'Pet 2', costCoins: 50 });
    await parent('upsertCatalog', { kind: 'reward', itemId: 'screen_time_30', title: '30 Mins Screen Time', costPoints: 50 });
    await parent('upsertCatalog', { kind: 'treat', itemId: 'star_berry', title: 'Cosmic Starberry', costCoins: 10 });
    await parent('upsertCatalog', { kind: 'fee', itemId: 'feed_single_pet', title: 'Feed', costCoins: 2 });

    // --- Point the real client at the emulator ---
    const results = [];
    ledgerClient._resetForTest();
    ledgerClient.setActiveHouseholdCode(CODE);
    ledgerClient.setCallableForTest(async (payload) => {
      try {
        const res = await dispatchLedgerAction(db, TABLET, payload);
        results.push({ payload, ok: true, res });
        return res;
      } catch (err) {
        results.push({ payload, ok: false, err });
        throw err;
      }
    });

    const wallet = async (heroId = 'hero_a') => (await hRef.collection('wallets').doc(heroId).get()).data();
    const walletRef = hRef.collection('wallets').doc('hero_a');
    const syncSnapshot = async () => {
      const w = await wallet();
      const approvals = (await hRef.collection('approval_requests').get()).docs.map((d) => ({ id: d.id, ...d.data() }));
      walletService.setLedgerMode('authoritative');
      walletService._injectSnapshotForTest({
        wallets: { hero_a: w },
        heroes: [{ id: 'hero_a', name: 'Hero A', activePetId: '1' }],
        approvals,
        inventory: (await hRef.collection('inventory').get()).docs.map((d) => ({ docId: d.id, ...d.data() })),
        fromCache: false
      });
    };
    // Wrapped store methods answer right away and send to the server in the background.
    const op = async (fn) => {
      store.__lastLedgerOp = null;
      const out = await fn();
      await store.__lastLedgerOp?.catch?.(() => {});
      await new Promise((r) => setTimeout(r, 0));
      return out;
    };
    await syncSnapshot();
    const heroA = store.state.heroes[0];
    heroA.id = 'hero_a';
    heroA.activePetId = '1';
    store.state.selectedHero = heroA;
    store.state.parentSettings = { ...(store.state.parentSettings || {}), timeZone: 'America/New_York' };
    // The app only sends what is on its own lists, so the chore has to be there too.
    store.state.taskForest = [
      ...(store.state.taskForest || []).filter((t) => t.id !== 'clean_room'),
      { id: 'clean_room', title: 'Clean Room', zone: 'Task Forest', icon: 'cleaning_services', coins: 10, points: 5, xp: 10, completed: false, pointsApproved: false }
    ];
    // Profile saves go through the rules as the family tablet, like on a real device.
    const tabletDb = testEnv.authenticatedContext(TABLET.uid, { firebase: { sign_in_provider: 'anonymous' } }).firestore();
    const profileWrites = [];
    ledgerClient.updateHeroProfileFields = async (code, heroId, fields) => {
      try {
        const patch = Object.fromEntries(Object.entries(fields || {}).filter(([, v]) => v !== undefined));
        if (!Object.keys(patch).length) return false;
        await tabletDb.collection('households').doc(String(code || CODE).toUpperCase()).collection('heroes').doc(heroId).update(patch);
        profileWrites.push({ heroId, fields, ok: true });
        return true;
      } catch (err) {
        profileWrites.push({ heroId, fields, ok: false, err });
        throw err;
      }
    };

    const start = (await wallet()).balances;

    // Earn: habit pays once per day.
    await op(() => store.toggleHabitIsland('brush_teeth'));
    let w = await wallet();
    // The rule pays 10; a bonus the app gave (a pet's coin boost, say) goes on top, capped at 50%.
    const habitCall = results.find((r) => r.payload.action === 'recordActivity' && r.payload.args.activityType === 'habit');
    assert.ok(habitCall, 'habit reached the server');
    const habitPay = applyBuffPercent(10, buffPercentFromObserved(10, habitCall.payload.args.observedTokens, 50), 50);
    assert.ok(habitPay >= 10 && habitPay <= 15);
    assert.equal(w.balances.HABIT_TOKENS, start.HABIT_TOKENS + habitPay, 'habit pays the rule amount plus the app\'s bonus');
    await op(() => store.toggleHabitIsland('brush_teeth'));
    assert.equal((await wallet()).balances.HABIT_TOKENS, w.balances.HABIT_TOKENS, 'second habit the same day pays nothing');
    console.log('  ✅ recordActivity from the app pays once per day');

    // Gold points wait for a parent: the earn creates a pending points request.
    const pendingFor = async (taskId) => (await hRef.collection('approval_requests').where('status', '==', 'pending').get()).docs
      .map((d) => ({ id: d.id, ...d.data() })).find((r) => r.kind === 'task_points' && r.taskId === taskId);
    await syncSnapshot();
    const habitReq = await pendingFor('morning_brush');
    assert.ok(habitReq, 'habit creates a pending points request');
    const pts = (await wallet()).balances.GOLD_POINTS;
    await op(() => store.approveParentRequest(habitReq.id));
    assert.equal((await wallet()).balances.GOLD_POINTS, pts + 5, 'approving the request pays the points');

    // Task: reject takes the earn back and reopens it for a redo the same day.
    const tokensBeforeTask = (await wallet()).balances.HABIT_TOKENS;
    await op(() => store.toggleTaskForest('clean_room'));
    await syncSnapshot();
    let taskReq = await pendingFor('clean_room');
    assert.ok(taskReq, 'task creates a pending points request');
    const tokensAfterEarn = (await wallet()).balances.HABIT_TOKENS;
    await op(() => store.rejectParentRequest(taskReq.id));
    assert.equal((await hRef.collection('approval_requests').doc(taskReq.id).get()).data().status, 'rejected');
    assert.equal((await wallet()).balances.HABIT_TOKENS, tokensBeforeTask, 'rejected task takes its tokens back');
    assert.ok(tokensAfterEarn >= tokensBeforeTask + 10, 'the task paid at least its rule amount');
    await syncSnapshot();
    await op(() => store.toggleTaskForest('clean_room'));
    assert.equal((await wallet()).balances.HABIT_TOKENS, tokensAfterEarn, 'redo after rejection pays again');
    await syncSnapshot();
    taskReq = await pendingFor('clean_room');
    assert.ok(taskReq, 'redo creates a new pending request');
    await op(() => store.approveParentRequest(taskReq.id));
    assert.equal((await wallet()).balances.GOLD_POINTS, pts + 10, 'approved redo pays the points');
    console.log('  ✅ task approve / reject / redo from the parent panel reach the server');

    // Chore photo proof: single authoritative recordActivity with +5 bonus tokens, +15 XP, +15 sparks,
    // optimistic preservation across immediate walletService.subscribe, and photo metadata on approval_requests.
    await syncSnapshot();
    const tokensBeforePhoto = (await wallet()).balances.HABIT_TOKENS;
    const xpBeforePhoto = (await wallet()).balances.HERO_XP;
    const sparksBeforePhoto = (await wallet()).pets?.['1']?.PET_SPARKS ?? 0;
    const photoTask = store.state.taskForest.find((t) => t.id === 'clean_room');
    const photoUrl = 'https://storage.googleapis.com/little-heroes-quest-8842/proofs/clean_room.jpg';
    const photoOpPromise = (async () => {
      store.__lastLedgerOp = null;
      store.submitChoreWithPhoto({
        task: photoTask,
        photoUrl,
        aiConfidence: 94,
        aiFeedback: 'Room looks spotless and tidy!',
        kidFeedback: 'Awesome work!',
        badgeEarned: 'Photo Master'
      });
      // Immediately after synchronous submission (before server snapshot), optimistic balance & approval survive subscribe.
      assert.equal(walletService.balanceOf('hero_a', 'HABIT_TOKENS'), tokensBeforePhoto + 15, 'optimistic tokens include base + 5 photo bonus immediately');
      assert.equal(walletService.balanceOf('hero_a', 'HERO_XP'), xpBeforePhoto + 25, 'optimistic XP includes base + 15 photo bonus immediately');
      assert.equal(walletService.balanceOf('hero_a', 'PET_SPARKS', '1'), sparksBeforePhoto + 15, 'optimistic pet sparks include +15 photo bonus immediately');
      assert.ok(
        store.state.pendingApprovals.some((r) => r.taskId === 'clean_room' && r.hasPhotoProof && r.photoUrl === photoUrl),
        'optimistic pending approval with photo metadata survives immediate walletService.subscribe'
      );
      await store.__lastLedgerOp?.catch?.(() => {});
      await new Promise((r) => setTimeout(r, 0));
    })();
    await photoOpPromise;

    const walletAfterPhoto = await wallet();
    assert.equal(walletAfterPhoto.balances.HABIT_TOKENS, tokensBeforePhoto + 15, 'photo proof credits base 10 + 5 bonus tokens');
    assert.equal(walletAfterPhoto.balances.HERO_XP, xpBeforePhoto + 25, 'photo proof credits base 10 + 15 bonus XP');
    assert.equal(walletAfterPhoto.pets?.['1']?.PET_SPARKS, sparksBeforePhoto + 15, 'photo proof credits +15 pet sparks');
    await syncSnapshot();
    const photoReq = await pendingFor('clean_room');
    assert.ok(photoReq, 'photo proof creates server approval_requests document');
    assert.equal(photoReq.hasPhotoProof, true, 'server approval persists hasPhotoProof');
    assert.equal(photoReq.photoUrl, photoUrl, 'server approval persists photoUrl');
    assert.equal(photoReq.aiConfidence, 94, 'server approval persists aiConfidence');
    assert.equal(photoReq.aiFeedback, 'Room looks spotless and tidy!', 'server approval persists aiFeedback');
    assert.equal(photoReq.badgeEarned, 'Photo Master', 'server approval persists badgeEarned');
    const syncedApproval = store.state.pendingApprovals.find((r) => r.id === photoReq.id || r.requestId === photoReq.requestId);
    assert.ok(syncedApproval && syncedApproval.hasPhotoProof && syncedApproval.photoUrl === photoUrl, 'synced store approval carries photo metadata');
    await op(() => store.approveParentRequest(photoReq.id));
    console.log('  ✅ submitChoreWithPhoto writes authoritative +5 photo bonus and synced approval metadata');

    // Purchase a pet.
    await syncSnapshot();
    const beforeBuy = (await wallet()).balances.HABIT_TOKENS;
    await op(() => store.buyPet('2'));
    assert.equal((await wallet()).balances.HABIT_TOKENS, beforeBuy - 50, 'pet purchase charges the catalog price');
    console.log('  ✅ purchase charges the server catalog price');

    // Treats: buy then consume.
    await syncSnapshot();
    await op(() => store.buyTreatPack('star_berry'));
    await syncSnapshot();
    const inv = (await hRef.collection('inventory').get()).docs.map((d) => d.data()).find((i) => i.itemId === 'star_berry');
    assert.ok(inv && Number(inv.qty ?? inv.quantity) > 0, 'treat pack lands in inventory');
    await op(() => store.feedPetTreat('1', 'star_berry'));
    console.log('  ✅ treat purchase lands in inventory');

    // Reward: request holds points, reject releases, request + approve captures.
    await syncSnapshot();
    const pts0 = (await wallet()).balances.GOLD_POINTS;
    await op(() => store.redeemRealLifeReward('screen_time_30'));
    await syncSnapshot();
    let rewardReq = (await hRef.collection('approval_requests').where('status', '==', 'pending').get()).docs
      .map((d) => ({ id: d.id, ...d.data() })).find((r) => r.kind === 'reward' || r.holdId);
    assert.ok(rewardReq, 'reward request creates a pending request with a hold');
    await op(() => store.rejectParentRequest(rewardReq.id));
    assert.equal((await wallet()).balances.GOLD_POINTS, pts0, 'rejected reward returns the points');
    await op(() => store.redeemRealLifeReward('screen_time_30'));
    await syncSnapshot();
    rewardReq = (await hRef.collection('approval_requests').where('status', '==', 'pending').get()).docs
      .map((d) => ({ id: d.id, ...d.data() })).find((r) => r.kind === 'reward' || r.holdId);
    await op(() => store.approveParentRequest(rewardReq.id));
    assert.equal((await wallet()).balances.GOLD_POINTS, pts0 - 50, 'approved reward spends the points');
    console.log('  ✅ reward request / approve / reject from the app reach the server');

    // Reward heroIds targeting: web edits sync to catalog, server enforces eligibility,
    // price-only updates preserve targeting, and clearing writes [] so all kids can redeem again.
    {
      await parent('openWallet', { heroId: 'hero_b', name: 'Hero B', starting: { points: 100, coins: 0, level: 1 } });
      const prevHeroes = store.state.heroes;
      store.state.heroes = [heroA, { ...heroA, id: 'hero_b', name: 'Hero B', points: 100 }];
      store.state.realLifeRewards = [
        ...(store.state.realLifeRewards || []).filter((r) => r.id !== 'screen_time_30'),
        { id: 'screen_time_30', title: '30 Mins Screen Time', costPoints: 50, category: 'Privilege' }
      ];

      assert.equal(await op(() => store.setRealLifeRewardHeroIds('screen_time_30', ['hero_b'])), true);
      const restrictedCat = (await hRef.collection('catalog').doc('reward:screen_time_30').get()).data();
      assert.deepEqual(restrictedCat.heroIds, ['hero_b'], 'setRealLifeRewardHeroIds persists heroIds to ledger catalog');

      // Ineligible hero_a is refused server-side with no hold or approval request.
      const heldBefore = (await wallet('hero_a')).held.GOLD_POINTS;
      await assert.rejects(
        dispatchLedgerAction(db, TABLET, {
          action: 'requestReward',
          code: CODE,
          args: { heroId: 'hero_a', rewardId: 'screen_time_30', requestId: 'rw_ineligible_hero_a' }
        }),
        /not available for this hero/,
        'server rejects requestReward for ineligible hero'
      );
      assert.equal((await wallet('hero_a')).held.GOLD_POINTS, heldBefore, 'rejected ineligible request holds no points');
      assert.equal((await hRef.collection('approval_requests').doc('rw_ineligible_hero_a').get()).exists, false, 'rejected ineligible request creates no approval');

      // Price-only update omits heroIds and preserves saved targeting.
      await op(() => store.updateRealLifeRewardPrice('screen_time_30', 55));
      const afterPriceCat = (await hRef.collection('catalog').doc('reward:screen_time_30').get()).data();
      assert.equal(afterPriceCat.costPoints, 55, 'price update updates costPoints');
      assert.deepEqual(afterPriceCat.heroIds, ['hero_b'], 'price-only update preserves saved heroIds');

      // Eligible hero_b can request the targeted reward.
      await dispatchLedgerAction(db, TABLET, {
        action: 'requestReward',
        code: CODE,
        args: { heroId: 'hero_b', rewardId: 'screen_time_30', requestId: 'rw_eligible_hero_b' }
      });
      assert.equal((await wallet('hero_b')).held.GOLD_POINTS, 55, 'eligible hero_b places hold on targeted reward');
      await parent('rejectReward', { requestId: 'rw_eligible_hero_b' });

      // Clearing targeting writes [] so { merge: true } removes old restrictions.
      assert.equal(await op(() => store.setRealLifeRewardHeroIds('screen_time_30', [])), true);
      const clearedCat = (await hRef.collection('catalog').doc('reward:screen_time_30').get()).data();
      assert.deepEqual(clearedCat.heroIds, [], 'clearing targeting persists empty heroIds array');

      // Previously ineligible hero_a can now request the reward.
      await dispatchLedgerAction(db, TABLET, {
        action: 'requestReward',
        code: CODE,
        args: { heroId: 'hero_a', rewardId: 'screen_time_30', requestId: 'rw_cleared_hero_a' }
      });
      await parent('rejectReward', { requestId: 'rw_cleared_hero_a' });

      store.state.heroes = prevHeroes;
      console.log('  ✅ reward heroIds targeting syncs to catalog, enforces eligibility, survives price edits, and clears cleanly');
    }

    // Parent edit: adjust to new balances and level.
    await syncSnapshot();
    if (typeof store.editHero === 'function') {
      await op(() => store.editHero('hero_a', { coins: 777, points: 123, level: 3 }));
      w = await wallet();
      assert.equal(w.balances.HABIT_TOKENS, 777, 'parent edit sets tokens');
      assert.equal(w.balances.GOLD_POINTS, 123, 'parent edit sets points');
      assert.equal(w.heroLevel, 3, 'parent edit sets level');
      console.log('  ✅ parent edit adjusts balances and level');
    }

    // Games, quizzes and exercises: the coins the app shows are the coins the server keeps.
    {
      // A household seeded before this change still has the old arcade rule.
      await hRef.collection('reward_rules').doc('arcade').set({ ruleId: 'arcade', activityType: 'arcade', tokens: 5, sparks: 5, dailyCap: 10, maxBuffPercent: 200, active: true, source: 'seed_v1' });
      const gained = async (fn, calls = 1) => {
        await syncSnapshot();
        const a = await wallet();
        const sent = results.length;
        await op(fn);
        for (let i = 0; i < 200 && results.length < sent + calls; i += 1) await new Promise((r) => setTimeout(r, 10));
        const failed = results.slice(sent).filter((r) => !r.ok);
        assert.deepEqual(failed.map((r) => r.err.message), [], 'the server accepts it');
        const b = await wallet();
        return {
          coins: b.balances.HABIT_TOKENS - a.balances.HABIT_TOKENS - 50 * (b.heroLevel - a.heroLevel),
          xp: b.balances.HERO_XP - a.balances.HERO_XP,
          sparks: (b.pets['1']?.PET_SPARKS || 0) - (a.pets['1']?.PET_SPARKS || 0),
          petXp: (b.pets['1']?.PET_XP || 0) - (a.pets['1']?.PET_XP || 0)
        };
      };
      // A new day: nothing earned from games yet, here or on the server.
      const freshDay = async () => {
        await walletRef.update({ 'activityCounts.game_coins': null });
        for (const h of [store.state.selectedHero, ...store.state.heroes]) h.arcadeCoinsEarnedToday = 0;
      };
      for (const [game, coins] of [['treat_catcher', 50], ['memory_match', 25], ['color_dash', 45], ['echo_match', 44], ['disco_challenge', 30], ['disco_confetti', 5]]) {
        await freshDay();
        assert.equal((await gained(() => store.awardDancePartyRewards(coins, game))).coins, coins, `${game} coins are kept`);
      }
      await freshDay();
      assert.equal((await gained(() => store.awardDancePartyRewards(40, 'memory_match'))).coins, 25, 'a game never pays more than its most');
      const quiz = await gained(() => store.awardWorldMapRewards(25, 20, 'world_quiz_math'));
      assert.deepEqual([quiz.coins, quiz.xp], [25, 20], 'map quiz coins and XP are kept');
      assert.deepEqual(await gained(() => store.addXP(17)), { coins: 0, xp: 17, sparks: 0, petXp: 0 }, 'XP is saved as XP, not coins');

      // Quick games and big arcade games share 50 coins a day; arcade rounds also pay the pet's Sparks.
      await freshDay();
      let arcade = (await gained(() => store.awardDancePartyRewards(30, 'disco_challenge'))).coins;
      store.isScreenTimeLocked = () => false; // whatever time the test runs
      for (let i = 0; i < 3; i += 1) {
        let shown;
        const got = await gained(() => { shown = store.recordArcadeResult('dino_run', 1000); });
        assert.deepEqual([got.coins, got.sparks], [shown.coinsWon, shown.sparksWon], 'an arcade round keeps what it shows');
        arcade += got.coins;
      }
      assert.equal(arcade, 50, 'all games together stop at 50 coins a day');
      assert.equal(store.getGameCoinsLeft(), 0, 'the app knows there are none left');
      assert.equal((await gained(() => store.awardDancePartyRewards(25, 'memory_match'), 0)).coins, 0, 'a quick game after that pays nothing');
      // A tablet that has not heard yet asks anyway: no error, and no coins.
      const late = await dispatchLedgerAction(db, TABLET, { action: 'recordActivity', code: CODE, args: { heroId: 'hero_a', activityType: 'dance_party', activityId: 'memory_match', cycleId: 'late', requestedTokens: 25 } });
      assert.equal(late.alreadyPaidToday, true, 'the server says today is paid');
      // Coins earned on another tablet count here too.
      for (const h of [store.state.selectedHero, ...store.state.heroes]) h.arcadeCoinsEarnedToday = 0;
      await syncSnapshot();
      await op(() => store.addXP(1));
      assert.equal(store.getGameCoinsLeft(), 0, "the app picks up today's game coins from the server");
      const pushy = await dispatchLedgerAction(db, TABLET, { action: 'recordActivity', code: CODE, args: { heroId: 'hero_a', activityType: 'arcade', activityId: 'dino_run', cycleId: 'pushy', requestedTokens: 15 } });
      assert.equal(pushy.txnDoc?.delta?.HABIT_TOKENS ?? 0, 0, 'and the server holds that limit itself');

      // Exercises: once a day each, and the circuit pays for the ones still left.
      const one = await gained(() => recordWorkoutCompletion(store, 'velociraptor_run', 60, 50, 15));
      assert.deepEqual([one.coins, one.sparks, one.petXp], [50, 15, 90], 'an exercise keeps its coins, Sparks and pet XP');
      // Another tablet that has not heard about it yet tries again: the server says no.
      const logs = store.state.taskCompletionLogs;
      store.state.taskCompletionLogs = [];
      assert.equal((await gained(() => recordWorkoutCompletion(store, 'velociraptor_run', 60, 50, 15))).coins, 0, 'the server pays an exercise once a day');
      store.state.taskCompletionLogs = logs;
      assert.equal((await gained(() => recordWorkoutCompletion(store, 'circuit_full', 480, 400, 120), 7)).coins, 350, 'the circuit pays for the other seven');

      // After the day's last paid quiz, playing on is fine and pays nothing.
      const { day } = (await wallet()).activityCounts.world_map;
      await walletRef.update({ 'activityCounts.world_map': { day, count: 20 } });
      assert.equal((await gained(() => store.awardWorldMapRewards(25, 20, 'world_quiz_math'))).coins, 0, 'the 21st quiz pays nothing');
      assert.equal(walletService.balanceOf('hero_a', 'HABIT_TOKENS'), (await wallet()).balances.HABIT_TOKENS, 'and the app does not show coins that were not paid');

      await walletRef.update({ 'activityCounts.world_map': null });

      // A parent's own rule wins, and one that is off stays off.
      await parent('upsertRewardRules', { activityType: 'world_map', tokens: 3, xp: 0 });
      assert.equal((await gained(() => store.awardWorldMapRewards(25, 20, 'world_quiz_math'))).coins, 3, "a parent's rule wins");
      console.log('  ✅ games, quizzes and exercises keep the coins they show, within the daily limits');
    }

    // The amounts a parent chooses are the amounts the kid gets.
    {
      setRewardRuleReaderForTest(async (ids) => new Map((await Promise.all(ids.map((id) => hRef.collection('reward_rules').doc(id).get())))
        .filter((d) => d.exists).map((d) => [d.id, d.data()])));
      store.isParentUnlocked = () => true;
      for (const rule of buildRewardRules({}).filter((r) => ['toothbrush_battle', 'world_chest', 'custom_landmark'].includes(r.activityType))) {
        await hRef.collection('reward_rules').doc(rule.ruleId).set(rule);
      }
      // Does it as the kid, says yes as the parent, and tells what each of the two brought.
      const paid = async (type, id, requestTaskId, extra = {}) => {
        const before = (await wallet());
        await ledgerClient.run('recordActivity', { heroId: 'hero_a', activityType: type, activityId: id, petId: '1', taskId: id, cycleId: `amounts_${type}_${id}`, ...extra });
        const after = await wallet();
        const request = await pendingFor(requestTaskId);
        assert.ok(request, `${type} ${id} waits for a parent`);
        await parent('approveTaskPoints', { requestId: request.id });
        return [
          after.balances.HABIT_TOKENS - before.balances.HABIT_TOKENS - 50 * (after.heroLevel - before.heroLevel),
          (await wallet()).balances.GOLD_POINTS - before.balances.GOLD_POINTS
        ];
      };
      await parent('upsertRewardRules', { activityType: 'habit', activityId: 'amount_habit', tokens: 10, xp: 0, points: 5, dailyCap: 0 });
      await parent('upsertRewardRules', { activityType: 'task', activityId: 'amount_chore', tokens: 10, xp: 0, points: 5, dailyCap: 0, approvalGated: true });
      await saveRewardAmount('amount_habit', 'coins', 21, { habit: { id: 'amount_habit' } });
      await saveRewardAmount('amount_habit', 'points', 8, { habit: { id: 'amount_habit' } });
      await saveRewardAmount('amount_chore', 'coins', 33, { chore: { id: 'amount_chore' } });
      await saveRewardAmount('amount_chore', 'points', 44, { chore: { id: 'amount_chore' } });
      await saveRewardAmount('toothbrush_adventure_battle', 'coins', 62);
      await saveRewardAmount('toothbrush_adventure_battle', 'points', 9);
      assert.deepEqual(await paid('habit', 'amount_habit', 'amount_habit'), [21, 8], 'a habit pays what the parent set');
      assert.deepEqual(await paid('task', 'amount_chore', 'amount_chore'), [33, 44], 'a chore pays what the parent set');
      const battle = await paid('toothbrush_battle', HYGIENE_BOSSES[0].id, 'bedtime_brush', { taskId: 'bedtime_brush' });
      assert.deepEqual(battle, [62, 9], 'a battle pays what the parent set');

      // A villain a parent made: the rule the app writes is the one the server pays by.
      store.state.parentCustomBosses = [{ id: 'villain_amount', name: 'Crumb Goblin', rewardCoins: 95 }];
      await addMissingRewardRules();
      const [ofVillain, ofAll] = await Promise.all(['toothbrush_battle:villain_amount', 'toothbrush_battle'].map(async (id) => (await hRef.collection('reward_rules').doc(id).get()).data()));
      assert.equal(ofVillain.tokens, 95);
      for (const field of ['xp', 'sparks', 'points', 'dailyCap', 'maxBuffPercent', 'approvalGated', 'active']) assert.equal(ofVillain[field], ofAll[field], `${field} is as in all battles`);
      // This kid brushed this morning in an earlier test, so it has to be a new morning.
      for (const claim of (await hRef.collection('daily_claims').get()).docs) if (claim.data().lockKey === 'morning_brush') await claim.ref.delete();
      assert.deepEqual(await paid('toothbrush_battle', 'villain_amount', 'morning_brush', { taskId: 'morning_brush' }), [95, 9], 'a homemade villain pays what the parent chose');
      store.state.parentCustomBosses = [];

      const map = store.getWorldAdventureMapState();
      map.parentHiddenChests = [{ id: 'chest_amount', rewardCoins: 120, rewardSparks: 40 }];
      map.customLandmarks = [{ id: 'landmark_amount', rewardCoins: 85, rewardSparks: 20 }];
      await addMissingRewardRules();
      assert.deepEqual(await paid('world_chest', 'chest_amount', 'chest_amount'), [120, 60], 'a chest pays what the parent set');
      assert.deepEqual(await paid('custom_landmark', 'landmark_amount', 'landmark_amount'), [85, 43], 'a landmark pays what the parent set');
      store.getWorldAdventureMapState().parentHiddenChests = [];
      await dropRewardRule('world_chest', 'chest_amount');
      await assert.rejects(
        ledgerClient.run('recordActivity', { heroId: 'hero_a', activityType: 'world_chest', activityId: 'chest_amount', cycleId: 'after_removal' }),
        /inactive reward rule/, 'a removed chest pays nothing'
      );

      // A chore made on the parent page: refused without a rule, paid with it, refused again once it is removed.
      store.addNewTask({ title: 'Rake leaves', zone: 'Task Forest', coins: '27', points: '11' });
      const chore = store.getState().taskForest.at(-1).id;
      const rake = (cycleId) => ledgerClient.run('recordActivity', { heroId: 'hero_a', activityType: 'task', activityId: chore, taskId: chore, cycleId });
      await assert.rejects(rake('before_rule'), /Missing reward rule/);
      // What the kid saw: the chore opened again, with an error in place of the coins.
      const notices = [];
      const showNotice = store.showNotice;
      store.showNotice = (notice) => { notices.push(notice); };
      await op(() => store.toggleTaskForest(chore));
      store.showNotice = showNotice;
      assert.deepEqual(notices.map((n) => n.title), ['Hmm, that didn\'t work']);
      assert.equal(store.getState().taskForest.find((t) => t.id === chore).completed, false);
      assert.equal(await pendingFor(chore), undefined);
      await addMissingRewardRules();
      assert.deepEqual(await paid('task', chore, chore), [27, 11], 'a new chore pays what the parent chose');
      const once = (await wallet()).balances;
      await rake(`amounts_task_${chore}`);
      assert.deepEqual((await wallet()).balances, once, 'the same completion pays once');
      assert.equal(await pendingFor(chore), undefined, 'and does not ask the parent again');
      store.deleteTask(chore, 'Task Forest');
      await dropRewardRule('task', chore);
      await assert.rejects(rake('after_removal'), /inactive reward rule/, 'a removed chore pays nothing');
      setRewardRuleReaderForTest();
      console.log('  ✅ habits, chores, battles, chests and landmarks pay the amounts a parent chose');
    }

    // --- The Parent Studio: sold at the parent's price, and each gift given once ---
    {
      const ownedQty = async (itemId) => (await hRef.collection('inventory').where('itemId', '==', itemId).get()).docs
        .reduce((sum, d) => sum + (d.data().qty || 0), 0);
      const catalogOf = async (docId) => (await hRef.collection('catalog').doc(docId).get()).data();
      await parent('adjust', { heroId: 'hero_a', clientUuid: 'studio_money', reason: 'studio test', currency: 'HABIT_TOKENS', amount: 1000 });
      const kinds = ['Weapon', 'Gear', 'Toy', 'Food', 'Furniture'];
      const extras = { Gear: { socket: 'head', category: 'Pet Gear' }, Food: { quantityPerPurchase: 4 }, Furniture: { slot: 'bed' } };
      let price = 31;
      for (const kind of kinds) {
        const id = `studio_shop_${kind.toLowerCase()}`;
        price += 6;
        await syncSnapshot();
        await op(() => store[`publishCustomAI${kind}`]({ id, name: `Shop ${kind}`, deliveryMethod: 'hero_shop', costCoins: price, ...extras[kind] }));
        assert.equal((await catalogOf(`${kind === 'Furniture' ? 'hq_furniture' : 'digital_gear'}:${id}`))?.costCoins, price, `${kind} is in the catalog at the parent's price`);
        assert.equal(await ownedQty(id), 0, `${kind} for the Shop is given to nobody`);
        const before = (await wallet()).balances.HABIT_TOKENS;
        await op(() => (kind === 'Furniture' ? store.unlockHQFurniture(id) : store.buyDigitalGear(id)));
        assert.equal((await wallet()).balances.HABIT_TOKENS, before - price, `${kind} costs the parent's price`);
        assert.equal(await ownedQty(id), 1, `${kind} is the kid's`);
        if (kind === 'Food') assert.equal((await hRef.collection('inventory').doc(`hero_a__${id}`).get()).data().servingsRemaining, 4, 'a pack has the parent\'s number of snacks');

        await syncSnapshot();
        await op(() => store[`deleteCustomAI${kind}`](id));
        assert.equal((await catalogOf(`${kind === 'Furniture' ? 'hq_furniture' : 'digital_gear'}:${id}`)).active, false, `${kind} can't be bought after it is taken back`);
        assert.equal(await ownedQty(id), 1, `the kid keeps the ${kind}`);
      }
      for (const kind of kinds) {
        const id = `studio_gift_${kind.toLowerCase()}`;
        await op(() => store[`publishCustomAI${kind}`]({ id, name: `Gift ${kind}`, deliveryMethod: 'instant_gift', targetChildProfile: 'hero_a', ...extras[kind] }));
        assert.equal(await ownedQty(id), 1, `${kind} is given when the parent publishes it`);
        await syncSnapshot();
        await op(() => store.toggleHabitIsland('drink_water')); // any action puts the server's items on the kid
        assert.ok(!(store.state.selectedHero.inventory || []).includes(id), `${kind} stays a surprise until it is unwrapped`);
        assert.equal(kind === 'Furniture' && store.isHQFurnitureOwnedByHero('hero_a', id), false);

        // A kid's tablet has no parent session.
        const calls = results.length;
        const crate = store.getGiftCratesForHero('hero_a').find((c) => c.item.id === id);
        await op(() => store.openGiftCrate(crate.id, 'hero_a'));
        await op(() => store.openGiftCrate(crate.id, 'hero_a'));
        assert.equal(results.slice(calls).some((r) => r.payload.action === 'grantItem'), false, 'unwrapping asks the server for nothing');
        assert.equal(await ownedQty(id), 1, `${kind} arrives once`);
      }
      // A gift that is still wrapped goes back; one for a habit isn't given yet.
      await op(() => store.publishCustomAIToy({ id: 'studio_wrapped', name: 'Wrapped', deliveryMethod: 'instant_gift', targetChildProfile: 'hero_a' }));
      await syncSnapshot();
      await op(() => store.deleteCustomAIToy('studio_wrapped'));
      assert.equal(await ownedQty('studio_wrapped'), 0, 'a gift nobody unwrapped goes back');
      assert.equal((await catalogOf('studio_item:studio_wrapped')).active, false, 'its own entry is turned off');
      assert.equal(await catalogOf('digital_gear:studio_wrapped'), undefined, 'and no second one is made');
      await op(() => store.publishCustomAIFurniture({ id: 'studio_goal', name: 'Goal', slot: 'bed', deliveryMethod: 'habit_bounty' }));
      assert.equal(await ownedQty('studio_goal'), 0);
      assert.equal(await catalogOf('hq_furniture:studio_goal'), undefined, 'and is not for sale');

      // A magic egg is an egg until it hatches.
      await op(() => store.addCustomAIPet({ id: 'studio_pet', name: 'Comet', targetChildProfile: 'hero_a' }, 'magic_egg'));
      const egg = store.getPetSanctuaryState().unhatchedEggs.find((e) => e.petId === 'studio_pet');
      assert.equal(await ownedQty('studio_pet'), 0, 'the pet is not there yet');
      assert.equal(await ownedQty(egg.id), 1);
      await parent('adjust', { heroId: 'hero_a', clientUuid: 'studio_slots', reason: 'studio test', currency: 'HABIT_TOKENS', amount: 1000 });
      await syncSnapshot();
      await parent('upsertCatalog', { kind: 'habitat_slot', itemId: 'habitat_slot', title: 'Pet place', costCoins: 250 });
      await op(() => store.buyHabitatSlot());
      await op(() => store.hatchMagicEgg(egg.id));
      assert.equal(await ownedQty('studio_pet'), 1, 'hatching brings the pet');
      assert.equal(await ownedQty(egg.id), 0, 'and uses the egg up');

      // Eggs from before this were granted as the pet itself, under the pet's own ID.
      await parent('grantItem', { heroId: 'hero_a', kind: 'pet', itemId: 'studio_old', reason: 'parent_pet', uniqueSuffix: 'parent_pet_hero_a_studio_old' });
      store.getPetSanctuaryState().unhatchedEggs.push({ id: 'studio_old', petId: 'studio_old', petName: 'Old', targetChildProfile: 'all', tapsRemaining: 3 });
      await syncSnapshot();
      await op(() => store.hatchMagicEgg('studio_old'));
      assert.equal(await ownedQty('studio_old'), 1, 'an older egg leaves its pet with the kid');
      assert.ok(store.state.selectedHero.unlockedPetIds.includes('studio_old'));
      assert.equal((await op(() => store.hatchMagicEgg('studio_old'))).success, false, 'and hatches once');

      // An egg for all kids: one each, whoever is selected.
      const others = [{ id: 'hero_egg', name: 'Egg Kid' }];
      await parent('openWallet', { heroId: 'hero_egg', profile: { name: 'Egg Kid' }, starting: {} });
      store.state.heroes.push(others[0]);
      store.addCustomAIPet({ id: 'studio_all', name: 'All', targetChildProfile: 'all' }, 'magic_egg');
      await store.__lastLedgerOp?.catch?.(() => {});
      for (const kid of [store.state.selectedHero, store.state.heroes.find((h) => h.id === others[0].id)]) {
        assert.equal(kid.petSanctuary.unhatchedEggs.filter((e) => e.petId === 'studio_all').length, 1, `${kid.id} has an egg`);
        assert.equal((await hRef.collection('inventory').doc(`${kid.id}__egg_studio_all`).get()).data()?.kind, 'egg', `and the server knows ${kid.id}'s`);
      }
      store.state.heroes = store.state.heroes.filter((h) => h.id !== others[0].id);
      await syncSnapshot();
      console.log('  ✅ the Parent Studio sells at the parent\'s price, and gifts arrive once');
    }

    // --- Give again: a gift that never reached a kid arrives once, wrapped ---
    {
      const inventory = async () => (await hRef.collection('inventory').get()).docs.map((d) => d.data());
      const entries = async (itemId) => (await hRef.collection('ledger_transactions').where('refs.itemId', '==', itemId).get()).docs.map((d) => d.data());
      const reader = async (field, value) => (field ? (await hRef.collection('ledger_transactions').where(field, '==', value).get()).docs.map((d) => d.data()) : inventory());
      setGiftReaderForTest(reader);
      const qtyOf = async (kid, item) => (await hRef.collection('inventory').doc(`${kid}__${item}`).get()).data()?.qty || 0;
      const late = { id: 'hero_late', name: 'Late Kid' };
      const waits = async (id) => { await findMissingGifts(); return kidsStillWaiting(id); };
      const boxOf = async (kid, id) => { await syncSnapshot(); return store.getGiftCratesForHero(kid).filter((c) => c.item.id === id).length; };

      // A kid who came after the gift for everyone.
      await op(() => store.publishCustomAIToy({ id: 'again_toy', name: 'Again Toy', deliveryMethod: 'instant_gift', targetChildProfile: 'all' }));
      await op(() => store.publishCustomAIToy({ id: 'again_shop', name: 'Shop Toy', deliveryMethod: 'hero_shop', costCoins: 5 }));
      assert.deepEqual(await waits('again_toy'), []);
      await parent('openWallet', { heroId: late.id, profile: { name: late.name }, starting: {} });
      store.state.heroes.push(late);
      assert.deepEqual(await waits('again_toy'), ['Late Kid']);
      assert.deepEqual(kidsStillWaiting('again_shop'), [], 'a shop item is no gift');
      assert.equal(await boxOf(late.id, 'again_toy'), 0, 'and until then that kid sees no box');
      const crateId = store.getGiftCratesForHero('hero_a').find((c) => c.item.id === 'again_toy').id;
      await op(() => store.openGiftCrate(crateId, 'hero_a'));
      const coins = (await wallet()).balances;
      await giveAgain('again_toy');
      assert.deepEqual([await qtyOf(late.id, 'again_toy'), await qtyOf('hero_a', 'again_toy')], [1, 1], 'only the kid without it gets it');
      assert.deepEqual([await boxOf(late.id, 'again_toy'), await boxOf('hero_a', 'again_toy')], [1, 0], 'in a wrapped box, and the opened one stays open');
      assert.deepEqual(kidsStillWaiting('again_toy'), []);
      assert.deepEqual((await wallet()).balances, coins, 'no coins move');

      // Given, taken back, given again: it arrives again, also twice, and two phones at once give one.
      const revoke = (n) => parent('revokeItem', { heroId: late.id, itemId: 'again_toy', clientUuid: `test_${n}` });
      for (const n of [1, 2]) {
        await revoke(n);
        assert.deepEqual(await waits('again_toy'), ['Late Kid']);
        const kids = kidsWithoutGift({ id: 'again_toy', deliveryMethod: 'instant_gift' }, [late.id], await inventory(), await entries('again_toy'), await reader('type', 'BACKFILL'));
        const otherPhone = parent('grantItem', { heroId: late.id, kind: 'studio_item', itemId: 'again_toy', reason: 'parent_gift', uniqueSuffix: kids[0].uniqueSuffix });
        await Promise.all([giveAgain('again_toy'), otherPhone]);
        assert.equal(await qtyOf(late.id, 'again_toy'), 1, `round ${n}: one, not two`);
        assert.equal(await boxOf(late.id, 'again_toy'), 1);
      }

      // An old gift that never arrived, and its box is gone. A snack comes with its bites, once.
      store.state.parentCustomFood.push({ id: 'again_soup', name: 'Old Soup', deliveryMethod: 'instant_gift', targetChildProfile: late.id, quantityPerPurchase: 4 });
      assert.deepEqual(await waits('again_soup'), ['Late Kid']);
      await giveAgain('again_soup');
      await giveAgain('again_soup');
      const soup = async () => (await hRef.collection('inventory').doc(`${late.id}__again_soup`).get()).data();
      assert.equal((await soup()).servingsRemaining, 4);
      assert.equal(await boxOf(late.id, 'again_soup'), 1);
      for (let i = 0; i < 4; i++) await parent('consume', { heroId: late.id, itemId: 'again_soup', quantity: 1, petId: '1', clientUuid: `soup_${i}` });
      assert.ok(!(await soup())?.servingsRemaining, 'eaten up');
      assert.deepEqual(await waits('again_soup'), [], 'and an eaten snack did arrive');

      // Offline: nothing is said, and a try that fails leaves the kid without an empty box.
      await revoke(3);
      await findMissingGifts();
      const send = (fail) => ledgerClient.setCallableForTest(async (payload) => {
        if (fail) throw Object.assign(new Error('offline'), { code: 'unavailable' });
        return dispatchLedgerAction(db, TABLET, payload);
      });
      send(true);
      await assert.rejects(giveAgain('again_toy'));
      assert.equal(await boxOf(late.id, 'again_toy'), 0);
      assert.deepEqual(kidsStillWaiting('again_toy'), ['Late Kid'], 'it can be tried again');
      send(false);
      await giveAgain('again_toy');
      assert.deepEqual([await qtyOf(late.id, 'again_toy'), await boxOf(late.id, 'again_toy')], [1, 1]);
      setGiftReaderForTest(async () => { throw new Error('offline'); });
      assert.deepEqual(await waits('again_toy'), [], 'without the server, no gift is called missing');
      setGiftReaderForTest();
      ledgerClient.setCallableForTest(async (payload) => {
        try {
          const res = await dispatchLedgerAction(db, TABLET, payload);
          results.push({ payload, ok: true, res });
          return res;
        } catch (err) {
          results.push({ payload, ok: false, err });
          throw err;
        }
      });
      store.state.heroes = store.state.heroes.filter((h) => h.id !== late.id);
      await syncSnapshot();
      console.log('  ✅ a gift that never arrived is given again, once, in a wrapped box');
    }

    // Everything else the app can send: no call may be malformed for the server.
    await syncSnapshot();
    const extra = [
      () => store.completeToothbrushBattle('sugar_bandit'),
      () => store.completeBedtimeStory({ id: 'story_1', title: 'Dino Dream' }),
      () => store.recordArcadeResult('dino_run', 120),
      () => store.addPetSparks('1', 15),
      () => store.addPetTrainingXp('1', 25),
      () => store.buyHabitatSlot(),
      () => store.buyProfileTheme('theme_space'),
      () => store.startPetExpedition('1', 'fern_woods'),
      () => store.feedSinglePet('1'),
      () => store.feedAllPetsPicnic(),
      () => store.choosePet('1', 'starter'),
      () => store.hatchMagicEgg('egg_1'),
      () => store.grantStudioItemToHero({ id: 'stud_1' }, 'furniture', 'hero_a'),
      () => store.addHero({ id: 'hero_new', name: 'New Kid', coins: 10 }),
      () => store.deleteHero('hero_new')
    ];
    for (const fn of extra) {
      try { await op(fn); } catch { /* business errors are fine here; shape errors are checked below */ }
    }

    const shapeErrors = results.filter((r) => !r.ok && isShapeError(r.err));
    for (const r of shapeErrors) {
      console.error(`  ❌ ${r.payload.action}: ${r.err.message} args=${JSON.stringify(r.payload.args)}`);
    }
    assert.equal(shapeErrors.length, 0, `${shapeErrors.length} app calls were rejected by the server for their shape`);
    const deniedProfiles = profileWrites.filter((w) => !w.ok);
    for (const w of deniedProfiles) {
      console.error(`  ❌ profile save for ${w.heroId} refused: ${w.err?.code || w.err?.message} keys=${Object.keys(w.fields || {}).join(',')}`);
    }
    assert.ok(profileWrites.length > 0, 'the app saved kid profile changes');
    assert.equal(deniedProfiles.length, 0, 'every kid profile save is allowed by the rules');
    console.log(`  ✅ ${profileWrites.length} kid profile saves accepted by the rules`);
    const actions = [...new Set(results.map((r) => r.payload.action))].sort();
    console.log(`  ✅ ${results.length} app calls across ${actions.length} actions accepted by the server's contract (${actions.join(', ')})`);
    const otherErrors = results.filter((r) => !r.ok);
    if (otherErrors.length) {
      console.log(`  ℹ️  ${otherErrors.length} calls hit business rules (expected for unseeded items): ` +
        [...new Set(otherErrors.map((r) => `${r.payload.action}:${r.err.code}`))].join(', '));
    }
    console.log('🎉 App ↔ ledger contract suite passed.');
  } finally {
    await testEnv.cleanup();
  }
}

run().then(() => process.exit(0)).catch((err) => {
  console.error('❌ App ↔ ledger contract suite failed:', err);
  process.exit(1);
});
