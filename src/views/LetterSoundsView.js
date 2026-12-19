// Letter Sounds (Pre-K): 26 big letter cards. Tap one and Rex says the letter, its sound and a
// word that starts with it ("M. M says mmm, like moon."). "Quiz me" opens Rex's Word Wall,
// whose easy level asks the same letter sounds. Data: shared/phonics.js (works offline).
import { store } from '../state/store.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { renderIcon } from '../utils/icon.js';
import { speakCompanion, stopCompanionAudio } from '../services/voiceService.js';
import { Sound } from '../audio/sfx.js';
import { LETTER_SOUNDS, letterSpeech } from '../../shared/phonics.js';
import { LETTER_SOUNDS_STANDARDS } from '../services/adaptiveMasteryEngine.js';
import { announceStatus } from '../utils/ariaControls.js';

// Explorer Palette accents: aero cyan, emerald, solar amber, quantum mint, oceanic cobalt, thunder gold (zero pink/purple)
const COLORS = ['#00d2ff', '#2ecc71', '#f39c12', '#00f5d4', '#2980b9', '#f1c40f'];
let selected = null;
let selectedHeroId = null;

export function abandonSession() {
  selected = null;
  selectedHeroId = null;
  stopCompanionAudio();
}

export function resetSession(_reason = 'reset') {
  abandonSession();
}

export function renderLetterSoundsView() {
  const hero = store.getState().selectedHero || {};
  const activeHeroId = hero?.id || null;
  if (selectedHeroId && activeHeroId && selectedHeroId !== activeHeroId) {
    selected = null;
    selectedHeroId = null;
  }
  const practiced = new Set(Array.isArray(hero.practicedLetters) ? hero.practicedLetters : []);
  const card = LETTER_SOUNDS.find((c) => c.letter === selected) || null;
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
          </div>
          <p class="text-sm font-bold text-slate-300 mt-0.5">Tap a letter, ${escapeHtml(hero.name || 'hero')}! Rex will say its sound.</p>
        </div>
        <button type="button" data-letters-quiz class="px-5 py-2.5 rounded-xl bg-linear-to-r from-[#00d2ff] to-[#2ecc71] text-slate-950 font-headline font-black text-sm shrink-0 shadow-lg border-b-4 border-[#00677f]/50 active:scale-95 transition-transform">Quiz me! 🦖</button>
      </div>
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
      <div class="grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-9 gap-2.5">
        ${LETTER_SOUNDS.map((c, i) => {
          const isPracticed = practiced.has(c.letter);
          const color = COLORS[i % COLORS.length];
          return `
        <button type="button" data-letter="${c.letter}"
          class="relative kid-read min-h-[88px] rounded-2xl border-2 p-2 flex flex-col items-center justify-center gap-0.5 active:scale-95 transition-transform ${c.letter === selected ? 'ring-3 ring-white shadow-lg scale-[1.02]' : ''}"
          style="background:${color}1f;border-color:${color}99">
          ${isPracticed ? `
          <span data-letter-practiced="${c.letter}" class="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-[#2ecc71] text-slate-950 flex items-center justify-center shadow-xs" aria-hidden="true">
            <svg viewBox="0 0 16 16" class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5 6.5 11.5 12.5 4.5"/></svg>
          </span>` : ''}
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
  document.querySelector('[data-letters-quiz]')?.addEventListener('click', () => {
    Sound.click?.();
    store.navigate('world_map', { gameId: 'rex_word_wall' });
  });
}
