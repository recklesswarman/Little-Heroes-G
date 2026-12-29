// Spelling Words: the words a parent typed for this kid, five games with them and a practice test.
// The screens are boards 355 to 378 of the approved sketch (docs/sketches/spelling-words). The games'
// rules are in src/spelling/, the lists and what is saved in src/spelling/spellingService.js.
import { store } from '../state/store.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { getCompanionCopy } from '../utils/userCopy.js';
import { renderIcon } from '../utils/icon.js';
import { resolvePublicAssetUrl } from '../utils/assetUrl.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { announceStatus } from '../utils/liveAnnouncer.js';
import { recordJourneyCompletion } from '../services/journeyCoordinator.js';
import { speakCompanion, stopCompanionAudio } from '../services/voiceService.js';
import { Sound } from '../audio/sfx.js';
import { GAME_KEYS, lettersOf, makePuzzles } from '../spelling/spellingGames.js';
import { startSession } from '../spelling/spellingSession.js';
import { kidSpelling, loadRealWords, payRound, saveAnswer, saveTest } from '../spelling/spellingService.js';

const GAMES = {
  hear: { name: 'Hear and Spell', does: 'Listen and write it', color: 'bg-[#a0d2ff]', say: 'Listen, then spell the word.' },
  missing: { name: 'Missing Letter', does: 'Find the lost letter', color: 'bg-[#ffb95f]', say: 'One letter ran away! Which one is it?' },
  mix: { name: 'Mixed-up Letters', does: 'Put them in order', color: 'bg-[#e0b0ff]', say: 'Put the letters in order.' },
  cover: { name: 'Look, Cover, Spell', does: 'Remember the word', color: 'bg-[#54e98a]', say: 'Now spell it!' },
  pick: { name: 'Which One Is Right?', does: 'Find the right one', color: 'bg-[#ffd54f]', say: 'One of these is spelled right. Which one?' },
  test: { name: 'Practice Test', does: 'All words, like at school', color: 'bg-white', say: "Just like at school! Do your best. I'll tell you at the end." }
};
const YES = ['Yes! You spelled it!', 'That is right!', 'Roar! Super spelling!'];
const CHEERS = {
  1: (name) => `You finished it, ${name}! Let's practice these words again soon.`,
  2: (name) => `Great spelling, ${name}! You are getting stronger.`,
  3: (name) => `Three stars, ${name}! Amazing spelling!`
};
const SLOW_RATE = 0.55;

// The Android app's pictures of the pets without a background. Not there under plain Node.
const CUTOUTS = import.meta.env ? import.meta.glob('../../android/core/pictures/src/main/assets/cutouts/*.webp', { eager: true, query: '?url', import: 'default' }) : {};

// Drawings that aren't in the icon font (scripts/build-icon-subset.mjs).
const DRAWN = {
  missing: '<path d="M3 18.5h18M5 14l2.500-7L10 14M6 11.500h3M18 5v9"/><path d="M13 8a1.700 1.700 0 1 1 2.200 1.600c-.4.2-.6.5-.6 1M14.600 13.500v.1"/>',
  mix: '<path d="M4 4h7v7H4zM13 13h7v7h-7zM15 4h3a2 2 0 0 1 2 2v3M9 20H6a2 2 0 0 1-2-2v-3"/>',
  cover: '<path d="M4 4l16 16M9.900 5.700A9 9 0 0 1 21 12a13 13 0 0 1-2.400 3M6.600 6.700A13 13 0 0 0 3 12a9.500 9.500 0 0 0 13.500 4.800M10 10a2.900 2.900 0 0 0 4 4"/>',
  test: '<path d="M6 3.500h12v17H6zM9 8h6M9 12h6M9 16h4"/>',
  delete: '<path d="M9 5.500h11v13H9L3.500 12zM12 9.500l5 5M17 9.500l-5 5"/>'
};
const drawn = (name, className = 'w-7 h-7') => `<svg viewBox="0 0 24 24" class="${className}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${DRAWN[name]}</svg>`;
const gameIcon = (game) => (DRAWN[game] ? drawn(game) : game === 'hear' ? renderIcon('volume_up', { className: 'text-3xl' }) : renderIcon('check', { className: 'text-3xl' }));

const QUIET = 'min-h-[52px] w-full rounded-2xl bg-[#2b3842] hover:bg-[#364651] text-white font-headline font-black text-base px-4 py-3 inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-transform cursor-pointer disabled:opacity-50';
const MAIN = 'min-h-[52px] w-full rounded-2xl bg-[#54e98a] hover:bg-[#6ff09d] text-[#00391a] font-headline font-black text-lg px-4 py-3 inline-flex items-center justify-center gap-2 border-b-4 border-[#1e9b52] active:scale-[0.98] transition-transform cursor-pointer disabled:opacity-50 disabled:cursor-default';
const PANEL = 'rounded-3xl bg-[#17222b] p-4 sm:p-6';

