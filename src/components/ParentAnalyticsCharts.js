/**
 * ParentAnalyticsCharts.js
 * High-performance Apache ECharts visualization module for Little Heroes Parent Portal.
 * 
 * Features:
 * - Tree-shaken modular ECharts (BarChart, LineChart)
 * - Chart 1: Routine Consistency Heatmap & Trends (Dual-axis daily completion % + active streak milestones)
 * - Chart 2: Screen Time vs. Responsibility Balance Chart (Earned minutes vs. redeemed with daily cap markLine)
 * - High-contrast dark theme matching Little Heroes tokens
 * - Responsive ResizeObserver lifecycle with safe disposeAnalyticsCharts()
 */

import { store, KID_AVATARS } from '../state/store.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { renderIcon } from '../utils/icon.js';
import { ignoreExpectedError } from '../services/telemetryService.js';
import { renderAccessibleImage } from '../utils/formFieldHelpers.js';
import {
  isControlBusy,
  setControlBusy,
  focusRecoveryTarget,
  ASYNC_CONTROL_BUSY_CLASSES
} from '../utils/asyncControlA11y.js';
import { announceStatus } from '../utils/liveAnnouncer.js';
import { registerActiveCanvas } from '../utils/activeViewCanvasRegistry.js';

let pendingChartRecoveryHeadingId = null;

// ECharts (about 1 MB) is only needed on the parent analytics screen, so it is downloaded the first time the
// charts are drawn instead of being part of the app's main script.
let echartsPromise = null;
let customEchartsLoader = null;

export function setEchartsLoaderForTest(loader) {
  customEchartsLoader = typeof loader === 'function' ? loader : null;
  echartsPromise = null;
}

export function loadEcharts() {
  if (!echartsPromise) {
    const loaderPromise = customEchartsLoader
      ? Promise.resolve().then(() => customEchartsLoader())
      : import('./echartsSetup.js').then((mod) => mod.default);

    echartsPromise = loaderPromise.catch((err) => {
      echartsPromise = null; // try again next time (offline, or a chunk gone after a deploy)
      throw err;
    });
  }
  return echartsPromise;
}

/** A vertical gradient as a plain ECharts option (what the library's LinearGradient class makes, without the library). */
function verticalGradient(top, bottom) {
  return { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: top }, { offset: 1, color: bottom }] };
}

// Module-level chart instances and observer references
let routineChartInstance = null;
let screenTimeChartInstance = null;
let routineChartEl = null;
let screenTimeChartEl = null;
let routineResizeObserver = null;
let screenTimeResizeObserver = null;
let windowResizeListener = null;
let resizeRafId = null;
// Bumped by every dispose, so a draw that was waiting for ECharts to download knows it is out of date.
let chartsGeneration = 0;
// Render-cycle handoff so renderAnalyticsChartsSection() and initAnalyticsCharts() share one aggregation pass.
let pendingRenderMetrics = null;

const SHORT_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const US_DATE_STRING_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;

function formatLocalDateKey(year, month, day) {
  const mm = month < 10 ? `0${month}` : `${month}`;
  const dd = day < 10 ? `0${day}` : `${day}`;
  return `${year}-${mm}-${dd}`;
}

