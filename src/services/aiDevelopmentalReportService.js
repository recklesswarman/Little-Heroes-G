import { rexUrl, tracedFetch } from './serverApi.js';
import { cloudFunctionsService } from './cloudFunctionsService.js';
import { auth } from '../config/firebase.js';
import { summarizeHeroWeek, listHeroes, isCountedLog, recordTime } from '../../shared/familyInsights.js';
import {
  sanitizeInterests,
  sanitizeReadingLevel,
  sanitizeFocusHabits
} from '../../shared/heroPersonalization.js';
import { sanitizeAvoidTopics } from '../../shared/heroContextPayload.js';
import { mapSuggestedHabitToSlug } from '../../shared/heroPersonalizationPresets.js';
import { matchesAvoidTopic } from '../../shared/storyEngine/safety.js';
import { householdAvoidTopics } from './companionSafety.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const REPORT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

const REWARD_POOL_ACTIVE = [
  { text: 'Backyard Campout', keywords: 'camping campout outdoors' },
  { text: 'Family Board Game Night', keywords: 'board game games' },
  { text: 'Living Room Dance Party', keywords: 'dance music' },
  { text: 'Creative Art & Drawing Time', keywords: 'art craft drawing' },
  { text: "Pick Tonight's Family Dinner", keywords: 'dinner food cooking' },
  { text: 'Extra 15 Minutes of Family Playtime', keywords: 'play playtime' },
  { text: 'Special Family Celebration Together', keywords: '' }
];

const REWARD_POOL_EMPTY = [
  { text: '15-Minute Family Story Night', keywords: 'story stories reading bedtime' },
  { text: 'Family Board Game Night', keywords: 'board game games' },
  { text: 'Creative Art & Drawing Time', keywords: 'art craft drawing' },
  { text: "Pick Tonight's Family Dinner", keywords: 'dinner food cooking' },
  { text: 'Extra 15 Minutes of Family Playtime', keywords: 'play playtime' },
  { text: 'Special Family Celebration Together', keywords: '' }
];

const NEUTRAL_HABIT_FALLBACK_SLUGS = [
  'morning_routine',
  'cleaning_toys',
  'helping_family',
  'daily_check_in'
];

function expandAvoidTopicVariants(avoidTopics = []) {
  const expanded = [];
  const seen = new Set();
  const add = (term) => {
    const t = String(term || '').trim().toLowerCase();
    if (t.length > 1 && !seen.has(t)) {
      seen.add(t);
      expanded.push(t);
    }
  };
  for (const raw of (Array.isArray(avoidTopics) ? avoidTopics : [])) {
    const t = String(raw || '').trim().toLowerCase();
    if (t.length <= 1) continue;
    add(t);
    if (t.endsWith('ies') && t.length >= 5) add(`${t.slice(0, -3)}y`);
    if (t.endsWith('es') && t.length >= 5) add(t.slice(0, -2));
    if (t.endsWith('s') && !t.endsWith('ss') && t.length >= 4) add(t.slice(0, -1));
    if (t.endsWith('ing') && t.length >= 6) add(t.slice(0, -3));
  }
  return expanded;
}

function textMatchesAvoidTopics(text, avoidTopics = []) {
  if (!text || !Array.isArray(avoidTopics) || avoidTopics.length === 0) return false;
  return matchesAvoidTopic(text, expandAvoidTopicVariants(avoidTopics));
}

function pickSafePoolEntry(pool, avoidTopics = [], ultimateFallback = 'Special Family Celebration Together') {
  for (const entry of pool) {
    const candidate = typeof entry === 'string' ? entry : entry.text;
    const probe = typeof entry === 'string' ? entry : `${entry.text} ${entry.keywords || ''}`.trim();
    if (!textMatchesAvoidTopics(probe, avoidTopics)) {
      return candidate;
    }
  }
  return ultimateFallback;
}

/**
 * Service to aggregate multi-kid activity logs, pet care, games, and routines
 * to generate holistic 4-Pillar Developmental Growth Reports with Gemini.
 */
class AIDevelopmentalReportService {
  constructor() {
    this.storageKey = 'little_heroes_weekly_developmental_reports';
  }