let page = { name: 'words', weekId: null };
let session = null;
let heroId = null;
let isRealWord;
let puzzlesFor = { texts: null, isRealWord: undefined, puzzles: null };
let lastSaid = '';

const redraw = () => store.notify(['spelling']);
const hero = () => store.getState().selectedHero || {};
const dayOf = (ms) => new Date(ms).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });

function stopSession() {
  session?.stop();
  session = null;
  lastSaid = '';
  stopCompanionAudio();
}

export function abandonSession() {
  stopSession();
  page = { name: 'words', weekId: null };
}

export function resetSession() {
  abandonSession();
}

function weekOf(spelling, id) {
  if (id === null) return spelling?.week ?? null;
  return spelling?.settings.pastWeeks ? spelling.past.find((week) => week.id === id) ?? null : null;
}

/** The words themselves hardly ever change, the results often. */
function puzzlesOf(words) {
  const texts = JSON.stringify(words.map(({ id, text }) => [id, text]));
  if (puzzlesFor.texts !== texts || puzzlesFor.isRealWord !== isRealWord) puzzlesFor = { texts, isRealWord, puzzles: makePuzzles(words, isRealWord ?? null) };
  return puzzlesFor.puzzles;
}

function ensureWords() {
  if (isRealWord !== undefined) return;
  isRealWord = null;
  loadRealWords().then((found) => {
    // Without a connection: tried again the next time the page opens.
    isRealWord = found ?? undefined;
    if (found) redraw();
  });
}

/** With the parent's hint after it, which tells "their" from "there". */
function say(word, slowly = false) {
  // Only the device's own voice can speak slower.
  if (slowly) speakCompanion(word.text, { rate: SLOW_RATE, engine: 'web-speech', isParentText: true });
  else speakCompanion(word.hint ? `${word.text}. ${word.hint}` : word.text, { isParentText: true });
}

function petSays(game, asking) {
  if (asking.isRight) return asking.misses > 0 ? 'You got it! Way to keep trying.' : YES[asking.at % YES.length];
  if (game === 'test') return GAMES.test.say;
  if (asking.wrong?.length > 0) return game === 'missing' ? 'Not that one. Say the word slowly. What do you hear?' : 'Look at each letter. Try another one!';
  if (asking.misses >= 2) return 'Tricky one! Look at the word, then write it.';
  if (asking.misses > 0) return asking.rightLetters === 0 ? 'Good try! Listen again and start over.' : 'So close! The green letters are right. Fix the rest.';
  if (asking.isBack) return 'This one was tricky before. Try it again!';
  return asking.isLooking ? 'Look at the word. Say every letter.' : GAMES[game].say;
}

function frame(title, says, content, side = '') {
  const pet = store.getActivePet?.() || {};
  const companion = getCompanionCopy(pet);
  const cutout = CUTOUTS[`../../android/core/pictures/src/main/assets/cutouts/${/assets\/pets\/([\w-]+\.webp)$/.exec(pet.image ?? '')?.[1]}`];
  // A pet that parents made has a background of its own, which fades out.
  const picture = cutout ?? (pet.image ? safeImageUrl(resolvePublicAssetUrl(pet.image)) : '');
  return `
    <div class="p-3 pb-28 sm:p-5 sm:pb-28 flex flex-col gap-3 sm:gap-4 max-w-6xl w-full mx-auto" data-spelling-page="${page.name}">
      <div class="flex items-center gap-3">
        <button type="button" id="spelling-back-btn" data-spelling-back aria-label="Back" class="w-12 h-12 shrink-0 rounded-full bg-[#2b3842] hover:bg-[#364651] text-white inline-flex items-center justify-center active:scale-95 cursor-pointer">${renderIcon('arrow_back', { className: 'text-2xl' })}</button>
        <h1 class="font-headline text-xl sm:text-2xl font-black text-white min-w-0 flex-1">${escapeHtml(title)}</h1>
        ${side}
      </div>
      <div class="grid grid-cols-1 lg:grid-cols-[250px_minmax(0,1fr)] gap-3 sm:gap-4">
        <div class="rounded-3xl bg-linear-to-b from-[#24508e] from-70% to-[#227a4c] to-70% px-3 py-2 sm:p-4 flex lg:flex-col items-center lg:items-stretch justify-between gap-3 lg:min-h-[480px] overflow-hidden">
          <p class="kid-read flex-1 lg:flex-none rounded-2xl rounded-bl-none lg:rounded-bl-2xl bg-white text-[#10202c] font-black text-base sm:text-lg leading-snug px-4 py-2 sm:py-3" data-spelling-says>${escapeHtml(says)}</p>
          ${picture ? `<img src="${escapeHtml(picture)}" alt="${companion.shortNameHtml}" class="w-16 h-16 sm:w-20 sm:h-20 lg:w-full lg:h-auto object-contain shrink-0 order-first lg:order-last ${cutout ? '' : 'spelling-pet-faded'}" />` : ''}
        </div>
        <div class="flex flex-col gap-3 sm:gap-4 min-w-0">${content}</div>
      </div>
    </div>`;
}

