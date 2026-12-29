/**
 * src/spelling/spellingGames.js
 *
 * The kids' Spelling Words games without any screen: letters, wrong answers and rounds. The same
 * rules as in the Android app (feature/learning/.../spelling/Letters.kt, Puzzles.kt, SpellingRound.kt).
 */
import { MAX_WORD_LENGTH, cleanSpellingWord, needsPractice, spellingKey } from '../../shared/spelling.js';
import { getSkillRecord } from '../services/adaptiveMasteryEngine.js';

export const GAME_KEYS = Object.freeze(['hear', 'missing', 'mix', 'cover', 'pick', 'test']);
/** As on the Learning skills page. */
const KNOWN = 80;
/** At most this many words come back at the end of a round. */
export const MAX_BACK = 2;

/** Without accent and in lower case, as the keys have it. */
export const keyOf = (letter) => letter.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();

/** A word's letters, each with the apostrophe or hyphen right before it. Kids never type those. */
export function lettersOf(word) {
  const letters = [];
  let mark = '';
  for (const text of word) {
    if (text === "'" || text === '-') mark = text;
    else {
      letters.push({ text, markBefore: mark, key: keyOf(text) });
      mark = '';
    }
  }
  return letters;
}

/** What the kid typed, with the word's own marks in their places. When it is right, it is the word itself. */
export function written(word, typed) {
  const letters = lettersOf(word);
  if (typed.length === letters.length && letters.every(({ key }, i) => key === typed[i])) return word;
  return typed.map((key, i) => (letters[i]?.markBefore ?? '') + key).join('');
}

/** How many letters are right from the start. */
export function rightFromStart(word, typed) {
  const letters = lettersOf(word);
  let right = 0;
  while (right < typed.length && letters[right]?.key === typed[right]) right += 1;
  return right;
}

/** Keys for letters that aren't a to z, such as an ø. An é is an e. */
export const extraKeys = (words) => [...new Set(words.flatMap((word) => lettersOf(word).map(({ key }) => key)))]
  .filter((key) => !/^[a-z]$/.test(key)).sort();

/** 'new', 'practice', 'getting' or 'knows', from the word's record in spellingKnown. */
export function wordState(record) {
  if (!record?.a) return 'new';
  if (needsPractice(record)) return 'practice';
  return record.m >= KNOWN ? 'knows' : 'getting';
}

export function shuffled(list, random = Math.random) {
  const all = [...list];
  for (let i = all.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [all[i], all[j]] = [all[j], all[i]];
  }
  return all;
}

const VOWELS = 'aeiou';

/** Letters that sound or look alike, the most alike first. */
const ALIKE = {
  a: 'eoui', b: 'dpv', c: 'ksg', d: 'tbg', e: 'iauo', f: 'vphs', g: 'jckd', h: 'wnk', i: 'eyau', j: 'gyh',
  k: 'cgx', l: 'rtw', m: 'nwb', n: 'mrh', o: 'uaei', p: 'bdt', q: 'kgc', r: 'lnw', s: 'czx', t: 'dpk',
  u: 'oaie', v: 'fbw', w: 'vmr', x: 'szk', y: 'ieg', z: 'sxc'
};

/** Parts that sound the same, or nearly. Kids mix these up. */
const SOUND_ALIKES = [
  ['tion', 'shun'], ['ough', 'uff'], ['augh', 'auf'], ['igh', 'ie'], ['eigh', 'ay'], ['ph', 'f'], ['wh', 'w'], ['kn', 'n'], ['wr', 'r'], ['ck', 'k'],
  ['ie', 'ei'], ['ei', 'ie'], ['ea', 'ee'], ['ee', 'ea'], ['ai', 'ay'], ['ay', 'ai'], ['ey', 'ay'], ['oa', 'ow'], ['ow', 'ou'], ['ou', 'ow'], ['oo', 'ou'],
  ['au', 'aw'], ['aw', 'au'], ['er', 'ur'], ['ir', 'er'], ['ur', 'er'], ['or', 'er'], ['ar', 'er'], ['le', 'el'], ['qu', 'kw'], ['ch', 'sh'], ['th', 'f'],
  ['dge', 'ge'], ['ce', 'se'], ['se', 'ce'], ['ge', 'je'], ['c', 'k'], ['k', 'c'], ['y', 'ie'], ['z', 's'], ['x', 'ks'], ['u', 'oo'], ['i', 'e'], ['e', 'i'],
  ['a', 'e'], ['o', 'u']
];