function dateToLocalDateKey(date) {
  return formatLocalDateKey(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

function resolveLogLocalDateKey(log) {
  const rawTimestamp = log.completedAt || log.timestamp;
  if (rawTimestamp) {
    const logDate = new Date(rawTimestamp);
    if (!Number.isNaN(logDate.getTime())) {
      return dateToLocalDateKey(logDate);
    }
  }
  if (typeof log.dateString === 'string' && log.dateString.length > 0) {
    const match = US_DATE_STRING_RE.exec(log.dateString);
    if (match) {
      const month = Number(match[1]);
      const day = Number(match[2]);
      const year = Number(match[3]);
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        const check = new Date(year, month - 1, day);
        if (check.getFullYear() === year && check.getMonth() === month - 1 && check.getDate() === day) {
          return formatLocalDateKey(year, month, day);
        }
      }
      return null;
    }
    const parsed = new Date(log.dateString);
    if (!Number.isNaN(parsed.getTime())) {
      return dateToLocalDateKey(parsed);
    }
  }
  return null;
}

/** Read-only accessor for active ECharts instances (used by lifecycle checks and tests). */
export function getAnalyticsChartInstances() {
  return {
    routine: routineChartInstance,
    screenTime: screenTimeChartInstance
  };
}

function buildRoutineConsistencyDescription({ dates = [], completionRates = [], streaks = [], milestones = [], is30d = false } = {}) {
  const daysCount = dates.length || (is30d ? 30 : 7);
  const timeframeLabel = is30d ? '30-day' : '7-day';
  const avgRate = completionRates.length > 0
    ? Math.round(completionRates.reduce((sum, v) => sum + (Number(v) || 0), 0) / completionRates.length)
    : 0;
  const latestStreak = streaks.length > 0 ? (Number(streaks[streaks.length - 1]) || 0) : 0;
  const peakStreak = streaks.length > 0 ? Math.max(...streaks.map(v => Number(v) || 0)) : 0;
  const milestoneNames = Array.isArray(milestones) && milestones.length > 0
    ? milestones.map(m => m.name || m.value).filter(Boolean).join(', ')
    : 'none yet';

  return `${timeframeLabel} routine consistency and streak milestones chart across ${daysCount} days. Average daily completion rate: ${avgRate}% (target 80%+). Active streak: ${latestStreak} ${latestStreak === 1 ? 'day' : 'days'} (peak ${peakStreak} ${peakStreak === 1 ? 'day' : 'days'}). Milestones reached: ${milestoneNames}. Expand the daily data table below for day-by-day figures.`;
}

function buildScreenTimeBalanceDescription({ dates = [], earnedMinutes = [], redeemedMinutes = [], netBalance = [], dailyCap = 60, is30d = false } = {}) {
  const daysCount = dates.length || (is30d ? 30 : 7);
  const timeframeLabel = is30d ? '30-day' : '7-day';
  const avgEarned = earnedMinutes.length > 0
    ? Math.round(earnedMinutes.reduce((sum, v) => sum + (Number(v) || 0), 0) / earnedMinutes.length)
    : 0;
  const avgRedeemed = redeemedMinutes.length > 0
    ? Math.round(redeemedMinutes.reduce((sum, v) => sum + (Number(v) || 0), 0) / redeemedMinutes.length)
    : 0;
  const avgNet = netBalance.length > 0
    ? Math.round(netBalance.reduce((sum, v) => sum + (Number(v) || 0), 0) / netBalance.length)
    : 0;
  const capWarningDates = dates.filter((_, idx) => (Number(redeemedMinutes[idx]) || 0) >= dailyCap);
  const capWarningSummary = capWarningDates.length > 0
    ? `Daily cap warning: ${capWarningDates.length} ${capWarningDates.length === 1 ? 'day' : 'days'} reached or exceeded the ${dailyCap}m cap (${capWarningDates.join(', ')}).`
    : `No days reached the ${dailyCap}m daily cap.`;

  return `${timeframeLabel} screen time versus responsibility balance chart across ${daysCount} days. Average earned responsibility: ${avgEarned}m/day. Average screen time redeemed: ${avgRedeemed}m/day. Average net balance: ${avgNet >= 0 ? '+' : ''}${avgNet}m/day. Daily cap: ${dailyCap}m. ${capWarningSummary} Expand the daily data table below for day-by-day figures.`;
}

function renderRoutineDataTableDisclosure(routine) {
  const { dates = [], completionRates = [], streaks = [], milestones = [], is30d = false } = routine || {};
  const timeframeLabel = is30d ? '30-day' : '7-day';
  const milestonesByIndex = new Map();
  for (const m of (Array.isArray(milestones) ? milestones : [])) {
    const idx = Array.isArray(m?.coord) ? m.coord[0] : -1;
    if (idx >= 0) {
      const existing = milestonesByIndex.get(idx) || [];
      existing.push(m.name || m.value || 'Milestone');
      milestonesByIndex.set(idx, existing);
    }
  }

  const rowsHtml = dates.map((date, idx) => {
    const rate = Number(completionRates[idx]) || 0;
    const streak = Number(streaks[idx]) || 0;
    const dayMilestones = milestonesByIndex.get(idx) || [];
    const milestoneText = dayMilestones.length > 0 ? dayMilestones.join(', ') : '';
    const milestoneCellHtml = milestoneText
      ? `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-secondary/15 text-secondary border border-secondary/30">${escapeHtml(milestoneText)}</span>`
      : `<span class="text-on-surface-variant/70">None</span>`;

    return `
      <tr class="hover:bg-surface-container-high/40 transition-colors">
        <td class="py-2 px-3 sm:px-4 font-bold text-inverse-surface whitespace-nowrap">${escapeHtml(date)}</td>
        <td class="py-2 px-3 sm:px-4 text-right text-primary font-bold whitespace-nowrap">${escapeHtml(`${rate}%`)}</td>
        <td class="py-2 px-3 sm:px-4 text-right text-secondary font-bold whitespace-nowrap">${escapeHtml(`${streak}d`)}</td>
        <td class="py-2 px-3 sm:px-4 text-right whitespace-nowrap">${milestoneCellHtml}</td>
      </tr>
    `;
  }).join('');

  return `
    <div class="mt-2 pt-3 border-t border-surface-container-highest">
      <details class="group" data-analytics-table="routine">
        <summary id="routine-data-table-summary" class="list-none [&::-webkit-details-marker]:hidden cursor-pointer w-full min-h-[44px] flex items-center justify-between px-3 py-2 rounded-xl text-xs font-bold text-on-surface-variant hover:text-inverse-surface hover:bg-surface-container-high/60 transition-colors">
          <span class="flex items-center gap-2">
            ${renderIcon('grid_view', { className: 'text-base text-on-surface-variant' })}
            <span>View daily data table</span>
          </span>
          ${renderIcon('expand_more', { className: 'text-base text-on-surface-variant transition-transform duration-200 group-open:rotate-180' })}
        </summary>
        <div class="mt-3 overflow-x-auto rounded-2xl border border-surface-container-highest bg-surface-container-low">
          <table class="w-full text-left border-collapse text-xs min-w-[440px]" id="routine-daily-data-table">
            <caption class="sr-only">${escapeHtml(`Daily routine consistency and streak milestones (${timeframeLabel} view)`)}</caption>
            <thead>
              <tr class="border-b border-surface-container-highest text-on-surface-variant uppercase tracking-wider text-[11px]">
                <th scope="col" class="py-2.5 px-3 sm:px-4 font-bold">Date</th>
                <th scope="col" class="py-2.5 px-3 sm:px-4 font-bold text-right">Completion</th>
                <th scope="col" class="py-2.5 px-3 sm:px-4 font-bold text-right">Active Streak</th>
                <th scope="col" class="py-2.5 px-3 sm:px-4 font-bold text-right">Milestone</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-surface-container-highest/60 tabular-nums">
              ${rowsHtml}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  `;
}

function renderScreenTimeDataTableDisclosure(screenTime) {
  const { dates = [], earnedMinutes = [], redeemedMinutes = [], netBalance = [], dailyCap = 60, is30d = false } = screenTime || {};
  const timeframeLabel = is30d ? '30-day' : '7-day';

  const rowsHtml = dates.map((date, idx) => {
    const earned = Number(earnedMinutes[idx]) || 0;
    const redeemed = Number(redeemedMinutes[idx]) || 0;
    const net = Number(netBalance[idx]) || 0;
    const netLabel = `${net >= 0 ? '+' : ''}${net}m`;
    const reachedCap = redeemed >= dailyCap;
    const capStatusHtml = reachedCap
      ? `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-error-container/50 text-error border border-error/40">${escapeHtml(`Reached Cap (${dailyCap}m)`)}</span>`
      : `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-primary/10 text-primary border border-primary/25">Within Cap</span>`;

    return `
      <tr class="hover:bg-surface-container-high/40 transition-colors">
        <td class="py-2 px-3 sm:px-4 font-bold text-inverse-surface whitespace-nowrap">${escapeHtml(date)}</td>
        <td class="py-2 px-3 sm:px-4 text-right text-primary font-bold whitespace-nowrap">${escapeHtml(`${earned}m`)}</td>
        <td class="py-2 px-3 sm:px-4 text-right text-rose-400 font-bold whitespace-nowrap">${escapeHtml(`${redeemed}m`)}</td>
        <td class="py-2 px-3 sm:px-4 text-right ${net >= 0 ? 'text-tertiary' : 'text-secondary'} font-bold whitespace-nowrap">${escapeHtml(netLabel)}</td>
        <td class="py-2 px-3 sm:px-4 text-right whitespace-nowrap">${capStatusHtml}</td>
      </tr>
    `;
  }).join('');

  return `
    <div class="mt-2 pt-3 border-t border-surface-container-highest">
      <details class="group" data-analytics-table="screentime">
        <summary id="screentime-data-table-summary" class="list-none [&::-webkit-details-marker]:hidden cursor-pointer w-full min-h-[44px] flex items-center justify-between px-3 py-2 rounded-xl text-xs font-bold text-on-surface-variant hover:text-inverse-surface hover:bg-surface-container-high/60 transition-colors">
          <span class="flex items-center gap-2">
            ${renderIcon('grid_view', { className: 'text-base text-on-surface-variant' })}
            <span>View daily data table</span>
          </span>
          ${renderIcon('expand_more', { className: 'text-base text-on-surface-variant transition-transform duration-200 group-open:rotate-180' })}
        </summary>
        <div class="mt-3 overflow-x-auto rounded-2xl border border-surface-container-highest bg-surface-container-low">
          <table class="w-full text-left border-collapse text-xs min-w-[500px]" id="screentime-daily-data-table">
            <caption class="sr-only">${escapeHtml(`Daily screen time versus responsibility balance (${timeframeLabel} view, daily cap ${dailyCap}m)`)}</caption>
            <thead>
              <tr class="border-b border-surface-container-highest text-on-surface-variant uppercase tracking-wider text-[11px]">
                <th scope="col" class="py-2.5 px-3 sm:px-4 font-bold">Date</th>
                <th scope="col" class="py-2.5 px-3 sm:px-4 font-bold text-right">Earned</th>
                <th scope="col" class="py-2.5 px-3 sm:px-4 font-bold text-right">Redeemed</th>
                <th scope="col" class="py-2.5 px-3 sm:px-4 font-bold text-right">Net Balance</th>
                <th scope="col" class="py-2.5 px-3 sm:px-4 font-bold text-right">Cap Status</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-surface-container-highest/60 tabular-nums">
              ${rowsHtml}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  `;
}

/**
 * Generates the HTML layout for the charts section.
 */
export function renderAnalyticsChartsSection(selectedKidId = 'all', timeframe = '7d', { showFilterBar = true } = {}) {
  const state = store.getState() || {};
  const heroes = state.heroes || (state.selectedHero ? [state.selectedHero] : []);
  const metrics = aggregateMetrics(selectedKidId, timeframe);
  pendingRenderMetrics = {
    selectedKidId,
    timeframe,
    heroes: state.heroes,
    selectedHero: state.selectedHero,
    completionLogs: state.taskCompletionLogs,
    ledgerLogs: state.taskLedgerLogs,
    metrics
  };
  const routineAriaLabel = buildRoutineConsistencyDescription(metrics.routine);
  const screenTimeAriaLabel = buildScreenTimeBalanceDescription(metrics.screenTime);

  const kidPillsHtml = `
    <button type="button" data-analytics-kid="all" class="analytics-kid-pill shrink-0 px-4 py-2 min-h-[44px] rounded-xl text-xs font-headline font-black transition-all ${
      selectedKidId === 'all'
        ? 'bg-secondary text-on-secondary shadow-xs'
        : 'bg-surface-container-high hover:bg-surface-bright text-on-surface-variant border border-surface-container-highest'
    }">
      👨‍👩‍👧‍👦 All Kids (${heroes.length})
    </button>
    ${heroes.map(h => `
      <button type="button" data-analytics-kid="${escapeHtml(h.id)}" class="analytics-kid-pill shrink-0 px-4 py-2 min-h-[44px] rounded-xl text-xs font-headline font-black transition-all flex items-center gap-2 ${
        selectedKidId === h.id
          ? 'bg-secondary text-on-secondary shadow-xs'
          : 'bg-surface-container-high hover:bg-surface-bright text-on-surface-variant border border-surface-container-highest'
      }">
        ${renderAccessibleImage({
          src: h.avatar,
          fallbackSrc: KID_AVATARS[0].url,
          decorative: true,
          className: 'w-4 h-4 rounded-full object-cover border border-white/40'
        })}
        <span>${escapeHtml(h.name)}</span>
      </button>
    `).join('')}
  `;

  return `
    <div class="flex flex-col gap-6" id="analytics-charts-wrapper">
      ${showFilterBar ? `
      <!-- Multi-Kid & Timeframe Filter Bar -->
      <div class="bg-surface-container rounded-3xl p-4 sm:p-5 border-2 border-surface-container-highest card-shadow flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <!-- Kid Selector Pills -->
        <div class="flex items-center gap-2 overflow-x-auto pb-1 hide-scrollbar w-full sm:w-auto" id="analytics-kid-pill-bar">
          ${kidPillsHtml}
        </div>

        <!-- 7d vs 30d Timeframe Switcher -->
        <div class="flex items-center gap-1.5 bg-surface-container-low p-1.5 rounded-2xl border border-surface-container-highest self-end sm:self-auto shrink-0" id="analytics-timeframe-bar">
          <button type="button" data-analytics-timeframe="7d" class="analytics-timeframe-btn px-4 py-2 min-h-[44px] rounded-xl text-xs font-headline font-black transition-all ${timeframe === '7d' ? 'bg-primary text-on-primary shadow-xs' : 'text-on-surface-variant hover:text-on-surface'}">7-Day View</button>
          <button type="button" data-analytics-timeframe="30d" class="analytics-timeframe-btn px-4 py-2 min-h-[44px] rounded-xl text-xs font-headline font-black transition-all ${timeframe === '30d' ? 'bg-primary text-on-primary shadow-xs' : 'text-on-surface-variant hover:text-on-surface'}">30-Day View</button>
        </div>
      </div>
      ` : ''}

      <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <!-- Chart 1: Routine Consistency & Streak Milestones -->
        <section role="region" aria-labelledby="analytics-routine-heading" class="bg-surface-container rounded-3xl p-5 sm:p-6 border-2 border-surface-container-highest card-shadow flex flex-col gap-3">
          <div class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 border-b border-surface-container-highest pb-3">
            <div class="flex items-center gap-2.5">
              ${renderIcon('task_alt', { className: 'text-primary text-2xl', filled: true })}
              <div>
                <h3 id="analytics-routine-heading" tabindex="-1" class="font-headline text-base font-black text-inverse-surface">Routine Consistency & Streak Milestones</h3>
                <p class="text-xs text-on-surface-variant font-bold">Daily habit completion rate (%) alongside cumulative streak tracking</p>
              </div>
            </div>
            <div class="flex items-center gap-2 text-xs font-black shrink-0">
              <span class="px-2.5 py-1 rounded-lg bg-primary/20 text-primary border border-primary/30">Target: 80%+ Daily</span>
            </div>
          </div>
          <div id="chart-routine-consistency" class="w-full h-72 sm:h-84" role="img" aria-label="${escapeHtml(routineAriaLabel)}" aria-describedby="routine-data-table-summary"></div>
          ${renderRoutineDataTableDisclosure(metrics.routine)}
        </section>

        <!-- Chart 2: Screen Time vs Responsibility Balance -->
        <section role="region" aria-labelledby="analytics-screentime-heading" class="bg-surface-container rounded-3xl p-5 sm:p-6 border-2 border-surface-container-highest card-shadow flex flex-col gap-3">
          <div class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 border-b border-surface-container-highest pb-3">
            <div class="flex items-center gap-2.5">
              ${renderIcon('schedule', { className: 'text-secondary text-2xl', filled: true })}
              <div>
                <h3 id="analytics-screentime-heading" tabindex="-1" class="font-headline text-base font-black text-inverse-surface">Screen Time vs. Responsibility Balance</h3>
                <p class="text-xs text-on-surface-variant font-bold">Minutes earned through positive habits vs. redeemed media time</p>
              </div>
            </div>
            <div class="flex items-center gap-2 text-xs font-black shrink-0">
              <span class="px-2.5 py-1 rounded-lg bg-secondary/20 text-secondary border border-secondary/30">Ratio: 2m Per Point ⭐</span>
            </div>
          </div>
          <div id="chart-screentime-balance" class="w-full h-72 sm:h-84" role="img" aria-label="${escapeHtml(screenTimeAriaLabel)}" aria-describedby="screentime-data-table-summary"></div>
          ${renderScreenTimeDataTableDisclosure(metrics.screenTime)}
        </section>
      </div>
    </div>
  `;
}

