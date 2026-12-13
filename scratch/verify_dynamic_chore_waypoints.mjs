/**
 * Verification Suite: Dynamic Chore Waypoints on World Adventure Map
 * Validates:
 *   1. Dashboard parity (exact chore set from habitIslands + taskForest filtered via isChoreForHeroToday)
 *   2. Switching between two children with different heroIds and schoolGroup values
 *   3. Adding custom chores via addNewTask -> appears on Today's Path (CUSTOM tag), 3D Island coordinates, completes under real ID
 *   4. Deleting chores via deleteTask -> removed from Today's Path, 3D Island, and rejected by completeWaypointChore
 *   5. schoolDaysOnly via setTaskSchoolDaysOnly -> hides on weekends & district no-school days per child's schoolGroup and rejects completion
 *   6. Calendar prep tasks (cal_*) via applyCalendarPlan -> appear only for assigned heroIds on calendarShowOn with CALENDAR TONIGHT tag and clear after date passes
 *   7. Age-tier filter: easy difficulty (Audio Guided 3-4) hides default homework unless custom or explicitly assigned
 *   8. All-clear celebration card when all stops are completed or 0 stops exist
 *   9. 16-stop deterministic non-overlapping 3D coordinates within biome bounds + Explorer Palette (zero pink/purple)
 */

import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import { renderWorldAdventureMapView } from '../src/views/WorldAdventureMapView.js';
import { buildDynamicWaypoints } from '../src/utils/dynamicWaypoints.js';
import { WORLD_BIOMES, SECRET_SHRINES, TOY_BOX_ENTITIES } from '../src/data/worldMapData.js';
import { isChoreForHeroToday } from '../shared/familyInsights.js';
import { BUNDLED_SCHOOL_CALENDAR } from '../shared/schoolCalendar.js';
import { ROUTINES, HABIT_ISLANDS } from '../src/constants/routines.js';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
    failed++;
  }
}

function resetFixture() {
  const milo = {
    id: 'hero_milo',
    name: 'Milo',
    age: 4,
    schoolGroup: 'prek_k',
    gameDifficulty: 'easy',
    coins: 0,
    points: 0,
    xp: 0,
    stars: 10,
    streak: 2,
    activePetId: '1',
    unlockedThemes: ['theme_dragon_emerald']
  };
  const nova = {
    id: 'hero_nova',
    name: 'Nova',
    age: 7,
    schoolGroup: 'elementary',
    gameDifficulty: 'medium',
    coins: 0,
    points: 0,
    xp: 0,
    stars: 14,
    streak: 4,
    activePetId: '1',
    unlockedThemes: ['theme_dragon_emerald']
  };

  store.state.heroes = [nova, milo];
  store.state.selectedHero = nova;
  store.state.habitIslands = HABIT_ISLANDS.map((h) => ({ ...h }));
  store.state.taskForest = ROUTINES.map((r) => ({ ...r }));
  store.state.taskCompletionLogs = [];
  store.state.pendingApprovals = [];
  store.state.worldAdventureMap = {
    activeTab: 'path',
    discoveredSecrets: [],
    customLandmarks: [],
    toyBoxInteractions: { applesHarvested: 0, waterfallSplashes: 0, chimesPlayed: 0 }
  };
  return { nova, milo };
}

console.log('🧪 Running Dynamic Chore Waypoints Verification Suite...\n');

// 1. Dashboard parity
test('Today\'s Path dynamic waypoints match Dashboard filtered chore set for Explorer child', () => {
  const { nova } = resetFixture();
  const today = '2026-11-23'; // Monday school day
  const choreOpts = { hero: nova, schoolCalendar: BUNDLED_SCHOOL_CALENDAR };
  const dashboardIds = [
    ...store.state.taskForest.filter((t) => isChoreForHeroToday(t, nova.id, today, choreOpts)),
    ...store.state.habitIslands.filter((h) => isChoreForHeroToday(h, nova.id, today, choreOpts))
  ].map((c) => c.id);

  const waypoints = store.getDynamicWaypoints(nova, { todayKey: today });
  const wpChoreIds = waypoints.map((w) => w.choreId);

  assert.equal(waypoints.length, dashboardIds.length, 'Waypoint count matches Dashboard chore count');
  for (const id of dashboardIds) {
    assert.ok(wpChoreIds.includes(id), `Waypoint list includes Dashboard chore ${id}`);
  }
  // Built-in metadata preserved
  const morningBrush = waypoints.find((w) => w.choreId === 'morning_brush');
  assert.equal(morningBrush.id, 'wp_morning_teeth');
  assert.equal(morningBrush.linkedBossId, 'sugar_gremlin');
  const nightBrush = waypoints.find((w) => w.choreId === 'toothbrush_adventure_battle');
  assert.equal(nightBrush.id, 'wp_night_teeth');
  assert.equal(nightBrush.linkedBossId, 'sugar_boss');
  const bedtime = waypoints.find((w) => w.choreId === 'night_bedtime');
  assert.equal(bedtime.id, 'wp_bedtime');
  assert.equal(bedtime.isBedtimeStory, true);
  assert.equal(bedtime.stepNumber, waypoints.length, 'Bedtime stop is the final step');
});

