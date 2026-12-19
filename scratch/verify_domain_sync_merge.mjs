/**
 * scratch/verify_domain_sync_merge.mjs
 *
 * Pure checks for shared/domainSync.js (Phase 5 subcollection sync of chores, habits, task
 * logs and bedtime stories): what a device writes, and how a remote snapshot merges with
 * the device's list without losing its unsaved edits or bringing back deleted items.
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import {
  STORY_LIMIT,
  SORT_FIELD,
  planDomainWrites,
  mergeRemoteDomain,
  contentKey,
  stableStringify,
  fitStoryInDoc,
  isSplitHousehold
} from '../shared/domainSync.js';
import * as domainSync from '../src/services/domainSyncService.js';

const agreed = (domain, items) => {
  const synced = new Map();
  const syncedSort = new Map();
  items.forEach((it, i) => { synced.set(String(it.id), contentKey(domain, it)); syncedSort.set(String(it.id), i); });
  return { synced, syncedSort };
};
const remoteOf = (items) => items.map((it, i) => ({ ...it, id: String(it.id), _sortIndex: i, _domainUpdatedAt: 'x' }));

console.log('🧪 Running domain sync merge suite...');

assert.equal(stableStringify({ b: 1, a: [1, { d: 2, c: 3 }] }), stableStringify({ a: [1, { c: 3, d: 2 }], b: 1 }));
assert.equal(isSplitHousehold({ domainSyncMode: 'subcollections' }), true);
assert.equal(isSplitHousehold({ ledgerMode: 'legacy' }), false);
assert.equal(contentKey('tasks', { id: 7, t: 'x' }), contentKey('tasks', { id: '7', t: 'x' }), 'numeric and string ids compare equal');
console.log('  ✅ stable keys and mode check');

// --- Writes ---
const chores = [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }, { id: 'c', title: 'C' }];
let s = agreed('tasks', chores);
assert.deepEqual(planDomainWrites('tasks', chores, s), { upserts: [], deletes: [] }, 'nothing changed, nothing written');

let plan = planDomainWrites('tasks', [chores[0], { id: 'b', title: 'B2' }, chores[2]], s);
assert.deepEqual(plan.upserts.map((u) => u.id), ['b'], 'only the edited chore is written');
assert.equal(plan.upserts[0].data._sortIndex, 1);

plan = planDomainWrites('tasks', [chores[0], chores[2]], s);
assert.deepEqual(plan.deletes, ['b'], 'a chore deleted on the device is deleted in the cloud');
assert.deepEqual(plan.upserts.map((u) => u.id), ['c'], 'and the one after it moves up');

plan = planDomainWrites('tasks', [{ id: 'n', title: 'New' }, ...chores], s);
assert.equal(plan.upserts[0].id, 'n');
assert.equal(plan.upserts.length, 4, 'a chore added at the top moves the rest down');

const logs = [{ id: 'l1', completedAt: '2026-11-29T10:00:00Z', status: 'pending' }];
s = agreed('task_logs', logs);
plan = planDomainWrites('task_logs', [], s);
assert.deepEqual(plan.deletes, [], 'a device trimming its logs never deletes them in the cloud');
console.log('  ✅ writes: only changed, moved and deleted items');

// --- Merges ---
s = agreed('tasks', chores);
// Another device edited B; this device has no edits.
let m = mergeRemoteDomain('tasks', chores, remoteOf([chores[0], { id: 'b', title: 'B-remote' }, chores[2]]), s);
assert.equal(m.items[1].title, 'B-remote', 'a remote edit arrives');

// This device edited C and hasn't written it yet; the cloud's C is unchanged.
const localEdited = [chores[0], chores[1], { id: 'c', title: 'C-local' }];
m = mergeRemoteDomain('tasks', localEdited, remoteOf([chores[0], { id: 'b', title: 'B-remote' }, chores[2]]), s);
assert.equal(m.items[2].title, 'C-local', 'an unsaved local edit is kept');
assert.equal(m.items[1].title, 'B-remote', 'while the remote edit to another chore arrives');
plan = planDomainWrites('tasks', m.items, m);
assert.deepEqual(plan.upserts.map((u) => u.id), ['c'], 'and is written next');

// Both edited the same chore: the cloud's copy wins.
m = mergeRemoteDomain('tasks', [chores[0], { id: 'b', title: 'B-local' }, chores[2]], remoteOf([chores[0], { id: 'b', title: 'B-remote' }, chores[2]]), s);
assert.equal(m.items[1].title, 'B-remote');

// Deleted on another device.
m = mergeRemoteDomain('tasks', chores, remoteOf([chores[0], chores[2]]), s);
assert.deepEqual(m.items.map((c) => c.id), ['a', 'c'], 'a chore deleted elsewhere goes away');

// New on this device, not written yet.
m = mergeRemoteDomain('tasks', [{ id: 'n', title: 'New' }, ...chores], remoteOf(chores), s);
assert.deepEqual(m.items.map((c) => c.id), ['n', 'a', 'b', 'c'], 'a new local chore stays where it was');

// First snapshot on a device with an old local copy: the cloud wins.
m = mergeRemoteDomain('tasks', [{ id: 'a', title: 'Old A' }], remoteOf(chores), { synced: new Map() });
assert.deepEqual(m.items.map((c) => c.title), ['A', 'B', 'C']);
assert.equal(m.items.some((c) => '_sortIndex' in c || '_domainUpdatedAt' in c), false, 'sync fields never reach the store');
m = mergeRemoteDomain('tasks', [{ id: 'gone', title: 'Deleted before the split' }, ...chores], remoteOf(chores), { synced: new Map(), firstSnapshot: true });
assert.deepEqual(m.items.map((c) => c.id), ['a', 'b', 'c'], 'first snapshot: an item only in the old local copy is dropped');
m = mergeRemoteDomain('task_logs', [{ id: 'l9', completedAt: '2026-11-29T12:00:00Z' }], [], { synced: new Map(), firstSnapshot: true });
assert.deepEqual(m.items.map((l) => l.id), ['l9'], 'first snapshot: a log the cloud lacks is still kept');

// Order follows the cloud.
m = mergeRemoteDomain('habits', [], remoteOf([chores[2], chores[0], chores[1]]).map((r, i) => ({ ...r, _sortIndex: [2, 0, 1][i] })), { synced: new Map() });
assert.deepEqual(m.items.map((c) => c.id), ['a', 'b', 'c']);
console.log('  ✅ merges keep unsaved edits, apply remote edits and deletes, keep order');

// Logs: approved never goes back to pending; union; newest first.
const lp = { id: 'l1', completedAt: '2026-11-29T10:00:00Z', status: 'pending' };
s = agreed('task_logs', [lp]);
m = mergeRemoteDomain('task_logs', [{ ...lp, status: 'approved' }, { id: 'l2', completedAt: '2026-11-29T11:00:00Z' }], [{ ...lp }], s);
assert.equal(m.items.find((l) => l.id === 'l1').status, 'approved', 'an approval is never undone');
assert.deepEqual(m.items.map((l) => l.id), ['l2', 'l1'], 'new local log kept, newest first');
console.log('  ✅ task logs: approvals stick, newest first');

// Stories too big for one doc keep their text.
const big = { id: 's1', title: 'Big', pages: [{ text: 'Once', image: `data:image/png;base64,${'A'.repeat(950_000)}` }] };
const fitted = fitStoryInDoc(big);
assert.equal(fitted.pages[0].text, 'Once');
assert.equal('image' in fitted.pages[0], false);
assert.equal(fitStoryInDoc({ id: 's2', pages: [{ image: 'data:image/png;base64,AA' }] }).pages[0].image, 'data:image/png;base64,AA', 'small stories keep pictures');
console.log('  ✅ oversized stories drop inline pictures, keep text');

console.log('🎉 Domain sync merge suite passed.');

// Generated bedtime stories keep pictures in acts[].imageUrl/imageUrlB (about 450 KB each).
{
  const { stripStoryImages, stripHeroStoryImages } = await import('../shared/domainSync.js');
  const pic = 'data:image/jpeg;base64,' + 'A'.repeat(450_000);
  const story = { id: 's9', title: 'T', coverImage: pic, acts: [
    { text: 'one', imageUrl: pic, imageUrlB: pic },
    { text: 'two', imageUrl: 'https://x/y.png' }
  ] };
  const slim = stripStoryImages(story);
  assert.equal(slim.acts[0].imageUrl, undefined);
  assert.equal(slim.acts[0].imageUrlB, undefined);
  assert.equal(slim.acts[0].text, 'one', 'text stays');
  assert.equal(slim.acts[1].imageUrl, 'https://x/y.png', 'non-inline urls stay');
  assert.equal(slim.coverImage, undefined);
  assert.ok(JSON.stringify(slim).length < 2000);
  assert.ok(story.acts[0].imageUrl, 'input is not mutated');
  const payload = { heroes: [{ id: 'h', bedtimeStoryLibrary: [story] }], heroesMap: { h: { bedtimeStoryLibrary: [story] } }, selectedHero: { bedtimeStoryLibrary: [story] } };
  stripHeroStoryImages(payload);
  assert.ok(JSON.stringify(payload).length < 6000, 'hero copies carry no pictures');
  assert.ok(JSON.stringify(fitStoryInDoc({ ...story, acts: [story.acts[0], story.acts[0], story.acts[0]] })).length < 5000, 'oversized story fits');
  console.log('✅ story pictures stay out of synced documents');
}

// --- Deferred and bounded bedtime_stories sync ---
{
  assert.equal(STORY_LIMIT, 25, 'shared/domainSync.js exports STORY_LIMIT === 25');
  assert.equal(domainSync.STORY_LIMIT, 25, 'domainSyncService re-exports STORY_LIMIT === 25');
  assert.equal(domainSync.domainSyncService.STORY_LIMIT, 25, 'domainSyncService object exposes STORY_LIMIT === 25');
  assert.equal(domainSync.LAZY_DOMAIN_SUBCOLLECTIONS.has('bedtime_stories'), true, 'bedtime_stories is lazy');

  // planDomainWrites never emits deletes for bedtime_stories outside the bounded window
  const thirtyStories = Array.from({ length: 30 }, (_, i) => ({
    id: `story_${String(i).padStart(2, '0')}`,
    title: `Bedtime Tale ${i}`,
    acts: [{ text: `Once upon a star ${i}`, imageUrl: `data:image/jpeg;base64,${'B'.repeat(400_000)}` }]
  }));
  const syncedWindow = agreed('bedtime_stories', thirtyStories.slice(0, STORY_LIMIT));
  const newStory = { id: 'story_new', title: 'Brand New Tale', acts: [{ text: 'New chapter' }] };
  const localTrimmed = [newStory, ...thirtyStories.slice(0, STORY_LIMIT - 1)];
  const storyPlan = planDomainWrites('bedtime_stories', localTrimmed, syncedWindow);
  assert.deepEqual(storyPlan.deletes, [], 'planDomainWrites never deletes bedtime_stories beyond STORY_LIMIT');
  assert.equal(storyPlan.upserts[0].id, 'story_new');
  assert.equal(storyPlan.upserts[0].data[SORT_FIELD], 0);
  const emptyPlan = planDomainWrites('bedtime_stories', [], syncedWindow);
  assert.deepEqual(emptyPlan.deletes, [], 'emptying local bedtime_stories never deletes cloud stories');

  // mergeRemoteDomain preserves unsaved local stories on firstSnapshot and caps to STORY_LIMIT
  const remote25 = remoteOf(thirtyStories.slice(0, STORY_LIMIT));
  const mergedFirst = mergeRemoteDomain('bedtime_stories', [newStory], remote25, { synced: new Map(), firstSnapshot: true });
  assert.equal(mergedFirst.items.length, STORY_LIMIT, 'mergeRemoteDomain caps bedtime_stories to STORY_LIMIT');
  assert.equal(mergedFirst.items[0].id, 'story_new', 'unsaved local story created before first snapshot is preserved');
  assert.equal(mergedFirst.items[1].id, 'story_00');
  assert.equal(mergedFirst.items[STORY_LIMIT - 1].id, `story_${String(STORY_LIMIT - 2).padStart(2, '0')}`);

  // Fake Firestore harness to verify lazy attachment, bounded query, and measure 30-story boot payload
  const makeFakeFirestore = (collectionsData) => {
    const calls = [];
    const api = {
      collection(_db, ...segments) {
        return { kind: 'collection', path: segments.join('/'), sub: segments[segments.length - 1] };
      },
      query: (col, ...constraints) => ({ kind: 'query', col, constraints }),
      orderBy: (field, dir = 'asc') => ({ kind: 'orderBy', field, dir }),
      limit: (n) => ({ kind: 'limit', n }),
      onSnapshot(target, onNext, onError) {
        const sub = target.kind === 'query' ? target.col.sub : target.sub;
        let docs = [...(collectionsData[sub] || [])];
        if (target.kind === 'query') {
          for (const c of target.constraints) {
            if (c.kind === 'orderBy') {
              docs = docs.filter((d) => d[c.field] !== undefined && d[c.field] !== null);
              docs.sort((a, b) => {
                const av = a[c.field];
                const bv = b[c.field];
                const cmp = typeof av === 'number' && typeof bv === 'number'
                  ? av - bv
                  : String(av) < String(bv) ? -1 : String(av) > String(bv) ? 1 : 0;
                return c.dir === 'desc' ? -cmp : cmp;
              });
            }
          }
          for (const c of target.constraints) {
            if (c.kind === 'limit') docs = docs.slice(0, c.n);
          }
        }
        const bytesRead = docs.reduce((sum, d) => sum + Buffer.byteLength(JSON.stringify(d), 'utf8'), 0);
        const rec = { sub, target, docsRead: docs.length, bytesRead, unsubscribed: false };
        calls.push(rec);
        onNext({
          size: docs.length,
          forEach(cb) {
            for (const d of docs) cb({ id: d.id, data: () => ({ ...d }) });
          }
        });
        return () => { rec.unsubscribed = true; };
      }
    };
    return { api, calls };
  };

  // Deliberately unsorted stories in Firestore to verify orderBy('_sortIndex', 'asc')
  const remoteStories30 = thirtyStories
    .map((st, i) => ({ ...st, [SORT_FIELD]: i, _domainUpdatedAt: '2026-12-01T00:00:00Z' }))
    .reverse();
  const fixtureData = {
    tasks: [{ id: 't1', title: 'Clean Room', [SORT_FIELD]: 0 }],
    habits: [{ id: 'h1', title: 'Brush Teeth', [SORT_FIELD]: 0 }],
    task_logs: [{ id: 'l1', taskId: 't1', status: 'pending', completedAt: '2026-12-01T10:00:00Z' }],
    bedtime_stories: remoteStories30
  };

  // Baseline (before): eager unbounded read of all 4 subcollections including all 30 stories
  const baselineBootDocs =
    fixtureData.tasks.length +
    fixtureData.habits.length +
    fixtureData.task_logs.length +
    fixtureData.bedtime_stories.length;
  const baselineBootBytes = Object.values(fixtureData)
    .flat()
    .reduce((sum, d) => sum + Buffer.byteLength(JSON.stringify(d), 'utf8'), 0);

  // ensureDomainAttached is a safe no-op when inactive
  domainSync.stop();
  assert.equal(domainSync.ensureDomainAttached('bedtime_stories'), false, 'ensureDomainAttached returns false when inactive');

  const fakeFs = makeFakeFirestore(fixtureData);
  const state = { taskForest: [], habitIslands: [], taskCompletionLogs: [], bedtimeStoryLibrary: [] };
  const unsub = domainSync.subscribe(({ stateKey, items }) => { state[stateKey] = items; });
  try {
    assert.equal(domainSync.start('STORYBOUND1', { fake: true }, { getState: () => state, firestoreApi: fakeFs.api }), true);

    // Boot attaches tasks, habits, task_logs only — skips bedtime_stories
    assert.deepEqual(
      fakeFs.calls.map((c) => c.sub).sort(),
      ['habits', 'task_logs', 'tasks'],
      'domainSyncService.start skips bedtime_stories at boot'
    );
    assert.equal(state.bedtimeStoryLibrary.length, 0, 'bedtimeStoryLibrary is not downloaded on boot');

    const afterBootDocs = fakeFs.calls.reduce((sum, c) => sum + c.docsRead, 0);
    const afterBootBytes = fakeFs.calls.reduce((sum, c) => sum + c.bytesRead, 0);
    assert.equal(afterBootDocs, 3, 'boot downloads only tasks + habits + task_logs (0 bedtime_stories)');
    assert.ok(afterBootBytes < 2_000, `boot payload is tiny (${afterBootBytes} B vs baseline ${baselineBootBytes} B)`);

    // On-demand attachment is idempotent and bounded with orderBy('_sortIndex', 'asc') + limit(STORY_LIMIT)
    assert.equal(domainSync.ensureDomainAttached('bedtime_stories'), true, 'first ensureDomainAttached attaches bedtime_stories');
    assert.equal(domainSync.ensureDomainAttached('bedtime_stories'), true, 'second ensureDomainAttached is idempotent');
    const storyCalls = fakeFs.calls.filter((c) => c.sub === 'bedtime_stories');
    assert.equal(storyCalls.length, 1, 'bedtime_stories listener attached exactly once');
    assert.equal(storyCalls[0].target.kind, 'query', 'bedtime_stories uses a bounded Firestore query');
    assert.deepEqual(
      storyCalls[0].target.constraints,
      [
        { kind: 'orderBy', field: SORT_FIELD, dir: 'asc' },
        { kind: 'limit', n: STORY_LIMIT }
      ],
      'bedtime_stories query uses orderBy("_sortIndex", "asc") and limit(STORY_LIMIT)'
    );
    assert.equal(storyCalls[0].docsRead, STORY_LIMIT, `on-demand attach reads ${STORY_LIMIT} of 30 stories`);
    assert.equal(state.bedtimeStoryLibrary.length, STORY_LIMIT);
    assert.equal(state.bedtimeStoryLibrary[0].id, 'story_00', 'newest story (_sortIndex 0) is first');
    assert.equal(state.bedtimeStoryLibrary[STORY_LIMIT - 1].id, `story_${String(STORY_LIMIT - 1).padStart(2, '0')}`);

    console.log(
      `  📊 Boot snapshot benchmark (30 saved stories): before=${baselineBootDocs} docs (${(baselineBootBytes / 1024 / 1024).toFixed(2)} MB) -> after=${afterBootDocs} docs (${afterBootBytes} B); on-demand bedtime_stories=${storyCalls[0].docsRead} docs (${(storyCalls[0].bytesRead / 1024 / 1024).toFixed(2)} MB)`
    );
    console.log('  ✅ deferred and bounded bedtime_stories sync verified');
  } finally {
    domainSync.stop();
    unsub();
  }
}