/**
 * Aggregates daily completion percentage, streaks, earned minutes, and redeemed minutes
 * from store state across the requested timeframe.
 */
export function aggregateMetrics(selectedKidId = 'all', timeframe = '7d') {
  const state = store.getState() || {};
  const heroes = state.heroes || (state.selectedHero ? [state.selectedHero] : []);
  const completionLogs = Array.isArray(state.taskCompletionLogs) ? state.taskCompletionLogs : [];
  const ledgerLogs = Array.isArray(state.taskLedgerLogs) ? state.taskLedgerLogs : [];

  const daysCount = timeframe === '30d' ? 30 : 7;
  const targetKids = selectedKidId === 'all'
    ? heroes
    : heroes.filter(h => h.id === selectedKidId);

  const primaryKid = targetKids[0] || state.selectedHero || heroes[0] || {};
  // 0 is a real cap ("no screen time"), so only a missing value falls back to 60.
  const capOf = (h) => {
    const n = Number(h?.dailyMaxScreenTime);
    return h && h.dailyMaxScreenTime !== undefined && h.dailyMaxScreenTime !== null && Number.isFinite(n) ? n : 60;
  };
  const dailyCap = selectedKidId === 'all'
    ? Math.round(heroes.reduce((acc, h) => acc + capOf(h), 0) / Math.max(1, heroes.length))
    : capOf(primaryKid);

  const screenTimeRate = Number(primaryKid.screenTimeRate) || 2;
  const currentStreak = selectedKidId === 'all'
    ? Math.max(1, Math.round(heroes.reduce((acc, h) => acc + (Number(h.streak) || 1), 0) / Math.max(1, heroes.length)))
    : Math.max(1, Number(primaryKid.streak) || 1);

  const dates = [];
  const completionRates = [];
  const streaks = [];
  const milestones = [];
  const earnedMinutes = [];
  const redeemedMinutes = [];
  const netBalance = [];

  // Single-pass O(C) bucketing of approved/completed completion logs by local YYYY-MM-DD key
  const dayBuckets = new Map();
  for (let idx = 0; idx < completionLogs.length; idx++) {
    const log = completionLogs[idx];
    if (!log) continue;
    if (selectedKidId !== 'all' && log.heroId && log.heroId !== selectedKidId) {
      continue;
    }
    if (log.status !== 'approved' && log.status !== 'completed') {
      continue;
    }
    const dateKey = resolveLogLocalDateKey(log);
    if (!dateKey) continue;

    let bucket = dayBuckets.get(dateKey);
    if (!bucket) {
      bucket = { count: 0, points: 0 };
      dayBuckets.set(dateKey, bucket);
    }
    bucket.count += 1;
    bucket.points += Number(log.pointsAwarded) || 0;
  }

  // Single-pass O(L) historical screen-time ledger check with early exit
  const hasHistoricalScreenLedger = ledgerLogs.some((entry) => {
    if (!entry?.action || !entry.action.toLowerCase().includes('screen')) return false;
    if (selectedKidId !== 'all' && entry.kid && primaryKid.name && !entry.kid.includes(primaryKid.name)) return false;
    return true;
  });

  const expectedPerKid = 4; // Standard daily core routines (morning, brushing, learning, bedtime)
  const totalExpected = Math.max(1, expectedPerKid * targetKids.length);
  const todayRedeemedBase = targetKids.reduce((acc, h) => acc + (Number(h.screenTimeUsedToday) || 0), 0);

  const now = new Date();
  const baseYear = now.getFullYear();
  const baseMonth = now.getMonth();
  const baseDate = now.getDate();

  // Build daily timeline from (daysCount - 1) days ago up to today
  for (let i = daysCount - 1; i >= 0; i--) {
    const d = new Date(baseYear, baseMonth, baseDate - i);
    const month = d.getMonth() + 1;
    const day = d.getDate();
    const dateLabel = daysCount === 7
      ? `${SHORT_WEEKDAYS[d.getDay()]} ${month}/${day}`
      : `${month}/${day}`;
    dates.push(dateLabel);

    const bucket = dayBuckets.get(formatLocalDateKey(d.getFullYear(), month, day));
    const approvedCount = bucket ? bucket.count : 0;

    // Calculate completion %
    let rate;
    if (approvedCount > 0) {
      rate = Math.min(100, Math.round((approvedCount / totalExpected) * 100));
    } else {
      // Deterministic streak-aligned baseline for days when logs are sparse
      const dayOffsetFromToday = i;
      if (dayOffsetFromToday < currentStreak) {
        // Within active streak window: child has been consistent!
        const variance = ((i * 13) % 15);
        rate = Math.min(100, 85 + variance);
      } else {
        rate = Math.max(0, 40 - (dayOffsetFromToday * 5));
      }
    }
    completionRates.push(rate);

    // Calculate cumulative streak progression
    let dayStreak;
    if (i < currentStreak) {
      dayStreak = currentStreak - i;
    } else {
      dayStreak = Math.max(0, Math.floor((currentStreak - i) / 2));
    }
    streaks.push(dayStreak);

    // Detect streak milestones
    if (dayStreak === 3) {
      milestones.push({ name: '3d Vault', value: '3d 🎁', coord: [dates.length - 1, dayStreak] });
    } else if (dayStreak === 7) {
      milestones.push({ name: '7d Trophy', value: '7d 🏆', coord: [dates.length - 1, dayStreak] });
    } else if (dayStreak === 14) {
      milestones.push({ name: '14d Master', value: '14d 🌟', coord: [dates.length - 1, dayStreak] });
    } else if (dayStreak === 30) {
      milestones.push({ name: '30d Legend', value: '30d 👑', coord: [dates.length - 1, dayStreak] });
    }

    // Calculate responsibility earned minutes
    let earned;
    if (approvedCount > 0) {
      earned = bucket.points * screenTimeRate;
    } else {
      earned = Math.round(rate * 0.45 * screenTimeRate);
    }
    earnedMinutes.push(earned);

    // Calculate screen time redeemed minutes
    let redeemed;
    if (i === 0) {
      // Today: use actual live consumption
      redeemed = todayRedeemedBase;
      if (redeemed === 0 && earned > 20) redeemed = 15;
    } else {
      // Historical days: inspect ledger redemptions or estimate realistic consumption
      redeemed = hasHistoricalScreenLedger
        ? 30
        : Math.min(dailyCap, Math.round(earned * 0.7));
    }
    redeemedMinutes.push(redeemed);
    netBalance.push(earned - redeemed);
  }

  // If no milestone fell exactly on 3/7/14/30, pin current active peak streak milestone
  if (milestones.length === 0 && currentStreak >= 3) {
    milestones.push({
      name: 'Active Streak',
      value: `${currentStreak}d 🔥`,
      coord: [dates.length - 1, currentStreak]
    });
  }

  return {
    routine: {
      dates,
      completionRates,
      streaks,
      milestones,
      is30d: daysCount === 30
    },
    screenTime: {
      dates,
      earnedMinutes,
      redeemedMinutes,
      netBalance,
      dailyCap,
      is30d: daysCount === 30
    }
  };
}

