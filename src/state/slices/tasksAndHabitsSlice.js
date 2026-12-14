import { Sound } from '../../audio/sfx.js';
import confetti from 'canvas-confetti';
import { walletService, isLegacyLedger } from '../../services/walletService.js';
import { generate3DIcon } from '../../utils/graphicsGenerator.js';
import { triggerInteractiveCelebration, closeInteractiveCelebration } from '../../components/InteractiveCelebrationOverlay.js';
import { ROUTINES, HABIT_ISLANDS } from '../../constants/routines.js';
import { generateId } from '../../utils/idGenerator.js';
import { WORLD_BIOMES, PATH_OF_VALOR_WAYPOINTS, SECRET_SHRINES, TOY_BOX_ENTITIES } from '../../data/worldMapData.js';
import { buildDynamicWaypoints } from '../../utils/dynamicWaypoints.js';
import { dayKey } from '../../../shared/familyInsights.js';
import { BUNDLED_SCHOOL_CALENDAR } from '../../../shared/schoolCalendar.js';
import { defaultMealPlan, normalizeMealPlan, mergeMealPlans, upsertMealEntry, removeMealEntry, updateMealSettings } from '../../../shared/mealPlan.js';
import {
  mergeResolvedApprovals
} from './shared.js';

export const tasksAndHabitsSlice = {
  // Family calendar "get ready" chores (shared/calendarPrep.js via /api/calendar/plan).
  // Each one is a Task Forest chore with a fixed id, the kids it is for (heroIds) and the
  // evening it shows on (calendarShowOn). Ids are stable, so every device adding the same
  // plan ends up with the same list; chores whose evening has passed, or whose event is no
  // longer on the calendar, are taken off. Parent-made chores are never touched.
  applyCalendarPlan(plan, { save = true } = {}) {
    if (!plan || !Array.isArray(plan.prepTasks) || typeof plan.today !== 'string') return false;
    const today = plan.today;
    const list = Array.isArray(this.state.taskForest) ? this.state.taskForest : (this.state.taskForest = []);
    const wanted = new Map(plan.prepTasks
      .filter((t) => t && typeof t.id === 'string' && t.id.startsWith('cal_') && t.showOn >= today)
      .map((t) => [t.id, t]));
    let changed = false;
    for (let i = list.length - 1; i >= 0; i--) {
      const t = list[i];
      if (t && typeof t.id === 'string' && t.id.startsWith('cal_') && t.calendarShowOn && !wanted.has(t.id)) {
        list.splice(i, 1);
        changed = true;
      }
    }
    for (const t of wanted.values()) {
      const existing = list.find((x) => x && x.id === t.id);
      const fields = {
        title: String(t.title || 'Get ready for tomorrow').slice(0, 60),
        heroIds: Array.isArray(t.heroIds) ? t.heroIds.slice(0, 12) : [],
        calendarShowOn: t.showOn,
        calendarEventDay: t.eventDay,
        calendarEventTitle: String(t.eventTitle || '').slice(0, 60),
        desc: t.weather
          ? `${String(t.eventTitle || 'Weather tomorrow').slice(0, 60)}. Get ready tonight!`
          : `Tomorrow: ${String(t.eventTitle || 'a family event').slice(0, 60)}${t.eventTime ? ` at ${t.eventTime}` : ''}. Get ready tonight!`
      };
      if (existing) {
        const before = JSON.stringify([existing.title, existing.heroIds, existing.calendarShowOn, existing.desc]);
        Object.assign(existing, fields);
        if (before !== JSON.stringify([existing.title, existing.heroIds, existing.calendarShowOn, existing.desc])) changed = true;
        continue;
      }
      list.push({
        id: t.id,
        zone: 'Task Forest',
        icon: t.icon || 'event',
        image: '',
        timeWindow: 'Tonight',
        coins: 10,
        points: 5,
        xp: 15,
        completed: false,
        pointsApproved: false,
        fromCalendar: true,
        ...fields
      });
      changed = true;
    }
    if (changed) this.markDomainDirty('tasks');
    if (changed && save) this.saveState();
    return changed;
  },

  // "School days only": the chore rests on weekends and district no-school days
  // (shared/schoolCalendar.js), per kid (e.g. the Pre-K/K-only day off).
  setTaskSchoolDaysOnly(taskId, zone, on) {
    const list = zone === 'Habit Islands' ? this.state.habitIslands : this.state.taskForest;
    const task = (Array.isArray(list) ? list : []).find((t) => t && t.id === taskId);
    if (!task) return false;
    if (on) task.schoolDaysOnly = true;
    else delete task.schoolDaysOnly;
    this.markDomainDirty(zone === 'Habit Islands' ? 'habits' : 'tasks');
    this.saveState();
    return true;
  },

  // 1. ADD NEW TASK / ROUTINE (Parent Portal)
  addNewTask(taskData) {
    const isHabit = taskData.zone === 'Habit Islands';
    const newId = 'task_' + Date.now();
    
    const iconName = taskData.icon || (isHabit ? 'favorite' : 'checklist');
    const colorTheme = isHabit ? 'green' : 'blue';
    const generatedGraphic = generate3DIcon(iconName, colorTheme, taskData.title.slice(0, 12));

    const newItem = {
      id: newId,
      title: taskData.title,
      zone: taskData.zone || 'Task Forest',
      icon: iconName,
      image: generatedGraphic,
      timeWindow: taskData.timeWindow || 'Daily',
      coins: parseInt(taskData.coins) || 20,
      points: parseInt(taskData.points) || 10,
      xp: parseInt(taskData.xp) || 30,
      completed: false,
      pointsApproved: false,
      desc: taskData.desc || 'Custom parent-assigned task routine.',
      ...(taskData.schoolDaysOnly === true ? { schoolDaysOnly: true } : {})
    };

    if (isHabit) {
      this.state.habitIslands.push(newItem);
      this.markDomainDirty('habits');
    } else {
      this.state.taskForest.push(newItem);
      this.markDomainDirty('tasks');
    }

    this.logAction(`Parent created new chore: '${newItem.title}'`, `+${newItem.coins} Tokens 🪙, +${newItem.points} Points ⭐`);
    Sound.fanfare();
    confetti({ particleCount: 60, spread: 70 });
    this.showReward(
      'Task Added Successfully!',
      `"${newItem.title}" is now active in ${newItem.zone} for your kids!`,
      0,
      0,
      newItem.image,
      newItem.icon
    );
    this.saveState();
  },

  deleteTask(taskId, zone) {
    if (zone === 'Habit Islands') {
      this.state.habitIslands = this.state.habitIslands.filter(t => t.id !== taskId);
      this.markDomainDirty('habits');
    } else {
      this.state.taskForest = this.state.taskForest.filter(t => t.id !== taskId);
      this.markDomainDirty('tasks');
    }
    this.state.pendingApprovals = this.state.pendingApprovals.filter(r => r.taskId !== taskId);
    Sound.click();
    this.saveState();
  },

  // ROUTINE & TASK QUERY HELPERS
  getTaskAliasGroup(id) {
    if (!id) return [];
    if (id === 'bedtime_brush' || id === 'brush_teeth_pm' || id === 'wp_night_teeth' || id === 'sugar_fortress_night_showdown' || id === 'toothbrush_adventure_battle' || id === 'teeth_pm') {
      return ['bedtime_brush', 'brush_teeth_pm', 'wp_night_teeth', 'sugar_fortress_night_showdown', 'toothbrush_adventure_battle', 'teeth_pm'];
    }
    if (id === 'morning_brush' || id === 'brush_teeth_am' || id === 'wp_morning_teeth' || id === 'brush_teeth' || id === 'teeth_am') {
      return ['morning_brush', 'brush_teeth_am', 'wp_morning_teeth', 'brush_teeth', 'teeth_am'];
    }
    if (id === 'make_bed' || id === 'wp_wake_up' || id === 'bed') {
      return ['make_bed', 'wp_wake_up', 'bed'];
    }
    if (id === 'drink_water' || id === 'wp_hydration' || id === 'water') {
      return ['drink_water', 'wp_hydration', 'water'];
    }
    if (id === 'clean_room' || id === 'clean_toys' || id === 'wp_tidy_room' || id === 'pajamas_tidy' || id === 'toys') {
      return ['clean_room', 'clean_toys', 'wp_tidy_room', 'pajamas_tidy', 'toys'];
    }
    if (id === 'homework' || id === 'homework_reading' || id === 'wp_homework' || id === 'reading') {
      return ['homework', 'homework_reading', 'wp_homework', 'reading'];
    }
    if (id === 'exercise' || id === 'wp_workout' || id === 'workout') {
      return ['exercise', 'wp_workout', 'workout'];
    }
    if (id === 'sleep_on_time' || id === 'night_bedtime' || id === 'wp_bedtime' || id === 'bedtime_story' || id === 'sleep') {
      return ['sleep_on_time', 'night_bedtime', 'wp_bedtime', 'bedtime_story', 'sleep'];
    }
    return [id];
  },

  getChoreAliases(taskIdOrKey) {
    return this.getTaskAliasGroup(taskIdOrKey);
  },

  deduplicatePendingApprovals(approvals = []) {
    if (!Array.isArray(approvals)) return [];
    const seen = new Map();
    const sorted = [...approvals].sort((a, b) => {
      const timeA = a && a.timestamp ? new Date(a.timestamp).getTime() : 0;
      const timeB = b && b.timestamp ? new Date(b.timestamp).getTime() : 0;
      return timeB - timeA;
    });

    const result = [];
    for (const item of sorted) {
      if (!item || !item.id) continue;
      if (item.type === 'task_point_approval' && item.kidId && item.taskId) {
        const primaryTask = (this.getTaskAliasGroup ? this.getTaskAliasGroup(item.taskId)[0] : null) || item.taskId;
        const key = `${item.kidId}__${primaryTask}`;
        if (seen.has(key)) continue;
        seen.set(key, true);
      }
      result.push(item);
    }
    return result;
  },

  enqueuePendingApproval(approval) {
    if (!approval) return null;
    if (!this.state.pendingApprovals) this.state.pendingApprovals = [];
    this.state.pendingApprovals.unshift(approval);
    this.state.pendingApprovals = this.deduplicatePendingApprovals(this.state.pendingApprovals);
    return approval;
  },

  isTaskPendingApproval(taskId, heroId = null) {
    const kidId = heroId || this.state.selectedHero?.id;
    const targetIds = this.getTaskAliasGroup(taskId);
    return (this.state.pendingApprovals || []).some(
      (r) => targetIds.includes(r.taskId) && (!kidId || r.kidId === kidId) && r.status === 'pending'
    );
  },

  getTaskCompletions(taskId, heroId = null, includeRejected = false) {
    let actualTaskId = taskId;
    let actualHeroId = heroId;
    if (!heroId && taskId && (this.state.heroes || []).some(h => h.id === taskId)) {
      actualHeroId = taskId;
      actualTaskId = null;
    }
    const kidId = actualHeroId || this.state.selectedHero?.id;
    const targetIds = actualTaskId ? this.getTaskAliasGroup(actualTaskId) : null;
    return (this.state.taskCompletionLogs || []).filter(
      (l) => (!targetIds || targetIds.includes(l.taskId)) &&
             (!kidId || l.heroId === kidId) &&
             (includeRejected || l.status !== 'rejected')
    );
  },

  getTaskCompletionsToday(taskId, heroId = null, includeRejected = false) {
    let actualTaskId = taskId;
    let actualHeroId = heroId;
    if (!heroId && taskId && (this.state.heroes || []).some(h => h.id === taskId)) {
      actualHeroId = taskId;
      actualTaskId = null;
    }
    const kidId = actualHeroId || this.state.selectedHero?.id;
    if (actualTaskId && !includeRejected && this.isTaskNeedsRedo(actualTaskId, kidId)) {
      return [];
    }
    const todayStr = this.householdDayKey();
    return this.getTaskCompletions(actualTaskId, kidId, includeRejected).filter((l) => (
      this.householdDayKey(l.completedAt || l.timestamp) === todayStr
    ));
  },

  // The household's local calendar day (YYYY-MM-DD) for a time, using the
  // parent-set time zone so "today" matches the family's clock, not UTC.
  householdDayKey(when = Date.now()) {
    if (when === undefined || when === null || when === '') return '';
    const d = when instanceof Date ? when : new Date(when);
    if (Number.isNaN(d.getTime())) return '';
    const tz = this.state?.parentSettings?.timeZone;
    try {
      return new Intl.DateTimeFormat('en-CA', tz ? { timeZone: tz } : {}).format(d);
    } catch {
      return new Intl.DateTimeFormat('en-CA').format(d);
    }
  },

  // A habit or chore pays out at most once per household day per kid (alias
  // groups count as one). A parent's "Needs Redo" reopens it for that day.
  hasTaskPaidOutToday(taskId, heroId = null) {
    return this.getTaskCompletionsToday(taskId, heroId).length > 0;
  },

  // Morning and bedtime brushing are once per kid per day. Every other chore can be
  // done again once the parent has approved (or rejected) the last one.
  isOncePerDayChore(taskId) {
    const group = this.getTaskAliasGroup(taskId);
    return group.includes('morning_brush') || group.includes('bedtime_brush');
  },

  // True when a kid can't do this chore again right now: one is waiting for the
  // parent, or it is a brush that's already done today.
  isChoreClosedForNow(taskId, heroId = null) {
    if (this.isTaskPendingApproval(taskId, heroId)) return true;
    return this.isOncePerDayChore(taskId) && this.hasTaskPaidOutToday(taskId, heroId);
  },

  isTaskNeedsRedo(taskId, heroId = null) {
    const kidId = heroId || this.state.selectedHero?.id;
    const targetIds = this.getTaskAliasGroup(taskId);
    const todayStr = this.householdDayKey();
    const logsToday = (this.state.taskCompletionLogs || []).filter(
      (l) => targetIds.includes(l.taskId) &&
             (!kidId || l.heroId === kidId) &&
             this.householdDayKey(l.completedAt || l.timestamp) === todayStr
    );
    if (logsToday.length === 0) return false;
    const latest = logsToday[0];
    return latest.status === 'rejected' && !this.isTaskPendingApproval(taskId, kidId);
  },

  getNeedsRedoTasks(heroId = null) {
    const kidId = heroId || this.state.selectedHero?.id;
    const todayStr = this.householdDayKey();
    const rejectedToday = (this.state.taskCompletionLogs || []).filter(
      (l) => (!kidId || l.heroId === kidId) &&
             l.status === 'rejected' &&
             this.householdDayKey(l.completedAt || l.timestamp) === todayStr
    );
    const result = new Set();
    for (const l of rejectedToday) {
      if (!this.isTaskPendingApproval(l.taskId, kidId)) {
        result.add(l.taskId);
      }
    }
    return Array.from(result);
  },

  getTaskConfig(taskIdOrKey) {
    if (!taskIdOrKey) return null;
    const aliases = this.getTaskAliasGroup(taskIdOrKey);
    const habit = (this.state.habitIslands || []).find(h => aliases.includes(h.id));
    if (habit) return habit;
    const chore = (this.state.taskForest || []).find(t => aliases.includes(t.id));
    if (chore) return chore;
    return null;
  },

  setTaskConfig(taskIdOrKey, config) {
    if (!taskIdOrKey || !config) return;
    const aliases = this.getTaskAliasGroup(taskIdOrKey);
    let found = false;
    let touchedTasks = false;
    let touchedHabits = false;
    (this.state.taskForest || []).forEach(t => {
      if (aliases.includes(t.id)) {
        Object.assign(t, config);
        found = true;
        touchedTasks = true;
      }
    });
    (this.state.habitIslands || []).forEach(h => {
      if (aliases.includes(h.id)) {
        Object.assign(h, config);
        found = true;
        touchedHabits = true;
      }
    });
    if (!found) {
      if (!this.state.taskForest) this.state.taskForest = [];
      this.state.taskForest.push({ id: taskIdOrKey, ...config });
      touchedTasks = true;
    }
    if (touchedTasks) this.markDomainDirty('tasks');
    if (touchedHabits) this.markDomainDirty('habits');
    this.saveState();
  },

  setActiveSchoolCalendar(schoolCalendar) {
    if (schoolCalendar && typeof schoolCalendar === 'object') {
      this._activeSchoolCalendar = schoolCalendar;
    }
  },

  getActiveSchoolCalendar() {
    return this._activeSchoolCalendar || BUNDLED_SCHOOL_CALENDAR;
  },

  getDynamicWaypoints(heroOrId = null, opts = {}) {
    let hero = null;
    if (heroOrId && typeof heroOrId === 'object') {
      hero = heroOrId;
    } else if (typeof heroOrId === 'string') {
      hero = (this.state.heroes || []).find((h) => h && h.id === heroOrId) || null;
    }
    if (!hero) {
      hero = this.state.selectedHero || (this.state.heroes || [])[0] || null;
    }

    const now = opts.now ?? Date.now();
    const todayKey = opts.todayKey || this.householdDayKey(now) || dayKey(now);
    const schoolCalendar = opts.schoolCalendar || this.getActiveSchoolCalendar();
    const customLandmarks = this.state.worldAdventureMap?.customLandmarks || [];

    return buildDynamicWaypoints({
      habitIslands: this.state.habitIslands || [],
      taskForest: this.state.taskForest || [],
      hero,
      todayKey,
      schoolCalendar,
      getTaskAliasGroup: (id) => this.getTaskAliasGroup(id),
      customLandmarks
    });
  },

  resolveDynamicWaypoint(waypointIdOrChoreId, heroOrId = null, opts = {}) {
    if (!waypointIdOrChoreId) return null;
    const waypoints = this.getDynamicWaypoints(heroOrId, opts);
    const exact = waypoints.find(
      (w) => w.id === waypointIdOrChoreId || w.choreId === waypointIdOrChoreId || w.choreKey === waypointIdOrChoreId
    );
    if (exact) return exact;
    const aliases = this.getTaskAliasGroup(waypointIdOrChoreId);
    return waypoints.find(
      (w) => aliases.includes(w.id) || aliases.includes(w.choreId) || aliases.includes(w.choreKey)
    ) || null;
  },

  getWaypointRewards(waypointId, heroOrId = null, opts = {}) {
    const dynamicWp = this.resolveDynamicWaypoint(waypointId, heroOrId, opts);
    const staticWp = dynamicWp?.staticTemplateId
      ? PATH_OF_VALOR_WAYPOINTS.find((w) => w.id === dynamicWp.staticTemplateId)
      : PATH_OF_VALOR_WAYPOINTS.find((w) => w.id === waypointId);
    const waypoint = dynamicWp || staticWp;
    if (!waypoint) return null;

    const lookupKey = dynamicWp?.choreId || waypoint.choreKey || waypoint.id;
    const taskConfig = this.getTaskConfig(lookupKey);

    if (staticWp) {
      const aliases = this.getTaskAliasGroup(lookupKey);
      const defaultRoutine =
        ROUTINES.find((r) => r.id === lookupKey || aliases.includes(r.id)) ||
        HABIT_ISLANDS.find((h) => h.id === lookupKey || aliases.includes(h.id));
      const isCoinsCustom = taskConfig?.coins !== undefined && (!defaultRoutine || taskConfig.coins !== defaultRoutine.coins);
      const isPointsCustom = taskConfig?.points !== undefined && (!defaultRoutine || taskConfig.points !== defaultRoutine.points);
      const isXpCustom = taskConfig?.xp !== undefined && (!defaultRoutine || taskConfig.xp !== defaultRoutine.xp);
      const isSparksCustom = taskConfig?.sparks !== undefined && (!defaultRoutine || taskConfig.sparks !== defaultRoutine.sparks);

      const defaultCoins = staticWp.id === 'wp_bedtime' ? 30 : staticWp.rewardCoins;
      const defaultSparks = staticWp.id === 'wp_bedtime' ? 15 : staticWp.rewardSparks;
      const defaultXp = staticWp.id === 'wp_bedtime' ? 20 : staticWp.rewardXp;
      const defaultPoints = staticWp.id === 'wp_bedtime' ? 15 : Math.round(staticWp.rewardCoins / 2);

      const coins = isCoinsCustom ? Number(taskConfig.coins) : defaultCoins;
      const points = isPointsCustom ? Number(taskConfig.points) : (isCoinsCustom ? Math.round(coins / 2) : defaultPoints);
      const xp = isXpCustom ? Number(taskConfig.xp) : defaultXp;
      const sparks = isSparksCustom ? Number(taskConfig.sparks) : defaultSparks;
      return { coins, points, xp, sparks };
    }

    const coins = taskConfig?.coins !== undefined ? Number(taskConfig.coins) : Number(waypoint.rewardCoins || 15);
    const points = taskConfig?.points !== undefined
      ? Number(taskConfig.points)
      : (waypoint.rewardPoints !== undefined ? Number(waypoint.rewardPoints) : Math.round(coins / 2));
    const xp = taskConfig?.xp !== undefined ? Number(taskConfig.xp) : Number(waypoint.rewardXp || 20);
    const sparks = taskConfig?.sparks !== undefined
      ? Number(taskConfig.sparks)
      : Number(waypoint.rewardSparks || Math.max(5, Math.round(coins / 2)));
    return { coins, points, xp, sparks };
  },

  // HABIT ISLANDS COMPLETION
  toggleHabitIsland(habitId) {
    let habit = this.state.habitIslands.find((h) => h.id === habitId);
    if (!habit) {
      if (habitId === 'eat_healthy_snack' || habitId === 'snack') {
        habit = this.state.habitIslands.find((h) => h.id === 'healthy_snack');
      } else if (habitId === 'brush_teeth' || habitId === 'teeth') {
        habit = this.state.habitIslands.find((h) => h.id === 'brush_teeth_am' || h.id === 'brush_teeth_pm' || h.id === 'brush_teeth');
        if (!habit && this.state.taskForest) {
          return this.toggleTaskForest('morning_brush');
        }
      } else if ((habitId === 'clean_toys' || habitId === 'toys') && this.state.taskForest) {
        return this.toggleTaskForest('clean_toys');
      }
    }
    if (!habit) return;

    const currentHero = this.state.selectedHero;
    const heroId = currentHero?.id || 'hero_1';

    // Check if habit is currently pending approval for this hero
    const isPending = this.isTaskPendingApproval(habit.id, heroId);

    if (isPending) {
      // Per requirements: All habits remain clickable, but when pending approval:
      // - NO duplicate tokens auto-issued until parent approves original request first
      Sound.click();
      this.showReward(
        'Waiting for Parent Sign-Off',
        `"${habit.title}" is currently pending review in the Parent Portal! Once approved, your Gold Points ⭐ will be credited!`,
        0,
        0,
        null,
        'hourglass_top'
      );
      return;
    }

    if (this.hasTaskPaidOutToday(habit.id, heroId)) {
      Sound.click();
      this.showReward(
        'Already Done Today!',
        `"${habit.title}" already earned its reward today. Come back tomorrow for more! 🌅`,
        0,
        0,
        null,
        'event_available'
      );
      return;
    }

    const logId = generateId('compl_', 7);
    const approvalReqId = 'task_habit_' + habit.id + '_' + Date.now();
    const nowIso = new Date().toISOString();

    const sparksEarned = habit.sparks || 15;
    const completionLog = {
      id: logId,
      taskId: habit.id,
      taskTitle: habit.title,
      zone: 'Habit Islands',
      heroId: heroId,
      heroName: currentHero.name,
      completedAt: nowIso,
      timestamp: Date.now(),
      dateString: new Date().toLocaleDateString(),
      timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      coinsAwarded: habit.coins,
      pointsAwarded: habit.points,
      xpAwarded: habit.xp,
      sparksAwarded: sparksEarned,
      status: 'pending',
      approvalRequestId: approvalReqId,
      approvedAt: null,
      rejectedAt: null
    };

    if (!this.state.taskCompletionLogs) {
      this.state.taskCompletionLogs = [];
    }
    this.state.taskCompletionLogs.unshift(completionLog);
    if (this.state.taskCompletionLogs.length > 200) {
      this.state.taskCompletionLogs.pop();
    }
    this.markDomainDirty('task_logs');

    // Set temporary pending flag for active card UI state
    habit.completed = true;
    habit.pointsApproved = false;
    this.markDomainDirty('habits');

    // 1:1 Parity: Also set matching aliases in taskForest
    const aliases = this.getTaskAliasGroup(habit.id);
    (this.state.taskForest || []).forEach(t => {
      if (aliases.includes(t.id)) {
        t.completed = true;
        t.pointsApproved = false;
        this.markDomainDirty('tasks');
      }
    });

    // Factor in Pet Gear Stat Buffs
    const petBuffs = this.getActivePetGearBuffs ? this.getActivePetGearBuffs(currentHero.activePetId) : { coin_boost: 0, xp_boost: 0 };
    const bonusCoins = petBuffs.coin_boost > 0 ? Math.ceil((habit.coins || 10) * (petBuffs.coin_boost / 100)) : 0;
    const finalCoins = (habit.coins || 10) + bonusCoins;
    const bonusXP = petBuffs.xp_boost > 0 ? Math.ceil((habit.xp || 15) * (petBuffs.xp_boost / 100)) : 0;
    const finalXP = (habit.xp || 15) + bonusXP;

    // 🪙 Tokens, Hero XP, and Pet Sparks are auto-issued immediately
    currentHero.coins += finalCoins;
    this.addXP(finalXP);
    this.addPetSparks(currentHero.activePetId, sparksEarned);
    this.awardTaskCareSynergy(habit.id, 'habit');
    this.checkAndAwardHabitBounties(habit.id, currentHero);
    Sound.coin();
    Sound.fanfare();

    try {
      confetti({
        particleCount: 50,
        spread: 60,
        origin: { y: 0.7 },
        colors: ['#2ecc71', '#ffb961', '#3498db', '#f1c40f']
      });
      triggerInteractiveCelebration(45);
    } catch {}

    // ⭐ Points are queued for Parent Approval
    this.enqueuePendingApproval({
      id: approvalReqId,
      logId: logId,
      kidId: currentHero.id,
      kidName: currentHero.name,
      type: 'task_point_approval',
      taskId: habit.id,
      taskTitle: habit.title,
      title: habit.title,
      zone: 'Habit Islands',
      pendingPoints: habit.points,
      tokensAwarded: finalCoins,
      xpAwarded: finalXP,
      sparksAwarded: sparksEarned,
      date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      timestamp: nowIso,
      status: 'pending'
    });

    const buffMsg = bonusCoins > 0 ? ` (Includes +${bonusCoins} Pet Gear Buff! 🐾)` : '';
    this.logAction(`${currentHero.name} logged '${habit.title}'`, `+${finalCoins} Tokens 🪙 auto-issued${buffMsg}. (${habit.points} Points ⭐ pending Parent Approval)`);
    this.showReward(
      `Habit Logged!`,
      `🪙 +${finalCoins} Habit Tokens auto-added to wallet!${buffMsg}\n⭐ +${habit.points} Gold Points sent to Parent for approval.`,
      finalCoins,
      finalXP,
      habit.image,
      habit.icon
    );

    this.completeOnboarding({ save: false });
    this.saveState();
  },

  // TASK FOREST CHORE COMPLETION
  toggleTaskForest(taskId) {
    let task = this.state.taskForest.find((t) => t.id === taskId);
    if (!task) {
      if (taskId === 'morning_bed' || taskId === 'bed') {
        task = this.state.taskForest.find((t) => t.id === 'make_bed');
      } else if (taskId === 'brush_teeth' || taskId === 'teeth') {
        task = this.state.taskForest.find((t) => t.id === 'morning_brush' || t.id === 'bedtime_brush');
      } else if (taskId === 'drink_water' || taskId === 'water') {
        return this.toggleHabitIsland('drink_water');
      } else if (taskId === 'healthy_snack' || taskId === 'eat_healthy_snack' || taskId === 'snack') {
        return this.toggleHabitIsland('healthy_snack');
      }
    }
    if (!task) return;

    const currentHero = this.state.selectedHero;
    const heroId = currentHero?.id || 'hero_1';

    // Check if task is currently pending approval
    const isPending = this.isTaskPendingApproval(task.id, heroId);

    if (isPending) {
      Sound.click();
      this.showReward(
        'Waiting for Parent Sign-Off',
        `"${task.title}" is currently pending review in the Parent Portal! Once approved, your Gold Points ⭐ will be credited!`,
        0,
        0,
        null,
        'hourglass_top'
      );
      return;
    }

    if (this.isOncePerDayChore(task.id) && this.hasTaskPaidOutToday(task.id, heroId)) {
      Sound.click();
      this.showReward(
        'Already Done Today!',
        `"${task.title}" already earned its reward today. Come back tomorrow for more! 🌅`,
        0,
        0,
        null,
        'event_available'
      );
      return;
    }

    const logId = generateId('compl_', 7);
    const approvalReqId = 'task_chore_' + task.id + '_' + Date.now();
    const nowIso = new Date().toISOString();

    const sparksEarned = task.sparks || 15;
    const completionLog = {
      id: logId,
      taskId: task.id,
      taskTitle: task.title,
      zone: 'Task Forest',
      heroId: heroId,
      heroName: currentHero.name,
      completedAt: nowIso,
      timestamp: Date.now(),
      dateString: new Date().toLocaleDateString(),
      timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      coinsAwarded: task.coins,
      pointsAwarded: task.points,
      xpAwarded: task.xp,
      sparksAwarded: sparksEarned,
      status: 'pending',
      approvalRequestId: approvalReqId,
      approvedAt: null,
      rejectedAt: null
    };

    if (!this.state.taskCompletionLogs) {
      this.state.taskCompletionLogs = [];
    }
    this.state.taskCompletionLogs.unshift(completionLog);
    if (this.state.taskCompletionLogs.length > 200) {
      this.state.taskCompletionLogs.pop();
    }
    this.markDomainDirty('task_logs');

    task.completed = true;
    task.pointsApproved = false;
    this.markDomainDirty('tasks');

    // 1:1 Parity: Also set matching aliases in habitIslands
    const aliases = this.getTaskAliasGroup(task.id);
    (this.state.habitIslands || []).forEach(h => {
      if (aliases.includes(h.id)) {
        h.completed = true;
        h.pointsApproved = false;
        this.markDomainDirty('habits');
      }
    });

    // Factor in Pet Gear Stat Buffs
    const petBuffs = this.getActivePetGearBuffs ? this.getActivePetGearBuffs(currentHero.activePetId) : { coin_boost: 0, xp_boost: 0 };
    const bonusCoins = petBuffs.coin_boost > 0 ? Math.ceil((task.coins || 15) * (petBuffs.coin_boost / 100)) : 0;
    const finalCoins = (task.coins || 15) + bonusCoins;
    const bonusXP = petBuffs.xp_boost > 0 ? Math.ceil((task.xp || 20) * (petBuffs.xp_boost / 100)) : 0;
    const finalXP = (task.xp || 20) + bonusXP;

    // 🪙 Tokens, Hero XP, and Pet Sparks are auto-issued immediately
    currentHero.coins += finalCoins;
    this.addXP(finalXP);
    this.addPetSparks(currentHero.activePetId, sparksEarned);
    this.awardTaskCareSynergy(task.id, 'task');
    Sound.coin();
    Sound.fanfare();
    this.celebrate('confetti');
    this.notifyParents('task_submitted', { kidName: currentHero.name, title: task.title });

    try {
      confetti({
        particleCount: 70,
        spread: 80,
        origin: { y: 0.6 },
        colors: ['#2ecc71', '#54e98a', '#f1c40f']
      });
      triggerInteractiveCelebration(45);
    } catch {}

    // ⭐ Points are queued for Parent Approval
    this.enqueuePendingApproval({
      id: approvalReqId,
      logId: logId,
      kidId: currentHero.id,
      kidName: currentHero.name,
      type: 'task_point_approval',
      taskId: task.id,
      taskTitle: task.title,
      title: task.title,
      zone: 'Task Forest',
      pendingPoints: task.points,
      tokensAwarded: finalCoins,
      xpAwarded: finalXP,
      sparksAwarded: sparksEarned,
      date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      timestamp: nowIso,
      status: 'pending'
    });

    const buffMsg = bonusCoins > 0 ? ` (Includes +${bonusCoins} Pet Gear Buff! 🐾)` : '';
    this.logAction(`${currentHero.name} finished '${task.title}'`, `+${finalCoins} Tokens 🪙 auto-issued${buffMsg}. (${task.points} Points ⭐ pending Parent Approval)`);
    this.showReward(
      `Chore Done: ${task.title}!`,
      `🪙 +${finalCoins} Habit Tokens auto-added to wallet!${buffMsg}\n⭐ +${task.points} Gold Points sent to Parent for approval.`,
      finalCoins,
      finalXP,
      task.image,
      task.icon
    );

    this.completeOnboarding({ save: false });
    this.saveState();
  },

  // TODDLER VOICE COMPANION HABIT & CHORE CLAIM
  // Non-blocking, instant tactile celebration without full-screen modal interruption
  claimCompanionHabit(habitKey) {
    const currentHero = this.state.selectedHero;
    const heroId = currentHero?.id || 'hero_1';
    const cleanKey = String(habitKey || '').toLowerCase().trim();

    let habit = null;
    let task = null;
    let zone = 'Habit Islands';
    let defaultTitle = 'Good Habit Champion';
    let baseCoins = 20;
    let baseXP = 25;
    let points = 5;

    if (cleanKey.includes('teeth') || cleanKey.includes('brush')) {
      const isMorning = new Date().getHours() < 14;
      task = this.state.taskForest?.find((t) => t.id === (isMorning ? 'morning_brush' : 'bedtime_brush')) ||
             this.state.taskForest?.find((t) => t.id === 'morning_brush');
      habit = this.state.habitIslands?.find((h) => h.id === 'brush_teeth_am' || h.id === 'brush_teeth_pm' || h.id === 'brush_teeth');
      zone = 'Task Forest';
      defaultTitle = isMorning ? 'Morning Toothbrush Quest' : 'Nighttime Toothbrush Quest';
      baseCoins = 30;
      baseXP = 35;
      points = 15;
    } else if (cleanKey.includes('toy') || cleanKey.includes('clean')) {
      task = this.state.taskForest?.find((t) => t.id === 'clean_toys');
      habit = this.state.habitIslands?.find((h) => h.id === 'clean_toys');
      zone = 'Task Forest';
      defaultTitle = 'Clean Up Toys & Blocks';
      baseCoins = 25;
      baseXP = 30;
      points = 10;
    } else if (cleanKey.includes('water') || cleanKey.includes('drink')) {
      habit = this.state.habitIslands?.find((h) => h.id === 'drink_water');
      task = this.state.taskForest?.find((t) => t.id === 'drink_water');
      zone = 'Habit Islands';
      defaultTitle = 'Drink Fresh Water';
      baseCoins = 15;
      baseXP = 20;
      points = 5;
    } else if (cleanKey.includes('snack') || cleanKey.includes('fruit') || cleanKey.includes('eat')) {
      habit = this.state.habitIslands?.find((h) => h.id === 'healthy_snack' || h.id === 'eat_healthy_snack');
      task = this.state.taskForest?.find((t) => t.id === 'healthy_snack');
      zone = 'Habit Islands';
      defaultTitle = 'Eat Fruit or Veggie Snack';
      baseCoins = 20;
      baseXP = 25;
      points = 5;
    }

    const item = habit || task;
    const itemId = item?.id || ('companion_' + cleanKey);
    const itemTitle = item?.title || defaultTitle;
    const coinsToAward = item?.coins || baseCoins;
    const xpToAward = item?.xp || baseXP;
    const pointsToQueue = item?.points || points;

    // Check if already completed today
    // Habits and brushing are once per household day per kid; any other chore can be
    // claimed again once the parent has approved the last one.
    const isAlreadyDone = habit
      ? (this.getTaskCompletionsToday(itemId, heroId).length > 0 || this.isTaskPendingApproval(itemId, heroId))
      : this.isChoreClosedForNow(itemId, heroId);
    if (isAlreadyDone) {
      return { title: itemTitle, coins: 0, xp: 0, isAlreadyDone: true };
    }

    // Factor in Pet Gear Stat Buffs
    const petBuffs = this.getActivePetGearBuffs ? this.getActivePetGearBuffs(currentHero.activePetId) : { coin_boost: 0, xp_boost: 0 };
    const bonusCoins = petBuffs.coin_boost > 0 ? Math.ceil(coinsToAward * (petBuffs.coin_boost / 100)) : 0;
    const finalCoins = coinsToAward + bonusCoins;
    const bonusXP = petBuffs.xp_boost > 0 ? Math.ceil(xpToAward * (petBuffs.xp_boost / 100)) : 0;
    const finalXP = xpToAward + bonusXP;

    // Award currency, XP, and Sparks directly (suppressing full-screen reward modals per kid_voice_companion_guidelines)
    const sparksToAward = item?.sparks || 15;
    this._suppressRewardModal = true;
    try {
      currentHero.coins = (currentHero.coins || 0) + finalCoins;
      this.addXP(finalXP);
      this.addPetSparks(currentHero.activePetId, sparksToAward);
      if (item) {
        item.completed = true;
        this.markDomainDirty(habit ? 'habits' : 'tasks');
      }
    } finally {
      this._suppressRewardModal = false;
    }

    // Audit log for Parent Portal
    const logId = generateId('compl_', 7);
    const approvalReqId = 'task_comp_' + itemId + '_' + Date.now();
    const nowIso = new Date().toISOString();

    const completionLog = {
      id: logId,
      taskId: itemId,
      taskTitle: itemTitle,
      zone,
      heroId: heroId,
      heroName: currentHero.name,
      completedAt: nowIso,
      timestamp: Date.now(),
      dateString: new Date().toLocaleDateString(),
      timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      coinsAwarded: finalCoins,
      pointsAwarded: pointsToQueue,
      xpAwarded: finalXP,
      sparksAwarded: sparksToAward,
      status: 'pending',
      approvalRequestId: approvalReqId,
      approvedAt: null,
      rejectedAt: null
    };

    if (!this.state.taskCompletionLogs) this.state.taskCompletionLogs = [];
    this.state.taskCompletionLogs.unshift(completionLog);
    if (this.state.taskCompletionLogs.length > 200) this.state.taskCompletionLogs.pop();
    this.markDomainDirty('task_logs');

    this.enqueuePendingApproval({
      id: approvalReqId,
      logId: logId,
      kidId: currentHero.id,
      kidName: currentHero.name,
      type: 'task_point_approval',
      taskId: itemId,
      taskTitle: itemTitle,
      title: itemTitle,
      zone,
      pendingPoints: pointsToQueue,
      tokensAwarded: finalCoins,
      xpAwarded: finalXP,
      sparksAwarded: sparksToAward,
      date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      timestamp: nowIso,
      status: 'pending'
    });

    try { Sound.coin(); } catch {}
    try { Sound.fanfare(); } catch {}
    this.completeOnboarding({ save: false });
    this.saveState();

    return {
      title: itemTitle,
      coins: finalCoins,
      xp: finalXP,
      isAlreadyDone
    };
  },

  // SUBMIT CHORE WITH OPTIONAL PHOTO PROOF (+5 BONUS TOKENS & AI VISION CONFIRMATION)
  submitChoreWithPhoto({ task, photoUrl, aiConfidence = 92, aiFeedback = '', kidFeedback = '', badgeEarned = 'Photo Master' }) {
    if (!task) return;
    const currentHero = this.state.selectedHero;
    const heroId = currentHero?.id || 'hero_1';

    if (this.isChoreClosedForNow(task.id, heroId)) {
      const waiting = this.isTaskPendingApproval(task.id, heroId);
      this.showReward(
        waiting ? 'Waiting for Parent Sign-Off' : 'Already Done Today!',
        waiting
          ? `"${task.title}" is waiting for a parent to check it. Once it's approved you can do it again!`
          : `"${task.title}" already earned its reward today. Come back tomorrow for more! 🌅`,
        0,
        0,
        null,
        'event_available'
      );
      return { alreadyDone: true };
    }

    const logId = generateId('compl_photo_', 7);
    const approvalReqId = 'task_chore_photo_' + task.id + '_' + Date.now();
    const nowIso = new Date().toISOString();

    const bonusCoins = 5; // +5 Bonus for snapping photo proof!
    const totalCoins = (task.coins || 15) + bonusCoins;
    const xpAwarded = (task.xp || 20) + 15;
    const sparksAwarded = 15;

    const completionLog = {
      id: logId,
      taskId: task.id,
      taskTitle: task.title,
      zone: task.zone || 'Task Forest',
      heroId: heroId,
      heroName: currentHero.name,
      completedAt: nowIso,
      timestamp: Date.now(),
      dateString: new Date().toLocaleDateString(),
      timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      coinsAwarded: totalCoins,
      pointsAwarded: task.points || 10,
      xpAwarded,
      sparksAwarded,
      status: 'pending',
      approvalRequestId: approvalReqId,
      hasPhotoProof: true,
      photoUrl: photoUrl,
      aiConfidence: aiConfidence,
      aiFeedback: aiFeedback,
      badgeEarned: badgeEarned,
      approvedAt: null,
      rejectedAt: null
    };

    if (!this.state.taskCompletionLogs) {
      this.state.taskCompletionLogs = [];
    }
    this.state.taskCompletionLogs.unshift(completionLog);
    if (this.state.taskCompletionLogs.length > 200) {
      this.state.taskCompletionLogs.pop();
    }
    this.markDomainDirty('task_logs');

    task.completed = true;
    task.pointsApproved = false;
    this.markDomainDirty(task.zone === 'Habit Islands' ? 'habits' : 'tasks');

    // 🪙 Tokens, XP, and Sparks auto-issued
    currentHero.coins += totalCoins;
    this.addXP(xpAwarded);
    this.addPetSparks(currentHero.activePetId, sparksAwarded);
    this.awardTaskCareSynergy(task.id, 'photo_chore');
    Sound.coin();
    Sound.fanfare();

    // Enqueue into pending approvals with photo evidence and AI badge
    this.enqueuePendingApproval({
      id: approvalReqId,
      logId: logId,
      kidId: currentHero.id,
      kidName: currentHero.name,
      type: 'task_point_approval',
      taskId: task.id,
      taskTitle: task.title,
      title: task.title,
      zone: task.zone || 'Task Forest',
      pendingPoints: task.points || 10,
      tokensAwarded: totalCoins,
      xpAwarded,
      sparksAwarded,
      date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      timestamp: nowIso,
      status: 'pending',
      hasPhotoProof: true,
      photoUrl: photoUrl,
      aiConfidence: aiConfidence,
      aiFeedback: aiFeedback,
      badgeEarned: badgeEarned
    });

    this.logAction(
      `${currentHero.name} snapped photo proof for '${task.title}'`,
      `+${totalCoins} Tokens 🪙 auto-issued (incl. +5 bonus!). AI Verified: ${aiConfidence}% confidence.`
    );

    this.showReward(
      '📸 Proof Sent to Rex & Parents!',
      `${kidFeedback || `Rex says: Incredible job, ${currentHero.name}!`} \n\n🪙 +${totalCoins} Tokens (Includes +5 Photo Bonus!)\n⭐ +${task.points || 10} Gold Points sent to Parent Inbox!`,
      totalCoins,
      (task.xp || 20) + 15,
      photoUrl,
      'photo_camera'
    );

    this.completeOnboarding({ save: false });
    this.saveState();
  },

  // ---------------------------------------------------------
  // AI SPARK AUTONOMOUS MICRO-QUESTS
  // ---------------------------------------------------------
  setAiQuests(quests, heroId = null) {
    const questList = Array.isArray(quests) ? quests : [];
    const currentHero = this.state.selectedHero;
    const hId = heroId || currentHero?.id || 'hero_1';

    this.state.aiQuests = questList;
    if (!this.state.heroAiQuestsMap) {
      this.state.heroAiQuestsMap = {};
    }
    this.state.heroAiQuestsMap[hId] = questList;

    if (currentHero) {
      currentHero.aiQuests = questList;
    }
    const heroIdx = (this.state.heroes || []).findIndex((h) => h.id === hId);
    if (heroIdx !== -1) {
      this.state.heroes[heroIdx].aiQuests = questList;
    }

    this.saveState();
  },

  getAiQuests(heroId = null) {
    const hId = heroId || this.state.selectedHero?.id;
    const heroMapQuests = (hId && this.state.heroAiQuestsMap?.[hId]) || [];
    const selectedHeroQuests = (hId && this.state.selectedHero?.id === hId && this.state.selectedHero?.aiQuests) || [];
    const globalQuests = this.state.aiQuests || [];

    const all = [...heroMapQuests];
    const seen = new Set(all.map((q) => q.id));

    selectedHeroQuests.forEach((q) => {
      if (q && q.id && !seen.has(q.id)) {
        seen.add(q.id);
        all.push(q);
      }
    });

    if (!hId || (this.state.selectedHero && this.state.selectedHero.id === hId)) {
      globalQuests.forEach((q) => {
        if (q && q.id && !seen.has(q.id)) {
          seen.add(q.id);
          all.push(q);
        }
      });
    }

    return all;
  },

  completeAiQuest(questId, verifiedResult = null) {
    const currentHero = this.state.selectedHero;
    const heroId = currentHero?.id || 'hero_1';
    const quests = this.getAiQuests(heroId);
    const quest = (this.state.aiQuests || []).find((q) => q.id === questId) || quests.find((q) => q.id === questId);
    if (!quest) return;

    const coins = verifiedResult?.coinsEarned ?? quest.coinReward ?? 25;
    const points = verifiedResult?.pointsEarned ?? quest.pointReward ?? 10;
    const xp = verifiedResult?.xpEarned ?? quest.xpReward ?? 35;

    const logId = generateId('compl_ai_', 7);
    const approvalReqId = 'task_ai_' + quest.id + '_' + Date.now();
    const nowIso = new Date().toISOString();

    const completionLog = {
      id: logId,
      taskId: quest.id,
      taskTitle: quest.title,
      zone: 'AI Spark Quests',
      heroId: heroId,
      heroName: currentHero.name,
      completedAt: nowIso,
      timestamp: Date.now(),
      dateString: new Date().toLocaleDateString(),
      timeString: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      coinsAwarded: coins,
      pointsAwarded: points,
      xpAwarded: xp,
      status: 'pending',
      approvalRequestId: approvalReqId,
      approvedAt: null,
      rejectedAt: null
    };

    if (!this.state.taskCompletionLogs) {
      this.state.taskCompletionLogs = [];
    }
    this.state.taskCompletionLogs.unshift(completionLog);
    if (this.state.taskCompletionLogs.length > 200) {
      this.state.taskCompletionLogs.pop();
    }
    this.markDomainDirty('task_logs');

    quest.completed = true;
    if (this.state.heroAiQuestsMap?.[heroId]) {
      const qInMap = this.state.heroAiQuestsMap[heroId].find((q) => q.id === questId);
      if (qInMap) qInMap.completed = true;
    }

    currentHero.coins += coins;
    this.addXP(xp);
    this.awardTaskCareSynergy(quest.id, 'ai_quest');
    Sound.coin();
    Sound.fanfare();

    try {
      confetti({
        particleCount: 60,
        spread: 75,
        origin: { y: 0.6 },
        colors: ['#3498db', '#f1c40f', '#2ecc71', '#9b59b6']
      });
      triggerInteractiveCelebration(40);
    } catch {}

    this.enqueuePendingApproval({
      id: approvalReqId,
      logId: logId,
      kidId: currentHero.id,
      kidName: currentHero.name,
      type: 'task_point_approval',
      taskId: quest.id,
      title: quest.title,
      zone: 'AI Spark Quests',
      pendingPoints: points,
      tokensAwarded: coins,
      date: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      timestamp: nowIso,
      status: 'pending'
    });

    this.logAction(`${currentHero.name} completed AI Spark Quest: '${quest.title}'`, `+${coins} Tokens 🪙 auto-issued. (${points} Points ⭐ pending Parent Approval)`);
    this.showReward(
      `Spark Quest Done!`,
      `🪙 +${coins} Habit Tokens auto-added to wallet!\n⭐ +${points} Gold Points sent to Parent for approval.`,
      coins,
      xp,
      null,
      quest.icon || 'auto_awesome'
    );

    this.completeOnboarding({ save: false });
    this.saveState();
  },

  approveParentRequest(reqId) {
    const reqIndex = this.state.pendingApprovals.findIndex(r => r.id === reqId);
    if (reqIndex === -1) return;
    const req = this.state.pendingApprovals[reqIndex];

    const hero = this.state.heroes.find(h => h.id === req.kidId) || this.state.selectedHero;

    if (req.type === 'task_point_approval' || req.type === 'task') {
      const pointsToAward = req.pendingPoints || req.rewardPoints || 10;
      hero.points = (hero.points || 0) + pointsToAward;

      // CRITICAL REQUIREMENT R3:
      // REMOVED auto-conversion of Gold Points to screen time minutes!
      // Points remain in hero.points for kids to spend in the Shop.

      if (this.state.selectedHero.id === hero.id) {
        this.state.selectedHero.points = hero.points;
      }

      // 1. Update the structured completion log record
      const nowIso = new Date().toISOString();
      if (this.state.taskCompletionLogs) {
        const logEntry = this.state.taskCompletionLogs.find(l => 
          (req.logId && l.id === req.logId) || 
          (l.approvalRequestId === req.id) ||
          (l.taskId === req.taskId && l.heroId === req.kidId && l.status === 'pending')
        );
        if (logEntry) {
          logEntry.status = 'approved';
          logEntry.approvedAt = nowIso;
          this.markDomainDirty('task_logs');
        }
      }

      // 2. Release routine definition so kid is NOT locked out for subsequent cycles/times/days!
      if (req.taskId) {
        const aliases = this.getTaskAliasGroup(req.taskId);
        const isBrushTask = aliases.includes('morning_brush') || aliases.includes('bedtime_brush');
        (this.state.habitIslands || []).forEach(h => {
          if (aliases.includes(h.id) || (isBrushTask && h.id === 'toothbrush_adventure_battle')) {
            h.completed = false;
            h.pointsApproved = false;
            this.markDomainDirty('habits');
          }
        });
        (this.state.taskForest || []).forEach(t => {
          if (aliases.includes(t.id)) {
            t.completed = false;
            t.pointsApproved = false;
            this.markDomainDirty('tasks');
          }
        });
      }

      this.logAction(
        `Parent verified '${req.taskTitle || req.title}' for ${req.kidName}`,
        `+${pointsToAward} Points ⭐ Credited to Bank`
      );
    } else if (req.type === 'reward') {
      hero.points = Math.max(0, (hero.points || 0) - req.costPoints);
      if (this.state.selectedHero.id === hero.id) {
        this.state.selectedHero.points = hero.points;
      }
      this.logAction(`Parent fulfilled reward '${req.title}' for ${req.kidName}`, `-${req.costPoints} Points ⭐ Deducted`);
    }

    this.state.pendingApprovals.splice(reqIndex, 1);
    this.markApprovalResolved(req.id);
    Sound.click();
    this.saveState();
  },

  rejectParentRequest(reqId) {
    const reqIndex = this.state.pendingApprovals.findIndex(r => r.id === reqId);
    if (reqIndex === -1) return;
    const req = this.state.pendingApprovals[reqIndex];

    // Keep selectedHero and heroes[] mirror in sync prior to clawback calculation
    if (this.state.selectedHero && this.state.selectedHero.id === req.kidId) {
      const h = (this.state.heroes || []).find(x => x.id === req.kidId);
      if (h && h !== this.state.selectedHero) {
        h.coins = this.state.selectedHero.coins;
        h.tokens = this.state.selectedHero.tokens ?? this.state.selectedHero.coins;
        h.level = this.state.selectedHero.level ?? h.level ?? 1;
        h.xp = this.state.selectedHero.xp;
        h.xpNext = this.state.selectedHero.xpNext ?? h.xpNext ?? 100;
        h.sparks = this.state.selectedHero.sparks;
        h.evolutionSparks = this.state.selectedHero.evolutionSparks ?? this.state.selectedHero.sparks;
        if (this.state.selectedHero.petLevelMap) h.petLevelMap = { ...this.state.selectedHero.petLevelMap };
        if (this.state.selectedHero.petXpMap) h.petXpMap = { ...this.state.selectedHero.petXpMap };
      }
    }

    const hero = (this.state.heroes || []).find(h => h.id === req.kidId) || this.state.selectedHero;

    if (req.type === 'task_point_approval' || req.type === 'task') {
      const nowIso = new Date().toISOString();
      if (this.state.taskCompletionLogs) {
        const logEntry = this.state.taskCompletionLogs.find(l => 
          (req.logId && l.id === req.logId) || 
          (l.approvalRequestId === req.id) ||
          (l.taskId === req.taskId && l.heroId === req.kidId && l.status === 'pending')
        );
        if (logEntry) {
          logEntry.status = 'rejected';
          logEntry.rejectedAt = nowIso;
          this.markDomainDirty('task_logs');
        }
      }

      // Claw back auto-issued Tokens (including any level-up bonus coins), Hero XP/level, Pet Sparks, and Pet Training XP floored at 0
      const tokensToClawback = (Number(req.tokensAwarded) || 0) + (Number(req.levelUpBonusCoins) || 0);
      const xpToClawback = Number(req.xpAwarded) || 0;
      const sparksToClawback = Number(req.sparksAwarded) || 0;
      const petXpToClawback = Number(req.petTrainingXpAwarded) || 0;

      if (hero) {
        const prevTokens = hero.tokens ?? hero.coins ?? 0;
        hero.coins = Math.max(0, (hero.coins || 0) - tokensToClawback);
        hero.tokens = Math.max(0, prevTokens - tokensToClawback);

        const preBattleLevel = Math.max(1, Number(req.preBattleLevel) || 1);
        const levelsGained = Math.max(0, Number(req.levelsGained) || 0);
        const currentLevel = Math.max(1, Number(hero.level) || 1);
        const minAllowedLevel = req.preBattleLevel !== undefined ? preBattleLevel : 1;
        const thresholdMap = new Map();
        if (req.preBattleLevel !== undefined && req.preBattleXpNext) {
          let lvlCursor = preBattleLevel;
          let nextCursor = Math.max(1, Number(req.preBattleXpNext) || 100);
          while (lvlCursor <= currentLevel) {
            thresholdMap.set(lvlCursor, nextCursor);
            lvlCursor += 1;
            nextCursor = Math.round(nextCursor * 1.35);
          }
        }
        let remainingXp = xpToClawback;
        let workingLevel = currentLevel;
        let workingXp = Math.max(0, Number(hero.xp) || 0);
        let workingXpNext = Math.max(1, Number(hero.xpNext) || 100);
        while (remainingXp > 0) {
          if (workingXp >= remainingXp) {
            workingXp -= remainingXp;
            remainingXp = 0;
          } else if (workingLevel > minAllowedLevel && levelsGained > 0) {
            remainingXp -= workingXp;
            workingLevel -= 1;
            workingXpNext = thresholdMap.has(workingLevel)
              ? thresholdMap.get(workingLevel)
              : Math.max(100, Math.round(workingXpNext / 1.35));
            workingXp = workingXpNext;
          } else {
            workingXp = Math.max(0, workingXp - remainingXp);
            remainingXp = 0;
          }
        }
        hero.level = workingLevel;
        hero.xp = workingXp;
        hero.xpNext = workingXpNext;

        const petId = String(
          req.petId ||
          hero.activePetId ||
          (Array.isArray(hero.unlockedPetIds) && hero.unlockedPetIds[0]) ||
          '1'
        );
        if (sparksToClawback > 0) {
          this.deductPetSparks(petId, sparksToClawback, hero.id, true);
        }
        if (petXpToClawback > 0) {
          this.deductPetTrainingXp(petId, petXpToClawback, hero.id, true);
        }

        if (this.state.selectedHero && this.state.selectedHero.id === hero.id) {
          this.state.selectedHero.coins = hero.coins;
          this.state.selectedHero.tokens = hero.tokens;
          this.state.selectedHero.level = hero.level;
          this.state.selectedHero.xp = hero.xp;
          this.state.selectedHero.xpNext = hero.xpNext;
          this.state.selectedHero.sparks = hero.sparks;
          this.state.selectedHero.evolutionSparks = hero.evolutionSparks;
          if (hero.petLevelMap) this.state.selectedHero.petLevelMap = { ...hero.petLevelMap };
          if (hero.petXpMap) this.state.selectedHero.petXpMap = { ...hero.petXpMap };
        }

        const mirroredHero = (this.state.heroes || []).find(h => h.id === hero.id);
        if (mirroredHero && mirroredHero !== hero) {
          mirroredHero.coins = hero.coins;
          mirroredHero.tokens = hero.tokens;
          mirroredHero.level = hero.level;
          mirroredHero.xp = hero.xp;
          mirroredHero.xpNext = hero.xpNext;
          mirroredHero.sparks = hero.sparks;
          mirroredHero.evolutionSparks = hero.evolutionSparks;
          if (hero.petLevelMap) mirroredHero.petLevelMap = { ...hero.petLevelMap };
          if (hero.petXpMap) mirroredHero.petXpMap = { ...hero.petXpMap };
        }
      }

      if (req.taskId) {
        const aliases = this.getTaskAliasGroup(req.taskId);
        const isBrushTask = aliases.includes('morning_brush') || aliases.includes('bedtime_brush');
        (this.state.habitIslands || []).forEach(h => {
          if (aliases.includes(h.id) || (isBrushTask && h.id === 'toothbrush_adventure_battle')) {
            h.completed = false;
            h.pointsApproved = false;
            this.markDomainDirty('habits');
          }
        });
        (this.state.taskForest || []).forEach(t => {
          if (aliases.includes(t.id)) {
            t.completed = false;
            t.pointsApproved = false;
            this.markDomainDirty('tasks');
          }
        });
      }
      this.logAction(
        `Parent rejected Point Approval for '${req.taskTitle || req.title}' (${req.kidName})`,
        `0 Points ⭐ Issued; auto-issued rewards clawed back (${tokensToClawback}🪙, ${xpToClawback} XP, ${sparksToClawback} Sparks)`
      );
    } else if (req.type === 'reward') {
      this.logAction(`Parent declined reward '${req.title}' for ${req.kidName}`, `0 Points Deducted`);
    }

    this.state.pendingApprovals.splice(reqIndex, 1);
    this.markApprovalResolved(req.id);
    Sound.click();
    this.saveState();
  },

  markApprovalResolved(id) {
    if (!id) return;
    const list = Array.isArray(this.state.resolvedApprovals) ? this.state.resolvedApprovals : [];
    this.state.resolvedApprovals = mergeResolvedApprovals(list, [{ id, at: Date.now() }]);
  },

  // Clear all pending parent approval notifications and reset buttons across all tasks & habits
  clearAllPendingApprovals() {
    // 1. Clear state.pendingApprovals
    (this.state.pendingApprovals || []).forEach((p) => this.markApprovalResolved(p?.id));
    this.state.pendingApprovals = [];

    // Mark pending logs as cleared
    const nowIso = new Date().toISOString();
    if (this.state.taskCompletionLogs) {
      this.state.taskCompletionLogs.forEach(l => {
        if (l.status === 'pending') {
          l.status = 'rejected';
          l.rejectedAt = nowIso;
          this.markDomainDirty('task_logs');
        }
      });
    }

    // 2. Reset all habit islands to uncompleted / not pending
    if (this.state.habitIslands && this.state.habitIslands.length > 0) {
      this.state.habitIslands.forEach((h) => {
        h.completed = false;
        h.pointsApproved = false;
      });
      this.markDomainDirty('habits');
    }

    // 3. Reset all task forest chores to uncompleted / not pending
    if (this.state.taskForest && this.state.taskForest.length > 0) {
      this.state.taskForest.forEach((t) => {
        t.completed = false;
        t.pointsApproved = false;
      });
      this.markDomainDirty('tasks');
    }

    this.logAction('Parent Cleared All Pending Approvals', 'All pending approval notifications and button states were reset to ready.');
    this.saveState();
    Sound.click();
    this.notify();
  },

  // Approve all pending requests in queue
  approveAllPendingRequests() {
    if (!this.state.pendingApprovals || this.state.pendingApprovals.length === 0) return;
    const reqs = [...this.state.pendingApprovals];
    reqs.forEach((req) => {
      this.approveParentRequest(req.id);
    });
    this.saveState();
  },

  getHygieneReminderRecord(kidId) {
    if (!this.state.hygieneReminders) this.state.hygieneReminders = {};
    if (!this.state.hygieneReminders[kidId]) {
      this.state.hygieneReminders[kidId] = { flossDate: null, flossAckDate: null, mouthwashDate: null, mouthwashAckDate: null };
    }
    return this.state.hygieneReminders[kidId];
  },

  // The day a parent turned a kid's reminder on (date string), or null. The parent's
  // choice lives in parentSettings.hygieneReminderDates (per-key stamped, so a kid's
  // device saving its acknowledgement can't switch it back). Older data kept it in
  // hygieneReminders[kidId].{type}Date, which is still read when there's no new entry.
  getHygieneReminderDate(kidId, type) {
    const byKid = this.state.parentSettings?.hygieneReminderDates?.[kidId];
    if (byKid && Object.prototype.hasOwnProperty.call(byKid, type)) return byKid[type] || null;
    return this.state.hygieneReminders?.[kidId]?.[`${type}Date`] || null;
  },

  // Turns a kid's floss/mouthwash reminder on (for today) or off.
  setHygieneReminder(kidId, type, enabled) {
    if (!kidId || (type !== 'floss' && type !== 'mouthwash')) return;
    const today = new Date().toDateString();
    const rec = this.getHygieneReminderRecord(kidId);
    rec[`${type}Date`] = enabled ? today : null;
    if (enabled) {
      rec[`${type}AckDate`] = null;
    }
    const all = { ...(this.state.parentSettings?.hygieneReminderDates || {}) };
    all[kidId] = { ...(all[kidId] || {}), [type]: enabled ? today : null };
    this.updateParentSettings({ hygieneReminderDates: all });
  },

  isHygieneReminderActive(kidId, type) {
    return this.getHygieneReminderDate(kidId, type) === new Date().toDateString();
  },

  hasAcknowledgedHygieneReminderToday(kidId, type) {
    const rec = this.state.hygieneReminders?.[kidId];
    if (!rec) return false;
    return rec[`${type}AckDate`] === new Date().toDateString();
  },

  // Checks if the toothbrush battle is considered an evening / nighttime battle:
  // After 5:00 PM (17:00), before 5:00 AM, or during bedtime routines.
  isNighttimeToothbrushBattle() {
    const hour = new Date().getHours();
    return hour >= 17 || hour < 5 || this.state.activeView === 'bedtime_story' || this.state.previousView === 'bedtime_story' || this.state.selectedBossId === 'sugar_boss';
  },

  // Directly acknowledge a hygiene reminder (floss or mouthwash) for a kid.
  acknowledgeHygieneReminder(kidId, type) {
    if (!kidId || !type) return;
    const rec = this.getHygieneReminderRecord(kidId);
    rec[`${type}AckDate`] = new Date().toDateString();
    this.saveState();
  },

  // True when the parent flagged this reminder for today AND the kid hasn't
  // already seen it yet today (so a battle retry doesn't re-nag them).
  shouldShowHygieneReminder(kidId, type) {
    return this.isHygieneReminderActive(kidId, type) && !this.hasAcknowledgedHygieneReminderToday(kidId, type);
  },

  // Puts the full-screen Floss/Mouthwash reminder prompt on screen for the
  // active kid. `payload` is plain serializable data consumed once the kid
  // acknowledges it -- e.g. { navTo } to continue into the AR battle for a
  // floss reminder, or the just-finished battle's reward args for mouthwash.
  openHygieneReminder(type, payload = null) {
    const kidId = this.state.selectedHero?.id;
    if (!kidId) return;
    this.state.activeHygieneReminder = { type, kidId, payload };
    this.notify();
  },

  closeHygieneReminder() {
    this.state.activeHygieneReminder = null;
    this.notify();
  },

  // Called when the kid taps "Got it!" on the reminder prompt: records
  // today's acknowledgement so it won't reappear, then resumes whatever the
  // reminder was blocking (entering the battle, or crediting the victory).
  acknowledgeActiveHygieneReminder() {
    const active = this.state.activeHygieneReminder;
    if (!active) return;
    const rec = this.getHygieneReminderRecord(active.kidId);
    rec[`${active.type}AckDate`] = new Date().toDateString();
    this.state.activeHygieneReminder = null;
    this.saveState();

    if (active.type === 'floss' && active.payload?.navTo) {
      this.navigate(active.payload.navTo);
    } else if (active.type === 'mouthwash' && active.payload) {
      const { bossId, durationSec, avgCadence } = active.payload;
      this.completeToothbrushBattle(bossId, durationSec, avgCadence);
    }
    this.notify();
  },

  // ---- Meal planner (shared/mealPlan.js) ----
  getMealPlan() {
    this.state.mealPlan = normalizeMealPlan(this.state.mealPlan);
    return this.state.mealPlan;
  },

  /** Add or change a planned meal; returns the saved entry. Throws with a readable message. */
  saveMealEntry(input) {
    const { plan, entry } = upsertMealEntry(this.state.mealPlan, { source: 'app', ...input });
    this.state.mealPlan = plan;
    this.saveState();
    return entry;
  },

  deleteMealEntry(id) {
    const { plan, removed } = removeMealEntry(this.state.mealPlan, id);
    this.state.mealPlan = plan;
    if (removed) this.saveState();
    return removed;
  },

  updateMealSettings(patch = {}) {
    const { plan, settings } = updateMealSettings(this.state.mealPlan, patch);
    this.state.mealPlan = plan;
    this.saveState();
    return settings;
  },

  getTaskLockState(heroId, lockKey) {
    const hid = heroId || this.state.selectedHero?.id || this.state.heroes?.[0]?.id;
    if (isLegacyLedger()) {
      const pending = (this.state.pendingApprovals || []).some(
        (r) => r && r.status === 'pending' && r.kidId === hid && (r.taskId === lockKey || r.habitId === lockKey)
      );
      return { pending, needsRedo: false };
    }
    return {
      pending: walletService.hasPendingLock(hid, lockKey),
      needsRedo: walletService.needsRedo(hid, lockKey)
    };
  }
};
