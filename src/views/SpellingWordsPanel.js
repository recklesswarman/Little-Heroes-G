// Parent Admin Portal > Family & Habits > Spelling Words.
//
// Each kid's words from school: this week's list, past weeks, the practice tests, and which games are
// on. Boards 379 to 389 of the approved sketch (docs/sketches/spelling-words), with the texts of the
// Android app's pages (android/feature/spelling). The rules are in shared/spelling.js, and only the
// ledger changes a list (saveSpelling). What a parent types is always escaped.
import { store } from '../state/store.js';
import { Sound } from '../audio/sfx.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { renderIcon } from '../utils/icon.js';
import { announceStatus } from '../utils/liveAnnouncer.js';
import { modalDialogAttrs, registerModalDismissHandler } from '../utils/modalDialogA11y.js';
import { clearParentPortalFormDirty, markParentPortalFormDirty } from '../utils/parentPortalDirtyState.js';
import { speakCompanion, stopCompanionAudio } from '../services/voiceService.js';
import {
  MAX_HINT_LENGTH, MAX_WEEK_WORDS, MAX_WORD_LENGTH, ROUND_WORDS,
  cleanSpellingHint, cleanSpellingWord, parseSpellingWords, spellingKey
} from '../../shared/spelling.js';
import { kidSpelling, saveSpelling } from '../spelling/spellingService.js';

export const SPELLING_FORM_ID = 'spelling-words';
const SLOW_MS = 10_000;

const GAMES = [
  { key: 'hear', icon: 'volume_up', title: 'Hear and Spell' },
  { key: 'missing', icon: 'edit', title: 'Missing Letter' },
  { key: 'mix', icon: 'swap_horiz', title: 'Mixed-up Letters' },
  { key: 'cover', icon: 'visibility_off', title: 'Look, Cover, Spell' },
  { key: 'pick', icon: 'check', title: 'Which One Is Right?', detail: 'Also shows wrong spellings.' },
  { key: 'test', icon: 'checklist', title: 'Practice Test', detail: 'All words, without help.' }
];
const STATES = {
  new: ['New', 'bg-surface-container-highest text-on-surface-variant'],
  practice: ['Needs practice', 'bg-tertiary/20 text-tertiary'],
  getting: ['Getting there', 'bg-secondary/20 text-secondary'],
  knows: ['Knows it', 'bg-primary/20 text-primary']
};

const CARD = 'bg-surface-container rounded-3xl p-4 sm:p-6 border-2 border-surface-container-highest card-shadow flex flex-col gap-4';
const BUTTON = 'min-h-[48px] px-4 py-2.5 rounded-xl font-headline font-black text-sm inline-flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98] transition-transform disabled:opacity-50 disabled:cursor-default';
const MAIN = `${BUTTON} bg-primary text-on-primary`;
const BLUE = `${BUTTON} bg-secondary text-on-secondary`;
const QUIET = `${BUTTON} bg-surface-container-highest text-inverse-surface`;
const ROUND = 'w-11 h-11 shrink-0 rounded-full inline-flex items-center justify-center hover:bg-surface-container-highest cursor-pointer disabled:opacity-50 disabled:cursor-default';
const FIELD = 'w-full bg-surface rounded-xl border-2 border-secondary-container px-3 py-2 text-base text-inverse-surface min-h-[48px]';

const START = { page: 'week', kidId: null, weekId: null, dialog: null, problem: '', busy: false, draft: '', taken: [], forKids: [] };
let ui = { ...START };
let waitingSince = 0;
let slowTimer = null;

const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const listed = (words) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')}${words.length > 2 ? ',' : ''} and ${words.at(-1)}`);
/** "garden, bridge, planet and 7 more". */
const someOf = (words) => (words.length > 4 ? `${words.slice(0, 3).join(', ')} and ${words.length - 3} more` : listed(words));

const dayName = (ms) => new Date(ms).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
const clockTime = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
function dayWords(ms, now = Date.now()) {
  const midnight = (at) => new Date(at).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(now) - midnight(ms)) / 86_400_000);
  if (days === 0) return 'today';
  if (days === 1) return 'yesterday';
  return days > 1 && days < 7 ? new Date(ms).toLocaleDateString('en-US', { weekday: 'long' }) : dayName(ms);
}
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

const kidsOf = () => (store.getState().heroes || []).filter((hero) => hero?.id);
const kidOf = (kids) => kids.find(({ id }) => id === ui.kidId) ?? kids[0];
const weekWords = (spelling) => spelling?.week?.words ?? [];

function redraw() {
  store.notify(['parent_portal']);
}

function go(page, more = {}) {
  stopCompanionAudio();
  clearParentPortalFormDirty(SPELLING_FORM_ID);
  ui = { ...ui, page, dialog: null, problem: '', draft: '', taken: [], ...more };
  redraw();
  // A new page starts at its top, also for someone who listens to it.
  const title = document.getElementById?.('spelling-panel-title');
  title?.focus?.({ preventScroll: true });
}

/** Called when the Parent Portal closes, so that it opens on this week's words again. */
export function resetSpellingPanel() {
  clearTimeout(slowTimer);
  slowTimer = null;
  waitingSince = 0;
  ui = { ...START };
}

function openDialog(dialog) {
  stopCompanionAudio();
  // While it is open, news from another device must not draw it again under the parent's hands.
  markParentPortalFormDirty(SPELLING_FORM_ID);
  ui = { ...ui, dialog, problem: '' };
  redraw();
}