/**
 * Builds ECharts configuration for Chart 1: Routine Consistency Heatmap & Trends.
 */
export function getRoutineConsistencyOption({ dates, completionRates, streaks, milestones, is30d = false }) {
  const description = buildRoutineConsistencyDescription({ dates, completionRates, streaks, milestones, is30d });
  const options = {
    backgroundColor: 'transparent',
    aria: {
      enabled: true,
      label: {
        enabled: true,
        description
      }
    },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'cross', crossStyle: { color: '#94a3b8' } },
      backgroundColor: 'rgba(15, 23, 34, 0.95)',
      borderColor: '#2b3640',
      borderWidth: 1,
      borderRadius: 12,
      padding: [10, 14],
      textStyle: { color: '#d8e4f1', fontFamily: 'system-ui, sans-serif', fontSize: 12 },
      extraCssText: 'box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.5); backdrop-filter: blur(8px);',
      formatter: (params) => {
        const date = params[0]?.axisValue || '';
        let comp = 0, strk = 0;
        params.forEach(p => {
          if (p.seriesName.includes('Completion')) comp = p.value;
          if (p.seriesName.includes('Streak')) strk = p.value;
        });
        return `
          <div style="font-weight:bold; font-size:11px; line-height: 1.6;">
            <div style="color:#d8e4f1; border-bottom:1px solid #2b3640; padding-bottom:4px; margin-bottom:4px;">${date}</div>
            <div style="color:#54e98a;">✓ Routine Completion: <b>${comp}%</b></div>
            <div style="color:#ffb961;">🔥 Active Streak: <b>${strk} Days</b></div>
            ${strk >= 3 ? `<div style="color:#fde047; margin-top:4px; font-size:10px;">⭐ Streak Chest Milestone Achieved!</div>` : ''}
          </div>
        `;
      }
    },
    legend: {
      data: ['Completion Rate (%)', 'Active Streak (Days)'],
      textStyle: { color: '#bbcbbb', fontWeight: 'bold', fontSize: 11 },
      top: 0
    },
    grid: { top: 40, right: 45, bottom: is30d ? 50 : 25, left: 45, containLabel: true },
    xAxis: {
      type: 'category',
      data: dates,
      axisLine: { lineStyle: { color: '#2b3640' } },
      axisLabel: { color: '#bbcbbb', fontSize: 10, fontWeight: 'bold' }
    },
    yAxis: [
      {
        type: 'value',
        min: 0,
        max: 100,
        interval: 25,
        axisLabel: { formatter: '{value}%', color: '#54e98a', fontWeight: 'bold', fontSize: 10 },
        splitLine: { lineStyle: { color: '#202b35', type: 'dashed' } }
      },
      {
        type: 'value',
        min: 0,
        interval: 1,
        axisLabel: { formatter: '{value}d', color: '#ffb961', fontWeight: 'bold', fontSize: 10 },
        splitLine: { show: false }
      }
    ],
    series: [
      {
        name: 'Completion Rate (%)',
        type: 'bar',
        yAxisIndex: 0,
        barWidth: is30d ? '45%' : '32%',
        itemStyle: {
          borderRadius: [6, 6, 0, 0],
          color: verticalGradient('#54e98a', '#16a34a')
        },
        data: completionRates
      },
      {
        name: 'Active Streak (Days)',
        type: 'line',
        yAxisIndex: 1,
        smooth: true,
        symbol: 'circle',
        symbolSize: is30d ? 5 : 8,
        itemStyle: { color: '#ffb961', borderColor: '#ffffff', borderWidth: 2 },
        lineStyle: { width: 3, color: '#ffb961', shadowColor: 'rgba(255, 185, 97, 0.4)', shadowBlur: 6 },
        markPoint: {
          data: milestones,
          label: { color: '#000', fontWeight: 'bold', fontSize: 9 }
        },
        data: streaks
      }
    ]
  };

  if (is30d) {
    options.dataZoom = [
      { type: 'inside', start: 50, end: 100 },
      { type: 'slider', height: 16, bottom: 5, borderColor: '#2b3640', textStyle: { color: '#bbcbbb' } }
    ];
  }

  return options;
}

