/**
 * scratch/verify_hydration_and_catalog_indexing.mjs
 *
 * Regression verification for:
 * 1. Pre-parsed timestamp log sorting for taskCompletionLogs and taskLedgerLogs
 *    (zero new Date() inside sort comparators, exact parity for ISO strings,
 *    numeric timestamps, missing dates, and 300-item slicing).
 * 2. Set-indexed rejected-log uncompletion (preserving getTaskAliasGroup,
 *    isTaskPendingApproval, cross-hero isolation, and toothbrush_adventure_battle
 *    uncompletion for morning_brush / bedtime_brush aliases).
 * 3. Map/Set-indexed catalog reconciliation in reconcileCatalogsAndHeroFields
 *    and cloudHydration fallback digitalGear merge (field precedence, defaults,
 *    tombstoned deletedCustomItemIds, custom items, ordering, isStandInModel).
 * 4. Single digitalGear reconciliation during loadState (no duplicate 91-item loop)
 *    with stand-in modelUrl stripping via isStandInModel.
 */

import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ensureCatalog } from '../src/state/storeCatalogs.js';
import { DIGITAL_REWARDS_CATALOG } from '../src/data/digitalRewardsCatalog.js';
import { HABIT_ISLANDS, ROUTINES } from '../src/constants/routines.js';
import { store, STORAGE_KEY } from '../src/state/store.js';

await ensureCatalog('digitalRewardsCatalog');

// Prevent debounced timers/persistence side effects from keeping the event loop open
store._scheduleDomainListPersist = () => {};
store.notify = () => {};

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
    failed++;
  }
}

console.log('🧪 Catalog Reconciliation, Rejected-Log Lookups & Log Sorting Verification\n');

// 1. Log sorting parity and zero new Date() in sort comparators
await test('hydrateFromCloud sorts taskCompletionLogs & taskLedgerLogs identically to reference comparator and slices to 300', () => {
  const baseMs = Date.UTC(2026, 3, 1, 12, 0, 0);
  const completionLogs = [];
  const ledgerLogs = [];

  for (let i = 0; i < 320; i++) {
    const offset = ((i * 97) % 320) * 60_000;
    const ms = baseMs + offset;
    let completedAt;
    let timestamp;
    if (i % 5 === 0) {
      completedAt = undefined;
      timestamp = undefined; // missing date -> 0
    } else if (i % 5 === 1) {
      completedAt = ms; // numeric timestamp
      timestamp = new Date(ms - 10_000).toISOString();
    } else if (i % 5 === 2) {
      completedAt = new Date(ms).toISOString(); // ISO string
      timestamp = ms - 10_000;
    } else if (i % 5 === 3) {
      completedAt = undefined;
      timestamp = ms; // fallback to numeric timestamp
    } else {
      completedAt = undefined;
      timestamp = new Date(ms).toISOString(); // fallback to ISO timestamp
    }
    completionLogs.push({
      id: `clog_${i}`,
      heroId: 'hero_1',
      taskId: 'make_bed',
      status: 'approved',
      completedAt,
      timestamp
    });

    ledgerLogs.push({
      id: `llog_${i}`,
      heroId: 'hero_1',
      delta: 5,
      timestamp: i % 4 === 0 ? undefined : (i % 4 === 1 ? ms : new Date(ms).toISOString()),
      date: i % 4 === 0 ? (i % 8 === 0 ? undefined : new Date(ms).toISOString()) : undefined
    });
  }

  const expectedCompletionIds = [...completionLogs]
    .sort((a, b) => new Date(b.completedAt || b.timestamp || 0).getTime() - new Date(a.completedAt || a.timestamp || 0).getTime())
    .slice(0, 300)
    .map((l) => l.id);

  const expectedLedgerIds = [...ledgerLogs]
    .sort((a, b) => new Date(b.timestamp || b.date || 0).getTime() - new Date(a.timestamp || a.date || 0).getTime())
    .slice(0, 300)
    .map((l) => l.id);

  store.state.taskCompletionLogs = [];
  store.state.taskLedgerLogs = [];
  store.hydrateFromCloud({
    syncCode: 'HERO-TESTLOG1',
    heroes: [{ id: 'hero_1', name: 'Avery', coins: 100 }],
    taskCompletionLogs: completionLogs,
    taskLedgerLogs: ledgerLogs
  });

  assert.equal(store.state.taskCompletionLogs.length, 300, 'taskCompletionLogs sliced to 300');
  assert.deepEqual(
    store.state.taskCompletionLogs.map((l) => l.id),
    expectedCompletionIds,
    'taskCompletionLogs order matches reference comparator'
  );

  assert.equal(store.state.taskLedgerLogs.length, 300, 'taskLedgerLogs sliced to 300');
  assert.deepEqual(
    store.state.taskLedgerLogs.map((l) => l.id),
    expectedLedgerIds,
    'taskLedgerLogs order matches reference comparator'
  );
});