function closeDialog() {
  if (!ui.dialog || ui.busy) return Boolean(ui.dialog);
  stopCompanionAudio();
  clearParentPortalFormDirty(SPELLING_FORM_ID);
  ui = { ...ui, dialog: null, problem: '' };
  redraw();
  return true;
}

function problemWords(err) {
  const code = String(err?.code || '').replace(/^functions\//, '');
  const text = String(err?.message || '');
  if (/at most \d+ words/.test(text)) return `Nothing changed. A week has at most ${MAX_WEEK_WORDS} words.`;
  if (code === 'not-found') return 'Nothing changed. Someone removed it in the meantime.';
  if (code === 'already-exists') return 'That word is on the list already.';
  if (code === 'resource-exhausted') return 'Too many tries. Wait a little and try again.';
  if (code === 'permission-denied' || code === 'unauthenticated') return 'Nothing changed. Lock the Parent Portal, then enter your PIN again to make changes.';
  if (['unavailable', 'deadline-exceeded', 'internal'].includes(code) || /network|offline|failed to fetch/i.test(text)) return 'Nothing changed. Check the internet connection and try again.';
  return 'Nothing changed. Try again.';
}

/** One change at a time. `done` runs once it is saved. */
async function change(op, args, done) {
  if (ui.busy) return;
  Sound.click?.();
  ui = { ...ui, busy: true, problem: '' };
  redraw();
  try {
    await saveSpelling(op, args);
    ui = { ...ui, busy: false };
    done?.();
    redraw();
  } catch (err) {
    ui = { ...ui, busy: false, problem: problemWords(err) };
    redraw();
    announceStatus(ui.problem, { politeness: 'assertive' });
  }
}

/** With the hint after it, as the kid hears it. By the device's own voice, so that it is sent nowhere. */
function hear(text, hint = '') {
  if (typeof window === 'undefined' || !window.speechSynthesis) {
    ui = { ...ui, problem: 'This device has no voice to read with.' };
    redraw();
    return;
  }
  speakCompanion(hint ? `${text}. ${hint}` : text, { engine: 'web-speech', isParentText: true });
}

// ---------------------------------------------------------------- Parts

const problem = () => (ui.problem ? `<p id="spelling-problem" role="alert" class="rounded-2xl bg-error/15 border-2 border-error/50 text-inverse-surface text-sm font-bold px-4 py-3">${escapeHtml(ui.problem)}</p>` : '');
const heading = (text, n = null) => `<h3 class="px-1 font-headline text-base font-black text-inverse-surface flex items-center justify-between"><span>${text}</span>${n === null ? '' : `<span class="text-sm text-on-surface-variant">${n}</span>`}</h3>`;
const hint = (text) => `<p class="px-1 text-sm text-on-surface-variant font-medium">${text}</p>`;
const share = (part, all) => `<div class="h-2.5 rounded-full bg-surface-container-highest overflow-hidden" aria-hidden="true"><div class="h-full rounded-full bg-primary" style="width:${Math.round((100 * part) / Math.max(1, all))}%"></div></div>`;
const rows = (list) => `<div class="bg-surface-container rounded-3xl px-3 sm:px-5 border-2 border-surface-container-highest card-shadow divide-y divide-surface-container-highest">${list.join('')}</div>`;

const openRow = ({ id, icon, title, detail = '', data }) => `
  <button type="button" id="${id}" ${data} class="w-full min-h-[60px] py-3 flex items-center gap-3 text-left cursor-pointer">
    ${renderIcon(icon, { className: 'text-xl text-secondary shrink-0' })}
    <span class="flex-1 min-w-0"><span class="block font-headline text-sm font-black text-inverse-surface">${title}</span>${detail ? `<span class="block text-sm text-on-surface-variant">${detail}</span>` : ''}</span>
    ${renderIcon('chevron_right', { className: 'text-xl text-on-surface-variant shrink-0' })}
  </button>`;

function switchRow({ id, icon, title, detail = '', on, data }) {
  return `
  <button type="button" id="${id}" role="switch" aria-checked="${on}" ${data} ${ui.busy ? 'aria-disabled="true"' : ''} class="w-full min-h-[60px] py-3 flex items-center gap-3 text-left cursor-pointer aria-disabled:opacity-60">
    ${renderIcon(icon, { className: 'text-xl text-secondary shrink-0' })}
    <span class="flex-1 min-w-0"><span class="block font-headline text-sm font-black text-inverse-surface">${title}</span>${detail ? `<span class="block text-sm text-on-surface-variant">${detail}</span>` : ''}</span>
    <span aria-hidden="true" class="w-12 h-7 shrink-0 rounded-full border-2 p-0.5 flex transition-colors ${on ? 'bg-primary border-primary justify-end' : 'bg-surface-container-highest border-outline justify-start'}"><span class="w-5 h-5 rounded-full ${on ? 'bg-on-primary' : 'bg-outline'}"></span></span>
  </button>`;
}

function kidPicker(kids, kid, data = 'data-spelling-kid', label = 'Kid') {
  if (kids.length < 2) return '';
  return `<div role="group" aria-label="${label}" class="flex flex-wrap gap-2">${kids.map(({ id, name }) => `
    <button type="button" id="${data}-${escapeHtml(id)}" ${data}="${escapeHtml(id)}" aria-pressed="${id === kid.id}" class="flex-1 sm:flex-none min-w-[8rem] min-h-[48px] px-5 rounded-2xl font-headline font-black text-sm border-2 cursor-pointer ${id === kid.id ? 'border-tertiary bg-surface-container-high text-inverse-surface' : 'border-surface-container-highest bg-surface-container text-on-surface-variant'}">${escapeHtml(name)}</button>`).join('')}</div>`;
}

const known = (title, words, week) => `
  <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
    <h3 class="font-headline text-lg font-black text-inverse-surface">${title}</h3>
    <p class="text-sm font-bold text-primary">${words}</p>
  </div>
  ${share(week.knows, week.words.length)}`;

const wordRows = (words) => rows(words.map((word) => {
  const [state, look] = STATES[word.state];
  const text = escapeHtml(word.text);
  return `
  <div class="py-1.5 flex items-center gap-2" data-spelling-row="${escapeHtml(word.id)}">
    <button type="button" id="spelling-hear-${escapeHtml(word.id)}" data-spelling-hear="${escapeHtml(word.id)}" aria-label="Hear ${text}" class="${ROUND} text-secondary">${renderIcon('volume_up', { className: 'text-xl' })}</button>
    <span class="flex-1 min-w-0"><span class="block font-headline text-base font-black text-inverse-surface break-words">${text}</span>${word.hint ? `<span class="block text-xs text-on-surface-variant break-words">${escapeHtml(word.hint)}</span>` : ''}</span>
    <span class="shrink-0 rounded-lg px-2 py-1 text-xs font-black ${look}">${state}</span>
    <button type="button" id="spelling-change-${escapeHtml(word.id)}" data-spelling-change="${escapeHtml(word.id)}" aria-label="Change ${text}" class="${ROUND} text-on-surface-variant">${renderIcon('edit', { className: 'text-lg' })}</button>
  </div>`;
}));

const screen = (title, body, { back = true } = {}) => `
  <section id="spelling-words-tab" data-spelling-panel="${ui.page}" class="flex flex-col gap-4 animate-fade-in">
    <div class="flex items-center gap-2">
      ${back ? `<button type="button" id="spelling-panel-back" data-spelling-panel-back aria-label="Back" class="${ROUND} bg-surface-container-highest text-inverse-surface">${renderIcon('arrow_back', { className: 'text-xl' })}</button>` : ''}
      <h2 id="spelling-panel-title" tabindex="-1" class="font-headline text-xl font-black text-secondary">${title}</h2>
    </div>
    ${body}
  </section>`;

// ---------------------------------------------------------------- Pages

function weekPage(kids, kid, spelling) {
  const words = weekWords(spelling);
  const name = escapeHtml(kid.name);
  const [last] = spelling.tests;
  const right = (test) => test.answers.filter(({ isRight }) => isRight).length;
  const others = kids.filter(({ id }) => id !== kid.id);
  const pastWords = spelling.past.reduce((sum, week) => sum + week.words.length, 0);
  const more = rows([
    ...(words.length > 0 || last ? [openRow({
      id: 'spelling-open-test', icon: 'checklist', title: 'Practice test', data: 'data-spelling-open="test"',
      detail: last ? `${capital(dayWords(last.at))}: ${right(last)} of ${last.answers.length} right` : 'Not taken yet'
    })] : []),
    openRow({ id: 'spelling-open-past', icon: 'history', title: 'Past weeks', data: 'data-spelling-open="past"', detail: spelling.past.length === 0 ? 'None yet' : `${count(spelling.past.length, 'week')}, ${count(pastWords, 'word')}` }),
    ...(words.length > 0 && others.length > 0 ? [openRow({ id: 'spelling-open-copy', icon: 'content_copy', title: others.length === 1 ? `Copy this list to ${escapeHtml(others[0].name)}` : 'Copy this list to another kid', data: 'data-spelling-ask="copy"' })] : []),
    openRow({ id: 'spelling-open-settings', icon: 'settings', title: 'Games and settings', data: 'data-spelling-open="settings"' })
  ]);
  const add = (look) => `<button type="button" id="spelling-add-btn" data-spelling-open="add" class="${MAIN} ${look}">Add words</button>`;
  const body = words.length === 0 ? `
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
      <div class="${CARD}">
        <h3 class="font-headline text-lg font-black text-inverse-surface">No words for this week</h3>
        <p class="text-sm text-on-surface-variant font-medium">Add the words from school. The kids' games use them.</p>
        ${add('w-full')}
      </div>
      ${more}
    </div>` : `
    <div class="grid grid-cols-1 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-4 items-start">
      <div class="flex flex-col gap-4 min-w-0">
        <div class="${CARD}">
          ${known('This week', `${name} knows ${spelling.week.knows} of ${words.length}`, spelling.week)}
          <div class="grid grid-cols-2 gap-3">
            ${add('')}
            <button type="button" id="spelling-new-week-btn" data-spelling-ask="new" class="${BLUE}" ${ui.busy ? 'disabled' : ''}>${renderIcon('autorenew', { className: 'text-lg' })}New week</button>
          </div>
        </div>
        ${wordRows(words)}
      </div>
      ${more}
    </div>`;
  return screen('Spelling words', `${kidPicker(kids, kid)}${ui.dialog ? '' : problem()}${body}`, { back: false });
}

/** What of the draft will be added. A word that was taken out stays out while the parent types on. */
function found() {
  const { words, refused } = parseSpellingWords(ui.draft);
  return { words: words.filter((word) => !ui.taken.includes(spellingKey(word))), refused };
}

/** The kids whose list would get too long. */
function tooFull(words, kids) {
  return kids.filter(({ id }) => ui.forKids.includes(id)).filter(({ id }) => {
    const all = new Set([...weekWords(kidSpelling(id)).map(({ text }) => text), ...words].map(spellingKey));
    return all.size > MAX_WEEK_WORDS;
  });
}

function foundHtml(kids) {
  const { words, refused } = found();
  const full = tooFull(words, kids);
  return `
    ${refused.length ? `<p class="rounded-2xl bg-error/15 border-2 border-error/50 text-inverse-surface text-sm font-bold px-4 py-3 break-words">These can't be used: ${escapeHtml(someOf(refused.map((each) => each.slice(0, 40))))}. A word has only letters, no spaces, and at most ${MAX_WORD_LENGTH} of them.</p>` : ''}
    ${full.length ? `<p class="rounded-2xl bg-error/15 border-2 border-error/50 text-inverse-surface text-sm font-bold px-4 py-3">A week has at most ${MAX_WEEK_WORDS} words. ${escapeHtml(listed(full.map(({ name }) => name)))} would have more.</p>` : ''}
    ${words.length ? `
    ${heading(`${count(words.length, 'word')} found`)}
    <div class="flex flex-wrap gap-2">${words.map((word) => `<button type="button" data-spelling-take-out="${escapeHtml(word)}" aria-label="Take out ${escapeHtml(word)}" class="min-h-[44px] max-w-full rounded-full bg-surface-container-highest text-inverse-surface pl-4 pr-3 font-bold text-sm inline-flex items-center gap-2 cursor-pointer break-all">${escapeHtml(word)}${renderIcon('close', { className: 'text-base' })}</button>`).join('')}</div>` : ''}`;
}

const canAdd = (kids) => {
  const { words } = found();
  return !ui.busy && words.length > 0 && ui.forKids.length > 0 && tooFull(words, kids).length === 0;
};
const addLabel = () => {
  const { length } = found().words;
  return length ? `Add ${count(length, 'word')}` : 'Add words';
};

function addPage(kids) {
  return screen('Add words', `
    ${problem()}
    <form id="spelling-add-form" class="${CARD}">
      <label for="spelling-add-text" class="font-headline text-sm font-black text-inverse-surface">Type or paste the words</label>
      <textarea id="spelling-add-text" rows="5" maxlength="4000" autocapitalize="none" autocomplete="off" autocorrect="off" spellcheck="false" aria-describedby="spelling-add-help" class="${FIELD}">${escapeHtml(ui.draft)}</textarea>
      <p id="spelling-add-help" class="text-sm text-on-surface-variant font-medium">Put a comma between them, or each on its own line. Typing just one is fine too.</p>
      <div id="spelling-found" aria-live="polite" class="flex flex-col gap-3">${foundHtml(kids)}</div>
      ${kids.length > 1 ? `
      <fieldset class="flex flex-col gap-2">
        <legend class="font-headline text-sm font-black text-inverse-surface mb-2">For</legend>
        <div class="flex flex-wrap gap-2">${kids.map(({ id, name }) => `<button type="button" id="spelling-for-${escapeHtml(id)}" data-spelling-for="${escapeHtml(id)}" aria-pressed="${ui.forKids.includes(id)}" class="min-h-[44px] px-5 rounded-full font-headline font-black text-sm border-2 cursor-pointer inline-flex items-center gap-1.5 ${ui.forKids.includes(id) ? 'bg-secondary text-on-secondary border-secondary' : 'bg-surface text-on-surface-variant border-surface-container-highest'}">${ui.forKids.includes(id) ? renderIcon('check', { className: 'text-base' }) : ''}${escapeHtml(name)}</button>`).join('')}</div>
        <p class="text-sm text-on-surface-variant font-medium">Pick more than one kid if they have the same words this week.</p>
      </fieldset>` : ''}
      <div class="grid grid-cols-2 gap-3">
        <button type="button" id="spelling-add-cancel" data-spelling-panel-back class="${QUIET}">Cancel</button>
        <button type="submit" id="spelling-add-save" class="${MAIN}" ${canAdd(kids) ? '' : 'disabled'}>${addLabel()}</button>
      </div>
    </form>`);
}

function testPage(kid, spelling) {
  const name = escapeHtml(kid.name);
  const [test, ...earlier] = spelling.tests;
  if (!test) {
    return screen('Practice test', `<div class="${CARD}"><h3 class="font-headline text-lg font-black text-inverse-surface">No practice test yet</h3>${hint(`When ${name} takes one, you see here what was right and what was missed.`)}</div>`);
  }
  const right = test.answers.filter(({ isRight }) => isRight);
  const missed = test.answers.filter(({ isRight }) => !isRight);
  return screen('Practice test', `
    ${problem()}
    <div class="${CARD}">
      <div><h3 class="font-headline text-lg font-black text-inverse-surface">${right.length} of ${test.answers.length} right</h3>
      <p class="text-sm text-on-surface-variant">${name}, ${dayWords(test.at)} at ${clockTime(test.at)}</p></div>
      ${share(right.length, test.answers.length)}
    </div>
    ${missed.length ? heading('Missed', missed.length) + rows(missed.map(({ word, wrote }, i) => `
      <div class="py-2 flex items-center gap-2">
        <button type="button" id="spelling-missed-${i}" data-spelling-hear-text="${escapeHtml(word)}" aria-label="Hear ${escapeHtml(word)}" class="${ROUND} text-secondary">${renderIcon('volume_up', { className: 'text-xl' })}</button>
        <span class="min-w-0"><span class="block font-headline text-base font-black text-inverse-surface break-words">${escapeHtml(word)}</span><span class="block text-sm text-on-surface-variant break-words">${wrote ? `${name} wrote “${escapeHtml(wrote)}”` : `${name} left it empty`}</span></span>
      </div>`)) : ''}
    ${right.length ? `${heading('Right', right.length)}<div class="${CARD}"><p class="text-base text-inverse-surface break-words">${escapeHtml(right.map(({ word }) => word).join(', '))}</p></div>` : ''}
    ${earlier.length ? heading('Earlier tests') + rows(earlier.map((old) => `
      <div class="min-h-[52px] py-2 flex items-center gap-3">${renderIcon('checklist', { className: 'text-xl text-secondary' })}<span class="flex-1 font-headline text-sm font-black text-inverse-surface">${capital(dayWords(old.at))}</span><span class="text-sm text-inverse-surface">${old.answers.filter(({ isRight }) => isRight).length} of ${old.answers.length}</span></div>`)) : ''}
    ${hint('Kids take the test without help. Words they miss come back sooner in the games.')}`);
}

const pastPage = (kids, kid, spelling) => screen('Past weeks', `
  ${kidPicker(kids, kid)}
  ${spelling.past.length === 0
    ? `<div class="${CARD}"><h3 class="font-headline text-lg font-black text-inverse-surface">No past weeks yet</h3>${hint('When you start a new week, the old words come here.')}</div>`
    : `${hint('Kids find these under “Review past weeks”. Playing them pays the same as this week\'s words.')}${rows(spelling.past.map((week) => openRow({
      id: `spelling-week-${escapeHtml(week.id)}`, icon: 'history', title: dayName(week.startedAt), data: `data-spelling-open-week="${escapeHtml(week.id)}"`,
      detail: `${escapeHtml(someOf(week.words.map(({ text }) => text)))}<br>Knows ${week.knows} of ${week.words.length}`
    })))}`}`);

const oldWeekPage = (kid, week) => screen(dayName(week.startedAt), `
  ${ui.dialog ? '' : problem()}
  <div class="${CARD}">
    ${known(`${escapeHtml(kid.name)}'s words`, `Knows ${week.knows} of ${week.words.length}`, week)}
    <button type="button" id="spelling-use-btn" data-spelling-use class="${BLUE} w-full" ${ui.busy ? 'disabled' : ''}>${renderIcon('autorenew', { className: 'text-lg' })}Use these words this week</button>
  </div>
  ${wordRows(week.words)}
  <button type="button" id="spelling-delete-btn" data-spelling-ask="delete" class="${QUIET} text-error" ${ui.busy ? 'disabled' : ''}>${renderIcon('delete', { className: 'text-lg' })}Delete this week</button>`);

function settingsPage(kids, kid, { settings }) {
  const { min, max } = ROUND_WORDS;
  const step = (by, icon, label) => `<button type="button" id="spelling-round-${by > 0 ? 'more' : 'fewer'}" data-spelling-round="${settings.roundWords + by}" aria-label="${label}" ${ui.busy || settings.roundWords + by < min || settings.roundWords + by > max ? 'disabled' : ''} class="w-12 h-12 rounded-xl bg-surface-container-highest text-inverse-surface inline-flex items-center justify-center cursor-pointer disabled:opacity-50 disabled:cursor-default">${icon}</button>`;
  return screen('Games and settings', `
    ${kidPicker(kids, kid)}
    ${problem()}
    ${rows([switchRow({ id: 'spelling-set-on', icon: 'menu_book', title: 'Spelling Words', detail: 'Shows it with the learning games on the map.', on: settings.on, data: 'data-spelling-switch="on"' })])}
    ${heading('Games')}
    ${rows(GAMES.map(({ key, icon, title, detail = '' }) => switchRow({ id: `spelling-set-${key}`, icon, title, detail, on: settings.games[key], data: `data-spelling-game-switch="${key}"` })))}
    ${heading('A round')}
    ${rows([
      `<div class="min-h-[60px] py-3 flex items-center gap-3">${renderIcon('format_list_numbered', { className: 'text-xl text-secondary' })}<span class="flex-1 font-headline text-sm font-black text-inverse-surface">Words in a round</span>${step(-1, renderIcon('remove', { className: 'text-xl' }), 'Fewer words in a round')}<span id="spelling-round-words" role="status" class="min-w-[2ch] text-center font-headline text-lg font-black text-inverse-surface">${settings.roundWords}</span>${step(1, renderIcon('add', { className: 'text-xl' }), 'More words in a round')}</div>`,
      switchRow({ id: 'spelling-set-past', icon: 'history', title: 'Review past weeks', detail: 'Kids can open their old words.', on: settings.pastWeeks, data: 'data-spelling-switch="pastWeeks"' })
    ])}
    ${heading('For you')}
    ${rows([switchRow({ id: 'spelling-set-new-words', icon: 'notifications', title: 'Remind me on Monday', detail: 'An alert in the Android app at 6 PM, if the new words aren\'t in yet.', on: settings.newWordsReminder, data: 'data-spelling-switch="newWordsReminder"' })])}
    ${hint('A round pays 25 coins, up to 20 rounds a day, together with the other learning games.')}`);
}

// ---------------------------------------------------------------- Dialogs

const dialogShell = (id, title, body) => `
  <div class="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4 animate-fade-in">
    <div ${modalDialogAttrs('spelling-dialog', 'spelling-dialog-title')} data-spelling-dialog="${id}" class="bg-surface-container border-4 border-secondary rounded-4xl p-5 sm:p-6 max-w-lg w-full card-shadow-lg flex flex-col gap-4 max-h-[90vh] overflow-y-auto">
      <h2 id="spelling-dialog-title" class="font-headline text-xl font-black text-inverse-surface">${title}</h2>
      ${body}
    </div>
  </div>`;
const busyAttr = () => (ui.busy ? 'disabled' : '');
const twoButtons = (no, yes, yesAttrs = '', look = MAIN) => `
  <div class="grid grid-cols-2 gap-3">
    <button type="button" id="spelling-dialog-no" data-spelling-dialog-close class="${QUIET}" ${busyAttr()}>${no}</button>
    <button type="button" id="spelling-dialog-yes" data-spelling-dialog-yes class="${look}" ${ui.busy ? 'disabled' : yesAttrs}>${yes}</button>
  </div>`;

/** What is wrong with the typed word, or '' */
function wordProblem(week, wordId, typed) {
  const text = cleanSpellingWord(typed);
  if (!text) return typed.trim() ? `Use only letters, without spaces. At most ${MAX_WORD_LENGTH}.` : '';
  return week.words.some(({ id, text: other }) => id !== wordId && spellingKey(other) === spellingKey(text)) ? 'That word is on the list already.' : '';
}
const hintProblem = (typed) => (cleanSpellingHint(typed) === null ? `Use plain words, at most ${MAX_HINT_LENGTH} letters.` : '');

function changeState(week) {
  const { wordId, text, hint: typedHint } = ui.dialog;
  const old = week.words.find(({ id }) => id === wordId);
  const problems = [wordProblem(week, wordId, text), hintProblem(typedHint)];
  const isNew = cleanSpellingWord(text) !== old?.text || (cleanSpellingHint(typedHint) ?? '') !== (old?.hint ?? '');
  return { problems, canSave: Boolean(cleanSpellingWord(text)) && !problems[0] && !problems[1] && isNew && !ui.busy };
}

function changeDialog(week) {
  const { text, hint: typedHint } = ui.dialog;
  const { problems, canSave } = changeState(week);
  const field = (id, label, value, max, message, more) => `
    <div class="flex flex-col gap-1.5">
      <label for="${id}" class="font-headline text-sm font-black text-inverse-surface">${label}</label>
      <input id="${id}" type="text" maxlength="${max}" value="${escapeHtml(value)}" autocomplete="off" aria-describedby="${id}-problem" ${more} class="${FIELD}" />
      <p id="${id}-problem" role="status" class="text-sm font-bold text-error empty:hidden">${message}</p>
    </div>`;
  return dialogShell('change', 'Change this word', `
    ${problem()}
    <form id="spelling-change-form" class="flex flex-col gap-4">
      ${field('spelling-change-word', 'Word', text, 2 * MAX_WORD_LENGTH, problems[0], 'autocapitalize="none" autocorrect="off" spellcheck="false"')}
      ${field('spelling-change-hint', 'Hint, if you want one', typedHint, 2 * MAX_HINT_LENGTH, problems[1], '')}
      ${hint('Good for words that sound the same, like “their” and “there”. The pet reads it after the word.')}
      <button type="button" id="spelling-change-hear" class="${QUIET}">${renderIcon('volume_up', { className: 'text-lg' })}Hear how the pet says it</button>
      <div class="grid grid-cols-2 gap-3">
        <button type="button" id="spelling-change-remove" class="${QUIET} text-error" ${busyAttr()}>${renderIcon('delete', { className: 'text-lg' })}Remove word</button>
        <button type="submit" id="spelling-change-save" class="${MAIN}" ${canSave ? '' : 'disabled'}>Save</button>
      </div>
      <button type="button" id="spelling-dialog-no" data-spelling-dialog-close class="${BUTTON} text-on-surface-variant" ${busyAttr()}>Close</button>
    </form>`);
}

function newWeekDialog(kid, week) {
  const name = escapeHtml(kid.name);
  const n = week.words.length;
  const tricky = week.words.filter(({ state }) => state === 'practice').map(({ text }) => text);
  return dialogShell('new', `Start a new week for ${name}?`, `
    ${problem()}
    <p class="text-base text-inverse-surface">${n === 1 ? `This 1 word moves to Past weeks, with how well ${name} knows it.` : `These ${n} words move to Past weeks, with how well ${name} knows them.`} This week's list is then empty for the new words.</p>
    ${tricky.length ? rows([switchRow({ id: 'spelling-keep-tricky', icon: 'star', title: 'Keep the tricky ones', detail: `${escapeHtml(someOf(tricky))} ${tricky.length === 1 ? 'stays' : 'stay'} on the new list too.`, on: Boolean(ui.dialog.keep), data: 'data-spelling-keep' })]) : ''}
    ${twoButtons('Not yet', 'Start new week')}`);
}

/** Who gets the copy, and whether both lists fit in one week. */
function copyPlan(kids, kid, week) {
  const others = kids.filter(({ id }) => id !== kid.id);
  const to = others.find(({ id }) => id === ui.dialog.toId) ?? others[0];
  const theirs = weekWords(kidSpelling(to?.id));
  const fits = new Set([...theirs, ...week.words].map(({ text }) => spellingKey(text))).size <= MAX_WEEK_WORDS;
  return { others, to, theirs, fits, replace: Boolean(ui.dialog.replace) && theirs.length > 0 };
}

function copyDialog(kids, kid, week) {
  const { others, to, theirs, fits, replace } = copyPlan(kids, kid, week);
  const name = escapeHtml(to.name);
  const n = theirs.length;
  const choice = (id, title, detail, on) => `<button type="button" id="spelling-copy-${id}" data-spelling-copy-how="${id}" aria-pressed="${on}" class="min-h-[64px] p-3 rounded-2xl border-2 text-left cursor-pointer ${on ? 'border-tertiary bg-surface-container-high' : 'border-surface-container-highest'}"><span class="block font-headline text-sm font-black text-inverse-surface">${title}</span><span class="block text-sm text-on-surface-variant">${detail}</span></button>`;
  return dialogShell('copy', `Copy ${count(week.words.length, 'word')} to ${name}?`, `
    ${problem()}
    ${kidPicker(others, to, 'data-spelling-copy-to', 'Copy to')}
    <p class="text-base text-inverse-surface">${n === 0 ? `${name} has no words this week.` : `${name} has ${count(n, 'word')} this week. Words already there are not added twice.`}</p>
    ${n === 0 ? '' : `<div role="group" aria-label="What to do with the list" class="grid grid-cols-1 sm:grid-cols-2 gap-2">
      ${choice('add', `Add to ${name}'s list`, n === 1 ? 'The 1 word stays' : `The ${n} words stay`, !replace)}
      ${choice('replace', `Replace ${name}'s list`, n === 1 ? 'The 1 word goes to Past weeks' : `The ${n} words go to Past weeks`, replace)}
    </div>${!fits && !replace ? hint(`A week has at most ${MAX_WEEK_WORDS} words. ${name} would have more.`) : ''}`}
    ${twoButtons('Cancel', 'Copy', fits || replace ? '' : 'disabled')}`);
}

const deleteDialog = (kid, week) => dialogShell('delete', `Delete the words of ${dayName(week.startedAt)}?`, `
  ${problem()}
  <p class="text-base text-inverse-surface">They leave ${escapeHtml(kid.name)}'s review section, and how well ${escapeHtml(kid.name)} knows them goes too. Coins stay. This can't be undone.</p>
  ${twoButtons('Keep them', 'Delete', '', `${BUTTON} bg-error text-on-error`)}`);

// ---------------------------------------------------------------- The tab

/** What the page is about now. A week or word that another device took away closes what was open on it. */
function current() {
  const kids = kidsOf();
  const kid = kidOf(kids);
  const spelling = kid ? kidSpelling(kid.id) : null;
  if (!spelling) return { kids, kid, spelling, week: null };
  if (ui.page === 'oldWeek' && !spelling.past.some(({ id }) => id === ui.weekId)) ui = { ...ui, page: 'past', weekId: null, dialog: null };
  const week = ui.page === 'oldWeek' ? spelling.past.find(({ id }) => id === ui.weekId) : spelling.week;
  const isGone = ui.dialog && (!week?.words.length
    || (ui.dialog.name === 'change' && !week.words.some(({ id }) => id === ui.dialog.wordId))
    || (ui.dialog.name === 'copy' && kids.length < 2));
  if (isGone) {
    ui = { ...ui, dialog: null };
    clearParentPortalFormDirty(SPELLING_FORM_ID);
  }
  return { kids, kid, spelling, week };
}

function notYet(kid) {
  if (!kid) return screen('Spelling words', `<div class="${CARD}">${hint('Add a kid first, under Kids & Household.')}</div>`, { back: false });
  if (!waitingSince) waitingSince = Date.now();
  const isSlow = Date.now() - waitingSince >= SLOW_MS;
  return screen('Spelling words', `<div class="${CARD}"><p role="status" class="text-sm font-bold text-inverse-surface">${isSlow ? "The words can't load. Check the internet connection. They show up here once it is back." : 'Loading the words…'}</p></div>`, { back: false });
}

export function renderSpellingWordsTab() {
  const { kids, kid, spelling, week } = current();
  if (!spelling) return notYet(kid);
  waitingSince = 0;
  const page = ui.page === 'add' ? addPage(kids)
    : ui.page === 'test' ? testPage(kid, spelling)
      : ui.page === 'past' ? pastPage(kids, kid, spelling)
        : ui.page === 'oldWeek' ? oldWeekPage(kid, week)
          : ui.page === 'settings' ? settingsPage(kids, kid, spelling)
            : weekPage(kids, kid, spelling);
  const dialog = !ui.dialog ? ''
    : ui.dialog.name === 'change' ? changeDialog(week)
      : ui.dialog.name === 'new' ? newWeekDialog(kid, week)
        : ui.dialog.name === 'copy' ? copyDialog(kids, kid, week)
          : deleteDialog(kid, week);
  return page + dialog;
}

function bindAddForm(tab, kids) {
  const text = tab.querySelector('#spelling-add-text');
  const list = tab.querySelector('#spelling-found');
  const save = tab.querySelector('#spelling-add-save');
  const bindTakeOut = () => list?.querySelectorAll('[data-spelling-take-out]').forEach((button) => button.addEventListener('click', () => {
    ui = { ...ui, taken: [...ui.taken, spellingKey(button.getAttribute('data-spelling-take-out'))] };
    // Only this part is drawn again while the parent types, so that the cursor stays where it is.
    show();
    text?.focus?.();
  }));
  const show = () => {
    if (list) list.innerHTML = foundHtml(kids);
    if (save) {
      save.disabled = !canAdd(kids);
      save.textContent = addLabel();
    }
    bindTakeOut();
  };
  bindTakeOut();
  text?.addEventListener('input', () => {
    ui = { ...ui, draft: text.value };
    if (ui.draft.trim()) markParentPortalFormDirty(SPELLING_FORM_ID);
    else clearParentPortalFormDirty(SPELLING_FORM_ID);
    show();
  });
  tab.querySelectorAll('[data-spelling-for]').forEach((button) => button.addEventListener('click', () => {
    const id = button.getAttribute('data-spelling-for');
    ui = { ...ui, forKids: ui.forKids.includes(id) ? ui.forKids.filter((each) => each !== id) : [...ui.forKids, id] };
    redraw();
  }));
  tab.querySelector('#spelling-add-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!canAdd(kids)) return;
    const { words } = found();
    change('addWords', { heroIds: ui.forKids, words: words.map((word) => ({ text: word })) }, () => {
      announceStatus(`${count(words.length, 'word')} added.`, { politeness: 'polite' });
      go('week');
    });
  });
}

