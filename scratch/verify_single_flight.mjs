// Unit tests for server/singleFlight.js and concurrency / error-recovery regression tests
// for imageGenService, dictionaryService, mealsService, and storyweaverService.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createSingleFlight } from '../server/singleFlight.js';
import {
  createStoryIllustrationHandler,
  clearImageGenCache,
  resetImageGenStats
} from '../server/imageGenService.js';
import { defineWord, clearDictionaryCache } from '../server/dictionaryService.js';
import { createSchoolMenuFetcher } from '../server/mealsService.js';
import {
  searchStoryWeaverBooks,
  __clearStoryWeaverCacheForTests
} from '../server/storyweaverService.js';
import { resetRateLimitStoreForTest } from '../server/requestRateLimit.js';

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function mockRes() {
  const r = { code: 200, body: null, headers: {}, ended: false };
  r.status = (c) => { r.code = c; return r; };
  r.json = (b) => { r.body = b; r.ended = true; return r; };
  r.setHeader = (k, v) => { r.headers[String(k).toLowerCase()] = v; };
  r.end = () => { r.ended = true; return r; };
  return r;
}

const RAW_MEALVIEWER = JSON.parse(
  readFileSync(new URL('./fixtures/mealviewer_canterbury.json', import.meta.url), 'utf8')
);

console.log('🧪 server/singleFlight.js unit tests');

await test('deduplicates N concurrent callers for the same key and clears on resolve', async () => {
  const sf = createSingleFlight();
  const gate = deferred();
  let calls = 0;

  const promises = Array.from({ length: 5 }, () =>
    sf.run('same-key', async () => {
      calls++;
      return gate.promise;
    })
  );

  assert.equal(sf.size(), 1, 'should track exactly 1 active key');
  gate.resolve({ ok: true, value: 42 });
  const results = await Promise.all(promises);

  assert.equal(calls, 1, 'fn must be invoked once for 5 concurrent callers');
  assert.equal(sf.size(), 0, 'in-flight entry must be cleaned up after resolve');
  for (const r of results) {
    assert.deepEqual(r, { ok: true, value: 42 });
  }
});

await test('runs independent keys in parallel and tracks size accurately', async () => {
  const sf = createSingleFlight();
  const gateA = deferred();
  const gateB = deferred();
  let callsA = 0;
  let callsB = 0;

  const pA1 = sf.run('key-a', () => { callsA++; return gateA.promise; });
  const pA2 = sf.run('key-a', () => { callsA++; return gateA.promise; });
  const pB1 = sf.run('key-b', () => { callsB++; return gateB.promise; });

  assert.equal(sf.size(), 2, 'two distinct keys should be in flight concurrently');

  gateB.resolve('B');
  assert.equal(await pB1, 'B');
  assert.equal(sf.size(), 1, 'settling key-b leaves key-a active');

  gateA.resolve('A');
  assert.deepEqual(await Promise.all([pA1, pA2]), ['A', 'A']);
  assert.equal(sf.size(), 0);
  assert.equal(callsA, 1);
  assert.equal(callsB, 1);
});

await test('cleans up in-flight entry after synchronous throw and allows retry', async () => {
  const sf = createSingleFlight();
  let calls = 0;

  const p1 = sf.run('sync-throw', () => {
    calls++;
    throw new Error('sync boom');
  });
  const p2 = sf.run('sync-throw', () => {
    calls++;
    return 'should-not-run';
  });

  const settled = await Promise.allSettled([p1, p2]);
  assert.equal(settled[0].status, 'rejected');
  assert.equal(settled[1].status, 'rejected');
  assert.match(settled[0].reason.message, /sync boom/);
  assert.equal(calls, 1);
  assert.equal(sf.size(), 0, 'synchronous throw must still run finally cleanup');

  const retryVal = await sf.run('sync-throw', () => {
    calls++;
    return 'recovered';
  });
  assert.equal(retryVal, 'recovered');
  assert.equal(calls, 2);
  assert.equal(sf.size(), 0);
});

