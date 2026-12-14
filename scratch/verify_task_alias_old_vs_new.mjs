// Old vs new task alias matching (PR #365).
// store.js, dynamicWaypoints.js and familyInsights.js used to carry their own
// copies of the chore alias groups. They now import getTaskAliasGroup() from
// shared/ledger/ids.js. This test keeps a frozen copy of the OLD local logic and
// checks every caller still matches exactly the same ids, so no alias was lost
// (a lost alias silently stops a chore from matching).
import assert from 'node:assert/strict';
import './setup_mock_env.js';
import { store } from '../src/state/store.js';
import { isHiddenByAgeTier, buildDynamicWaypoints } from '../src/utils/dynamicWaypoints.js';
import { READING_TASK_IDS, BRUSH_TASK_IDS } from '../shared/familyInsights.js';
import { getTaskAliasGroup, canonicalTaskId, TASK_ALIAS_GROUPS } from '../shared/ledger/ids.js';

// Verbatim copy of getTaskAliasGroup() from store.js before PR #365
// (dynamicWaypoints.js defaultAliasGroup() was byte-for-byte the same).
function oldAliasGroup(id) {
  if (!id) return [];
  if (id === 'bedtime_brush' || id === 'brush_teeth_pm' || id === 'wp_night_teeth' || id === 'sugar_fortress_night_showdown' || id === 'toothbrush_adventure_battle' || id === 'teeth_pm') {
    return ['bedtime_brush', 'brush_teeth_pm', 'wp_night_teeth', 'sugar_fortress_night_showdown', 'toothbrush_adventure_battle', 'teeth_pm'];
  }
  if (id === 'morning_brush' || id === 'brush_teeth_am' || id === 'wp_morning_teeth' || id === 'brush_teeth' || id === 'teeth_am') {
    return ['morning_brush', 'brush_teeth_am', 'wp_morning_teeth', 'brush_teeth', 'teeth_am'];
  }
  if (id === 'make_bed' || id === 'wp_wake_up' || id === 'bed') {
    return ['make_bed', 'wp_wake_up', 'bed'];
  }
  if (id === 'drink_water' || id === 'wp_hydration' || id === 'water') {
    return ['drink_water', 'wp_hydration', 'water'];
  }
  if (id === 'clean_room' || id === 'clean_toys' || id === 'wp_tidy_room' || id === 'pajamas_tidy' || id === 'toys') {
    return ['clean_room', 'clean_toys', 'wp_tidy_room', 'pajamas_tidy', 'toys'];
  }
  if (id === 'homework' || id === 'homework_reading' || id === 'wp_homework' || id === 'reading') {
    return ['homework', 'homework_reading', 'wp_homework', 'reading'];
  }
  if (id === 'exercise' || id === 'wp_workout' || id === 'workout') {
    return ['exercise', 'wp_workout', 'workout'];
  }
  if (id === 'sleep_on_time' || id === 'night_bedtime' || id === 'wp_bedtime' || id === 'bedtime_story' || id === 'sleep') {
    return ['sleep_on_time', 'night_bedtime', 'wp_bedtime', 'bedtime_story', 'sleep'];
  }
  return [id];
}
const OLD_READING_TASK_IDS = ['homework', 'homework_reading', 'wp_homework', 'reading'];
const OLD_BRUSH_TASK_IDS = [
  'morning_brush', 'brush_teeth_am', 'wp_morning_teeth', 'brush_teeth', 'teeth_am',
  'bedtime_brush', 'brush_teeth_pm', 'wp_night_teeth', 'sugar_fortress_night_showdown',
  'toothbrush_adventure_battle', 'teeth_pm'
];
const OLD_ALIASES = [
  'bedtime_brush', 'brush_teeth_pm', 'wp_night_teeth', 'sugar_fortress_night_showdown', 'toothbrush_adventure_battle', 'teeth_pm',
  'morning_brush', 'brush_teeth_am', 'wp_morning_teeth', 'brush_teeth', 'teeth_am',
  'make_bed', 'wp_wake_up', 'bed',
  'drink_water', 'wp_hydration', 'water',
  'clean_room', 'clean_toys', 'wp_tidy_room', 'pajamas_tidy', 'toys',
  'homework', 'homework_reading', 'wp_homework', 'reading',
  'exercise', 'wp_workout', 'workout',
  'sleep_on_time', 'night_bedtime', 'wp_bedtime', 'bedtime_story', 'sleep'
];