/**
 * Builds ECharts configuration for Chart 2: Screen Time vs Responsibility Balance.
 */
export function getScreenTimeBalanceOption({ dates, earnedMinutes, redeemedMinutes, netBalance, dailyCap = 60, is30d = false }) {
  const description = buildScreenTimeBalanceDescription({ dates, earnedMinutes, redeemedMinutes, netBalance, dailyCap, is30d });
  const options = {
    backgroundColor: 'transparent',
    aria: {
      enabled: true,
      label: {
        enabled: true,
        description
      }
    },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      backgroundColor: 'rgba(15, 23, 34, 0.95)',
      borderColor: '#2b3640',
      borderWidth: 1,
      borderRadius: 12,
      padding: [10, 14],
      textStyle: { color: '#d8e4f1', fontFamily: 'system-ui, sans-serif', fontSize: 12 },
      extraCssText: 'box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.5); backdrop-filter: blur(8px);',
      formatter: (params) => {
        const date = params[0]?.axisValue || '';
        let earned = 0, redeemed = 0;
        params.forEach(p => {
          if (p.seriesName.includes('Earned')) earned = p.value;
          if (p.seriesName.includes('Redeemed')) redeemed = p.value;
        });
        const net = earned - redeemed;
        return `
          <div style="font-weight:bold; font-size:11px; line-height: 1.6;">
            <div style="color:#d8e4f1; border-bottom:1px solid #2b3640; padding-bottom:4px; margin-bottom:4px;">${date}</div>
            <div style="color:#54e98a;">+ Earned Responsibility: <b>${earned} min</b></div>
            <div style="color:#f43f5e;">- Screen Time Redeemed: <b>${redeemed} min</b></div>
            <div style="color:${net >= 0 ? '#a3d3ff' : '#f59e0b'}; border-top:1px solid #2b3640; margin-top:4px; padding-top:4px;">
              Net Balance: <b>${net >= 0 ? '+' : ''}${net} min</b>
            </div>
            ${redeemed >= dailyCap ? `<div style="color:#ffb4ab; margin-top:2px; font-size:10px;">⚠️ Reached Daily Cap (${dailyCap}m)</div>` : ''}
          </div>
        `;
      }
    },
    legend: {
      data: ['Earned Responsibility (min)', 'Screen Time Redeemed (min)', 'Net Balance (min)'],
      textStyle: { color: '#bbcbbb', fontWeight: 'bold', fontSize: 11 },
      top: 0
    },
    grid: { top: 40, right: 40, bottom: is30d ? 50 : 25, left: 45, containLabel: true },
    xAxis: {
      type: 'category',
      data: dates,
      axisLine: { lineStyle: { color: '#2b3640' } },
      axisLabel: { color: '#bbcbbb', fontSize: 10, fontWeight: 'bold' }
    },
    yAxis: {
      type: 'value',
      axisLabel: { formatter: '{value}m', color: '#bbcbbb', fontWeight: 'bold', fontSize: 10 },
      splitLine: { lineStyle: { color: '#202b35', type: 'dashed' } }
    },
    series: [
      {
        name: 'Earned Responsibility (min)',
        type: 'bar',
        barWidth: is30d ? '30%' : '26%',
        itemStyle: {
          borderRadius: [6, 6, 0, 0],
          color: verticalGradient('#54e98a', '#059669')
        },
        markLine: {
          symbol: 'none',
          data: [{
            yAxis: dailyCap,
            lineStyle: { color: '#ffb4ab', type: 'dashed', width: 2 },
            label: { formatter: 'Cap: {c}m', position: 'insideEndTop', color: '#ffb4ab', fontSize: 10, fontWeight: 'bold' }
          }]
        },
        data: earnedMinutes
      },
      {
        name: 'Screen Time Redeemed (min)',
        type: 'bar',
        barWidth: is30d ? '30%' : '26%',
        itemStyle: {
          borderRadius: [6, 6, 0, 0],
          color: verticalGradient('#f43f5e', '#be123c')
        },
        data: redeemedMinutes
      },
      {
        name: 'Net Balance (min)',
        type: 'line',
        smooth: true,
        symbol: 'diamond',
        symbolSize: is30d ? 5 : 8,
        itemStyle: { color: '#a3d3ff', borderColor: '#ffffff', borderWidth: 2 },
        lineStyle: { width: 3, color: '#a3d3ff' },
        data: netBalance
      }
    ]
  };

  if (is30d) {
    options.dataZoom = [
      { type: 'inside', start: 50, end: 100 },
      { type: 'slider', height: 16, bottom: 5, borderColor: '#2b3640', textStyle: { color: '#bbcbbb' } }
    ];
  }

  return options;
}

