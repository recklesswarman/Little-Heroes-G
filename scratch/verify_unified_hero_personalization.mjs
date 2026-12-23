import assert from 'node:assert/strict';

// Minimal DOM & storage shims so views and store can be imported in Node.
const storageMap = new Map();
globalThis.localStorage = {
  getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
  setItem: (k, v) => { storageMap.set(k, String(v)); },
  removeItem: (k) => { storageMap.delete(k); },
  clear: () => { storageMap.clear(); }
};
globalThis.sessionStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
  clear: () => {}
};
globalThis.window = globalThis.window || {
  location: { hostname: 'localhost', origin: 'http://localhost:5173', pathname: '/', search: '', hash: '' },
  navigator: { userAgent: 'node-test' },
  addEventListener: () => {},
  removeEventListener: () => {},
  matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
  dispatchEvent: () => {},
  scrollTo: () => {},
  speechSynthesis: { cancel: () => {}, speak: () => {}, getVoices: () => [] }
};
globalThis.document = globalThis.document || {
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  createElement: () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, appendChild() {}, remove() {} }),
  documentElement: { style: {}, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {} },
  body: { appendChild() {}, classList: { add() {}, remove() {}, toggle() {} } },
  addEventListener: () => {},
  removeEventListener: () => {}
};

const {
  HERO_INTEREST_QUICK_PICKS,
  resolveHeroPersonalization,
  formatInterestEncouragement,
  difficultyToReadingLevel,
  readingLevelToDifficulty,
  readingLevelToAgeBand,
  ageBandToReadingLevel,
  readingLevelToBookLevel
} = await import('../shared/heroPersonalization.js');
const { defaultReadingLevelForHero } = await import('../shared/storyweaver/library.js');
const { store } = await import('../src/state/store.js');
const { renderOnboardingWizardModal, setOnboardingWizardStepForTest, resetOnboardingWizardDraft } = await import('../src/components/OnboardingWizardModal.js');
const { renderProfileView } = await import('../src/views/ProfileView.js');
const { buildChildStoryContext, bedtimeStoryService } = await import('../src/services/bedtimeStoryService.js');
const { buildRequest } = await import('../shared/storyEngine/engine.js');
const { buildBiblePrompt } = await import('../shared/storyEngine/bible.js');
const { renderStoryLibraryView, visibleBooks, matchesHeroInterests } = await import('../src/views/StoryLibraryView.js');
const { buildDynamicWaypoints } = await import('../src/utils/dynamicWaypoints.js');
const { renderWorldAdventureMapView } = await import('../src/views/WorldAdventureMapView.js');
const { renderDancePartyView, setArcadeSegment } = await import('../src/views/DancePartyView.js');
const { renderDinoWorkoutView } = await import('../src/views/DinoWorkoutView.js');
const { renderBattleView } = await import('../src/views/BattleView.js');

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`  PASS: ${name}`);
}

console.log('Verifying unified per-hero personalization resolver & feature wiring...');

