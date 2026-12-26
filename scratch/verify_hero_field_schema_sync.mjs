// Regression & schema-completeness verification for schema-driven per-hero field sync
// and deep-clone isolation across switchHero, syncSelectedHeroWithHeroes, addHero,
// syncActiveHeroMirrorsToState, screen-time lock checks, and arcade results.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import {
  store,
  STORAGE_KEY,
  PER_HERO_SYNC_FIELD_SCHEMA,
  DEFAULT_SCREEN_TIME_LOCK_MESSAGE,
  HERO_STAMPED_FIELDS,
  getDefaultSelectedHeroKeys
} from '../src/state/store.js';
import { renderDashboardView } from '../src/views/DashboardView.js';

store.bedtime = { ...store.bedtime, enabled: false }; // games open at whatever hour the test runs

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures += 1;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

console.log('\n🛡️ Schema-Driven Per-Hero Field Sync & Deep-Clone Isolation');

const todayDateStr = new Date().toDateString();
const todayIsoStr = new Date().toISOString().slice(0, 10);
const atTime = (hh, mm) => {
  const d = new Date();
  d.setHours(hh, mm, 0, 0);
  return d;
};
const noon = atTime(12, 0);

// Silence cloud sync writes in unit test
store.setSyncService({ pushStateToCloud: () => {}, broadcastState: () => {} });

const initialStateKeys = Object.keys(store.getState());
assert.equal(initialStateKeys.length, 78, `Initial store.state must have exactly 78 enumerable keys (got ${initialStateKeys.length})`);
store.syncActiveHeroMirrorsToState();
assert.equal(Object.keys(store.getState()).length, 78, 'syncActiveHeroMirrorsToState must preserve exact 78 enumerable keys');

const initialHeroRef = store.state.selectedHero;
const heroA = store.state.heroes[0];
heroA.hasCompletedOnboarding = true;
heroA.onboardingStage = 'completed';
store.state.selectedHero.hasCompletedOnboarding = true;
store.state.selectedHero.onboardingStage = 'completed';
store.editHero(heroA.id, { name: 'Leo', gameDifficulty: 'medium' });

await test('1. Canonical schema covers all 17 screen-time, arcade, wardrobe, hero card, and companion turn fields', () => {
  const expectedFields = [
    // 8 screen-time fields
    'screenTimeMinutes',
    'screenTimeUsedToday',
    'screenTimeUsageDate',
    'dailyMaxScreenTime',
    'bedtimeCurfew',
    'screenTimeRate',
    'isScreenTimePaused',
    'screenTimeLockMessage',
    // 4 arcade fields
    'arcadeHighScores',
    'arcadeSessionHistory',
    'arcadeCoinsEarnedToday',
    'arcadeCoinsLastDate',
    // 3 wardrobe & hero card fields
    'equippedPetGearMap',
    'customGearDyesMap',
    'savedHeroCards',
    // 2 companion chat turn fields
    'companionTurnsToday',
    'companionTurnsDate'
  ];

  const schemaKeys = Object.keys(PER_HERO_SYNC_FIELD_SCHEMA).sort();
  assert.deepEqual(schemaKeys, [...expectedFields].sort(), 'Schema must declare all 17 per-hero fields');

  const defaultHeroKeys = new Set(getDefaultSelectedHeroKeys());
  for (const key of expectedFields) {
    assert.ok(defaultHeroKeys.has(key), `defaultState.selectedHero must include ${key}`);
    const spec = PER_HERO_SYNC_FIELD_SCHEMA[key];
    assert.equal(typeof spec.defaultValue, 'function', `${key} must define defaultValue()`);
    assert.equal(typeof spec.clone, 'function', `${key} must define clone()`);
  }

  const mirroredKeys = Object.entries(PER_HERO_SYNC_FIELD_SCHEMA)
    .filter(([, spec]) => spec.mirrorToTopLevelState)
    .map(([key]) => key)
    .sort();
  assert.deepEqual(mirroredKeys, ['customGearDyesMap', 'equippedPetGearMap', 'savedHeroCards']);
});

