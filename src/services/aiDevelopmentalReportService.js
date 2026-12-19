import { rexUrl, tracedFetch } from './serverApi.js';
import { cloudFunctionsService } from './cloudFunctionsService.js';
import { auth } from '../config/firebase.js';
import { summarizeHeroWeek, listHeroes, isCountedLog, recordTime } from '../../shared/familyInsights.js';
import {
  sanitizeInterests,
  sanitizeReadingLevel,
  sanitizeFocusHabits
} from '../../shared/heroPersonalization.js';
import { mapSuggestedHabitToSlug } from '../../shared/heroPersonalizationPresets.js';

const DAY_MS = 24 * 60 * 60 * 1000;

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
      pointsEarned,
      streak,
      pendingChores
    };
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

    return this.formatFourPillarReport({
      childName,
      heroId: hero?.id || null,
      weekKey,
      weekLabel,
      ...metrics,
      petJoy,
      petHygiene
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
    weekOffset = 0,
    forceRefresh = false,
    now = Date.now()
  }) {
    const heroId = hero ? hero.id : 'household_all';
    const weekKey = this.getWeekKey(weekOffset, now);
    const cacheKey = `${heroId}_${weekKey}`;

    if (!forceRefresh) {
      const cached = this.getCachedReport(cacheKey);
      if (cached) return cached;
    }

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

    const report = await this.synthesizeReport({
      hero,
      heroes: hero ? [hero] : heroes,
      metrics,
      petStats,
      weekKey,
      weekLabel: this.getWeekLabel(weekOffset)
    });

    this.cacheReport(cacheKey, report);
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

  getCachedReport(key) {
    try {
      const stored = JSON.parse(localStorage.getItem(this.storageKey) || '{}');
      return stored[key] || null;
    } catch {
      return null;
    }
  }

  cacheReport(key, report) {
    try {
      const stored = JSON.parse(localStorage.getItem(this.storageKey) || '{}');
      stored[key] = report;
      localStorage.setItem(this.storageKey, JSON.stringify(stored));
    } catch (e) {
      console.warn('Failed to cache developmental report:', e);
    }
  }

  async synthesizeReport({ hero, heroes, metrics, petStats, weekKey, weekLabel }) {
    const childName = hero ? hero.name : 'The Little Heroes Household';
    const {
      totalChores,
      approvedChores,
      activeDays,
      readingSessions,
      brushSessions,
      morningRoutines,
      hygieneBattles,
      totalGames,
      totalGameStars,
      uniqueSubjects,
      totalMovementMinutes,
      totalMovementSessions,
      feverBursts,
      totalExpeditions,
      streak,
      pendingChores
    } = metrics;

    const petJoy = Number.isFinite(Number(petStats?.joy)) ? Number(petStats.joy) : null;
    const petHygiene = Number.isFinite(Number(petStats?.hygiene)) ? Number(petStats.hygiene) : null;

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

      const res = await tracedFetch(agyEndpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          childName,
          weekLabel,
          metricsSummary: {
            totalChores,
            approvedChores,
            activeDays,
            readingSessions,
            brushSessions,
            morningRoutines,
            hygieneBattles,
            totalGames,
            totalGameStars,
            totalMovementMinutes,
            totalMovementSessions,
            petJoy: petJoy ?? 0,
            petHygiene: petHygiene ?? 0
          }
        }),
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
            executiveSummary: agyReport.executive_summary,
            praisePoints: [agyReport.standout_milestone, agyReport.routine_mastery_pillar?.key_achievement].filter(Boolean),
            habitFocusAreas: Array.isArray(agyReport.habit_focus_areas) ? agyReport.habit_focus_areas : undefined,
            tips: [agyReport.coach_recommendation_for_next_week, agyReport.hygiene_pillar?.actionable_tip].filter(Boolean),
            recommendedReward: agyReport.recommended_reward || agyReport.standout_milestone || 'Special Weekend Adventure Pass'
          });
        }
      }
    } catch (agyErr) {
      console.warn('AGY Parent Intelligence report attempt fell back:', agyErr?.message || agyErr);
    }

    // 2. Try Cloud Function parent insights with complete per-hero personalization payload
    try {
      if (typeof navigator !== 'undefined' && navigator.onLine) {
        const targetHeroes = hero ? [hero] : (Array.isArray(heroes) ? heroes : []);
        const cloudData = await cloudFunctionsService.getParentInsights({
          householdName: childName,
          completedHabitsCount: totalChores,
          pendingApprovalsCount: pendingChores,
          heroes: targetHeroes.map((h) => ({
            name: h.name || 'Little Hero',
            level: Number.isFinite(Number(h.level)) ? Number(h.level) : 1,
            points: Number.isFinite(Number(h.points)) ? Number(h.points) : 0,
            coins: Number.isFinite(Number(h.coins)) ? Number(h.coins) : 0,
            streak: Number.isFinite(Number(h.streak)) ? Number(h.streak) : 0,
            gameDifficulty: h.gameDifficulty || 'medium',
            readingLevel: sanitizeReadingLevel(h.readingLevel),
            interests: sanitizeInterests(h.interests),
            focusHabits: sanitizeFocusHabits(h.focusHabits)
          }))
        });

        if (cloudData && cloudData.insights) {
          return this.formatFourPillarReport({
            childName,
            heroId: hero?.id || null,
            weekKey,
            weekLabel,
            ...metrics,
            petJoy,
            petHygiene,
            executiveSummary: cloudData.insights.executiveSummary,
            praisePoints: cloudData.insights.praiseHighlights,
            habitFocusAreas: cloudData.insights.habitFocusAreas,
            tips: cloudData.insights.parentTips,
            recommendedReward: cloudData.insights.recommendedReward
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
      petHygiene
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
    morningRoutines = 0,
    hygieneBattles = 0,
    totalGames = 0,
    totalGameStars = 0,
    uniqueSubjects = [],
    totalMovementMinutes = 0,
    totalMovementSessions = 0,
    feverBursts = 0,
    totalExpeditions = 0,
    streak = 0,
    petJoy = null,
    petHygiene = null,
    executiveSummary,
    praisePoints,
    habitFocusAreas,
    tips,
    recommendedReward
  } = {}) {
    const safeTotalChores = Math.max(0, Number(totalChores) || 0);
    const safeApprovedChores = Math.max(0, Number(approvedChores) || 0);
    const safeActiveDays = Math.max(0, Number(activeDays) || 0);
    const safeReadingSessions = Math.max(0, Number(readingSessions) || 0);
    const safeBrushSessions = Math.max(0, Number(brushSessions || hygieneBattles) || 0);
    const safeMovementMins = Math.max(0, Number(totalMovementMinutes) || 0);
    const safeMovementSessions = Math.max(0, Number(totalMovementSessions) || 0);
    const safeExpeditions = Math.max(0, Number(totalExpeditions) || 0);
    const safeStreak = Math.max(0, Number(streak) || 0);
    const safeGames = Math.max(0, Number(totalGames) || 0);
    const safeGameStars = Math.max(0, Number(totalGameStars) || 0);

    const hasActivity = safeTotalChores > 0
      || safeBrushSessions > 0
      || safeMovementSessions > 0
      || safeReadingSessions > 0
      || safeGames > 0
      || safeExpeditions > 0;

    const consistencyScore = safeTotalChores > 0
      ? Math.min(100, Math.round((safeApprovedChores / safeTotalChores) * 100))
      : 0;

    const normalizedFocusAreas = Array.isArray(habitFocusAreas) && habitFocusAreas.length > 0
      ? habitFocusAreas.map((item) => ({
          label: String(item).trim(),
          slug: mapSuggestedHabitToSlug(String(item))
        })).filter((item) => item.label)
      : this.deriveSuggestedFocusHabits({
          brushSessions: safeBrushSessions,
          readingSessions: safeReadingSessions,
          totalChores: safeTotalChores,
          activeDays: safeActiveDays
        }).map((slug) => ({ label: slug.replace(/_/g, ' '), slug }));

    const resolvedReward = recommendedReward
      || (hasActivity ? 'Backyard Campout' : '15-Minute Family Story Night');

    const petJoyLabel = Number.isFinite(Number(petJoy)) ? `${Math.round(Number(petJoy))}%` : '—';
    const petHygieneLabel = Number.isFinite(Number(petHygiene)) ? `${Math.round(Number(petHygiene))}%` : '—';

    return {
      id: 'rep_' + weekKey + '_' + Date.now(),
      heroId,
      weekKey,
      weekLabel,
      childName,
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
          score: hasActivity ? Math.min(100, (safeBrushSessions + safeReadingSessions + safeMovementSessions) * 10) : 0,
          status: !hasActivity ? 'No Logs Yet' : 'Weekly',
          summary: !hasActivity
            ? `No brushing battles, reading chores, or movement sessions recorded for ${childName} this week.`
            : `${safeBrushSessions} brushing ${safeBrushSessions === 1 ? 'session' : 'sessions'}, ${safeMovementMins} active ${safeMovementMins === 1 ? 'min' : 'mins'}, and ${safeReadingSessions} reading ${safeReadingSessions === 1 ? 'session' : 'sessions'}${safeGames > 0 ? ` (${safeGames} learning challenges, ${safeGameStars} stars in ${uniqueSubjects.join(', ') || 'quests'})` : ''}.`,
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
          summary: executiveSummary || (!hasActivity
            ? `Start ${childName} with one easy morning or bedtime focus habit in the steering panel to kick off this week's streak.`
            : `${childName} completed ${safeTotalChores} routines across ${safeActiveDays} active days. Use the Journey Steering panel to focus Rex on next week's top habit.`),
          praisePoints: Array.isArray(praisePoints) ? praisePoints : [],
          recommendations: Array.isArray(tips) && tips.length > 0 ? tips : (!hasActivity
            ? [`Pick 1–2 focus habits for ${childName} in the steering panel so Rex gently nudges them during chat.`]
            : [
                `Praise ${childName}'s effort on multi-step routines rather than perfection.`,
                'Use the Focus Habits chips to steer Rex toward one priority routine next week.'
              ]),
          recommendedReward: resolvedReward
        }
      ]
    };
  }
}

export const aiDevelopmentalReportService = new AIDevelopmentalReportService();

