// Fridge Display: a big, read-only family screen for the monitor on the Pi (#fridge).
//
// Shows each kid's chores for today (done / waiting for a parent / to do), streaks and stars,
// this week's family challenge and what is coming up on the family calendar. It refreshes
// itself every minute, keeps the screen awake, and goes to a warm evening look after sunset, counts down to bedtime and dims from the parent-set bedtime to 6 AM.
//
// Data: on the Pi it reads GET /api/fridge/snapshot (server/fridgeService.js), which works
// without anyone signing in on the kiosk browser. On any other device that has joined the
// household it builds the same snapshot from its own store (shared/fridgeSnapshot.js).
import { store } from '../state/store.js';
import { isFridgeMode, setFridgeMode } from '../services/fridgeModeService.js';
import { speakCompanion } from '../services/voiceService.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { getCompanionCopy } from '../utils/userCopy.js';
import { serverApiUrl, tracedFetch } from '../services/serverApi.js';
import { reportError, ignoreExpectedError } from '../services/telemetryService.js';
import { buildFridgeSnapshot } from '../../shared/fridgeSnapshot.js';
import { getCurrentWeeklyChallenge } from '../data/hygieneBossesData.js';
import { getLastCalendarPlan, refreshFamilyCalendar } from '../services/familyCalendarService.js';
import { loadSchoolMenu, localDayKey } from '../services/schoolMenuService.js';
import { normalizeMealPlan, buildMealDays, MEAL_LABELS, MEAL_EMOJI } from '../../shared/mealPlan.js';
import { EXTRA_GROUP_LABELS } from '../../shared/schoolMenu.js';
import { openMeteoUrl, parseOpenMeteo } from '../../shared/weather.js';
import { eveningState, formatCountdown } from '../../shared/fridgeExtras.js';
import { renderIcon } from '../utils/icon.js';
import { renderAppShell } from '../components/AppShell.js';
import { announceStatus } from '../utils/ariaControls.js';
import { buildStableSelector } from '../utils/modalDialogA11y.js';
import { createVisibilityInterval } from '../utils/visibilityInterval.js';

const REFRESH_MS = 60 * 1000;
const CLOCK_MS = 15 * 1000;
export const SNAPSHOT_PROBE_COOLDOWN_MS = 15 * 60 * 1000;

let refreshTimer = null;
let clockTimer = null;
let wakeLock = null;
let lastSnapshot = null;
let lastSource = '';
let loadStatus = 'loading'; // 'loading' | 'ready' | 'unconfigured' | 'error'
// Cached deadline for deterministic /api/fridge/snapshot misses (HTTP 403/404) so 60s
// background refreshes on non-Pi devices skip wasted probes during the cooldown window.
let snapshotProbeBlockedUntil = 0;
// Bumped by every load and by stopFridgeDisplay(): a load that finishes after a newer
// one started, or after the display was left, changes nothing.
let paintSeq = 0;

export const FRIDGE_LOAD_ERROR_MESSAGE = "Couldn't load the family display. Check your connection and try again.";

export function resetFridgeDisplayState() {
  lastSnapshot = null;
  lastSource = '';
  loadStatus = 'loading';
  snapshotProbeBlockedUntil = 0;
  paintSeq++;
}

const CAL_VIEW_KEY = 'lh-fridge-calendar-view';
/** 'week' or 'month', remembered on this screen. */
export function getCalendarView() {
  try {
    return globalThis.localStorage?.getItem(CAL_VIEW_KEY) === 'month' ? 'month' : 'week';
  } catch {
    return 'week';
  }
}
export function setCalendarView(view) {
  try {
    globalThis.localStorage?.setItem(CAL_VIEW_KEY, view === 'month' ? 'month' : 'week');
  } catch (err) {
    ignoreExpectedError('localStorage unavailable for fridge calendar view preference', err);
  }
}

const MEAL_VIEW_KEY = 'lh-fridge-meal-view';
/** 'today' or 'week', remembered on this screen. */
export function getMealView() {
  try {
    return globalThis.localStorage?.getItem(MEAL_VIEW_KEY) === 'week' ? 'week' : 'today';
  } catch {
    return 'today';
  }
}
export function setMealView(view) {
  try {
    globalThis.localStorage?.setItem(MEAL_VIEW_KEY, view === 'week' ? 'week' : 'today');
  } catch (err) {
    ignoreExpectedError('localStorage unavailable for fridge meal view preference', err);
  }
}

export { FRIDGE_VIEW_NAMES } from './fridgeViewNames.js';

/** Night (dim "Goodnight" screen) runs from the parent's bedtime (Safety tab, default 8 PM) to 6 AM. */
export function isNightTime(date = new Date(), bedtimeHour = 20) {
  return eveningState(date, { bedtimeHour }).night;
}

/** Space picture of the day (NASA APOD) with its one-line fact. */
export function renderSpaceCard(snapshot) {
  const sp = snapshot?.extras?.space;
  if (!sp) return '';
  const companion = getCompanionCopy(store.getActivePet?.());
  return `
    <section class="bg-slate-900/80 rounded-3xl border-2 border-indigo-400/40 overflow-hidden" data-fridge-space>
      <img src="${escapeHtml(sp.image)}" alt="${escapeHtml(sp.title)}" class="w-full max-h-56 object-cover" loading="lazy" referrerpolicy="no-referrer" />
      <div class="p-4">
        <div class="flex items-center justify-between gap-2">
          <h2 class="font-headline text-xl font-black text-indigo-200 min-w-0">🔭 ${escapeHtml(sp.title)}</h2>
          <button type="button" data-fridge-say="space" class="shrink-0 w-10 h-10 rounded-full bg-slate-800 text-xl flex items-center justify-center" aria-label="${companion.shortNameHtml}, read space picture of the day"><span aria-hidden="true">🔊</span></button>
        </div>
        <p data-fridge-say-text class="mt-1 text-base font-bold text-slate-200">${escapeHtml(sp.fact)}</p>
        <p class="mt-1 text-xs font-bold text-muted-accessible">Space picture of the day: ${escapeHtml(sp.credit)} · NASA APOD</p>
      </div>
    </section>`;
}

