// Letter Sounds (Pre-K): 26 big letter cards. Tap one and Rex says the letter, its sound and a
// word that starts with it ("M. M says mmm, like moon."). "Quiz me" opens Rex's Word Wall,
// whose easy level asks the same letter sounds. Data: shared/phonics.js (works offline).
import { store } from '../state/store.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { getCompanionCopy } from '../utils/userCopy.js';
import { renderIcon } from '../utils/icon.js';
import { speakCompanion, stopCompanionAudio } from '../services/voiceService.js';
import { Sound } from '../audio/sfx.js';
import { LETTER_SOUNDS, letterSpeech } from '../../shared/phonics.js';
import { LETTER_SOUNDS_STANDARDS, getSkillRecord } from '../services/adaptiveMasteryEngine.js';
import { announceStatus } from '../utils/ariaControls.js';

// Explorer Palette accents: aero cyan, emerald, solar amber, quantum mint, oceanic cobalt, thunder gold (zero pink/purple)
const COLORS = ['#00d2ff', '#2ecc71', '#f39c12', '#00f5d4', '#2980b9', '#f1c40f'];
let selected = null;
let selectedHeroId = null;
let checkIndex = 0;
let checkMissedCount = 0;
let checkStatus = 'idle'; // 'idle' | 'wrong' | 'correct'
let checkFeedback = '';

function resetSoundCheck() {
  checkMissedCount = 0;
  checkStatus = 'idle';
  checkFeedback = '';
}

function getSoundCheckPrompt(idx = checkIndex) {
  const safeIdx = ((idx % LETTER_SOUNDS.length) + LETTER_SOUNDS.length) % LETTER_SOUNDS.length;
  const target = LETTER_SOUNDS[safeIdx];
  const d1 = LETTER_SOUNDS[(safeIdx + 7) % LETTER_SOUNDS.length];
  const d2 = LETTER_SOUNDS[(safeIdx + 15) % LETTER_SOUNDS.length];
  const standard = idx % 2 === 0
    ? (LETTER_SOUNDS_STANDARDS[1] || 'RF.K.3.a')
    : (LETTER_SOUNDS_STANDARDS[0] || 'RF.K.1.d');
  const slot = idx % 3;
  const options = [d1, d2];
  options.splice(slot, 0, target);
  const question = standard === 'RF.K.3.a'
    ? `Which letter says "${target.say}", like ${target.emoji} ${target.word}?`
    : `Find the letter ${target.letter} ${target.letter.toLowerCase()} for ${target.emoji} ${target.word}!`;
  return {
    standard,
    target,
    options,
    question,
    hint: `${target.word} starts with ${target.letter}. ${target.letter} says "${target.say}"!`
  };
}

export function abandonSession() {
  selected = null;
  selectedHeroId = null;
  checkIndex = 0;
  resetSoundCheck();
  stopCompanionAudio();
}

export function resetSession() {
  abandonSession();
}

if (typeof store.onHeroSwitch === 'function') {
  store.onHeroSwitch(() => {
    resetSession('hero_switch');
  });
}