await test('cleans up in-flight entry after async rejection and allows retry', async () => {
  const sf = createSingleFlight();
  const gate = deferred();
  let calls = 0;

  const p1 = sf.run('async-fail', async () => {
    calls++;
    return gate.promise;
  });
  const p2 = sf.run('async-fail', async () => {
    calls++;
    return gate.promise;
  });

  gate.reject(new Error('upstream timeout'));
  const settled = await Promise.allSettled([p1, p2]);
  assert.equal(settled[0].status, 'rejected');
  assert.equal(settled[1].status, 'rejected');
  assert.match(settled[0].reason.message, /upstream timeout/);
  assert.equal(calls, 1);
  assert.equal(sf.size(), 0, 'async rejection must not be cached');

  const retryVal = await sf.run('async-fail', async () => {
    calls++;
    return 'ok-after-retry';
  });
  assert.equal(retryVal, 'ok-after-retry');
  assert.equal(calls, 2);
});

await test('clear() empties map and stale finally does not evict a newer entry for the same key', async () => {
  const sf = createSingleFlight();
  const oldGate = deferred();
  const newGate = deferred();

  const oldPromise = sf.run('shared-key', () => oldGate.promise);
  assert.equal(sf.size(), 1);

  sf.clear();
  assert.equal(sf.size(), 0);

  const newPromise = sf.run('shared-key', () => newGate.promise);
  assert.equal(sf.size(), 1);

  // Settle the old promise while the new promise is still active.
  oldGate.resolve('old');
  assert.equal(await oldPromise, 'old');
  assert.equal(sf.size(), 1, 'old promise finally must not delete new promise entry');

  // Another concurrent caller should still coalesce onto newPromise.
  let extraCalls = 0;
  const joinedNew = sf.run('shared-key', () => {
    extraCalls++;
    return 'unexpected';
  });
  newGate.resolve('new');
  assert.deepEqual(await Promise.all([newPromise, joinedNew]), ['new', 'new']);
  assert.equal(extraCalls, 0);
  assert.equal(sf.size(), 0);
});

console.log('🧪 imageGenService single-flight concurrency tests');

await test('coalesces N concurrent cold-cache image requests into 1 Cloudflare fetch', async () => {
  clearImageGenCache();
  resetImageGenStats();
  resetRateLimitStoreForTest();

  const gate = deferred();
  let fetchCalls = 0;
  const fetchImpl = async () => {
    fetchCalls++;
    await gate.promise;
    return {
      ok: true,
      status: 200,
      headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'application/json' : null) },
      json: async () => ({ dataUri: 'data:image/jpeg;base64,QUJDRA==' })
    };
  };

  const handler = createStoryIllustrationHandler({
    fetchImpl,
    env: {
      ALLOW_UNAUTHENTICATED_LOCAL_IMAGE_PROXY: '1',
      CLOUDFLARE_IMAGE_API_URL: 'https://worker.example'
    }
  });

  const responses = Array.from({ length: 5 }, () => mockRes());
  const reqs = responses.map((res, idx) => handler(
    {
      socket: { remoteAddress: '127.0.0.1' },
      headers: {},
      body: {
        sessionId: 'bedtime-1',
        chapterNumber: 1,
        chapterText: 'Leo and Rex find a glowing lantern in the woods.',
        sceneType: 'scene_a',
        heroName: `Hero${idx}`,
        petName: 'Rex',
        seed: 100 + idx
      }
    },
    res
  ));

  gate.resolve();
  await Promise.all(reqs);

  assert.equal(fetchCalls, 1, '5 concurrent cold-cache illustration requests must make 1 upstream fetch');
  responses.forEach((res, idx) => {
    assert.equal(res.code, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.imageUrl, 'data:image/jpeg;base64,QUJDRA==');
    assert.equal(res.body.provider, 'cloudflare-workers-ai');
    assert.equal(res.body.seed, 100 + idx, 'each caller keeps its own response seed');
  });
});

