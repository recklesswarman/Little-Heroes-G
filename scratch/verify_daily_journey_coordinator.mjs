import './setup_mock_env.js';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import {
  getActiveTimePhase,
  getDailyJourneySnapshot,
  buildAiMicroQuestPayload,
  generateOfflineMicroQuests,
  renderDashboardJourneyMarkup,
  attachDashboardJourneyListeners
} from '../src/services/journeyCoordinator.js';
import { cloudFunctionsService } from '../src/services/cloudFunctionsService.js';
import { buildChildStoryContext } from '../src/services/bedtimeStoryService.js';
import { renderDashboardView } from '../src/views/DashboardView.js';
import { renderWorldAdventureMapView } from '../src/views/WorldAdventureMapView.js';

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
    failed++;
  }
}

console.log('\n🧪 Daily Journey Coordinator & Repaired AI Micro-Quests Verification\n');

// Reset test heroes
const heroA = {
  id: 'hero_maya',
  name: 'Maya',
  readingLevel: 'independent',
  gameDifficulty: 'hard',
  level: 3,
  xp: 20,
  xpNext: 100,
  coins: 50,
  points: 10,
  streak: 4,
  title: 'Brave Explorer',
  avatar: 'assets/avatars/hero_1.png',
  activePetId: '2', // Raptor (dino)
  hasChosenStarterPet: true,
  unlockedPetIds: ['1', '2'],
  interests: ['dinosaurs', 'space']
};
const heroB = {
  id: 'hero_leo',
  name: 'Leo',
  readingLevel: 'pre_reader',
  gameDifficulty: 'easy',
  level: 1,
  xp: 0,
  xpNext: 100,
  coins: 20,
  points: 5,
  streak: 2,
  title: 'Little Explorer',
  avatar: 'assets/avatars/hero_2.png',
  activePetId: '1',
  hasChosenStarterPet: true,
  unlockedPetIds: ['1']
};

store.state.heroes = [heroA, heroB];
store.state.selectedHero = heroA;
store.state.taskCompletionLogs = [];
store.state.pendingApprovals = [];
store.state.dailyJourneyByHero = {};
store.state.aiQuests = [];
store.state.heroAiQuestsMap = {};
store.state.activeExpeditions = [];
if (typeof store.completeOnboarding === 'function') {
  store.completeOnboarding();
}

await test('1. getActiveTimePhase aligns all 4 local-time phases with WORLD_BIOMES', () => {
  const morning = getActiveTimePhase(new Date(2026, 4, 10, 8, 30));
  const afternoon = getActiveTimePhase(new Date(2026, 4, 10, 14, 15));
  const evening = getActiveTimePhase(new Date(2026, 4, 10, 18, 0));
  const bedtime = getActiveTimePhase(new Date(2026, 4, 10, 21, 0));

  assert.equal(morning.id, 'morning');
  assert.equal(morning.biome.id, 'whispering_meadows');
  assert.equal(afternoon.id, 'afternoon');
  assert.equal(afternoon.biome.id, 'sunken_lagoon');
  assert.equal(evening.id, 'evening');
  assert.equal(evening.biome.id, 'molten_volcano');
  assert.equal(bedtime.id, 'bedtime');
  assert.equal(bedtime.biome.id, 'crystal_summit');
});