// 1. Resolver & tier helpers
test('resolveHeroPersonalization maps all three tiers deterministically and sanitizes inputs', () => {
  assert.equal(difficultyToReadingLevel('easy'), 'pre_reader');
  assert.equal(difficultyToReadingLevel('medium'), 'early');
  assert.equal(difficultyToReadingLevel('hard'), 'independent');
  assert.equal(readingLevelToDifficulty('pre_reader'), 'easy');
  assert.equal(readingLevelToAgeBand('independent'), '7-8');
  assert.equal(ageBandToReadingLevel('3-4'), 'pre_reader');
  assert.equal(readingLevelToBookLevel('early'), 2);
  assert.ok(HERO_INTEREST_QUICK_PICKS.length >= 6, 'quick picks catalog populated');

  const resolved = resolveHeroPersonalization(
    {
      name: 'Leo',
      gameDifficulty: 'easy',
      interests: ['Dinosaurs', 'Space Rockets; <script>', 'dinosaurs'],
      focusHabits: ['brushing_teeth', 'not-a-valid-habit!']
    },
    { focusAreas: ['reading_homework'] }
  );
  assert.equal(resolved.readingLevel, 'pre_reader');
  assert.equal(resolved.gameDifficulty, 'easy');
  assert.equal(resolved.ageBand, '3-4');
  assert.equal(resolved.bookLevel, 1);
  assert.deepEqual(resolved.interests, ['Dinosaurs', 'Space Rockets script']);
  assert.ok(!resolved.interests.some((t) => /[<>;"\n]/.test(t)), 'dangerous chars stripped');
  assert.deepEqual(resolved.focusHabits, ['brushing_teeth']);

  // Fallback to parentSettings.focusAreas when hero has no focusHabits
  const fallback = resolveHeroPersonalization(
    { name: 'Maya', readingLevel: 'independent', interests: [], focusHabits: [] },
    { focusAreas: ['reading_homework', 'bedtime_rest'] }
  );
  assert.equal(fallback.gameDifficulty, 'hard');
  assert.equal(fallback.ageBand, '7-8');
  assert.equal(fallback.bookLevel, 3);
  assert.deepEqual(fallback.focusHabits, ['reading_homework', 'bedtime_rest']);

  // Encouragement helper
  const danceLine = formatInterestEncouragement({ interests: ['Dinosaurs'] }, 'dance');
  assert.ok(danceLine.includes('Dinosaurs'), 'dance encouragement includes hero interest');
  assert.equal(formatInterestEncouragement({ interests: [] }, 'workout'), '');
});

// 2. Store key count invariant (must remain exactly 78)
test('store.getState() preserves the exact 78 top-level keys invariant', () => {
  const keys = Object.keys(store.getState());
  assert.equal(keys.length, 78, `Expected 78 top-level keys, found ${keys.length}`);
});

// 3. Synchronized tiers across addHero, editHero, completeOnboarding, skipOnboarding, setStoryProfile
test('store synchronizes gameDifficulty, readingLevel, storyProfile.ageBand, and pictureBookLibrary', () => {
  const created = store.addHero({
    name: 'Nova',
    gameDifficulty: 'hard',
    interests: ['Space', 'Robots'],
    focusHabits: ['reading_homework']
  });
  assert.ok(created && created.id);
  assert.equal(created.gameDifficulty, 'hard');
  assert.equal(created.readingLevel, 'independent');

  store.switchHero(created.id);
  assert.equal(store.getStoryProfile(created.id).ageBand, '7-8');
  assert.equal(store.getPictureBookLibrary(created.id).preferredLevel, '3');

  // Edit via readingLevel -> syncs gameDifficulty & ageBand
  store.editHero(created.id, { readingLevel: 'pre_reader' });
  let updated = store.getState().heroes.find((h) => h.id === created.id);
  assert.equal(updated.readingLevel, 'pre_reader');
  assert.equal(updated.gameDifficulty, 'easy');
  assert.equal(store.getStoryProfile(created.id).ageBand, '3-4');
  assert.equal(store.getPictureBookLibrary(created.id).preferredLevel, '1');

  // Edit via gameDifficulty -> syncs readingLevel & ageBand
  store.editHero(created.id, { gameDifficulty: 'medium' });
  updated = store.getState().heroes.find((h) => h.id === created.id);
  assert.equal(updated.readingLevel, 'early');
  assert.equal(updated.gameDifficulty, 'medium');
  assert.equal(store.getStoryProfile(created.id).ageBand, '5-6');

  // Manual storyProfile.ageBand override is preserved across subsequent editHero calls
  store.setStoryProfile(created.id, { ageBand: '7-8' });
  updated = store.getState().heroes.find((h) => h.id === created.id);
  assert.equal(updated.storyAgeBandOverride, true);
  assert.equal(store.getStoryProfile(created.id).ageBand, '7-8');

  store.editHero(created.id, { gameDifficulty: 'easy' });
  assert.equal(store.getStoryProfile(created.id).ageBand, '7-8', 'manual ageBand override preserved');

  // Onboarding with optional interests & focusHabits
  store.completeOnboarding({
    name: 'Leo',
    gameDifficulty: 'easy',
    interests: ['Dinosaurs', 'Ocean'],
    focusHabits: ['brushing_teeth']
  });
  const leo = store.getSelectedHero();
  assert.equal(leo.name, 'Leo');
  assert.equal(leo.gameDifficulty, 'easy');
  assert.equal(leo.readingLevel, 'pre_reader');
  assert.deepEqual(leo.interests, ['Dinosaurs', 'Ocean']);
  assert.deepEqual(leo.focusHabits, ['brushing_teeth']);
  assert.equal(store.getStoryProfile(leo.id).ageBand, '3-4');

  // Skipping onboarding without selecting chips still works cleanly
  store.skipOnboarding({ name: 'Sam' });
  const sam = store.getSelectedHero();
  assert.equal(sam.name, 'Sam');
  assert.equal(store.getState().hasCompletedOnboarding, true);
  assert.ok(!('heroPersonalization' in store.getState()), 'no new top-level personalization keys added');
});

// 4. Onboarding Step 2 optional chips & ProfileView inline personalization + live previews
test('OnboardingWizardModal Step 2 and ProfileView render unified personalization controls and live previews', () => {
  // Restore Leo with Dinosaurs + brushing_teeth + easy tier
  store.completeOnboarding({
    name: 'Leo',
    gameDifficulty: 'easy',
    interests: ['Dinosaurs', 'Space', 'Ocean'],
    focusHabits: ['brushing_teeth']
  });

  // Render Onboarding Step 2 directly
  const leoHero = store.getSelectedHero();
  leoHero.hasCompletedOnboarding = false;
  resetOnboardingWizardDraft();
  setOnboardingWizardStepForTest(2);
  const onboardingHtml = renderOnboardingWizardModal();
  assert.ok(onboardingHtml.includes('onboarding-interest-chip'), 'Step 2 renders optional interest quick-pick chips');
  assert.ok(onboardingHtml.includes('onboarding-habit-chip'), 'Step 2 renders optional focus habit chips');
  assert.ok(onboardingHtml.includes('Optional'), 'Step 2 marks interests/focus as optional');
  leoHero.hasCompletedOnboarding = true;

  const profileHtml = renderProfileView();
  assert.ok(profileHtml.includes('Easy (3-4)'), 'ProfileView shows resolved read-only tier badge');
  assert.ok(!profileHtml.includes('id="profile-add-interest-input"'), 'Kid-only ProfileView omits ungated add-interest input');
  assert.ok(!profileHtml.includes('id="profile-preview-story-btn"'), 'Kid-only ProfileView omits live story preview strip');
  assert.ok(!profileHtml.includes('id="profile-preview-library-btn"'), 'Kid-only ProfileView omits live library preview strip');
});

// 5. Bedtime story service + Story Engine prompt + avoidTopics filtering
test('Bedtime stories wire resolved ageBand, heroInterests, focusHabits, and filter avoidTopics', () => {
  const leo = store.getSelectedHero();
  const leoStoryProfile = store.getStoryProfile(leo.id);
  const childCtx = buildChildStoryContext(leo.id);
  assert.equal(childCtx.child.ageTier, '3-4', 'buildChildStoryContext uses resolved ageBand instead of hero.age');
  assert.equal(childCtx.child.readingLevel, 'pre_reader');
  assert.deepEqual(childCtx.child.interests, ['Dinosaurs', 'Space', 'Ocean']);
  assert.deepEqual(childCtx.child.focusHabits, ['brushing_teeth']);

  const reqBody = bedtimeStoryService.buildStoryRequestBody(
    {
      childContext: childCtx,
      storyProfile: { ...leoStoryProfile, avoidTopics: ['Ocean'] },
      heroName: leo.name,
      petName: 'Rex'
    },
    1,
    null,
    { realm: { title: 'Starlight Forest' }, moral: { title: 'Bravery' } }
  );
  assert.deepEqual(reqBody.heroInterests, ['Dinosaurs', 'Space', 'Ocean']);
  assert.deepEqual(reqBody.focusHabits, ['brushing_teeth']);

  const engineReq = buildRequest({
    ...reqBody,
    avoidTopics: ['Ocean']
  });
  assert.deepEqual(engineReq.heroInterests, ['Dinosaurs', 'Space'], 'engine filters avoidTopics from heroInterests');
  assert.deepEqual(engineReq.focusHabits, ['brushing teeth']);

  const biblePrompt = buildBiblePrompt(engineReq);
  assert.ok(biblePrompt.includes('Dinosaurs'), 'bible prompt includes allowed hero interests');
  assert.ok(biblePrompt.includes('brushing teeth'), 'bible prompt includes hero focus habits');
  assert.ok(!biblePrompt.includes('hero interests (optional story sparks): Dinosaurs, Space, Ocean'), 'avoidTopics interest excluded from bible prompt');
});

// 6. Picture Book Library level resolution + interest-first ranking & filter chip
test('Picture Book Library honors resolved bookLevel and ranks interest-matching books first', () => {
  const leo = store.getSelectedHero();
  assert.equal(defaultReadingLevelForHero(leo), 1, 'defaultReadingLevelForHero delegates to resolveHeroPersonalization');
  assert.equal(defaultReadingLevelForHero({ readingLevel: 'independent', gameDifficulty: 'easy' }), 3, 'readingLevel takes priority');

  const sampleCatalog = [
    { slug: 'bedtime-clouds', title: 'Sleepy Clouds', synopsis: 'Gentle clouds floating home', tags: ['bedtime'], level: 1, hasAudio: true },
    { slug: 'dino-stomp', title: 'Happy Dinosaur Stomp', synopsis: 'A friendly dinosaur explores the valley', tags: ['dinosaurs'], level: 1, hasAudio: true }
  ];
  const ranked = visibleBooks(sampleCatalog, { preferredLevel: '1', readAlongOnly: false }, ['Dinosaurs'], false);
  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].slug, 'dino-stomp', 'interest-matching book is ranked first');
  assert.equal(matchesHeroInterests(ranked[0], ['Dinosaurs']), true);

  const filtered = visibleBooks(sampleCatalog, { preferredLevel: '1', readAlongOnly: false }, ['Dinosaurs'], true);
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].slug, 'dino-stomp');

  const libraryHtml = renderStoryLibraryView();
  assert.ok(libraryHtml.includes('id="story-library-interest-btn"'), 'StoryLibraryView renders interest filter chip');
});

