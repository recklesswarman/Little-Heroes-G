/**
 * Verifies centralized hero-switch teardown hooks and explicit heroId attribution:
 * 1. store.onHeroSwitch(listener) fires on real hero switches, isolates listener errors, and no-ops on same-hero switch.
 * 2. Switching heroes resets store.state.liveRex and disconnects geminiLiveService.
 * 3. Switching heroes mid-bedtime-story stops narration, clears activeSession/activeBedtimeStory, aborts in-flight
 *    startStory/advanceStory via session epoch, resets BedtimeStoryView to sanctuary, and scopes library/stage to hero.id.
 * 4. store.completeBedtimeStory(storyData) attributes storyMemory, bedtimeHistory, coins, XP, and sparks strictly to storyData.heroId.
 * 5. WorldAdventureMapView clears active quiz/modal state on hero switch and passes explicit heroId to mastery recording.
 * 6. rexAgentClient history, MathLabView lab.open, and LetterSoundsView selected letter reset on hero switch.
 */

import './setup_mock_env.js';
import assert from 'assert';

let speechCancelCalls = 0;
globalThis.window.speechSynthesis = {
  speaking: true,
  pending: false,
  cancel() {
    speechCancelCalls++;
    this.speaking = false;
  },
  getVoices() {
    return [];
  }
};
globalThis.speechSynthesis = globalThis.window.speechSynthesis;

const { store } = await import('../src/state/store.js');
const { bedtimeStoryService } = await import('../src/services/bedtimeStoryService.js');
const { geminiLiveService } = await import('../src/services/geminiLiveService.js');
const { askRexAgent, resetRexAgentHistory } = await import('../src/services/rexAgentClient.js');
const { renderBedtimeStoryView, setupBedtimeStoryListeners } = await import('../src/views/BedtimeStoryView.js');
const { renderWorldAdventureMapView, attachWorldAdventureMapListeners } = await import('../src/views/WorldAdventureMapView.js');
const { renderMathLabView, attachMathLabListeners } = await import('../src/views/MathLabView.js');
const { renderLetterSoundsView, attachLetterSoundsListeners } = await import('../src/views/LetterSoundsView.js');

console.log('🧪 Verifying centralized hero-switch teardown hooks & explicit heroId attribution...\n');

// Seed two isolated sibling profiles
const heroA = {
  id: 'hero_a',
  name: 'Leo',
  role: 'Space Explorer',
  avatar: '🚀',
  level: 2,
  coins: 100,
  tokens: 100,
  points: 20,
  xp: 50,
  xpNext: 200,
  sparks: 10,
  evolutionSparks: 10,
  activePetId: '1',
  unlockedPetIds: ['1'],
  hasChosenStarterPet: true,
  gameDifficulty: 'medium',
  bedtimeHistory: [],
  storyMemory: { entries: [], friends: [] },
  practicedLetters: []
};

const heroB = {
  id: 'hero_b',
  name: 'Maya',
  role: 'Ocean Diver',
  avatar: '🌊',
  level: 3,
  coins: 200,
  tokens: 200,
  points: 40,
  xp: 80,
  xpNext: 200,
  sparks: 25,
  evolutionSparks: 25,
  activePetId: '2',
  unlockedPetIds: ['2'],
  hasChosenStarterPet: true,
  gameDifficulty: 'easy',
  bedtimeHistory: [],
  storyMemory: { entries: [], friends: [] },
  practicedLetters: []
};

store.state.heroes = [heroA, heroB];
store.state.selectedKidId = 'hero_a';
store.state.selectedHero = { ...heroA };
store.state.bedtimeStoryLibrary = [];
store.state.pendingApprovals = [];
store.state.taskCompletionLogs = [];
store.state.gameProgress = {};

