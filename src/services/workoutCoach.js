// The recorded coach voices for Dino Workout. Each move has its own small sound file, and
// coach.webm holds what every coach says. When a recording can't play (an old browser, or
// offline before the first visit), the device's own voice says the same words.
import { Sound } from '../audio/sfx.js';
import { DINO_WORKOUTS } from '../data/petsData.js';
import { resolvePublicAssetUrl } from '../utils/assetUrl.js';
import { reportError, ignoreExpectedError } from './telemetryService.js';
import { speakCompanion, stopRex } from './voiceService.js';

const FOLDER = 'assets/workout/';
const GAP = 0.12;

// Where each line starts in its file and how long it is, in seconds. Per move: the intro,
// three cues, halfway, one more cue, ten seconds left, and the cheer at the end.
export const MOVE_CLIPS = [
  [[0.08, 3.559], [3.739, 1.973], [5.812, 2.054], [7.966, 1.96], [10.026, 2.361], [12.487, 2.093], [14.68, 1.719], [16.499, 1.364]],
  [[0.08, 4.29], [4.47, 3.508], [8.078, 2.645], [10.823, 2.236], [13.159, 2.397], [15.656, 2.682], [18.438, 2.529], [21.067, 1.743]],
  [[0.08, 3.826], [4.006, 1.887], [5.993, 1.859], [7.952, 2.603], [10.655, 2.224], [12.979, 2.466], [15.545, 2.465], [18.11, 1.885]],
  [[0.08, 4.586], [4.766, 2.179], [7.045, 2.757], [9.902, 1.578], [11.58, 2.099], [13.779, 1.983], [15.862, 2.178], [18.14, 1.223]],
  [[0.08, 3.918], [4.098, 1.607], [5.805, 1.715], [7.62, 1.665], [9.385, 1.792], [11.277, 1.866], [13.243, 1.87], [15.213, 1.488]],
  [[0.08, 4.711], [4.891, 1.927], [6.918, 2.732], [9.75, 2.374], [12.224, 2.59], [14.914, 2.043], [17.057, 2.676], [19.833, 2.275]],
  [[0.08, 4.761], [4.941, 2.834], [7.875, 2.964], [10.939, 2.921], [13.96, 3.862], [17.922, 2.792], [20.814, 2.766], [23.68, 2.085]],
  [[0.08, 6.062], [6.242, 2.428], [8.77, 2.922], [11.792, 3.305], [15.197, 3.062], [18.359, 2.733], [21.192, 3.497], [24.789, 2.732]]
];
export const COACH_CLIPS = {
  c3: [0.08, 0.505],
  c2: [0.685, 0.464],
  c1: [1.249, 0.414],
  go: [1.763, 0.461],
  f3: [2.324, 0.505],
  f2: [2.929, 0.464],
  f1: [3.493, 0.414],
  water: [4.007, 2.876],
  pause: [6.983, 2.537],
  back: [9.62, 1.331],
  pay: [11.051, 1.908],
  trophy: [13.059, 2.884],
  n1: [16.043, 2.557],
  n2: [18.7, 2.616],
  n3: [21.416, 2.065],
  n4: [23.581, 2.76],
  n5: [26.441, 2.732],
  n6: [29.273, 2.224],
  n7: [31.597, 2.485]
};
const LINES = {
  water: "Water break! Take a sip, and shake out your arms and legs.",
  pause: "Let's take a little rest. Tap play when you are ready.",
  back: "Welcome back! Let's go!",
  pay: "You did it! You earned coins for that one!",
  trophy: "All eight moves done! You are a true dinosaur hero!"
};
const CUE_AT = [60, 50, 40, 30, 20, 10];

const files = new Map(); // file name -> { buffer, failed }
let playing = [];
let busyUntil = 0;
let quietTimer = null;