  /**
   * Computes real 7-day metrics using shared/familyInsights.js summarizeHeroWeek
   * so Developmental Reports and weekly notifications report identical numbers.
   */
  computeWindowMetrics({
    state = null,
    hero = null,
    heroes = [],
    completionLogs = [],
    movementSessionHistory = [],
    pendingApprovals = [],
    weekOffset = 0,
    now = Date.now()
  } = {}) {
    const endMs = now - (weekOffset * 7 * DAY_MS);
    const startMs = endMs - (7 * DAY_MS);
    const effectiveState = state || {
      heroes,
      taskCompletionLogs: completionLogs,
      movementSessionHistory,
      pendingApprovals
    };
    const targetHeroes = hero
      ? [hero]
      : (listHeroes(effectiveState).length > 0 ? listHeroes(effectiveState) : (Array.isArray(heroes) ? heroes : []));

    const summaries = targetHeroes.map((h) => summarizeHeroWeek(effectiveState, h, { now: endMs, days: 7 }));
    const heroIdSet = new Set(targetHeroes.map((h) => h && h.id).filter(Boolean));
    const allLogs = Array.isArray(effectiveState.taskCompletionLogs) ? effectiveState.taskCompletionLogs : completionLogs;
    const relevantLogs = allLogs.filter((log) => {
      if (!log || !isCountedLog(log)) return false;
      const t = recordTime(log);
      if (!Number.isFinite(t) || t <= startMs || t > endMs) return false;
      if (hero) return log.heroId === hero.id;
      return heroIdSet.size === 0 || !log.heroId || heroIdSet.has(log.heroId);
    });

    const choresDone = summaries.reduce((sum, s) => sum + (s.choresDone || 0), 0);
    const approvedChores = relevantLogs.filter((l) => l.status === 'approved').length;
    const activeDays = hero
      ? (summaries[0]?.activeDays || 0)
      : Math.min(7, summaries.reduce((max, s) => Math.max(max, s.activeDays || 0), 0));
    const readingSessions = summaries.reduce((sum, s) => sum + (s.readingSessions || 0), 0);
    const brushSessions = summaries.reduce((sum, s) => sum + (s.brushSessions || 0), 0);
    const workouts = summaries.reduce((sum, s) => sum + (s.workouts || 0), 0);
    const workoutMinutes = summaries.reduce((sum, s) => sum + (s.workoutMinutes || 0), 0);
    const bedtimeStories = summaries.reduce((sum, s) => sum + (s.bedtimeStories || 0), 0);
    const pictureBooksOpened = summaries.reduce((sum, s) => sum + (s.pictureBooksOpened || 0), 0);
    const arcadeSessions = summaries.reduce((sum, s) => sum + (s.arcadeSessions || 0), 0);
    const pointsEarned = summaries.reduce((sum, s) => sum + (s.pointsEarned || 0), 0);
    const streak = hero
      ? (summaries[0]?.streak || 0)
      : summaries.reduce((max, s) => Math.max(max, s.streak || 0), 0);
    const pendingChores = summaries.reduce((sum, s) => sum + (s.pendingChores || 0), 0);

    const morningRoutines = relevantLogs.filter(
      (l) => (l.taskTitle || '').toLowerCase().includes('bed') || (l.timeString || '').includes('AM')
    ).length;

    const gameLogs = relevantLogs.filter((l) => l.zone === 'Adventure Learning Games');
    const totalGames = gameLogs.length;
    const totalGameStars = gameLogs.reduce((acc, l) => acc + (Number(l.starsEarned) || 1), 0);
    const uniqueSubjects = Array.from(new Set(gameLogs.map((l) => l.subject).filter(Boolean)));

    const movementLogs = relevantLogs.filter((l) => l.zone === 'Gross Motor & Dance Party' || l.category === 'gross_motor');
    const totalMovementSessions = Math.max(workouts, movementLogs.length);
    const totalMovementMinutes = Math.max(
      workoutMinutes,
      movementLogs.reduce((acc, l) => acc + (Number(l.durationMinutes) || 0), 0)
    );
    const feverBursts = movementLogs.reduce((acc, l) => acc + (Number(l.feverBursts) || 0), 0);

    const expeditionLogs = relevantLogs.filter((l) => l.zone === 'Pet Expeditions' || l.category === 'companion_exploration');
    const totalExpeditions = expeditionLogs.length;

    const inWindowMaxTime = (records) => {
      let maxT = 0;
      for (const rec of (Array.isArray(records) ? records : [])) {
        const t = recordTime(rec);
        if (Number.isFinite(t) && t > startMs && t <= endMs && t > maxT) {
          maxT = t;
        }
      }
      return maxT;
    };
    const relevantWorkouts = (Array.isArray(effectiveState.movementSessionHistory) ? effectiveState.movementSessionHistory : movementSessionHistory)
      .filter((m) => m && (hero ? m.heroId === hero.id : (heroIdSet.size === 0 || !m.heroId || heroIdSet.has(m.heroId))));
    const latestActivityAt = Math.max(
      inWindowMaxTime(relevantLogs),
      inWindowMaxTime(relevantWorkouts),
      ...targetHeroes.map((h) => Math.max(
        inWindowMaxTime(h?.dentalBattleHistory),
        inWindowMaxTime(h?.bedtimeHistory),
        inWindowMaxTime(h?.pictureBookLibrary?.recentlyOpened),
        inWindowMaxTime(h?.arcadeSessionHistory)
      ))
    );

    return {
      summaries,
      relevantLogs,
      totalChores: choresDone,
      approvedChores,
      activeDays,
      readingSessions,
      brushSessions,
      morningRoutines,
      hygieneBattles: brushSessions,
      totalGames,
      totalGameStars,
      uniqueSubjects,
      totalMovementMinutes,
      totalMovementSessions,
      feverBursts,
      totalExpeditions,
      bedtimeStories,
      pictureBooksOpened,
      arcadeSessions,
      pointsEarned,
      streak,
      pendingChores,
      latestActivityAt
    };
  }