await test('2. journeyCoordinator renders Today\'s Adventure Arc and gates Evening Wind-Down by phase while DashboardView stays streamlined on the Explorer Palette', () => {
  const morningSnap = getDailyJourneySnapshot(store, { heroId: heroA.id, now: new Date(2026, 4, 10, 8, 30) });
  const morningJourneyHtml = renderDashboardJourneyMarkup(morningSnap, heroA);
  assert.ok(morningJourneyHtml.includes('id="dash-adventure-arc-card"'), 'Adventure Arc card rendered');
  assert.ok(morningJourneyHtml.includes("Today's Adventure Arc"), 'Adventure Arc heading rendered');
  assert.ok(morningJourneyHtml.includes('id="dash-adventure-arc-cta-btn"'), 'Primary next-step CTA rendered');
  assert.ok(!morningJourneyHtml.includes('id="dashboard-evening-sanctuary-banner"'), 'Evening Wind-Down banner hidden in morning');
  assert.ok(!morningJourneyHtml.includes('#a78bfa') && !morningJourneyHtml.includes('#2a1d4a') && !morningJourneyHtml.includes('pink-') && !morningJourneyHtml.includes('purple-'), 'Strict Explorer Palette: zero pink/purple in journeyCoordinator markup');

  const eveningSnap = getDailyJourneySnapshot(store, { heroId: heroA.id, now: new Date(2026, 4, 10, 18, 30) });
  const eveningJourneyHtml = renderDashboardJourneyMarkup(eveningSnap, heroA);
  assert.ok(eveningJourneyHtml.includes('id="dashboard-evening-sanctuary-banner"'), 'Evening Wind-Down banner surfaces automatically in evening');

  const dashHtml = renderDashboardView({ now: new Date(2026, 4, 10, 8, 30) });
  assert.ok(dashHtml.includes('id="dashboard-quest-tabs"'), 'Streamlined DashboardView renders segmented quest tabs');
  assert.ok(!dashHtml.includes('id="dashboard-evening-sanctuary-banner"'), 'Streamlined DashboardView omits duplicate Evening Wind-Down banner');
  assert.ok(!dashHtml.includes('#a78bfa') && !dashHtml.includes('#2a1d4a') && !dashHtml.includes('pink-') && !dashHtml.includes('purple-'), 'Strict Explorer Palette: zero pink/purple in DashboardView');
});

await test('3. buildAiMicroQuestPayload filters logs by hero.id and sends real age, heroName/childName, petArchetype, focusAreas, learningGaps, and timePhase', () => {
  const todayIso = new Date().toISOString();
  store.state.taskCompletionLogs = [
    { id: 'l1', heroId: 'hero_maya', taskId: 'make_bed', taskTitle: 'Make Bed', completedAt: todayIso, status: 'approved' },
    { id: 'l2', heroId: 'hero_leo', taskId: 'drink_water', taskTitle: 'Drink Water', completedAt: todayIso, status: 'approved' }
  ];

  const afternoonToday = new Date();
  afternoonToday.setHours(14, 0, 0, 0);
  const payload = buildAiMicroQuestPayload(store, { heroId: 'hero_maya', now: afternoonToday });
  assert.equal(payload.heroId, 'hero_maya');
  assert.equal(payload.heroName, 'Maya');
  assert.equal(payload.childName, 'Maya');
  assert.notEqual(payload.childName, payload.heroId);
  assert.equal(payload.childAge, 7);
  assert.equal(payload.ageTier, 'kid');
  assert.equal(payload.petArchetype, 'dino');
  assert.equal(payload.timePhase, 'afternoon');
  assert.deepEqual(payload.completedHabits, ['Make Bed'], 'Only Maya\'s completed habits are included (Leo\'s excluded)');
  assert.ok(Array.isArray(payload.focusAreas) && payload.focusAreas.length > 0, 'focusAreas populated');
  assert.ok(Array.isArray(payload.learningGaps) && payload.learningGaps.length > 0, 'learningGaps populated');
});

