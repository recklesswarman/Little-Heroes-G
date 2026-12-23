// Battle voice encouragement refresh: a large pool of lines per trigger with a
// shuffle-bag rotation (no repeats until the pool is exhausted, never twice in a
// row), a periodic "idle" encouragement line, the Kokoro battle-voice clip cache
// (reusing the bedtime story pipeline with a different voice), and the fallback
// to the browser voice plus PiP-song ducking when BattleView wires it in.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { createStoryAudioService } from '../server/storyAudioService.js';
import { createPiRelayHandlers } from '../server/piRelayService.js';
import { createKokoroAudioClient } from '../src/services/kokoroAudioClient.js';

console.log('🧪 Running Battle Hype Voice checks...\n');
let failures = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✅ ${name}`); } catch (err) { failures++; console.error(`  ❌ ${name}\n     ${err.stack || err.message}`); }
}

class FakeUtterance {
  constructor(text) {
    this.text = text;
    this.onstart = null;
    this.onend = null;
    this.onerror = null;
  }
}

function installSpeechMock() {
  const spoken = [];
  globalThis.window = globalThis.window || {};
  globalThis.window.SpeechSynthesisUtterance = FakeUtterance;
  globalThis.window.speechSynthesis = {
    speaking: false,
    pending: false,
    getVoices: () => [],
    speak(utterance) {
      spoken.push(utterance);
      if (typeof utterance.onstart === 'function') utterance.onstart();
      if (typeof utterance.onend === 'function') utterance.onend();
    }
  };
  const listeners = {};
  globalThis.window.addEventListener = (name, fn) => { (listeners[name] = listeners[name] || []).push(fn); };
  globalThis.window.dispatchEvent = (evt) => { (listeners[evt.type] || []).forEach((fn) => fn(evt)); return true; };
  globalThis.window.CustomEvent = globalThis.CustomEvent || class {
    constructor(type, init) { this.type = type; this.detail = init?.detail; }
  };
  return { spoken, listeners };
}

const { spoken } = installSpeechMock();

const announcer = await import('../src/services/announcerService.js');
const hypeAudio = await import('../src/services/battleHypeAudioService.js');

await test('every trigger has a large, non-repeating pool of lines', () => {
  for (const [trigger, pool] of Object.entries(announcer.HYPE_LINES)) {
    assert.ok(pool.length >= 13, `${trigger} has only ${pool.length} lines`);
    assert.equal(new Set(pool).size, pool.length, `${trigger} has duplicate lines`);
  }
  const all = announcer.getAllHypeLines();
  assert.equal(all.length, Object.values(announcer.HYPE_LINES).reduce((n, p) => n + p.length, 0));
});

await test('shuffle-bag rotation: every line plays once before any repeats, never twice in a row', () => {
  announcer._resetAnnouncerStateForTest();
  const pool = announcer.HYPE_LINES.hit;
  const seenThisCycle = new Set();
  let prev = null;
  for (let i = 0; i < pool.length * 3; i++) {
    const line = announcer._pickLineForTest('hit');
    assert.ok(pool.includes(line));
    assert.notEqual(line, prev, 'never repeats back-to-back');
    seenThisCycle.add(line);
    prev = line;
    if (seenThisCycle.size === pool.length) seenThisCycle.clear();
  }
});

await test('speakHype: falls back to the browser voice when Kokoro has no clip ready, with start/end events', () => {
  announcer._resetAnnouncerStateForTest();
  hypeAudio._resetHypeAudio();
  spoken.length = 0;
  const events = [];
  window.addEventListener('battle-hype-start', (e) => events.push(['start', e.detail.line]));
  window.addEventListener('battle-hype-end', (e) => events.push(['end', e.detail.line]));
  announcer.speakHype('zoneSwitch', 10000);
  assert.equal(spoken.length, 1, 'spoke one utterance via the browser voice');
  assert.ok(announcer.HYPE_LINES.zoneSwitch.includes(spoken[0].text));
  assert.deepEqual(events.map((e) => e[0]), ['start', 'end']);
});

await test('speakHype: plays the Kokoro clip instead of the browser voice once it is cached ready', async () => {
  announcer._resetAnnouncerStateForTest();
  hypeAudio._resetHypeAudio();
  spoken.length = 0;
  const audioCalls = [];
  const wavFetches = [];
  globalThis.Audio = class {
    constructor(url) { audioCalls.push(url); this.listeners = {}; }
    addEventListener(name, fn) { this.listeners[name] = fn; }
    play() { return Promise.resolve(); }
    pause() {}
  };
  const origFetch = globalThis.fetch;
  const origCreateUrl = URL.createObjectURL;
  const origRevokeUrl = URL.revokeObjectURL;
  globalThis.fetch = async (url) => {
    wavFetches.push(url);
    return { ok: true, status: 200, blob: async () => new Blob([new Uint8Array([82, 73, 70, 70])], { type: 'audio/wav' }) };
  };
  URL.createObjectURL = () => 'blob:hype-test-1';
  URL.revokeObjectURL = () => {};
  try {
    const fetchImpl = async () => ({
      headers: { get: () => 'application/json' },
      json: async () => ({ status: 'ready', id: 'c'.repeat(24) })
    });
    // Pre-warm every hit line, like resetAnnouncerHitCounter() does at battle start,
    // so whichever one the shuffle-bag hands back is already cached and ready.
    for (const line of announcer.HYPE_LINES.hit) {
      await hypeAudio.prepareHypeAudio(line, { fetchImpl });
    }
    for (let i = 0; i < 16; i++) announcer.speakHype('hit', 20000 + i * 3000); // HIT_HYPE_EVERY_N gate
    for (let t = 0; t < 200 && audioCalls.length < 1; t++) {
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.equal(spoken.length, 0, 'the hit line played through Kokoro, not the browser voice');
    assert.equal(wavFetches.length, 1);
    assert.ok(wavFetches[0].includes('c'.repeat(24)));
    assert.equal(audioCalls.length, 1);
    assert.equal(audioCalls[0], 'blob:hype-test-1');
  } finally {
    globalThis.fetch = origFetch;
    URL.createObjectURL = origCreateUrl;
    URL.revokeObjectURL = origRevokeUrl;
  }
});

await test('battleHypeAudioService: caches by text, serves a ready clip, never throws when offline', async () => {
  hypeAudio._resetHypeAudio();
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    return { headers: { get: () => 'application/json' }, json: async () => ({ status: 'ready', id: 'd'.repeat(24) }) };
  };
  assert.equal(hypeAudio.readyHypeAudio('Boom!'), null);
  const out = await hypeAudio.prepareHypeAudio('Boom!', { fetchImpl });
  assert.equal(out.status, 'ready');
  assert.equal(hypeAudio.readyHypeAudio('Boom!').id, 'd'.repeat(24));
  await hypeAudio.prepareHypeAudio('Boom!', { fetchImpl });
  assert.equal(calls, 1, 'cached, asked only once');
  hypeAudio._resetHypeAudio();
  assert.equal((await hypeAudio.prepareHypeAudio('x', { fetchImpl: async () => { throw new Error('offline'); } })).status, 'off');
});

await test('prewarmHypeLines kicks off every line without throwing or blocking', () => {
  hypeAudio._resetHypeAudio();
  assert.doesNotThrow(() => hypeAudio.prewarmHypeLines(announcer.getAllHypeLines()));
});

await test('idle encouragement fires only after a gap, then reschedules', () => {
  announcer._resetAnnouncerStateForTest();
  hypeAudio._resetHypeAudio();
  spoken.length = 0;
  announcer.resetAnnouncerHitCounter(0);
  announcer.maybeSpeakIdleEncouragement(5000);
  assert.equal(spoken.length, 0, 'too soon, no idle line yet');
  announcer.maybeSpeakIdleEncouragement(35000);
  assert.equal(spoken.length, 1, 'fires once the gap has passed');
  assert.ok(announcer.HYPE_LINES.idle.includes(spoken[0].text));
  spoken.length = 0;
  announcer.maybeSpeakIdleEncouragement(35100);
  assert.equal(spoken.length, 0, 'does not fire again immediately after rescheduling');
});

await test('battle voice is pre-warmed and ducks the PiP song in battleMediaController', () => {
  const battleSrc = fs.readFileSync(new URL('../src/views/BattleView.js', import.meta.url), 'utf8');
  const mediaSrc = fs.readFileSync(new URL('../src/services/battleMediaController.js', import.meta.url), 'utf8');
  assert.ok(battleSrc.includes('resetAnnouncerHitCounter()'), 'battle start pre-warms the Kokoro cache');
  assert.ok(battleSrc.includes('maybeSpeakIdleEncouragement()'), 'the 1Hz loop checks for idle encouragement');
  assert.ok(battleSrc.includes('battleMediaController'), 'BattleView delegates media control to battleMediaController');
  assert.ok(mediaSrc.includes("addEventListener('battle-hype-start'") && mediaSrc.includes("addEventListener('battle-hype-end'"), 'listens for hype events to duck/restore the PiP song');
  assert.ok(mediaSrc.includes('setVolume?.(BATTLE_VIDEO_DUCK_VOLUME)') && mediaSrc.includes('setVolume?.(BATTLE_VIDEO_NORMAL_VOLUME)'));
});

await test('resetAnnouncerHitCounter sends up to 40 balanced prewarm lines in 1 batch request with maxInFlight === 1', async () => {
  announcer._resetAnnouncerStateForTest();
  hypeAudio._resetHypeAudio();
  const origFetch = globalThis.fetch;
  let inFlight = 0;
  let maxInFlight = 0;
  let postCount = 0;
  const requested = [];
  globalThis.fetch = async (url, init) => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    postCount += 1;
    const body = JSON.parse(init.body);
    const texts = Array.isArray(body.texts) ? body.texts : [body.text];
    requested.push(...texts);
    await new Promise((r) => setTimeout(r, 2));
    inFlight -= 1;
    if (String(url).includes('/batch')) {
      return {
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({
          status: 'ready',
          items: texts.map((text, idx) => ({ text, status: 'ready', id: String(idx).padStart(24, 'e') }))
        })
      };
    }
    return {
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ status: 'ready', id: 'e'.repeat(24) })
    };
  };
  try {
    const uniqueLines = [...new Set(announcer.getAllHypeLines())];
    announcer.resetAnnouncerHitCounter(1000);
    await hypeAudio._waitForPrewarmForTest();
    assert.equal(requested.length, 40, `expected 40 unique lines, got ${requested.length}`);
    assert.equal(postCount, 1, `expected 1 batch POST request, got ${postCount}`);
    assert.equal(maxInFlight, 1, 'prewarming must keep maxInFlight === 1, never bursting the Pi');
    assert.ok(requested.every((line) => uniqueLines.includes(line)), 'only prewarms real hype lines');
    assert.equal(new Set(requested).size, requested.length, 'no duplicate lines in one battle-start prewarm');
  } finally {
    globalThis.fetch = origFetch;
    hypeAudio._resetHypeAudio();
  }
});

await test('trigger fairness regression: resetAnnouncerHitCounter queues lines from all 6 HYPE_LINES triggers on a fresh session', async () => {
  announcer._resetAnnouncerStateForTest();
  hypeAudio._resetHypeAudio();
  const origFetch = globalThis.fetch;
  const requested = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    const texts = Array.isArray(body.texts) ? body.texts : [body.text];
    requested.push(...texts);
    return {
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({
        status: 'ready',
        items: texts.map((text, idx) => ({ text, status: 'ready', id: String(idx).padStart(24, 'a') }))
      })
    };
  };
  try {
    announcer.resetAnnouncerHitCounter(1500);
    await hypeAudio._waitForPrewarmForTest();
    const expectedTriggers = ['hit', 'streak', 'miniChallengeStart', 'miniChallengeWin', 'zoneSwitch', 'idle'];
    assert.deepEqual(Object.keys(announcer.HYPE_LINES), expectedTriggers);
    for (const trigger of expectedTriggers) {
      const pool = announcer.HYPE_LINES[trigger];
      const count = requested.filter((line) => pool.includes(line)).length;
      assert.ok(count >= 6, `expected trigger "${trigger}" to receive >= 6 prewarmed lines, got ${count}`);
    }
  } finally {
    globalThis.fetch = origFetch;
    hypeAudio._resetHypeAudio();
  }
});

await test('prewarmHypeLines deduplicates, skips ready clips, caps at 18 per call, and stops on first off or 429', async () => {
  hypeAudio._resetHypeAudio();
  const origFetch = globalThis.fetch;
  try {
    // 1) Deduplication + skip ready + 18-line cap
    const readyLine = 'Boom!';
    await hypeAudio.prepareHypeAudio(readyLine, {
      fetchImpl: async () => ({
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({ status: 'ready', id: 'f'.repeat(24) })
      })
    });
    const seen = [];
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      const texts = Array.isArray(body.texts) ? body.texts : [body.text];
      seen.push(...texts);
      return {
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({
          status: 'ready',
          items: texts.map((text, idx) => ({ text, status: 'ready', id: String(idx).padStart(24, '1') }))
        })
      };
    };
    const manyLines = [readyLine, 'Dup line', 'Dup line', ...announcer.getAllHypeLines()];
    hypeAudio.prewarmHypeLines(manyLines);
    await hypeAudio._waitForPrewarmForTest();
    assert.equal(seen.length, 18, 'default cap limits each call to 18 lines');
    assert.ok(!seen.includes(readyLine), 'skips lines already ready in cache');
    assert.equal(new Set(seen).size, seen.length, 'deduplicates queued lines');

    // 2) Early stop on 'off'
    announcer._resetAnnouncerStateForTest();
    hypeAudio._resetHypeAudio();
    let offCalls = 0;
    globalThis.fetch = async () => {
      offCalls += 1;
      return { status: 503, headers: { get: () => 'text/plain' }, text: async () => 'offline' };
    };
    announcer.resetAnnouncerHitCounter(2000);
    await hypeAudio._waitForPrewarmForTest();
    assert.equal(offCalls, 1, 'stops draining immediately on first off response');

    // 3) Early stop on HTTP 429
    announcer._resetAnnouncerStateForTest();
    hypeAudio._resetHypeAudio();
    let rateLimitedCalls = 0;
    globalThis.fetch = async () => {
      rateLimitedCalls += 1;
      return { status: 429, headers: { get: () => 'text/plain' }, text: async () => 'Too many requests' };
    };
    announcer.resetAnnouncerHitCounter(3000);
    await hypeAudio._waitForPrewarmForTest();
    assert.equal(rateLimitedCalls, 1, 'stops draining immediately on first HTTP 429');

    // 4) _resetHypeAudio clears pending queued items mid-drain
    hypeAudio._resetHypeAudio();
    let releaseFirst;
    let resetCalls = 0;
    globalThis.fetch = async (_url, init) => {
      resetCalls += 1;
      const body = JSON.parse(init.body);
      const texts = Array.isArray(body.texts) ? body.texts : [body.text];
      await new Promise((r) => { releaseFirst = r; });
      return {
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({
          status: 'ready',
          items: texts.map((text, idx) => ({ text, status: 'ready', id: String(idx).padStart(24, '6') }))
        })
      };
    };
    hypeAudio.prewarmHypeLines(['Line A']);
    for (let t = 0; t < 200 && (resetCalls < 1 || typeof releaseFirst !== 'function'); t++) {
      await new Promise((r) => setTimeout(r, 5));
    }
    hypeAudio.prewarmHypeLines(['Line B', 'Line C']);
    assert.equal(resetCalls, 1, 'only first batch started before reset');
    hypeAudio._resetHypeAudio();
    releaseFirst();
    await hypeAudio._waitForPrewarmForTest();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(resetCalls, 1, '_resetHypeAudio cleared pending queued lines so Line B/C were never requested');
    assert.equal(hypeAudio.readyHypeAudio('Line A'), null, 'in-flight request resolving after _resetHypeAudio must not poison the post-reset cache');
  } finally {
    globalThis.fetch = origFetch;
    hypeAudio._resetHypeAudio();
  }
});

await test('stale pre-reset prepare() cannot poison post-reset cache or abort subsequent prewarm', async () => {
  hypeAudio._resetHypeAudio();
  const origFetch = globalThis.fetch;
  let releaseStale;
  try {
    const stalePromise = hypeAudio.prepareHypeAudio('Nice hit!', {
      fetchImpl: async () => {
        await new Promise((r) => { releaseStale = r; });
        return { status: 503, headers: { get: () => 'text/plain' }, text: async () => 'offline' };
      }
    });
    for (let t = 0; t < 200 && typeof releaseStale !== 'function'; t++) {
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.equal(typeof releaseStale, 'function', 'stale request is in flight');

    hypeAudio._resetHypeAudio();
    releaseStale();
    await stalePromise;

    const requested = [];
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      const texts = Array.isArray(body.texts) ? body.texts : [body.text];
      requested.push(...texts);
      return {
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({
          status: 'ready',
          items: texts.map((text) => ({ text, status: 'ready', id: '7'.repeat(24) }))
        })
      };
    };
    hypeAudio.prewarmHypeLines(['Nice hit!', 'Boom!']);
    await hypeAudio._waitForPrewarmForTest();
    assert.deepEqual(requested, ['Nice hit!', 'Boom!']);
    assert.equal(hypeAudio.readyHypeAudio('Nice hit!')?.id, '7'.repeat(24));
  } finally {
    globalThis.fetch = origFetch;
    hypeAudio._resetHypeAudio();
  }
});

await test('prepare() does not cache HTTP 429 and retries cleanly once rate limit clears', async () => {
  hypeAudio._resetHypeAudio();
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (calls === 1) {
      return { status: 429, headers: { get: () => 'text/plain' }, text: async () => 'Too many requests' };
    }
    return {
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ status: 'ready', id: '2'.repeat(24) })
    };
  };
  const first = await hypeAudio.prepareHypeAudio('Pow!', { fetchImpl, pollMs: 10, pollForMs: 50 });
  assert.equal(first.status, 'rate_limited');
  assert.equal(calls, 1, 'returns immediately on 429 without polling');
  assert.equal(hypeAudio.readyHypeAudio('Pow!'), null);

  const second = await hypeAudio.prepareHypeAudio('Pow!', { fetchImpl, pollMs: 10, pollForMs: 50 });
  assert.equal(second.status, 'ready', 'subsequent call retries because 429 was not cached');
  assert.equal(calls, 2);
  assert.equal(hypeAudio.readyHypeAudio('Pow!').id, '2'.repeat(24));
});

await test('speakHype lazily prewarms the next uncached line from the spoken trigger bag with priority ahead of background lines', async () => {
  announcer._resetAnnouncerStateForTest();
  hypeAudio._resetHypeAudio();
  spoken.length = 0;
  const origFetch = globalThis.fetch;
  const requested = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    const texts = Array.isArray(body.texts) ? body.texts : [body.text];
    requested.push(...texts);
    return {
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({
        status: 'ready',
        items: texts.map((text, idx) => ({ text, status: 'ready', id: String(idx).padStart(24, '3') }))
      })
    };
  };
  try {
    // Simulate Kokoro mid-render at battle start: only the first 2 upcoming
    // streak lines have been warmed so far, the 3rd is still uncached.
    const upcomingAll = announcer.peekUpcomingLines(3);
    const streakStartIdx = Object.keys(announcer.HYPE_LINES).indexOf('streak') * 3;
    const [firstStreakLine, secondStreakLine, thirdStreakLine] = upcomingAll.slice(streakStartIdx, streakStartIdx + 3);
    hypeAudio.prewarmHypeLines([firstStreakLine, secondStreakLine]);
    await hypeAudio._waitForPrewarmForTest();
    assert.deepEqual(requested, [firstStreakLine, secondStreakLine]);
    assert.equal(hypeAudio.readyHypeAudio(thirdStreakLine), null, '3rd streak line is not yet cached');

    requested.length = 0;
    announcer.speakHype('streak', 15000); // past HYPE_GLOBAL_COOLDOWN_MS from the 0 reset baseline
    await hypeAudio._waitForPrewarmForTest();
    assert.deepEqual(requested, [thirdStreakLine], 'speakHype lazily prewarms the next uncached line for that trigger');
    assert.ok(hypeAudio.readyHypeAudio(thirdStreakLine), '3rd streak line is now cached ready');

    // Verify priority: true preempts queued background batches
    hypeAudio._resetHypeAudio();
    let releaseBlocker;
    const batchOrder = [];
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      const texts = Array.isArray(body.texts) ? body.texts : [body.text];
      batchOrder.push(texts);
      if (batchOrder.length === 1) {
        await new Promise((r) => { releaseBlocker = r; });
      }
      return {
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({
          status: 'ready',
          items: texts.map((text, idx) => ({ text, status: 'ready', id: String(idx).padStart(24, '8') }))
        })
      };
    };
    hypeAudio.prewarmHypeLines(['Blocker line']);
    for (let t = 0; t < 200 && typeof releaseBlocker !== 'function'; t++) {
      await new Promise((r) => setTimeout(r, 5));
    }
    hypeAudio.prewarmHypeLines(['Background 1', 'Background 2']);
    hypeAudio.prewarmHypeLines(['Urgent on-demand'], { priority: true });
    releaseBlocker();
    await hypeAudio._waitForPrewarmForTest();
    assert.deepEqual(batchOrder, [['Blocker line'], ['Urgent on-demand'], ['Background 1', 'Background 2']], 'priority lines run ahead of background prewarm entries');
  } finally {
    globalThis.fetch = origFetch;
    hypeAudio._resetHypeAudio();
  }
});

await test('benchmark: battle start stays well under 60 req/min express-rate-limit (0 HTTP 429s vs 36 baseline)', async () => {
  const app = express();
  app.use(express.json());
  const makeLimiter = () => rateLimit({
    windowMs: 60 * 1000,
    limit: 60,
    standardHeaders: true,
    legacyHeaders: false
  });
  app.post('/api/local/story-audio-baseline', makeLimiter(), (_req, res) => {
    res.json({ status: 'ready', id: '4'.repeat(24) });
  });
  const boundedLimiter = makeLimiter();
  app.post('/api/local/story-audio', boundedLimiter, (_req, res) => {
    res.json({ status: 'ready', id: '5'.repeat(24) });
  });
  app.post('/api/local/story-audio/batch', boundedLimiter, (req, res) => {
    const texts = Array.isArray(req.body?.texts) ? req.body.texts : [];
    res.json({
      status: 'ready',
      items: texts.map((text, idx) => ({ text, status: 'ready', id: String(idx).padStart(24, '5') }))
    });
  });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const origFetch = globalThis.fetch;

  try {
    // Baseline: 96 unique hype lines fired concurrently against the 60 req/min limiter
    const uniqueLines = [...new Set(announcer.getAllHypeLines())];
    assert.equal(uniqueLines.length, 96, 'baseline pool has 96 unique hype lines');
    const baselineStatuses = await Promise.all(
      uniqueLines.map((text) =>
        origFetch(`${baseUrl}/api/local/story-audio-baseline`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, voice: hypeAudio.BATTLE_HYPE_VOICE })
        }).then((r) => r.status)
      )
    );
    const baseline429s = baselineStatuses.filter((s) => s === 429).length;
    assert.equal(baselineStatuses.length, 96);
    assert.equal(baseline429s, 36, 'baseline burst of 96 concurrent requests triggers 36 HTTP 429 errors');

    // Bounded battle start: resetAnnouncerHitCounter() against an identical 60 req/min limiter
    announcer._resetAnnouncerStateForTest();
    hypeAudio._resetHypeAudio();
    let inFlight = 0;
    let maxInFlight = 0;
    const boundedStatuses = [];
    globalThis.fetch = async (url, init) => {
      const target = String(url).startsWith('http') ? url : `${baseUrl}${url}`;
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        const res = await origFetch(target, init);
        boundedStatuses.push(res.status);
        return res;
      } finally {
        inFlight -= 1;
      }
    };

    announcer.resetAnnouncerHitCounter(10000);
    await hypeAudio._waitForPrewarmForTest();

    const bounded429s = boundedStatuses.filter((s) => s === 429).length;
    console.log(`     📊 Benchmark (60 req/min limiter): baseline=${baselineStatuses.length} reqs (${baseline429s} x 429) -> bounded=${boundedStatuses.length} batch req(s) (${bounded429s} x 429, maxInFlight=${maxInFlight})`);
    assert.ok(boundedStatuses.length <= 4 && boundedStatuses.length > 0, `expected 1..4 batch requests, got ${boundedStatuses.length}`);
    assert.equal(maxInFlight, 1, 'battle-start prewarm requests keep maxInFlight === 1');
    assert.equal(bounded429s, 0, 'bounded battle start triggers 0 HTTP 429 errors');
  } finally {
    globalThis.fetch = origFetch;
    hypeAudio._resetHypeAudio();
    await new Promise((resolve) => server.close(resolve));
  }
});

await test('cold batch benchmark: 26 cold lines with 250ms/clip Pi worker finish in < 15s and <= 4 POSTs vs > 96s and 52 POSTs baseline', async () => {
  const TIME_SCALE = 50; // 1ms real == 50ms simulated (250ms -> 5ms, 1500ms -> 30ms, 4000ms -> 80ms, 6000ms -> 120ms)
  const CLIP_COUNT = 26;
  const RENDER_MS_SIM = 250;
  const lines = [...new Set(announcer.getAllHypeLines())].slice(0, CLIP_COUNT);
  const wavB64 = Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVE'), Buffer.alloc(1200)]).toString('base64');
  const quietLogger = { info() {}, warn() {}, error() {}, debug() {} };

  const makeMemoryFs = () => {
    const store = new Map();
    return {
      async mkdir() {},
      async access(p) {
        if (!store.has(p)) {
          const err = new Error(`ENOENT: ${p}`);
          err.code = 'ENOENT';
          throw err;
        }
      },
      async readFile(p) {
        if (!store.has(p)) throw new Error(`ENOENT: ${p}`);
        return store.get(p);
      },
      async writeFile(p, data) { store.set(p, data); },
      async rename(from, to) {
        store.set(to, store.get(from));
        store.delete(from);
      },
      async readdir() {
        return [...store.keys()].map((p) => path.basename(p));
      },
      async stat() { return { mtimeMs: Date.now() }; },
      async rm(p) { store.delete(p); }
    };
  };

  const makeMockPiService = () => createStoryAudioService({
    env: { PIPER_URL: 'http://127.0.0.1:5000', STORY_AUDIO_DIR: '/mem-story-audio', LOCAL_AI_ALLOW_ANY_NETWORK: 'true' },
    logger: quietLogger,
    fsImpl: makeMemoryFs(),
    fetchImpl: async () => {
      await new Promise((r) => setTimeout(r, RENDER_MS_SIM / TIME_SCALE));
      return { ok: true, json: async () => ({ wav: wavB64, words: [], duration: 0.4 }) };
    }
  });

  const makeExpressFetch = (svc) => {
    let posts = 0;
    let inFlight = 0;
    let maxInFlight = 0;
    const fetchImpl = async (url, init) => {
      posts += 1;
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        const body = JSON.parse(init.body);
        const res = {
          statusCode: 200,
          headers: {},
          body: null,
          status(c) { this.statusCode = c; return this; },
          setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
          json(b) { this.body = b; return this; }
        };
        const req = { socket: { remoteAddress: '192.168.1.20' }, headers: {}, body };
        if (String(url).includes('/batch')) {
          await svc.handleBatchRequest(req, res);
        } else {
          await svc.handleRequest(req, res);
        }
        return {
          ok: res.statusCode >= 200 && res.statusCode < 300,
          status: res.statusCode,
          headers: { get: () => 'application/json' },
          json: async () => res.body
        };
      } finally {
        inFlight -= 1;
      }
    };
    return { fetchImpl, stats: () => ({ posts, maxInFlight }) };
  };

  // 1) Baseline: serial single-item prepare() with 4000ms pollMs (scaled by TIME_SCALE)
  const baseSvc = makeMockPiService();
  const baseHarness = makeExpressFetch(baseSvc);
  const baseClient = createKokoroAudioClient({ voice: hypeAudio.BATTLE_HYPE_VOICE, pollMs: 4000 / TIME_SCALE, pollForMs: 60000 / TIME_SCALE });
  const baseStart = Date.now();
  for (const line of lines) {
    const out = await baseClient.prepare(line, { fetchImpl: baseHarness.fetchImpl });
    assert.equal(out.status, 'ready');
  }
  const baseSimMs = (Date.now() - baseStart) * TIME_SCALE;
  const baseStats = baseHarness.stats();

  // 2) Batch: prepareBatch() with 1500ms -> 3000ms -> 6000ms adaptive polling (scaled by TIME_SCALE)
  const batchSvc = makeMockPiService();
  const batchHarness = makeExpressFetch(batchSvc);
  const batchClient = createKokoroAudioClient({
    voice: hypeAudio.BATTLE_HYPE_VOICE,
    pollMs: 1500 / TIME_SCALE,
    maxPollMs: 6000 / TIME_SCALE,
    pollForMs: 60000 / TIME_SCALE
  });
  const batchStart = Date.now();
  const batchOut = await batchClient.prepareBatch(lines, { fetchImpl: batchHarness.fetchImpl });
  const batchSimMs = (Date.now() - batchStart) * TIME_SCALE;
  const batchStats = batchHarness.stats();

  console.log(`     📊 Cold batch benchmark (${CLIP_COUNT} lines @ 250ms/clip): baseline=${(baseSimMs / 1000).toFixed(1)}s, ${baseStats.posts} POSTs -> batch=${(batchSimMs / 1000).toFixed(1)}s, ${batchStats.posts} POSTs, maxInFlight=${batchStats.maxInFlight}`);
  assert.equal(batchOut.status, 'ready');
  assert.equal(batchOut.items.length, CLIP_COUNT);
  assert.ok(baseSimMs > 96000, `expected baseline > 96s, got ${baseSimMs}ms`);
  assert.ok(baseStats.posts >= 48 && baseStats.posts <= 80, `expected baseline 48..80 POSTs, got ${baseStats.posts}`);
  assert.ok(batchSimMs < 15000, `expected batch < 15s, got ${batchSimMs}ms`);
  assert.ok(batchStats.posts <= 4, `expected batch <= 4 POSTs, got ${batchStats.posts}`);
  assert.equal(batchStats.maxInFlight, 1, 'batch prewarm must keep maxInFlight === 1');
});

await test('warm reload benchmark: reloading client state with persistent storage sends 0 POSTs and plays Kokoro clips immediately', async () => {
  const storageMap = new Map();
  const origStorage = globalThis.localStorage;
  const origFetch = globalThis.fetch;
  const origAudio = globalThis.Audio;
  const origCreateUrl = URL.createObjectURL;
  const origRevokeUrl = URL.revokeObjectURL;

  globalThis.localStorage = {
    getItem(k) { return storageMap.has(k) ? storageMap.get(k) : null; },
    setItem(k, v) { storageMap.set(k, String(v)); },
    removeItem(k) { storageMap.delete(k); }
  };

  try {
    announcer._resetAnnouncerStateForTest();
    hypeAudio._resetHypeAudio();

    // Cold Battle 1 populates persistent storage
    let coldPosts = 0;
    const warmedLines = [];
    globalThis.fetch = async (_url, init) => {
      coldPosts += 1;
      const body = JSON.parse(init.body);
      const texts = Array.isArray(body.texts) ? body.texts : [body.text];
      warmedLines.push(...texts);
      return {
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({
          status: 'ready',
          items: texts.map((text, idx) => ({ text, status: 'ready', id: String(idx + 1).padStart(24, 'b') }))
        })
      };
    };
    announcer.resetAnnouncerHitCounter(1000);
    await hypeAudio._waitForPrewarmForTest();
    assert.equal(coldPosts, 1);
    assert.equal(warmedLines.length, 40);
    assert.ok(storageMap.has(hypeAudio.BATTLE_HYPE_CACHE_STORAGE_KEY), 'ready clips persisted to localStorage');

    // Simulate page reload: clear in-memory state and re-hydrate from localStorage
    announcer._resetAnnouncerStateForTest();
    const hydratedCount = hypeAudio._reloadHypeAudioFromStorageForTest();
    assert.equal(hydratedCount, 40, 'hydrated all 40 ready clips from persistent storage');

    let reloadPostCalls = 0;
    const wavFetches = [];
    const audioCalls = [];
    globalThis.Audio = class {
      constructor(url) { audioCalls.push(url); this.listeners = {}; }
      addEventListener(name, fn) { this.listeners[name] = fn; }
      play() { return Promise.resolve(); }
      pause() {}
    };
    URL.createObjectURL = () => 'blob:warm-reload-1';
    URL.revokeObjectURL = () => {};
    globalThis.fetch = async (url, init) => {
      if (init?.method === 'POST') {
        reloadPostCalls += 1;
        return { status: 200, headers: { get: () => 'application/json' }, json: async () => ({ status: 'ready', items: [] }) };
      }
      wavFetches.push(String(url));
      return { ok: true, status: 200, blob: async () => new Blob([new Uint8Array([82, 73, 70, 70])], { type: 'audio/wav' }) };
    };

    announcer.resetAnnouncerHitCounter(2000);
    await hypeAudio._waitForPrewarmForTest();
    assert.equal(reloadPostCalls, 0, 'warm reload battle start sends 0 POST requests');

    const played = hypeAudio.playHypeAudio(warmedLines[0]);
    assert.equal(played, true, 'plays persisted Kokoro clip immediately after reload');
    for (let t = 0; t < 200 && audioCalls.length < 1; t++) {
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.equal(wavFetches.length, 1);
    assert.equal(audioCalls[0], 'blob:warm-reload-1');
    console.log(`     📊 Warm reload benchmark: cold=${coldPosts} batch POST -> warm reload=${reloadPostCalls} POSTs (down from 40 sequential POSTs)`);
  } finally {
    hypeAudio._resetHypeAudio();
    globalThis.localStorage = origStorage;
    globalThis.fetch = origFetch;
    globalThis.Audio = origAudio;
    URL.createObjectURL = origCreateUrl;
    URL.revokeObjectURL = origRevokeUrl;
  }
});

await test('relay budget regression: 3 consecutive battle starts (1 cold + 2 warm reloads) consume <= 5 household slots and trigger 0 HTTP 429s', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hype-relay-budget-'));
  const storageMap = new Map();
  const origStorage = globalThis.localStorage;
  const origFetch = globalThis.fetch;
  const quietLogger = { info() {}, warn() {}, error() {}, debug() {} };
  const wavB64 = Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVE'), Buffer.alloc(1200)]).toString('base64');

  globalThis.localStorage = {
    getItem(k) { return storageMap.has(k) ? storageMap.get(k) : null; },
    setItem(k, v) { storageMap.set(k, String(v)); },
    removeItem(k) { storageMap.delete(k); }
  };

  try {
    const piService = createStoryAudioService({
      env: { PIPER_URL: 'http://127.0.0.1:5000', STORY_AUDIO_DIR: dir, LOCAL_AI_ALLOW_ANY_NETWORK: 'true' },
      logger: quietLogger,
      fetchImpl: async () => ({ ok: true, json: async () => ({ wav: wavB64, words: [], duration: 0.4 }) })
    });

    const relay = createPiRelayHandlers({
      env: { PI_RELAY_URL: 'https://pi.example/pi-voice', PI_RELAY_TOKEN: 't'.repeat(32) },
      logger: quietLogger,
      fetchImpl: async (url, init) => {
        const res = {
          statusCode: 200,
          headers: {},
          body: null,
          status(c) { this.statusCode = c; return this; },
          setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
          json(b) { this.body = b; return this; }
        };
        const req = { socket: { remoteAddress: '192.168.1.20' }, headers: {}, body: JSON.parse(init.body) };
        if (String(url).endsWith('/story-audio/batch')) {
          await piService.handleBatchRequest(req, res);
        } else {
          await piService.handleRequest(req, res);
        }
        return {
          ok: res.statusCode >= 200 && res.statusCode < 300,
          status: res.statusCode,
          headers: { get: () => 'application/json' },
          json: async () => res.body
        };
      }
    });

    let relaySlotsUsed = 0;
    let status429Count = 0;
    globalThis.fetch = async (url, init) => {
      relaySlotsUsed += 1;
      const res = {
        statusCode: 200,
        headers: {},
        body: null,
        status(c) { this.statusCode = c; return this; },
        setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
        json(b) { this.body = b; return this; }
      };
      const req = { body: JSON.parse(init.body), householdAuth: { householdCode: 'HOUSE-BENCH' } };
      if (String(url).includes('/batch')) {
        await relay.handleStoryAudioBatch(req, res);
      } else {
        await relay.handleStoryAudio(req, res);
      }
      if (res.statusCode === 429) status429Count += 1;
      return {
        ok: res.statusCode >= 200 && res.statusCode < 300,
        status: res.statusCode,
        headers: { get: () => 'application/json' },
        json: async () => res.body
      };
    };

    // Battle 1: cold start
    announcer._resetAnnouncerStateForTest();
    hypeAudio._resetHypeAudio();
    announcer.resetAnnouncerHitCounter(1000);
    await hypeAudio._waitForPrewarmForTest();
    const afterCold = relaySlotsUsed;

    // Battle 2: warm reload
    announcer._resetAnnouncerStateForTest();
    hypeAudio._reloadHypeAudioFromStorageForTest();
    announcer.resetAnnouncerHitCounter(2000);
    await hypeAudio._waitForPrewarmForTest();
    const afterReload1 = relaySlotsUsed;

    // Battle 3: second warm reload
    announcer._resetAnnouncerStateForTest();
    hypeAudio._reloadHypeAudioFromStorageForTest();
    announcer.resetAnnouncerHitCounter(3000);
    await hypeAudio._waitForPrewarmForTest();
    const afterReload2 = relaySlotsUsed;

    console.log(`     📊 Relay budget (1 cold + 2 warm reloads): cold=${afterCold} slot(s), reload1=+${afterReload1 - afterCold}, reload2=+${afterReload2 - afterReload1}, total=${relaySlotsUsed}/120 (${status429Count} x 429)`);
    assert.ok(relaySlotsUsed >= 1 && relaySlotsUsed <= 5, `expected <= 5 household relay slots across 3 battles, got ${relaySlotsUsed}`);
    assert.equal(afterReload1 - afterCold, 0, 'first warm reload must consume 0 relay slots');
    assert.equal(afterReload2 - afterReload1, 0, 'second warm reload must consume 0 relay slots');
    assert.equal(status429Count, 0, '0 HTTP 429 responses');
  } finally {
    hypeAudio._resetHypeAudio();
    globalThis.localStorage = origStorage;
    globalThis.fetch = origFetch;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

if (failures) {
  console.error(`\n❌ ${failures} Battle Hype Voice check(s) failed`);
  process.exit(1);
}
console.log('\n✅ Battle Hype Voice checks passed');
process.exit(0);
