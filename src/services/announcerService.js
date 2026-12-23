/**
 * announcerService.js
 * Battle announcer: short, upbeat hype lines fired on key battle moments (hits,
 * streaks, mini-challenges, zone switches) plus a gentle "idle" encouragement
 * line when nothing else has fired in a while, so a slow or careful brusher
 * still gets cheered on. Each trigger has a large pool of lines, drawn with a
 * shuffle-bag rotation (every line plays once before any repeats, and a line
 * never repeats back-to-back across a reshuffle) so it stays fresh across a
 * battle instead of looping the same 4-5 lines.
 *
 * Lines play through the Kokoro natural voice (battleHypeAudioService.js, a
 * fixed pool pre-warmed through the same pipeline bedtime stories use, with a
 * separate, more energetic voice) when a clip is ready, and fall back to
 * window.speechSynthesis -- the project's sole other TTS mechanism -- when it
 * isn't. Either way, 'battle-hype-start'/'battle-hype-end' window events let
 * BattleView duck the YouTube PiP song while a line speaks.
 *
 * Deliberately separate from voiceService.js's longer companion-dialogue
 * pipeline: hype lines are short, frequent, and must never block on or
 * collide with a companion's narration.
 */
import { selectPreferredVoice } from './voiceService.js';
import { ignoreExpectedError } from './telemetryService.js';
import { playHypeAudio, prewarmHypeLines, readyHypeAudio } from './battleHypeAudioService.js';
import { Sound } from '../audio/sfx.js';

export const HYPE_LINES = {
  hit: [
    'Nice hit!', 'Boom!', 'Scrub power!', 'Take that!', 'Direct hit!', 'Pow!',
    'Cavity crusher!', 'Plaque smasher!', 'Bullseye!', 'Clean sweep!',
    'Right on target!', 'Tartar buster!', "That's the spot!", 'Germs are shaking!',
    'Smile power!', 'Big swing!', 'Whoa, nice one!', 'Keep that brush moving!',
    'Sparkle strike!', "You're on it!"
  ],
  streak: [
    'On fire!', "You're unstoppable!", 'Streak power!', 'Keep it going!',
    'Combo master!', 'Hot streak, hero!', "You're on a roll!",
    'Unstoppable scrubbing!', 'Streak champion!', 'Nothing can stop you!',
    'Legendary combo!', "You're crushing it!", 'Super streak!',
    'Brushing like a pro!', 'Keep that combo alive!', 'Streak of the century!',
    "You're glowing with power!", 'Riding the streak wave!', 'Unbeatable right now!'
  ],
  miniChallengeStart: [
    'Bonus time!', 'Go go go!', 'Challenge time!', 'Speed round!',
    'Bonus mission, go!', 'Quick, hero, go!', "Here's your shot!",
    'Extra coins up for grabs!', 'Time to shine!', 'Fast hands, go!',
    "Bonus round, let's go!", 'Power surge, go!', 'Show them your speed!',
    "This one's for bonus coins!"
  ],
  miniChallengeWin: [
    'Challenge won!', 'Bonus coins!', 'Crushed it!', 'Awesome work!',
    'Challenge champion!', "You nailed it!", 'Bonus secured!', 'Flawless round!',
    'Way to go, hero!', 'Mission complete!', 'Coins incoming!',
    'That was amazing!', 'Perfect timing!', "You're a natural!",
    'Challenge for the win!'
  ],
  zoneSwitch: [
    'Zone cleared!', 'New zone!', 'Next spot!', 'Keep scrubbing!',
    'Zone secured!', 'On to the next spot!', 'One zone down!',
    'Moving to new territory!', 'Fresh zone, fresh shine!', 'Next target locked!',
    'Zone complete, hero!', 'New area, new power!', 'Keep that momentum!',
    "Let's clean the next spot!"
  ],
  idle: [
    "You've got this, hero!", 'Keep brushing, champion!', 'I believe in you!',
    'Every scrub counts!', "You're doing great!", 'Stay strong, hero!',
    'Almost there, keep going!', "Your smile's getting brighter!",
    'Keep that brush moving!', "You're a brushing superstar!", "Don't stop now!",
    'Teeth are getting cleaner by the second!', "You're doing awesome!",
    'Little hero, big effort!', 'Proud of you for brushing!'
  ]
};

/** Every line across every trigger, for pre-warming the Kokoro cache once. */
export function getAllHypeLines() {
  return Object.values(HYPE_LINES).flat();
}

let announcerVoice = null;
let voiceLookupAttempted = false;
let lastHypeAt = 0;
// Dial back how often any line fires at all -- a fast brusher lands a 'hit'
// trigger several times a second, and before this cooldown was widened a
// short gap (2.2s) plus a low hit-every-N (6) meant lines queued up almost
// back-to-back for most of a battle. This keeps the large, varied line pools
// above for freshness while making each individual line land as occasional
// encouragement, not continuous narration.
const HYPE_GLOBAL_COOLDOWN_MS = 9000;
const SILENT_HYPE_DURATION_MS = 2800;
let silentHypeEndTimer = null;
let hitSinceLastHype = 0;
const HIT_HYPE_EVERY_N = 16;