await test('4. Offline fallback returns 3 age-appropriate quests excluding completed habits and marks source as offline', async () => {
  const offlineRes = generateOfflineMicroQuests({
    heroName: 'Leo',
    childAge: 3,
    ageTier: 'toddler',
    petName: 'Rex',
    petArchetype: 'dino',
    timePhase: 'afternoon',
    completedHabits: ['Drink Water', 'Clean Toys'],
    completedTaskIds: ['drink_water', 'clean_toys']
  });

  assert.equal(offlineRes.success, true);
  assert.equal(offlineRes.source, 'offline');
  assert.equal(offlineRes.quests.length, 3);
  for (const q of offlineRes.quests) {
    assert.equal(q.source, 'offline');
    const combined = `${q.title} ${q.targetAction} ${q.choreKey}`.toLowerCase();
    assert.ok(!combined.includes('water'), `Completed habit drink_water must be excluded (got ${q.title})`);
    assert.ok(!combined.includes('toy') && !combined.includes('tidy'), `Completed habit clean_toys must be excluded (got ${q.title})`);
  }

  // Simulate cloud failure via cloudFunctionsService.generateDailyMicroQuests
  const cloudFailRes = await cloudFunctionsService.generateDailyMicroQuests(
    {
      heroName: 'Maya',
      childAge: 7,
      ageTier: 'kid',
      petName: 'Raptor',
      petArchetype: 'dino',
      timePhase: 'morning',
      completedHabits: ['Drink Water']
    },
    {
      callableFn: async () => {
        throw new Error('Simulated cloud timeout');
      }
    }
  );
  assert.equal(cloudFailRes.success, true);
  assert.equal(cloudFailRes.source, 'offline');
  assert.equal(cloudFailRes.quests.length, 3);
  assert.ok(cloudFailRes.quests.every((q) => !String(q.targetAction).toLowerCase().includes('water')));
});

await test('5. Completing an AI Spark Quest updates Adventure Arc, advances linked World Adventure Map waypoint, boosts pet expedition, preserves parent approval, and appears in bedtime story context', () => {
  store.state.selectedHero = heroA;
  store.state.taskCompletionLogs = [];
  store.state.pendingApprovals = [];
  store.state.dailyJourneyByHero = {};
  const initialEndTime = Date.now() + 60 * 60 * 1000;
  store.state.activeExpeditions = [{ id: 'exp_test', petId: '2', petName: 'Raptor', biomeName: 'Sunken Lagoon', endTime: initialEndTime }];

  const waterQuest = {
    id: 'offline_quest_drink_water_1',
    choreKey: 'drink_water',
    title: 'Dino Water Splash with Raptor',
    description: 'Drink a fresh cup of cool water to boost Raptor!',
    category: 'active',
    targetAction: 'Drink water',
    coinReward: 25,
    pointReward: 10,
    xpReward: 35,
    icon: 'local_drink',
    source: 'offline'
  };
  store.setAiQuests([waterQuest], heroA.id);

  const afternoonToday = new Date();
  afternoonToday.setHours(14, 0, 0, 0);
  const beforeSnap = getDailyJourneySnapshot(store, { heroId: heroA.id, now: afternoonToday });
  assert.equal(beforeSnap.completedStopsCount, 0);

  store.completeAiQuest(waterQuest.id);

  const afterSnap = getDailyJourneySnapshot(store, { heroId: heroA.id, now: afternoonToday });
  assert.equal(afterSnap.completedStopsCount, 1, 'Adventure Arc map stops count incremented');
  assert.equal(store.isJourneyWaypointCompletedToday('wp_hydration', heroA.id), true, 'Linked wp_hydration waypoint marked done');
  assert.ok(store.state.activeExpeditions[0].endTime < initialEndTime, 'Active pet expedition received turbo boost');
  assert.ok(
    store.state.pendingApprovals.some((p) => p.taskId === waterQuest.id && p.status === 'pending'),
    'Parent approval workflow remains intact for Gold Points'
  );

  // Verify WorldAdventureMapView reflects the completed waypoint
  const mapHtml = renderWorldAdventureMapView();
  assert.ok(mapHtml.includes('Dragon Sip Hydration'), 'WorldAdventureMapView renders hydration waypoint');

  // Verify bedtime story context includes the completed AI Spark Quest and map stop
  const storyCtx = buildChildStoryContext(heroA.id);
  assert.ok(
    storyCtx.daytimeAccomplishments.aiSparkQuests.includes('Dino Water Splash with Raptor'),
    'Bedtime story context includes completed AI Spark Quest'
  );
  assert.ok(
    storyCtx.daytimeAccomplishments.completedMapStops.includes('Dragon Sip Hydration'),
    'Bedtime story context includes linked map stop'
  );
  assert.ok(
    storyCtx.daytimeAccomplishments.celebrationHook.includes('Dino Water Splash with Raptor'),
    'Celebration hook references completed AI Spark Quest'
  );
});