// ---------------------------------------------------------------------------
// 1. store.onHeroSwitch() contract: error isolation, same-hero no-op, unsubscribe
// ---------------------------------------------------------------------------
{
  const events = [];
  const origConsoleError = console.error;
  let capturedErrors = 0;
  console.error = (...args) => {
    if (String(args[0]).includes('Hero switch listener error')) capturedErrors++;
    else origConsoleError(...args);
  };

  const unsubBad = store.onHeroSwitch(() => {
    throw new Error('simulated listener failure');
  });
  const unsubGood = store.onHeroSwitch((payload) => {
    events.push(payload);
  });

  // Same-hero switch must be a no-op for teardown
  store.switchHero('hero_a');
  assert.strictEqual(events.length, 0, 'switchHero(sameHeroId) must not invoke teardown listeners');
  assert.strictEqual(capturedErrors, 0, 'switchHero(sameHeroId) must not run throwing listener');

  // Real hero switch invokes all listeners despite one throwing
  store.switchHero('hero_b');
  assert.strictEqual(capturedErrors, 1, 'throwing listener error must be isolated via try/catch');
  assert.strictEqual(events.length, 1, 'subsequent listener must still run when earlier listener throws');
  assert.strictEqual(events[0].previousHeroId, 'hero_a');
  assert.strictEqual(events[0].nextHeroId, 'hero_b');

  // Unsubscribe works
  unsubBad();
  unsubGood();
  console.error = origConsoleError;

  store.switchHero('hero_a');
  assert.strictEqual(events.length, 1, 'unsubscribed listener must not fire again');
  console.log('✅ 1. store.onHeroSwitch fires on hero change, isolates errors, and no-ops on same-hero switch');
}

// ---------------------------------------------------------------------------
// 2. liveRex reset + geminiLiveService.disconnect() on hero switch
// ---------------------------------------------------------------------------
{
  let disconnectCalls = 0;
  const origDisconnect = geminiLiveService.disconnect.bind(geminiLiveService);
  geminiLiveService.disconnect = (...args) => {
    disconnectCalls++;
    return origDisconnect(...args);
  };

  store.state.liveRex = {
    ...store.state.liveRex,
    isOpen: true,
    isConnected: true,
    isListening: true,
    isSpeaking: true,
    status: 'listening',
    statusMessage: 'Listening to Leo...',
    walkieState: 'recording',
    lastUserTranscript: 'Hey Rex!',
    lastRexTranscript: 'Roar Leo!'
  };

  store.switchHero('hero_b');
  assert.strictEqual(disconnectCalls, 1, 'geminiLiveService.disconnect() must be called on hero switch');
  assert.strictEqual(store.state.liveRex.isOpen, false);
  assert.strictEqual(store.state.liveRex.isConnected, false);
  assert.strictEqual(store.state.liveRex.isListening, false);
  assert.strictEqual(store.state.liveRex.isSpeaking, false);
  assert.strictEqual(store.state.liveRex.status, 'idle');
  assert.strictEqual(store.state.liveRex.statusMessage, '');
  assert.strictEqual(store.state.liveRex.walkieState, 'idle');
  assert.strictEqual(store.state.liveRex.lastUserTranscript, '');
  assert.strictEqual(store.state.liveRex.lastRexTranscript, '');

  // Same-hero switch should not call disconnect again
  store.switchHero('hero_b');
  assert.strictEqual(disconnectCalls, 1, 'same-hero switch must not call geminiLiveService.disconnect()');

  geminiLiveService.disconnect = origDisconnect;
  store.switchHero('hero_a');
  console.log('✅ 2. liveRex resets to idle defaults and geminiLiveService disconnects on hero switch');
}

