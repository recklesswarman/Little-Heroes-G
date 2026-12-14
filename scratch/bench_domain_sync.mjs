/**
 * scratch/bench_domain_sync.mjs
 *
 * Before-vs-after main-thread benchmark on a household fixture with:
 *   - 300 task completion logs
 *   - 12 chores (tasks)
 *   - 8 habits
 *   - 10 illustrated bedtime stories (mix of text-only, small inline, and oversized base64 images)
 *
 * Compares the legacy behavior (scanning all 4 subcollections on every save and snapshot,
 * double-cloning in planDomainWrites, and JSON.stringify-ing every story in fitStoryInDoc)
 * against the new dirty-domain single-pass sync.
 */
import { performance } from 'node:perf_hooks';
import {
  DOMAIN_SUBCOLLECTIONS,
  DOMAIN_STATE_KEYS,
  ORDERED_DOMAINS,
  SORT_FIELD,
  itemId,
  stripDomainMeta,
  firestoreSafe,
  stripStoryImages,
  stableStringify,
  fitStoryInDoc,
  contentKey,
  planDomainWrites,
  mergeRemoteDomain
} from '../shared/domainSync.js';

// --- Legacy implementations (exact pre-change behavior) ---
function legacyFitStoryInDoc(story) {
  if (!story || typeof story !== 'object') return story;
  if (JSON.stringify(story).length <= 900_000) return story;
  return stripStoryImages(story);
}

function legacyContentKey(domain, item) {
  const fitted = domain === 'bedtime_stories' ? legacyFitStoryInDoc(item) : item;
  const safe = firestoreSafe(stripDomainMeta(fitted));
  if (safe && typeof safe === 'object' && itemId(safe)) safe.id = itemId(safe);
  return stableStringify(safe);
}

function legacyPlanDomainWrites(domain, localItems, { synced = new Map(), syncedSort = new Map() } = {}) {
  const upserts = [];
  const deletes = [];
  const items = Array.isArray(localItems) ? localItems : [];
  const ordered = ORDERED_DOMAINS.has(domain);
  const seen = new Set();
  let position = 0;
  for (const raw of items) {
    const id = itemId(raw);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const sort = position++;
    const key = legacyContentKey(domain, raw);
    const moved = ordered && syncedSort.get(id) !== sort;
    if (synced.get(id) === key && !moved) continue;
    const fitted = domain === 'bedtime_stories' ? legacyFitStoryInDoc(raw) : raw;
    const data = firestoreSafe(stripDomainMeta(fitted));
    upserts.push({ id, data: ordered ? { ...data, [SORT_FIELD]: sort } : data, key, sort });
  }
  if (domain !== 'task_logs') {
    for (const id of synced.keys()) {
      if (!seen.has(id)) deletes.push(id);
    }
  }
  return { upserts, deletes };
}

// --- Build realistic household fixture ---
const img450k = 'data:image/jpeg;base64,' + 'A'.repeat(450_000);
const img200k = 'data:image/jpeg;base64,' + 'B'.repeat(200_000);

const state = {
  taskForest: Array.from({ length: 12 }, (_, i) => ({
    id: `chore_${i}`,
    title: `Chore ${i}`,
    zone: 'Task Forest',
    coins: 20,
    points: 10,
    xp: 30,
    completed: false
  })),
  habitIslands: Array.from({ length: 8 }, (_, i) => ({
    id: `habit_${i}`,
    title: `Habit ${i}`,
    zone: 'Habit Islands',
    coins: 15,
    points: 5,
    xp: 20,
    completed: false
  })),
  taskCompletionLogs: Array.from({ length: 300 }, (_, i) => ({
    id: `log_${i}`,
    taskId: `chore_${i % 12}`,
    taskTitle: `Chore ${i % 12}`,
    heroId: 'hero_1',
    heroName: 'Leo',
    completedAt: new Date(Date.now() - i * 3600_000).toISOString(),
    coinsAwarded: 20,
    pointsAwarded: 10,
    status: i < 5 ? 'pending' : 'approved'
  })),
  bedtimeStoryLibrary: Array.from({ length: 10 }, (_, i) => {
    if (i < 4) {
      // Oversized illustrated story (~1.35 MB inline images)
      return {
        id: `story_${i}`,
        title: `Illustrated Adventure ${i}`,
        heroId: 'hero_1',
        isFavorite: false,
        coverImage: img450k,
        acts: [
          { text: 'Act 1 text '.repeat(40), imageUrl: img450k, imageUrlB: img450k },
          { text: 'Act 2 text '.repeat(40), imageUrl: img450k }
        ]
      };
    }
    if (i < 7) {
      // Small illustrated story (~400 KB inline images)
      return {
        id: `story_${i}`,
        title: `Picture Book ${i}`,
        heroId: 'hero_1',
        isFavorite: false,
        pages: [
          { text: 'Page 1 '.repeat(30), image: img200k },
          { text: 'Page 2 '.repeat(30), image: img200k }
        ]
      };
    }
    // Text-only story
    return {
      id: `story_${i}`,
      title: `Cozy Tale ${i}`,
      heroId: 'hero_1',
      isFavorite: false,
      acts: [{ text: 'Once upon a starlight night '.repeat(50), imageUrl: 'https://cdn.example.com/pic.png' }]
    };
  })
};

const syncedByDomain = {};
const syncedSortByDomain = {};
for (const d of DOMAIN_SUBCOLLECTIONS) {
  const s = new Map();
  const ss = new Map();
  state[DOMAIN_STATE_KEYS[d]].forEach((it, idx) => {
    s.set(String(it.id), contentKey(d, it));
    ss.set(String(it.id), idx);
  });
  syncedByDomain[d] = s;
  syncedSortByDomain[d] = ss;
}

