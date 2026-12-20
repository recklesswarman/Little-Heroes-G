/**
 * Regression & benchmark suite for batched, paginated, concurrent nightly reconciliation.
 *
 * Run against the Firestore emulator:
 *   npx firebase-tools emulators:exec --only firestore --project little-heroes-quest-8842 \
 *     "node scratch/verify_ledger_reconcile_nightly.mjs"
 */
import './_require_firestore_emulator.mjs'; // must stay first: refuses to run outside the emulator
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';

const ledgerRequire = createRequire(new URL('../functions-ledger/package.json', import.meta.url));
const { initializeApp, deleteApp } = ledgerRequire('firebase-admin/app');
const {
  getFirestore,
  DocumentReference,
  Query,
  WriteBatch
} = ledgerRequire('firebase-admin/firestore');
const { reconcileWalletIncremental } = ledgerRequire('./lib/handler.js');
const { runNightlyReconcile, createNightlyReconcileJob } = ledgerRequire('./lib/reconcileNightly.js');

const PROJECT_ID = 'little-heroes-quest-8842';
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.FIRESTORE_EMULATOR_HOST = EMULATOR_HOST;
const BASELINE_MODE = process.argv.includes('--baseline');

function buildLargeHouseholdPayload() {
  return {
    heroes: Array.from({ length: 4 }, (_, i) => ({
      id: `hero_${i + 1}`,
      name: `Hero ${i + 1}`,
      avatar: 'astronaut',
      bio: 'A'.repeat(2048),
      badges: Array.from({ length: 20 }, (__, b) => `badge_${b}`)
    })),
    selectedHero: 'hero_1',
    digitalGear: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`gear_${i}`, { owned: true, desc: 'G'.repeat(512) }])),
    pets: Array.from({ length: 12 }, (_, i) => ({ id: `pet_${i}`, name: `Pet ${i}`, traits: 'P'.repeat(512) })),
    profileThemes: Array.from({ length: 10 }, (_, i) => ({ id: `theme_${i}`, css: 'T'.repeat(512) })),
    realLifeRewards: Array.from({ length: 20 }, (_, i) => ({ id: `rew_${i}`, title: `Reward ${i}`, notes: 'R'.repeat(256) })),
    heroHQ: { rooms: Array.from({ length: 6 }, (_, i) => ({ id: `room_${i}`, layout: 'H'.repeat(1024) })) },
    savedHeroCards: Array.from({ length: 10 }, (_, i) => ({ id: `card_${i}`, payload: 'C'.repeat(1024) })),
    taskCompletionLogs: Array.from({ length: 50 }, (_, i) => ({ id: `tcl_${i}`, ts: '2026-12-01T00:00:00.000Z', note: 'L'.repeat(256) })),
    taskLedgerLogs: Array.from({ length: 50 }, (_, i) => ({ id: `tll_${i}`, ts: '2026-12-01T00:00:00.000Z', note: 'X'.repeat(256) })),
    resolvedApprovals: Array.from({ length: 40 }, (_, i) => ({ id: `ra_${i}`, summary: 'S'.repeat(256) })),
    pendingApprovals: Array.from({ length: 10 }, (_, i) => ({ id: `pa_${i}`, summary: 'Q'.repeat(256) })),
    inventory: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`inv_${i}`, { qty: i + 1, meta: 'I'.repeat(256) }])),
    expeditionHistory: Array.from({ length: 25 }, (_, i) => ({ id: `exp_${i}`, log: 'E'.repeat(512) }))
  };
}
const LARGE_HOUSEHOLD_PAYLOAD = buildLargeHouseholdPayload();

async function clearEmulatorFirestore() {
  const res = await fetch(
    `http://${EMULATOR_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`,
    { method: 'DELETE' }
  );
  if (!res.ok) {
    throw new Error(`Failed to clear Firestore emulator: ${res.status} ${await res.text()}`);
  }
}

/**
 * Instruments @google-cloud/firestore prototype methods to count exact read and write calls
 * during a callback, then restores the originals cleanly.
 */