// 7. World Adventure Map dynamic waypoints focus-habit boosting & Priority Focus badge
test('Dynamic waypoints boost and badge hero focusHabits and WorldAdventureMapView renders PRIORITY FOCUS', () => {
  const leo = store.getSelectedHero();
  const baseTasks = [
    { id: 't-bed', title: 'Make Your Bed', category: 'morning', icon: '🛏️', points: 25, completedBy: [] },
    { id: 't-brush', title: 'Brush Teeth Hero Battle', category: 'hygiene', icon: '🪥', points: 30, completedBy: [] }
  ];
  const waypoints = buildDynamicWaypoints({
    taskForest: baseTasks,
    hero: leo,
    parentSettings: store.getState().parentSettings
  });
  const brushWp = waypoints.find((wp) => wp.taskId === 't-brush' || wp.sourceId === 't-brush' || String(wp.title || '').includes('Brush'));
  assert.ok(brushWp, 'brush task present in dynamic waypoints');
  assert.equal(brushWp.isPriorityFocus, true, 'brushing_teeth focus habit sets isPriorityFocus');
  assert.equal(brushWp.focusBadgeLabel, 'Priority Focus');

  const mapHtml = renderWorldAdventureMapView();
  assert.ok(mapHtml.includes('PRIORITY FOCUS'), 'WorldAdventureMapView renders PRIORITY FOCUS badge');
});