export function renderLetterSoundsView() {
  const hero = store.getState().selectedHero || {};
  const activeHeroId = hero?.id || null;
  if (selectedHeroId && activeHeroId && selectedHeroId !== activeHeroId) {
    selected = null;
    selectedHeroId = null;
    checkIndex = 0;
    resetSoundCheck();
  }
  const practiced = new Set(Array.isArray(hero.practicedLetters) ? hero.practicedLetters : []);
  const progress = store.getHeroGameProgress(hero?.id);
  const autoAdaptive = store.isHeroAutoAdaptive(hero?.id);
  const readingTier = store.getEffectiveDifficulty(hero?.id, 'reading');
  const now = Date.now();

  const letterNamesRec = getSkillRecord(progress, 'RF.K.1.d');
  const letterSoundsRec = getSkillRecord(progress, 'RF.K.3.a');
  const isDue = (rec) => (rec.nr > 0 && rec.nr <= now) || (rec.a > 0 && rec.m < 65);
  const rf1Due = isDue(letterNamesRec);
  const rf3Due = isDue(letterSoundsRec);
  const phonicsNeedsFocus = autoAdaptive && (rf1Due || rf3Due || letterNamesRec.m < 65 || letterSoundsRec.m < 65);
  const phonicsAvgMastery = Math.round((letterNamesRec.m + letterSoundsRec.m) / 2);

  // When Auto-Adaptive is enabled and some letters are already practiced, surface unpracticed letters first
  const orderedCards = autoAdaptive && practiced.size > 0 && practiced.size < LETTER_SOUNDS.length
    ? [
        ...LETTER_SOUNDS.filter((c) => !practiced.has(c.letter)),
        ...LETTER_SOUNDS.filter((c) => practiced.has(c.letter))
      ]
    : LETTER_SOUNDS;

  const card = LETTER_SOUNDS.find((c) => c.letter === selected) || null;
  const soundCheck = getSoundCheckPrompt(checkIndex);
  return `
    <div class="p-4 sm:p-6 flex flex-col gap-4" data-letter-sounds>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div class="flex flex-wrap items-center gap-2.5">
            <h1 class="font-headline text-2xl sm:text-3xl font-black text-white">Letter Sounds</h1>
            <span data-letters-practiced-count class="inline-flex items-center gap-1.5 rounded-full bg-[#2ecc71]/20 text-[#2ecc71] border border-[#2ecc71]/40 px-3 py-1 text-xs font-black">
              ${renderIcon('check_circle', { className: 'text-sm', filled: true })}
              ${practiced.size} / 26 practiced
            </span>
            <span data-letters-tier class="inline-flex items-center rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/40 px-2.5 py-0.5 text-[10px] font-black uppercase">
              READING TIER: ${escapeHtml(readingTier.toUpperCase())}
            </span>
          </div>
          <p class="text-sm font-bold text-slate-300 mt-0.5">Tap a letter, ${escapeHtml(hero.name || 'hero')}! ${getCompanionCopy(store.getActivePet?.()).shortNameHtml} will say its sound.</p>
        </div>
        <button type="button" data-letters-quiz class="min-h-[44px] px-5 py-2.5 rounded-xl bg-linear-to-r from-[#00d2ff] to-[#2ecc71] text-slate-950 font-headline font-black text-sm shrink-0 shadow-lg border-b-4 border-[#00677f]/50 active:scale-95 transition-transform cursor-pointer">Quiz me! ${getCompanionCopy(store.getActivePet?.()).emojiHtml}</button>
      </div>
      ${phonicsNeedsFocus ? `
      <div data-phonics-focus-banner class="rounded-2xl bg-[#0f2334] border-2 ${rf1Due || rf3Due ? 'border-amber-400/60' : 'border-cyan-400/50'} px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-3 min-w-0">
          <div class="w-10 h-10 rounded-xl ${rf1Due || rf3Due ? 'bg-amber-500/15 text-amber-300 border-amber-400/40' : 'bg-cyan-500/15 text-cyan-300 border-cyan-400/40'} border flex items-center justify-center shrink-0">
            ${renderIcon('school', { className: 'text-xl' })}
          </div>
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-[10px] font-black uppercase tracking-wider ${rf1Due || rf3Due ? 'text-amber-300' : 'text-cyan-300'}">
                ${rf1Due || rf3Due ? 'Phonics Due for Review' : 'Phonics Focus'}
              </span>
              <span class="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-slate-800 text-emerald-300 border border-emerald-500/30">
                RF.K.1.d &amp; RF.K.3.a · ${phonicsAvgMastery}%
              </span>
            </div>
            <p class="text-xs font-bold text-slate-300 mt-0.5">
              ${practiced.size < 26 ? `${26 - practiced.size} unpracticed letters highlighted first — tap a letter or jump into a phonics quiz!` : 'All 26 letters explored — take a quick phonics quiz to boost mastery!'}
            </p>
          </div>
        </div>
        <button type="button" data-letters-quiz class="min-h-[44px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-headline font-black text-xs shrink-0 active:scale-95 transition-transform cursor-pointer">
          Targeted Phonics Quiz
        </button>
      </div>` : ''}
      ${card ? `
      <div class="rounded-3xl bg-slate-900/80 border-2 border-[#f39c12]/80 p-5 flex flex-wrap items-center justify-between gap-5 shadow-md" data-letter-focus="${card.letter}">
        <div class="flex items-center gap-5">
          <div class="kid-read text-6xl sm:text-7xl font-black text-white leading-none min-w-[88px] text-center">${card.letter}${card.letter.toLowerCase()}</div>
          <div class="flex items-center gap-4">
            <div class="w-16 h-16 rounded-2xl bg-slate-800/90 border border-[#f39c12]/40 flex items-center justify-center text-4xl shrink-0" aria-hidden="true">${card.emoji}</div>
            <div class="flex flex-col gap-0.5">
              <div class="kid-read text-2xl font-black text-[#f39c12] leading-tight">${escapeHtml(card.word)}</div>
              <div class="text-base sm:text-lg font-bold text-slate-300">${card.letter} says <span class="kid-read text-white">${escapeHtml(card.say)}</span></div>
            </div>
          </div>
        </div>
        <button type="button" data-letter-replay="${card.letter}" class="inline-flex items-center gap-2 rounded-xl bg-slate-800/90 hover:bg-slate-700/90 text-[#f39c12] border border-[#f39c12]/50 px-4 py-2.5 text-sm font-black active:scale-95 transition-transform">
          ${renderIcon('volume_up', { className: 'text-lg' })}
          <span>Hear Sound</span>
        </button>
      </div>` : ''}
      <section data-letter-sound-check data-check-standard="${escapeHtml(soundCheck.standard)}" data-check-target="${soundCheck.target.letter}" class="rounded-2xl sm:rounded-3xl bg-[#0f2334] border-2 border-cyan-400/50 p-4 flex flex-col gap-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-xs font-black uppercase tracking-wider text-cyan-300">Sound-Match Check</span>
            <span class="text-[10px] font-black px-2 py-0.5 rounded-full bg-slate-800 text-emerald-300 border border-emerald-500/30">${escapeHtml(soundCheck.standard)}</span>
          </div>
          <div class="flex items-center gap-2">
            <button type="button" data-letter-check-hear class="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-400/40 font-headline font-black text-xs active:scale-95 cursor-pointer">
              ${renderIcon('volume_up', { className: 'text-base' })}
              <span>Hear Clue</span>
            </button>
            ${checkStatus === 'correct' ? `<button type="button" data-letter-check-next class="min-h-[44px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-headline font-black text-xs active:scale-95 cursor-pointer">Next Sound →</button>` : ''}
          </div>
        </div>
        <p class="kid-read text-sm sm:text-base font-extrabold text-white">${escapeHtml(soundCheck.question)}</p>
        <div class="flex flex-wrap gap-2.5">
          ${soundCheck.options.map((opt) => `
          <button type="button" data-letter-check-option="${opt.letter}" data-check-standard="${escapeHtml(soundCheck.standard)}" data-check-target="${soundCheck.target.letter}" class="kid-read min-h-[44px] min-w-[76px] px-4 py-2 rounded-xl border-2 font-headline font-black text-base active:scale-95 transition-transform cursor-pointer ${checkStatus === 'correct' && opt.letter === soundCheck.target.letter ? 'bg-emerald-500 text-slate-950 border-emerald-300' : 'bg-[#162b3f] hover:bg-[#1d3750] text-white border-cyan-400/50'}">${opt.letter} ${opt.letter.toLowerCase()}</button>`).join('')}
        </div>
        ${checkFeedback ? `<p data-letter-check-feedback role="status" aria-live="polite" class="text-xs font-bold ${checkStatus === 'correct' ? 'text-emerald-300' : 'text-amber-300'}">${escapeHtml(checkFeedback)}</p>` : ''}
      </section>
      <div class="grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-9 gap-2.5">
        ${orderedCards.map((c, i) => {
          const isPracticed = practiced.has(c.letter);
          const isHighlighted = autoAdaptive && !isPracticed && practiced.size > 0;
          const color = COLORS[i % COLORS.length];
          return `
        <button type="button" data-letter="${c.letter}" ${!isPracticed ? 'data-letter-unpracticed="true"' : ''}
          class="relative kid-read min-h-[88px] rounded-2xl border-2 p-2 flex flex-col items-center justify-center gap-0.5 active:scale-95 transition-transform ${c.letter === selected ? 'ring-3 ring-white shadow-lg scale-[1.02]' : isHighlighted ? 'ring-2 ring-amber-400/70' : ''}"
          style="background:${color}1f;border-color:${color}99">
          ${isPracticed ? `
          <span data-letter-practiced="${c.letter}" class="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-[#2ecc71] text-slate-950 flex items-center justify-center shadow-xs" aria-hidden="true">
            <svg viewBox="0 0 16 16" class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5 6.5 11.5 12.5 4.5"/></svg>
          </span>` : isHighlighted ? `
          <span class="absolute top-1.5 right-1.5 w-2.5 h-2.5 rounded-full bg-amber-400 shadow-xs" aria-hidden="true"></span>` : ''}
          <span class="text-3xl sm:text-4xl font-black text-white leading-none">${c.letter}<span class="text-2xl sm:text-3xl">${c.letter.toLowerCase()}</span></span>
          <span class="text-lg leading-none mt-0.5" aria-hidden="true">${c.emoji}</span>
          <span class="text-[11px] font-bold text-slate-300 leading-tight">${escapeHtml(c.word)}</span>${isPracticed ? '<span class="sr-only">, practiced</span>' : ''}
        </button>`;
        }).join('')}
      </div>
    </div>`;
}