async function withFirestoreCounters(fn) {
  const counters = {
    walletDocGets: 0,
    reconcileDocGets: 0,
    otherDocGets: 0,
    householdQueries: 0,
    walletCollectionQueries: 0,
    txnQueries: 0,
    otherQueries: 0,
    standaloneDocSets: 0,
    batchCommits: 0,
    householdSnapDocs: 0,
    householdSnapBytes: 0,
    maxHouseholdDataKeys: 0
  };

  const origDocGet = DocumentReference.prototype.get;
  const origDocSet = DocumentReference.prototype.set;
  const origQueryGet = Query.prototype.get;
  const origBatchCommit = WriteBatch.prototype.commit;

  DocumentReference.prototype.get = function instrumentedDocGet(...args) {
    const p = String(this.path || '');
    if (/^households\/[^/]+\/wallets\/[^/]+$/.test(p)) {
      counters.walletDocGets++;
    } else if (/^households\/[^/]+\/ledger_config\/reconcile$/.test(p)) {
      counters.reconcileDocGets++;
    } else {
      counters.otherDocGets++;
    }
    return origDocGet.apply(this, args);
  };

  DocumentReference.prototype.set = function instrumentedDocSet(...args) {
    counters.standaloneDocSets++;
    return origDocSet.apply(this, args);
  };

  Query.prototype.get = function instrumentedQueryGet(...args) {
    const colId = String(this._queryOptions?.collectionId || this.id || '');
    if (colId === 'households') {
      counters.householdQueries++;
      return origQueryGet.apply(this, args).then((snap) => {
        for (const doc of snap.docs || []) {
          const data = doc.data() || {};
          const keys = Object.keys(data);
          counters.householdSnapDocs++;
          counters.householdSnapBytes += Buffer.byteLength(JSON.stringify(data), 'utf8');
          if (keys.length > counters.maxHouseholdDataKeys) {
            counters.maxHouseholdDataKeys = keys.length;
          }
        }
        return snap;
      });
    } else if (colId === 'wallets') {
      counters.walletCollectionQueries++;
    } else if (colId === 'ledger_transactions') {
      counters.txnQueries++;
    } else {
      counters.otherQueries++;
    }
    return origQueryGet.apply(this, args);
  };

  WriteBatch.prototype.commit = function instrumentedBatchCommit(...args) {
    counters.batchCommits++;
    return origBatchCommit.apply(this, args);
  };

  try {
    const result = await fn(counters);
    return { result, counters };
  } finally {
    DocumentReference.prototype.get = origDocGet;
    DocumentReference.prototype.set = origDocSet;
    Query.prototype.get = origQueryGet;
    WriteBatch.prototype.commit = origBatchCommit;
  }
}

/**
 * Helper to seed a household with W wallets and T sequential transactions per wallet.
 * Uses WriteBatch chunking to seed quickly without hitting batch limits.
 */
async function seedHousehold(db, code, {
  ledgerMode = 'authoritative',
  walletCount = 3,
  txnsPerWallet = 2,
  includePets = true,
  includeHeld = false
} = {}) {
  const hRef = db.collection('households').doc(code);
  const ops = [];
  ops.push({ ref: hRef, data: { syncCode: code, ledgerMode, ...LARGE_HOUSEHOLD_PAYLOAD } });

  for (let w = 0; w < walletCount; w++) {
    const heroId = `hero_${String(w + 1).padStart(2, '0')}`;
    let gold = 0;
    let tokens = 0;
    let heroXp = 0;
    let heldGold = 0;
    const pets = {};

    for (let t = 1; t <= txnsPerWallet; t++) {
      const dGold = t % 3 === 0 ? 10 : 5;
      const dTokens = 3;
      const dXp = 15;
      const dHeld = includeHeld ? (t % 2 === 1 ? 4 : -2) : 0;
      gold += dGold;
      tokens += dTokens;
      heroXp += dXp;
      heldGold += dHeld;

      const txnDoc = {
        txnId: `txn_${heroId}_${String(t).padStart(4, '0')}`,
        type: t === 1 ? 'OPEN_WALLET' : 'ACTIVITY_REWARD',
        heroId,
        delta: {
          GOLD_POINTS: dGold,
          HABIT_TOKENS: dTokens,
          HERO_XP: dXp,
          PET_SPARKS: 0,
          PET_XP: 0
        },
        heldDelta: dHeld !== 0 ? { GOLD_POINTS: dHeld } : undefined,
        walletVersionBefore: t - 1,
        walletVersionAfter: t,
        createdAt: new Date(Date.UTC(2026, 10, 1, 0, t, 0)).toISOString()
      };

      if (includePets) {
        if (t === 1) {
          txnDoc.metadata = {
            pets: {
              '1': { PET_SPARKS: 10, PET_XP: 20 },
              '2': { PET_SPARKS: 5, PET_XP: 10 }
            }
          };
          pets['1'] = { PET_SPARKS: 10, PET_XP: 20 };
          pets['2'] = { PET_SPARKS: 5, PET_XP: 10 };
        } else {
          const petId = t % 2 === 0 ? '1' : '2';
          txnDoc.petId = petId;
          txnDoc.delta.PET_SPARKS = 2;
          txnDoc.delta.PET_XP = 7;
          pets[petId] = pets[petId] || { PET_SPARKS: 0, PET_XP: 0 };
          pets[petId].PET_SPARKS += 2;
          pets[petId].PET_XP += 7;
        }
      }

      if (txnDoc.heldDelta === undefined) delete txnDoc.heldDelta;
      ops.push({
        ref: hRef.collection('ledger_transactions').doc(txnDoc.txnId),
        data: txnDoc
      });
    }

    ops.push({
      ref: hRef.collection('wallets').doc(heroId),
      data: {
        heroId,
        version: txnsPerWallet,
        balances: { GOLD_POINTS: gold, HABIT_TOKENS: tokens, HERO_XP: heroXp },
        held: { GOLD_POINTS: heldGold },
        pets
      }
    });
  }

  for (let i = 0; i < ops.length; i += 400) {
    const batch = db.batch();
    for (const op of ops.slice(i, i + 400)) {
      batch.set(op.ref, op.data);
    }
    await batch.commit();
  }
}

