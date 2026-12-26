import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

// Minimal browser globals for offline Node execution
if (typeof globalThis.localStorage === 'undefined') {
  const mem = new Map();
  globalThis.localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
    clear: () => mem.clear()
  };
}
if (typeof globalThis.window === 'undefined') {
  globalThis.window = {
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
    location: { hostname: 'localhost', protocol: 'http:', pathname: '/', search: '', hash: '' }
  };
}
if (typeof globalThis.navigator === 'undefined') {
  Object.defineProperty(globalThis, 'navigator', {
    value: { onLine: false, userAgent: 'node-test' },
    configurable: true,
    writable: true
  });
}

const { buildVerifyChorePayload, cloudFunctionsService } = await import('../src/services/cloudFunctionsService.js');
const { aiVisionChoreService } = await import('../src/services/aiVisionChoreService.js');
const { store } = await import('../src/state/store.js');

let passed = 0;
async function check(name, fn) {
  await fn();
  console.log(`  ✅ ${name}`);
  passed++;
}

// 1. buildVerifyChorePayload builds unified hero, companion (built-in & custom), and safety payload
await check('buildVerifyChorePayload includes hero personalization, customPet, and household avoidTopics', () => {
  const mockStore = {
    getState: () => ({
      household: { syncCode: 'fam_777' },
      selectedHero: {
        id: 'hero_maya',
        name: 'Maya',
        age: 8,
        readingLevel: 'independent',
        gameDifficulty: 'hard',
        interests: ['space', 'robots'],
        focusHabits: ['clean_toys']
      },
      heroes: [
        {
          id: 'hero_maya',
          name: 'Maya',
          age: 8,
          readingLevel: 'independent',
          gameDifficulty: 'hard',
          interests: ['space', 'robots'],
          focusHabits: ['clean_toys']
        }
      ],
      parentSettings: {
        companionTone: 'gentle'
      }
    }),
    getSelectedHero: () => ({
      id: 'hero_maya',
      name: 'Maya',
      age: 8,
      readingLevel: 'independent',
      gameDifficulty: 'hard',
      interests: ['space', 'robots'],
      focusHabits: ['clean_toys']
    }),
    getActivePet: () => ({
      id: 'custom_fox_1',
      name: 'Sparkle the Fox',
      archetype: 'fox',
      isCustom: true,
      backstory: 'Loves stargazing',
      assignedHabit: 'clean_toys',
      customVoiceLines: ['Yip hooray!']
    }),
    getCompanionRules: () => ({ tone: 'gentle', restrictedTopics: ['spiders'] }),
    isEasyMode: () => false
  };

  const payload = buildVerifyChorePayload(
    {
      taskId: 'clean_toys',
      taskTitle: 'Tidy Room',
      evidenceText: 'All tidy!'
    },
    {
      store: mockStore,
      householdAvoidTopics: () => ['spiders', 'ghosts']
    }
  );

  assert.equal(payload.householdCode, 'FAM_777');
  assert.equal(payload.heroId, 'hero_maya');
  assert.equal(payload.heroName, 'Maya');
  assert.equal(payload.childName, 'Maya');
  assert.equal(payload.childAge, 8);
  assert.equal(payload.ageTier, 'kid');
  assert.equal(payload.readingLevel, 'independent');
  assert.equal(payload.gameDifficulty, 'hard');
  assert.deepEqual(payload.interests, ['space', 'robots']);
  assert.deepEqual(payload.focusHabits, ['clean_toys']);
  assert.equal(payload.tone, 'gentle');
  assert.deepEqual(payload.avoidTopics, ['spiders', 'ghosts']);
  assert.equal(payload.petId, 'custom_fox_1');
  assert.equal(payload.petName, 'Sparkle the Fox');
  assert.ok(payload.customPet, 'must attach sanitized customPet when active pet is custom');
  assert.equal(payload.customPet.name, 'Sparkle the Fox');
  assert.equal(payload.taskId, 'clean_toys');
  assert.equal(payload.taskTitle, 'Tidy Room');
});

// 2. buildVerifyChorePayload omits customPet for built-in pets and derives toddler age/tier for pre_reader
await check('buildVerifyChorePayload omits customPet for built-in pets and derives toddler defaults for pre_reader', () => {
  const mockStore = {
    getState: () => ({
      household: { syncCode: 'ABC123' },
      selectedHero: { id: 'hero_tot', name: 'Leo', readingLevel: 'pre_reader', gameDifficulty: 'easy' },
      heroes: [{ id: 'hero_tot', name: 'Leo', readingLevel: 'pre_reader', gameDifficulty: 'easy' }],
      parentSettings: {}
    }),
    getSelectedHero: () => ({ id: 'hero_tot', name: 'Leo', readingLevel: 'pre_reader', gameDifficulty: 'easy' }),
    getActivePet: () => ({ id: '2', name: 'Aqua the Dragon', isCustom: false }),
    getCompanionRules: () => ({}),
    isEasyMode: () => true
  };

  const payload = buildVerifyChorePayload(
    { taskId: 'brush_teeth', taskTitle: 'Brush Teeth' },
    { store: mockStore, householdAvoidTopics: () => [] }
  );

  assert.equal(payload.petId, '2');
  assert.equal(payload.petName, 'Aqua the Dragon');
  assert.equal(payload.customPet, undefined);
  assert.equal(payload.ageTier, 'toddler');
  assert.equal(payload.childAge, 3);
  assert.equal(payload.readingLevel, 'pre_reader');
});