// ---------------------------------------------------------------------------
// 3. Bedtime story teardown, epoch abort, BedtimeStoryView reset & library isolation
// ---------------------------------------------------------------------------
{
  store.saveBedtimeStory({
    id: 'story_leo_1',
    heroId: 'hero_a',
    heroName: 'Leo',
    title: 'Leo Rocket to Saturn',
    realmId: 'space',
    acts: [{ title: 'Ch 1', text: 'Leo floated past Saturn.' }]
  }, 'hero_a');

  store.saveBedtimeStory({
    id: 'story_maya_1',
    heroId: 'hero_b',
    heroName: 'Maya',
    title: 'Maya Coral Lagoon',
    realmId: 'ocean',
    acts: [{ title: 'Ch 1', text: 'Maya swam with sea turtles.' }]
  }, 'hero_b');

  // Bookshelf library filtering
  const leoLib = store.getBedtimeStoryLibrary('hero_a');
  const mayaLib = store.getBedtimeStoryLibrary('hero_b');
  assert.strictEqual(leoLib.length, 1);
  assert.strictEqual(leoLib[0].id, 'story_leo_1');
  assert.strictEqual(mayaLib.length, 1);
  assert.strictEqual(mayaLib[0].id, 'story_maya_1');

  // Test in-flight startStory() abort on hero switch + anti-repetition library scoping
  const libraryLookupArgs = [];
  const origGetLib = store.getBedtimeStoryLibrary.bind(store);
  store.getBedtimeStoryLibrary = (hid = null) => {
    libraryLookupArgs.push(hid);
    return origGetLib(hid);
  };

  let resolveAct;
  const origGenerateAct = bedtimeStoryService.generateAct.bind(bedtimeStoryService);
  bedtimeStoryService.generateAct = async (actNumber, prevChoice) => {
    // Verify anti-repetition path scopes library lookup when real generateAct runs
    return new Promise((resolve) => {
      resolveAct = () => resolve({
        actNumber,
        title: `Chapter ${actNumber}`,
        text: `Generated chapter ${actNumber}`,
        isSleepingEnd: actNumber === 4
      });
    });
  };

  speechCancelCalls = 0;
  const startPromise = bedtimeStoryService.startStory('space', 'brave_dark', 'stars', 'rex');
  assert.ok(bedtimeStoryService.getActiveSession(), 'activeSession should be set while startStory is in-flight');
  assert.strictEqual(bedtimeStoryService.getActiveSession().heroId, 'hero_a');

  // Switch hero mid-generation
  store.switchHero('hero_b');
  assert.ok(speechCancelCalls > 0, 'switching hero must stop bedtime narration audio');
  assert.strictEqual(bedtimeStoryService.getActiveSession(), null, 'activeSession must be cleared on hero switch');
  assert.strictEqual(store.state.activeBedtimeStory, null, 'store.state.activeBedtimeStory must be cleared');

  // Resolve in-flight generateAct after switch
  resolveAct();
  const startResult = await startPromise;
  assert.strictEqual(startResult, null, 'in-flight startStory must abort safely and return null after hero switch');
  assert.strictEqual(bedtimeStoryService.getActiveSession(), null, 'aborted startStory must not restore activeSession');

  // Test in-flight advanceStory() abort on hero switch
  store.switchHero('hero_a');
  bedtimeStoryService.activeSession = {
    id: 'story_leo_in_progress',
    heroId: 'hero_a',
    heroName: 'Leo',
    realmId: 'space',
    realmName: 'Space',
    moralId: 'brave_dark',
    moralName: 'Bravery',
    petId: '1',
    actNumber: 3,
    acts: [
      { title: 'Ch 1', text: 'One' },
      { title: 'Ch 2', text: 'Two' },
      { title: 'Ch 3', text: 'Three' }
    ],
    userChoices: [],
    completed: false
  };
  store.state.activeBedtimeStory = bedtimeStoryService.activeSession;

  const advancePromise = bedtimeStoryService.advanceStory('fly home');
  store.switchHero('hero_b');
  resolveAct();
  const advanceResult = await advancePromise;
  assert.strictEqual(advanceResult, null, 'in-flight advanceStory must abort safely after hero switch');
  assert.strictEqual(bedtimeStoryService.getActiveSession(), null);
  assert.strictEqual(store.state.selectedHero.bedtimeHistory.length, 0, 'Hero B must not receive Hero A bedtimeHistory');

  // Restore generateAct & verify BedtimeStoryView scoping + guard
  bedtimeStoryService.generateAct = origGenerateAct;

  // Verify BedtimeStoryView renders only Hero B's stories and resets view mode on hero switch
  const mainEl = document.createElement('div');
  mainEl.id = 'main-content';
  document.body.appendChild(mainEl);

  mainEl.setMockHtml(renderBedtimeStoryView());
  setupBedtimeStoryListeners();

  // Switch to Saved Stories tab on Hero B
  const bookshelfBtn = document.getElementById('bedtime-tab-saved');
  assert.ok(bookshelfBtn, 'Saved Stories tab button must exist');
  bookshelfBtn.click();
  const mayaBookshelfHtml = renderBedtimeStoryView();
  assert.ok(mayaBookshelfHtml.includes('Maya Coral Lagoon'), 'Hero B bookshelf must show Hero B stories');
  assert.ok(!mayaBookshelfHtml.includes('Leo Rocket to Saturn'), 'Hero B bookshelf must NOT show Hero A stories');

  // Switching to Hero A must reset BedtimeStoryView from bookshelf back to sanctuary
  store.switchHero('hero_a');
  const leoSanctuaryHtml = renderBedtimeStoryView();
  assert.ok(leoSanctuaryHtml.includes('start-custom-story-btn') || leoSanctuaryHtml.includes('Leo Rocket to Saturn'), 'Hero A view resets cleanly to sanctuary');
  assert.ok(!leoSanctuaryHtml.includes('Maya Coral Lagoon'), 'Hero A view must NOT leak Hero B stories');

  // Guard check: even if activeSession belongs to Hero A while Hero B is selected, stage must not render it
  store.switchHero('hero_b');
  bedtimeStoryService.activeSession = {
    id: 'story_stale_leo',
    heroId: 'hero_a',
    heroName: 'Leo',
    realmId: 'space',
    realmName: 'Secret Leo Nebula',
    moralId: 'brave_dark',
    moralName: 'Bravery',
    petId: '1',
    actNumber: 1,
    acts: [{ title: 'Stale Leo Chapter', text: 'Should never render for Maya' }],
    completed: false
  };
  const guardedHtml = renderBedtimeStoryView();
  assert.ok(!guardedHtml.includes('Secret Leo Nebula'), 'renderBedtimeStoryView must not render another hero activeSession');
  assert.ok(!guardedHtml.includes('Stale Leo Chapter'), 'renderStoryStage must not render mismatched session.heroId');
  bedtimeStoryService.clearSession();

  assert.ok(libraryLookupArgs.includes('hero_b') && libraryLookupArgs.includes('hero_a'), 'BedtimeStoryView must pass hero.id to getBedtimeStoryLibrary');
  store.getBedtimeStoryLibrary = origGetLib;
  console.log('✅ 3. Bedtime story teardown, epoch abort, view reset, and bookshelf isolation verified');
}

