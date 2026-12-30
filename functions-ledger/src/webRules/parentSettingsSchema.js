// One list of the Parent Panel's simple household settings (parentSettings
// keys that are a single switch, a button group or a set of tags).
//
// Each entry gives the setting's section in the Safety & Sliders tab, its
// label, its allowed values and its ONE default. The store reads through
// getParentSetting() (src/state/store.js), which falls back to `default`,
// and updateParentSettings() drops a value that isn't allowed. The tab draws
// these controls from here (SettingsTabPanel.renderSettingControl).
//
// Settings that aren't a simple control (the PIN, companion phrases,
// restricted topics, per-kid rows, reminders, the bedtime narrator) stay
// hand-built, but their keys are listed in OTHER_PARENT_SETTING_KEYS so one
// place names every key that parentSettings may hold.
import { REX_VOICE_PERSONAS } from './rexVoicePersonas.js';

// "Unlimited" Rex chat turns per day (same value as store.UNLIMITED_COMPANION_TURNS).
const UNLIMITED_TURNS = 999;

export const SETTINGS_SECTIONS = Object.freeze([
  { id: 'security', label: 'Security', icon: 'lock' },
  { id: 'kids', label: 'Kids', icon: 'child_care' },
  { id: 'rex', label: 'Rex', icon: 'smart_toy' },
  { id: 'routines', label: 'Routines', icon: 'routine' },
  { id: 'maintenance', label: 'Maintenance', icon: 'build' }
]);

export const DEFAULT_SETTINGS_SECTION = 'security';

/**
 * type: 'toggle' (boolean), 'choice' (one of options), 'multi' (a subset of options).
 * ui: how the control is drawn and found by its listener. className and
 * dataAttr are the existing ones, so older tests and styles still match.
 */