function bindChangeForm(box, kid, week) {
  const word = box.querySelector('#spelling-change-word');
  const typedHint = box.querySelector('#spelling-change-hint');
  const save = box.querySelector('#spelling-change-save');
  // `weekId` only for a past week: without it the change is about this week.
  const about = { heroId: kid.id, wordId: ui.dialog.wordId, ...(ui.page === 'oldWeek' ? { weekId: week.id } : {}) };
  const onInput = () => {
    ui = { ...ui, dialog: { ...ui.dialog, text: word.value, hint: typedHint.value } };
    const { problems, canSave } = changeState(week);
    box.querySelector('#spelling-change-word-problem').textContent = problems[0];
    box.querySelector('#spelling-change-hint-problem').textContent = problems[1];
    save.disabled = !canSave;
  };
  word?.addEventListener('input', onInput);
  typedHint?.addEventListener('input', onInput);
  box.querySelector('#spelling-change-hear')?.addEventListener('click', () => {
    const old = week.words.find(({ id }) => id === about.wordId);
    hear(cleanSpellingWord(ui.dialog.text) ?? old.text, cleanSpellingHint(ui.dialog.hint) ?? '');
  });
  box.querySelector('#spelling-change-remove')?.addEventListener('click', () => change('removeWord', about, closeDialog));
  box.querySelector('#spelling-change-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!changeState(week).canSave) return;
    change('changeWord', { ...about, text: cleanSpellingWord(ui.dialog.text), hint: cleanSpellingHint(ui.dialog.hint) }, closeDialog);
  });
}