/** One kid-friendly "On this day" fact (Wikipedia). */
export function renderHistoryCard(snapshot) {
  const h = snapshot?.extras?.history;
  if (!h) return '';
  const companion = getCompanionCopy(store.getActivePet?.());
  return `
    <section class="bg-slate-900/80 rounded-3xl border-2 border-amber-300/40 p-4" data-fridge-history>
      <div class="flex items-center justify-between gap-2">
        <h2 class="font-headline text-xl font-black text-amber-200">📜 On this day</h2>
        <button type="button" data-fridge-say="history" class="shrink-0 w-10 h-10 rounded-full bg-slate-800 text-xl flex items-center justify-center" aria-label="${companion.shortNameHtml}, read on this day"><span aria-hidden="true">🔊</span></button>
      </div>
      <p data-fridge-say-text class="kid-read mt-1 text-lg font-bold text-slate-100">${escapeHtml(h.text)}</p>
      <p class="mt-1 text-xs font-bold text-muted-accessible">From ${escapeHtml(h.source || 'Wikipedia')} (CC BY-SA)</p>
    </section>`;
}

/** "Bedtime in 45 minutes" from 2 hours before the parent's bedtime. */
export function renderBedtimeCountdown(snapshot, now = new Date()) {
  const st = eveningState(now, { bedtimeHour: snapshot?.bedtimeHour, sunset: snapshot?.extras?.sun?.sunset });
  if (st.bedtimeIn === null) return '';
  return `
    <div class="mx-4 mt-3 rounded-3xl bg-indigo-500/20 border-2 border-indigo-300/50 px-5 py-3 flex items-center gap-3" data-fridge-bedtime>
      <span class="text-4xl" aria-hidden="true">🌙</span>
      <span class="text-2xl font-black text-indigo-100">Bedtime in ${escapeHtml(formatCountdown(st.bedtimeIn))}</span>
      ${st.evening ? '<span class="ml-auto text-lg font-bold text-indigo-200">The sun has set. Time to wind down!</span>' : ''}
    </div>`;
}