// 2. Age-tier filter for easy (3-4)
test('Age-tier filter hides default homework for easy difficulty unless custom or explicitly assigned', () => {
  const { milo, nova } = resetFixture();
  const today = '2026-11-23';

  const novaWps = store.getDynamicWaypoints(nova, { todayKey: today });
  assert.ok(novaWps.some((w) => w.choreId === 'homework_reading'), 'Medium difficulty sees homework_reading');

  const miloWps = store.getDynamicWaypoints(milo, { todayKey: today });
  assert.ok(!miloWps.some((w) => w.choreId === 'homework_reading'), 'Easy difficulty hides default homework_reading');

  // Direct completion rejected for hidden homework default
  store.state.selectedHero = milo;
  const blockedRes = store.completeWaypointChore('wp_homework', { todayKey: today });
  assert.equal(blockedRes.success, false, 'completeWaypointChore rejects hidden homework default for easy tier');

  // Explicitly assign homework_reading to milo -> now shown
  const hw = store.state.taskForest.find((t) => t.id === 'homework_reading');
  hw.heroIds = [milo.id];
  const miloAssignedWps = store.getDynamicWaypoints(milo, { todayKey: today });
  assert.ok(miloAssignedWps.some((w) => w.choreId === 'homework_reading'), 'Explicitly assigned homework_reading appears for easy tier');
});

// 3. Custom chore via addNewTask
test('addNewTask adds a custom stop to Today\'s Path with CUSTOM badge and completes under real ID', () => {
  const { nova } = resetFixture();
  const beforeCount = store.getDynamicWaypoints(nova).length;

  store.addNewTask({
    title: 'Feed Rex & Water Bowl',
    zone: 'Task Forest',
    timeWindow: 'Afternoon',
    coins: 20,
    points: 10,
    xp: 25,
    icon: 'pets',
    desc: 'Fill Rex\'s food and water bowls!'
  });

  const added = store.state.taskForest.find((t) => t.title === 'Feed Rex & Water Bowl');
  assert.ok(added && added.id.startsWith('task_'), 'Custom chore created with task_* ID');

  const afterWps = store.getDynamicWaypoints(nova);
  assert.equal(afterWps.length, beforeCount + 1, 'Dynamic waypoint count incremented by 1');
  const customWp = afterWps.find((w) => w.choreId === added.id);
  assert.ok(customWp, 'Custom chore present in dynamic waypoints');
  assert.equal(customWp.sourceType, 'custom');
  assert.equal(customWp.biomeId, 'sunken_lagoon', 'Afternoon chore maps to Sunken Lagoon');

  // Render view checks
  const html = renderWorldAdventureMapView();
  assert.ok(html.includes(`TODAY'S PATH (${afterWps.length} STOPS)`), 'Tab label reflects real stop count');
  assert.ok(html.includes('Synced with Dashboard'), 'Banner shows Synced with Dashboard chip');
  assert.ok(html.includes('CUSTOM'), 'Custom chore renders CUSTOM tag');
  assert.ok(html.includes('Feed Rex &amp; Water Bowl'), 'Custom chore title rendered & HTML-escaped');

  // Complete custom waypoint
  const res = store.completeWaypointChore(customWp.id);
  assert.equal(res.success, true, 'completeWaypointChore succeeds for custom chore');
  assert.equal(nova.coins, 20, 'Hero receives custom chore coins');
  assert.ok(store.state.taskCompletionLogs.some((l) => l.taskId === added.id && l.heroId === nova.id), 'Completion logged under real chore ID');
  assert.ok(store.state.pendingApprovals.some((a) => a.taskId === added.id && a.kidId === nova.id), 'Parent approval queued under real chore ID');
});