  /**
   * Resolves the unified sanitized household avoidTopics list from an explicit override,
   * passed state snapshot, and store-backed householdAvoidTopics().
   */
  resolveAvoidTopics({ avoidTopics = null, state = null } = {}) {
    if (Array.isArray(avoidTopics)) {
      return sanitizeAvoidTopics(avoidTopics);
    }
    const merged = [
      ...householdAvoidTopics(),
      ...(Array.isArray(state?.storyControls?.avoidTopics) ? state.storyControls.avoidTopics : []),
      ...(Array.isArray(state?.parentSettings?.restrictedTopics) ? state.parentSettings.restrictedTopics : [])
    ];
    return sanitizeAvoidTopics(merged);
  }

  /**
   * Builds the canonical sanitized per-hero personalization list and 7-day metricsSummary
   * shared identically by POST /api/rex/parent-report and getParentInsights.
   */
  buildUnifiedReportPayload({ hero = null, heroes = [], metrics = {}, petStats = {}, avoidTopics = null, state = null } = {}) {
    const safeAvoidTopics = this.resolveAvoidTopics({ avoidTopics, state });
    const targetHeroes = hero ? [hero] : (Array.isArray(heroes) ? heroes : []);
    const sanitizedHeroes = targetHeroes.filter(Boolean).map((h) => ({
      name: h.name || 'Little Hero',
      level: Number.isFinite(Number(h.level)) ? Number(h.level) : 1,
      points: Number.isFinite(Number(h.points)) ? Number(h.points) : 0,
      coins: Number.isFinite(Number(h.coins)) ? Number(h.coins) : 0,
      streak: Number.isFinite(Number(h.streak)) ? Number(h.streak) : 0,
      gameDifficulty: h.gameDifficulty || 'medium',
      readingLevel: sanitizeReadingLevel(h.readingLevel),
      interests: sanitizeInterests(h.interests).filter((item) => !textMatchesAvoidTopics(item, safeAvoidTopics)),
      focusHabits: sanitizeFocusHabits(h.focusHabits).filter(
        (slug) => !textMatchesAvoidTopics(slug, safeAvoidTopics) && !textMatchesAvoidTopics(slug.replace(/_/g, ' '), safeAvoidTopics)
      )
    }));

    const petJoy = Number.isFinite(Number(petStats?.joy)) ? Number(petStats.joy) : null;
    const petHygiene = Number.isFinite(Number(petStats?.hygiene)) ? Number(petStats.hygiene) : null;

    const metricsSummary = {
      totalChores: Math.max(0, Number(metrics.totalChores) || 0),
      approvedChores: Math.max(0, Number(metrics.approvedChores) || 0),
      activeDays: Math.max(0, Number(metrics.activeDays) || 0),
      readingSessions: Math.max(0, Number(metrics.readingSessions) || 0),
      brushSessions: Math.max(0, Number(metrics.brushSessions) || 0),
      morningRoutines: Math.max(0, Number(metrics.morningRoutines) || 0),
      hygieneBattles: Math.max(0, Number(metrics.hygieneBattles) || 0),
      totalGames: Math.max(0, Number(metrics.totalGames) || 0),
      totalGameStars: Math.max(0, Number(metrics.totalGameStars) || 0),
      uniqueSubjects: (Array.isArray(metrics.uniqueSubjects) ? [...metrics.uniqueSubjects] : [])
        .filter((subj) => !textMatchesAvoidTopics(subj, safeAvoidTopics)),
      totalMovementMinutes: Math.max(0, Number(metrics.totalMovementMinutes) || 0),
      totalMovementSessions: Math.max(0, Number(metrics.totalMovementSessions) || 0),
      feverBursts: Math.max(0, Number(metrics.feverBursts) || 0),
      totalExpeditions: Math.max(0, Number(metrics.totalExpeditions) || 0),
      bedtimeStories: Math.max(0, Number(metrics.bedtimeStories) || 0),
      pictureBooksOpened: Math.max(0, Number(metrics.pictureBooksOpened) || 0),
      arcadeSessions: Math.max(0, Number(metrics.arcadeSessions) || 0),
      pointsEarned: Math.max(0, Number(metrics.pointsEarned) || 0),
      streak: Math.max(0, Number(metrics.streak) || 0),
      pendingChores: Math.max(0, Number(metrics.pendingChores) || 0),
      petJoy: petJoy ?? 0,
      petHygiene: petHygiene ?? 0
    };

    return {
      heroes: sanitizedHeroes,
      metricsSummary,
      avoidTopics: safeAvoidTopics,
      petJoy,
      petHygiene
    };
  }

