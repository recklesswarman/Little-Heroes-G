import assert from 'node:assert/strict';
import './setup_mock_env.js';

const { store } = await import('../src/state/store.js');
const { isChoreForHeroToday, buildChoreSnapshot } = await import('../shared/familyInsights.js');
const { buildDynamicWaypoints, isHiddenByAgeTier } = await import('../src/utils/dynamicWaypoints.js');
const { renderParentPortalView, setActiveAdminTab } = await import('../src/views/ParentPortalView.js');

console.log('🧪 Verifying inline heroIds assignment chips in store and ParentPortalView...\n');

// Prepare a 3-child household: Leo (8, medium), Maya (4, easy), Sam (6, medium)
store.completeOnboarding({ save: false });
const state = store.getState();
state.heroes = [
  { ...state.heroes[0], id: 'hero_leo', name: 'Leo', age: 8, gameDifficulty: 'medium', hasCompletedOnboarding: true },
  { ...state.heroes[0], id: 'hero_maya', name: 'Maya', age: 4, gameDifficulty: 'easy', hasCompletedOnboarding: true },
  { ...state.heroes[0], id: 'hero_sam', name: 'Sam', age: 6, gameDifficulty: 'medium', hasCompletedOnboarding: true }
];
state.selectedHero = state.heroes[0];
store.saveState();

const leo = state.heroes[0];
const maya = state.heroes[1];
const sam = state.heroes[2];

// 1. addNewTask with single child persists heroIds and filters invalid IDs
store.addNewTask({
  title: 'Practice Piano 15 Mins',
  zone: 'Task Forest',
  timeWindow: 'Afternoon 4:00 PM',
  coins: 25,
  points: 10,
  icon: 'music_note',
  heroIds: ['hero_leo', 'hero_bogus', 'hero_leo']
});
const pianoTask = store.getState().taskForest.find((t) => t.title === 'Practice Piano 15 Mins');
assert.ok(pianoTask, 'Custom task should be added to taskForest');
assert.deepEqual(pianoTask.heroIds, ['hero_leo'], 'addNewTask should filter invalid/duplicate IDs and persist valid heroIds');
console.log('  ✅ addNewTask persists filtered heroIds for a single child');

// 2. addNewTask omits heroIds when all children are selected or heroIds is omitted/empty
store.addNewTask({
  title: 'Family Cleanup',
  zone: 'Task Forest',
  heroIds: ['hero_leo', 'hero_maya', 'hero_sam']
});
const familyTask = store.getState().taskForest.find((t) => t.title === 'Family Cleanup');
assert.ok(familyTask, 'All-kids custom task should be added');
assert.equal('heroIds' in familyTask, false, 'addNewTask must omit heroIds when all children are selected');

store.addNewTask({
  title: 'Drink Water',
  zone: 'Habit Islands',
  heroIds: []
});
const waterHabit = store.getState().habitIslands.find((t) => t.title === 'Drink Water');
assert.ok(waterHabit, 'Habit should be added to habitIslands');
assert.equal('heroIds' in waterHabit, false, 'addNewTask must omit heroIds when heroIds is empty');
console.log('  ✅ addNewTask omits heroIds when all children or empty array provided');

// 3. Downstream filtering: isChoreForHeroToday, buildDynamicWaypoints, buildChoreSnapshot
const today = '2026-04-15';
assert.equal(isChoreForHeroToday(pianoTask, 'hero_leo', today, { hero: leo }), true, 'Leo sees piano task');
assert.equal(isChoreForHeroToday(pianoTask, 'hero_maya', today, { hero: maya }), false, 'Maya does not see Leo-only piano task');
assert.equal(isChoreForHeroToday(familyTask, 'hero_maya', today, { hero: maya }), true, 'Maya sees household-wide task');

const leoWaypoints = buildDynamicWaypoints({
  habitIslands: state.habitIslands,
  taskForest: state.taskForest,
  hero: leo,
  todayKey: today
});
const mayaWaypoints = buildDynamicWaypoints({
  habitIslands: state.habitIslands,
  taskForest: state.taskForest,
  hero: maya,
  todayKey: today
});
assert.equal(leoWaypoints.some((w) => w.choreId === pianoTask.id), true, 'Leo map waypoints include pianoTask');
assert.equal(mayaWaypoints.some((w) => w.choreId === pianoTask.id), false, 'Maya map waypoints exclude pianoTask');

const leoSnapshot = buildChoreSnapshot(state, 'hero_leo', { now: new Date('2026-04-15T18:00:00Z').getTime() });
const mayaSnapshot = buildChoreSnapshot(state, 'hero_maya', { now: new Date('2026-04-15T18:00:00Z').getTime() });
assert.equal(leoSnapshot.some((c) => c.id === pianoTask.id), true, 'Rex snapshot for Leo includes pianoTask');
assert.equal(mayaSnapshot.some((c) => c.id === pianoTask.id), false, 'Rex snapshot for Maya excludes pianoTask');
console.log('  ✅ Downstream consumers (isChoreForHeroToday, buildDynamicWaypoints, buildChoreSnapshot) respect heroIds');

// 4. setTaskHeroIds on default routine + easy-tier parent override on homework_reading
const hwTask = state.taskForest.find((t) => t.id === 'homework_reading');
assert.ok(hwTask, 'Default homework_reading routine should exist');
assert.equal(isHiddenByAgeTier(hwTask, maya), true, 'homework_reading is hidden by age tier for easy-tier Maya before override');