const nothing = (title, text, ways) => `
  <div class="${PANEL} flex-1 flex flex-col items-center justify-center text-center gap-4 py-10">
    <span class="w-20 h-20 rounded-full bg-[#ffb95f] text-[#10202c] inline-flex items-center justify-center">${drawn('test', 'w-10 h-10')}</span>
    <h2 class="font-headline text-2xl font-black text-white">${title}</h2>
    <p class="text-lg font-bold text-slate-300 max-w-md">${text}</p>
    <div class="w-full max-w-md flex flex-col gap-3">${ways}</div>
  </div>`;

const reviewButton = `<button type="button" id="spelling-past-btn" data-spelling-past class="${QUIET}">${renderIcon('history', { className: 'text-xl' })}Review past weeks</button>`;

function wordChip(word) {
  const knows = word.state === 'knows';
  return `<button type="button" id="spelling-word-${escapeHtml(word.id)}" data-spelling-say="${escapeHtml(word.id)}" aria-label="Hear ${escapeHtml(word.text)}${knows ? ', you know this one' : ''}" class="kid-read min-h-[48px] rounded-full px-4 py-2 font-black text-lg sm:text-xl inline-flex items-center gap-2 max-w-full break-all active:scale-95 transition-transform cursor-pointer ${knows ? 'bg-[#17402a] text-[#9cf5bc]' : 'bg-[#2b3842] text-white'}">${knows ? renderIcon('check', { className: 'text-lg' }) : ''}${escapeHtml(word.text)}</button>`;
}

function renderWords(spelling) {
  const isOld = page.weekId !== null;
  const week = weekOf(spelling, page.weekId);
  const hasPast = !isOld && spelling.settings.pastWeeks && spelling.past.length > 0;
  if (!spelling.settings.on || !week || week.words.length === 0) {
    return frame('Spelling Words', "I'm ready to spell with you!", nothing(
      'No words for this week yet', 'Ask a grown-up to add the words from school. They will show up right here.',
      `${hasPast && spelling.settings.on ? reviewButton : ''}<button type="button" id="spelling-leave-btn" data-spelling-back class="${QUIET}">Play another game</button>`
    ));
  }
  const puzzles = puzzlesOf(week.words);
  const games = GAME_KEYS.filter((game) => spelling.settings.games[game] && week.words.some((word) => puzzles.canPlay(game, word)));
  return frame(
    isOld ? `Words from ${dayOf(week.startedAt)}` : 'Spelling Words',
    isOld ? 'These are your old words. Do you still know them?' : `Hi, ${hero().name || 'hero'}! Tap a word to hear it. Then pick a game!`,
    `<section class="${PANEL} flex flex-col gap-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        ${isOld ? '' : "<h2 class=\"font-headline text-lg sm:text-xl font-black text-white\">This week's words</h2>"}
        <span class="text-base font-black text-[#54e98a]">You know ${week.knows} of ${week.words.length}</span>
      </div>
      <div class="flex flex-wrap gap-2">${week.words.map(wordChip).join('')}</div>
    </section>
    <div class="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
      ${games.map((game) => `
      <button type="button" id="spelling-game-${game}" data-spelling-game="${game}" class="rounded-3xl min-h-[132px] p-3 flex flex-col items-center justify-center gap-1.5 text-center active:scale-[0.98] transition-transform cursor-pointer ${game === 'test' ? 'bg-[#3b2d1a] hover:bg-[#4a3921]' : 'bg-[#17222b] hover:bg-[#20303c]'}">
        <span class="w-14 h-14 rounded-full ${GAMES[game].color} text-[#10202c] inline-flex items-center justify-center mb-1">${gameIcon(game)}</span>
        <span class="font-headline text-base sm:text-lg font-black text-white leading-tight">${GAMES[game].name}</span>
        <span class="text-sm font-bold text-slate-300">${GAMES[game].does}</span>
      </button>`).join('')}
    </div>
    ${hasPast ? reviewButton : ''}`
  );
}