  /**
   * Computes a deterministic fingerprint from 7-day activity counts, latest activity timestamps,
   * blocked topics, and per-hero Journey Steering personalization so cached reports invalidate automatically.
   */
  computeReportFingerprint({ hero = null, heroes = [], metrics = {}, petStats = {}, avoidTopics = null, state = null } = {}) {
    const { heroes: sanitizedHeroes, metricsSummary, avoidTopics: safeAvoidTopics } = this.buildUnifiedReportPayload({
      hero,
      heroes,
      metrics,
      petStats,
      avoidTopics,
      state
    });
    const canonical = {
      metrics: metricsSummary,
      latestActivityAt: Number.isFinite(Number(metrics?.latestActivityAt)) ? Number(metrics.latestActivityAt) : 0,
      avoidTopics: safeAvoidTopics.map((t) => t.toLowerCase()).sort(),
      heroes: sanitizedHeroes.map((h) => ({
        name: h.name,
        level: h.level,
        streak: h.streak,
        gameDifficulty: h.gameDifficulty,
        readingLevel: h.readingLevel,
        interests: h.interests,
        focusHabits: h.focusHabits
      }))
    };
    const str = JSON.stringify(canonical);
    let hash = 2166136261;
    for (let i = 0; i < str.length; i++) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return `fp_${(hash >>> 0).toString(16).padStart(8, '0')}_${str.length}`;
  }

  /**
   * Synchronously builds a truthful local 4-Pillar report backed by summarizeHeroWeek
   * (zero synthetic defaults) for immediate rendering when switching kids or weeks.
   */
  buildLocalWeeklyReport({
    state = null,
    hero = null,
    heroes = [],
    completionLogs = [],
    movementSessionHistory = [],
    pendingApprovals = [],
    petStats = {},
    weekOffset = 0,
    now = Date.now()
  } = {}) {
    const weekKey = this.getWeekKey(weekOffset, now);
    const weekLabel = this.getWeekLabel(weekOffset);
    const childName = hero ? hero.name : 'The Little Heroes Household';
    const metrics = this.computeWindowMetrics({
      state,
      hero,
      heroes,
      completionLogs,
      movementSessionHistory,
      pendingApprovals,
      weekOffset,
      now
    });

    const petJoy = Number.isFinite(Number(petStats?.joy)) ? Number(petStats.joy) : null;
    const petHygiene = Number.isFinite(Number(petStats?.hygiene)) ? Number(petStats.hygiene) : null;
    const safeAvoidTopics = this.resolveAvoidTopics({ state });

    return this.formatFourPillarReport({
      childName,
      heroId: hero?.id || null,
      weekKey,
      weekLabel,
      ...metrics,
      petJoy,
      petHygiene,
      avoidTopics: safeAvoidTopics,
      source: 'local',
      isLocalFallback: true
    });
  }

  /**
   * Generates or retrieves a cached weekly report for a specific hero or all kids.
   */
  async getWeeklyReport({
    state = null,
    hero,
    heroes = [],
    completionLogs = [],
    movementSessionHistory = [],
    pendingApprovals = [],
    petStats = {},
    avoidTopics = null,
    weekOffset = 0,
    forceRefresh = false,
    now = Date.now()
  }) {
    const heroId = hero ? hero.id : 'household_all';
    const weekKey = this.getWeekKey(weekOffset, now);
    const cacheKey = `${heroId}_${weekKey}`;

    const metrics = this.computeWindowMetrics({
      state,
      hero,
      heroes,
      completionLogs,
      movementSessionHistory,
      pendingApprovals,
      weekOffset,
      now
    });

    const targetHeroes = hero ? [hero] : (listHeroes(state || { heroes }).length > 0 ? listHeroes(state || { heroes }) : heroes);
    const fingerprint = this.computeReportFingerprint({
      hero,
      heroes: targetHeroes,
      metrics,
      petStats,
      avoidTopics,
      state
    });

    if (!forceRefresh) {
      const cached = this.getCachedReport(cacheKey, fingerprint, now);
      if (cached) return cached;
    }

    const householdCode = typeof state?.household?.syncCode === 'string' && state.household.syncCode.trim()
      ? state.household.syncCode.trim().toUpperCase()
      : undefined;
    const householdId = String(state?.household?.id || '').trim() ||
      householdCode ||
      null;

    const report = await this.synthesizeReport({
      hero,
      heroes: targetHeroes,
      metrics,
      petStats,
      avoidTopics,
      state,
      weekKey,
      weekLabel: this.getWeekLabel(weekOffset),
      householdId,
      householdCode
    });

    this.cacheReport(cacheKey, report, { fingerprint, now });
    return report;
  }

  getWeekKey(offset = 0, now = Date.now()) {
    const d = new Date(now);
    d.setDate(d.getDate() - (offset * 7));
    const year = d.getFullYear();
    const onejan = new Date(year, 0, 1);
    const week = Math.ceil((((d - onejan) / 86400000) + onejan.getDay() + 1) / 7);
    return `${year}-W${week}`;
  }

  getWeekLabel(offset) {
    if (offset === 0) return 'This Week (Current)';
    if (offset === 1) return 'Last Week';
    return `${offset} Weeks Ago`;
  }

