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
  } finally {
    cloudFunctionsService.verifyChoreSubmission = origVerify;
  }
} finally {
  cloudFunctionsService.functionsInstance = origFunctions;
}

console.log('✅ fallback micro-quests in sync and Cloud Functions client consolidated');
process.exit(0);