await test('6. Orphaned QuestMapView.js is removed, Cloud Functions client is consolidated, and subagents.ts uses gemini-3.7-flash', () => {
  assert.equal(fs.existsSync('src/views/QuestMapView.js'), false, 'src/views/QuestMapView.js must be deleted');
  assert.equal(typeof cloudFunctionsService.generateDailyMicroQuests, 'function', 'Consolidated generateDailyMicroQuests exists on cloudFunctionsService');
  const subagentsSrc = fs.readFileSync('functions/src/subagents.ts', 'utf8');
  const microQuestFnIdx = subagentsSrc.indexOf('export const generateDailyMicroQuests');
  const microQuestSection = subagentsSrc.slice(microQuestFnIdx);
  assert.ok(microQuestSection.includes('"gemini-3.7-flash"'), 'generateDailyMicroQuests uses valid gemini-3.7-flash model');
  assert.ok(!microQuestSection.includes('gemini-3.8-flash'), 'generateDailyMicroQuests no longer references invalid gemini-3.8-flash');
  assert.ok(microQuestSection.includes('data.heroName') && microQuestSection.includes('source: "cloud"'), 'generateDailyMicroQuests accepts heroName and returns explicit source metadata');
});

await test('7. Dashboard adventure stepper exposes ARIA tablist/tabpanel linkage and supports click and keyboard navigation without duplicate listeners', () => {
  const host = document.createElement('div');
  const morningDate = new Date(2026, 4, 10, 8, 30);
  try {
    const morningSnap = getDailyJourneySnapshot(store, { heroId: heroA.id, now: morningDate });
    const html = renderDashboardJourneyMarkup(morningSnap, heroA);

    assert.match(html, /id="dash-adventure-stepper-tabs" role="tablist" aria-label="Daily adventure phases"/);
    assert.match(html, /id="dash-phase-tab-morning"[^>]*aria-selected="true" tabindex="0" aria-controls="dash-next-adventure-panel"/);
    assert.match(html, /id="dash-phase-tab-afternoon"[^>]*aria-selected="false" tabindex="-1" aria-controls="dash-next-adventure-panel"/);
    assert.match(html, /id="dash-next-adventure-panel" role="tabpanel" aria-labelledby="dash-phase-tab-morning"[^>]*data-purpose="next-adventure-box"/);

    host.innerHTML = html;
    const tablist = document.getElementById('dash-adventure-stepper-tabs');
    const tabs = tablist.querySelectorAll('.dash-phase-step-btn');
    assert.equal(tabs.length, 4);

    const focused = [];
    const previewed = [];
    let notifyCalls = 0;
    tabs.forEach((tab) => {
      tab.focus = () => focused.push(tab.id);
    });

    const deps = {
      store: { notify: () => { notifyCalls += 1; } },
      Sound: { tap: () => {}, click: () => {} },
      speakRex: () => {},
      launchToothbrushBattle: () => {},
      onTogglePhasePreview: (phase) => previewed.push(phase)
    };

    attachDashboardJourneyListeners(deps);
    attachDashboardJourneyListeners(deps);

    const sendKey = (target, key) => {
      let prevented = false;
      tablist.dispatchEvent({
        type: 'keydown',
        key,
        target,
        preventDefault: () => { prevented = true; }
      });
      assert.equal(prevented, true, `Expected preventDefault for ${key}`);
    };

    sendKey(tabs[0], 'ArrowRight');
    sendKey(tabs[1], 'End');
    sendKey(tabs[3], 'ArrowLeft');
    sendKey(tabs[2], 'Home');
    tabs[1].click();

    assert.deepEqual(previewed, ['afternoon', 'bedtime', 'evening', 'morning', 'afternoon']);
    assert.deepEqual(focused, [
      'dash-phase-tab-afternoon',
      'dash-phase-tab-bedtime',
      'dash-phase-tab-evening',
      'dash-phase-tab-morning'
    ]);
    assert.equal(notifyCalls, 5);
  } finally {
    host.innerHTML = '';
  }
});

console.log(`\n=============================================`);
console.log(`DAILY JOURNEY COORDINATOR RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================\n`);
process.exit(failed > 0 ? 1 : 0);