await test('imageGenService gives each caller its own SVG fallback on failure and allows retry', async () => {
  clearImageGenCache();
  resetImageGenStats();
  resetRateLimitStoreForTest();

  const gate = deferred();
  let fetchCalls = 0;
  let shouldFail = true;
  const fetchImpl = async () => {
    fetchCalls++;
    if (shouldFail) {
      await gate.promise;
      throw new Error('AbortError: timed out');
    }
    return {
      ok: true,
      status: 200,
      headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'application/json' : null) },
      json: async () => ({ dataUri: 'data:image/jpeg;base64,UkVUUlk=' })
    };
  };

  const handler = createStoryIllustrationHandler({
    fetchImpl,
    env: {
      ALLOW_UNAUTHENTICATED_LOCAL_IMAGE_PROXY: '1',
      CLOUDFLARE_IMAGE_API_URL: 'https://worker.example'
    }
  });

  const res1 = mockRes();
  const res2 = mockRes();
  const p1 = handler(
    {
      socket: { remoteAddress: '127.0.0.1' },
      headers: {},
      body: {
        sessionId: 'bedtime-fail',
        chapterNumber: 2,
        chapterText: 'Starlight bridge over the river.',
        sceneType: 'scene_b',
        heroName: 'Maya',
        petName: 'Pip',
        seed: 11
      }
    },
    res1
  );
  const p2 = handler(
    {
      socket: { remoteAddress: '127.0.0.1' },
      headers: {},
      body: {
        sessionId: 'bedtime-fail',
        chapterNumber: 2,
        chapterText: 'Starlight bridge over the river.',
        sceneType: 'scene_b',
        heroName: 'Noah',
        petName: 'Dash',
        seed: 22
      }
    },
    res2
  );

  gate.resolve();
  await Promise.all([p1, p2]);

  assert.equal(fetchCalls, 1, 'concurrent failing callers should still coalesce to 1 upstream fetch');
  assert.equal(res1.body.isFallback, true);
  assert.equal(res2.body.isFallback, true);
  const svg1 = Buffer.from(res1.body.imageUrl.replace('data:image/svg+xml;base64,', ''), 'base64').toString('utf8');
  const svg2 = Buffer.from(res2.body.imageUrl.replace('data:image/svg+xml;base64,', ''), 'base64').toString('utf8');
  assert.ok(svg1.includes('Maya'), 'first caller gets its own heroName in SVG fallback');
  assert.ok(svg2.includes('Noah'), 'second caller gets its own heroName in SVG fallback');

  // Next caller should retry because failed promise was cleaned up.
  shouldFail = false;
  const res3 = mockRes();
  await handler(
    {
      socket: { remoteAddress: '127.0.0.1' },
      headers: {},
      body: {
        sessionId: 'bedtime-fail',
        chapterNumber: 2,
        chapterText: 'Starlight bridge over the river.',
        sceneType: 'scene_b',
        heroName: 'Maya',
        petName: 'Pip',
        seed: 33
      }
    },
    res3
  );

  assert.equal(fetchCalls, 2, 'subsequent request after failure must retry upstream');
  assert.equal(res3.body.isFallback, undefined);
  assert.equal(res3.body.imageUrl, 'data:image/jpeg;base64,UkVUUlk=');
});

console.log('🧪 dictionaryService single-flight concurrency tests');

await test('coalesces N concurrent defineWord calls across mixed casing into 1 Gemini lookup', async () => {
  clearDictionaryCache();
  const gate = deferred();
  let generateCalls = 0;

  const generate = async (w) => {
    generateCalls++;
    assert.equal(w, 'turtle', 'word must be normalized before calling generate');
    await gate.promise;
    return 'A slow reptile with a cozy shell on its back.';
  };

  const inputs = ['Turtle', 'turtle', '  TURTLE  ', 'tUrTlE', 'turtle'];
  const promises = inputs.map((w) => defineWord(w, { generate }));
  gate.resolve();
  const results = await Promise.all(promises);

  assert.equal(generateCalls, 1, '5 concurrent mixed-case calls must invoke generate once');
  for (const r of results) {
    assert.equal(r.status, 200);
    assert.equal(r.entry.word, 'turtle');
    assert.equal(r.entry.meanings[0].definition, 'A slow reptile with a cozy shell on its back.');
  }
});