function renderPast(spelling) {
  const past = spelling.settings.pastWeeks ? spelling.past : [];
  return frame('Past weeks', past.length ? 'These are your old words. Do you still know them?' : "I'm ready to spell with you!", past.length === 0
    ? nothing('No old words yet', 'Words from other weeks will show up right here.', '')
    : past.map((week) => `
    <button type="button" id="spelling-week-${escapeHtml(week.id)}" data-spelling-week="${escapeHtml(week.id)}" class="${PANEL} w-full hover:bg-[#20303c] flex items-center gap-4 text-left active:scale-[0.99] transition-transform cursor-pointer">
      <span class="w-14 h-14 rounded-full bg-[#a0d2ff] text-[#10202c] hidden sm:inline-flex items-center justify-center shrink-0">${renderIcon('history', { className: 'text-3xl' })}</span>
      <span class="min-w-0 flex-1 flex flex-col gap-1.5">
        <span class="font-headline text-lg sm:text-xl font-black text-white">${dayOf(week.startedAt)}</span>
        <span class="text-base font-bold text-slate-300 truncate">${escapeHtml(week.words.map(({ text }) => text).join(', '))}</span>
        <span class="h-3 rounded-full bg-[#2b3842] overflow-hidden" aria-hidden="true"><span class="block h-full rounded-full bg-[#54e98a]" style="width:${Math.round((100 * week.knows) / week.words.length)}%"></span></span>
      </span>
      <span class="text-center font-black text-[#9cf5bc] shrink-0"><span class="block text-sm">You know</span><span class="block text-lg">${week.knows} of ${week.words.length}</span></span>
      ${renderIcon('arrow_forward', { className: 'text-2xl text-white' })}
    </button>`).join(''));
}

const hearButtons = `
  <div class="flex flex-wrap justify-center gap-2.5">
    <button type="button" id="spelling-hear-btn" data-spelling-hear class="min-h-[56px] rounded-2xl bg-[#a0d2ff] hover:bg-[#bbdfff] text-[#0b2a44] px-6 font-headline font-black text-xl inline-flex items-center gap-2 active:scale-95 transition-transform cursor-pointer">${renderIcon('volume_up', { className: 'text-2xl' })}Hear it</button>
    <button type="button" id="spelling-slow-btn" data-spelling-hear="slowly" class="min-h-[56px] rounded-2xl bg-[#2b3842] hover:bg-[#364651] text-white px-5 font-headline font-black text-xl active:scale-95 transition-transform cursor-pointer">Slowly</button>
  </div>`;

const TILE = {
  plain: 'bg-[#2b3d4d] border-transparent text-white',
  right: 'bg-[#54e98a] border-transparent text-[#00391a]',
  wrong: 'bg-[#33260f] border-[#ffb95f] text-[#ffb95f]',
  next: 'bg-[#0f1c28] border-[#a0d2ff] text-white'
};

/** One letter of the word, or its place. `mark` is an apostrophe or hyphen that stands before it. */
function tile({ letter, look, mark = '', takeBack = null }, count) {
  const size = count > 14 ? 'w-7 h-9 text-lg sm:w-10 sm:h-12 sm:text-2xl' : count > 8 ? 'w-8 h-10 text-xl sm:w-12 sm:h-14 sm:text-3xl' : count > 6 ? 'w-9 h-11 text-xl sm:w-16 sm:h-[74px] sm:text-4xl' : 'w-10 h-12 text-2xl sm:w-16 sm:h-[74px] sm:text-4xl';
  const box = `${size} rounded-xl sm:rounded-2xl border-3 ${TILE[look]} kid-read font-black inline-flex items-center justify-center`;
  const before = mark ? `<span class="text-2xl font-black text-white" aria-hidden="true">${escapeHtml(mark)}</span>` : '';
  return before + (takeBack === null
    ? `<span class="${box}">${escapeHtml(letter)}</span>`
    : `<button type="button" data-spelling-take-back="${takeBack}" id="spelling-place-${takeBack}" aria-label="Take back ${escapeHtml(letter)}" class="${box} active:scale-95 cursor-pointer">${escapeHtml(letter)}</button>`);
}

function tiles(list, spoken = null) {
  const row = `<div class="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2"${spoken === null ? '' : ' aria-hidden="true"'}>${list.map((each) => tile(each, list.length)).join('')}</div>`;
  return spoken === null ? row : `${row}<p class="sr-only" role="status">${escapeHtml(spoken)}</p>`;
}

const lookOf = (asking, i) => {
  if (asking.isRight) return 'right';
  if (asking.rightLetters === null) return 'plain';
  return i < asking.rightLetters ? 'right' : 'wrong';
};

const shownWord = (asking) => (asking.misses >= 2 && !asking.isRight ? `<p class="kid-read text-3xl sm:text-5xl font-black text-white tracking-wide text-center break-all">${escapeHtml(asking.word.text)}</p>` : '');