/** Every place a letter can be missing from, the trickiest first: double letters, vowels, the rest, and the first letter last. */
export function missingLetters(word) {
  const letters = lettersOf(word);
  if (letters.length < 2) return [];
  const keys = letters.map(({ key }) => key);
  const rank = (at) => {
    if (at === 0) return 3;
    if (keys[at] === keys[at - 1] || keys[at] === keys[at + 1]) return 0;
    return VOWELS.includes(keys[at]) ? 1 : 2;
  };
  return letters.flatMap(({ text, key }, at) => {
    if (!Object.hasOwn(ALIKE, key)) return [];
    const near = [...ALIKE[key]];
    const more = VOWELS.includes(key) ? [] : [...'tnsrldmp'].filter((each) => each !== key && !near.includes(each));
    const wrong = [...near, ...more];
    return [{ at, wrong: text === key ? wrong : wrong.map((each) => each.toUpperCase()).filter((each) => each !== text) }];
  }).sort((a, b) => rank(a.at) - rank(b.at));
}

/** Spellings a kid could write for `word`, the most likely first. The first letter stays, so that the word is still easy to see. */
export function wrongSpellings(word) {
  const low = word.toLowerCase();
  const letters = lettersOf(word);
  if (letters.length < 2 || low.length !== word.length || letters.some(({ text }) => text.length !== 1)) return [];
  const swap = (from, to, text) => word.slice(0, from) + text + word.slice(to);
  const isLetter = (at) => /\p{L}/u.test(word[at]);
  const isUpper = (at) => word[at] !== low[at];
  const inside = Array.from({ length: word.length - 1 }, (_, i) => i + 1);

  const alike = SOUND_ALIKES.flatMap(([from, to]) => {
    const found = [];
    for (let at = low.indexOf(from); at >= 0; at = low.indexOf(from, at + from.length)) {
      if (at > 0 || from.length > 1) found.push(swap(at, at + from.length, isUpper(at) ? to[0].toUpperCase() + to.slice(1) : to));
    }
    return found;
  });
  const single = inside.filter((i) => low[i] === low[i - 1]).map((i) => swap(i, i + 1, ''));
  const silentE = low.length > 3 && low.endsWith('e') ? [word.slice(0, -1)] : [];
  const swapped = inside.filter((i) => i > 1 && isLetter(i) && isLetter(i - 1) && low[i] !== low[i - 1]).map((i) => swap(i - 1, i + 1, word[i] + word[i - 1]));
  const noVowel = inside.filter((i) => low.length > 3 && VOWELS.includes(low[i])).map((i) => swap(i, i + 1, ''));
  const double = inside.filter((i) => isLetter(i) && !'aeiouhjkqvwxy'.includes(low[i]) && low[i] !== low[i - 1] && low[i] !== low[i + 1])
    .map((i) => swap(i, i + 1, word[i] + word[i]));

  // One of each kind in turn, so that the two that are shown differ.
  const kinds = [swapped, [...single, ...silentE, ...noVowel], alike, double];
  const seen = new Set([low]);
  const all = [];
  for (let i = 0; i < Math.max(...kinds.map((kind) => kind.length)); i += 1) {
    for (const kind of kinds) {
      const spelling = kind[i];
      if (spelling === undefined || seen.has(spellingKey(spelling)) || cleanSpellingWord(spelling) !== spelling) continue;
      seen.add(spellingKey(spelling));
      all.push(spelling);
    }
  }
  return all;
}

/** As the list of real words has them: a to z only. "we're" counts as "were" then, which is safe. */
const plain = (spelling) => lettersOf(spelling).map(({ key }) => key).join('');
const withLetter = (word, at, letter) => lettersOf(word).map((own, i) => own.markBefore + (i === at ? letter : own.text)).join('');