assert.equal(store.setTaskHeroIds('homework_reading', 'Task Forest', ['hero_maya']), true, 'setTaskHeroIds should succeed');
assert.deepEqual(hwTask.heroIds, ['hero_maya'], 'homework_reading heroIds updated to Maya');
assert.equal(isHiddenByAgeTier(hwTask, maya), false, 'Explicitly assigning homework_reading to easy-tier Maya satisfies parent override');

// Reverting to All Kids via empty array or all-children array deletes heroIds
assert.equal(store.setTaskHeroIds('homework_reading', 'Task Forest', []), true, 'setTaskHeroIds([]) should succeed');
assert.equal('heroIds' in hwTask, false, 'Empty heroIds deletes property (reverts to All Kids)');

assert.equal(store.setTaskHeroIds('homework_reading', 'Task Forest', ['hero_leo', 'hero_maya', 'hero_sam']), true);
assert.equal('heroIds' in hwTask, false, 'All heroes selected deletes property (reverts to All Kids)');

// Re-scope homework_reading to Leo + Sam
assert.equal(store.setTaskHeroIds('homework_reading', 'Task Forest', ['hero_leo', 'hero_sam']), true);
assert.deepEqual(hwTask.heroIds, ['hero_leo', 'hero_sam']);
console.log('  ✅ setTaskHeroIds updates default routines, satisfies easy-tier override, and normalizes empty/all to All Kids');

// 5. Calendar-synced cal_* tasks are rejected by setTaskHeroIds
store.applyCalendarPlan({
  today,
  prepTasks: [{
    id: 'cal_soccer_2026-04-16',
    title: 'Pack Soccer Cleats',
    heroIds: ['hero_leo'],
    showOn: today,
    eventDay: '2026-04-16',
    eventTitle: 'Soccer Practice',
    icon: 'sports'
  }]
});
const calTask = state.taskForest.find((t) => t.id === 'cal_soccer_2026-04-16');
assert.ok(calTask, 'Calendar task should be added via applyCalendarPlan');
assert.equal(store.setTaskHeroIds('cal_soccer_2026-04-16', 'Task Forest', ['hero_maya']), false, 'setTaskHeroIds must refuse calendar tasks');
assert.deepEqual(calTask.heroIds, ['hero_leo'], 'Calendar task heroIds must remain unchanged');
console.log('  ✅ Calendar-synced tasks are protected from setTaskHeroIds mutation');

// 6. ParentPortalView renders form chips, filter bar, editable card chips, and read-only Calendar Sync badge
setActiveAdminTab('tasks');
const html = renderParentPortalView();
assert.ok(html.includes('id="new-task-hero-chips"'), 'Form must render #new-task-hero-chips');
assert.ok(html.includes('Assign to Kids:'), 'Form must render Assign to Kids label');
assert.ok(html.includes('id="admin-task-filter-bar"'), 'Active tasks must render #admin-task-filter-bar');
assert.ok(html.includes('data-new-task-hero-id="all"'), 'Form must include All Kids chip');
assert.ok(html.includes('data-new-task-hero-id="hero_leo"'), 'Form must include Leo chip');
assert.ok(html.includes('data-new-task-hero-id="hero_maya"'), 'Form must include Maya chip');
assert.ok(html.includes('Leo (8)'), 'Hero label should include age when present');
assert.ok(html.includes('Maya (4)'), 'Hero label should include age when present');
assert.ok(html.includes('data-task-assign-id="homework_reading"'), 'Default routine card must render editable assignment chips');
assert.ok(html.includes('Calendar Sync: Leo (8)'), 'Calendar task card must render read-only Calendar Sync badge');
assert.equal(html.includes('data-task-assign-id="cal_soccer_2026-04-16"'), false, 'Calendar task card must NOT render editable assignment chips');
console.log('  ✅ ParentPortalView renders Assign to Kids form chips, filter bar, card chips, and read-only Calendar Sync badge');

// 7. deleteHero strips deleted hero ID from habitIslands and taskForest without breaking remaining siblings
const habitTask = state.habitIslands[0];
assert.ok(habitTask, 'Default habit should exist');
store.setTaskHeroIds(habitTask.id, 'Habit Islands', ['hero_sam']);
assert.deepEqual(habitTask.heroIds, ['hero_sam']);

store.deleteHero('hero_sam');
assert.deepEqual(hwTask.heroIds, ['hero_leo'], 'deleteHero strips deleted hero from multi-child taskForest heroIds');
assert.equal('heroIds' in habitTask, false, 'deleteHero deletes heroIds when deleted hero was the sole assignee');
assert.equal(store.getState().heroes.some((h) => h.id === 'hero_sam'), false, 'Deleted hero removed from heroes');
assert.equal(isChoreForHeroToday(hwTask, 'hero_leo', today, { hero: leo }), true, 'Remaining sibling Leo still sees hwTask');
assert.equal(isChoreForHeroToday(habitTask, 'hero_maya', today, { hero: maya }), true, 'Reverted habitTask is visible to remaining siblings');
console.log('  ✅ deleteHero strips deleted hero ID from all habitIslands and taskForest tasks cleanly');

console.log('\n🎉 All task heroIds assignment chip checks passed!');
process.exit(0);
