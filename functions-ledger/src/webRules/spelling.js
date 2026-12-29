/**
 * shared/spelling.js
 *
 * Spelling Words: the rules for a kid's word lists, for the website and the ledger Function
 * (copied there by scripts/sync-ledger-core.mjs). No Firebase imports.
 *
 * On a kid's profile, households/{code}/heroes/{heroId}:
 *   spelling       the parent's part: { settings, week, past }. Only saveSpelling writes it.
 *                  A week has { id, startedAt, addedAt?, words }: `addedAt` is when words last came in.
 *   spellingKnown  { [wordId]: record }, how well the kid knows a word. The kid's device writes it,
 *                  in the shape of a skill record (src/services/adaptiveMasteryEngine.js).
 *   spellingTests  { [testId]: { at, weekId, answers: [{ id, text, wrote }] } }, by the kid's device too.
 *
 * Every device in the household can write a profile, so nothing here trusts what is saved.
 */

export const SPELLING_FIELDS = Object.freeze(['spelling', 'spellingKnown', 'spellingTests']);

export const MAX_WORD_LENGTH = 24;
export const MAX_HINT_LENGTH = 80;
export const MAX_WEEK_WORDS = 20;
export const MAX_PAST_WEEKS = 40;
export const MAX_TESTS = 20;
/** Words from this long before the reminder are for the new week, older ones were for the week that ends. */
const FRESH_MS = 3 * 86_400_000;
export const ROUND_WORDS = Object.freeze({ min: 3, max: 10, default: 5 });

/** What a parent can switch on and off, and how each starts. */
export const SPELLING_GAMES = Object.freeze({
  hear: true,
  missing: true,
  mix: true,
  cover: true,
  // Shows wrong spellings. The owner has not decided yet how it starts: change it here.
  pick: false,
  test: true
});
const SWITCHES = Object.freeze({ on: true, pastWeeks: true, newWordsReminder: true });

/** A change that can't be made. `code` is one of the ledger's error codes. */
export class SpellingError extends Error {
  constructor(message, code = 'invalid-argument') {
    super(message);
    this.name = 'SpellingError';
    this.code = code;
  }
}