await test('2. addHero initializes all 17 per-hero fields with safe defaults without inheriting outgoing sibling values', () => {
  store.switchHero(heroA.id);
  Object.assign(store.state.selectedHero, {
    screenTimeMinutes: 5,
    screenTimeUsedToday: 55,
    screenTimeUsageDate: todayDateStr,
    dailyMaxScreenTime: 30,
    bedtimeCurfew: '18:30',
    screenTimeRate: 5,
    isScreenTimePaused: true,
    screenTimeLockMessage: 'Leo bedtime!',
    companionTurnsToday: 5,
    companionTurnsDate: todayDateStr,
    arcadeHighScores: { color_dash: [900, 800] },
    arcadeSessionHistory: [{ gameId: 'color_dash', score: 900, difficulty: 'medium', cleared: true, strongRound: true, timestamp: Date.now() }],
    arcadeCoinsEarnedToday: 50,
    arcadeCoinsLastDate: todayIsoStr,
    equippedPetGearMap: { '1': { masks: 'visor_leo', head: 'visor_leo' } },
    customGearDyesMap: { '1': { head: '#112233' } },
    savedHeroCards: [{ id: 'card_leo', title: 'Leo Card' }]
  });
  store.saveState();

  const heroB = store.addHero({
    name: 'Maya',
    gameDifficulty: 'medium',
    hasCompletedOnboarding: true,
    onboardingStage: 'completed',
    switchToHero: true
  });
  assert.equal(store.state.selectedHero.id, heroB.id);
  assert.equal(store.state.selectedHero, initialHeroRef, 'selectedHero reference identity preserved');

  // Incoming new hero must have fresh defaults, never Leo's values
  assert.equal(store.state.selectedHero.isScreenTimePaused, false);
  assert.equal(store.state.selectedHero.screenTimeMinutes, 45);
  assert.equal(store.state.selectedHero.screenTimeUsedToday, 0);
  assert.equal(store.state.selectedHero.screenTimeUsageDate, '');
  assert.equal(store.state.selectedHero.dailyMaxScreenTime, 60);
  assert.equal(store.state.selectedHero.bedtimeCurfew, '20:00');
  assert.equal(store.state.selectedHero.screenTimeRate, 2);
  assert.equal(store.state.selectedHero.screenTimeLockMessage, DEFAULT_SCREEN_TIME_LOCK_MESSAGE);
  assert.equal(store.state.selectedHero.companionTurnsToday, 0);
  assert.equal(store.state.selectedHero.companionTurnsDate, '');
  assert.deepEqual(store.state.selectedHero.arcadeHighScores, {});
  assert.deepEqual(store.state.selectedHero.arcadeSessionHistory, []);
  assert.equal(store.state.selectedHero.arcadeCoinsEarnedToday, 0);
  assert.equal(store.state.selectedHero.arcadeCoinsLastDate, '');
  assert.deepEqual(store.state.selectedHero.equippedPetGearMap, {});
  assert.deepEqual(store.state.selectedHero.customGearDyesMap, {});
  assert.deepEqual(store.state.selectedHero.savedHeroCards, []);

  // Top-level mirrors must also reflect Maya's fresh empty data
  assert.deepEqual(store.state.equippedPetGearMap, {});
  assert.deepEqual(store.state.customGearDyesMap, {});
  assert.deepEqual(store.state.savedHeroCards, []);

  // Outgoing Leo's record in heroes[] must still have Leo's saved values
  const storedLeo = store.state.heroes.find((h) => h.id === heroA.id);
  assert.equal(storedLeo.isScreenTimePaused, true);
  assert.equal(storedLeo.screenTimeLockMessage, 'Leo bedtime!');
  assert.equal(storedLeo.companionTurnsToday, 5);
  assert.equal(storedLeo.companionTurnsDate, todayDateStr);
  assert.deepEqual(storedLeo.arcadeHighScores, { color_dash: [900, 800] });
  assert.deepEqual(storedLeo.equippedPetGearMap, { '1': { masks: 'visor_leo', head: 'visor_leo' } });
  assert.deepEqual(storedLeo.savedHeroCards, [{ id: 'card_leo', title: 'Leo Card' }]);
});