// 8. Movement & Battle views interest encouragement
test('DancePartyView, DinoWorkoutView, and BattleView render interest encouragement callouts', () => {
  setArcadeSegment('move');
  const danceHtml = renderDancePartyView();
  setArcadeSegment('games');
  assert.ok(danceHtml.includes('data-interest-encouragement="dance"'), 'DancePartyView renders interest encouragement');
  assert.ok(danceHtml.includes('Dinosaurs'), 'DancePartyView encouragement mentions hero interest');

  const workoutHtml = renderDinoWorkoutView();
  assert.ok(workoutHtml.includes('data-interest-encouragement="workout"'), 'DinoWorkoutView renders interest encouragement');
  assert.ok(workoutHtml.includes('Dinosaurs'), 'DinoWorkoutView encouragement mentions hero interest');

  const battleHtml = renderBattleView();
  assert.ok(battleHtml.includes('data-interest-encouragement="battle"'), 'BattleView renders interest encouragement');
  assert.ok(battleHtml.includes('Dinosaurs'), 'BattleView encouragement mentions hero interest');
});

// 9. Two kids: a story built for one kid never picks up the selected sibling's interests
test('bedtime story request uses only its own kid\'s interests when a sibling is selected', () => {
  const firstId = store.getSelectedHero().id;
  const sib = store.addHero({ name: 'Sib', gameDifficulty: 'hard', interests: ['Trains'], focusHabits: ['drinking_water'] });
  store.switchHero(firstId);
  const selected = store.getSelectedHero();
  assert.notEqual(sib.id, selected.id);
  const sibCtx = buildChildStoryContext(sib.id);
  const body = bedtimeStoryService.buildStoryRequestBody(
    { heroId: sib.id, childContext: sibCtx, storyProfile: store.getStoryProfile(sib.id), heroName: 'Sib', petName: 'Rex' },
    1, null, { realm: { title: 'Starlight Forest' }, moral: { title: 'Bravery' } }
  );
  assert.deepEqual(body.heroInterests, ['Trains']);
  assert.deepEqual(body.focusHabits, ['drinking_water']);
  // A kid that is no longer in the list falls back to its own captured context, not the selected kid.
  const ghost = bedtimeStoryService.buildStoryRequestBody(
    { heroId: 'hero_gone', childContext: { child: { interests: ['Robots'], focusHabits: ['healthy_meals'] } }, storyProfile: store.getStoryProfile(sib.id), heroName: 'Ghost', petName: 'Rex' },
    1, null, { realm: { title: 'Starlight Forest' }, moral: { title: 'Bravery' } }
  );
  assert.deepEqual(ghost.heroInterests, ['Robots']);
  assert.deepEqual(ghost.focusHabits, ['healthy_meals']);
  const sibInState = store.getState().heroes.find((h) => h.id === sib.id);
  assert.deepEqual(sibInState.interests, ['Trains']);
  assert.ok(!selected.interests.includes('Trains'), 'selected kid untouched');
});