/** One of the first `count`. */
const someOf = (list, count, random) => shuffled(list.slice(0, count), random);

/**
 * The wrong answers for a parent's words. None of them is a real word, or one of the kid's other words, and a word
 * without enough of them is left out of that game.
 *
 * @param {{ id: string, text: string }[]} words
 * @param {((spelling: string) => boolean) | null} isRealWord null when the list of real words couldn't be loaded. Then no
 *   wrong answer is safe, and the two games that need them are left out.
 */
export function makePuzzles(words, isRealWord) {
  const own = new Set(words.map(({ text }) => plain(text)));
  const isFree = (spelling) => !own.has(plain(spelling)) && !isRealWord(plain(spelling));
  const missing = new Map();
  const wrong = new Map();
  for (const { id, text } of isRealWord ? words : []) {
    const places = missingLetters(text)
      .map(({ at, wrong: letters }) => ({ at, wrong: letters.filter((letter) => isFree(withLetter(text, at, letter))) }))
      .filter((place) => place.wrong.length >= 2);
    if (places.length > 0) missing.set(id, places);
    const spellings = wrongSpellings(text).filter(isFree);
    if (spellings.length >= 2) wrong.set(id, spellings);
  }
  return {
    canPlay(game, word) {
      if (game === 'missing') return missing.has(word.id);
      if (game === 'pick') return wrong.has(word.id);
      return game !== 'mix' || new Set(lettersOf(word.text).map(({ key }) => key)).size > 1;
    },
    /** The trickiest places come first, but not always the same one. */
    missing(word, random = Math.random) {
      const [place] = someOf(missing.get(word.id), 3, random);
      return { at: place.at, wrong: someOf(place.wrong, 4, random).slice(0, 2) };
    },
    wrong: (word, random = Math.random) => someOf(wrong.get(word.id), 4, random).slice(0, 2)
  };
}

const NEED = { practice: 0, new: 2, getting: 3, knows: 4 };

function need(record, now) {
  const state = wordState(record);
  return state !== 'practice' && record?.nr > 0 && record.nr <= now ? 1 : NEED[state];
}

/** The words of one round, and how it went. `known` is the kid's spellingKnown. */
export function makeRound({ game, words, known = {}, size, now = Date.now(), random = Math.random }) {
  const isTest = game === 'test';
  let turns;
  if (isTest) turns = shuffled(words, random).map((word) => ({ word, isBack: false, isNew: true }));
  else {
    const recordOf = (word) => getSkillRecord({ skills: known }, word.id);
    // The words that need it most come first. A short list goes around until the round is full.
    const order = shuffled(words, random).sort((a, b) => need(recordOf(a), now) - need(recordOf(b), now)).slice(0, size);
    turns = order.length === 0 ? [] : Array.from({ length: size }, (_, i) => ({ word: order[i % order.length], isBack: false, isNew: i < order.length }));
  }
  const queue = [...turns];
  const missed = new Map();
  let at = 0;
  let right = 0;
  return {
    get at() { return at; },
    get now() { return queue[at]; },
    get total() { return queue.length; },
    /** Right the first time. */
    get right() { return right; },
    questions: turns.length,
    get toPractice() { return [...missed.values()]; },
    /** The turn is over. A word that went wrong comes back once at the end. */
    finished(firstTry) {
      const { word, isBack } = queue[at];
      if (isBack) return;
      if (firstTry) {
        right += 1;
        return;
      }
      missed.set(word.id, word);
      const back = queue.filter((turn) => turn.isBack);
      if (!isTest && back.length < MAX_BACK && !back.some((turn) => turn.word.id === word.id)) queue.push({ word, isBack: true, isNew: false });
    },
    /** False when that was the last one. */
    next() {
      if (at === queue.length - 1) return false;
      at += 1;
      return true;
    }
  };
}

/** Three from 90% right on the first try, two from 60%. */
export const starsFor = (right, questions) => (right >= questions * 0.9 ? 3 : right >= questions * 0.6 ? 2 : 1);

export { MAX_WORD_LENGTH };