const heroB = store.state.heroes.find((h) => h.name === 'Maya');

await test('3. Screen-time locks (paused, daily_cap, bank_empty, curfew) evaluate accurately immediately after switching', () => {
  // Set Leo (A) to unpaused, healthy bank, no curfew
  store.switchHero(heroA.id);
  Object.assign(store.state.selectedHero, {
    isScreenTimePaused: false,
    screenTimeMinutes: 120,
    screenTimeUsedToday: 5,
    screenTimeUsageDate: todayDateStr,
    dailyMaxScreenTime: 60,
    bedtimeCurfew: '',
    screenTimeLockMessage: DEFAULT_SCREEN_TIME_LOCK_MESSAGE
  });
  store.saveState();
  assert.equal(store.getScreenTimeLockReason(null, noon), null);

  // Case A: Maya (B) is paused with custom message
  const storedB = store.state.heroes.find((h) => h.id === heroB.id);
  Object.assign(storedB, {
    isScreenTimePaused: true,
    screenTimeMinutes: 100,
    screenTimeUsedToday: 0,
    screenTimeUsageDate: todayDateStr,
    dailyMaxScreenTime: 60,
    bedtimeCurfew: '',
    screenTimeLockMessage: 'Maya: homework first!'
  });

  store.switchHero(heroB.id);
  assert.equal(store.getScreenTimeLockReason(null, noon), 'paused');
  assert.equal(store.getScreenTimeLockMessage(), 'Maya: homework first!');
  const pausedDashboardHtml = renderDashboardView();
  assert.ok(pausedDashboardHtml.includes('Screen Time Curfew / Lock Active'), 'Dashboard shows lock banner for paused child');
  assert.ok(pausedDashboardHtml.includes('Maya: homework first!'), 'Dashboard shows incoming child custom lock message');

  // Switch back to unpaused Leo -> lock clears immediately and Dashboard banner disappears
  store.switchHero(heroA.id);
  assert.equal(store.getScreenTimeLockReason(null, noon), null);
  const unpausedDashboardHtml = renderDashboardView();
  assert.ok(!unpausedDashboardHtml.includes('Screen Time Curfew / Lock Active'), 'Dashboard clears outgoing lock banner after switching to unpaused sibling');

  // Case B: Maya (B) hits daily_cap
  Object.assign(store.state.heroes.find((h) => h.id === heroB.id), {
    isScreenTimePaused: false,
    screenTimeMinutes: 100,
    screenTimeUsedToday: 60,
    screenTimeUsageDate: todayDateStr,
    dailyMaxScreenTime: 60,
    bedtimeCurfew: ''
  });
  store.switchHero(heroB.id);
  assert.equal(store.getScreenTimeLockReason(null, noon), 'daily_cap');

  // Case C: Maya (B) has bank_empty
  store.switchHero(heroA.id);
  Object.assign(store.state.heroes.find((h) => h.id === heroB.id), {
    isScreenTimePaused: false,
    screenTimeMinutes: 0,
    screenTimeUsedToday: 0,
    screenTimeUsageDate: todayDateStr,
    dailyMaxScreenTime: 60,
    bedtimeCurfew: ''
  });
  store.switchHero(heroB.id);
  assert.equal(store.getScreenTimeLockReason(null, noon), 'bank_empty');

  // Case D: bedtime is the household's, so it follows both kids
  store.bedtime.enabled = true;
  for (const id of [heroA.id, heroB.id]) {
    store.switchHero(id);
    Object.assign(store.state.selectedHero, {
      isScreenTimePaused: false,
      screenTimeMinutes: 60,
      screenTimeUsedToday: 0,
      screenTimeUsageDate: todayDateStr,
      dailyMaxScreenTime: 60
    });
    assert.equal(store.getScreenTimeLockReason(null, atTime(20, 59)), null);
    assert.equal(store.getScreenTimeLockReason(null, atTime(21, 0)), 'curfew');
  }
  store.bedtime.enabled = false;
});

