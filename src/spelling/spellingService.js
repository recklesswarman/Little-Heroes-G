/**
 * src/spelling/spellingService.js
 *
 * Reads a kid's spelling words from their live profile and sends what changes. The lists are the
 * parent's and only the ledger changes them (saveSpelling); the kid's device writes the results.
 * See shared/spelling.js for the fields. Without the ledger there are no lists.
 */
import { MAX_TESTS, MAX_WEEK_WORDS, MAX_WORD_LENGTH, cleanSpellingWord, readSpelling, spellingKey } from '../../shared/spelling.js';
import { activityTxnId } from '../../shared/ledger/ids.js';
import { ledgerClient } from '../services/ledgerClient.js';
import { reportError } from '../services/telemetryService.js';
import { recordSkillAttempt } from '../services/adaptiveMasteryEngine.js';
import { walletService } from '../services/walletService.js';
import { wordState } from './spellingGames.js';

const mapOf = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});

/** What a kid wrote in a test counts whatever apostrophe or capital they used. */
const isRightSpelling = (wrote, word) => spellingKey(cleanSpellingWord(wrote) ?? '') === spellingKey(word);

function readTests(raw) {
  return Object.entries(mapOf(raw)).flatMap(([id, test]) => {
    const at = Number(test?.at) || 0;
    const answers = (Array.isArray(test?.answers) ? test.answers : []).slice(0, MAX_WEEK_WORDS).flatMap((answer) => {
      const word = cleanSpellingWord(answer?.text);
      if (!word) return [];
      const wrote = typeof answer.wrote === 'string' ? answer.wrote.trim().slice(0, MAX_WORD_LENGTH) : '';
      return [{ word, wrote, isRight: isRightSpelling(wrote, word) }];
    });
    return at > 0 && answers.length > 0 ? [{ id, at, answers }] : [];
  }).sort((a, b) => b.at - a.at).slice(0, MAX_TESTS);
}

/** A kid's lists, settings and results. Null until their profile has arrived. */
export function kidSpelling(heroId) {
  const profile = walletService.isLegacyLedger() ? null : walletService.getHeroProfile(heroId);
  if (!profile) return null;
  const known = mapOf(profile.spellingKnown);
  const recordOf = (word) => (Object.hasOwn(known, word.id) ? known[word.id] : undefined);
  const withState = (week) => {
    if (!week) return null;
    const words = week.words.map((word) => ({ ...word, state: wordState(recordOf(word)) }));
    return { ...week, words, knows: words.filter(({ state }) => state === 'knows').length };
  };
  const { settings, week, past } = readSpelling(profile.spelling);
  return { settings, known, week: withState(week), past: past.map(withState), tests: readTests(profile.spellingTests) };
}

function saveResults(heroId, fields) {
  ledgerClient.updateHeroProfileFields(null, heroId, fields).catch((err) => {
    reportError(err, { service: 'spellingService', op: 'saveResults', severity: 'error', code: err?.code });
  });
}

/** From what is saved now: the round may have started from older results. */
function learned(heroId, wordId, firstTry, now) {
  const skills = mapOf(walletService.getHeroProfile(heroId)?.spellingKnown);
  const next = recordSkillAttempt({ skills }, { skillKey: wordId, firstTryCorrect: firstTry, now });
  return { [`spellingKnown.${wordId}`]: next.skills[wordId] };
}

/** Once for each word of a round: `firstTry` is whether it was right without a miss. */
export function saveAnswer(heroId, wordId, firstTry, now = Date.now()) {
  saveResults(heroId, learned(heroId, wordId, firstTry, now));
}

/** A finished practice test, for the parent too, and what it says about each word. `answers` is [{ word, wrote }]. */
export function saveTest(heroId, weekId, testId, answers, now = Date.now()) {
  const fields = {
    [`spellingTests.${testId}`]: { at: now, weekId, answers: answers.map(({ word, wrote }) => ({ id: word.id, text: word.text, wrote })) }
  };
  for (const { word, wrote } of answers) Object.assign(fields, learned(heroId, word.id, isRightSpelling(wrote, word.text), now));
  saveResults(heroId, fields);
}

export const ROUND_PAY = Object.freeze({ coins: 25, xp: 20 });

/**
 * Pays a round like the other learning games, from the same rounds a day. The same `roundId` can't pay twice.
 * @returns {Promise<{ coins: number, xp: number }>} zeros after the day's paid rounds
 */
export async function payRound(heroId, game, roundId) {
  const play = {
    heroId, activityType: 'world_map', activityId: `world_quiz_spelling_${game}`, cycleId: roundId,
    requestedTokens: ROUND_PAY.coins, requestedXp: ROUND_PAY.xp
  };
  const idemId = activityTxnId(heroId, play.activityType, play.activityId, roundId);
  try {
    await ledgerClient.run('recordActivity', play, { idemId, silent: true });
    return { ...ROUND_PAY };
  } catch (err) {
    if (/daily cap reached/i.test(String(err?.message))) return { coins: 0, xp: 0 };
    throw err;
  }
}

/** One change by a parent, see handleSaveSpelling in functions-ledger/src/spelling.ts. */
export const saveSpelling = (op, args) => ledgerClient.run('saveSpelling', { op, ...args }, { queueOnNetworkError: false, silent: true });

let realWords = null;

/**
 * Whether a spelling is an ordinary English word, so that it is never offered as a wrong answer. The list is a file of
 * its own (about 300 KB on the way) that only loads when a kid opens Spelling Words. Null when it can't be loaded.
 */
export function loadRealWords() {
  realWords ??= import('../../android/core/contract/src/main/resources/words/english.txt?url')
    .then(({ default: url }) => fetch(url))
    .then(async (response) => {
      if (!response.ok) throw new Error(`The list of words answered ${response.status}`);
      const words = new Set((await response.text()).split(/\r?\n/));
      return (spelling) => words.has(spelling);
    })
    .catch((err) => {
      realWords = null;
      reportError(err, { service: 'spellingService', op: 'loadRealWords', severity: 'warning' });
      return null;
    });
  return realWords;
}
