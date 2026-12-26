import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { buildFallbackMicroQuests, isToddlerProfile } from '../shared/fallbackMicroQuests.js';

// 1. Verify shared and functions/src copies are byte-for-byte identical
const src = 'shared/fallbackMicroQuests.js';
const dest = 'functions/src/fallbackMicroQuests.js';

assert.strictEqual(
  readFileSync(dest, 'utf8'),
  readFileSync(src, 'utf8'),
  'functions/src/fallbackMicroQuests.js drifted from shared/fallbackMicroQuests.js; run: node scripts/sync-fallback-micro-quests.mjs'
);

// 2. Verify toddler and kid profile detection and fallback catalog output
assert.strictEqual(isToddlerProfile({ ageTier: 'toddler' }), true);
assert.strictEqual(isToddlerProfile({ childAge: 4 }), true);
assert.strictEqual(isToddlerProfile({ childAge: 3 }), true);
assert.strictEqual(isToddlerProfile({ ageTier: 'kid', childAge: 4 }), true);
assert.strictEqual(isToddlerProfile({ ageTier: 'kid', childAge: 5 }), false);
assert.strictEqual(isToddlerProfile({}), false);

const kidResult = buildFallbackMicroQuests({ ageTier: 'kid', childAge: 6 });
assert.strictEqual(kidResult.success, true);
assert.strictEqual(kidResult.quests.length, 3);
assert.deepStrictEqual(
  kidResult.quests.map((q) => q.title),
  ['Hydration Hero Checkpoint', 'Toy Chest Speed Clear', 'Storybook Scholar']
);
assert.ok(!Number.isNaN(Date.parse(kidResult.generatedAt)), 'kid generatedAt must be a valid ISO timestamp');

for (const profile of [{ ageTier: 'toddler' }, { childAge: 4 }, { childAge: 3 }]) {
  const toddlerResult = buildFallbackMicroQuests(profile);
  assert.strictEqual(toddlerResult.success, true);
  assert.strictEqual(toddlerResult.quests.length, 3);
  assert.deepStrictEqual(
    toddlerResult.quests.map((q) => q.title),
    ['Dino Water Splash!', '5-Toy Tidy Race!', 'Picture Book Explorer']
  );
  assert.ok(!Number.isNaN(Date.parse(toddlerResult.generatedAt)), 'toddler generatedAt must be a valid ISO timestamp');
}

// 3. Verify questService.js is removed and no obsolete references remain in src/ or scratch/
assert.strictEqual(existsSync('src/services/questService.js'), false, 'src/services/questService.js must be deleted');

const bannedPatterns = [
  /questService\.js/,
  /\bsubmitDailyQuest\b/,
  /\brequestAutonomousMicroQuests\b/
];

function walkFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...walkFiles(full));
    } else if (/\.(js|mjs|cjs|ts)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

const selfPath = 'scratch/verify_fallback_micro_quests_sync.mjs';
for (const dir of ['src', 'scratch']) {
  for (const file of walkFiles(dir)) {
    if (file === selfPath) continue;
    const text = readFileSync(file, 'utf8');
    for (const pat of bannedPatterns) {
      assert.strictEqual(
        pat.test(text),
        false,
        `Found obsolete reference matching ${pat} in ${file}`
      );
    }
  }
}

// 4. Verify only cloudFunctionsService.js invokes verifyChoreSubmission and generateDailyMicroQuests in src/
for (const file of walkFiles('src')) {
  if (file === 'src/services/cloudFunctionsService.js') continue;
  const text = readFileSync(file, 'utf8');
  assert.strictEqual(
    /httpsCallable\([^)]*["'](verifyChoreSubmission|generateDailyMicroQuests)["']/.test(text),
    false,
    `Unexpected direct httpsCallable invocation in ${file}`
  );
}

// 5. Verify runtime behavior of cloudFunctionsService and aiVisionChoreService
const storageMap = new Map();
globalThis.localStorage = {
  getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
  setItem: (k, v) => storageMap.set(k, String(v)),
  removeItem: (k) => storageMap.delete(k)
};
Object.defineProperty(globalThis, 'navigator', {
  value: { onLine: true },
  configurable: true
});

const { cloudFunctionsService } = await import('../src/services/cloudFunctionsService.js');
const { aiVisionChoreService } = await import('../src/services/aiVisionChoreService.js');

const origFunctions = cloudFunctionsService.functionsInstance;
cloudFunctionsService.functionsInstance = null;

try {
  // generateDailyMicroQuests offline fallback returns 3 quests with toddler titles + generatedAt
  const offlineToddler = await cloudFunctionsService.generateDailyMicroQuests({ childAge: 4 });
  assert.strictEqual(offlineToddler.quests.length, 3);
  assert.deepStrictEqual(
    offlineToddler.quests.map((q) => q.title),
    ['Dino Water Splash!', '5-Toy Tidy Race!', 'Picture Book Explorer']
  );
  assert.ok(!Number.isNaN(Date.parse(offlineToddler.generatedAt)));

  const offlineKid = await cloudFunctionsService.generateDailyMicroQuests({ ageTier: 'kid', childAge: 6 });
  assert.strictEqual(offlineKid.quests.length, 3);
  assert.deepStrictEqual(
    offlineKid.quests.map((q) => q.title),
    ['Hydration Hero Checkpoint', 'Toy Chest Speed Clear', 'Storybook Scholar']
  );

  // verifyChoreSubmission throws when offline so DashboardView falls back to quest rewards
  await assert.rejects(
    () => cloudFunctionsService.verifyChoreSubmission({ heroId: 'hero_1', taskId: 'q_1', taskTitle: 'Test Quest' }),
    /offline mode/
  );

  // aiVisionChoreService.analyzeChorePhoto catches the throw and returns unverified manual-review payload
  const photoFallback = await aiVisionChoreService.analyzeChorePhoto({
    taskId: 'clean_toys',
    taskTitle: 'Clean Toys',
    heroId: 'hero_1',
    heroName: 'Leo',
    childAge: 5,
    photoDataUrl: 'data:image/jpeg;base64,AAAA'
  });
  assert.strictEqual(photoFallback.verified, false);
  assert.strictEqual(photoFallback.confidenceScore, 0);
  assert.ok(photoFallback.parentRecommendation.includes('review this photo manually'));
  assert.strictEqual(photoFallback.photoUrl, 'data:image/jpeg;base64,AAAA');

  // aiVisionChoreService.syncOfflineProofs retains failed items in queue when verifyChoreSubmission throws
  aiVisionChoreService.queueOfflineProof({
    heroId: 'hero_1',
    taskId: 'clean_toys',
    taskTitle: 'Clean Toys',
    heroName: 'Leo',
    childAge: 5,
    photoUrl: 'data:image/jpeg;base64,AAAA',
    timestamp: Date.now()
  });
  await aiVisionChoreService.syncOfflineProofs();
  const remaining = JSON.parse(globalThis.localStorage.getItem(aiVisionChoreService.storageKey) || '[]');
  assert.strictEqual(remaining.length, 1, 'Failed offline proof must remain queued for retry');

  // aiVisionChoreService.syncOfflineProofs skips subsequent items for a throttled hero in the same pass
  const origVerify = cloudFunctionsService.verifyChoreSubmission.bind(cloudFunctionsService);
  try {
    for (const throttleCode of ['resource-exhausted', 'functions/resource-exhausted']) {
      const calls = [];
      cloudFunctionsService.verifyChoreSubmission = async (params) => {
        calls.push(`${params.heroId}:${params.taskId}`);
        if (params.heroId === 'hero_throttled') {
          const err = new Error('Please wait a moment before submitting another chore.');
          err.code = throttleCode;
          throw err;
        }
        return { verified: true, confidenceScore: 95, feedbackForKid: 'Great!', parentRecommendation: 'Approve', xpEarned: 25, coinsEarned: 10 };
      };

      globalThis.localStorage.setItem(aiVisionChoreService.storageKey, JSON.stringify([
        { heroId: 'hero_throttled', taskId: 'q1', taskTitle: 'Brush Teeth', heroName: 'Leo', childAge: 5, photoUrl: 'data:image/jpeg;base64,AAA', timestamp: 1 },
        { heroId: 'hero_throttled', taskId: 'q2', taskTitle: 'Make Bed', heroName: 'Leo', childAge: 5, photoUrl: 'data:image/jpeg;base64,BBB', timestamp: 2 },
        { heroId: 'hero_other', taskId: 'q3', taskTitle: 'Tidy Toys', heroName: 'Maya', childAge: 6, photoUrl: 'data:image/jpeg;base64,CCC', timestamp: 3 },
        { heroId: 'hero_throttled', taskId: 'q4', taskTitle: 'Read Book', heroName: 'Leo', childAge: 5, photoUrl: 'data:image/jpeg;base64,DDD', timestamp: 4 }
      ]));

      await aiVisionChoreService.syncOfflineProofs();

      assert.deepStrictEqual(
        calls,
        ['hero_throttled:q1', 'hero_other:q3'],
        `Expected throttled hero (${throttleCode}) to be called once while other hero still syncs`
      );
      const afterThrottle = JSON.parse(globalThis.localStorage.getItem(aiVisionChoreService.storageKey) || '[]');
      assert.deepStrictEqual(
        afterThrottle.map((item) => item.taskId),
        ['q1', 'q2', 'q4'],
        `All queued proofs for throttled hero (${throttleCode}) must remain queued`
      );
    }

    const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const makeProof = (heroId, taskId, extra = {}) => ({
      ...(heroId !== undefined ? { heroId } : {}),
      taskId,
      taskTitle: `Task ${taskId}`,
      ...(heroId ? { heroName: heroId } : {}),
      photoUrl: `data:image/jpeg;base64,${taskId}`,
      timestamp: Date.now(),
      ...extra
    });

    // Parallel sync across distinct heroes, strict serial order per hero, and O(N) -> O(N / min(K, 4)) speedup
    const multiHeroQueue = [
      makeProof('hero_1', 'h1_1'),
      makeProof('hero_2', 'h2_1'),
      makeProof('hero_3', 'h3_1'),
      makeProof('hero_4', 'h4_1'),
      makeProof('hero_1', 'h1_2'),
      makeProof('hero_2', 'h2_2'),
      makeProof('hero_3', 'h3_2'),
      makeProof('hero_4', 'h4_2')
    ];

    const runTimedSync = async (workerCap) => {
      const prevCap = aiVisionChoreService.maxConcurrentHeroSyncs;
      aiVisionChoreService.maxConcurrentHeroSyncs = workerCap;
      globalThis.localStorage.setItem(aiVisionChoreService.storageKey, JSON.stringify(multiHeroQueue));

      let inFlight = 0;
      let maxInFlight = 0;
      const activeByHero = new Map();
      const orderByHero = new Map();

      cloudFunctionsService.verifyChoreSubmission = async (params) => {
        const key = String(params.heroId || params.heroName || '').trim();
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        const heroActive = (activeByHero.get(key) || 0) + 1;
        activeByHero.set(key, heroActive);
        assert.strictEqual(heroActive, 1, `Hero ${key} must not have overlapping verifyChoreSubmission calls`);
        if (!orderByHero.has(key)) orderByHero.set(key, []);
        orderByHero.get(key).push(params.taskId);

        await delay(35);

        activeByHero.set(key, activeByHero.get(key) - 1);
        inFlight -= 1;
        return { verified: true, confidenceScore: 95, feedbackForKid: 'Nice!', parentRecommendation: 'Approve', xpEarned: 20, coinsEarned: 10 };
      };

      const start = performance.now();
      try {
        await aiVisionChoreService.syncOfflineProofs();
      } finally {
        aiVisionChoreService.maxConcurrentHeroSyncs = prevCap;
      }
      const elapsedMs = performance.now() - start;
      const leftover = JSON.parse(globalThis.localStorage.getItem(aiVisionChoreService.storageKey) || '[]');
      assert.strictEqual(leftover.length, 0, 'All proofs should clear queue on success');
      return { elapsedMs, maxInFlight, orderByHero };
    };

    const sequentialRun = await runTimedSync(1);
    const concurrentRun = await runTimedSync(4);

    assert.strictEqual(sequentialRun.maxInFlight, 1, 'Sequential baseline must have maxInFlight === 1');
    assert.strictEqual(concurrentRun.maxInFlight, 4, '4 distinct heroes should run concurrently up to worker cap 4');
    for (const heroNum of [1, 2, 3, 4]) {
      assert.deepStrictEqual(
        concurrentRun.orderByHero.get(`hero_${heroNum}`),
        [`h${heroNum}_1`, `h${heroNum}_2`],
        `hero_${heroNum} proofs must execute strictly in queued serial order`
      );
    }
    assert.ok(
      concurrentRun.elapsedMs < sequentialRun.elapsedMs * 0.6,
      `Expected concurrent multi-hero sync (${concurrentRun.elapsedMs.toFixed(1)}ms) to be significantly faster than sequential (${sequentialRun.elapsedMs.toFixed(1)}ms)`
    );

    // Worker cap enforcement: 6 distinct heroes must cap active calls at 4
    {
      let inFlight = 0;
      let maxInFlight = 0;
      cloudFunctionsService.verifyChoreSubmission = async () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await delay(25);
        inFlight -= 1;
        return { verified: true, confidenceScore: 90, feedbackForKid: 'Yay!', parentRecommendation: 'Approve', xpEarned: 15, coinsEarned: 5 };
      };

      globalThis.localStorage.setItem(aiVisionChoreService.storageKey, JSON.stringify([
        makeProof('cap_1', 'c1'),
        makeProof('cap_2', 'c2'),
        makeProof('cap_3', 'c3'),
        makeProof('cap_4', 'c4'),
        makeProof('cap_5', 'c5'),
        makeProof('cap_6', 'c6')
      ]));

      await aiVisionChoreService.syncOfflineProofs();
      assert.strictEqual(maxInFlight, 4, 'Worker pool must cap concurrent hero syncs at 4');
      assert.strictEqual(
        JSON.parse(globalThis.localStorage.getItem(aiVisionChoreService.storageKey) || '[]').length,
        0
      );
    }

    // Single-flight deduplication: overlapping calls return the same promise and avoid duplicate RPCs
    {
      const calledTasks = [];
      cloudFunctionsService.verifyChoreSubmission = async (params) => {
        calledTasks.push(params.taskId);
        await delay(30);
        return { verified: true, confidenceScore: 92, feedbackForKid: 'Awesome!', parentRecommendation: 'Approve', xpEarned: 15, coinsEarned: 5 };
      };

      globalThis.localStorage.setItem(aiVisionChoreService.storageKey, JSON.stringify([
        makeProof('sf_hero_1', 'sf_1'),
        makeProof('sf_hero_2', 'sf_2')
      ]));

      const p1 = aiVisionChoreService.syncOfflineProofs();
      const p2 = aiVisionChoreService.syncOfflineProofs();
      const p3 = aiVisionChoreService.syncOfflineProofs();
      assert.strictEqual(p1, p2, 'Overlapping syncOfflineProofs calls must return the active promise');
      assert.strictEqual(p2, p3, 'Overlapping syncOfflineProofs calls must return the active promise');

      await Promise.all([p1, p2, p3]);
      assert.deepStrictEqual(
        calledTasks.slice().sort(),
        ['sf_1', 'sf_2'],
        'Single-flight guard must prevent duplicate Cloud Function calls'
      );

      // Verify _syncPromise is cleared in finally so subsequent sync runs normally
      aiVisionChoreService.queueOfflineProof(makeProof('sf_hero_1', 'sf_3'));
      await aiVisionChoreService.syncOfflineProofs();
      assert.ok(calledTasks.includes('sf_3'), 'Subsequent sync after completion must run normally');
    }

    // Mid-sync queue append retention and original queue order preservation for failed proofs
    {
      let appendedMidSync = false;
      cloudFunctionsService.verifyChoreSubmission = async (params) => {
        if (params.taskId === 'm2' && !appendedMidSync) {
          appendedMidSync = true;
          aiVisionChoreService.queueOfflineProof(makeProof('hero_d', 'm5'));
          aiVisionChoreService.queueOfflineProof(makeProof('hero_b', 'm6'));
        }
        await delay(20);
        if (params.taskId === 'm1' || params.taskId === 'm3') {
          throw new Error('transient failure');
        }
        return { verified: true, confidenceScore: 95, feedbackForKid: 'Great!', parentRecommendation: 'Approve', xpEarned: 20, coinsEarned: 10 };
      };

      globalThis.localStorage.setItem(aiVisionChoreService.storageKey, JSON.stringify([
        makeProof('hero_a', 'm1'),
        makeProof('hero_b', 'm2'),
        makeProof('hero_c', 'm3'),
        makeProof('hero_a', 'm4')
      ]));

      await aiVisionChoreService.syncOfflineProofs();
      const afterMidSync = JSON.parse(globalThis.localStorage.getItem(aiVisionChoreService.storageKey) || '[]');
      assert.deepStrictEqual(
        afterMidSync.map((item) => item.taskId),
        ['m1', 'm3', 'm5', 'm6'],
        'Failed snapshot proofs must keep original order followed by proofs appended during sync'
      );
    }

    // Proofs missing both heroId and heroName share one strictly serial bucket (household cooldown)
    {
      let inFlight = 0;
      let maxInFlight = 0;
      const anonOrder = [];
      cloudFunctionsService.verifyChoreSubmission = async (params) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        anonOrder.push(params.taskId);
        await delay(15);
        inFlight -= 1;
        return { verified: true, confidenceScore: 88, feedbackForKid: 'Good!', parentRecommendation: 'Approve', xpEarned: 10, coinsEarned: 5 };
      };

      globalThis.localStorage.setItem(aiVisionChoreService.storageKey, JSON.stringify([
        makeProof(undefined, 'u1'),
        makeProof(undefined, 'u2'),
        makeProof(undefined, 'u3')
      ]));

      await aiVisionChoreService.syncOfflineProofs();
      assert.strictEqual(maxInFlight, 1, 'Proofs missing heroId and heroName must run serially in one shared bucket');
      assert.deepStrictEqual(anonOrder, ['u1', 'u2', 'u3']);

      // And household-level resource-exhausted stops the shared bucket chain
      const throttledAnonCalls = [];
      cloudFunctionsService.verifyChoreSubmission = async (params) => {
        throttledAnonCalls.push(params.taskId);
        const err = new Error('Household cooldown active');
        err.code = 'resource-exhausted';
        throw err;
      };

      globalThis.localStorage.setItem(aiVisionChoreService.storageKey, JSON.stringify([
        makeProof(undefined, 'u4'),
        makeProof(undefined, 'u5')
      ]));

      await aiVisionChoreService.syncOfflineProofs();
      assert.deepStrictEqual(throttledAnonCalls, ['u4']);
      assert.deepStrictEqual(
        JSON.parse(globalThis.localStorage.getItem(aiVisionChoreService.storageKey) || '[]').map((item) => item.taskId),
        ['u4', 'u5']
      );
    }
  } finally {
    cloudFunctionsService.verifyChoreSubmission = origVerify;
  }
} finally {
  cloudFunctionsService.functionsInstance = origFunctions;
}

console.log('✅ fallback micro-quests in sync and Cloud Functions client consolidated');
process.exit(0);