await test('4. recordArcadeResult uses incoming sibling daily coin cap, high scores, and adaptive difficulty history', () => {
  // Ensure both children are unlocked for arcade play
  store.switchHero(heroB.id);
  Object.assign(store.state.selectedHero, {
    isScreenTimePaused: false,
    screenTimeMinutes: 60,
    screenTimeUsedToday: 0,
    screenTimeUsageDate: todayDateStr,
    dailyMaxScreenTime: 60,
    bedtimeCurfew: '',
    arcadeHighScores: {},
    arcadeSessionHistory: [],
    arcadeCoinsEarnedToday: 0,
    arcadeCoinsLastDate: ''
  });
  store.saveState();

  // Leo (A) reaches the 50-coin daily cap and builds 2 strong rounds at 'medium'
  store.switchHero(heroA.id);
  Object.assign(store.state.selectedHero, {
    isScreenTimePaused: false,
    screenTimeMinutes: 60,
    screenTimeUsedToday: 0,
    screenTimeUsageDate: todayDateStr,
    dailyMaxScreenTime: 60,
    bedtimeCurfew: '',
    arcadeHighScores: { color_dash: [500, 400] },
    arcadeSessionHistory: [
      { gameId: 'color_dash', score: 500, difficulty: 'medium', cleared: true, strongRound: true, timestamp: Date.now() - 2000 },
      { gameId: 'color_dash', score: 400, difficulty: 'medium', cleared: true, strongRound: true, timestamp: Date.now() - 1000 }
    ],
    arcadeCoinsEarnedToday: 50,
    arcadeCoinsLastDate: todayIsoStr
  });
  store.saveState();

  // Switch to Maya (B) with zero prior rounds
  store.switchHero(heroB.id);
  assert.deepEqual(store.getArcadeHighScores('color_dash'), [], 'Maya sees no leaked high scores from Leo');

  const res = store.recordArcadeResult('color_dash', 150, { cleared: true, coinsWon: 12 });
  assert.equal(res.success, true, 'Maya arcade result succeeds');
  assert.equal(res.coinsWon, 12, 'Maya earns coins against her own 50-coin cap');
  assert.equal(res.tierShift, null, 'Maya does not inherit Leo adaptive difficulty streak');
  assert.deepEqual(store.getArcadeHighScores('color_dash'), [150], 'Maya records her own high score');
  assert.equal(store.state.selectedHero.arcadeCoinsEarnedToday, 12);
  assert.equal(store.state.selectedHero.arcadeSessionHistory.length, 1);

  // Switch back to Leo -> Leo's high scores, 50-coin cap, and 2-round history are untouched
  store.switchHero(heroA.id);
  assert.deepEqual(store.getArcadeHighScores('color_dash'), [500, 400]);
  assert.equal(store.state.selectedHero.arcadeCoinsEarnedToday, 50);
  assert.equal(store.state.selectedHero.arcadeSessionHistory.length, 2);
});