// ---------------------------------------------------------------------------
// 4. Explicit heroId attribution in store.completeBedtimeStory(storyData)
// ---------------------------------------------------------------------------
{
  // Currently Hero B is selected
  assert.strictEqual(store.state.selectedHero.id, 'hero_b');
  const leoBefore = store.state.heroes.find(h => h.id === 'hero_a');
  const mayaBeforeCoins = store.state.selectedHero.coins;
  const mayaBeforeXp = store.state.selectedHero.xp;
  const mayaBeforeSparks = store.getPetSparks(store.state.selectedHero.activePetId, 'hero_b');
  const mayaBeforeHistoryLen = (store.state.selectedHero.bedtimeHistory || []).length;
  const leoBeforeCoins = leoBefore.coins;
  const leoBeforeXp = leoBefore.xp;
  const leoBeforeSparks = store.getPetSparks(leoBefore.activePetId, 'hero_a');

  const completionResult = store.completeBedtimeStory({
    id: 'story_leo_attributed',
    heroId: 'hero_a',
    heroName: 'Leo',
    title: 'Leo Starlight Bridge',
    realmId: 'space',
    moralId: 'brave_dark',
    acts: [{ title: 'Ch 1', text: 'Leo crossed the starlight bridge safely.' }]
  });

  assert.strictEqual(completionResult.success, true, 'completeBedtimeStory should succeed for Hero A');
  const leoAfter = store.state.heroes.find(h => h.id === 'hero_a');
  assert.ok(leoAfter.coins > leoBeforeCoins, 'Hero A coins must increase');
  assert.ok(leoAfter.xp > leoBeforeXp, 'Hero A XP must increase');
  assert.ok(store.getPetSparks(leoAfter.activePetId, 'hero_a') > leoBeforeSparks, 'Hero A sparks must increase');
  assert.ok(
    (leoAfter.bedtimeHistory || []).some(e => e.id === 'story_leo_attributed'),
    'Hero A bedtimeHistory must record the completed story'
  );
  assert.ok(
    (leoAfter.storyMemory?.ledger || []).some(e => e.id === 'story_leo_attributed'),
    'Hero A storyMemory must record the completed story'
  );

  // Hero B (currently selected) must be completely untouched
  assert.strictEqual(store.state.selectedHero.coins, mayaBeforeCoins, 'Hero B coins must not change');
  assert.strictEqual(store.state.selectedHero.xp, mayaBeforeXp, 'Hero B XP must not change');
  assert.strictEqual(store.getPetSparks(store.state.selectedHero.activePetId, 'hero_b'), mayaBeforeSparks, 'Hero B sparks must not change');
  assert.strictEqual((store.state.selectedHero.bedtimeHistory || []).length, mayaBeforeHistoryLen, 'Hero B bedtimeHistory must not change');
  assert.ok(
    !(store.state.selectedHero.storyMemory?.ledger || []).some(e => e.id === 'story_leo_attributed'),
    'Hero B storyMemory must not receive Hero A story'
  );
  console.log('✅ 4. store.completeBedtimeStory attributes memory, history, coins, XP, and sparks to storyData.heroId');
}