await test('dictionaryService coalesces Datamuse fallback and allows retry after upstream 502/timeout', async () => {
  clearDictionaryCache();
  const failGate = deferred();
  let generateCalls = 0;
  let fetchCalls = 0;
  let failDatamuse = true;

  const generate = async () => {
    generateCalls++;
    throw new Error('Gemini unavailable');
  };
  const fetchImpl = async () => {
    fetchCalls++;
    if (failDatamuse) {
      await failGate.promise;
      throw new Error('Datamuse timeout');
    }
    return {
      ok: true,
      status: 200,
      json: async () => [{ word: 'lantern', defs: ['n\tA lamp with a handle that lights up the dark.'] }]
    };
  };

  const p1 = defineWord('Lantern', { generate, fetchImpl });
  const p2 = defineWord('lantern', { generate, fetchImpl });
  failGate.resolve();
  const [r1, r2] = await Promise.all([p1, p2]);

  assert.equal(generateCalls, 1, 'Gemini attempted once for concurrent miss');
  assert.equal(fetchCalls, 1, 'Datamuse fallback attempted once for concurrent miss');
  assert.deepEqual(r1, { status: 502 });
  assert.deepEqual(r2, { status: 502 });

  // Retry should succeed because 502 is neither cached nor stuck in-flight.
  failDatamuse = false;
  const r3 = await defineWord('lantern', { generate, fetchImpl });
  assert.equal(generateCalls, 2);
  assert.equal(fetchCalls, 2);
  assert.equal(r3.status, 200);
  assert.equal(r3.entry.word, 'lantern');
  assert.equal(r3.entry.source, 'Wiktionary');
});

console.log('🧪 mealsService single-flight concurrency tests');

await test('coalesces N concurrent cold-cache school menu requests (including trimmed slugs) into 1 fetch', async () => {
  let clock = Date.parse('2026-11-24T00:00:00Z');
  const gate = deferred();
  let fetchCalls = 0;

  const fetchImpl = async () => {
    fetchCalls++;
    await gate.promise;
    return {
      ok: true,
      status: 200,
      json: async () => RAW_MEALVIEWER
    };
  };

  const getSchoolMenu = createSchoolMenuFetcher({ fetchImpl, now: () => clock });
  const slugs = [
    'CanterburyStreetMagnet',
    ' CanterburyStreetMagnet ',
    'CanterburyStreetMagnet',
    '  CanterburyStreetMagnet',
    'CanterburyStreetMagnet  '
  ];
  const promises = slugs.map((s) => getSchoolMenu(s, '2026-11-23', 5));
  gate.resolve();
  const results = await Promise.all(promises);

  assert.equal(fetchCalls, 1, '5 concurrent school menu calls must invoke MealViewer once');
  for (const r of results) {
    assert.equal(r.slug, 'CanterburyStreetMagnet');
    assert.equal(r.school, 'Canterbury Street Magnet');
    assert.equal(r.stale, undefined);
  }

  // Advance past 3h TTL and fail upstream -> stale-on-error coalesced to 1 fetch.
  clock += 4 * 60 * 60 * 1000;
  const failGate = deferred();
  const failingFetch = async () => {
    fetchCalls++;
    await failGate.promise;
    throw new Error('MealViewer timeout');
  };
  // Re-test stale-on-error on a fresh fetcher with mutable behavior.
  let mode = 'ok';
  let staleCalls = 0;
  let staleClock = Date.parse('2026-11-24T00:00:00Z');
  const staleFetcher = createSchoolMenuFetcher({
    now: () => staleClock,
    fetchImpl: async () => {
      staleCalls++;
      if (mode === 'fail') {
        await failGate.promise;
        throw new Error('MealViewer timeout');
      }
      return { ok: true, status: 200, json: async () => RAW_MEALVIEWER };
    }
  });
  assert.equal(typeof failingFetch, 'function');

  await staleFetcher('CanterburyStreetMagnet', '2026-11-23', 5);
  assert.equal(staleCalls, 1);

  staleClock += 4 * 60 * 60 * 1000; // expire 3h TTL
  mode = 'fail';
  const stalePromises = [
    staleFetcher('CanterburyStreetMagnet', '2026-11-23', 5),
    staleFetcher(' CanterburyStreetMagnet ', '2026-11-23', 5),
    staleFetcher('CanterburyStreetMagnet', '2026-11-23', 5)
  ];
  failGate.resolve();
  const staleResults = await Promise.all(stalePromises);
  assert.equal(staleCalls, 2, '3 concurrent expired callers should trigger 1 refresh attempt');
  for (const r of staleResults) {
    assert.equal(r.stale, true);
    assert.equal(r.school, 'Canterbury Street Magnet');
  }
});