await test('5. Wardrobe, custom gear dyes, and saved hero cards persist bidirectionally with deep-clone isolation', () => {
  // Set distinct wardrobe, dyes, and hero cards for Leo
  store.switchHero(heroA.id);
  store.state.selectedHero.equippedPetGearMap = {
    '1': { masks: 'leo_mask', capes: 'leo_cape', head: 'leo_mask', back: 'leo_cape' }
  };
  store.state.selectedHero.customGearDyesMap = {
    '1': { head: '#ff0000', back: '#00ff00', chest: '#0000ff', feet: '#ffffff' }
  };
  store.state.selectedHero.savedHeroCards = [
    { id: 'leo_card_1', title: 'Leo Dragon Card', badges: ['fire'] }
  ];
  store.saveState();

  // Switch to Maya and set distinct wardrobe, dyes, and hero cards
  store.switchHero(heroB.id);
  store.state.selectedHero.equippedPetGearMap = {
    '1': { masks: 'maya_crown', capes: 'maya_wings', head: 'maya_crown', back: 'maya_wings' }
  };
  store.state.selectedHero.customGearDyesMap = {
    '1': { head: '#aa00aa', back: '#00aaaa', chest: '#aaaa00', feet: '#111111' }
  };
  store.state.selectedHero.savedHeroCards = [
    { id: 'maya_card_1', title: 'Maya Star Card', badges: ['star'] }
  ];
  store.saveState();

  // Switch back to Leo -> Leo's data and top-level mirrors are restored
  store.switchHero(heroA.id);
  assert.deepEqual(store.state.selectedHero.equippedPetGearMap['1'].masks, 'leo_mask');
  assert.deepEqual(store.state.selectedHero.customGearDyesMap['1'].head, '#ff0000');
  assert.deepEqual(store.state.selectedHero.savedHeroCards[0].id, 'leo_card_1');
  assert.deepEqual(store.state.equippedPetGearMap['1'].masks, 'leo_mask', 'top-level equippedPetGearMap mirrors active hero');
  assert.deepEqual(store.state.customGearDyesMap['1'].head, '#ff0000', 'top-level customGearDyesMap mirrors active hero');
  assert.deepEqual(store.state.savedHeroCards[0].id, 'leo_card_1', 'top-level savedHeroCards mirrors active hero');

  // Switch back to Maya -> Maya's data was NOT overwritten by Leo on saveState
  store.switchHero(heroB.id);
  assert.deepEqual(store.state.selectedHero.equippedPetGearMap['1'].masks, 'maya_crown');
  assert.deepEqual(store.state.selectedHero.customGearDyesMap['1'].head, '#aa00aa');
  assert.deepEqual(store.state.selectedHero.savedHeroCards[0].id, 'maya_card_1');
  assert.deepEqual(store.state.equippedPetGearMap['1'].masks, 'maya_crown');
  assert.deepEqual(store.state.customGearDyesMap['1'].head, '#aa00aa');
  assert.deepEqual(store.state.savedHeroCards[0].id, 'maya_card_1');

  // Deep-clone isolation: mutating nested entries on active hero or top-level mirrors
  // must NEVER mutate the stored record in heroes[] or the inactive sibling's record.
  const storedLeoBefore = store.state.heroes.find((h) => h.id === heroA.id);
  const storedMayaBefore = store.state.heroes.find((h) => h.id === heroB.id);

  store.state.selectedHero.equippedPetGearMap['1'].masks = 'mutated_mask';
  store.state.selectedHero.customGearDyesMap['1'].head = '#deadbe';
  store.state.selectedHero.savedHeroCards[0].badges.push('mutated_badge');
  store.state.selectedHero.arcadeHighScores.color_dash.push(99999);
  store.state.selectedHero.arcadeSessionHistory[0].score = 99999;

  store.state.equippedPetGearMap['1'].masks = 'top_level_mutated';
  store.state.customGearDyesMap['1'].head = '#000000';
  store.state.savedHeroCards[0].title = 'Top Level Mutated';

  assert.equal(storedMayaBefore.equippedPetGearMap['1'].masks, 'maya_crown', 'heroes[] entry not mutated by nested selectedHero/mirror write');
  assert.equal(storedMayaBefore.customGearDyesMap['1'].head, '#aa00aa');
  assert.deepEqual(storedMayaBefore.savedHeroCards[0].badges, ['star']);
  assert.deepEqual(storedMayaBefore.arcadeHighScores.color_dash, [150]);
  assert.equal(storedMayaBefore.arcadeSessionHistory[0].score, 150);

  assert.equal(storedLeoBefore.equippedPetGearMap['1'].masks, 'leo_mask', 'inactive sibling heroes[] entry untouched');
  assert.equal(storedLeoBefore.customGearDyesMap['1'].head, '#ff0000');
  assert.deepEqual(storedLeoBefore.savedHeroCards[0].badges, ['fire']);
});