// 3. cloudFunctionsService.verifyChoreSubmission sends unified payload and filters restricted topics via guardReplyText
await check('cloudFunctionsService.verifyChoreSubmission sends unified payload and guards returned feedbackForKid & petReaction', async () => {
  const state = store.getState();
  const prevStoryControls = state.parentSettings?.storyControls ? { ...state.parentSettings.storyControls } : undefined;
  const prevAvoid = state.parentSettings?.storyAvoidTopics;
  const prevGetCallable = cloudFunctionsService._getCallable;

  let capturedPayload = null;
  try {
    state.parentSettings = state.parentSettings || {};
    state.parentSettings.storyControls = { ...(state.parentSettings.storyControls || {}), avoidTopics: ['spiders'] };
    state.parentSettings.storyAvoidTopics = ['spiders'];

    cloudFunctionsService._getCallable = async () => async (arg) => {
      capturedPayload = arg;
      return {
        data: {
          verified: true,
          confidenceScore: 95,
          feedbackForKid: '*Cheer!* Great job tidying up! Zero spiders left in the closet!',
          petReaction: '*Cheer!* Great job tidying up! Zero spiders left in the closet!',
          parentRecommendation: 'Approve',
          xpEarned: 30,
          coinsEarned: 15
        }
      };
    };

    const res = await cloudFunctionsService.verifyChoreSubmission({
      heroId: 'hero_1',
      heroName: 'Maya',
      petId: '2',
      petName: 'Aqua the Dragon',
      taskId: 'clean_toys',
      taskTitle: 'Clean Toys',
      evidenceText: 'All clean!'
    });

    assert.ok(capturedPayload, 'callable must be invoked');
    assert.equal(capturedPayload.heroName, 'Maya');
    assert.equal(capturedPayload.childName, 'Maya');
    assert.equal(capturedPayload.petId, '2');
    assert.ok(Array.isArray(capturedPayload.avoidTopics) && capturedPayload.avoidTopics.includes('spiders'), 'avoidTopics must be sent');
    assert.ok(!/spider/i.test(res.feedbackForKid), 'feedbackForKid containing avoidTopic must be replaced by guardReplyText');
    assert.ok(!/spider/i.test(res.petReaction), 'petReaction containing avoidTopic must be replaced by guardReplyText');
    assert.equal(res.feedbackForKid, res.petReaction);
  } finally {
    cloudFunctionsService._getCallable = prevGetCallable;
    if (prevStoryControls !== undefined) state.parentSettings.storyControls = prevStoryControls;
    state.parentSettings.storyAvoidTopics = prevAvoid;
  }
});

// 4. aiVisionChoreService offline fallback uses active companion and syncOfflineProofs preserves hero/pet/safety fields
await check('aiVisionChoreService uses active companion in offline fallback and preserves fields in syncOfflineProofs', async () => {
  const prevOnLine = navigator.onLine;
  const prevVerify = cloudFunctionsService.verifyChoreSubmission;
  globalThis.localStorage.removeItem(aiVisionChoreService.storageKey);

  try {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true, writable: true });

    const offlineRes = await aiVisionChoreService.analyzeChorePhoto({
      taskId: 'make_bed',
      taskTitle: 'Make Bed',
      heroId: 'hero_maya',
      heroName: 'Maya',
      childAge: 7,
      readingLevel: 'independent',
      interests: ['space'],
      focusHabits: ['make_bed'],
      tone: 'gentle',
      avoidTopics: ['spiders'],
      petId: '2',
      petName: 'Aqua the Dragon',
      photoDataUrl: 'data:image/jpeg;base64,AAAA'
    });

    assert.equal(offlineRes.verified, false);
    assert.ok(offlineRes.feedbackForKid.includes('Maya'), 'offline fallback must address child by name');
    assert.ok(offlineRes.feedbackForKid.includes('Aqua'), 'offline fallback must use active companion shortName');
    assert.ok(!offlineRes.feedbackForKid.includes('Rex'), 'offline fallback must not hardcode Rex');

    const queued = JSON.parse(globalThis.localStorage.getItem(aiVisionChoreService.storageKey) || '[]');
    assert.equal(queued.length, 1);
    assert.equal(queued[0].heroName, 'Maya');
    assert.equal(queued[0].petId, '2');
    assert.equal(queued[0].petName, 'Aqua the Dragon');
    assert.equal(queued[0].readingLevel, 'independent');
    assert.deepEqual(queued[0].avoidTopics, ['spiders']);

    let replayedParams = null;
    cloudFunctionsService.verifyChoreSubmission = async (params) => {
      replayedParams = params;
      return { verified: true, confidenceScore: 95, feedbackForKid: 'Great job, Maya!', parentRecommendation: 'Approve', xpEarned: 25, coinsEarned: 10 };
    };

    await aiVisionChoreService.syncOfflineProofs();
    assert.ok(replayedParams, 'syncOfflineProofs must replay queued proof');
    assert.equal(replayedParams.heroName, 'Maya');
    assert.equal(replayedParams.petId, '2');
    assert.equal(replayedParams.petName, 'Aqua the Dragon');
    assert.equal(replayedParams.readingLevel, 'independent');
    assert.deepEqual(replayedParams.interests, ['space']);
    assert.deepEqual(replayedParams.avoidTopics, ['spiders']);
  } finally {
    Object.defineProperty(navigator, 'onLine', { value: prevOnLine, configurable: true, writable: true });
    cloudFunctionsService.verifyChoreSubmission = prevVerify;
    globalThis.localStorage.removeItem(aiVisionChoreService.storageKey);
  }
});