  getCachedReport(key, expectedFingerprint = null, now = Date.now()) {
    try {
      const stored = JSON.parse(localStorage.getItem(this.storageKey) || '{}');
      const entry = stored[key];
      if (!entry || typeof entry !== 'object') return null;

      // Reject legacy unversioned entries lacking fingerprint/expiration metadata
      if (!entry.report || typeof entry.report !== 'object') return null;
      if (entry.report.isLocalFallback === true || entry.report.source === 'local') return null;
      if (!Number.isFinite(entry.expiresAt) || now >= entry.expiresAt) return null;
      if (expectedFingerprint && entry.fingerprint !== expectedFingerprint) return null;

      return entry.report;
    } catch {
      return null;
    }
  }

  cacheReport(key, report, { fingerprint = null, now = Date.now() } = {}) {
    if (!report || report.isLocalFallback === true || report.source === 'local') {
      return false;
    }
    try {
      const stored = JSON.parse(localStorage.getItem(this.storageKey) || '{}');
      stored[key] = {
        report,
        fingerprint: fingerprint || null,
        cachedAt: now,
        expiresAt: now + REPORT_CACHE_TTL_MS
      };
      localStorage.setItem(this.storageKey, JSON.stringify(stored));
      return true;
    } catch (e) {
      console.warn('Failed to cache developmental report:', e);
      return false;
    }
  }

  clearCachedReports(heroId = null) {
    try {
      if (!heroId) {
        localStorage.removeItem(this.storageKey);
        return;
      }
      const stored = JSON.parse(localStorage.getItem(this.storageKey) || '{}');
      let changed = false;
      for (const key of Object.keys(stored)) {
        if (key.startsWith(`${heroId}_`) || key.startsWith('household_all_')) {
          delete stored[key];
          changed = true;
        }
      }
      if (changed) {
        localStorage.setItem(this.storageKey, JSON.stringify(stored));
      }
    } catch (e) {
      console.warn('Failed to clear cached developmental reports:', e);
    }
  }

  async synthesizeReport({
    hero,
    heroes,
    metrics,
    petStats,
    avoidTopics = null,
    state = null,
    weekKey,
    weekLabel,
    householdId = null,
    householdCode
  }) {
    const childName = hero ? hero.name : 'The Little Heroes Household';
    const {
      heroes: sanitizedHeroes,
      metricsSummary,
      avoidTopics: safeAvoidTopics,
      petJoy,
      petHygiene
    } = this.buildUnifiedReportPayload({ hero, heroes, metrics, petStats, avoidTopics, state });
    const activeHouseholdId = String(householdId || householdCode || '').trim() || null;

    // 1. Try Google Antigravity (AGY) Parent Intelligence Agent
    try {
      const agyEndpoint = rexUrl('/api/rex/parent-report');
      const headers = { 'Content-Type': 'application/json' };
      try {
        if (auth && !auth.currentUser && typeof auth.authStateReady === 'function') {
          await auth.authStateReady();
        }
        if (auth?.currentUser && typeof auth.currentUser.getIdToken === 'function') {
          const token = await auth.currentUser.getIdToken();
          if (token) {
            headers.Authorization = `Bearer ${token}`;
          }
        }
      } catch (tokenErr) {
        console.warn('Could not obtain Firebase ID token for parent report:', tokenErr?.message || tokenErr);
      }

      const agyPayload = {
        childName,
        weekLabel,
        heroes: sanitizedHeroes,
        metricsSummary,
        avoidTopics: safeAvoidTopics,
        ...(activeHouseholdId ? { householdId: activeHouseholdId } : {})
      };

      const res = await tracedFetch(agyEndpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(agyPayload),
        signal: AbortSignal.timeout(8000)
      });

      if (res.ok) {
        const agyReport = await res.json();
        if (agyReport && agyReport.executive_summary) {
          return this.formatFourPillarReport({
            childName,
            heroId: hero?.id || null,
            weekKey,
            weekLabel,
            ...metrics,
            petJoy,
            petHygiene,
            avoidTopics: safeAvoidTopics,
            executiveSummary: agyReport.executive_summary,
            praisePoints: [agyReport.standout_milestone, agyReport.routine_mastery_pillar?.key_achievement].filter(Boolean),
            habitFocusAreas: Array.isArray(agyReport.habit_focus_areas) && agyReport.habit_focus_areas.length > 0
              ? agyReport.habit_focus_areas
              : undefined,
            tips: [agyReport.coach_recommendation_for_next_week, agyReport.hygiene_pillar?.actionable_tip].filter(Boolean),
            recommendedReward: agyReport.recommended_reward || undefined,
            source: 'agy',
            isLocalFallback: false
          });
        }
      }
    } catch (agyErr) {
      console.warn('AGY Parent Intelligence report attempt fell back:', agyErr?.message || agyErr);
    }