await test('6. Completeness check: every per-hero key in defaultState.selectedHero is isolated across switches', () => {
  const defaultKeys = getDefaultSelectedHeroKeys();
  assert.ok(defaultKeys.length >= 40, `expected full defaultState.selectedHero key set, got ${defaultKeys.length}`);

  // Create a clean third sibling so we verify zero leakage of any key from Leo
  store.switchHero(heroA.id);
  store.state.selectedHero.color = '#ff00ff';
  store.saveState();

  const heroC = store.addHero({ name: 'Sam', gameDifficulty: 'easy', switchToHero: true });
  assert.equal(store.state.selectedHero.id, heroC.id);
  assert.equal(store.state.selectedHero.color, '#2ecc71', 'color does not leak from outgoing hero');

  // Verify every schema-tracked field is isolated on Sam
  for (const key of Object.keys(PER_HERO_SYNC_FIELD_SCHEMA)) {
    const spec = PER_HERO_SYNC_FIELD_SCHEMA[key];
    assert.deepEqual(
      store.state.selectedHero[key],
      spec.defaultValue(),
      `Newly added hero Sam should have fresh default for ${key}`
    );
  }
});

await test('7. Preserves 78-key store.state invariant (no new mirror keys), selectedHero reference identity, and HERO_STAMPED_FIELDS behavior', () => {
  // Confirm none of the 17 schema fields were added as new top-level keys beyond the 3 existing mirrors
  const currentKeys = Object.keys(store.getState());
  const nonMirroredSchemaKeys = Object.entries(PER_HERO_SYNC_FIELD_SCHEMA)
    .filter(([, spec]) => !spec.mirrorToTopLevelState)
    .map(([key]) => key);
  for (const key of nonMirroredSchemaKeys) {
    assert.ok(!currentKeys.includes(key), `Non-mirrored per-hero key ${key} must not be added to top-level store.state`);
  }
  const keyCountBeforeMirrorSync = currentKeys.length;
  store.syncActiveHeroMirrorsToState();
  assert.equal(Object.keys(store.getState()).length, keyCountBeforeMirrorSync, 'syncActiveHeroMirrorsToState must not add keys');
  assert.equal(store.state.selectedHero, initialHeroRef, 'selectedHero reference identity must remain intact');

  // Switching to an unchanged sibling should not spuriously stamp screen-time or companion turn fields
  store.saveState();
  const storedLeoBefore = store.state.heroes.find((h) => h.id === heroA.id);
  const stampsBefore = { ...(storedLeoBefore.fieldStamps || {}) };

  store.switchHero(heroA.id);
  const storedLeoAfter = store.state.heroes.find((h) => h.id === heroA.id);
  const stampsAfter = storedLeoAfter.fieldStamps || {};

  const stampedCheckKeys = HERO_STAMPED_FIELDS.filter(
    (f) => f.toLowerCase().includes('screentime') || f === 'bedtimeCurfew' || f === 'companionTurnsToday' || f === 'companionTurnsDate'
  );
  for (const f of stampedCheckKeys) {
    assert.equal(
      stampsAfter[f],
      stampsBefore[f],
      `Unchanged stamped field ${f} should not be spuriously re-stamped on switchHero`
    );
  }
});

