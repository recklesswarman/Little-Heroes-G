// Playback checks for the shared Kokoro client (src/services/kokoroAudioClient.js) as used by
// bedtime stories (storyAudioService.js) and battle hype lines (battleHypeAudioService.js).
// The prepare/poll path is covered by verify_pi_voice_extras.mjs and verify_battle_hype_voice.mjs;
// this file pins the Audio playback behaviour each caller had before the client was shared.
import assert from 'node:assert/strict';
import fs from 'node:fs';

console.log('🧪 Running Kokoro audio client checks...\n');
let failures = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✅ ${name}`); } catch (err) { failures++; console.error(`  ❌ ${name}\n     ${err.stack || err.message}`); }
}

const words = [];
globalThis.window = globalThis.window || {};
const listeners = {};
globalThis.window.addEventListener = (name, fn) => { (listeners[name] = listeners[name] || []).push(fn); };
globalThis.window.dispatchEvent = (evt) => { (listeners[evt.type] || []).forEach((fn) => fn(evt)); return true; };
globalThis.window.addEventListener('bedtime-story-word', (e) => words.push([e.detail.index, e.detail.word]));

const audios = [];
const wavFetches = [];
const createdUrls = [];
const revokedUrls = [];
let playResult = () => Promise.resolve();
class FakeAudio {
  constructor(src) {
    this.src = src;
    this.paused = true;
    this.currentTime = 0;
    this.handlers = {};
    audios.push(this);
  }
  addEventListener(name, fn) { (this.handlers[name] = this.handlers[name] || []).push(fn); }
  fire(name) { (this.handlers[name] || []).forEach((fn) => fn()); }
  play() { this.paused = false; return playResult(); }
  pause() { this.paused = true; }
}
globalThis.Audio = FakeAudio;
globalThis.fetch = async (url, init) => {
  wavFetches.push({ url, headers: init?.headers || {} });
  return { ok: true, status: 200, blob: async () => new Blob([new Uint8Array([82, 73, 70, 70])], { type: 'audio/wav' }) };
};
let blobSeq = 0;
URL.createObjectURL = () => {
  const url = `blob:kokoro-test-${++blobSeq}`;
  createdUrls.push(url);
  return url;
};
URL.revokeObjectURL = (url) => { revokedUrls.push(url); };

const story = await import('../src/services/storyAudioService.js');
const hype = await import('../src/services/battleHypeAudioService.js');
const waitFor = async (predicate, timeoutMs = 1000) => {
  const deadline = Date.now() + timeoutMs;
  while (!predicate() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

const readyFetch = (id, extra = {}) => async (url, init) => {
  readyFetch.calls.push({ url, body: JSON.parse(init.body), headers: init.headers, hasSignal: Boolean(init.signal) });
  return { ok: true, headers: { get: () => 'application/json' }, json: async () => ({ status: 'ready', id, ...extra }) };
};
readyFetch.calls = [];

await test('requests keep the same route, headers, timeout signal and voice field', async () => {
  story._resetStoryAudio();
  hype._resetHypeAudio();
  readyFetch.calls.length = 0;
  await story.prepareStoryAudio('Once upon a time', { fetchImpl: readyFetch('a'.repeat(24)) });
  await hype.prepareHypeAudio('Boom!', { fetchImpl: readyFetch('b'.repeat(24)) });
  const [s, h] = readyFetch.calls;
  assert.ok(s.url.endsWith('/api/local/story-audio') && h.url.endsWith('/api/local/story-audio'));
  assert.deepEqual(s.body, { text: 'Once upon a time' }, 'bedtime stories never send a voice');
  assert.deepEqual(h.body, { text: 'Boom!', voice: hype.BATTLE_HYPE_VOICE });
  assert.equal(s.headers['Content-Type'], 'application/json');
  assert.ok(s.hasSignal && h.hasSignal, 'requests carry the 15 s timeout signal');
});

await test('story: plays the clip via authenticated fetch + object URL, follows the words, ends with onEnded and a cleared highlight', async () => {
  story._resetStoryAudio();
  audios.length = 0;
  wavFetches.length = 0;
  revokedUrls.length = 0;
  words.length = 0;
  const fetchImpl = readyFetch('c'.repeat(24), { words: [['Once', 0.1, 0.3], ['upon', 0.3, 0.6]], duration: 1 });
  await story.prepareStoryAudio('Once upon', { fetchImpl });
  let ended = 0;
  assert.equal(story.playStoryAudio('Once upon', { onEnded: () => ended++, rate: 0.94 }), true);
  await waitFor(() => audios.length >= 1);
  assert.equal(wavFetches.length, 1);
  assert.ok(wavFetches[0].url.endsWith(`/api/local/story-audio/${'c'.repeat(24)}.wav`));
  assert.ok(!wavFetches[0].url.includes('?'), 'never leaks credentials in query strings');
  const audio = audios[0];
  assert.ok(audio.src.startsWith('blob:kokoro-test-'), 'Audio receives object URL from authenticated fetch');
  assert.equal(audio.preservesPitch, true);
  assert.equal(audio.playbackRate, 1);
  audio.currentTime = 0.35;
  audio.fire('timeupdate');
  audio.fire('timeupdate');
  assert.deepEqual(words, [[1, 'upon']], 'each new word is announced once');
  audio.fire('ended');
  audio.fire('error');
  assert.equal(ended, 1, 'onEnded runs once');
  assert.equal(revokedUrls.at(-1), audio.src, 'object URL is revoked when playback finishes');
  assert.deepEqual(words.at(-1), [-1, '']);
  assert.equal(story.playStoryAudio('not ready yet'), false, 'falls back when the clip is not ready');
});

await test('story: stopping clears the highlight without calling onEnded', async () => {
  audios.length = 0;
  words.length = 0;
  let ended = 0;
  assert.equal(story.playStoryAudio('Once upon', { onEnded: () => ended++ }), true);
  await waitFor(() => audios.length >= 1);
  story.stopStoryAudio();
  assert.equal(audios[0].paused, true);
  audios[0].fire('ended');
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(ended, 0);
  assert.deepEqual(words, [[-1, '']]);
});

await test('hype: onStart after play starts, onEnded on end, error or a refused play', async () => {
  hype._resetHypeAudio();
  audios.length = 0;
  wavFetches.length = 0;
  await hype.prepareHypeAudio('Boom!', { fetchImpl: readyFetch('d'.repeat(24)) });
  const events = [];
  assert.equal(hype.playHypeAudio('Boom!', { onStart: () => events.push('start'), onEnded: () => events.push('end') }), true);
  await waitFor(() => audios.length >= 1 && events.includes('start'));
  assert.ok(wavFetches[0].url.endsWith(`/api/local/story-audio/${'d'.repeat(24)}.wav`));
  assert.ok(audios[0].src.startsWith('blob:kokoro-test-'));
  audios[0].fire('ended');
  assert.deepEqual(events, ['start', 'end']);

  playResult = () => Promise.reject(new Error('autoplay blocked'));
  events.length = 0;
  assert.equal(hype.playHypeAudio('Boom!', { onStart: () => events.push('start'), onEnded: () => events.push('end') }), true);
  await waitFor(() => events.includes('end'));
  assert.deepEqual(events, ['end'], 'a refused play ends the line so the PiP song is restored');
  playResult = () => Promise.resolve();

  events.length = 0;
  playResult = () => undefined; // older browsers: play() returns nothing
  assert.equal(hype.playHypeAudio('Boom!', { onStart: () => events.push('start') }), true);
  await waitFor(() => events.includes('start'));
  assert.deepEqual(events, ['start']);
  playResult = () => Promise.resolve();
  assert.equal(hype.playHypeAudio('Quiet line'), false);
});

await test('story and hype clients are separate: stopping one leaves the other playing', async () => {
  audios.length = 0;
  assert.equal(story.playStoryAudio('Once upon'), true);
  assert.equal(hype.playHypeAudio('Boom!'), true);
  await waitFor(() => audios.length >= 2);
  const [storyAudio, hypeAudio] = audios;
  hype.stopHypeAudio();
  assert.equal(hypeAudio.paused, true);
  assert.equal(storyAudio.paused, false);
  story.stopStoryAudio();
  assert.equal(storyAudio.paused, true);
});

await test('the shared client imports nothing that imports it back', () => {
  const src = fs.readFileSync(new URL('../src/services/kokoroAudioClient.js', import.meta.url), 'utf8');
  const imports = [...src.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ['./serverApi.js']);
  assert.ok(!src.includes('AudioContext'), 'plays through <audio>, no AudioContext per client');
});

await test('kokoroAudioClient: per-call voice override, constructor fallback, and composite (voice, text) cache isolation', async () => {
  const { createKokoroAudioClient } = await import('../src/services/kokoroAudioClient.js');
  const client = createKokoroAudioClient({ voice: 'am_adam', pollMs: 1, pollForMs: 500 });
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    const id = body.voice === 'bm_george' ? '1'.repeat(24) : '2'.repeat(24);
    return { ok: true, headers: { get: () => 'application/json' }, json: async () => ({ status: 'ready', id }) };
  };

  // Omitting voice falls back to constructor voice ('am_adam')
  await client.prepare('Hello hero', { fetchImpl });
  assert.deepEqual(calls[0], { text: 'Hello hero', voice: 'am_adam' });
  assert.equal(client.ready('Hello hero')?.id, '2'.repeat(24));
  assert.equal(client.ready('Hello hero', { voice: 'am_adam' })?.id, '2'.repeat(24));

  // Same text with a different per-call voice does not hit the 'am_adam' entry
  assert.equal(client.ready('Hello hero', { voice: 'bm_george' }), null);
  assert.equal(client.play('Hello hero', { voice: 'bm_george' }), false);

  // Preparing with 'bm_george' sends voice: 'bm_george' and stores an isolated entry
  await client.prepare('Hello hero', { voice: 'bm_george', fetchImpl });
  assert.deepEqual(calls[1], { text: 'Hello hero', voice: 'bm_george' });
  assert.equal(client.ready('Hello hero', { voice: 'bm_george' })?.id, '1'.repeat(24));
  assert.equal(client.ready('Hello hero')?.id, '2'.repeat(24));

  // Playback selects the exact (voice, text) audio clip
  audios.length = 0;
  wavFetches.length = 0;
  assert.equal(client.play('Hello hero', { voice: 'bm_george' }), true);
  await waitFor(() => audios.length >= 1);
  assert.ok(wavFetches[0].url.endsWith(`/api/local/story-audio/${'1'.repeat(24)}.wav`));
  assert.ok(audios[0].src.startsWith('blob:kokoro-test-'));
  assert.equal(client.play('Hello hero'), true);
  await waitFor(() => audios.length >= 2);
  assert.ok(wavFetches[1].url.endsWith(`/api/local/story-audio/${'2'.repeat(24)}.wav`));
  assert.ok(audios[1].src.startsWith('blob:kokoro-test-'));
  client.stop();
});

await test('storyAudioService: pet-to-Kokoro voice mapping uses only verified v1.0 voices and falls back to af_heart', () => {
  const ALLOWED_VOICES = new Set(['af_heart', 'af_bella', 'af_sky', 'af_sarah', 'am_adam', 'am_michael', 'bf_emma', 'bm_george']);
  const VOICE_RE = /^[a-z]{2}_[a-z]{1,20}$/;

  for (const [petKey, voiceId] of Object.entries(story.PET_KOKORO_VOICES)) {
    assert.ok(VOICE_RE.test(voiceId), `${petKey} -> ${voiceId} must match VOICE_RE`);
    assert.ok(ALLOWED_VOICES.has(voiceId), `${petKey} -> ${voiceId} must be a verified Kokoro v1.0 voice`);
  }
  for (let id = 1; id <= 24; id++) {
    const mapped = story.kokoroVoiceForPet(String(id));
    assert.ok(ALLOWED_VOICES.has(mapped), `pet id ${id} mapped to ${mapped}`);
  }
  assert.equal(story.kokoroVoiceForPet('13'), 'af_heart');
  assert.equal(story.kokoroVoiceForPet('luna'), 'af_heart');
  assert.equal(story.kokoroVoiceForPet('23'), 'bm_george');
  assert.equal(story.kokoroVoiceForPet('barnaby'), 'bm_george');
  assert.equal(story.kokoroVoiceForPet('unknown_pet_xyz'), 'af_heart');
  assert.equal(story.kokoroVoiceForPet(null), 'af_heart');
  assert.equal(story.kokoroVoiceForPet(''), 'af_heart');
});

await test('storyAudioService: prepare/ready/play/speakStoryChapter pass mapped voice and isolate by narrator pet', async () => {
  story._resetStoryAudio();
  audios.length = 0;
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    const id = body.voice === 'bm_george' ? 'e'.repeat(24) : 'f'.repeat(24);
    return { ok: true, headers: { get: () => 'application/json' }, json: async () => ({ status: 'ready', id, words: [], duration: 1 }) };
  };

  await story.prepareStoryAudio('Starlight chapter', { petId: 'barnaby', fetchImpl });
  assert.deepEqual(calls[0], { text: 'Starlight chapter', voice: 'bm_george' });
  assert.equal(story.readyStoryAudio('Starlight chapter', { petId: '23' })?.id, 'e'.repeat(24), 'numeric id 23 normalizes to barnaby');
  assert.equal(story.readyStoryAudio('Starlight chapter', { petId: 'luna' }), null, 'different narrator voice is isolated');
  assert.equal(story.playStoryAudio('Starlight chapter', { petId: 'luna' }), false, 'does not play cached audio from another voice');
  wavFetches.length = 0;
  assert.equal(story.playStoryAudio('Starlight chapter', { petId: 'barnaby' }), true);
  await waitFor(() => audios.length >= 1);
  assert.ok(wavFetches[0].url.endsWith(`/api/local/story-audio/${'e'.repeat(24)}.wav`));
  assert.ok(audios[0].src.startsWith('blob:kokoro-test-'));
  story.stopStoryAudio();

  // speakStoryChapter uses Kokoro when the exact narrator voice is cached
  assert.equal(story.speakStoryChapter('Starlight chapter', 'barnaby', null, { rate: 0.94 }), 'kokoro');
  story.stopStoryAudio();

  // speakStoryChapter falls back and triggers prepareStoryAudio with the new petId when only another voice is cached
  const origFetch = globalThis.fetch;
  const speakFetchCalls = [];
  globalThis.fetch = async (url, init) => {
    speakFetchCalls.push(JSON.parse(init.body));
    return { ok: true, headers: { get: () => 'application/json' }, json: async () => ({ status: 'ready', id: '9'.repeat(24), words: [], duration: 1 }) };
  };
  try {
    assert.equal(story.speakStoryChapter('Starlight chapter', 'luna', null, { rate: 0.94 }), 'voice');
    await waitFor(() => speakFetchCalls.length >= 1 && story.readyStoryAudio('Starlight chapter', { petId: 'luna' })?.id === '9'.repeat(24));
    assert.deepEqual(speakFetchCalls[0], { text: 'Starlight chapter', voice: 'af_heart' });
    assert.equal(story.readyStoryAudio('Starlight chapter', { petId: 'luna' })?.id, '9'.repeat(24));
  } finally {
    globalThis.fetch = origFetch;
  }
});

await test('bedtimeStoryService: generateAct pre-renders chapters with resolveBedtimeNarratorPetId(session.petId)', () => {
  const src = fs.readFileSync(new URL('../src/services/bedtimeStoryService.js', import.meta.url), 'utf8');
  assert.ok(
    src.includes('resolveBedtimeNarratorPetId(session?.petId)') && src.includes('prepareStoryAudio(generatedAct.text || generatedAct.chapterText || \'\', { petId: narratorPetId })'),
    'generateAct must resolve narrator petId and pass it to prepareStoryAudio'
  );
});

await test('stale cache eviction regression: HTTP 404 on .wav fetch evicts persisted entry from memory and storage so prewarm re-renders it', async () => {
  const { createKokoroAudioClient } = await import('../src/services/kokoroAudioClient.js');
  const backing = new Map();
  const storage = {
    getItem(k) { return backing.has(k) ? backing.get(k) : null; },
    setItem(k, v) { backing.set(k, String(v)); },
    removeItem(k) { backing.delete(k); }
  };
  const storageKey = 'test_kokoro_stale_404_v1';
  const staleId = 'a'.repeat(24);
  const freshId = 'b'.repeat(24);

  const client1 = createKokoroAudioClient({ voice: 'am_adam', pollMs: 1, pollForMs: 500, storageKey, storage });
  await client1.prepareBatch(['Nice hit!'], {
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ status: 'ready', items: [{ text: 'Nice hit!', status: 'ready', id: staleId }] })
    })
  });
  assert.equal(client1.ready('Nice hit!')?.id, staleId);
  assert.ok(backing.get(storageKey)?.includes(staleId), 'ready clip persisted in storage');

  // Reload into a fresh client instance from storage
  const client2 = createKokoroAudioClient({ voice: 'am_adam', pollMs: 1, pollForMs: 500, storageKey, storage });
  assert.equal(client2.ready('Nice hit!')?.id, staleId, 'reloaded client hydrated persisted entry');

  // Server pruned the WAV and returns 404 on playback
  let ended = 0;
  const started = client2.play('Nice hit!', {
    onEnded: () => { ended += 1; },
    fetchImpl: async () => ({ ok: false, status: 404 })
  });
  assert.equal(started, true);
  await waitFor(() => ended === 1);
  assert.equal(client2.ready('Nice hit!'), null, '404 evicted stale entry from in-memory cache');
  assert.ok(!String(backing.get(storageKey) || '').includes(staleId), '404 evicted stale entry from persistent storage');

  // Subsequent prewarm re-renders and caches the new ID
  let rerenderCalls = 0;
  await client2.prepareBatch(['Nice hit!'], {
    fetchImpl: async () => {
      rerenderCalls += 1;
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({ status: 'ready', items: [{ text: 'Nice hit!', status: 'ready', id: freshId }] })
      };
    }
  });
  assert.equal(rerenderCalls, 1, 'subsequent prewarm re-requested evicted line');
  assert.equal(client2.ready('Nice hit!')?.id, freshId);
  assert.ok(String(backing.get(storageKey) || '').includes(freshId), 'new ID persisted to storage');
});

await test('prepareBatch falls back cleanly to single-item prepare() on HTTP 404 and degrades cleanly when storage throws', async () => {
  const { createKokoroAudioClient } = await import('../src/services/kokoroAudioClient.js');
  const throwingStorage = {
    getItem() { throw new Error('SecurityError'); },
    setItem() { throw new Error('QuotaExceededError'); },
    removeItem() { throw new Error('SecurityError'); }
  };
  const client = createKokoroAudioClient({
    voice: 'am_adam',
    pollMs: 1,
    pollForMs: 500,
    storageKey: 'test_throwing_storage_v1',
    storage: throwingStorage
  });
  const seenUrls = [];
  const fetchImpl = async (url, init) => {
    seenUrls.push(String(url));
    if (String(url).includes('/batch')) {
      return { ok: false, status: 404, headers: { get: () => 'application/json' }, json: async () => ({ error: 'Not found' }) };
    }
    const body = JSON.parse(init.body);
    return {
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ status: 'ready', id: body.text === 'Pow!' ? '1'.repeat(24) : '2'.repeat(24) })
    };
  };
  const out = await client.prepareBatch(['Pow!', 'Boom!'], { fetchImpl });
  assert.equal(out.status, 'ready');
  assert.equal(seenUrls.filter((u) => u.includes('/batch')).length, 1);
  assert.equal(seenUrls.filter((u) => u.endsWith('/api/local/story-audio')).length, 2);
  assert.equal(client.ready('Pow!')?.id, '1'.repeat(24));
  assert.equal(client.ready('Boom!')?.id, '2'.repeat(24));
});

await test('a remembered clip that cannot be fetched hands over to onFail', async () => {
  const { createKokoroAudioClient } = await import('../src/services/kokoroAudioClient.js');
  const client = createKokoroAudioClient({ voice: 'am_adam' });
  await client.prepare('Pow!', {
    fetchImpl: async () => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ status: 'ready', id: '3'.repeat(24) }) })
  });
  const previousAudio = globalThis.Audio;
  globalThis.Audio = previousAudio || class {};
  try {
    let ended = 0;
    await new Promise((resolve) => {
      const played = client.play('Pow!', {
        onEnded: () => { ended += 1; },
        onFail: resolve,
        fetchImpl: async () => { throw new TypeError('offline'); }
      });
      assert.equal(played, true);
    });
    assert.equal(ended, 0);
  } finally {
    globalThis.Audio = previousAudio;
  }
});

if (failures) {
  console.error(`\n❌ ${failures} Kokoro audio client check(s) failed`);
  process.exit(1);
}
console.log('\n✅ Kokoro audio client checks passed');