    // 2. Try Cloud Function parent insights with identical personalization & 7-day metrics payload
    try {
      if (typeof navigator === 'undefined' || navigator.onLine !== false) {
        const cloudData = await cloudFunctionsService.getParentInsights({
          ...(householdCode ? { householdCode } : {}),
          householdName: childName,
          weekLabel,
          completedHabitsCount: metricsSummary.totalChores,
          pendingApprovalsCount: metricsSummary.pendingChores,
          heroes: sanitizedHeroes,
          metricsSummary,
          avoidTopics: safeAvoidTopics
        });

        if (cloudData && cloudData.insights) {
          const isDegraded = Boolean(cloudData.degraded);
          return this.formatFourPillarReport({
            childName,
            heroId: hero?.id || null,
            weekKey,
            weekLabel,
            ...metrics,
            petJoy,
            petHygiene,
            avoidTopics: safeAvoidTopics,
            executiveSummary: cloudData.insights.executiveSummary,
            praisePoints: cloudData.insights.praiseHighlights,
            habitFocusAreas: cloudData.insights.habitFocusAreas,
            tips: cloudData.insights.parentTips,
            recommendedReward: cloudData.insights.recommendedReward,
            source: isDegraded ? 'local' : 'cloud',
            isLocalFallback: isDegraded
          });
        }
      }
    } catch (err) {
      console.warn('Cloud parent insights unavailable, using intelligent local developmental engine:', err);
    }