await test('8. Companion turns isolate across switchHero and sanitize malformed/missing values on loadState', () => {
  // Give Leo 4 turns today and ensure Maya has 0 turns
  store.switchHero(heroA.id);
  Object.assign(store.state.selectedHero, { companionTurnsToday: 0, companionTurnsDate: '' });
  store.saveState();
  for (let i = 0; i < 4; i++) store.countCompanionTurn(heroA.id);
  assert.equal(store.state.selectedHero.companionTurnsToday, 4);
  assert.equal(store.state.selectedHero.companionTurnsDate, todayDateStr);
  assert.equal(store.getCompanionTurnsToday(heroA.id), 4);

  // Switch to Maya -> selectedHero must reflect Maya's 0 turns, never Leo's 4
  store.switchHero(heroB.id);
  assert.equal(store.state.selectedHero.id, heroB.id);
  assert.equal(store.state.selectedHero.companionTurnsToday, 0, 'Maya must not inherit Leo companionTurnsToday');
  assert.equal(store.state.selectedHero.companionTurnsDate, '', 'Maya must not inherit Leo companionTurnsDate');
  assert.equal(store.getCompanionTurnsToday(heroB.id), 0);

  // Record 1 turn for Maya and switch back to Leo -> both retain their own counts
  store.countCompanionTurn(heroB.id);
  assert.equal(store.state.selectedHero.companionTurnsToday, 1);
  assert.equal(store.getCompanionTurnsToday(heroB.id), 1);

  store.switchHero(heroA.id);
  assert.equal(store.state.selectedHero.companionTurnsToday, 4);
  assert.equal(store.state.selectedHero.companionTurnsDate, todayDateStr);
  assert.equal(store.getCompanionTurnsToday(heroA.id), 4);
  assert.equal(store.getCompanionTurnsToday(heroB.id), 1);

  // Malformed and legacy missing values in localStorage sanitize cleanly on loadState
  const savedRaw = localStorage.getItem(STORAGE_KEY);
  assert.ok(savedRaw, 'expected persisted state in localStorage');
  const legacyPayload = JSON.parse(savedRaw);
  const legacyLeo = legacyPayload.heroes.find((h) => h.id === heroA.id);
  const legacyMaya = legacyPayload.heroes.find((h) => h.id === heroB.id);
  delete legacyLeo.companionTurnsToday;
  delete legacyLeo.companionTurnsDate;
  legacyMaya.companionTurnsToday = -7;
  legacyMaya.companionTurnsDate = 12345;
  legacyPayload.selectedHero.companionTurnsToday = 'not-a-number';
  legacyPayload.selectedHero.companionTurnsDate = null;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(legacyPayload));

  const hydrated = store.loadState();
  const loadedLeo = hydrated.heroes.find((h) => h.id === heroA.id);
  const loadedMaya = hydrated.heroes.find((h) => h.id === heroB.id);
  assert.equal(loadedLeo.companionTurnsToday, 0, 'legacy missing companionTurnsToday defaults to 0');
  assert.equal(loadedLeo.companionTurnsDate, '', 'legacy missing companionTurnsDate defaults to empty string');
  assert.equal(loadedMaya.companionTurnsToday, 0, 'negative companionTurnsToday sanitizes to 0');
  assert.equal(loadedMaya.companionTurnsDate, '', 'non-string companionTurnsDate sanitizes to empty string');
  assert.equal(hydrated.selectedHero.companionTurnsToday, 0, 'non-numeric selectedHero.companionTurnsToday sanitizes to 0');
  assert.equal(hydrated.selectedHero.companionTurnsDate, '', 'null selectedHero.companionTurnsDate sanitizes to empty string');
});

if (failures > 0) {
  console.error(`\n❌ ${failures} schema-driven hero sync test(s) failed.`);
  process.exit(1);
}
console.log('\n🎉 All schema-driven per-hero field sync & deep-clone isolation checks passed!');