function bench(name, iterations, fn) {
  // Warmup
  for (let i = 0; i < 3; i++) fn();
  const t0 = performance.now();
  for (let i = 0; i < iterations; i++) fn();
  const elapsed = performance.now() - t0;
  return { name, totalMs: elapsed, perOpMs: elapsed / iterations };
}

const ITERS = 25;

// Scenario 1: Unrelated save (hero balance / pet / settings)
const legacyUnrelated = bench('legacy unrelated save', ITERS, () => {
  for (const d of DOMAIN_SUBCOLLECTIONS) {
    legacyPlanDomainWrites(d, state[DOMAIN_STATE_KEYS[d]], { synced: syncedByDomain[d], syncedSort: syncedSortByDomain[d] });
  }
});
const newUnrelated = bench('new unrelated save (dirtyDomains=[])', ITERS, () => {
  // Chores and habits are always compared (firestoreSyncService ALWAYS_PUSHED_DOMAINS).
  const dirtyDomains = ['tasks', 'habits'];
  for (const d of dirtyDomains) {
    planDomainWrites(d, state[DOMAIN_STATE_KEYS[d]], { synced: syncedByDomain[d], syncedSort: syncedSortByDomain[d] });
  }
});

// Scenario 2: Clean inbound tasks snapshot (no local pending edits)
const remoteTasks = state.taskForest.map((t, i) => ({
  ...t,
  title: i === 0 ? 'Chore 0 (remote)' : t.title,
  _sortIndex: i,
  _domainUpdatedAt: '2026-12-09T00:00:00Z'
}));
const legacyCleanSnap = bench('legacy clean tasks snapshot', ITERS, () => {
  mergeRemoteDomain('tasks', state.taskForest, remoteTasks, { synced: syncedByDomain.tasks });
  for (const d of DOMAIN_SUBCOLLECTIONS) {
    legacyPlanDomainWrites(d, state[DOMAIN_STATE_KEYS[d]], { synced: syncedByDomain[d], syncedSort: syncedSortByDomain[d] });
  }
});
const newCleanSnap = bench('new clean tasks snapshot', ITERS, () => {
  const merged = mergeRemoteDomain('tasks', state.taskForest, remoteTasks, { synced: syncedByDomain.tasks });
  if (merged.hasLocalPending) {
    planDomainWrites('tasks', merged.items, { synced: merged.synced, syncedSort: merged.syncedSort });
  }
});

// Scenario 3: Single-item chore edit push
const editedTasks = state.taskForest.map((t, i) => (i === 0 ? { ...t, title: 'Chore 0 (edited)' } : t));
const legacyChoreEdit = bench('legacy single chore edit', ITERS, () => {
  for (const d of DOMAIN_SUBCOLLECTIONS) {
    const items = d === 'tasks' ? editedTasks : state[DOMAIN_STATE_KEYS[d]];
    legacyPlanDomainWrites(d, items, { synced: syncedByDomain[d], syncedSort: syncedSortByDomain[d] });
  }
});
const newChoreEdit = bench('new single chore edit (domains=[tasks, habits])', ITERS, () => {
  planDomainWrites('tasks', editedTasks, { synced: syncedByDomain.tasks, syncedSort: syncedSortByDomain.tasks });
  planDomainWrites('habits', state.habitIslands, { synced: syncedByDomain.habits, syncedSort: syncedSortByDomain.habits });
});

// Scenario 4: Single-item bedtime story favorite toggle push
const editedStories = state.bedtimeStoryLibrary.map((s, i) => (i === 0 ? { ...s, isFavorite: true } : s));
const legacyStoryEdit = bench('legacy single story edit (all domains + double clone)', ITERS, () => {
  for (const d of DOMAIN_SUBCOLLECTIONS) {
    const items = d === 'bedtime_stories' ? editedStories : state[DOMAIN_STATE_KEYS[d]];
    legacyPlanDomainWrites(d, items, { synced: syncedByDomain[d], syncedSort: syncedSortByDomain[d] });
  }
});
const newStoryEdit = bench('new single story edit (domains=[bedtime_stories] + single pass)', ITERS, () => {
  planDomainWrites('bedtime_stories', editedStories, { synced: syncedByDomain.bedtime_stories, syncedSort: syncedSortByDomain.bedtime_stories });
  planDomainWrites('tasks', state.taskForest, { synced: syncedByDomain.tasks, syncedSort: syncedSortByDomain.tasks });
  planDomainWrites('habits', state.habitIslands, { synced: syncedByDomain.habits, syncedSort: syncedSortByDomain.habits });
});

console.log('\n📊 Domain Sync Main-Thread Benchmark (300 task logs, 12 chores, 8 habits, 10 illustrated stories)');
console.log('='.repeat(92));
for (const [label, before, after] of [
  ['Unrelated save (hero/pet/settings)', legacyUnrelated, newUnrelated],
  ['Clean inbound tasks snapshot', legacyCleanSnap, newCleanSnap],
  ['Single chore edit push', legacyChoreEdit, newChoreEdit],
  ['Single illustrated story favorite toggle', legacyStoryEdit, newStoryEdit]
]) {
  const reduction = before.perOpMs > 0 ? ((1 - after.perOpMs / before.perOpMs) * 100).toFixed(1) : '0.0';
  console.log(
    `${label.padEnd(42)} | Before: ${before.perOpMs.toFixed(3).padStart(8)} ms | After: ${after.perOpMs.toFixed(3).padStart(8)} ms | -${reduction}%`
  );
}
console.log('='.repeat(92));
