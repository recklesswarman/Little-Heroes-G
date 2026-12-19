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
const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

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
  await tick();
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
  await tick();
  story.stopStoryAudio();
  assert.equal(audios[0].paused, true);
  audios[0].fire('ended');
  await tick();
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
  await tick();
  assert.ok(wavFetches[0].url.endsWith(`/api/local/story-audio/${'d'.repeat(24)}.wav`));
  assert.ok(audios[0].src.startsWith('blob:kokoro-test-'));
  audios[0].fire('ended');
  assert.deepEqual(events, ['start', 'end']);

  playResult = () => Promise.reject(new Error('autoplay blocked'));
  events.length = 0;
  assert.equal(hype.playHypeAudio('Boom!', { onStart: () => events.push('start'), onEnded: () => events.push('end') }), true);
  await tick();
  assert.deepEqual(events, ['end'], 'a refused play ends the line so the PiP song is restored');
  playResult = () => Promise.resolve();

  events.length = 0;
  playResult = () => undefined; // older browsers: play() returns nothing
  assert.equal(hype.playHypeAudio('Boom!', { onStart: () => events.push('start') }), true);
  await tick();
  assert.deepEqual(events, ['start']);
  playResult = () => Promise.resolve();
  assert.equal(hype.playHypeAudio('Quiet line'), false);
});

await test('story and hype clients are separate: stopping one leaves the other playing', async () => {
  audios.length = 0;
  assert.equal(story.playStoryAudio('Once upon'), true);
  assert.equal(hype.playHypeAudio('Boom!'), true);
  await tick();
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

if (failures) {
  console.error(`\n❌ ${failures} Kokoro audio client check(s) failed`);
  process.exit(1);
}
console.log('\n✅ Kokoro audio client checks passed');