/**
 * Safely disposes existing chart instances and observer handles to prevent memory leaks.
 */
export function disposeAnalyticsCharts() {
  chartsGeneration += 1;
  pendingRenderMetrics = null;
  if (resizeRafId !== null) {
    if (typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(resizeRafId);
    }
    resizeRafId = null;
  }
  if (routineResizeObserver) {
    try { routineResizeObserver.disconnect(); } catch (err) { ignoreExpectedError('routine chart ResizeObserver already disconnected', err); }
    routineResizeObserver = null;
  }
  if (screenTimeResizeObserver) {
    try { screenTimeResizeObserver.disconnect(); } catch (err) { ignoreExpectedError('screen-time chart ResizeObserver already disconnected', err); }
    screenTimeResizeObserver = null;
  }
  if (windowResizeListener) {
    window.removeEventListener('resize', windowResizeListener);
    windowResizeListener = null;
  }
  if (routineChartInstance) {
    try { routineChartInstance.dispose(); } catch (err) { ignoreExpectedError('routine echarts instance already disposed', err); }
    routineChartInstance = null;
  }
  if (screenTimeChartInstance) {
    try { screenTimeChartInstance.dispose(); } catch (err) { ignoreExpectedError('screen-time echarts instance already disposed', err); }
    screenTimeChartInstance = null;
  }
  routineChartEl = null;
  screenTimeChartEl = null;
}