await test('mealsService cleans up in-flight on cold error and retries after SCHOOL_FAIL_TTL_MS', async () => {
  let clock = Date.parse('2026-11-24T00:00:00Z');
  const gate = deferred();
  let fetchCalls = 0;
  let shouldFail = true;

  const getSchoolMenu = createSchoolMenuFetcher({
    now: () => clock,
    fetchImpl: async () => {
      fetchCalls++;
      if (shouldFail) {
        await gate.promise;
        throw new Error('MealViewer 503');
      }
      return { ok: true, status: 200, json: async () => RAW_MEALVIEWER };
    }
  });

  const p1 = getSchoolMenu('CanterburyStreetMagnet', '2026-11-23', 5);
  const p2 = getSchoolMenu('CanterburyStreetMagnet', '2026-11-23', 5);
  gate.resolve();
  const settled = await Promise.allSettled([p1, p2]);
  assert.equal(settled[0].status, 'rejected');
  assert.equal(settled[1].status, 'rejected');
  assert.equal(fetchCalls, 1);

  // Within SCHOOL_FAIL_TTL_MS (5m), cached error is rethrown without hitting upstream.
  await assert.rejects(() => getSchoolMenu('CanterburyStreetMagnet', '2026-11-23', 5), /MealViewer 503/);
  assert.equal(fetchCalls, 1);

  // After SCHOOL_FAIL_TTL_MS, next caller retries and succeeds.
  clock += 6 * 60 * 1000;
  shouldFail = false;
  const recovered = await getSchoolMenu('CanterburyStreetMagnet', '2026-11-23', 5);
  assert.equal(fetchCalls, 2);
  assert.equal(recovered.school, 'Canterbury Street Magnet');
});

console.log('🧪 storyweaverService single-flight concurrency tests');

function makeStoryWeaverBook(id, { title = `Book ${id}`, hasAudio = false } = {}) {
  return {
    id,
    slug: `${id}-book-${id}`,
    title,
    level: '1',
    language: 'English',
    authors: [{ name: 'Author' }],
    illustrators: [{ name: 'Artist' }],
    publisher: { name: 'Pratham Books' },
    coverImage: { aspectRatio: 1, sizes: [{ url: `https://storage.googleapis.com/static.storyweaver.org.in/covers/${id}.jpg` }] },
    isAudio: hasAudio
  };
}