// 4. Deleting a chore via deleteTask
test('deleteTask removes stop from Today\'s Path and rejects direct completeWaypointChore calls', () => {
  const { nova } = resetFixture();
  assert.ok(store.getDynamicWaypoints(nova).some((w) => w.choreId === 'clean_toys'));

  store.deleteTask('clean_toys', 'Task Forest');
  assert.ok(!store.getDynamicWaypoints(nova).some((w) => w.choreId === 'clean_toys'), 'Deleted chore removed from dynamic waypoints');

  const coinsBefore = nova.coins;
  const res = store.completeWaypointChore('wp_tidy_room');
  assert.equal(res.success, false, 'Deleted chore rejected by completeWaypointChore');
  assert.equal(nova.coins, coinsBefore, 'No coins awarded for deleted chore');
});

// 5. schoolDaysOnly & grade-group-specific no-school days
test('setTaskSchoolDaysOnly hides stop on weekends and grade-group no-school days and rejects completion', () => {
  const { nova, milo } = resetFixture();
  // Assign homework_reading to both so easy-tier doesn't hide it
  const hw = store.state.taskForest.find((t) => t.id === 'homework_reading');
  hw.heroIds = [nova.id, milo.id];
  store.setTaskSchoolDaysOnly('homework_reading', 'Task Forest', true);

  // Regular school day (Monday 2026-11-23)
  assert.ok(store.getDynamicWaypoints(nova, { todayKey: '2026-11-23' }).some((w) => w.choreId === 'homework_reading'), 'Visible on school day');

  // Weekend (Saturday 2026-11-28)
  assert.ok(!store.getDynamicWaypoints(nova, { todayKey: '2026-11-28' }).some((w) => w.choreId === 'homework_reading'), 'Hidden on weekend');
  const weekendRes = store.completeWaypointChore('wp_homework', { todayKey: '2026-11-28' });
  assert.equal(weekendRes.success, false, 'Rejected on weekend');

  // Pre-K/K-only no-school day (2027-06-02): hidden for Milo (prek_k), visible for Nova (elementary)
  assert.ok(!store.getDynamicWaypoints(milo, { todayKey: '2027-06-02' }).some((w) => w.choreId === 'homework_reading'), 'Hidden for Pre-K/K child on Pre-K/K no-school day');
  assert.ok(store.getDynamicWaypoints(nova, { todayKey: '2027-06-02' }).some((w) => w.choreId === 'homework_reading'), 'Visible for Elementary child on Pre-K/K-only no-school day');
});

// 6. Calendar prep tasks (cal_*)
test('Calendar prep tasks appear only for assigned heroIds on calendarShowOn and clear after date passes', () => {
  const { nova, milo } = resetFixture();
  const showDate = '2026-11-23';
  const nextDate = '2026-11-24';

  store.applyCalendarPlan({
    today: showDate,
    prepTasks: [
      {
        id: 'cal_swim_bag',
        title: 'Pack Swim Bag for Tomorrow',
        heroIds: [nova.id],
        showOn: showDate,
        eventDay: nextDate,
        eventTitle: 'Swim Practice',
        icon: 'pool'
      }
    ]
  }, { save: false });

  const novaToday = store.getDynamicWaypoints(nova, { todayKey: showDate });
  const miloToday = store.getDynamicWaypoints(milo, { todayKey: showDate });
  const novaTomorrow = store.getDynamicWaypoints(nova, { todayKey: nextDate });

  const calWp = novaToday.find((w) => w.choreId === 'cal_swim_bag');
  assert.ok(calWp, 'Calendar task appears for assigned hero on showOn date');
  assert.equal(calWp.sourceType, 'calendar');
  assert.equal(calWp.biomeId, 'molten_volcano', 'Calendar task maps to evening Molten Volcano biome');
  assert.ok(!miloToday.some((w) => w.choreId === 'cal_swim_bag'), 'Calendar task hidden from unassigned sibling');
  assert.ok(!novaTomorrow.some((w) => w.choreId === 'cal_swim_bag'), 'Calendar task hidden after showOn date passes');

  // Verify CALENDAR TONIGHT tag renders when showOn is today
  const calTask = store.state.taskForest.find((t) => t.id === 'cal_swim_bag');
  calTask.calendarShowOn = store.householdDayKey();
  const html = renderWorldAdventureMapView();
  assert.ok(html.includes('CALENDAR TONIGHT'), 'Calendar task renders CALENDAR TONIGHT badge');
});