export const PARENT_SETTINGS_SCHEMA = Object.freeze([
  {
    key: 'biometricsEnabled', section: 'security', type: 'toggle', default: false,
    label: 'Fingerprint unlock'
  },
  {
    key: 'companionEnabled', section: 'rex', type: 'toggle', default: true, rexRule: true,
    label: '🦖 Rex Chat',
    hint: "When off, Rex rests and won't chat with any kid until you turn him back on.",
    ui: { id: 'admin-companion-enabled-toggle', on: '✓ On', off: 'Off' }
  },
  {
    key: 'rexAutoWake', section: 'rex', type: 'toggle', default: true,
    label: 'Auto-Wake Rex in Easy Mode',
    hint: "Turns on Rex's microphone and live voice when a toddler starts a Quest Map mini-game.",
    ui: { id: 'admin-rex-autolisten-toggle', on: '✓ Enabled', off: 'Disabled' }
  },
  {
    key: 'rexVoice', section: 'rex', type: 'choice', default: 'Puck',
    label: "Rex's voice",
    options: REX_VOICE_PERSONAS.map((p) => ({ value: p.id, label: p.label, desc: p.desc }))
  },
  {
    key: 'bedtimeHour', section: 'rex', type: 'choice', default: 20, rexRule: true,
    label: '🌙 Rex Bedtime Hour',
    hint: 'After this hour, Rex rests in his cave until morning.',
    options: [
      { value: 19, label: '7 PM' },
      { value: 20, label: '8 PM (Default)' },
      { value: 21, label: '9 PM' },
      { value: 22, label: '10 PM' }
    ],
    ui: { className: 'companion-bedtime-btn', dataAttr: 'data-companion-bedtime', columns: 4, tone: 'secondary' }
  },
  {
    key: 'tone', section: 'rex', type: 'choice', default: 'energetic', rexRule: true,
    label: '🎭 Companion Tone & Personality',
    options: [
      { value: 'energetic', label: '⚡ Energetic', desc: 'Bouncy & Adventurous' },
      { value: 'gentle', label: '🌸 Gentle', desc: 'Soothing & Loving' },
      { value: 'focused', label: '🎯 Focused', desc: 'Study & Habit Helper' }
    ],
    ui: { className: 'companion-tone-btn', dataAttr: 'data-companion-tone', columns: 3, tone: 'primary' }
  },
  {
    key: 'maxDailyTurns', section: 'rex', type: 'choice', default: 30, rexRule: true,
    // The buttons offer four limits, but any whole number from 1 to 999 stays valid (older saves, tests).
    range: { min: 1, max: UNLIMITED_TURNS },
    label: '⏳ Daily Chat Turn Limit',
    options: [
      { value: 10, label: '10 Turns' },
      { value: 20, label: '20 Turns' },
      { value: 30, label: '30 Turns' },
      { value: UNLIMITED_TURNS, label: 'Unlimited' }
    ],
    ui: { className: 'companion-turns-btn', dataAttr: 'data-companion-turns', columns: 4, tone: 'secondary' }
  },
  {
    key: 'focusAreas', section: 'rex', type: 'multi', default: ['brushing_teeth', 'cleaning_toys'], rexRule: true,
    label: '🌟 Priority Habit Focus Areas',
    options: [
      { value: 'brushing_teeth', label: '🪥 Brushing Teeth' },
      { value: 'cleaning_toys', label: '🧸 Cleaning Toys' },
      { value: 'healthy_meals', label: '🥦 Healthy Veggies' },
      { value: 'drinking_water', label: '💧 Drinking Water' },
      { value: 'reading_homework', label: '📚 Reading & Stories' },
      { value: 'bedtime_rest', label: '😴 Bedtime Routine' }
    ],
    ui: { className: 'companion-focus-tag-btn', dataAttr: 'data-focus-area', columns: 3 }
  },
  {
    key: 'arBattleDuration', section: 'routines', type: 'choice', default: 120,
    label: 'Toothbrush Battle Length',
    hint: 'The default for every boss. A boss you craft in the Studio keeps the length you picked for it.',
    options: [
      { value: 60, label: '1 Minute' },
      { value: 120, label: '2 Minutes (Recommended)' },
      { value: 180, label: '3 Minutes' }
    ],
    ui: { className: 'ar-duration-btn', dataAttr: 'data-duration', columns: 3, tone: 'primary' }
  },
  {
    key: 'motionSensitivity', section: 'routines', type: 'choice', default: 'medium',
    label: 'Camera Brushing Sensitivity',
    hint: "How much movement the camera needs to count brushing. Try High if brushing isn't being noticed.",
    options: [
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium (Default)' },
      { value: 'high', label: 'High' }
    ],
    ui: { className: 'motion-sensitivity-btn', dataAttr: 'data-motion-sensitivity', columns: 3, tone: 'primary' }
  },
  {
    key: 'timerMode', section: 'routines', type: 'choice', default: 'standard',
    label: 'Auto-Timers & Countdowns',
    hint: 'Choose how long reward popups, bedtime auto-advance, and confirmation prompts wait. Extended gives 10× more time; Off disables auto-timers.',
    options: [
      { value: 'standard', label: 'Standard', desc: 'Default pace' },
      { value: 'extended', label: 'Extended (10×)', desc: '10× more time' },
      { value: 'off', label: 'Off', desc: 'No auto-timers' }
    ],
    ui: { className: 'timer-mode-btn', dataAttr: 'data-timer-mode', columns: 3, tone: 'primary' }
  },
  {
    key: 'battleVideoEnabled', section: 'routines', type: 'toggle', default: true,
    label: 'Brushing Song Video (YouTube)',
    hint: 'Shows a brushing song video before and during battle. YouTube may show ads; turn this off to play only the equipped battle track.',
    ui: { id: 'admin-battle-video-enabled-toggle', on: '✓ On', off: 'Off' }
  },
  {
    // The Android app only: its song in the corner, after the villain has opened the battle.
    key: 'battleSmallSongVideo', section: 'routines', type: 'toggle', default: false,
    label: 'Small song video',
    hint: 'The video stays in the corner, and the villain opens the battle.',
    ui: { id: 'admin-battle-small-video-toggle', on: '✓ On', off: 'Off' }
  },
  {
    key: 'battleVideoIntroDelaySec', section: 'routines', type: 'choice', default: 15,
    range: { min: 0, max: 30 },
    label: 'Song Intro Delay',
    hint: 'How long the brushing song plays before the battle timer starts. Choose 0s to start right away.',
    options: [
      { value: 0, label: '0s' },
      { value: 5, label: '5s' },
      { value: 10, label: '10s' },
      { value: 15, label: '15s (Default)' }
    ],
    ui: { className: 'battle-video-delay-btn', dataAttr: 'data-battle-video-delay', columns: 4, tone: 'primary' }
  }
]);