// 5. store.submitChoreWithPhoto uses active companion name and guards kidFeedback via guardReplyText
await check('store.submitChoreWithPhoto uses active companion name and filters restricted topics in reward banner', () => {
  const prevGetActivePet = store.getActivePet;
  const prevShowReward = store.showReward;
  const prevSaveState = store.saveState;
  const state = store.getState();
  const prevStoryControls = state.parentSettings?.storyControls ? { ...state.parentSettings.storyControls } : undefined;
  const prevAvoid = state.parentSettings?.storyAvoidTopics;

  const rewardsShown = [];
  try {
    state.parentSettings = state.parentSettings || {};
    state.parentSettings.storyControls = { ...(state.parentSettings.storyControls || {}), avoidTopics: ['spiders'] };
    state.parentSettings.storyAvoidTopics = ['spiders'];
    store.getActivePet = () => ({ id: '2', name: 'Aqua the Dragon', emoji: '🐉' });
    store.saveState = () => {};
    store.showReward = (title, message) => {
      rewardsShown.push({ title, message });
    };

    const task1 = { id: 'test_photo_task_1', title: 'Tidy Books', points: 10, xp: 20, coins: 10, completed: false };
    store.submitChoreWithPhoto({
      task: task1,
      photoUrl: 'data:image/jpeg;base64,AAAA',
      aiConfidence: 90,
      aiFeedback: 'Approve',
      kidFeedback: '*Splash!* Awesome job! No spiders in those tidy books!',
      badgeEarned: 'Hero Star'
    });

    assert.equal(rewardsShown.length, 1);
    assert.equal(rewardsShown[0].title, '📸 Proof Sent to Aqua & Parents!');
    assert.ok(!rewardsShown[0].title.includes('Rex'), 'reward title must not hardcode Rex');
    assert.ok(!/spider/i.test(rewardsShown[0].message), 'restricted topic in kidFeedback must be filtered before showReward');

    const task2 = { id: 'test_photo_task_2', title: 'Make Bed', points: 10, xp: 20, coins: 10, completed: false };
    store.submitChoreWithPhoto({
      task: task2,
      photoUrl: 'data:image/jpeg;base64,BBBB',
      aiConfidence: 0,
      aiFeedback: 'Manual review',
      kidFeedback: '',
      badgeEarned: undefined
    });

    assert.equal(rewardsShown.length, 2);
    assert.ok(rewardsShown[1].message.includes('Aqua says: Incredible job'), 'fallback copy must use active companion name');
    assert.ok(!rewardsShown[1].message.includes('Rex says:'), 'fallback copy must not hardcode Rex');
  } finally {
    store.getActivePet = prevGetActivePet;
    store.showReward = prevShowReward;
    store.saveState = prevSaveState;
    if (prevStoryControls !== undefined) state.parentSettings.storyControls = prevStoryControls;
    state.parentSettings.storyAvoidTopics = prevAvoid;
  }
});

// 6. Static contract checks: no hardcoded childAge: 5 in ChorePhotoProofModal and DashboardView guards spoken feedback
await check('ChorePhotoProofModal has no hardcoded childAge: 5 and DashboardView guards Spark Quest speech', () => {
  const modalSrc = fs.readFileSync(path.join(rootDir, 'src/components/ChorePhotoProofModal.js'), 'utf8');
  assert.ok(!/childAge\s*:\s*5\b/.test(modalSrc), 'ChorePhotoProofModal must not hardcode childAge: 5');
  assert.ok(modalSrc.includes('guardReplyText'), 'ChorePhotoProofModal must guard kid feedback');

  const dashSrc = fs.readFileSync(path.join(rootDir, 'src/views/DashboardView.js'), 'utf8');
  assert.ok(dashSrc.includes("import('../services/companionSafety.js')"), 'DashboardView must load companionSafety guard for Spark Quests');
  assert.ok(!/petId:\s*store\.getActivePet\(\)\?\.id\s*\|\|\s*['"]rex['"]/.test(dashSrc), 'DashboardView must not fall back to raw "rex" string');
});

console.log(`\n🎉 All ${passed} chore verification contract checks passed!`);
process.exit(0);