/** Wire the tab. Safe to call when the tab is not on screen (it finds nothing). */
export function bindSpellingWordsTab(root = document) {
  const tab = root.querySelector('#spelling-words-tab');
  if (!tab) return;
  registerModalDismissHandler('spelling-dialog', closeDialog);
  const { kids, kid, spelling, week } = current();
  clearTimeout(slowTimer);
  if (!spelling) {
    if (kid && Date.now() - waitingSince < SLOW_MS) slowTimer = setTimeout(redraw, SLOW_MS + 50 - (Date.now() - waitingSince));
    return;
  }

  const on = (name, act, from = root) => from.querySelectorAll(`[${name}]`).forEach((button) => button.addEventListener('click', () => act(button.getAttribute(name))));
  const wordOf = (id) => week?.words.find((word) => word.id === id);
  const heroId = kid.id;

  on('data-spelling-panel-back', () => go(ui.page === 'oldWeek' ? 'past' : 'week'), tab);
  on('data-spelling-kid', (id) => go(ui.page, { kidId: id }), tab);
  on('data-spelling-open', (page) => {
    Sound.click?.();
    go(page, page === 'add' ? { kidId: heroId, forKids: [heroId] } : { kidId: heroId });
  }, tab);
  on('data-spelling-open-week', (id) => go('oldWeek', { kidId: heroId, weekId: id }), tab);
  on('data-spelling-hear', (id) => {
    const word = wordOf(id);
    if (word) hear(word.text, word.hint);
  }, tab);
  on('data-spelling-hear-text', (text) => hear(text), tab);
  on('data-spelling-change', (id) => {
    const word = wordOf(id);
    if (word) openDialog({ name: 'change', wordId: id, text: word.text, hint: word.hint ?? '' });
  }, tab);
  on('data-spelling-ask', (name) => openDialog({ name }), tab);
  on('data-spelling-use', () => change('restoreWeek', { heroId, weekId: week.id }, () => go('week')), tab);
  on('data-spelling-switch', (key) => change('settings', { heroId, settings: { [key]: !spelling.settings[key] } }), tab);
  on('data-spelling-game-switch', (key) => change('settings', { heroId, settings: { games: { [key]: !spelling.settings.games[key] } } }), tab);
  on('data-spelling-round', (n) => change('settings', { heroId, settings: { roundWords: Number(n) } }), tab);
  if (ui.page === 'add') bindAddForm(tab, kids);

  const box = root.querySelector('[data-spelling-dialog]');
  if (!box) return;
  on('data-spelling-dialog-close', closeDialog, box);
  const set = (more) => {
    ui = { ...ui, dialog: { ...ui.dialog, ...more } };
    redraw();
  };
  if (ui.dialog?.name === 'change') bindChangeForm(box, kid, week);
  on('data-spelling-keep', () => set({ keep: !ui.dialog.keep }), box);
  on('data-spelling-copy-to', (id) => set({ toId: id }), box);
  on('data-spelling-copy-how', (how) => set({ replace: how === 'replace' }), box);
  on('data-spelling-dialog-yes', () => {
    if (ui.dialog.name === 'new') change('startNewWeek', { heroId, weekId: week.id, keepTricky: Boolean(ui.dialog.keep) }, closeDialog);
    else if (ui.dialog.name === 'delete') change('deleteWeek', { heroId, weekId: week.id }, () => go('past'));
    else {
      const { to, replace } = copyPlan(kids, kid, week);
      change('copyTo', { heroId, toHeroId: to.id, replace }, () => {
        announceStatus(`Copied to ${to.name}.`, { politeness: 'polite' });
        closeDialog();
      });
    }
  }, box);
}