const wordPanel = (content, heading = '') => `<section class="${PANEL} flex-1 min-h-[150px] sm:min-h-[210px] flex flex-col items-center justify-center gap-3 sm:gap-5">${heading}${hearButtons}${content}</section>`;

function renderTyping(asking) {
  const letters = lettersOf(asking.word.text);
  const typed = asking.typed.map((key, i) => ({ letter: letters[i]?.key === key ? letters[i].text : key, look: lookOf(asking, i), mark: letters[i]?.markBefore }));
  const isOpen = !asking.isRight && asking.rightLetters === null;
  const spelled = typed.map(({ letter }) => letter).join(', ');
  const spoken = !spelled ? 'No letters yet' : `Your letters: ${spelled}${asking.rightLetters === null ? '' : `. Right from the start: ${asking.rightLetters}`}`;
  const key = (letter) => `<button type="button" id="spelling-key-${escapeHtml(letter)}" data-spelling-key="${escapeHtml(letter)}" class="kid-read min-h-[48px] sm:min-h-[56px] rounded-xl sm:rounded-2xl bg-[#2b3d4d] hover:bg-[#365066] text-white text-xl sm:text-2xl font-black active:scale-95 cursor-pointer">${escapeHtml(letter)}</button>`;
  const canCheck = session.canCheck();
  return `
    ${wordPanel(shownWord(asking) + tiles(isOpen ? [...typed, { letter: '', look: 'next' }] : typed, spoken))}
    <div class="grid grid-cols-9 gap-1.5 sm:gap-2.5" role="group" aria-label="Letters">
      ${[...'abcdefghijklmnopqrstuvwxyz'].map(key).join('')}
      <button type="button" id="spelling-delete-btn" data-spelling-delete aria-label="Delete" class="min-h-[48px] sm:min-h-[56px] rounded-xl sm:rounded-2xl bg-[#4a3010] hover:bg-[#5d3d16] text-[#ffb95f] inline-flex items-center justify-center active:scale-95 cursor-pointer">${drawn('delete', 'w-6 h-6')}</button>
      ${session.extraKeys.map(key).join('')}
    </div>
    <div class="flex gap-3">
      ${session.game === 'cover' ? `<button type="button" id="spelling-look-again-btn" data-spelling-look-again class="${QUIET}" ${asking.isRight ? 'disabled' : ''}>Look again</button>` : ''}
      <button type="button" id="spelling-check-btn" data-spelling-check class="${MAIN}" ${canCheck ? '' : 'disabled'}>${session.game === 'test' ? 'Next word' : 'Check it'} ${renderIcon('arrow_forward', { className: 'text-xl' })}</button>
    </div>`;
}

function answerButton(answer, asking, index, size) {
  const isWrong = asking.wrong.includes(answer);
  const isRight = asking.isRight && answer === asking.right;
  const look = isRight ? TILE.right : isWrong ? TILE.wrong : 'bg-[#2b3d4d] hover:bg-[#365066] border-transparent text-white';
  return `<button type="button" id="spelling-answer-${index}" data-spelling-answer="${escapeHtml(answer)}" ${isWrong ? 'disabled' : ''} ${isWrong || isRight ? `aria-label="${escapeHtml(answer)}, ${isRight ? 'right' : 'not this one'}"` : ''} class="kid-read rounded-3xl border-3 ${look} ${size} font-black px-3 break-all active:scale-[0.98] transition-transform cursor-pointer">${escapeHtml(answer)}</button>`;
}

function renderMissing(asking) {
  const list = lettersOf(asking.word.text).map(({ text, markBefore }, i) => (i === asking.missingAt && !asking.isRight
    ? { letter: '', look: 'next', mark: markBefore }
    : { letter: text, look: asking.isRight ? 'right' : 'plain', mark: markBefore }));
  return `
    ${wordPanel(tiles(list, list.map(({ letter }) => letter || 'missing letter').join(', ')))}
    <div class="grid grid-cols-3 gap-3 sm:gap-4">${asking.answers.map((answer, i) => answerButton(answer, asking, i, 'min-h-[84px] sm:min-h-[116px] text-4xl sm:text-5xl')).join('')}</div>`;
}

const renderPick = (asking) => `
  ${wordPanel('', '<h2 class="font-headline text-xl sm:text-2xl font-black text-white text-center">Which one is spelled right?</h2>')}
  <div class="flex flex-col gap-3">${asking.answers.map((answer, i) => answerButton(answer, asking, i, 'min-h-[68px] sm:min-h-[84px] text-2xl sm:text-4xl')).join('')}</div>`;

