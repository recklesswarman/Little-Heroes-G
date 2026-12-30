// The recorded coach voices for Dino Workout. Each move has its own small sound file, and
// coach.webm holds what every coach says. When a recording can't play (an old browser, or
// offline before the first visit), the device's own voice says the same words.
import { Sound } from '../audio/sfx.js';
import { DINO_WORKOUTS } from '../data/petsData.js';
import { COACH_CLIPS, COACH_LINES, MOVE_CLIPS } from '../data/workoutVoices.js';
import { resolvePublicAssetUrl } from '../utils/assetUrl.js';
import { reportError, ignoreExpectedError } from './telemetryService.js';
import { speakCompanion, stopRex } from './voiceService.js';

export { COACH_CLIPS, MOVE_CLIPS };

const FOLDER = 'assets/workout/';
const GAP = 0.12;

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
  return { text: COACH_LINES[line] || '', file: 'coach', clip: COACH_CLIPS[line] };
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