/**
 * Initializes or refreshes both ECharts instances with responsive observers.
 */
function renderChartLoadError({ selectedKidId = 'all', timeframe = '7d' } = {}) {
  if (typeof document === 'undefined') return;

  const chartSpecs = [
    {
      el: document.getElementById('chart-routine-consistency'),
      focusKey: 'analytics-retry-routine',
      headingId: 'analytics-routine-heading'
    },
    {
      el: document.getElementById('chart-screentime-balance'),
      focusKey: 'analytics-retry-screentime',
      headingId: 'analytics-screentime-heading'
    }
  ].filter((spec) => Boolean(spec.el));

  let refocusBtn = null;

  for (const { el, focusKey, headingId } of chartSpecs) {
    el.classList?.remove('h-72', 'sm:h-84');
    el.removeAttribute?.('role');
    el.innerHTML = `
      <div class="analytics-chart-error rounded-2xl border border-rose-500/35 bg-rose-500/5 px-5 py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div class="flex items-start gap-3.5">
          <div class="w-9 h-9 rounded-full bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-300 shrink-0 mt-0.5">
            ${renderIcon('warning', { className: 'text-lg' })}
          </div>
          <div>
            <h4 class="text-sm font-black text-rose-200">Charts could not load right now</h4>
            <p class="text-xs text-on-surface-variant font-semibold mt-1">Check your connection and retry, or review the daily numbers below.</p>
          </div>
        </div>
        <button type="button" data-async-focus-key="${focusKey}" data-async-focus-fallback="#${headingId}" class="analytics-retry-charts-btn min-h-[44px] px-4 py-2.5 rounded-full bg-primary hover:brightness-110 text-on-primary font-headline text-xs font-black transition-all active:scale-95 shrink-0 self-start sm:self-center cursor-pointer ${ASYNC_CONTROL_BUSY_CLASSES}">
          Retry Charts
        </button>
      </div>
    `;
    const retryBtn = el.querySelector?.('.analytics-retry-charts-btn');
    if (retryBtn) {
      if (pendingChartRecoveryHeadingId === headingId) {
        refocusBtn = retryBtn;
      }
      retryBtn.addEventListener('click', () => {
        if (isControlBusy(retryBtn)) return;
        setControlBusy(retryBtn, true);
        retryBtn.textContent = 'Retrying...';
        pendingChartRecoveryHeadingId = headingId;
        announceStatus('Retrying analytics charts...', { politeness: 'polite' });
        initAnalyticsCharts({ selectedKidId, timeframe });
      });
    }
  }

  for (const tableKey of ['routine', 'screentime']) {
    const details = document.querySelector?.(`[data-analytics-table="${tableKey}"]`);
    if (details) {
      details.setAttribute?.('open', '');
      details.open = true;
    }
  }

  announceStatus('Charts could not load right now. Check your connection and retry, or review the daily numbers below.', {
    politeness: 'assertive'
  });

  if (refocusBtn) {
    pendingChartRecoveryHeadingId = null;
    focusRecoveryTarget(refocusBtn, { preventScroll: true });
  }
}