function load(name) {
  const known = files.get(name);
  if (known && !known.failed) return;
  const ctx = Sound.getAudioContext?.();
  if (!ctx?.decodeAudioData || typeof fetch !== 'function') return;
  const file = { buffer: null, failed: false };
  files.set(name, file);
  fetch(resolvePublicAssetUrl(`${FOLDER}${name}.webm`))
    .then((res) => {
      if (!res.ok) throw new Error(`sound ${res.status}`);
      return res.arrayBuffer();
    })
    .then((data) => ctx.decodeAudioData(data))
    .then((buffer) => { file.buffer = buffer; })
    .catch((err) => {
      file.failed = true; // tried again at the next move
      reportError(err, { service: 'workoutCoach', op: 'loadVoice', severity: 'warning' });
    });
}

/** Gets the voices for one move ready, and drops those of moves already done to save memory. */
export function prepareCoach(workoutId) {
  const move = DINO_WORKOUTS.findIndex((w) => w.id === workoutId);
  if (move < 0) return;
  const keep = ['coach', `move-${move}`, `move-${move + 1}`];
  for (const name of [...files.keys()]) if (!keep.includes(name)) files.delete(name);
  load(keep[0]);
  load(keep[1]);
  if (DINO_WORKOUTS[move + 1]) load(keep[2]);
}

/** 'intro' | 'cheer' | a cue's `at` belong to the move; the rest any coach can say. */
function findLine(workout, line) {
  const move = DINO_WORKOUTS.indexOf(workout);
  const nth = line === 'intro' ? 0 : line === 'cheer' ? 7 : CUE_AT.indexOf(line) + 1;
  if (nth > 0 || line === 'intro') {
    const text = line === 'intro' ? workout.audioCues.intro
      : line === 'cheer' ? workout.audioCues.finalCheer
        : workout.cadenceTimeline.find((c) => c.at === line)?.cue;
    return { text, file: `move-${move}`, clip: MOVE_CLIPS[move]?.[nth] };
  }
  if (line === 'next') {
    const next = DINO_WORKOUTS[move + 1];
    return { text: next ? `Next up, ${next.name}!` : '', file: 'coach', clip: COACH_CLIPS[`n${move + 1}`] };
  }
  if (line === 3) return { text: 'Three! Two! One!', file: 'coach', clip: COACH_CLIPS.f3 };
  return { text: LINES[line] || '', file: 'coach', clip: COACH_CLIPS[line] };
}

/**
 * Says one or more lines in a row, in place of anything still being said. Returns how many
 * seconds that takes with the recordings, or 0 when the device's own voice says them.
 */
export function coachSay(workout, ...lines) {
  const found = lines.map((line) => findLine(workout, line));
  const ctx = Sound.getAudioContext?.();
  const recorded = ctx?.state === 'running'
    && found.every(({ file, clip }) => clip && files.get(file)?.buffer);
  if (!recorded) {
    const text = found.map((line) => line.text).filter(Boolean).join(' ');
    if (!text) return 0; // counting down is too quick for the device's voice
    hushCoach();
    speakCompanion(text, workout.coachId);
    return 0;
  }
  hushCoach();
  const out = Sound.getVoiceGainNode?.(ctx) || ctx.destination;
  let at = ctx.currentTime;
  for (const { file, clip: [start, length] } of found) {
    const node = ctx.createBufferSource();
    node.buffer = files.get(file).buffer;
    node.connect(out);
    node.start(at, start, length);
    playing.push(node);
    at += length + GAP;
  }
  const seconds = at - ctx.currentTime;
  busyUntil = Date.now() + seconds * 1000;
  Sound.setBattleSpeechDucking?.(true);
  quietTimer = setTimeout(() => Sound.setBattleSpeechDucking?.(false), seconds * 1000);
  return seconds;
}

export function isCoachTalking() {
  return Date.now() < busyUntil;
}

export function hushCoach() {
  for (const node of playing) {
    try { node.stop(); } catch (err) { ignoreExpectedError('coach voice already ended', err); }
  }
  if (quietTimer) {
    clearTimeout(quietTimer);
    Sound.setBattleSpeechDucking?.(false);
  }
  playing = [];
  quietTimer = null;
  busyUntil = 0;
  stopRex();
}