async function run() {
  console.log(`🧪 Running Nightly Reconcile Regression & Benchmark Suite against ${EMULATOR_HOST}...`);
  const app = initializeApp({ projectId: PROJECT_ID }, 'reconcile-nightly-bench');
  const db = getFirestore(app);

  try {
    // 1. Verify scheduled job Cloud Function options (timeoutSeconds >= 300, 256MiB, minInstances: 0)
    const scheduledFn = createNightlyReconcileJob(() => db);
    const ep = scheduledFn.__endpoint;
    assert.ok(ep, 'createNightlyReconcileJob must expose __endpoint metadata');
    assert.ok(ep.timeoutSeconds >= 300, `timeoutSeconds must be >= 300, got ${ep.timeoutSeconds}`);
    assert.equal(ep.availableMemoryMb, 256, 'memory must remain 256MiB');
    assert.equal(ep.minInstances, 0, 'minInstances must remain 0');
    assert.equal(ep.scheduleTrigger?.schedule, '0 4 * * *');
    assert.equal(ep.scheduleTrigger?.timeZone, 'America/Los_Angeles');
    assert.deepEqual(ep.region, ['us-central1']);
    console.log(`  ✅ Scheduled job options verified (timeoutSeconds=${ep.timeoutSeconds}, memory=256MiB, minInstances=0)`);

    // 2. Multi-page transaction replay parity + standalone 3-arg backwards compatibility
    await clearEmulatorFirestore();
    await seedHousehold(db, 'MULTI_PAGE_HH', {
      walletCount: 2,
      txnsPerWallet: 12,
      includePets: true,
      includeHeld: true
    });

    // Compare multi-page (txnPageSize: 3 -> 4 pages + 1 empty check = 5 queries) vs single-page (txnPageSize: 100)
    const { result: singlePageRes, counters: singleCounters } = await withFirestoreCounters(() =>
      reconcileWalletIncremental(db, 'MULTI_PAGE_HH', 'hero_01', {
        txnPageSize: 100,
        deferCheckpointWrite: true
      })
    );
    const { result: multiPageRes, counters: multiCounters } = await withFirestoreCounters(() =>
      reconcileWalletIncremental(db, 'MULTI_PAGE_HH', 'hero_01', {
        txnPageSize: 3,
        deferCheckpointWrite: true
      })
    );

    assert.equal(singlePageRes.ok, true);
    assert.equal(multiPageRes.ok, true);
    assert.equal(multiPageRes.checkedCount, 12);
    assert.deepEqual(multiPageRes.drift, singlePageRes.drift);
    assert.equal(multiPageRes.checkedCount, singlePageRes.checkedCount);
    assert.equal(multiPageRes.newVersion, singlePageRes.newVersion);
    assert.deepEqual(multiPageRes.nextCheckpoint, singlePageRes.nextCheckpoint);
    assert.equal(singleCounters.txnQueries, 1, 'single-page query should issue 1 txn query');
    assert.equal(multiCounters.txnQueries, 5, '12 txns with pageSize=3 should issue 4 full pages + 1 trailing empty page');
    assert.equal(multiCounters.standaloneDocSets, 0, 'deferCheckpointWrite must not write checkpoint');

    // Verify 3-arg standalone call keeps exact return shape and immediately persists checkpoint
    const standaloneRes = await reconcileWalletIncremental(db, 'MULTI_PAGE_HH', 'hero_01');
    assert.deepEqual(Object.keys(standaloneRes).sort(), ['checkedCount', 'drift', 'newVersion', 'ok']);
    assert.equal(standaloneRes.ok, true);
    assert.equal(standaloneRes.checkedCount, 12);
    assert.equal(standaloneRes.newVersion, 12);
    const ckAfterStandalone = (await db.doc('households/MULTI_PAGE_HH/ledger_config/reconcile').get()).data();
    assert.equal(ckAfterStandalone?.wallets?.hero_01?.version, 12, '3-arg call must persist checkpoint immediately');

    // Verify out-of-order transaction above ck.version is STILL caught even when wallet.version === ck.version
    await db.doc('households/MULTI_PAGE_HH/ledger_transactions/rogue_v13').set({
      txnId: 'rogue_v13',
      type: 'PARENT_ADJUSTMENT',
      heroId: 'hero_01',
      delta: { GOLD_POINTS: 5, HABIT_TOKENS: 0, HERO_XP: 0, PET_XP: 0, PET_SPARKS: 0 },
      walletVersionBefore: 12,
      walletVersionAfter: 13,
      createdAt: '2020-01-01T00:00:00.000Z'
    });
    const outOfOrderRes = await reconcileWalletIncremental(db, 'MULTI_PAGE_HH', 'hero_01');
    assert.equal(outOfOrderRes.ok, false, 'must not skip txn query when wallet.version === ck.version');
    assert.equal(outOfOrderRes.checkedCount, 1);
    assert.equal(outOfOrderRes.drift.GOLD_POINTS, -5);
    assert.equal(outOfOrderRes.drift.VERSION, -1);
    console.log('  ✅ Multi-page txn replay parity, 3-arg compatibility, and wallet.version === ck.version guard verified');

    // 3. Mixed drifted + clean sibling wallets in one household + multi-page household pagination + deterministic order
    await clearEmulatorFirestore();
    await seedHousehold(db, 'HH_A', { walletCount: 3, txnsPerWallet: 7, includePets: true, includeHeld: true });
    await seedHousehold(db, 'HH_B', { walletCount: 2, txnsPerWallet: 5, includePets: true, includeHeld: false });
    await seedHousehold(db, 'HH_C', { walletCount: 2, txnsPerWallet: 4, includePets: true, includeHeld: false });
    await seedHousehold(db, 'HH_LEGACY', { ledgerMode: 'legacy', walletCount: 2, txnsPerWallet: 2 });
    await seedHousehold(db, 'HH_MIGRATING', { ledgerMode: 'migrating', walletCount: 2, txnsPerWallet: 2 });

    // Seed an existing checkpoint at version 0 for HH_A/hero_02, then tamper HH_A/hero_02 pet sparks
    await db.doc('households/HH_A/ledger_config/reconcile').set({
      wallets: {
        hero_02: {
          version: 0,
          balances: { GOLD_POINTS: 0, HABIT_TOKENS: 0, HERO_XP: 0 },
          held: { GOLD_POINTS: 0 },
          pets: {}
        }
      }
    });
    await db.doc('households/HH_A/wallets/hero_02').update({ 'pets.1.PET_SPARKS': 9999 });

    const { result: mixedSummary, counters: mixedCounters } = await withFirestoreCounters(() =>
      runNightlyReconcile(db, '2026-12-09', {
        householdPageSize: 2,
        householdConcurrency: 2,
        walletConcurrency: 2,
        txnPageSize: 3
      })
    );

    assert.equal(mixedSummary.dateKey, '2026-12-09');
    assert.equal(mixedSummary.householdsChecked, 3, 'must skip legacy and migrating households');
    assert.equal(mixedSummary.walletsChecked, 7);
    assert.equal(mixedSummary.driftsFound, 1);
    assert.deepEqual(
      mixedSummary.details.map((d) => `${d.code}/${d.heroId}:${d.drifted}`),
      [
        'HH_A/hero_01:false',
        'HH_A/hero_02:true',
        'HH_A/hero_03:false',
        'HH_B/hero_01:false',
        'HH_B/hero_02:false',
        'HH_C/hero_01:false',
        'HH_C/hero_02:false'
      ],
      'details must be in deterministic household + wallet order across paginated concurrent execution'
    );

    // Verify drifted wallet checkpoint did NOT advance while clean sibling wallets DID advance
    const hhACk = (await db.doc('households/HH_A/ledger_config/reconcile').get()).data();
    assert.equal(hhACk?.wallets?.hero_01?.version, 7, 'clean sibling hero_01 checkpoint must advance');
    assert.equal(hhACk?.wallets?.hero_02?.version, 0, 'drifted wallet hero_02 checkpoint must NOT advance');
    assert.equal(hhACk?.wallets?.hero_03?.version, 7, 'clean sibling hero_03 checkpoint must advance');

    // Verify report doc schema and deterministic hhResults order
    const hhAReport = (await db.doc('households/HH_A/ledger_reports/2026-12-09').get()).data();
    assert.equal(hhAReport.dateKey, '2026-12-09');
    assert.ok(hhAReport.checkedAt, 'report must include checkedAt');
    assert.equal(hhAReport.walletsChecked, 3);
    assert.equal(hhAReport.driftsFound, 1);
    assert.deepEqual(
      hhAReport.results.map((r) => ({ heroId: r.heroId, drifted: r.drifted, txnsReplayed: r.txnsReplayed })),
      [
        { heroId: 'hero_01', drifted: false, txnsReplayed: 7 },
        { heroId: 'hero_02', drifted: true, txnsReplayed: 7 },
        { heroId: 'hero_03', drifted: false, txnsReplayed: 7 }
      ]
    );

    // Regression guards on read/write counts
    assert.equal(mixedCounters.walletDocGets, 0, 'REGRESSION: duplicate wallets/{heroId} doc reads detected!');
    assert.equal(mixedCounters.reconcileDocGets, 3, 'REGRESSION: must read ledger_config/reconcile exactly once per household');
    assert.equal(mixedCounters.walletCollectionQueries, 3, 'must query wallets collection once per household');
    assert.equal(mixedCounters.standaloneDocSets, 0, 'REGRESSION: all writes must be batched');
    assert.equal(mixedCounters.batchCommits, 3, 'must commit exactly 1 WriteBatch per household');
    assert.equal(mixedCounters.householdQueries, 2, '3 households with pageSize=2 should issue 2 household page queries');
    if (!BASELINE_MODE) {
      assert.equal(mixedCounters.maxHouseholdDataKeys, 0, 'REGRESSION: household query returned non-empty hhDoc.data() fields');
    }
    console.log('  ✅ Mixed drift/clean batching, household pagination, deterministic ordering, and zero duplicate reads verified');

    // 4. Scale benchmark: 100 authoritative households x 3 wallets each (300 wallets)
    await clearEmulatorFirestore();
    const HOUSEHOLDS = 100;
    const WALLETS_PER_HH = 3;
    const TXNS_PER_WALLET = 3;

    console.log(`  ⏳ Seeding ${HOUSEHOLDS} authoritative households x ${WALLETS_PER_HH} wallets (${HOUSEHOLDS * WALLETS_PER_HH} wallets)...`);
    const seedCodes = Array.from({ length: HOUSEHOLDS }, (_, i) => `BENCH_${String(i + 1).padStart(3, '0')}`);
    for (let i = 0; i < seedCodes.length; i += 10) {
      await Promise.all(
        seedCodes.slice(i, i + 10).map((code) =>
          seedHousehold(db, code, {
            walletCount: WALLETS_PER_HH,
            txnsPerWallet: TXNS_PER_WALLET,
            includePets: true,
            includeHeld: true
          })
        )
      );
    }

    const memBeforeMb = process.memoryUsage().rss / (1024 * 1024);
    const t0 = performance.now();
    const { result: benchSummary, counters: benchCounters } = await withFirestoreCounters(() =>
      runNightlyReconcile(db, '2026-12-09')
    );
    const elapsedMs = performance.now() - t0;
    const memAfterMb = process.memoryUsage().rss / (1024 * 1024);

    assert.equal(benchSummary.householdsChecked, HOUSEHOLDS);
    assert.equal(benchSummary.walletsChecked, HOUSEHOLDS * WALLETS_PER_HH);
    assert.equal(benchSummary.driftsFound, 0);
    assert.equal(benchSummary.details.length, HOUSEHOLDS * WALLETS_PER_HH);
    // Verify deterministic ordering across all 100 households
    assert.equal(benchSummary.details[0].code, 'BENCH_001');
    assert.equal(benchSummary.details[0].heroId, 'hero_01');
    assert.equal(benchSummary.details[benchSummary.details.length - 1].code, 'BENCH_100');
    assert.equal(benchSummary.details[benchSummary.details.length - 1].heroId, 'hero_03');

    // Exact read/write assertions
    const perHhReadsBefore = 1 + 3 * WALLETS_PER_HH; // 10
    const perHhReadsAfter = 2 + WALLETS_PER_HH;      // 5
    const totalReadsBefore = 1 + HOUSEHOLDS * perHhReadsBefore; // 1001
    const totalWritesBefore = HOUSEHOLDS * (WALLETS_PER_HH + 1); // 400

    const measuredPerHhReads =
      (benchCounters.walletCollectionQueries +
        benchCounters.reconcileDocGets +
        benchCounters.walletDocGets +
        benchCounters.txnQueries) /
      HOUSEHOLDS;
    const totalReadsAfter =
      benchCounters.householdQueries +
      benchCounters.walletCollectionQueries +
      benchCounters.reconcileDocGets +
      benchCounters.walletDocGets +
      benchCounters.txnQueries;
    const totalWritesAfter = benchCounters.batchCommits + benchCounters.standaloneDocSets;

    assert.equal(benchCounters.walletDocGets, 0, 'REGRESSION: duplicate wallet doc reads in benchmark');
    assert.equal(benchCounters.reconcileDocGets, HOUSEHOLDS, 'REGRESSION: duplicate reconcile checkpoint reads in benchmark');
    assert.equal(benchCounters.walletCollectionQueries, HOUSEHOLDS);
    assert.equal(benchCounters.txnQueries, HOUSEHOLDS * WALLETS_PER_HH);
    assert.equal(measuredPerHhReads, perHhReadsAfter, `Expected ${perHhReadsAfter} reads/household, got ${measuredPerHhReads}`);
    assert.equal(benchCounters.standaloneDocSets, 0, 'REGRESSION: unbatched writes in benchmark');
    assert.equal(benchCounters.batchCommits, HOUSEHOLDS, `Expected ${HOUSEHOLDS} batched commits, got ${benchCounters.batchCommits}`);
    if (!BASELINE_MODE) {
      assert.equal(benchCounters.maxHouseholdDataKeys, 0, 'REGRESSION: household query in benchmark returned non-empty hhDoc.data() fields');
    }
    assert.ok(elapsedMs < 60_000, `Benchmark must finish well under 60s, took ${(elapsedMs / 1000).toFixed(2)}s`);

    console.log('  📊 Benchmark & I/O Comparison (100 households x 3 wallets):');
    console.log(`     - Reads per household:  ${perHhReadsBefore} (before: 1+3W) -> ${measuredPerHhReads} (after: 2+W)`);
    console.log(`     - Total read calls:     ${totalReadsBefore} (before) -> ${totalReadsAfter} (after, incl. ${benchCounters.householdQueries} hh pages)`);
    console.log(`     - Household snap bytes: ${benchCounters.householdSnapBytes} B total across ${benchCounters.householdSnapDocs} docs (max keys=${benchCounters.maxHouseholdDataKeys})`);
    console.log(`     - Write commits/hh:     ${WALLETS_PER_HH + 1} (before: W+1) -> ${benchCounters.batchCommits / HOUSEHOLDS} (after: 1 batch)`);
    console.log(`     - Total write commits:  ${totalWritesBefore} (before) -> ${totalWritesAfter} (after)`);
    console.log(`     - Elapsed wall time:    ${(elapsedMs / 1000).toFixed(2)}s (< 60s target)`);
    console.log(`     - Process RSS delta:    ${memBeforeMb.toFixed(1)}MiB -> ${memAfterMb.toFixed(1)}MiB (delta ${(memAfterMb - memBeforeMb).toFixed(1)}MiB)`);
    console.log('✅ All Nightly Reconcile regression and benchmark checks passed!');
  } finally {
    await deleteApp(app);
  }
  process.exit(0);
}

run().catch((err) => {
  console.error('❌ Nightly reconcile regression/benchmark suite failed:', err);
  process.exit(1);
});