console.log('🧪 Task alias groups: old local copies vs canonical shared/ledger/ids.js');

// 1. The canonical table holds exactly the old aliases: none lost, none added.
const canonicalIds = TASK_ALIAS_GROUPS.flat();
assert.deepEqual([...canonicalIds].sort(), [...OLD_ALIASES].sort(), 'canonical alias set differs from the old local copies');
assert.equal(new Set(canonicalIds).size, canonicalIds.length, 'an alias appears in two canonical groups');
console.log(`  ✅ All ${OLD_ALIASES.length} old aliases are in the canonical table, none added or duplicated`);

// 2. Every id (each alias, its case and plural variants, edge cases) matches the same group as before.
const probes = [
  ...OLD_ALIASES,
  ...OLD_ALIASES.map((a) => a.toUpperCase()),
  ...OLD_ALIASES.map((a) => a[0].toUpperCase() + a.slice(1)),
  ...OLD_ALIASES.map((a) => `${a}s`),
  ...OLD_ALIASES.filter((a) => a.endsWith('s')).map((a) => a.slice(0, -1)),
  ...OLD_ALIASES.map((a) => ` ${a} `),
  '', null, undefined, 0, 'task_custom_1', 'cal_soccer', 'gentle_words', 'brush', 'teeth', 'wp_unknown'
];
for (const id of probes) {
  const expected = oldAliasGroup(id);
  const label = JSON.stringify(id);
  assert.deepEqual(getTaskAliasGroup(id), expected, `canonical getTaskAliasGroup(${label})`);
  assert.deepEqual(store.getTaskAliasGroup(id), expected, `store.getTaskAliasGroup(${label})`);
  assert.deepEqual(store.getChoreAliases(id), expected, `store.getChoreAliases(${label})`);
  // Approval / ledger lock keys use the first id of the group.
  if (id) assert.equal(canonicalTaskId(id), String(expected[0]), `canonicalTaskId(${label})`);
}
console.log(`  ✅ ${probes.length} ids (aliases, upper/title case, plurals, padded, unknown, empty) match the old groups`);

// 3. Returned groups are fresh arrays: a caller mutating one cannot corrupt the shared table.
const g = store.getTaskAliasGroup('homework');
g.push('mutated');
assert.deepEqual(store.getTaskAliasGroup('homework'), oldAliasGroup('homework'));
console.log('  ✅ Returned alias groups are copies (mutation-safe)');

// 4. dynamicWaypoints: the default alias function behaves like the old defaultAliasGroup.
const heroes = [
  { id: 'hero_easy', gameDifficulty: 'easy' },
  { id: 'hero_med', gameDifficulty: 'medium' }
];
for (const id of probes.filter(Boolean).map(String)) {
  for (const hero of heroes) {
    for (const chore of [{ id }, { id, heroIds: [hero.id] }]) {
      assert.equal(
        isHiddenByAgeTier(chore, hero),
        isHiddenByAgeTier(chore, hero, oldAliasGroup),
        `isHiddenByAgeTier(${id}, ${hero.gameDifficulty})`
      );
    }
  }
}
const windows = ['morning', 'afternoon', 'evening', 'bedtime'];
for (const hero of heroes) {
  const chores = OLD_ALIASES.map((id, i) => ({ id, title: id, timeWindow: windows[i % windows.length] }));
  const args = { hero, todayKey: '2026-11-25', habitIslands: chores.slice(0, 17), taskForest: chores.slice(17) };
  const strip = (wps) => wps.map((w) => ({ id: w.id, choreId: w.choreId }));
  assert.deepEqual(
    strip(buildDynamicWaypoints(args)),
    strip(buildDynamicWaypoints({ ...args, getTaskAliasGroup: oldAliasGroup })),
    `buildDynamicWaypoints template matching differs for ${hero.gameDifficulty} hero`
  );
}
console.log('  ✅ dynamicWaypoints age-tier filter and template matching match the old alias copy');

// 5. familyInsights reading / brush id lists are unchanged (same ids, same order).
assert.deepEqual(READING_TASK_IDS, OLD_READING_TASK_IDS);
assert.deepEqual(BRUSH_TASK_IDS, OLD_BRUSH_TASK_IDS);
console.log('  ✅ familyInsights READING_TASK_IDS and BRUSH_TASK_IDS unchanged');

console.log('🎉 Task alias old-vs-new parity checks passed');