const isMap = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const mapOf = (value) => (isMap(value) ? value : {});
const listOf = (value) => (Array.isArray(value) ? value : []);
const own = (map, key) => (Object.hasOwn(map, key) ? map[key] : undefined);
const lettersIn = (text) => Array.from(text).length;
const timeOf = (value) => (Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0);

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const isId = (value) => typeof value === 'string' && ID.test(value) && value !== '__proto__';
const WORD = /^[\p{L}\p{M}]+(?:['-][\p{L}\p{M}]+)*$/u;

/** One word as it is saved, or null when it can't be a spelling word. */
export function cleanSpellingWord(raw) {
  if (typeof raw !== 'string' || raw.length > 200) return null;
  const word = raw.normalize('NFC').replace(/[\u2018\u2019\u02bc]/g, "'").replace(/[\u2010\u2011]/g, '-').trim();
  return WORD.test(word) && lettersIn(word) <= MAX_WORD_LENGTH ? word : null;
}

/** Words that differ only in upper and lower case are the same word. */
export const spellingKey = (word) => String(word).normalize('NFC').toLowerCase();

/** A short hint as plain text, '' for none, or null when it can't be one. */
export function cleanSpellingHint(raw) {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string' || raw.length > 1000) return null;
  const hint = raw.normalize('NFC').replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
  return lettersIn(hint) <= MAX_HINT_LENGTH && !/[<>]/.test(hint) ? hint : null;
}

/** What a parent typed or pasted: the words in it once each, and the pieces that can't be used. */
export function parseSpellingWords(text) {
  const words = [];
  const refused = [];
  const seen = new Set();
  for (const piece of String(text ?? '').split(/[\n\r,;\t]+/)) {
    // "1. garden", "2) bridge" and "- planet" come from pasted lists.
    const raw = piece.trim().replace(/^(?:\d{1,3}[.)]|[-*\u2022])\s*/, '').replace(/[.!?]+$/, '').trim();
    if (!raw) continue;
    const word = cleanSpellingWord(raw);
    if (!word) refused.push(raw);
    else if (!seen.has(spellingKey(word))) {
      seen.add(spellingKey(word));
      words.push(word);
    }
  }
  return { words, refused };
}

function readWords(raw) {
  const ids = new Set();
  const texts = new Set();
  const words = [];
  for (const item of listOf(raw)) {
    const text = cleanSpellingWord(item?.text);
    if (!text || !isId(item.id) || ids.has(item.id) || texts.has(spellingKey(text))) continue;
    ids.add(item.id);
    texts.add(spellingKey(text));
    const hint = cleanSpellingHint(item.hint);
    words.push({ id: item.id, text, ...(hint ? { hint } : {}) });
    if (words.length === MAX_WEEK_WORDS) break;
  }
  return words;
}

function readWeek(raw) {
  if (!isMap(raw) || !isId(raw.id)) return null;
  const addedAt = timeOf(raw.addedAt);
  return { id: raw.id, startedAt: timeOf(raw.startedAt), ...(addedAt ? { addedAt } : {}), words: readWords(raw.words) };
}

function readSettings(raw) {
  const saved = mapOf(raw);
  const games = mapOf(saved.games);
  const read = (from, defaults) => Object.fromEntries(
    Object.entries(defaults).map(([key, start]) => [key, typeof own(from, key) === 'boolean' ? from[key] : start])
  );
  const { min, max } = ROUND_WORDS;
  const round = saved.roundWords;
  return {
    ...read(saved, SWITCHES),
    roundWords: Number.isInteger(round) && round >= min && round <= max ? round : ROUND_WORDS.default,
    games: read(games, SPELLING_GAMES)
  };
}

/** The lists and settings of a kid. Nothing saved yet reads as no words and the starting settings. */
export function readSpelling(raw) {
  const saved = mapOf(raw);
  const past = [];
  const ids = new Set();
  const week = readWeek(saved.week);
  if (week) ids.add(week.id);
  for (const item of listOf(saved.past)) {
    const old = readWeek(item);
    if (!old || old.words.length === 0 || ids.has(old.id)) continue;
    ids.add(old.id);
    past.push({ ...old, endedAt: timeOf(item.endedAt) });
    if (past.length === MAX_PAST_WEEKS) break;
  }
  return { settings: readSettings(saved.settings), week, past };
}

/** When words last came into a week. A week from before this was saved counts from its start. */
const wordsAddedAt = (week) => week.addedAt ?? (week.words.length > 0 ? week.startedAt : 0);

/**
 * True when no words came in during the last three days. Not for a kid who never had a list, and not
 * when a parent switched off the reminder or Spelling Words.
 */
export function needsNewWords(raw, nowMs) {
  const { settings, week, past } = readSpelling(raw);
  if (!settings.on || !settings.newWordsReminder) return false;
  return week ? nowMs - wordsAddedAt(week) >= FRESH_MS : past.length > 0;
}

/** True when a word went wrong and isn't known yet, as `needsWork` for a skill. */
export function needsPractice(record) {
  const saved = mapOf(record);
  const tries = Number(saved.a) || 0;
  return tries > 0 && ((Number(saved.m) || 0) < 65 || ((Number(saved.ms) || 0) > 0 && !(Number(saved.s) > 0)));
}

function checkedWords(raw) {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_WEEK_WORDS) {
    throw new SpellingError(`words must be a list of 1 to ${MAX_WEEK_WORDS}`);
  }
  return raw.map((item) => {
    const { text, hint } = checkedWord(typeof item === 'string' ? { text: item } : item);
    return { text, ...(hint ? { hint } : {}) };
  });
}

function checkedWord(raw) {
  const text = cleanSpellingWord(raw?.text);
  if (!text) throw new SpellingError(`A word needs 1 to ${MAX_WORD_LENGTH} letters, without spaces`);
  const hint = cleanSpellingHint(raw.hint);
  if (hint === null) throw new SpellingError(`A hint is plain text of at most ${MAX_HINT_LENGTH} letters`);
  return { text, hint };
}