// Idle encouragement: fires only after this much silence from ANY hype trigger.
const IDLE_MIN_GAP_MS = 20000;
const IDLE_MAX_GAP_MS = 30000;
let nextIdleAt = 0;

const bags = new Map(); // trigger -> shuffled lines left to play
const lastPlayed = new Map(); // trigger -> last line played

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function isSpeechSynthesisAvailable() {
  return typeof window !== 'undefined' && !!window.speechSynthesis && typeof window.SpeechSynthesisUtterance === 'function';
}

function getAnnouncerVoice() {
  if (!isSpeechSynthesisAvailable()) return null;
  if (announcerVoice || voiceLookupAttempted) return announcerVoice;
  voiceLookupAttempted = true;
  try {
    const voices = window.speechSynthesis.getVoices();
    if (voices && voices.length) {
      announcerVoice = selectPreferredVoice(voices, 'daniel');
    }
  } catch {
    announcerVoice = null;
  }
  return announcerVoice;
}

function ensureBag(trigger) {
  const pool = HYPE_LINES[trigger];
  if (!pool || !pool.length) return null;
  let bag = bags.get(trigger);
  if (!bag || !bag.length) {
    bag = shuffle(pool);
    const last = lastPlayed.get(trigger);
    if (bag.length > 1 && bag[bag.length - 1] === last) {
      const swapIdx = Math.floor(Math.random() * (bag.length - 1));
      [bag[swapIdx], bag[bag.length - 1]] = [bag[bag.length - 1], bag[swapIdx]];
    }
    bags.set(trigger, bag);
  }
  return bag;
}

/** Reads up to `perTrigger` upcoming lines from each trigger bag without popping them. */
export function peekUpcomingLines(perTrigger = 2) {
  const count = Math.max(0, Math.floor(perTrigger));
  if (count === 0) return [];
  const upcoming = [];
  for (const trigger of Object.keys(HYPE_LINES)) {
    const bag = ensureBag(trigger);
    if (!bag || !bag.length) continue;
    const take = Math.min(count, bag.length);
    for (let i = 0; i < take; i++) {
      upcoming.push(bag[bag.length - 1 - i]);
    }
  }
  return upcoming;
}

function peekNextUncachedLine(trigger) {
  const bag = ensureBag(trigger);
  if (!bag || !bag.length) return null;
  for (let i = bag.length - 1; i >= 0; i--) {
    if (!readyHypeAudio(bag[i])) return bag[i];
  }
  return null;
}

function pickLine(trigger) {
  const bag = ensureBag(trigger);
  if (!bag || !bag.length) return null;
  const line = bag.pop();
  lastPlayed.set(trigger, line);
  return line;
}

function dispatchHypeEvent(name, detail) {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  try {
    const EventCtor = window.CustomEvent || (typeof CustomEvent === 'function' ? CustomEvent : null);
    if (!EventCtor) return;
    window.dispatchEvent(new EventCtor(name, { detail }));
  } catch (e) {
    ignoreExpectedError('announcerService_dispatch_hype_event', e);
  }
}

function clearSilentHypeEndTimer() {
  if (silentHypeEndTimer) {
    clearTimeout(silentHypeEndTimer);
    silentHypeEndTimer = null;
  }
}

function emitSilentHypeCaption(line, muted) {
  clearSilentHypeEndTimer();
  dispatchHypeEvent('battle-hype-start', { line, muted });
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  silentHypeEndTimer = setTimeout(() => {
    silentHypeEndTimer = null;
    dispatchHypeEvent('battle-hype-end', { line, muted });
  }, SILENT_HYPE_DURATION_MS);
  if (typeof silentHypeEndTimer?.unref === 'function') {
    silentHypeEndTimer.unref();
  }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('sound-mute-changed', (event) => {
    if (event?.detail?.muted && isSpeechSynthesisAvailable()) {
      try {
        window.speechSynthesis.cancel();
      } catch (err) {
        ignoreExpectedError('speechSynthesis.cancel unavailable or threw on mute', err);
      }
    }
  });
}

function speakWithBrowserVoice(line) {
  try {
    const utterance = new window.SpeechSynthesisUtterance(line);
    const voice = getAnnouncerVoice();
    if (voice) utterance.voice = voice;
    utterance.rate = 1.15;
    utterance.pitch = 1.1;
    utterance.volume = 0.85;
    utterance.onstart = () => dispatchHypeEvent('battle-hype-start', { line, muted: false });
    utterance.onend = () => dispatchHypeEvent('battle-hype-end', { line, muted: false });
    utterance.onerror = () => dispatchHypeEvent('battle-hype-end', { line, muted: false });
    window.speechSynthesis.speak(utterance);
  } catch (e) {
    ignoreExpectedError('speechSynthesis unavailable or blocked; hype lines are optional', e);
  }
}