// 7. All-clear celebration card (all completed & zero chores)
test('Next Hero Stop banner renders All-Clear celebration card when all stops completed or zero chores exist', () => {
  const { nova } = resetFixture();
  const wps = store.getDynamicWaypoints(nova);
  store.state.taskCompletionLogs = wps.map((w, idx) => ({
    id: `done_${idx}`,
    taskId: w.choreId,
    heroId: nova.id,
    completedAt: new Date().toISOString(),
    timestamp: Date.now()
  }));

  const allDoneHtml = renderWorldAdventureMapView();
  assert.ok(allDoneHtml.includes('data-all-clear-banner="true"'), 'Shows all-clear celebration banner when all stops done');
  assert.ok(allDoneHtml.includes(`All ${wps.length} Hero Stops Mastered!`), 'Displays mastered count in celebration card');
  assert.ok(!allDoneHtml.includes('Step 1 of'), 'Does not point back to Step 1 when all done');

  // Zero chores scheduled
  store.state.habitIslands = [];
  store.state.taskForest = [];
  const zeroHtml = renderWorldAdventureMapView();
  assert.ok(zeroHtml.includes('TODAY\'S PATH (0 STOPS)'), 'Tab label shows 0 STOPS');
  assert.ok(zeroHtml.includes('data-all-clear-banner="true"'), 'Shows all-clear celebration card when 0 stops scheduled');
});

// 8. 16-stop deterministic coordinates within biome bounds + non-overlap + Explorer Palette
test('Up to 16 dynamic stops receive deterministic coordinates inside biome bounds without pink/purple', () => {
  const { nova } = resetFixture();
  for (let i = 1; i <= 8; i++) {
    store.state.taskForest.push({
      id: `task_extra_${i}`,
      title: `Extra Quest ${i}`,
      zone: 'Task Forest',
      timeWindow: i % 4 === 0 ? 'Morning' : i % 4 === 1 ? 'Afternoon' : i % 4 === 2 ? 'Evening' : 'Bedtime',
      coins: 15,
      points: 8,
      xp: 20
    });
  }

  const run1 = buildDynamicWaypoints({
    habitIslands: store.state.habitIslands,
    taskForest: store.state.taskForest,
    hero: nova,
    todayKey: '2026-11-23'
  });
  const run2 = buildDynamicWaypoints({
    habitIslands: store.state.habitIslands,
    taskForest: store.state.taskForest,
    hero: nova,
    todayKey: '2026-11-23'
  });

  assert.ok(run1.length >= 16, `Generated at least 16 stops (got ${run1.length})`);
  assert.deepEqual(run1.map((w) => w.coordinates), run2.map((w) => w.coordinates), '3D coordinates are 100% deterministic');

  const obstacles = [...SECRET_SHRINES, ...TOY_BOX_ENTITIES].map((o) => o.coordinates);
  for (const wp of run1) {
    const biome = WORLD_BIOMES.find((b) => b.id === wp.biomeId);
    assert.ok(biome, `Valid biome ${wp.biomeId} for ${wp.id}`);
    assert.ok(
      wp.coordinates.x >= biome.bounds.xMin && wp.coordinates.x <= biome.bounds.xMax,
      `${wp.id} x=${wp.coordinates.x} within [${biome.bounds.xMin}, ${biome.bounds.xMax}]`
    );
    assert.ok(
      wp.coordinates.z >= biome.bounds.zMin && wp.coordinates.z <= biome.bounds.zMax,
      `${wp.id} z=${wp.coordinates.z} within [${biome.bounds.zMin}, ${biome.bounds.zMax}]`
    );
    // Zero pink/purple
    const colorLower = String(wp.color || '').toLowerCase();
    assert.ok(!colorLower.includes('pink') && !colorLower.includes('purple') && colorLower !== '#ec4899' && colorLower !== '#a855f7', 'Strict Explorer Palette');

    // Dynamic stops avoid static shrines & toy-box entities
    if (!wp.staticTemplateId) {
      for (const obs of obstacles) {
        const dist = Math.hypot(wp.coordinates.x - obs.x, wp.coordinates.z - obs.z);
        assert.ok(dist >= 2.5, `Dynamic waypoint ${wp.id} does not overlap static obstacle (dist=${dist.toFixed(1)})`);
      }
    }
  }
});

console.log(`\n=========================================`);
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log(`=========================================`);
process.exit(failed > 0 ? 1 : 0);