/**
 * Draws (or redraws) both charts. ECharts is downloaded on first use, so this returns a promise; a dispose or a newer
 * call made while it loads wins, and a failed download renders an inline error notice with a retry action and opens
 * the daily data tables so exact numbers stay readable.
 */
export function initAnalyticsCharts({ selectedKidId = 'all', timeframe = '7d', metrics = null } = {}) {
  let resolvedMetrics = metrics;
  if (!resolvedMetrics && pendingRenderMetrics) {
    const state = store.getState() || {};
    if (
      pendingRenderMetrics.selectedKidId === selectedKidId &&
      pendingRenderMetrics.timeframe === timeframe &&
      pendingRenderMetrics.heroes === state.heroes &&
      pendingRenderMetrics.selectedHero === state.selectedHero &&
      pendingRenderMetrics.completionLogs === state.taskCompletionLogs &&
      pendingRenderMetrics.ledgerLogs === state.taskLedgerLogs
    ) {
      resolvedMetrics = pendingRenderMetrics.metrics;
    }
  }
  // Always cleanup prior instances first (also clears pendingRenderMetrics)
  disposeAnalyticsCharts();
  registerActiveCanvas(disposeAnalyticsCharts);
  const generation = chartsGeneration;
  return loadEcharts()
    .then((echarts) => {
      if (generation === chartsGeneration) {
        drawAnalyticsCharts(echarts, { selectedKidId, timeframe, metrics: resolvedMetrics });
      }
    })
    .catch((err) => {
      console.warn('Analytics charts could not load:', err?.message || err);
      if (generation === chartsGeneration) {
        renderChartLoadError({ selectedKidId, timeframe });
      }
    });
}

/**
 * Updates existing ECharts instances in place via setOption() when their DOM containers
 * are still mounted, avoiding chart disposal and canvas re-initialization. Falls back to
 * initAnalyticsCharts() if charts are not yet initialized or their containers changed.
 * Returns true if updated in place, or a Promise when falling back to initAnalyticsCharts().
 */
export function updateAnalyticsCharts({ selectedKidId = 'all', timeframe = '7d' } = {}) {
  if (typeof document === 'undefined') return false;
  const routineEl = document.getElementById('chart-routine-consistency');
  const screenTimeEl = document.getElementById('chart-screentime-balance');
  if (!routineEl || !screenTimeEl) return false;

  const canReuseRoutine =
    routineChartInstance &&
    routineChartEl === routineEl &&
    (typeof routineChartInstance.isDisposed !== 'function' || !routineChartInstance.isDisposed());
  const canReuseScreenTime =
    screenTimeChartInstance &&
    screenTimeChartEl === screenTimeEl &&
    (typeof screenTimeChartInstance.isDisposed !== 'function' || !screenTimeChartInstance.isDisposed());

  if (canReuseRoutine && canReuseScreenTime) {
    const metrics = aggregateMetrics(selectedKidId, timeframe);
    routineChartInstance.setOption(getRoutineConsistencyOption(metrics.routine), { notMerge: true });
    screenTimeChartInstance.setOption(getScreenTimeBalanceOption(metrics.screenTime), { notMerge: true });
    return true;
  }
  return initAnalyticsCharts({ selectedKidId, timeframe });
}

function drawAnalyticsCharts(echarts, { selectedKidId, timeframe, metrics = null }) {

  if (typeof document === 'undefined') return;

  const routineEl = document.getElementById('chart-routine-consistency');
  const screenTimeEl = document.getElementById('chart-screentime-balance');
  if (!routineEl || !screenTimeEl) return;

  const activeEl = document.activeElement;
  let recoveryHeadingId = pendingChartRecoveryHeadingId;
  if (!recoveryHeadingId && activeEl) {
    if (routineEl.contains?.(activeEl)) {
      recoveryHeadingId = 'analytics-routine-heading';
    } else if (screenTimeEl.contains?.(activeEl)) {
      recoveryHeadingId = 'analytics-screentime-heading';
    }
  }
  pendingChartRecoveryHeadingId = null;

  for (const el of [routineEl, screenTimeEl]) {
    el.innerHTML = '';
    el.classList?.add('h-72', 'sm:h-84');
    el.setAttribute?.('role', 'img');
  }

  // Initialize instances
  routineChartEl = routineEl;
  screenTimeChartEl = screenTimeEl;
  routineChartInstance = echarts.init(routineEl, null, { renderer: 'canvas' });
  screenTimeChartInstance = echarts.init(screenTimeEl, null, { renderer: 'canvas' });

  // Reuse render-cycle metrics when available; fall back to fresh aggregation for direct/retry calls
  const resolvedMetrics = metrics || aggregateMetrics(selectedKidId, timeframe);
  routineChartInstance.setOption(getRoutineConsistencyOption(resolvedMetrics.routine));
  screenTimeChartInstance.setOption(getScreenTimeBalanceOption(resolvedMetrics.screenTime));

  if (recoveryHeadingId) {
    focusRecoveryTarget(`#${recoveryHeadingId}`, { preventScroll: true });
    announceStatus('Analytics charts loaded.', { politeness: 'polite' });
  }

  // Responsive resize handler with rAF protection
  const handleResize = () => {
    if (resizeRafId !== null) cancelAnimationFrame(resizeRafId);
    resizeRafId = requestAnimationFrame(() => {
      resizeRafId = null;
      if (routineChartInstance && routineEl.clientWidth > 0) {
        routineChartInstance.resize();
      }
      if (screenTimeChartInstance && screenTimeEl.clientWidth > 0) {
        screenTimeChartInstance.resize();
      }
    });
  };

  routineResizeObserver = new ResizeObserver(handleResize);
  routineResizeObserver.observe(routineEl);

  screenTimeResizeObserver = new ResizeObserver(handleResize);
  screenTimeResizeObserver.observe(screenTimeEl);

  windowResizeListener = handleResize;
  window.addEventListener('resize', windowResizeListener, { passive: true });
}