// parentSettings keys that are hand-built (not a simple control above).
export const OTHER_PARENT_SETTING_KEYS = Object.freeze([
  'pin', 'pinLockEnabled', 'toothbrushBattlePoints', 'toothbrushBattleTokens',
  'storyControls', 'storySafetyLog', 'storySafetyLogClearedAt', 'companionPhrases', 'restrictedTopics',
  'hygieneReminderDates', 'battleVideos', 'bedtimeNarratorPetId', 'bedtimeNarratorPetIdByHero', 'fieldStamps'
]);

const BY_KEY = new Map(PARENT_SETTINGS_SCHEMA.map((e) => [e.key, e]));

export function getSettingSchema(key) {
  return BY_KEY.get(key) || null;
}

export function settingsInSection(section) {
  return PARENT_SETTINGS_SCHEMA.filter((e) => e.section === section);
}

const clone = (v) => (Array.isArray(v) ? [...v] : v);

/** True when `value` is allowed for the schema entry. */
export function isValidSettingValue(entry, value) {
  if (!entry) return true;
  if (entry.type === 'toggle') return typeof value === 'boolean';
  const allowed = (entry.options || []).map((o) => o.value);
  if (entry.type === 'choice') {
    if (allowed.includes(value)) return true;
    return !!entry.range && Number.isInteger(value) && value >= entry.range.min && value <= entry.range.max;
  }
  if (entry.type === 'multi') return Array.isArray(value) && value.every((v) => allowed.includes(v));
  return true;
}

/** The stored value when it is allowed, else the schema default. */
export function resolveSettingValue(key, parentSettings) {
  const entry = BY_KEY.get(key);
  const value = parentSettings ? parentSettings[key] : undefined;
  if (!entry) return value;
  // Older data stored on/off switches as "anything but false is on".
  if (entry.type === 'toggle' && value !== undefined && typeof value !== 'boolean') return value !== false;
  // A tag list keeps the tags that still exist rather than resetting to the default.
  if (entry.type === 'multi' && Array.isArray(value)) {
    const allowed = new Set((entry.options || []).map((o) => o.value));
    return value.filter((v) => allowed.has(v));
  }
  return isValidSettingValue(entry, value) ? clone(value) : clone(entry.default);
}

/**
 * Splits a patch into allowed values and the keys that were dropped.
 * Keys that aren't in the schema pass through untouched.
 */
export function validateSettingsPatch(patch = {}) {
  const clean = {};
  const rejected = [];
  for (const [key, value] of Object.entries(patch || {})) {
    const entry = BY_KEY.get(key);
    if (entry && !isValidSettingValue(entry, value)) {
      rejected.push(key);
      continue;
    }
    clean[key] = value;
  }
  return { clean, rejected };
}

/** A button's data-* text back to the option's own value (numbers stay numbers). */
export function parseOptionValue(entry, raw) {
  const match = (entry?.options || []).find((o) => String(o.value) === String(raw));
  return match ? match.value : undefined;
}
