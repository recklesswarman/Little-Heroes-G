// Families asked for no bells or chimes in the Toothbrush Battle. The battle's
// code must not call the app's shared chimes, and its own cues must stay low:
// no steady tone above 600 Hz.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const BATTLE_FILES = ['src/views/BattleView.js', 'src/battle/battleEngine.js', 'src/battle/battleHud.js', 'src/services/battleMediaController.js', 'src/state/workflows/battleWorkflow.js'];
const CHIMES = /Sound\??\.(sparkle|fanfare|taskCompleteFanfare|levelUp|picnicChime|coin|sampleCoin|musicalChime|confirm|correctAnswer)\b/g;
for (const file of BATTLE_FILES) {
  const found = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').match(CHIMES);
  assert.equal(found, null, `${file} plays a chime: ${found}`);
}

const pitches = [];
const param = (log) => ({
  value: 0,
  setValueAtTime(v) { if (log) pitches.push(v); },
  exponentialRampToValueAtTime(v) { if (log) pitches.push(v); },
  linearRampToValueAtTime(v) { if (log) pitches.push(v); },
  setTargetAtTime() {}, cancelScheduledValues() {}
});
const node = (extra = {}) => ({ connect() {}, disconnect() {}, start() {}, stop() {}, gain: param(false), ...extra });
class FakeAudioContext {
  constructor() { this.currentTime = 0; this.state = 'running'; this.destination = node(); this.sampleRate = 48000; }
  resume() { return Promise.resolve(); }
  createGain() { return node(); }
  createOscillator() { return node({ frequency: param(true), detune: param(false) }); }
  createBiquadFilter() { return node({ frequency: param(false), Q: param(false) }); }
  createDynamicsCompressor() { return node({ threshold: param(false), knee: param(false), ratio: param(false), attack: param(false), release: param(false) }); }
}
window.AudioContext = FakeAudioContext;
globalThis.AudioContext = FakeAudioContext;
const { Sound } = await import('../src/audio/sfx.js');
Sound.setMute(false);
for (const cue of ['battleCheer', 'zoneChime', 'streakTick', 'miniChallengeStart', 'miniChallengeComplete', 'shieldDeflect', 'bossLunge', 'bossSplat', 'hit']) {
  pitches.length = 0;
  Sound[cue]();
  assert.ok(pitches.length > 0, `${cue} plays something`);
  assert.ok(Math.max(...pitches) <= 600, `${cue} goes up to ${Math.max(...pitches)} Hz`);
}
console.log('✅ The Toothbrush Battle plays no bells or chimes.');
process.exit(0);