function renderMixed(asking) {
  const used = asking.used.slice(0, asking.rightLetters ?? asking.used.length);
  const list = lettersOf(asking.word.text).map(({ markBefore }, i) => (i < asking.used.length
    ? { letter: asking.mixed[asking.used[i]].text, look: lookOf(asking, i), mark: markBefore, takeBack: i }
    : { letter: '', look: 'next', mark: markBefore }));
  return `
    ${wordPanel(shownWord(asking) + tiles(list))}
    <div class="${PANEL} flex flex-wrap justify-center gap-2 sm:gap-3 min-h-[104px]" role="group" aria-label="Letters">
      ${asking.mixed.map(({ text }, i) => (used.includes(i) ? '' : `<button type="button" id="spelling-letter-${i}" data-spelling-place="${i}" class="kid-read w-12 h-14 sm:w-16 sm:h-[72px] rounded-2xl bg-[#e0b0ff] hover:bg-[#ebc9ff] border-b-4 border-[#a66fce] text-[#2e1045] text-2xl sm:text-4xl font-black active:scale-95 cursor-pointer">${escapeHtml(text)}</button>`)).join('')}
    </div>
    <button type="button" id="spelling-start-over-btn" data-spelling-take-back="0" class="${QUIET}">${renderIcon('replay', { className: 'text-xl' })}Start this word over</button>`;
}

const renderLook = (asking) => `
  <section class="${PANEL} flex-1 min-h-[280px] flex flex-col items-center justify-center gap-7">
    <h2 class="kid-read text-5xl sm:text-7xl font-black text-white tracking-wide text-center break-all">${escapeHtml(asking.word.text)}</h2>
    ${hearButtons}
  </section>
  <button type="button" id="spelling-cover-btn" data-spelling-cover class="${MAIN}">Cover it!</button>`;

function renderDone(state) {
  const isTest = session.game === 'test';
  const name = hero().name || 'hero';
  const sayButton = (word) => `data-spelling-say="${escapeHtml(word.id)}" id="spelling-word-${escapeHtml(word.id)}"`;
  const missed = state.toPractice.length === 0 ? '' : isTest
    ? `<h3 class="text-lg font-black text-white">Let's practice these</h3>
      <ul class="w-full flex flex-col gap-2">${state.toPractice.map((word) => `
        <li class="rounded-2xl bg-[#22313d] pl-4 pr-2 py-1.5 flex flex-wrap items-center gap-x-3">
          <span class="kid-read text-xl sm:text-2xl font-black text-white break-all">${escapeHtml(word.text)}</span>
          <span class="ml-auto text-base font-bold text-[#ffb95f] break-all">You wrote ${escapeHtml(state.wrote.get(word.id) || '')}</span>
          <button type="button" ${sayButton(word)} aria-label="Hear ${escapeHtml(word.text)}" class="w-12 h-12 rounded-full text-white inline-flex items-center justify-center cursor-pointer">${renderIcon('volume_up', { className: 'text-2xl' })}</button>
        </li>`).join('')}</ul>`
    : `<h3 class="text-lg font-black text-white">Words to practice</h3>
      <div class="flex flex-wrap justify-center gap-2">${state.toPractice.map((word) => `<button type="button" ${sayButton(word)} aria-label="Hear ${escapeHtml(word.text)}" class="kid-read min-h-[48px] rounded-full bg-[#3b2d1a] text-[#ffb95f] px-4 text-lg font-black inline-flex items-center gap-2 break-all cursor-pointer">${renderIcon('volume_up', { className: 'text-xl' })}${escapeHtml(word.text)}</button>`).join('')}</div>`;
  const pay = (icon, amount, unit, color) => `<div class="rounded-3xl bg-[#17222b] py-4 flex items-center justify-center gap-2 ${color}">${icon}<span class="text-xl font-black">+${amount}</span><span class="text-sm font-bold text-slate-300">${unit}</span></div>`;
  const canPractice = isTest && state.practiceIn;
  return frame(isTest ? GAMES.test.name : 'Spelling Words', CHEERS[state.stars](name), `
    <section class="${PANEL} flex-1 min-h-[280px] flex flex-col items-center justify-center gap-3 text-center">
      <div role="img" aria-label="${state.stars} of 3 stars" class="flex items-end gap-2">${[1, 2, 3].map((n) => renderIcon('star', { style: `font-size:${n === 2 ? 72 : 48}px`, className: n <= state.stars ? 'text-[#ffb95f]' : 'text-[#4b5d6b]', filled: true })).join('')}</div>
      <h2 id="spelling-done-title" class="font-headline text-3xl font-black text-white">${isTest ? `You got ${state.right} of ${state.questions}!` : 'You finished it!'}</h2>
      ${isTest ? '' : `<p class="text-lg font-bold text-slate-200">Right on the first try: ${state.right} of ${state.questions}</p>`}
      ${missed}
    </section>
    ${state.earned.coins + state.earned.xp > 0 ? `<div class="grid grid-cols-2 gap-3 sm:gap-4">
      ${pay(renderIcon('toll', { filled: true }), state.earned.coins, 'coins', 'text-[#a0d2ff]')}${pay(renderIcon('bolt', { filled: true }), state.earned.xp, 'hero XP', 'text-[#e0b0ff]')}
    </div>` : '<p class="text-center text-base font-bold text-slate-300">You already earned all of today\'s learning coins. Playing still makes you stronger!</p>'}
    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
      ${isTest
    ? `${canPractice ? `<button type="button" id="spelling-practice-btn" data-spelling-practice class="${MAIN}">Practice now</button>` : ''}<button type="button" id="spelling-all-done-btn" data-spelling-back class="${canPractice ? QUIET : `${MAIN} sm:col-span-2`}">All done</button>`
    : `<button type="button" id="spelling-again-btn" data-spelling-again class="${QUIET}">${renderIcon('replay', { className: 'text-xl' })}Play again</button><button type="button" id="spelling-another-btn" data-spelling-back class="${MAIN}">Pick another game</button>`}
    </div>`);
}