// 10. Cross-device tier merge: the newest tier change wins every tier field; an old copy can't undo it
test('cloud merge keeps the newest tier change and does not mix tier fields across devices', () => {
  const kid = store.addHero({ name: 'Tierkid', gameDifficulty: 'medium', interests: ['Art'] });
  store.saveState(true);
  const local = () => store.getState().heroes.find((h) => h.id === kid.id);
  const cloudCopy = (overrides = {}, stamps = {}) => {
    const h = JSON.parse(JSON.stringify(local()));
    return { ...h, ...overrides, fieldStamps: { ...(h.fieldStamps || {}), ...stamps } };
  };
  const hydrate = (cloudHero) => {
    const heroesMap = {};
    store.getState().heroes.forEach((h) => { heroesMap[h.id] = JSON.parse(JSON.stringify(h)); });
    heroesMap[cloudHero.id] = cloudHero;
    store.hydrateFromCloud({ heroesMap, household: store.getState().household, parentSettings: store.getState().parentSettings });
  };

  // A stale cloud copy (another device re-saving an old hero) arrives after this
  // device's parent set the tier to Hard: the local tier is kept, whole.
  const stale = cloudCopy();
  store.editHero(kid.id, { gameDifficulty: 'hard' });
  store.saveState(true);
  assert.ok(Number(local().fieldStamps?.gameDifficulty) > 0, 'tier change is stamped');
  hydrate(stale);
  assert.equal(local().gameDifficulty, 'hard');
  assert.equal(local().readingLevel, 'independent');
  assert.equal(local().storyProfile.ageBand, '7-8');
  assert.equal(String(local().pictureBookLibrary.preferredLevel), '3');

  // A newer tier change from another device wins over this device's older one.
  const future = Date.now() + 60_000;
  hydrate(cloudCopy(
    { gameDifficulty: 'easy', readingLevel: 'pre_reader', storyProfile: { ...local().storyProfile, ageBand: '3-4' }, pictureBookLibrary: { ...local().pictureBookLibrary, preferredLevel: '1', readAlongOnly: true } },
    { gameDifficulty: future, readingLevel: future, storyAgeBand: future }
  ));
  assert.equal(local().gameDifficulty, 'easy');
  assert.equal(local().readingLevel, 'pre_reader');
  assert.equal(local().storyProfile.ageBand, '3-4');
  assert.equal(String(local().pictureBookLibrary.preferredLevel), '1');

  // Interests are stamped too: a newer local edit survives a stale cloud copy.
  const staleInterests = cloudCopy();
  store.editHero(kid.id, { interests: ['Art', 'Space'] });
  store.saveState(true);
  hydrate(staleInterests);
  assert.deepEqual(local().interests, ['Art', 'Space']);
});