function checkedId(raw, label) {
  if (!isId(raw)) throw new SpellingError(`${label} is missing`);
  return raw;
}

/** The week with more words. Words that are there already stay as they are. */
function withWords(week, words, nowMs, newId) {
  const now = week ?? { id: newId(), startedAt: nowMs, words: [] };
  const seen = new Set(now.words.map((word) => spellingKey(word.text)));
  const added = [];
  for (const word of words) {
    if (seen.has(spellingKey(word.text))) continue;
    seen.add(spellingKey(word.text));
    added.push({ id: newId(), ...word });
  }
  if (added.length === 0) return week;
  if (now.words.length + added.length > MAX_WEEK_WORDS) {
    throw new SpellingError(`A week has at most ${MAX_WEEK_WORDS} words`, 'failed-precondition');
  }
  // A week begins with its first word, not when the one before it was closed.
  return { ...now, startedAt: now.words.length === 0 ? nowMs : now.startedAt, addedAt: nowMs, words: [...now.words, ...added] };
}

/** The past weeks with the current one in front. The oldest goes when there are too many. */
function closeWeek({ week, past }, nowMs) {
  return week && week.words.length > 0 ? [{ ...week, endedAt: nowMs }, ...past].slice(0, MAX_PAST_WEEKS) : past;
}

/** The week a change is about: a past one when it says so, and otherwise the current one. */
function weekOf({ week, past }, { weekId }) {
  if (weekId === undefined) return week;
  const id = checkedId(weekId, 'weekId');
  return week?.id === id ? week : past.find((old) => old.id === id) ?? null;
}

/** The same lists with other words in one week. A past week without words is gone. */
function withList(now, list, words) {
  if (list === now.week) return { ...now, week: { ...list, words } };
  return { ...now, past: now.past.map((old) => (old === list ? { ...old, words } : old)).filter((old) => old.words.length > 0) };
}

function changeSettings(settings, raw) {
  if (!isMap(raw)) throw new SpellingError('settings must be an object');
  const next = { ...settings, games: { ...settings.games } };
  let changes = 0;
  const flip = (to, defaults, key, value) => {
    if (!Object.hasOwn(defaults, key)) throw new SpellingError(`Unknown setting: ${key.slice(0, 40)}`);
    if (typeof value !== 'boolean') throw new SpellingError(`${key} must be true or false`);
    to[key] = value;
    changes += 1;
  };
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'games') {
      if (!isMap(value)) throw new SpellingError('games must be an object');
      for (const [game, on] of Object.entries(value)) flip(next.games, SPELLING_GAMES, game, on);
    } else if (key === 'roundWords') {
      if (!Number.isInteger(value) || value < ROUND_WORDS.min || value > ROUND_WORDS.max) {
        throw new SpellingError(`roundWords must be a whole number from ${ROUND_WORDS.min} to ${ROUND_WORDS.max}`);
      }
      next.roundWords = value;
      changes += 1;
    } else flip(next, SWITCHES, key, value);
  }
  if (changes === 0) throw new SpellingError('Nothing to change');
  return next;
}

/**
 * One change a parent makes to a kid's spelling, from the saved profile to the new `spelling`.
 * The same change made twice, by a second tap or a second phone, changes nothing the second time.
 *
 * @param {object} profile the kid's profile
 * @param {object} change  { op, ... }, see saveSpelling in functions-ledger/src/spelling.ts
 * @param {{ nowMs: number, newId: () => string }} at
 */