await test('cloudHydration.js has zero new Date() allocations inside log sort comparators', () => {
  const src = fs.readFileSync('src/state/workflows/cloudHydration.js', 'utf8');
  assert.doesNotMatch(
    src,
    /\.sort\([^)]*new\s+Date\s*\(/,
    'cloudHydration.js must not call new Date() inside .sort() comparators'
  );
});

// 2. Rejected-log uncompletion parity
await test('hydrateFromCloud uncompletes rejected tasks via Set lookups with alias groups, pending approval guard, and toothbrush_adventure_battle rule', () => {
  // Verify public helpers are preserved
  assert.equal(typeof store.getTaskAliasGroup, 'function');
  assert.equal(typeof store.isTaskPendingApproval, 'function');
  assert.ok(store.getTaskAliasGroup('brush_teeth_am').includes('morning_brush'));

  const makeHabits = () => [
    { id: 'morning_brush', title: 'Morning Brush', completed: true, pointsApproved: true },
    { id: 'bedtime_brush', title: 'Bedtime Brush', completed: true, pointsApproved: true },
    { id: 'toothbrush_adventure_battle', title: 'Toothbrush Battle', completed: true, pointsApproved: true },
    { id: 'make_bed', title: 'Make Bed', completed: true, pointsApproved: true },
    { id: 'clean_room', title: 'Clean Room', completed: true, pointsApproved: true }
  ];
  const makeTasks = () => [
    { id: 'homework', title: 'Homework', completed: true, pointsApproved: true },
    { id: 'drink_water', title: 'Drink Water', completed: true, pointsApproved: true },
    { id: 'exercise', title: 'Exercise', completed: true, pointsApproved: true }
  ];

  store.state.selectedHero = { id: 'hero_1', name: 'Avery', coins: 100 };
  store.state.heroes = [
    { id: 'hero_1', name: 'Avery', coins: 100 },
    { id: 'hero_2', name: 'Sam', coins: 100 }
  ];
  store.state.taskCompletionLogs = [];
  store.state.pendingApprovals = [];
  store.state.resolvedApprovals = [];

  store.hydrateFromCloud({
    syncCode: 'HERO-TESTREJ1',
    heroes: store.state.heroes,
    habitIslands: makeHabits(),
    taskForest: makeTasks(),
    pendingApprovals: [
      // Pending approval for make_bed via alias wp_wake_up must protect make_bed from uncompletion
      { id: 'pend_1', kidId: 'hero_1', taskId: 'wp_wake_up', status: 'pending', timestamp: new Date().toISOString() },
      // Pending approval for another hero must NOT protect hero_1
      { id: 'pend_2', kidId: 'hero_2', taskId: 'morning_brush', status: 'pending', timestamp: new Date().toISOString() }
    ],
    taskCompletionLogs: [
      // Rejected morning brush via alias -> uncompletes morning_brush AND toothbrush_adventure_battle
      { id: 'rej_1', heroId: 'hero_1', taskId: 'brush_teeth_am', status: 'rejected', completedAt: new Date().toISOString() },
      // Rejected make_bed, but blocked by pending approval pend_1 (via alias wp_wake_up)
      { id: 'rej_2', heroId: 'hero_1', taskId: 'make_bed', status: 'rejected', completedAt: new Date().toISOString() },
      // Rejected clean_room for hero_2 -> must NOT affect hero_1
      { id: 'rej_3', heroId: 'hero_2', taskId: 'clean_room', status: 'rejected', completedAt: new Date().toISOString() },
      // Rejected homework via alias wp_homework -> uncompletes homework in taskForest
      { id: 'rej_4', heroId: 'hero_1', taskId: 'wp_homework', status: 'rejected', completedAt: new Date().toISOString() }
    ]
  });

  const habitById = Object.fromEntries(store.state.habitIslands.map((h) => [h.id, h]));
  const taskById = Object.fromEntries(store.state.taskForest.map((t) => [t.id, t]));

  assert.equal(habitById.morning_brush.completed, false, 'morning_brush uncompleted via brush_teeth_am alias');
  assert.equal(habitById.morning_brush.pointsApproved, false, 'morning_brush pointsApproved cleared');
  assert.equal(habitById.toothbrush_adventure_battle.completed, false, 'toothbrush_adventure_battle uncompleted for morning_brush alias');
  assert.equal(habitById.toothbrush_adventure_battle.pointsApproved, false, 'toothbrush_adventure_battle pointsApproved cleared');
  assert.equal(habitById.bedtime_brush.completed, true, 'bedtime_brush stays completed');
  assert.equal(habitById.make_bed.completed, true, 'make_bed protected by pending approval via wp_wake_up alias');
  assert.equal(habitById.clean_room.completed, true, 'clean_room unaffected by hero_2 rejected log');
  assert.equal(taskById.homework.completed, false, 'homework uncompleted via wp_homework alias');
  assert.equal(taskById.homework.pointsApproved, false, 'homework pointsApproved cleared');
  assert.equal(taskById.drink_water.completed, true, 'drink_water stays completed');
  assert.equal(store.isTaskPendingApproval('make_bed', 'hero_1'), true, 'isTaskPendingApproval still works via alias group');

  // Verify bedtime_brush alias also uncompletes toothbrush_adventure_battle
  store.state.taskCompletionLogs = [];
  store.state.pendingApprovals = [];
  store.hydrateFromCloud({
    syncCode: 'HERO-TESTREJ2',
    heroes: store.state.heroes,
    habitIslands: makeHabits(),
    taskForest: makeTasks(),
    pendingApprovals: [],
    taskCompletionLogs: [
      { id: 'rej_pm', heroId: 'hero_1', taskId: 'brush_teeth_pm', status: 'rejected', completedAt: new Date().toISOString() }
    ]
  });
  const habitByIdPm = Object.fromEntries(store.state.habitIslands.map((h) => [h.id, h]));
  assert.equal(habitByIdPm.bedtime_brush.completed, false, 'bedtime_brush uncompleted via brush_teeth_pm alias');
  assert.equal(habitByIdPm.toothbrush_adventure_battle.completed, false, 'toothbrush_adventure_battle uncompleted for bedtime_brush alias');
  assert.equal(habitByIdPm.morning_brush.completed, true, 'morning_brush stays completed on bedtime_brush rejection');
});

// 3. Catalog reconciliation parity (reconcileCatalogsAndHeroFields + fallback branch)
await test('reconcileCatalogsAndHeroFields preserves ordering, precedence, tombstones, defaults, and strips stand-in modelUrl', () => {
  const standInUrl = 'https://modelviewer.dev/shared-assets/models/Astronaut.glb';
  const customModelUrl = 'https://example.com/models/custom-sword.glb';
  const firstBuiltIn = DIGITAL_REWARDS_CATALOG[0];
  const secondBuiltIn = DIGITAL_REWARDS_CATALOG[1];
  const tombstonedBuiltIn = DIGITAL_REWARDS_CATALOG[2];

  assert.ok(firstBuiltIn && secondBuiltIn && tombstonedBuiltIn, 'catalog has at least 3 built-in items');

  const stateObj = {
    deletedCustomItemIds: [tombstonedBuiltIn.id, 'deleted_custom_1'],
    digitalGear: [
      { id: 'custom_top_item', name: 'Custom Top', title: 'Custom Top', category: 'weapon', costCoins: 77 },
      { id: 'deleted_custom_1', name: 'Should Be Removed', category: 'weapon', costCoins: 10 },
      {
        id: firstBuiltIn.id,
        name: 'Stale Name',
        costCoins: 999,
        modelUrl: standInUrl,
        customFlag: 'keep-me'
      },
      {
        id: secondBuiltIn.id,
        modelUrl: customModelUrl,
        costCoins: 555
      },
      { id: tombstonedBuiltIn.id, name: 'Tombstoned Built-in' }
    ],
    habitIslands: [
      { id: HABIT_ISLANDS[0].id, title: 'Custom Title' }, // missing xp & desc -> backfilled
      { id: 'custom_habit_1', title: 'Practice Piano', xp: 25, desc: '15 mins' }
    ],
    taskForest: [
      { id: 'custom_task_1', title: 'Feed Fish', coins: 5 }
    ],
    heroes: [{ id: 'hero_1', name: 'Avery', coins: 100 }],
    selectedHero: { id: 'hero_1', name: 'Avery', coins: 100 }
  };

  store.reconcileCatalogsAndHeroFields(stateObj);

  // Ordering: existing non-deleted items stay in original positions, missing catalog items appended
  assert.equal(stateObj.digitalGear[0].id, 'custom_top_item', 'custom item stays at index 0');
  assert.equal(stateObj.digitalGear[1].id, firstBuiltIn.id, 'first built-in stays at index 1');
  assert.equal(stateObj.digitalGear[2].id, secondBuiltIn.id, 'second built-in stays at index 2');
  assert.ok(!stateObj.digitalGear.some((d) => d.id === tombstonedBuiltIn.id), 'tombstoned built-in excluded');
  assert.ok(!stateObj.digitalGear.some((d) => d.id === 'deleted_custom_1'), 'tombstoned custom item excluded');

  // Field precedence and stand-in modelUrl stripping
  const mergedFirst = stateObj.digitalGear[1];
  assert.equal(mergedFirst.name, firstBuiltIn.name, 'catalog name takes precedence');
  assert.equal(mergedFirst.costCoins, 999, 'existing costCoins preserved');
  assert.equal(mergedFirst.customFlag, 'keep-me', 'existing extra fields preserved');
  if (!firstBuiltIn.modelUrl) {
    assert.equal(mergedFirst.modelUrl, undefined, 'stand-in modelUrl stripped when built-in has no modelUrl');
  }

  const mergedSecond = stateObj.digitalGear[2];
  assert.equal(
    mergedSecond.modelUrl,
    secondBuiltIn.modelUrl || customModelUrl,
    'non-stand-in modelUrl preserved when built-in has no modelUrl'
  );

  // All non-tombstoned built-in items present without duplicates
  const gearIds = stateObj.digitalGear.map((d) => d.id);
  assert.equal(new Set(gearIds).size, gearIds.length, 'no duplicate digitalGear IDs');
  assert.equal(
    stateObj.digitalGear.length,
    1 + (DIGITAL_REWARDS_CATALOG.length - 1),
    '1 custom item + (catalog - 1 tombstoned)'
  );

  // habitIslands defaults backfilled & missing defaults appended
  const reconciledHabit0 = stateObj.habitIslands.find((h) => h.id === HABIT_ISLANDS[0].id);
  assert.equal(reconciledHabit0.xp, HABIT_ISLANDS[0].xp, 'missing habit xp backfilled from HABIT_ISLANDS');
  assert.ok(stateObj.habitIslands.some((h) => h.id === 'custom_habit_1'), 'custom habit preserved');
  for (const def of HABIT_ISLANDS) {
    assert.ok(stateObj.habitIslands.some((h) => h.id === def.id), `default habit ${def.id} present`);
  }

  // taskForest missing routines appended & custom task preserved
  assert.ok(stateObj.taskForest.some((t) => t.id === 'custom_task_1'), 'custom task preserved');
  for (const def of ROUTINES) {
    assert.ok(stateObj.taskForest.some((t) => t.id === def.id), `default routine ${def.id} present`);
  }
});

await test('hydrateFromCloud fallback digitalGear branch merges missing catalog items via Set without duplicates', () => {
  const initialCatalogLength = DIGITAL_REWARDS_CATALOG.length;
  const tombstoned = DIGITAL_REWARDS_CATALOG[0];
  store.state.deletedCustomItemIds = [tombstoned.id];
  store.state.digitalGear = [
    { id: 'local_custom_gear', name: 'Local Custom', costCoins: 42 },
    { id: tombstoned.id, name: 'Tombstoned' }
  ];

  try {
    // Omit digitalGear in cloudData to exercise the fallback branch
    store.hydrateFromCloud({
      syncCode: 'HERO-TESTFB1',
      heroes: [{ id: 'hero_1', name: 'Avery', coins: 100 }],
      deletedCustomItemIds: [tombstoned.id]
    });

    const ids = store.state.digitalGear.map((d) => d.id);
    assert.equal(new Set(ids).size, ids.length, 'no duplicate digitalGear IDs in fallback branch');
    assert.ok(ids.includes('local_custom_gear'), 'local custom gear preserved');
    assert.ok(!ids.includes(tombstoned.id), 'tombstoned item filtered out');
    assert.equal(ids.length, 1 + (initialCatalogLength - 1), 'all non-tombstoned catalog items merged');
  } finally {
    // Restore in-memory DIGITAL_REWARDS_CATALOG if hydrateFromCloud pruned the tombstoned item
    if (!DIGITAL_REWARDS_CATALOG.some((c) => c && c.id === tombstoned.id)) {
      DIGITAL_REWARDS_CATALOG.unshift(tombstoned);
    }
    store.state.deletedCustomItemIds = [];
  }
});

// 4. loadState reconciles digitalGear only once and strips stand-in modelUrl
await test('loadState reconciles digitalGear once via reconcileCatalogsAndHeroFields and strips stand-in modelUrl', () => {
  const standInUrl = 'https://modelviewer.dev/shared-assets/models/Astronaut.glb';
  const builtInNoModel = DIGITAL_REWARDS_CATALOG.find((item) => !item.modelUrl) || DIGITAL_REWARDS_CATALOG[0];
  assert.ok(builtInNoModel && !builtInNoModel.modelUrl, 'found a built-in catalog item without modelUrl');

  const savedState = {
    heroes: [{ id: 'hero_1', name: 'Avery', coins: 120 }],
    selectedHero: { id: 'hero_1', name: 'Avery', coins: 120 },
    digitalGear: [
      { id: builtInNoModel.id, name: 'Old Name', modelUrl: standInUrl, costCoins: 321 },
      { id: 'saved_custom_item', name: 'Saved Custom', costCoins: 88 }
    ],
    deletedCustomItemIds: []
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(savedState));

  let reconcileCalls = 0;
  const origReconcile = store.reconcileCatalogsAndHeroFields.bind(store);
  store.reconcileCatalogsAndHeroFields = (...args) => {
    reconcileCalls += 1;
    return origReconcile(...args);
  };

  try {
    store.loadState();
  } finally {
    store.reconcileCatalogsAndHeroFields = origReconcile;
  }

  assert.equal(reconcileCalls, 1, 'reconcileCatalogsAndHeroFields called exactly once during loadState');
  const loadedItem = store.state.digitalGear.find((d) => d.id === builtInNoModel.id);
  assert.ok(loadedItem, 'built-in item present after loadState');
  assert.equal(loadedItem.modelUrl, undefined, 'stand-in modelUrl stripped during loadState');
  assert.equal(loadedItem.costCoins, 321, 'saved costCoins preserved during loadState');
  assert.ok(store.state.digitalGear.some((d) => d.id === 'saved_custom_item'), 'saved custom item preserved');
  assert.equal(store.state.digitalGear.length, DIGITAL_REWARDS_CATALOG.length + 1, 'all built-in items + 1 custom item');

  // Verify loadState no longer contains the duplicate digitalGear.findIndex loop
  const storeSrc = fs.readFileSync('src/state/store.js', 'utf8');
  assert.doesNotMatch(
    storeSrc,
    /parsed\.digitalGear\.findIndex\(/,
    'loadState must not contain the duplicate parsed.digitalGear.findIndex loop'
  );
  // Verify reconcileCatalogsAndHeroFields uses Map/Set instead of nested findIndex/find/some
  const reconcileStart = storeSrc.indexOf('reconcileCatalogsAndHeroFields(stateObj = this.state)');
  const reconcileEnd = storeSrc.indexOf('const existingThemes = Array.isArray(stateObj.profileThemes)', reconcileStart);
  assert.ok(reconcileStart > 0 && reconcileEnd > reconcileStart, 'located reconcileCatalogsAndHeroFields body');
  const reconcileBody = storeSrc.slice(reconcileStart, reconcileEnd);
  assert.doesNotMatch(reconcileBody, /\.findIndex\(/, 'reconcileCatalogsAndHeroFields has no .findIndex() scan');
  assert.doesNotMatch(reconcileBody, /HABIT_ISLANDS\.find\(/, 'reconcileCatalogsAndHeroFields has no HABIT_ISLANDS.find() scan');
  assert.doesNotMatch(reconcileBody, /habitIslands\.some\(/, 'reconcileCatalogsAndHeroFields has no habitIslands.some() scan');
  assert.doesNotMatch(reconcileBody, /taskForest\.some\(/, 'reconcileCatalogsAndHeroFields has no taskForest.some() scan');
});

console.log(`\n📊 Results: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  process.exit(1);
}