function renderSession() {
  const { state, game } = session;
  if (state.step === 'done') return renderDone(state);
  if (state.step === 'none') {
    return frame(GAMES[game].name, "I'm ready to spell with you!", nothing('Not with these words', 'This game needs other words. Try another one!', `<button type="button" id="spelling-another-btn" data-spelling-back class="${QUIET}">Pick another game</button>`));
  }
  if (state.step === 'unpaid') {
    return frame(GAMES[game].name, 'Your round is finished!', nothing("Your coins aren't here yet", 'Something went wrong on the way. Your words are saved.', `<button type="button" id="spelling-pay-btn" data-spelling-pay class="${MAIN}">Try again</button><button type="button" id="spelling-another-btn" data-spelling-back class="${QUIET}">Pick another game</button>`));
  }
  if (state.step !== 'playing') return frame(GAMES[game].name, 'One moment!', `<section class="${PANEL} flex-1 min-h-[280px] flex items-center justify-center"><p role="status" class="text-xl font-black text-white">Getting your coins…</p></section>`);
  const body = state.isLooking ? renderLook(state)
    : game === 'missing' ? renderMissing(state)
      : game === 'pick' ? renderPick(state)
        : game === 'mix' ? renderMixed(state)
          : renderTyping(state);
  // A practice test has all the words, too many for dots.
  const dots = game === 'test' ? '' : `<span class="hidden sm:flex items-center gap-1.5" aria-hidden="true">${Array.from({ length: state.total }, (_, i) => `<span class="h-3 rounded-full ${i < state.at || (i === state.at && state.isRight) ? 'w-3 bg-[#54e98a]' : i === state.at ? 'w-7 bg-white' : 'w-3 bg-[#364651]'}"></span>`).join('')}</span>`;
  return frame(GAMES[game].name, petSays(game, state), body, `${dots}<span class="text-base font-bold text-slate-300 shrink-0">${state.at + 1} of ${state.total}</span>`);
}

export function renderSpellingWordsView() {
  const { id } = hero();
  if (id !== heroId) {
    abandonSession();
    heroId = id;
  }
  if (session) return renderSession();
  const spelling = kidSpelling(heroId);
  // Without a profile there can't be words: a preview, or a family that isn't connected.
  if (!spelling) return renderWords({ settings: { on: true, pastWeeks: false, games: {} }, week: null, past: [] });
  return page.name === 'past' ? renderPast(spelling) : renderWords(spelling);
}

function play(game) {
  const spelling = kidSpelling(heroId);
  const week = weekOf(spelling, page.weekId);
  if (!week) return;
  stopSession();
  const kid = heroId;
  session = startSession({
    game, spelling, week, isRealWord: isRealWord ?? null, onChange: changed,
    readKnown: () => kidSpelling(kid)?.known ?? spelling.known,
    onAnswer: (wordId, firstTry) => saveAnswer(kid, wordId, firstTry),
    onTest: (testId, answers) => saveTest(kid, week.id, testId, answers),
    pay: async (played, roundId) => {
      const earned = await payRound(kid, played, roundId);
      // The day's journey counts it, as it does the other learning games.
      if (hero().id === kid) {
        recordJourneyCompletion(store, {
          heroId: kid, kind: 'learning', taskId: `world_quiz_spelling_${played}`, title: `Spelling: ${GAMES[played].name}`,
          zone: 'Adventure Learning Games', boostExpedition: true
        });
        store.saveState(false, false, ['world_map']);
      }
      return earned;
    }
  });
  changed();
}