function dayLabel(dayKey, todayKey) {
  if (dayKey === todayKey) return 'Today';
  const [y, m, d] = dayKey.split('-').map(Number);
  const [ty, tm, td] = todayKey.split('-').map(Number);
  const diff = Math.round((Date.UTC(y, m - 1, d) - Date.UTC(ty, tm - 1, td)) / 86400000);
  if (diff === 1) return 'Tomorrow';
  const date = new Date(Date.UTC(y, m - 1, d));
  if (diff > 1 && diff < 7) return date.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
  return date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

// Emoji, not icon-font names, so the board still reads right if the icon font can't load.
const STATUS_STYLE = {
  done: { icon: '✅', label: 'Done', cls: 'text-emerald-300', row: 'bg-emerald-500/15 border-emerald-400/40 line-through decoration-emerald-300/60' },
  waiting_for_parent: { icon: '⏳', label: 'Waiting for parent', cls: 'text-amber-300', row: 'bg-amber-500/15 border-amber-400/40' },
  to_do: { icon: '⬜', label: 'To do', cls: 'text-slate-400', row: 'bg-slate-800/70 border-slate-700' }
};

function renderHero(hero) {
  const pct = hero.total ? Math.round((hero.done / hero.total) * 100) : 0;
  const avatar = hero.avatar
    ? `<img src="${escapeHtml(hero.avatar)}" alt="" class="w-16 h-16 rounded-2xl object-cover border-2 border-slate-600" referrerpolicy="no-referrer">`
    : `<div class="w-16 h-16 rounded-2xl bg-slate-700 flex items-center justify-center text-4xl">🦸</div>`;
  const chores = hero.chores.length
    ? hero.chores.map((c) => {
      const s = STATUS_STYLE[c.status] || STATUS_STYLE.to_do;
      return `
        <li class="flex items-center gap-3 rounded-2xl border px-3 py-2.5 ${s.row}" data-status="${escapeHtml(c.status)}">
          <span class="text-3xl leading-none ${s.cls}" aria-hidden="true">${s.icon}</span>
          <span class="sr-only">${escapeHtml(s.label)}: </span>
          <span class="flex-1 text-xl font-bold text-white leading-tight">${escapeHtml(c.title)}${c.fromCalendar ? ' <span class="text-sm" title="From the family calendar">📅</span>' : ''}</span>
          ${c.when ? `<span class="text-xs font-black uppercase text-slate-400">${escapeHtml(c.when)}</span>` : ''}
        </li>`;
    }).join('')
    : '<li class="text-lg text-slate-400 font-bold px-2">No chores today. Free play!</li>';
  return `
    <section class="fridge-hero flex flex-col gap-3 bg-slate-900/80 rounded-3xl border-2 border-slate-700 p-4 min-w-0" data-fridge-hero="${escapeHtml(hero.id)}">
      <header class="flex items-center gap-3">
        ${avatar}
        <div class="flex-1 min-w-0">
          <h2 class="font-headline text-3xl font-black text-white truncate">${escapeHtml(hero.name)}</h2>
          <div class="flex flex-wrap gap-3 text-lg font-black">
            <span class="text-orange-300" title="Streak">🔥 ${hero.streak}</span>
            <span class="text-amber-300" title="Stars">⭐ ${hero.points}</span>
            <span class="text-yellow-200" title="Coins">🪙 ${hero.coins}</span>
          </div>
        </div>
        <div class="text-right">
          <div class="text-4xl font-black text-emerald-300">${hero.done}<span class="text-2xl text-slate-400">/${hero.total}</span></div>
          ${hero.waiting ? `<div class="text-xs font-black uppercase text-amber-300">${hero.waiting} waiting</div>` : ''}
        </div>
      </header>
      <div class="h-3 rounded-full bg-slate-800 overflow-hidden"><div class="h-full rounded-full bg-linear-to-r from-emerald-400 to-teal-300" style="width:${pct}%"></div></div>
      <ul class="flex flex-col gap-2">${chores}</ul>
    </section>`;
}

function renderEvents(snapshot) {
  if (!snapshot.events.length) {
    return snapshot.calendarConfigured
      ? '<p class="text-lg text-slate-400 font-bold">Nothing on the calendar this week.</p>'
      : '<p class="text-base text-muted-accessible font-bold">Add your Google Calendar on the Pi to see the week here.</p>';
  }
  return `<ul class="flex flex-col gap-2">${snapshot.events.map((e) => `
    <li class="flex items-center gap-3 rounded-2xl ${e.school ? 'bg-amber-500/15 border-amber-400/60' : 'bg-slate-800/70 border-slate-700'} border px-3 py-2"${e.school ? ' data-fridge-no-school' : ''}>
      <span class="text-3xl">${escapeHtml(e.emoji)}</span>
      <div class="flex-1 min-w-0">
        <div class="text-lg font-black text-white truncate">${escapeHtml(e.title)}</div>
        <div class="text-sm font-bold text-slate-400">${escapeHtml(dayLabel(e.day, snapshot.today))}${e.time ? ` · ${escapeHtml(e.time)}` : ''}${e.who ? ` · ${escapeHtml(e.who)}` : ''}</div>
      </div>
    </li>`).join('')}</ul>`;
}

function renderCalendarSwitch(view) {
  const btn = (v, label) => `<button type="button" data-fridge-cal-view="${v}" aria-pressed="${view === v}"
      class="px-4 py-1.5 rounded-full text-base font-black ${view === v ? 'bg-cyan-400 text-slate-950' : 'text-slate-300'}">${label}</button>`;
  return `<div class="flex rounded-full bg-slate-800 border border-slate-700 p-1" role="group" aria-label="Calendar view">${btn('week', 'Week')}${btn('month', 'Month')}</div>`;
}

const DAY_MS = 86400000;
const keyToUtc = (k) => { const [y, m, d] = k.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const utcToKey = (t) => new Date(t).toISOString().slice(0, 10);

/** Month grid: 6 weeks, Sunday first, up to 3 events a day plus "+N more". */
export function renderMonthGrid(snapshot) {
  const m = snapshot.month;
  if (!m) {
    return snapshot.calendarConfigured
      ? '<p class="text-lg text-slate-400 font-bold">The month view needs the Pi to update. Try again in a minute.</p>'
      : '<p class="text-base text-muted-accessible font-bold">Add your Google Calendar on the Pi to see the month here.</p>';
  }
  const byDay = new Map();
  for (const e of m.events) {
    if (!byDay.has(e.day)) byDay.set(e.day, []);
    byDay.get(e.day).push(e);
  }
  const start = keyToUtc(m.start);
  const monthName = new Date(keyToUtc(`${m.month}-01`)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const heads = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => `<div class="text-center text-xs font-black uppercase text-slate-400">${d}</div>`).join('');
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const key = utcToKey(start + i * DAY_MS);
    const inMonth = key.slice(0, 7) === m.month;
    const isToday = key === snapshot.today;
    const past = key < snapshot.today;
    const list = byDay.get(key) || [];
    const chips = list.slice(0, 3).map((e) => `<div class="truncate text-[11px] leading-tight font-bold ${e.school ? 'text-amber-200' : 'text-slate-100'}" title="${escapeHtml(e.title)}">${escapeHtml(e.emoji)} ${escapeHtml(e.time ? `${e.time} ` : '')}${escapeHtml(e.title)}</div>`).join('');
    const more = list.length > 3 ? `<div class="text-[11px] font-black text-cyan-300">+${list.length - 3} more</div>` : '';
    const offDay = list.some((e) => e.school && !e.who);
    cells.push(`<div class="min-w-0 min-h-[4.5rem] rounded-lg p-1 border ${isToday ? 'border-cyan-400 bg-cyan-500/15' : (offDay ? 'border-amber-400/50 bg-amber-500/10' : 'border-slate-800 bg-slate-800/50')} ${inMonth ? '' : 'opacity-40'} ${past && !isToday ? 'opacity-60' : ''}">
      <div class="text-xs font-black ${isToday ? 'text-cyan-200' : 'text-slate-300'}">${Number(key.slice(8))}</div>${chips}${more}</div>`);
  }
  return `<div class="text-lg font-black text-slate-200 mb-2">${escapeHtml(monthName)}</div>
    <div class="grid grid-cols-7 gap-1" data-fridge-month>${heads}${cells.join('')}</div>`;
}

function renderMealSwitch(view) {
  const btn = (v, label) => `<button type="button" data-fridge-meal-view="${v}" aria-pressed="${view === v}"
      class="px-4 py-1.5 rounded-full text-base font-black ${view === v ? 'bg-lime-300 text-slate-950' : 'text-slate-300'}">${label}</button>`;
  return `<div class="flex rounded-full bg-slate-800 border border-slate-700 p-1" role="group" aria-label="Meals view">${btn('today', 'Today')}${btn('week', 'Week')}</div>`;
}

function renderExtras(extras) {
  if (!extras?.length) return '';
  const groups = new Map();
  for (const e of extras) {
    if (!groups.has(e.group)) groups.set(e.group, []);
    groups.get(e.group).push(e.name);
  }
  return `<div class="text-sm font-bold text-slate-400 leading-snug">${[...groups].map(([g, names]) => `<span class="text-slate-300">${escapeHtml(EXTRA_GROUP_LABELS[g] || 'More')}:</span> ${escapeHtml(names.join(', '))}`).join(' · ')}</div>`;
}

/** One meal row: the school's main dishes (or "or" choices) plus the family's own plan. */
function renderMealRow(type, meal, { big = true } = {}) {
  const family = (meal.family || []).map((e) => `<div class="${big ? 'text-xl' : 'text-base'} font-black text-amber-200">${escapeHtml(e.emoji)} ${escapeHtml(e.title)}${e.replacesSchool ? ' <span class="text-xs font-black uppercase text-amber-300/80">packed</span>' : ''}</div>`).join('');
  const main = meal.school?.main?.length
    ? `<div class="${big ? 'text-xl' : 'text-base'} font-bold text-white leading-snug">${meal.school.main.map((m) => `<span class="whitespace-nowrap">${escapeHtml(m.emoji)} ${escapeHtml(m.name)}</span>`).join('<span class="text-slate-300"> or </span>')}</div>`
    : '';
  return `
    <div class="flex gap-3 items-start rounded-2xl bg-slate-800/70 border border-slate-700 px-3 py-2" data-fridge-meal="${type}">
      <span class="text-3xl leading-none" aria-hidden="true">${MEAL_EMOJI[type]}</span>
      <div class="flex-1 min-w-0 flex flex-col gap-0.5">
        <div class="text-xs font-black uppercase text-lime-200">${escapeHtml(MEAL_LABELS[type])}</div>
        ${family}${main}${renderExtras(meal.school?.extras)}
      </div>
    </div>`;
}

function mealRows(day, opts) {
  return Object.entries(day.meals).map(([type, meal]) => renderMealRow(type, meal, opts)).join('');
}

export function renderMeals(snapshot, view = getMealView()) {
  const meals = snapshot.meals;
  if (!meals) return '';
  const today = snapshot.today;
  let body;
  if (view === 'week') {
    body = meals.days.length
      ? `<div class="flex flex-col gap-2">${meals.days.map((d) => `
        <div data-fridge-meal-day="${escapeHtml(d.date)}">
          <div class="text-sm font-black uppercase ${d.date === today ? 'text-lime-200' : 'text-slate-400'} mb-1">${escapeHtml(dayLabel(d.date, today))}</div>
          ${d.noSchool && !Object.keys(d.meals).length ? '<div class="text-base font-bold text-slate-400 px-2">🏠 No school</div>' : `<div class="flex flex-col gap-1.5">${mealRows(d, { big: false })}</div>`}
        </div>`).join('')}</div>`
      : '<p class="text-lg text-slate-400 font-bold">No meals this week.</p>';
  } else {
    const todayDay = meals.days.find((d) => d.date === today);
    const next = meals.days.find((d) => d.date > today && (Object.keys(d.meals).length || d.noSchool));
    const todayHtml = todayDay && Object.keys(todayDay.meals).length
      ? mealRows(todayDay)
      : `<div class="text-lg font-bold text-slate-400 px-2">${todayDay?.noSchool ? '🏠 No school today.' : 'No school meals today.'}</div>`;
    const nextLunch = next?.meals?.lunch;
    const nextHtml = next
      ? (nextLunch
        ? `<div class="mt-1 text-sm font-black uppercase text-slate-400">${escapeHtml(dayLabel(next.date, today))}'s lunch</div>${renderMealRow('lunch', { ...nextLunch, school: nextLunch.school ? { ...nextLunch.school, extras: [] } : null }, { big: false })}`
        : (next.noSchool ? `<div class="mt-1 text-base font-bold text-slate-400 px-2">🏠 ${escapeHtml(dayLabel(next.date, today))}: no school</div>` : ''))
      : '';
    body = `<div class="flex flex-col gap-2">${todayHtml}${nextHtml}</div>`;
  }
  return `
    <section class="bg-slate-900/80 rounded-3xl border-2 border-lime-400/40 p-4" data-fridge-meals>
      <div class="flex items-center justify-between gap-2 mb-3">
        <h2 class="font-headline text-2xl font-black text-white">🍎 School meals</h2>
        ${renderMealSwitch(view)}
      </div>
      ${body}
      ${meals.schoolError ? `<p role="alert" class="mt-2 text-sm font-bold text-amber-300">${escapeHtml(meals.schoolError)}</p>` : ''}
    </section>`;
}

/** "What to wear": today's forecast (and tomorrow's after 3 PM) with clothing tips. */
export function renderWeather(snapshot, { now = new Date(), compact = false } = {}) {
  const w = snapshot?.weather;
  if (!w || !Array.isArray(w.days) || !w.days.length) return '';
  const afternoon = now.getHours() >= 15;
  const day = (afternoon && w.days.find((d) => d.date > snapshot.today)) || w.days.find((d) => d.date === snapshot.today) || w.days[0];
  const when = day.date === snapshot.today ? 'Today' : dayLabel(day.date, snapshot.today);
  const temps = [day.high, day.low].every((t) => Number.isFinite(t)) ? `${day.high}° / ${day.low}°` : '';
  const now_ = w.current && day.date === snapshot.today && Number.isFinite(w.current.temp) ? `<span class="text-slate-300"> · now ${w.current.temp}°</span>` : '';
  const tips = (day.wear || []).map((t) => `<li class="flex items-center gap-2 text-lg font-black text-white"><span class="text-2xl">${escapeHtml(t.emoji)}</span>${escapeHtml(t.text)}</li>`).join('');
  return `
    <section class="bg-slate-900/80 rounded-3xl border-2 border-sky-400/40 p-4${compact ? ' text-left max-w-xl w-full' : ''}" data-fridge-weather>
      <div class="flex items-center gap-3">
        <span class="text-5xl">${escapeHtml(day.emoji)}</span>
        <div class="min-w-0">
          <h2 class="font-headline text-2xl font-black text-sky-200">What to wear ${escapeHtml(when === 'Today' ? 'today' : (when === 'Tomorrow' ? 'tomorrow' : `on ${when}`))}</h2>
          <div class="text-base font-bold text-slate-300">${escapeHtml(day.label)}${temps ? ` · ${temps}` : ''}${day.rainChance >= 30 ? ` · ${Math.round(day.rainChance)}% rain` : ''}${now_}</div>
        </div>
      </div>
      <ul class="mt-2 flex flex-col gap-1">${tips}</ul>
    </section>`;
}

export function renderFridgeBody(snapshot, { now = new Date(), calendarView = getCalendarView(), status } = {}) {
  const effectiveStatus = status || (snapshot ? 'ready' : 'unconfigured');
  if (!snapshot) {
    if (effectiveStatus === 'loading') {
      return `
        <h1 class="sr-only">Fridge Display</h1>
        <div class="flex-1 flex flex-col gap-4 p-4 sm:p-6" data-fridge-loading aria-busy="true">
          <div class="flex items-center gap-3 text-slate-300">
            <span class="text-3xl animate-pulse" aria-hidden="true">🦖</span>
            <p class="font-headline text-xl sm:text-2xl font-black text-white">Loading family display...</p>
          </div>
          <div class="fridge-main-grid flex-1 gap-4" style="--fridge-hero-cols: 2; --fridge-sidebar-col: minmax(280px, 0.8fr);">
            <div class="bg-slate-900/70 rounded-3xl border-2 border-slate-800 p-5 flex flex-col gap-4 animate-pulse min-h-[240px]">
              <div class="flex items-center gap-3">
                <div class="w-16 h-16 rounded-2xl bg-slate-800"></div>
                <div class="flex-1 space-y-2">
                  <div class="h-6 bg-slate-800 rounded-xl w-1/2"></div>
                  <div class="h-4 bg-slate-800/80 rounded-lg w-1/3"></div>
                </div>
              </div>
              <div class="h-14 bg-slate-800/70 rounded-2xl w-full"></div>
              <div class="h-14 bg-slate-800/70 rounded-2xl w-full"></div>
            </div>
            <div class="bg-slate-900/70 rounded-3xl border-2 border-slate-800 p-5 flex flex-col gap-4 animate-pulse min-h-[240px]">
              <div class="flex items-center gap-3">
                <div class="w-16 h-16 rounded-2xl bg-slate-800"></div>
                <div class="flex-1 space-y-2">
                  <div class="h-6 bg-slate-800 rounded-xl w-1/2"></div>
                  <div class="h-4 bg-slate-800/80 rounded-lg w-1/3"></div>
                </div>
              </div>
              <div class="h-14 bg-slate-800/70 rounded-2xl w-full"></div>
              <div class="h-14 bg-slate-800/70 rounded-2xl w-full"></div>
            </div>
            <aside class="flex flex-col gap-4">
              <div class="bg-slate-900/70 rounded-3xl border-2 border-slate-800 p-5 h-36 animate-pulse"></div>
              <div class="bg-slate-900/70 rounded-3xl border-2 border-slate-800 p-5 h-44 animate-pulse"></div>
            </aside>
          </div>
        </div>`;
    }
    if (effectiveStatus === 'error') {
      return `
        <div class="flex-1 flex flex-col items-center justify-center text-center gap-4 p-6 sm:p-8" data-fridge-error>
          <div class="text-6xl" aria-hidden="true">🦕</div>
          <h1 class="font-headline text-2xl sm:text-4xl font-black text-white">Couldn't load the family display</h1>
          <p class="text-base sm:text-xl text-slate-300 font-bold max-w-xl">Check your connection and try again in a moment.</p>
          <button type="button" data-fridge-retry="1" class="min-h-[44px] px-6 py-3 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-headline text-base font-black shadow-md active:scale-95 transition-transform">
            Try Again
          </button>
        </div>`;
    }
    return `
      <div class="flex-1 flex flex-col items-center justify-center text-center gap-4 p-6 sm:p-8" data-fridge-unconfigured>
        <div class="text-7xl">🦖</div>
        <h1 class="font-headline text-3xl sm:text-4xl font-black text-white">Fridge Display</h1>
        <p class="text-base sm:text-xl text-slate-300 font-bold max-w-xl">Waiting for family data. Link this device with your household sync code from a parent phone or tablet to show your family board here.</p>
      </div>`;
  }
  const night = isNightTime(now, snapshot.bedtimeHour);
  const evening = eveningState(now, { bedtimeHour: snapshot.bedtimeHour, sunset: snapshot.extras?.sun?.sunset }).evening;
  const tomorrowEvents = snapshot.events.filter((e) => e.day > snapshot.today).slice(0, 3);
  const nextDay = snapshot.meals?.days?.find((d) => d.date > snapshot.today && d.meals?.lunch);
  const tomorrowLunch = nextDay
    ? `<div class="text-sm font-black uppercase text-slate-400 mb-1">${escapeHtml(dayLabel(nextDay.date, snapshot.today))}'s lunch</div>${renderMealRow('lunch', { ...nextDay.meals.lunch, school: nextDay.meals.lunch.school ? { ...nextDay.meals.lunch.school, extras: [] } : null }, { big: false })}`
    : '';
  if (night) {
    const companion = getCompanionCopy(store.getActivePet?.());
    return `
      <h1 class="sr-only">Fridge Display</h1>
      <div class="flex-1 flex flex-col items-center justify-center text-center gap-6 p-6 sm:p-8 opacity-80">
        <div class="text-6xl">🌙</div>
        <div class="fridge-clock font-headline text-6xl sm:text-8xl font-black text-slate-200" data-fridge-clock></div>
        <p class="text-2xl sm:text-3xl font-black text-slate-300">Goodnight, heroes! ${companion.shortNameHtml} is sleeping too.</p>
        ${tomorrowEvents.length ? `<div class="max-w-xl w-full text-left">${renderEvents({ ...snapshot, events: tomorrowEvents })}</div>` : ''}
        ${tomorrowLunch ? `<div class="max-w-xl w-full text-left">${tomorrowLunch}</div>` : ''}
        ${renderWeather(snapshot, { now, compact: true })}
      </div>`;
  }
  const cols = Math.min(Math.max(snapshot.heroes.length, 1), 3);
  const monthView = calendarView === 'month';
  return `
    <h1 class="sr-only">Fridge Display</h1>
    ${renderBedtimeCountdown(snapshot, now)}
    <div class="fridge-main-grid flex-1 gap-4 p-4 min-h-0${evening ? ' fridge-evening' : ''}"${evening ? ' data-fridge-evening' : ''} style="--fridge-hero-cols: ${cols}; --fridge-sidebar-col: ${monthView ? 'minmax(420px, 1.8fr)' : 'minmax(280px, 0.8fr)'};">
      ${snapshot.heroes.map(renderHero).join('') || '<p class="text-2xl text-slate-300 font-bold">No hero profiles yet.</p>'}
      <aside class="flex flex-col gap-4 min-w-0 min-h-0 lg:overflow-y-auto">
        ${renderWeather(snapshot, { now })}
        <section class="bg-slate-900/80 rounded-3xl border-2 border-slate-700 p-4">
          <div class="flex items-center justify-between gap-2 mb-3">
            <h2 class="font-headline text-2xl font-black text-white">📅 Family calendar</h2>
            ${renderCalendarSwitch(monthView ? 'month' : 'week')}
          </div>
          ${monthView ? renderMonthGrid(snapshot) : renderEvents(snapshot)}
        </section>
        ${renderMeals(snapshot)}
        ${renderHistoryCard(snapshot)}
        ${renderSpaceCard(snapshot)}
        ${snapshot.challenge ? `
        <section class="bg-slate-900/80 rounded-3xl border-2 border-cyan-500/40 p-4">
          <h2 class="font-headline text-2xl font-black text-cyan-200 mb-1">🛡️ ${escapeHtml(snapshot.challenge.title)}</h2>
          <p class="text-lg font-bold text-slate-300">${escapeHtml(snapshot.challenge.description)}</p>
        </section>` : ''}
        <section class="bg-slate-900/80 rounded-3xl border-2 border-emerald-500/40 p-4 text-center">
          <h2 class="text-lg font-black uppercase text-emerald-200">Family chores today</h2>
          <div class="text-6xl font-black text-emerald-300">${snapshot.familyDone}<span class="text-3xl text-slate-400">/${snapshot.familyTotal}</span></div>
        </section>
      </aside>
    </div>`;
}

export function renderFridgeDisplayView() {
  const effectiveStatus = lastSnapshot ? 'ready' : loadStatus;
  const headerHtml = `
    <header class="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 pt-4 shrink-0">
      <div class="flex items-baseline gap-3 sm:gap-4 min-w-0 flex-wrap">
        <span class="fridge-clock font-headline text-3xl sm:text-5xl font-black" data-fridge-clock></span>
        <span class="text-base sm:text-2xl font-bold text-slate-300" data-fridge-date></span>
      </div>
      <div class="flex items-center gap-3 shrink-0">
        <span class="text-xs sm:text-sm font-bold text-slate-300" data-fridge-updated></span>
        ${isFridgeMode() ? `<button type="button" data-fridge-exit class="min-h-[44px] px-4 rounded-full bg-slate-800/60 text-slate-300 flex items-center gap-2 font-bold">
          ${renderIcon('kitchen', { className: 'text-lg' })}<span>Fridge mode off</span>
        </button>` : `<button type="button" data-fridge-exit class="min-w-[44px] min-h-[44px] w-11 h-11 rounded-full bg-slate-800/60 text-slate-400 flex items-center justify-center" aria-label="Leave fridge display">
          <span class="text-xl font-black" aria-hidden="true">✕</span>
        </button>`}
      </div>
    </header>
  `;

  return renderAppShell({
    mode: 'standalone',
    rootId: 'fridge-display-root',
    rootClass: 'fixed inset-0 z-[200] bg-slate-950 text-white flex flex-col font-body select-none overflow-y-auto overflow-x-hidden lg:overflow-hidden',
    showSkipLink: true,
    headerHtml,
    mainClass: 'flex-1 flex flex-col min-h-0',
    mainAttrs: 'data-fridge-body',
    content: renderFridgeBody(lastSnapshot, { status: effectiveStatus }),
    pageTitle: 'Fridge Display',
    srOnlyHeading: false
  });
}

function updateClock(root) {
  const now = new Date();
  root.querySelectorAll('[data-fridge-clock]').forEach((el) => {
    el.textContent = now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  });
  const date = root.querySelector('[data-fridge-date]');
  if (date) date.textContent = now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  root.dataset.night = String(isNightTime(now, lastSnapshot?.bedtimeHour));
  const st = eveningState(now, { bedtimeHour: lastSnapshot?.bedtimeHour, sunset: lastSnapshot?.extras?.sun?.sunset });
  root.dataset.evening = String(st.evening);
}

/** This device's meal planner days (school menu + family plan), for when the Pi isn't reachable. */
export async function loadDeviceMeals(state, { fetchImpl = globalThis.fetch, from = localDayKey() } = {}) {
  try {
    const plan = normalizeMealPlan(state?.mealPlan);
    const school = plan.settings.showSchoolMenu ? await loadSchoolMenu({ slug: plan.settings.schoolSlug, from, days: 8, fetchImpl }) : null;
    return { plan, school, schoolError: plan.settings.showSchoolMenu && !school ? 'offline' : '', days: buildMealDays({ plan, school, from, days: 8 }) };
  } catch {
    return null;
  }
}

let deviceWeather = { at: 0, body: null };
/** Open-Meteo straight from this browser (it allows any site, no key), cached for an hour. */
export async function loadDeviceWeather({ fetchImpl = globalThis.fetch, now = Date.now() } = {}) {
  if (deviceWeather.body && now - deviceWeather.at < 60 * 60 * 1000) return deviceWeather.body;
  try {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York';
    const res = await fetchImpl(openMeteoUrl({ timeZone }));
    if (!res.ok) return deviceWeather.body;
    const body = parseOpenMeteo(await res.json());
    if (body.days.length) deviceWeather = { at: now, body };
  } catch (err) {
    reportError(err, { service: 'FridgeDisplayView', op: 'fetchOpenMeteoWeather' });
  }
  return deviceWeather.body;
}

function runIsolated(fn) {
  try {
    return Promise.resolve(fn());
  } catch (err) {
    return Promise.reject(err);
  }
}

/** Snapshot from the Pi, else from this device's own household data, else null + load status. */
async function loadFridgeSnapshotWithStatus({
  fetchImpl = globalThis.fetch,
  forceSnapshotProbe = false,
  now = Date.now(),
  getLastCalendarPlanImpl = getLastCalendarPlan,
  refreshFamilyCalendarImpl = refreshFamilyCalendar,
  loadDeviceWeatherImpl = loadDeviceWeather,
  loadDeviceMealsImpl = loadDeviceMeals
} = {}) {
  let piError = false;
  if (forceSnapshotProbe) {
    snapshotProbeBlockedUntil = 0;
  }
  const shouldProbeSnapshot = forceSnapshotProbe || now >= snapshotProbeBlockedUntil;
  if (shouldProbeSnapshot) {
    try {
      const res = await tracedFetch(serverApiUrl('/api/fridge/snapshot'), { cache: 'no-store' }, fetchImpl);
      if (res.ok) {
        const body = await res.json();
        if (body && Array.isArray(body.heroes)) {
          snapshotProbeBlockedUntil = 0;
          lastSource = 'pi';
          return { status: 'ready', snapshot: body };
        }
      } else if (res.status === 403 || res.status === 404) {
        snapshotProbeBlockedUntil = now + SNAPSHOT_PROBE_COOLDOWN_MS;
      } else if (res.status >= 500) {
        piError = true;
      }
    } catch {
      piError = true;
    }
  }
  const state = store.getState();
  if (!state.isHouseholdConfigured && !(state.heroes || []).length) {
    return { status: piError ? 'error' : 'unconfigured', snapshot: null };
  }
  try {
    const cachedPlan = getLastCalendarPlanImpl();
    lastSource = 'device';
    const calendarPromise = cachedPlan
      ? Promise.resolve(cachedPlan)
      : runIsolated(() => refreshFamilyCalendarImpl({ fetchImpl }));
    const weatherPromise = cachedPlan?.weather
      ? Promise.resolve(null)
      : runIsolated(() => loadDeviceWeatherImpl({ fetchImpl, now }));
    const extrasPromise = (async () => {
      try {
        const res = await tracedFetch(serverApiUrl('/api/fridge/extras'), {}, fetchImpl);
        if (res.ok) return await res.json();
      } catch (err) {
        reportError(err, { service: 'FridgeDisplayView', op: 'fetchFridgeExtras' });
      }
      return null;
    })();
    const mealsPromise = runIsolated(() => loadDeviceMealsImpl(state, { fetchImpl }));
    const [planResult, weatherResult, extrasResult, mealsResult] = await Promise.allSettled([
      calendarPromise,
      weatherPromise,
      extrasPromise,
      mealsPromise
    ]);
    const plan = planResult.status === 'fulfilled' ? planResult.value : null;
    const directWeather = weatherResult.status === 'fulfilled' ? weatherResult.value : null;
    const weather = plan?.weather ? null : directWeather;
    const extras = extrasResult.status === 'fulfilled' ? extrasResult.value : null;
    const meals = mealsResult.status === 'fulfilled' ? mealsResult.value : null;
    const snapshot = buildFridgeSnapshot(state, {
      calendar: plan,
      challenge: getCurrentWeeklyChallenge(new Date())?.challenge || null,
      meals,
      weather,
      extras
    });
    return { status: 'ready', snapshot };
  } catch {
    return { status: 'error', snapshot: null };
  }
}

/** Snapshot from the Pi, else from this device's own household data, else null. */
export async function loadFridgeSnapshot(options = {}) {
  const result = await loadFridgeSnapshotWithStatus(options);
  return result.snapshot;
}

async function requestWakeLock() {
  try {
    if (navigator.wakeLock && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener?.('release', () => { wakeLock = null; });
    }
  } catch {
    wakeLock = null;
  }
}

function onVisibility() {
  if (document.visibilityState === 'visible') requestWakeLock();
}

export function stopFridgeDisplay() {
  paintSeq++;
  refreshTimer?.stop();
  clockTimer?.stop();
  refreshTimer = null;
  clockTimer = null;
  try { wakeLock?.release?.(); } catch (err) { ignoreExpectedError('screen WakeLock already released or unsupported', err); }
  wakeLock = null;
  if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
}

export function attachFridgeDisplayListeners() {
  const root = document.getElementById('fridge-display-root');
  if (!root) return;
  let lastBodyHtml = null;
  const renderCurrentBody = () => {
    const effectiveStatus = lastSnapshot ? 'ready' : loadStatus;
    root.dataset.fridgeStatus = effectiveStatus;
    const body = root.querySelector('[data-fridge-body]');
    if (!body) return;
    const nextHtml = renderFridgeBody(lastSnapshot, { status: effectiveStatus });
    if (nextHtml === lastBodyHtml) return;
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    const hadFocusInside = Boolean(
      active &&
      (typeof body.contains === 'function'
        ? body.contains(active)
        : (() => {
          let cur = active;
          while (cur) {
            if (cur === body) return true;
            cur = cur.parentElement;
          }
          return false;
        })())
    );
    const focusSelector = hadFocusInside ? buildStableSelector(active) : null;
    body.innerHTML = nextHtml;
    lastBodyHtml = nextHtml;
    if (hadFocusInside) {
      const nextFocus = (focusSelector ? body.querySelector(focusSelector) : null) || body;
      if (typeof nextFocus?.focus === 'function') {
        try {
          nextFocus.focus({ preventScroll: true });
        } catch {
          nextFocus.focus();
        }
      }
    }
  };
  // showLoading: only the first load and a Retry show the skeleton; the background
  // refresh leaves a settled "not set up" or error screen in place until it has news.
  const paint = async ({ showLoading = false, forceSnapshotProbe = false } = {}) => {
    const seq = ++paintSeq;
    refreshTimer?.markExecuted();
    if (!lastSnapshot && showLoading) {
      loadStatus = 'loading';
      renderCurrentBody();
    }
    let result;
    try {
      result = await loadFridgeSnapshotWithStatus({ forceSnapshotProbe });
    } catch (err) {
      console.warn('[fridge] load failed:', err?.message || err);
      result = { status: 'error', snapshot: null };
    }
    if (seq !== paintSeq) return;
    const wasError = loadStatus === 'error';
    if (result.snapshot) {
      lastSnapshot = result.snapshot;
      loadStatus = 'ready';
    } else if (!lastSnapshot) {
      loadStatus = result.status;
      if (loadStatus === 'error' && !wasError) announceStatus(FRIDGE_LOAD_ERROR_MESSAGE, { politeness: 'assertive' });
    }
    renderCurrentBody();
    const updated = root.querySelector('[data-fridge-updated]');
    if (updated && lastSnapshot) updated.textContent = `Updated ${new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}${lastSource === 'device' ? '' : ' · Pi'}${lastSnapshot.stale ? ' (offline)' : ''}`;
    updateClock(root);
  };
  if (!root.dataset.calSwitch) {
    root.dataset.calSwitch = '1';
    root.addEventListener('click', (ev) => {
      const retryBtn = ev.target?.closest?.('[data-fridge-retry]');
      if (retryBtn) {
        paint({ showLoading: true, forceSnapshotProbe: true });
        return;
      }
      const say = ev.target?.closest?.('[data-fridge-say]');
      if (say) {
        const text = say.closest('[data-fridge-space], [data-fridge-history]')?.querySelector('[data-fridge-say-text]')?.textContent || '';
        if (text) speakCompanion(text);
        return;
      }
      const mealBtn = ev.target?.closest?.('[data-fridge-meal-view]');
      if (mealBtn) {
        const nextMealView = (mealBtn.dataset?.fridgeMealView || mealBtn.getAttribute?.('data-fridge-meal-view')) === 'week' ? 'week' : 'today';
        setMealView(nextMealView);
        renderCurrentBody();
        updateClock(root);
        announceStatus(nextMealView === 'week' ? 'School meals showing week view' : 'School meals showing today view');
        return;
      }
      const btn = ev.target?.closest?.('[data-fridge-cal-view]');
      if (!btn) return;
      const nextCalView = (btn.dataset?.fridgeCalView || btn.getAttribute?.('data-fridge-cal-view')) === 'month' ? 'month' : 'week';
      setCalendarView(nextCalView);
      renderCurrentBody();
      updateClock(root);
      announceStatus(nextCalView === 'month' ? 'Family calendar showing month view' : 'Family calendar showing week view');
    });
  }
  stopFridgeDisplay();
  paint({ showLoading: !lastSnapshot });
  updateClock(root);
  refreshTimer = createVisibilityInterval({
    callback: () => paint(),
    intervalMs: REFRESH_MS,
    catchUpOnResume: true,
    staleThresholdMs: REFRESH_MS
  });
  refreshTimer.start();
  clockTimer = createVisibilityInterval({
    callback: () => {
      const was = `${root.dataset.night}|${root.dataset.evening}`;
      updateClock(root);
      if (was !== `${root.dataset.night}|${root.dataset.evening}`) {
        renderCurrentBody();
        updateClock(root);
      }
    },
    intervalMs: CLOCK_MS,
    catchUpOnResume: true,
    staleThresholdMs: CLOCK_MS
  });
  clockTimer.start();
  requestWakeLock();
  document.addEventListener('visibilitychange', onVisibility);
  root.querySelector('[data-fridge-exit]')?.addEventListener('click', () => {
    setFridgeMode(false);
    stopFridgeDisplay();
    store.navigate('dashboard', { historyMode: 'replace' });
  });
}