export function changeSpelling(profile, change, { nowMs, newId }) {
  const now = readSpelling(profile?.spelling);
  const known = mapOf(profile?.spellingKnown);
  const { week, past } = now;

  switch (change?.op) {
    case 'addWords':
      return { ...now, week: withWords(week, checkedWords(change.words), nowMs, newId) };

    case 'changeWord': {
      const id = checkedId(change.wordId, 'wordId');
      const { text, hint } = checkedWord(change);
      const list = weekOf(now, change);
      const old = list?.words.find((word) => word.id === id);
      const twin = list?.words.find((word) => word.id !== id && spellingKey(word.text) === spellingKey(text));
      if (twin && old) throw new SpellingError('That word is on the list already', 'already-exists');
      // The first tap gave the corrected word a new ID.
      if (twin) return now;
      if (!old) throw new SpellingError('No such word', 'not-found');
      // What the kid knows of the misspelled word says nothing about the right one.
      const same = spellingKey(old.text) === spellingKey(text);
      const word = { id: same ? id : newId(), text, ...(hint ? { hint } : {}) };
      return withList(now, list, list.words.map((each) => (each === old ? word : each)));
    }

    case 'removeWord': {
      const id = checkedId(change.wordId, 'wordId');
      const list = weekOf(now, change);
      return list ? withList(now, list, list.words.filter((word) => word.id !== id)) : now;
    }

    case 'startNewWeek': {
      // The parent closes the week they see. When it is closed already, there is nothing to do.
      if (checkedId(change.weekId, 'weekId') !== week?.id || week.words.length === 0) return now;
      const tricky = change.keepTricky === true ? week.words.filter((word) => needsPractice(own(known, word.id))) : [];
      // Kept words aren't new ones: the time of the last new word goes along.
      const addedAt = wordsAddedAt(week);
      return { ...now, past: closeWeek(now, nowMs), week: { id: newId(), startedAt: nowMs, ...(addedAt ? { addedAt } : {}), words: tricky } };
    }

    case 'restoreWeek': {
      const id = checkedId(change.weekId, 'weekId');
      if (week?.id === id) return now;
      const old = past.find((each) => each.id === id);
      if (!old) throw new SpellingError('No such week', 'not-found');
      const others = past.filter((each) => each !== old);
      return { ...now, past: closeWeek({ week, past: others }, nowMs), week: { id, startedAt: nowMs, addedAt: nowMs, words: old.words } };
    }

    case 'deleteWeek': {
      const id = checkedId(change.weekId, 'weekId');
      if (week?.id === id) throw new SpellingError('That is this week', 'failed-precondition');
      return { ...now, past: past.filter((each) => each.id !== id) };
    }

    case 'settings':
      return { ...now, settings: changeSettings(now.settings, change.settings) };

    default:
      throw new SpellingError('Unknown change');
  }
}

/** One kid's words of this week on another kid's list: added to it, or in its place. */
export function copySpelling(fromProfile, toProfile, { replace = false, nowMs, newId }) {
  const words = readSpelling(fromProfile?.spelling).week?.words ?? [];
  if (words.length === 0) throw new SpellingError('There are no words to copy', 'failed-precondition');
  const now = readSpelling(toProfile?.spelling);
  // A copy has IDs of its own: each kid learns the words for themselves.
  const copies = words.map(({ text, hint }) => ({ text, ...(hint ? { hint } : {}) }));
  if (!replace) return { ...now, week: withWords(now.week, copies, nowMs, newId) };
  const keys = (list) => list.map((word) => spellingKey(word.text)).sort().join(' ');
  if (keys(now.week?.words ?? []) === keys(words)) return now;
  return { ...now, past: closeWeek(now, nowMs), week: withWords(null, copies, nowMs, newId) };
}

/** Results that belong to nothing any more, to delete with a change: { known: [wordId], tests: [testId] }. */
export function staleSpellingResults(profile, spelling) {
  const weeks = [spelling.week, ...spelling.past].filter(Boolean);
  const words = new Set(weeks.flatMap((week) => week.words.map((word) => word.id)));
  const weekIds = new Set(weeks.map((week) => week.id));
  const tests = Object.entries(mapOf(profile?.spellingTests));
  const kept = tests.filter(([, test]) => weekIds.has(test?.weekId))
    .sort(([, a], [, b]) => timeOf(b?.at) - timeOf(a?.at)).slice(0, MAX_TESTS).map(([id]) => id);
  return {
    known: Object.keys(mapOf(profile?.spellingKnown)).filter((id) => !words.has(id)),
    tests: tests.map(([id]) => id).filter((id) => !kept.includes(id))
  };
}