// 11. Divergent readingLevel vs gameDifficulty and Story Controls reading reset preserve gameDifficulty & top-level key count
test('divergent readingLevel and Story Controls ageBand reset keep gameDifficulty intact across domains', () => {
  const keysBefore = Object.keys(store.getState()).length;
  const kid = store.addHero({ name: 'DivergeKid', gameDifficulty: 'hard', readingLevel: 'pre_reader' });
  store.switchHero(kid.id);
  assert.equal(store.getEffectiveDifficulty(kid.id, 'math'), 'hard');
  assert.equal(store.getEffectiveDifficulty(kid.id, 'general'), 'hard');
  assert.equal(store.getEffectiveDifficulty(kid.id, 'reading'), 'easy');

  store.editHero(kid.id, { gameDifficulty: 'easy', readingLevel: 'independent' });
  assert.equal(store.getEffectiveDifficulty(kid.id, 'math'), 'easy');
  assert.equal(store.getEffectiveDifficulty(kid.id, 'general'), 'easy');
  assert.equal(store.getEffectiveDifficulty(kid.id, 'reading'), 'hard');

  store.editHero(kid.id, { gameDifficulty: 'hard', readingLevel: 'independent' });
  store.recordDomainTierShift(kid.id, 'math', 'hard', 5000);
  store.recordDomainTierShift(kid.id, 'reading', 'hard', 5000);
  store.setStoryProfile(kid.id, { ageBand: '3-4' });

  const hero = store.getState().heroes.find((h) => h.id === kid.id);
  assert.equal(hero.gameDifficulty, 'hard', 'Story Controls ageBand change does not overwrite gameDifficulty');
  assert.equal(hero.readingLevel, 'pre_reader');
  assert.equal(store.getHeroGameProgress(kid.id).tiers.reading, null, 'Story Controls clears stale reading promotion');
  assert.equal(store.getHeroGameProgress(kid.id).tiers.math, 'hard', 'Story Controls preserves math promotion');
  assert.equal(store.getEffectiveDifficulty(kid.id, 'reading'), 'easy');
  assert.equal(Object.keys(store.getState()).length, keysBefore, 'no new top-level store keys added');
});

console.log(`\nPASS: verify_unified_hero_personalization (${passed} assertions groups passed)`);
process.exit(0);