/** After each step of a game: draws it, says the word when it comes up, and tells how it went. */
function changed() {
  if (!session) return; // While it is being made.
  const { state, game } = session;
  redraw();
  if (state.step === 'playing') {
    const now = `${game} ${state.at} ${state.isLooking}`;
    if (now !== lastSaid) {
      lastSaid = now;
      say(state.word);
    }
    // Only what is new: a screen reader follows the kid, not the picture of the pet.
    const news = `${now} ${state.misses} ${state.isRight}`;
    if (news !== changed.last && (state.misses > 0 || state.isRight)) {
      announceStatus(petSays(game, state), { politeness: 'polite' });
      if (state.isRight) Sound.coin?.();
      else Sound.chirp?.();
    }
    changed.last = news;
  } else {
    lastSaid = '';
    if (state.step === 'done') {
      announceStatus(`${CHEERS[state.stars](hero().name || 'hero')} Right on the first try: ${state.right} of ${state.questions}`, { politeness: 'polite' });
    }
  }
}

function goBack() {
  Sound.click?.();
  if (session) {
    stopSession();
  } else if (page.name === 'words' && page.weekId !== null) {
    page = { name: 'past', weekId: null };
  } else if (page.name === 'past') {
    page = { name: 'words', weekId: null };
  } else {
    stopCompanionAudio();
    store.returnFromSubView('spelling_words');
    return;
  }
  redraw();
}

function wordOf(id) {
  const list = session ? session.words : weekOf(kidSpelling(heroId), page.weekId)?.words;
  return list?.find((word) => word.id === id);
}

const CLICKS = {
  'data-spelling-back': goBack,
  'data-spelling-past': () => {
    page = { name: 'past', weekId: null };
    redraw();
  },
  'data-spelling-week': (id) => {
    page = { name: 'words', weekId: id };
    redraw();
  },
  'data-spelling-say': (id) => {
    const word = wordOf(id);
    if (word) say(word);
  },
  'data-spelling-game': (game) => play(game),
  'data-spelling-hear': (how) => session && say(session.state.word, how === 'slowly'),
  'data-spelling-key': (key) => session?.type(key),
  'data-spelling-delete': () => session?.delete(),
  'data-spelling-check': () => session?.check(),
  'data-spelling-cover': () => session?.cover(),
  'data-spelling-look-again': () => session?.lookAgain(),
  'data-spelling-answer': (answer) => session?.pick(answer),
  'data-spelling-place': (index) => session?.place(Number(index)),
  'data-spelling-take-back': (place) => session?.takeBack(Number(place)),
  'data-spelling-pay': () => session?.pay(),
  'data-spelling-again': () => session?.again(),
  'data-spelling-practice': () => session?.practice()
};

/** A real keyboard writes too. Enter keeps doing what the focused button does. */
function onKeyDown(event) {
  if (!session || event.ctrlKey || event.metaKey || event.altKey || !['hear', 'cover', 'test'].includes(session.game)) return;
  if (event.target?.closest?.('input, textarea, select, [role="dialog"]') || document.querySelector('[aria-modal="true"]')) return;
  if (event.key === 'Backspace') session.delete();
  else if (event.key === 'Enter' && !event.target?.closest?.('button, a')) session.check();
  else if (event.key.length === 1 && (/^[a-z]$/i.test(event.key) || session.extraKeys.includes(event.key.toLowerCase()))) session.type(event.key.toLowerCase());
  else return;
  event.preventDefault();
}

export function attachSpellingWordsListeners() {
  ensureWords();
  const root = document.querySelector('[data-spelling-page]');
  for (const [name, act] of Object.entries(CLICKS)) {
    root?.querySelectorAll(`[${name}]`).forEach((button) => button.addEventListener('click', () => act(button.getAttribute(name))));
  }
}

export const subscribedSlices = Object.freeze(['spelling', 'wallet', 'heroes']);

function draw(root, { setMainContent } = {}) {
  const html = renderSpellingWordsView();
  if (typeof setMainContent === 'function') setMainContent(html);
  else if (root) root.innerHTML = html;
  attachSpellingWordsListeners();
}

export function mount(root, ctx) {
  document.removeEventListener('keydown', onKeyDown);
  document.addEventListener('keydown', onKeyDown);
  draw(root, ctx);
}

export function update(_state, changedSlices, root, ctx) {
  if (changedSlices && !subscribedSlices.some((slice) => changedSlices.has(slice))) return;
  draw(root, ctx);
}

export function unmount() {
  document.removeEventListener('keydown', onKeyDown);
  abandonSession();
}