    return this.formatFourPillarReport({
      childName,
      heroId: hero?.id || null,
      weekKey,
      weekLabel,
      ...metrics,
      petJoy,
      petHygiene,
      avoidTopics: safeAvoidTopics,
      source: 'local',
      isLocalFallback: true
    });
  }

  deriveSuggestedFocusHabits({ brushSessions = 0, readingSessions = 0, totalChores = 0, activeDays = 0 }) {
    const suggestions = [];
    if (brushSessions < 7) suggestions.push('brushing_teeth');
    if (readingSessions < 3) suggestions.push('reading_homework');
    if (activeDays < 4 || totalChores < 5) suggestions.push('bedtime_rest');
    if (suggestions.length === 0) suggestions.push('cleaning_toys');
    return suggestions.slice(0, 3);
  }

  formatFourPillarReport({
    childName = 'Little Hero',
    heroId = null,
    weekKey = this.getWeekKey(0),
    weekLabel = 'This Week (Current)',
    totalChores = 0,
    approvedChores = 0,
    activeDays = 0,
    readingSessions = 0,
    brushSessions = 0,
    hygieneBattles = 0,
    totalGames = 0,
    totalGameStars = 0,
    uniqueSubjects = [],
    totalMovementMinutes = 0,
    totalMovementSessions = 0,
    totalExpeditions = 0,
    bedtimeStories = 0,
    pictureBooksOpened = 0,
    arcadeSessions = 0,
    streak = 0,
    petJoy = null,
    petHygiene = null,
    executiveSummary,
    praisePoints,
    habitFocusAreas,
    tips,
    recommendedReward,
    avoidTopics = [],
    source = 'local',
    isLocalFallback = true
  } = {}) {
    const safeAvoidTopics = sanitizeAvoidTopics(avoidTopics);
    const safeTotalChores = Math.max(0, Number(totalChores) || 0);
    const safeApprovedChores = Math.max(0, Number(approvedChores) || 0);
    const safeActiveDays = Math.max(0, Number(activeDays) || 0);
    const safeReadingSessions = Math.max(0, Number(readingSessions) || 0);
    const safeBrushSessions = Math.max(0, Number(brushSessions || hygieneBattles) || 0);
    const safeMovementMins = Math.max(0, Number(totalMovementMinutes) || 0);
    const safeMovementSessions = Math.max(0, Number(totalMovementSessions) || 0);
    const safeExpeditions = Math.max(0, Number(totalExpeditions) || 0);
    const safeBedtimeStories = Math.max(0, Number(bedtimeStories) || 0);
    const safePictureBooksOpened = Math.max(0, Number(pictureBooksOpened) || 0);
    const safeArcadeSessions = Math.max(0, Number(arcadeSessions) || 0);
    const safeStreak = Math.max(0, Number(streak) || 0);
    const safeGames = Math.max(0, Number(totalGames) || 0);
    const safeGameStars = Math.max(0, Number(totalGameStars) || 0);
    const safeUniqueSubjects = (Array.isArray(uniqueSubjects) ? uniqueSubjects : [])
      .filter((subj) => !textMatchesAvoidTopics(subj, safeAvoidTopics));

    const hasActivity = safeTotalChores > 0
      || safeBrushSessions > 0
      || safeMovementSessions > 0
      || safeReadingSessions > 0
      || safeGames > 0
      || safeExpeditions > 0
      || safeBedtimeStories > 0
      || safePictureBooksOpened > 0
      || safeArcadeSessions > 0;

    const consistencyScore = safeTotalChores > 0
      ? Math.min(100, Math.round((safeApprovedChores / safeTotalChores) * 100))
      : 0;

    const filterFocusItems = (items) => items.filter(
      (item) => item.label
        && !textMatchesAvoidTopics(item.label, safeAvoidTopics)
        && !textMatchesAvoidTopics(item.slug, safeAvoidTopics)
    );

    const incomingFocusAreas = Array.isArray(habitFocusAreas) && habitFocusAreas.length > 0
      ? filterFocusItems(habitFocusAreas.map((item) => ({
          label: String(item).trim(),
          slug: mapSuggestedHabitToSlug(String(item))
        })))
      : [];

    const derivedFocusAreas = filterFocusItems(
      this.deriveSuggestedFocusHabits({
        brushSessions: safeBrushSessions,
        readingSessions: safeReadingSessions,
        totalChores: safeTotalChores,
        activeDays: safeActiveDays
      }).map((slug) => ({ label: slug.replace(/_/g, ' '), slug }))
    );

    const fallbackFocusAreas = filterFocusItems(
      NEUTRAL_HABIT_FALLBACK_SLUGS.map((slug) => ({ label: slug.replace(/_/g, ' '), slug }))
    );

    const normalizedFocusAreas = incomingFocusAreas.length > 0
      ? incomingFocusAreas
      : (derivedFocusAreas.length > 0
        ? derivedFocusAreas
        : (fallbackFocusAreas.length > 0 ? [fallbackFocusAreas[0]] : [{ label: 'daily routine', slug: 'daily_routine' }]));

    const candidateReward = typeof recommendedReward === 'string' ? recommendedReward.trim() : '';
    const resolvedReward = (candidateReward && !textMatchesAvoidTopics(candidateReward, safeAvoidTopics))
      ? candidateReward
      : pickSafePoolEntry(hasActivity ? REWARD_POOL_ACTIVE : REWARD_POOL_EMPTY, safeAvoidTopics);

    const safePraisePoints = (Array.isArray(praisePoints) ? praisePoints : [])
      .map((item) => String(item || '').trim())
      .filter((item) => item && !textMatchesAvoidTopics(item, safeAvoidTopics));

    const defaultSummaryPool = !hasActivity
      ? [
          `Start ${childName} with one easy morning or bedtime focus habit in the steering panel to kick off this week's streak.`,
          `Pick one simple daily habit for ${childName} in the steering panel to start building momentum this week.`,
          `${childName} is ready to begin a fresh weekly habit streak.`
        ]
      : [
          `${childName} completed ${safeTotalChores} routines across ${safeActiveDays} active days. Use the Journey Steering panel to focus Rex on next week's top habit.`,
          `${childName} completed ${safeTotalChores} routines across ${safeActiveDays} active days. Celebrate steady daily effort this week.`,
          `${childName} made steady weekly progress across daily routines.`
        ];
    const candidateSummary = typeof executiveSummary === 'string' ? executiveSummary.trim() : '';
    const safeExecutiveSummary = (candidateSummary && !textMatchesAvoidTopics(candidateSummary, safeAvoidTopics))
      ? candidateSummary
      : pickSafePoolEntry(defaultSummaryPool, safeAvoidTopics, `${childName} is building steady daily habits.`);

    const incomingTips = (Array.isArray(tips) ? tips : [])
      .map((item) => String(item || '').trim())
      .filter((item) => item && !textMatchesAvoidTopics(item, safeAvoidTopics));
    const fallbackTipPool = !hasActivity
      ? [
          `Pick 1–2 focus habits for ${childName} in the steering panel so Rex gently nudges them during chat.`,
          `Choose one simple daily goal for ${childName} and celebrate every small step.`,
          `Celebrate ${childName}'s effort as you start a new weekly routine together.`
        ]
      : [
          `Praise ${childName}'s effort on multi-step routines rather than perfection.`,
          'Use the Focus Habits chips to steer Rex toward one priority routine next week.',
          `Celebrate ${childName}'s consistency and small daily wins together.`,
          'Keep daily goals simple, positive, and encouraging.'
        ];
    const safeFallbackTips = fallbackTipPool.filter((t) => !textMatchesAvoidTopics(t, safeAvoidTopics));
    const resolvedTips = incomingTips.length > 0
      ? incomingTips
      : (safeFallbackTips.length > 0
        ? safeFallbackTips.slice(0, hasActivity ? 2 : 1)
        : ['Celebrate steady effort and small wins together.']);

    const petJoyLabel = Number.isFinite(Number(petJoy)) ? `${Math.round(Number(petJoy))}%` : '—';
    const petHygieneLabel = Number.isFinite(Number(petHygiene)) ? `${Math.round(Number(petHygiene))}%` : '—';

    const extraSurfaceBits = [];
    if (safeBedtimeStories > 0) extraSurfaceBits.push(`${safeBedtimeStories} bedtime ${safeBedtimeStories === 1 ? 'story' : 'stories'}`);
    if (safePictureBooksOpened > 0) extraSurfaceBits.push(`${safePictureBooksOpened} picture ${safePictureBooksOpened === 1 ? 'book' : 'books'} opened`);
    if (safeArcadeSessions > 0) extraSurfaceBits.push(`${safeArcadeSessions} Starlight Arcade ${safeArcadeSessions === 1 ? 'session' : 'sessions'}`);
    const extraSurfaceNote = extraSurfaceBits.length > 0 ? ` Plus ${extraSurfaceBits.join(', ')}.` : '';

    return {
      id: 'rep_' + weekKey + '_' + Date.now(),
      heroId,
      weekKey,
      weekLabel,
      childName,
      source,
      isLocalFallback: Boolean(isLocalFallback),
      isEmpty: !hasActivity,
      generatedAt: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
      overallRating: !hasActivity
        ? 'No Activity Yet'
        : (safeApprovedChores >= 10 || consistencyScore >= 85 ? 'Exceptional Development' : 'Steady Progress'),
      consistencyScore,
      habitFocusAreas: normalizedFocusAreas,
      recommendedReward: resolvedReward,
      summaryMetrics: {
        choresDone: safeTotalChores,
        approvedChores: safeApprovedChores,
        activeDays: safeActiveDays,
        brushSessions: safeBrushSessions,
        readingSessions: safeReadingSessions,
        workoutMinutes: safeMovementMins,
        workouts: safeMovementSessions,
        expeditions: safeExpeditions,
        bedtimeStories: safeBedtimeStories,
        pictureBooksOpened: safePictureBooksOpened,
        arcadeSessions: safeArcadeSessions,
        streak: safeStreak,
        petJoy: Number.isFinite(Number(petJoy)) ? Math.round(Number(petJoy)) : null,
        petHygiene: Number.isFinite(Number(petHygiene)) ? Math.round(Number(petHygiene)) : null
      },
      pillars: [
        {
          id: 'pillar_independence',
          name: 'Independence & Routines',
          icon: 'task_alt',
          score: hasActivity ? consistencyScore : 0,
          status: !hasActivity ? 'Waiting for First Quest' : (consistencyScore >= 80 ? 'Verified' : 'Building'),
          summary: !hasActivity
            ? `No completed routines logged for ${childName} in this 7-day window yet.`
            : `${childName} completed ${safeTotalChores} ${safeTotalChores === 1 ? 'routine' : 'routines'} across ${safeActiveDays} active ${safeActiveDays === 1 ? 'day' : 'days'} (${consistencyScore}% parent-verified).`,
          metrics: [
            { label: 'routines', value: `${safeTotalChores}` },
            { label: 'active days', value: `${safeActiveDays}` }
          ]
        },
        {
          id: 'pillar_cognitive',
          name: 'Cognitive & Motor',
          icon: 'psychology',
          score: hasActivity ? Math.min(100, (safeBrushSessions + safeReadingSessions + safeMovementSessions + safePictureBooksOpened + safeArcadeSessions) * 10) : 0,
          status: !hasActivity ? 'No Logs Yet' : 'Weekly',
          summary: !hasActivity
            ? `No brushing battles, reading chores, or movement sessions recorded for ${childName} this week.`
            : `${safeBrushSessions} brushing ${safeBrushSessions === 1 ? 'session' : 'sessions'}, ${safeMovementMins} active ${safeMovementMins === 1 ? 'min' : 'mins'}, and ${safeReadingSessions} reading ${safeReadingSessions === 1 ? 'session' : 'sessions'}${safeGames > 0 ? ` (${safeGames} learning challenges, ${safeGameStars} stars in ${safeUniqueSubjects.join(', ') || 'quests'})` : ''}.${extraSurfaceNote}`,
          metrics: [
            { label: 'brushing sessions', value: `${safeBrushSessions}` },
            { label: 'active mins', value: `${safeMovementMins}` },
            { label: 'reading sessions', value: `${safeReadingSessions}` }
          ]
        },
        {
          id: 'pillar_emotional',
          name: 'Companion Wellness',
          icon: 'pets',
          score: Number.isFinite(Number(petJoy)) ? Math.round(Number(petJoy)) : 0,
          status: 'Rex',
          summary: !hasActivity
            ? `Rex is ready for ${childName}'s next adventure! Companion joy is ${petJoyLabel} and hygiene is ${petHygieneLabel}.`
            : `${childName} logged ${safeExpeditions} companion ${safeExpeditions === 1 ? 'expedition' : 'expeditions'} with a ${safeStreak}-day streak. Companion joy is ${petJoyLabel}.`,
          metrics: [
            { label: 'Companion Joy', value: petJoyLabel },
            { label: 'Expeditions', value: `${safeExpeditions}` },
            { label: 'Streak', value: `${safeStreak}-day` }
          ]
        },
        {
          id: 'pillar_actionable',
          name: 'AI Coaching Notes',
          icon: 'tips_and_updates',
          score: 100,
          status: 'Coaching Tip',
          summary: safeExecutiveSummary,
          praisePoints: safePraisePoints,
          recommendations: resolvedTips,
          recommendedReward: resolvedReward
        }
      ]
    };
  }
}

export const aiDevelopmentalReportService = new AIDevelopmentalReportService();

