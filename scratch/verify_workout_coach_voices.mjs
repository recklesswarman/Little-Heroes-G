// Dino Workout's recorded coaches: every line exists, none talks over the next, and the
// device's own voice says the same words when a recording can't play.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { DINO_WORKOUTS } from '../src/data/petsData.js';
import { Sound } from '../src/audio/sfx.js';
import { DURATION_TIERS, scaleCadenceTimestamp } from '../src/views/DinoWorkoutView.js';
import { COACH_CLIPS, MOVE_CLIPS, coachSay, hushCoach, isCoachTalking, prepareCoach } from '../src/services/workoutCoach.js';

const inOrder = (clips) => clips.reduce((end, [start, length]) => {
  assert.ok(start >= end && length > 0.3, `a line starts at ${start}, before the one ending at ${end}`);
  return start + length;
}, 0);
assert.equal(MOVE_CLIPS.length, DINO_WORKOUTS.length);
MOVE_CLIPS.forEach((clips, i) => {
  assert.equal(clips.length, 8);
  inOrder(clips);
  assert.ok(existsSync(`public/assets/workout/move-${i}.webm`));
});
inOrder(Object.values(COACH_CLIPS));
assert.ok(existsSync('public/assets/workout/coach.webm'));

// Each cue ends before the next one starts, in all three lengths.
for (const { duration } of Object.values(DURATION_TIERS)) {
  DINO_WORKOUTS.forEach((workout, move) => {
    const said = new Map(); // second -> nth cue; the later cue wins a shared second, as in the view
    workout.cadenceTimeline.forEach((cue, i) => said.set(scaleCadenceTimestamp(cue.at, duration), i + 1));
    assert.ok(said.has(10) && said.has(3));
    const seconds = [...said.keys()].sort((a, b) => b - a);
    seconds.slice(0, -1).forEach((second, i) => {
      const length = MOVE_CLIPS[move][said.get(second)][1];
      assert.ok(length <= second - seconds[i + 1], `${workout.name}, ${duration}s: the cue at ${second} runs into the next`);
    });
    const [cheer, next] = [MOVE_CLIPS[move][7][1], COACH_CLIPS[`n${move + 1}`]?.[1] ?? 0];
    assert.ok(cheer + COACH_CLIPS.water[1] + next < 10, 'the water break is long enough for what is said in it');
  });
}

// A browser that can play the recordings.
const started = [];
let running = true;
const ctx = {
  currentTime: 0,
  get state() { return running ? 'running' : 'suspended'; },
  destination: {},
  decodeAudioData: async (data) => ({ from: data }),
  createBufferSource: () => ({ connect() {}, stop() {}, start(at, from, length) { started.push([this.buffer.from, from, length]); } })
};
Sound.getAudioContext = () => ctx;
Sound.getVoiceGainNode = () => null;
Sound.setBattleSpeechDucking = () => {};
const fetched = [];
globalThis.fetch = async (url) => {
  const name = /([\w-]+)\.webm/.exec(url)[1];
  fetched.push(name);
  return { ok: true, arrayBuffer: async () => name };
};
const spoken = [];
window.speechSynthesis = { speak: (u) => spoken.push(u.text), cancel() {}, getVoices: () => [{ name: 'Daniel', lang: 'en-GB' }], speaking: false, resume() {}, pause() {}, addEventListener() {} };
globalThis.speechSynthesis = window.speechSynthesis;
window.SpeechSynthesisUtterance = globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

const [run, walks] = DINO_WORKOUTS;
assert.equal(coachSay(run, 'intro'), 0, 'not loaded yet: the device says it');
await settle();
assert.ok(spoken.join(' ').includes('Coach Raptor here'), `the same words: ${spoken}`);

prepareCoach(run.id);
await settle();
assert.deepEqual(fetched, ['coach', 'move-0', 'move-1'], 'only this move and the next');
assert.ok(coachSay(run, 'intro') > MOVE_CLIPS[0][0][1]);
assert.equal(isCoachTalking(), true);
coachSay(run, 'cheer', 'water', 'next');
assert.deepEqual(started, [
  ['move-0', ...MOVE_CLIPS[0][0]],
  ['move-0', ...MOVE_CLIPS[0][7]], ['coach', ...COACH_CLIPS.water], ['coach', ...COACH_CLIPS.n1]
]);
hushCoach();
assert.equal(isCoachTalking(), false);
started.length = 0;
for (const line of [60, 50, 40, 30, 20, 10, 3, 'f2', 'c1', 'go', 'pause', 'back', 'pay', 'trophy']) assert.ok(coachSay(walks, line) > 0, `${line} plays`);
assert.deepEqual(started[3], ['move-1', ...MOVE_CLIPS[1][4]], 'halfway');

running = false;
spoken.length = 0;
hushCoach();
assert.equal(coachSay(walks, 'c2'), 0);
await settle();
assert.deepEqual(spoken, [], "the device's voice doesn't count down");

hushCoach();
console.log('✅ Dino Workout coach voices: every line plays, in time.');
process.exit(0);