await test('coalesces N concurrent StoryWeaver requests across different client filters and extra safety pages', async () => {
  __clearStoryWeaverCacheForTests();
  const gatePage1 = deferred();
  const gatePage2 = deferred();
  const callsByPage = new Map();

  const fetchImpl = async (url) => {
    const pageNum = new URL(url).searchParams.get('page');
    callsByPage.set(pageNum, (callsByPage.get(pageNum) || 0) + 1);

    if (pageNum === '1') {
      await gatePage1.promise;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          metadata: { page: 1, totalPages: 3 },
          data: [
            makeStoryWeaverBook(1, { title: 'Sunny Bunny', hasAudio: true }),
            makeStoryWeaverBook(2, { title: 'Giant Spider Parade', hasAudio: false }),
            makeStoryWeaverBook(3, { title: 'Friendly Spider Cave', hasAudio: false }),
            makeStoryWeaverBook(4, { title: 'Big Spider Web', hasAudio: true })
          ]
        })
      };
    }
    await gatePage2.promise;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        metadata: { page: 2, totalPages: 3 },
        data: [
          makeStoryWeaverBook(5, { title: 'Happy Puppy', hasAudio: true }),
          makeStoryWeaverBook(6, { title: 'Gentle Rainbow', hasAudio: false })
        ]
      })
    };
  };

  // 4 concurrent callers on level=1, page=1 with different client filters;
  // two avoid 'spider' + 'monster' so both also trigger safety-pagination page=2 concurrently.
  const pAll = searchStoryWeaverBooks({ level: 1, page: 1, audioOnly: false, avoidTopics: [] }, fetchImpl);
  const pAudio = searchStoryWeaverBooks({ level: 1, page: 1, audioOnly: true, avoidTopics: [] }, fetchImpl);
  const pSafe1 = searchStoryWeaverBooks({ level: 1, page: 1, audioOnly: false, avoidTopics: ['spider', 'monster'] }, fetchImpl);
  const pSafe2 = searchStoryWeaverBooks({ level: 1, page: 1, audioOnly: true, avoidTopics: ['spider', 'monster'] }, fetchImpl);

  gatePage1.resolve();
  gatePage2.resolve();
  const [resAll, resAudio, resSafe1, resSafe2] = await Promise.all([pAll, pAudio, pSafe1, pSafe2]);

  assert.equal(callsByPage.get('1'), 1, '4 concurrent callers must trigger 1 upstream fetch for page 1');
  assert.equal(callsByPage.get('2'), 1, '2 concurrent safety-paginating callers must trigger 1 upstream fetch for page 2');
  assert.equal(resAll.books.length, 4);
  assert.equal(resAudio.books.every((b) => b.hasAudio), true);
  assert.equal(resSafe1.books.some((b) => /spider|monster/i.test(b.title)), false);
  assert.equal(resSafe2.books.every((b) => b.hasAudio && !/spider|monster/i.test(b.title)), true);
});

await test('storyweaverService cleans up in-flight on failure/timeout and allows retry', async () => {
  __clearStoryWeaverCacheForTests();
  const gate = deferred();
  let fetchCalls = 0;
  let shouldFail = true;

  const fetchImpl = async () => {
    fetchCalls++;
    if (shouldFail) {
      await gate.promise;
      throw new Error('StoryWeaver timeout');
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        metadata: { page: 1, totalPages: 1 },
        data: [makeStoryWeaverBook(10, { title: 'Cozy Moon', hasAudio: true })]
      })
    };
  };

  const p1 = searchStoryWeaverBooks({ level: 2, page: 1 }, fetchImpl);
  const p2 = searchStoryWeaverBooks({ level: 2, page: 1, audioOnly: true }, fetchImpl);
  gate.resolve();
  const settled = await Promise.allSettled([p1, p2]);
  assert.equal(settled[0].status, 'rejected');
  assert.equal(settled[1].status, 'rejected');
  assert.equal(fetchCalls, 1);

  shouldFail = false;
  const recovered = await searchStoryWeaverBooks({ level: 2, page: 1 }, fetchImpl);
  assert.equal(fetchCalls, 2, 'subsequent request after failure must retry upstream');
  assert.equal(recovered.books.length, 1);
  assert.equal(recovered.books[0].title, 'Cozy Moon');
});

console.log('');
if (failures > 0) {
  console.error(`❌ ${failures} single-flight test(s) failed`);
  process.exit(1);
}
console.log('✅ All single-flight unit and concurrency regression tests passed!');