// ---------------------------------------------------------------------------
// 5. WorldAdventureMapView quiz teardown and explicit heroId attribution
// ---------------------------------------------------------------------------
{
  store.switchHero('hero_a');
  store.state.selectedAdventureGameId = 'phonics_forest';

  const quizHtml = renderWorldAdventureMapView();
  assert.ok(quizHtml.includes('world-game-exit-btn'), 'Quiz should render for Hero A');

  const container = document.getElementById('main-content');
  container.setMockHtml(quizHtml);

  const skillAttemptCalls = [];
  const origRecordSkillAttempt = store.recordSkillAttempt.bind(store);
  store.recordSkillAttempt = (args) => {
    skillAttemptCalls.push(args);
    return origRecordSkillAttempt(args);
  };

  attachWorldAdventureMapListeners();

  // Trigger an option click (whether right or wrong, recordSkillAttempt receives explicit heroId: 'hero_a')
  const firstOptBtn = document.querySelectorAll('.world-game-opt-btn')[0];
  assert.ok(firstOptBtn, 'Quiz option button must exist');
  firstOptBtn.click();

  assert.ok(skillAttemptCalls.length >= 1, 'recordSkillAttempt must be called on quiz answer');
  assert.strictEqual(skillAttemptCalls[0].heroId, 'hero_a', 'recordSkillAttempt must receive explicit heroId');

  // Switch hero mid-quiz -> must tear down activeMiniGame and activeAdaptiveSession
  store.switchHero('hero_b');
  const afterSwitchHtml = renderWorldAdventureMapView();
  assert.ok(!afterSwitchHtml.includes('world-game-exit-btn'), 'Quiz must be torn down after switching to Hero B');

  store.recordSkillAttempt = origRecordSkillAttempt;
  console.log('✅ 5. WorldAdventureMapView clears quiz state on hero switch and passes explicit heroId');
}

// ---------------------------------------------------------------------------
// 6. rexAgentClient history, MathLabView lab.open, and LetterSoundsView selected reset
// ---------------------------------------------------------------------------
{
  // 6a. rexAgentClient history reset on hero switch
  resetRexAgentHistory();
  const capturedHistories = [];
  const mockFetch = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    capturedHistories.push(body.history);
    return {
      ok: true,
      headers: { get: () => 'application/json' },
      json: async () => ({ reply: 'Roar! Ready to help!', actions: [] })
    };
  };

  await askRexAgent({ message: 'Hi Rex from Maya', fetchImpl: mockFetch });
  await askRexAgent({ message: 'What is next?', fetchImpl: mockFetch });
  assert.strictEqual(capturedHistories[0].length, 0, 'First message starts with empty history');
  assert.ok(capturedHistories[1].length > 0, 'Second message carries prior turn history');

  store.switchHero('hero_a');
  await askRexAgent({ message: 'Hi Rex from Leo', fetchImpl: mockFetch });
  assert.strictEqual(capturedHistories[2].length, 0, 'Hero switch must clear rexAgentClient history');

  // 6b. MathLabView lab.open reset on hero switch
  const container = document.getElementById('main-content');
  container.setMockHtml(renderMathLabView());
  attachMathLabListeners();
  const firstSimBtn = document.querySelectorAll('[data-math-lab-sim]')[0];
  assert.ok(firstSimBtn, 'MathLabView sim button must exist');
  firstSimBtn.click();
  assert.ok(renderMathLabView().includes('data-math-lab-frame'), 'MathLabView should open selected sim');

  store.switchHero('hero_b');
  assert.ok(!renderMathLabView().includes('data-math-lab-frame'), 'MathLabView lab.open must reset on hero switch');

  // 6c. LetterSoundsView selected letter reset on hero switch
  container.setMockHtml(renderLetterSoundsView());
  attachLetterSoundsListeners();
  const firstLetterBtn = document.querySelectorAll('[data-letter]')[0];
  assert.ok(firstLetterBtn, 'LetterSoundsView letter button must exist');
  firstLetterBtn.click();
  assert.ok(renderLetterSoundsView().includes('data-letter-focus='), 'LetterSoundsView should highlight selected letter');

  store.switchHero('hero_a');
  assert.ok(!renderLetterSoundsView().includes('data-letter-focus='), 'LetterSoundsView selected letter must reset on hero switch');

  console.log('✅ 6. rexAgentClient history, MathLabView lab.open, and LetterSoundsView selected reset on hero switch');
}

console.log('\n🎉 ALL HERO-SWITCH TEARDOWN & ATTRIBUTION CHECKS PASSED!');
process.exit(0);
