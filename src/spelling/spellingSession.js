/**
 * src/spelling/spellingSession.js
 *
 * One kid playing one game of Spelling Words, without any screen. The same steps as in the Android
 * app (SpellingViewModel). `onChange` is called after each change, so that the view draws `state` again.
 */
import { GAME_KEYS, MAX_WORD_LENGTH, extraKeys, lettersOf, makePuzzles, makeRound, rightFromStart, shuffled, starsFor, written } from './spellingGames.js';

const CHEER_MS = 1400;

function mixed(word, random) {
  const letters = lettersOf(word);
  for (;;) {
    const mix = shuffled(letters, random);
    if (mix.some(({ key }, i) => key !== letters[i].key)) return mix;
  }
}

/**
 * @param {object} options
 * @param {string} options.game one of GAME_KEYS
 * @param {{ settings: object, known: object }} options.spelling from kidSpelling
 * @param {() => object} [options.readKnown] what the kid knows now, for a round that starts later
 * @param {{ id: string, words: object[] }} options.week the words to play with
 * @param {((spelling: string) => boolean) | null} options.isRealWord
 * @param {(wordId: string, firstTry: boolean) => void} options.onAnswer
 * @param {(testId: string, answers: object[]) => void} options.onTest
 * @param {(game: string, roundId: string) => Promise<{ coins: number, xp: number }>} options.pay
 */
export function startSession({ game, spelling, week, isRealWord, readKnown = () => spelling.known, onAnswer, onTest, pay, onChange, random = Math.random, later = setTimeout, newId = () => crypto.randomUUID() }) {
  let round;
  let puzzles;
  let roundId;
  let cheering = null;
  let wrote = [];
  let isOver = false;
  const session = { game, state: { step: 'loading' }, extraKeys: [] };

  function set(state) {
    session.state = state;
    onChange?.();
  }

  function begin(words) {
    puzzles = makePuzzles(words, isRealWord);
    round = makeRound({
      game: session.game, words: words.filter((word) => puzzles.canPlay(session.game, word)),
      known: readKnown(), size: spelling.settings.roundWords, random
    });
    session.extraKeys = extraKeys(words.map(({ text }) => text));
    session.words = words;
    roundId = newId();
    wrote = [];
    if (round.total === 0) set({ step: 'none' });
    else ask();
  }

  function ask() {
    const { word, isBack } = round.now;
    const asking = { step: 'playing', word, isBack, at: round.at, total: round.total, typed: [], rightLetters: null, misses: 0, isRight: false, isLooking: session.game === 'cover' };
    if (session.game === 'missing') {
      const { at, wrong } = puzzles.missing(word, random);
      const right = lettersOf(word.text)[at].text;
      Object.assign(asking, { missingAt: at, right, answers: shuffled([...wrong, right], random), wrong: [] });
    } else if (session.game === 'pick') {
      Object.assign(asking, { right: word.text, answers: shuffled([...puzzles.wrong(word, random), word.text], random), wrong: [] });
    } else if (session.game === 'mix') {
      Object.assign(asking, { mixed: mixed(word.text, random), used: [] });
    }
    set(asking);
  }

  /** The word that is being played now, unless its answer was right already. */
  const open = () => (session.state.step === 'playing' && !session.state.isRight ? session.state : null);
  const change = (changes) => set({ ...session.state, ...changes });

  function missed(changes) {
    const { misses, word } = session.state;
    if (misses === 0 && round.now.isNew) onAnswer(word.id, false);
    change({ ...changes, misses: misses + 1 });
  }

  function right() {
    const firstTry = session.state.misses === 0;
    // A second try that is right says nothing new: the miss is already counted.
    if (firstTry && round.now.isNew) onAnswer(session.state.word.id, true);
    round.finished(firstTry);
    change({ isRight: true, total: round.total });
    cheering = later(goOn, CHEER_MS);
  }

  function goOn() {
    cheering = null;
    if (isOver) return undefined;
    if (round.next()) return ask();
    if (session.game === 'test') onTest(newId(), wrote);
    return session.pay();
  }

  Object.assign(session, {
    cover: () => open() && change({ isLooking: false }),
    lookAgain: () => open() && change({ isLooking: true, typed: [], rightLetters: null }),
    /** The first letter after a miss takes the place of the wrong ones. */
    type(key) {
      const now = open();
      if (!now || now.isLooking) return;
      const kept = now.typed.slice(0, now.rightLetters ?? now.typed.length);
      if (kept.length < MAX_WORD_LENGTH) change({ typed: [...kept, key], rightLetters: null });
    },
    delete() {
      const now = open();
      if (now) change({ typed: now.rightLetters === null ? now.typed.slice(0, -1) : now.typed.slice(0, now.rightLetters), rightLetters: null });
    },
    canCheck() {
      const now = open();
      return Boolean(now) && now.typed.length > 0 && now.rightLetters === null;
    },
    check() {
      if (!session.canCheck()) return;
      const { word, typed } = session.state;
      const text = written(word.text, typed);
      if (session.game === 'test') {
        wrote.push({ word, wrote: text });
        round.finished(text === word.text);
        goOn();
      } else if (text === word.text) right();
      else missed({ rightLetters: rightFromStart(word.text, typed) });
    },
    /** Takes the letter at `index` of the mixed ones. It checks itself when all places are full. */
    place(index) {
      const now = open();
      if (!now) return;
      const kept = now.used.slice(0, now.rightLetters ?? now.used.length);
      if (kept.includes(index)) return;
      const used = [...kept, index];
      change({ used, typed: used.map((i) => now.mixed[i].key), rightLetters: null });
      if (used.length === now.mixed.length) session.check();
    },
    /** Takes back the letter at `place` and those after it. */
    takeBack(place) {
      const now = open();
      if (now) change({ used: now.used.slice(0, place), typed: now.typed.slice(0, place), rightLetters: null });
    },
    pick(answer) {
      const now = open();
      if (!now || now.wrong.includes(answer)) return;
      if (answer === now.right) right();
      else missed({ wrong: [...now.wrong, answer] });
    },
    /** Trying again can't pay twice: the round keeps its ID. */
    async pay() {
      set({ step: 'paying' });
      try {
        const earned = await pay(session.game, roundId);
        if (isOver) return;
        const { toPractice, right: rightCount, questions } = round;
        set({
          step: 'done', earned, toPractice, right: rightCount, questions, stars: starsFor(rightCount, questions),
          wrote: new Map(wrote.map((each) => [each.word.id, each.wrote])),
          // A game with help that the parent has left on.
          practiceIn: GAME_KEYS.find((key) => key !== 'test' && spelling.settings.games[key] && toPractice.some((word) => puzzles.canPlay(key, word)))
        });
      } catch {
        if (!isOver) set({ step: 'unpaid' });
      }
    },
    again: () => begin(session.words),
    /** The missed words of the practice test, in a game with help. */
    practice() {
      const { practiceIn, toPractice } = session.state;
      if (!practiceIn) return;
      session.game = practiceIn;
      begin(toPractice);
    },
    stop() {
      isOver = true;
      if (cheering !== null) clearTimeout(cheering);
    }
  });
  begin(week.words);
  return session;
}
