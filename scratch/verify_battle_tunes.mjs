// Each music item of the shop has a tune of its own, and the battle plays it round and round.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import './setup_mock_env.js';
import { BATTLE_TUNES, TUNE_LEAD } from '../src/data/battleTunes.js';
import { DIGITAL_REWARDS_CATALOG } from '../src/data/digitalRewardsCatalog.js';

const folder = new URL('../public/assets/music/', import.meta.url);
for (const item of DIGITAL_REWARDS_CATALOG.filter((i) => i.category === 'Music')) {
  assert.ok(BATTLE_TUNES[item.id] > 10, `${item.id} has a tune`);
}
assert.deepEqual(readdirSync(folder).sort(), Object.keys(BATTLE_TUNES).map((id) => `${id}.webm`).sort());
for (const id of Object.keys(BATTLE_TUNES)) assert.ok(existsSync(new URL(`${id}.webm`, folder)));

// A stand-in for the browser's sound that writes down what plays.
const played = [];
const part = () => new Proxy(function () {}, {
  get: (t, key) => (key === 'then' ? undefined : key === 'value' || key === 'currentTime' ? 0 : key === Symbol.toPrimitive ? () => 0 : part()),
  apply: () => part(),
  set: () => true
});
class FakeSound {
  state = 'running';
  currentTime = 0;
  destination = part();
  decodeAudioData = async () => ({ duration: 99 });
  createBufferSource() {
    const source = { connect() {}, disconnect() {}, start: (...at) => { source.at = at; played.push(source); }, stop: () => { source.isOver = true; } };
    return source;
  }
  resume = async () => {};
}
for (const kind of ['Gain', 'Oscillator', 'BiquadFilter', 'DynamicsCompressor', 'Analyser', 'StereoPanner']) FakeSound.prototype[`create${kind}`] = part;
globalThis.window.AudioContext = FakeSound;
globalThis.AudioContext = FakeSound;
let isThere = true;
const asked = [];
globalThis.fetch = async (url) => {
  asked.push(url);
  return { ok: isThere, arrayBuffer: async () => new ArrayBuffer(8) };
};
const { Sound } = await import('../src/audio/sfx.js');
const settle = () => new Promise((done) => setTimeout(done, 20));
let beats = 0;
const realInterval = globalThis.setInterval;
globalThis.setInterval = () => ++beats;

Sound.setMute(false);
Sound.setBattleMusicTrack('turbo_groove_track');
Sound.startBattleRhythm();
await settle();
assert.equal(played.length, 1);
assert.match(asked.at(-1), /music\/turbo_groove_track\.webm$/);
assert.equal(played[0].loop, true);
assert.equal(played[0].loopStart, TUNE_LEAD);
assert.equal(played[0].loopEnd, TUNE_LEAD + BATTLE_TUNES.turbo_groove_track);
assert.equal(beats, 0, 'no plain beat under the tune');
Sound.stopBattleRhythm();
assert.ok(played[0].isOver);

// Stopped before the file is there: it stays quiet.
Sound.setBattleMusicTrack('starlight_serenade_track');
Sound.startBattleRhythm();
Sound.stopBattleRhythm();
await settle();
assert.equal(played.length, 1);

// No connection: the plain beat plays.
isThere = false;
Sound.setBattleMusicTrack('toy3d_music_banjo_hop');
Sound.startBattleRhythm();
await settle();
assert.equal(played.length, 1);
assert.equal(beats, 1);
Sound.stopBattleRhythm();

// An unknown item means the plain beat too.
Sound.setBattleMusicTrack('toString');
Sound.startBattleRhythm();
assert.equal(beats, 2);
Sound.stopBattleRhythm();
globalThis.setInterval = realInterval;
console.log('✅ Every music item has its own tune, and the battle plays it');
