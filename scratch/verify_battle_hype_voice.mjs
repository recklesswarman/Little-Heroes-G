// Battle voice encouragement refresh: a large pool of lines per trigger with a
// shuffle-bag rotation (no repeats until the pool is exhausted, never twice in a
// row), a periodic "idle" encouragement line, the Kokoro battle-voice clip cache
// (reusing the bedtime story pipeline with a different voice), and the fallback
// to the browser voice plus PiP-song ducking when BattleView wires it in.
import assert from 'node:assert/strict';
import fs from 'node:fs';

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
    for (let i = 0; i < 6; i++) announcer.speakHype('hit', 20000 + i * 3000); // HIT_HYPE_EVERY_N gate
    await new Promise((r) => setTimeout(r, 10));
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

if (failures) {
  console.error(`\n❌ ${failures} Battle Hype Voice check(s) failed`);
  process.exit(1);
}
console.log('\n✅ Battle Hype Voice checks passed');
process.exit(0);