/**
 * Fire a short announcer hype line for a battle moment.
 * Respects global Sound.isMuted() for audio playback while always emitting
 * battle-hype-start/battle-hype-end events so live captions stay visible.
 */
export function speakHype(trigger, nowMs = Date.now()) {
  const muted = Boolean(Sound?.isMuted?.());
  const speechAvailable = isSpeechSynthesisAvailable();
  if (!muted && speechAvailable && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) return;

  if (nowMs - lastHypeAt < HYPE_GLOBAL_COOLDOWN_MS) return;

  if (trigger === 'hit') {
    hitSinceLastHype += 1;
    if (hitSinceLastHype < HIT_HYPE_EVERY_N) return;
    hitSinceLastHype = 0;
  }

  const line = pickLine(trigger);
  if (!line) return;

  lastHypeAt = nowMs;

  if (muted) {
    emitSilentHypeCaption(line, true);
    return;
  }

  clearSilentHypeEndTimer();
  const playedKokoro = playHypeAudio(line, {
    onStart: () => dispatchHypeEvent('battle-hype-start', { line, muted: false }),
    onEnded: () => dispatchHypeEvent('battle-hype-end', { line, muted: false }),
    // Offline or the clip is gone (remembered clips survive reloads): use the browser voice.
    onFail: () => {
      if (speechAvailable) speakWithBrowserVoice(line);
      else emitSilentHypeCaption(line, false);
    }
  });
  if (!playedKokoro) {
    if (speechAvailable) {
      speakWithBrowserVoice(line);
    } else {
      emitSilentHypeCaption(line, false);
    }
  }

  const nextLine = peekNextUncachedLine(trigger);
  if (nextLine) prewarmHypeLines([nextLine], { priority: true });
}

// Battle start queues up to this many not-yet-cached lines sampled in balanced
// round-robin order across all 6 triggers via peekUpcomingLines() so every
// trigger pool has Kokoro coverage from the first battle. When persistent
// client storage already holds >= BATTLE_START_PREWARM_CAP ready clips with
// balanced coverage across every trigger, battle start skips prewarming (0
// POST requests) and relies on lazy priority prewarming in speakHype().
const BATTLE_START_PREWARM_CAP = 40;

function getBalancedUpcomingLines() {
  const triggers = Object.keys(HYPE_LINES);
  const maxPoolLen = Math.max(...triggers.map((t) => HYPE_LINES[t].length));
  const flat = peekUpcomingLines(maxPoolLen);
  const perTriggerLists = [];
  let offset = 0;
  for (const trigger of triggers) {
    const bag = bags.get(trigger);
    const len = bag ? Math.min(maxPoolLen, bag.length) : 0;
    perTriggerLists.push(flat.slice(offset, offset + len));
    offset += len;
  }
  const balanced = [];
  for (let round = 0; round < maxPoolLen; round++) {
    for (const list of perTriggerLists) {
      if (round < list.length) balanced.push(list[round]);
    }
  }
  return balanced;
}

function hasWarmBattleStartCoverage() {
  const triggers = Object.keys(HYPE_LINES);
  const minPerTrigger = Math.floor(BATTLE_START_PREWARM_CAP / triggers.length);
  let totalReady = 0;
  for (const trigger of triggers) {
    let triggerReady = 0;
    for (const line of HYPE_LINES[trigger]) {
      if (readyHypeAudio(line)) triggerReady += 1;
    }
    if (triggerReady < minPerTrigger) return false;
    totalReady += triggerReady;
  }
  return totalReady >= BATTLE_START_PREWARM_CAP;
}

/** Call once per battle so idle encouragement can't fire the instant it starts. */
export function resetAnnouncerHitCounter(nowMs = Date.now()) {
  hitSinceLastHype = 0;
  nextIdleAt = nowMs + IDLE_MIN_GAP_MS + Math.random() * (IDLE_MAX_GAP_MS - IDLE_MIN_GAP_MS);
  if (!hasWarmBattleStartCoverage()) {
    prewarmHypeLines(getBalancedUpcomingLines(), { maxLines: BATTLE_START_PREWARM_CAP });
  }
}

/**
 * Called roughly once a second during the brush phase. Speaks an "idle" hype
 * line once at least IDLE_MIN_GAP_MS-IDLE_MAX_GAP_MS has passed since the last
 * hype line of any kind, then reschedules.
 */
export function maybeSpeakIdleEncouragement(nowMs = Date.now()) {
  if (nowMs < nextIdleAt) return;
  speakHype('idle', nowMs);
  nextIdleAt = nowMs + IDLE_MIN_GAP_MS + Math.random() * (IDLE_MAX_GAP_MS - IDLE_MIN_GAP_MS);
}

/** For tests. */
export function _pickLineForTest(trigger) {
  return pickLine(trigger);
}

/** For tests. */
export function _resetAnnouncerStateForTest() {
  clearSilentHypeEndTimer();
  bags.clear();
  lastPlayed.clear();
  lastHypeAt = 0;
  hitSinceLastHype = 0;
  nextIdleAt = 0;
}