export function attachLetterSoundsListeners() {
  document.querySelectorAll('[data-letter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const card = LETTER_SOUNDS.find((c) => c.letter === btn.getAttribute('data-letter'));
      if (!card) return;
      Sound.click?.();
      selected = card.letter;
      selectedHeroId = store.getState().selectedHero?.id || null;
      store.recordPracticeExposure({
        skillKeys: LETTER_SOUNDS_STANDARDS,
        kind: 'letter',
        itemId: card.letter
      });
      const speech = letterSpeech(card);
      speakCompanion(speech, { petId: 'rex' });
      announceStatus(speech, { politeness: 'polite' });
      const saved = store.recordLetterPractice(card.letter);
      if (!saved) store.notify();
    });
  });
  document.querySelector('[data-letter-replay]')?.addEventListener('click', (e) => {
    const letter = e.currentTarget.getAttribute('data-letter-replay');
    const card = LETTER_SOUNDS.find((c) => c.letter === letter);
    if (!card) return;
    Sound.click?.();
    const speech = letterSpeech(card);
    speakCompanion(speech, { petId: 'rex' });
    announceStatus(speech, { politeness: 'polite' });
  });
  document.querySelectorAll('[data-letters-quiz]').forEach((btn) => {
    btn.addEventListener('click', () => {
      Sound.click?.();
      store.navigate('world_map', { gameId: 'rex_word_wall' });
    });
  });

  document.querySelector('[data-letter-check-hear]')?.addEventListener('click', () => {
    Sound.click?.();
    const prompt = getSoundCheckPrompt(checkIndex);
    const clueSpeech = `${prompt.target.say}, like ${prompt.target.word}.`;
    speakCompanion(clueSpeech, { petId: 'rex' });
    announceStatus(clueSpeech, { politeness: 'polite' });
  });

  document.querySelectorAll('[data-letter-check-option]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const heroId = store.getState().selectedHero?.id || null;
      selectedHeroId = heroId;
      const prompt = getSoundCheckPrompt(checkIndex);
      const chosen = btn.getAttribute('data-letter-check-option');
      if (chosen === prompt.target.letter) {
        const firstTryCorrect = checkMissedCount === 0;
        store.recordSkillAttempt({
          skillKey: prompt.standard,
          firstTryCorrect,
          missedCount: checkMissedCount,
          heroId
        });
        checkStatus = 'correct';
        checkFeedback = firstTryCorrect
          ? `Super! ${prompt.target.letter} says "${prompt.target.say}", like ${prompt.target.word}!`
          : `You found ${prompt.target.letter}! Great job!`;
        Sound.coin?.();
      } else {
        checkMissedCount += 1;
        store.recordSkillAttempt({
          skillKey: prompt.standard,
          firstTryCorrect: false,
          missedCount: 1,
          heroId
        });
        checkStatus = 'wrong';
        checkFeedback = prompt.hint;
        Sound.chirp?.();
      }
      store.notify();
    });
  });

  document.querySelector('[data-letter-check-next]')?.addEventListener('click', () => {
    Sound.click?.();
    checkIndex += 1;
    resetSoundCheck();
    store.notify();
  });
}
