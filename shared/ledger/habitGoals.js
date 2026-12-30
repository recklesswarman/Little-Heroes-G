// Goals for days in a row: which activities count, how many days a kid has, and when a goal is reached.
// The server decides with these rules, and the website shows with them. No I/O here.
//
// A kid's part of a goal keeps the days, not a number, so a chore that arrives late, or is approved
// days later, still lands on the day it was done:
//   { days: ["2026-12-29"], waiting: { requestId: day }, carried: { count, day }, reachedAt, claimedAt }
import { canonicalTaskId } from "./ids.js";

/** The document in ledger_config, where only the server writes. */
export const HABIT_GOALS_DOC = "habit_goals";
export const MAX_GOAL_DAYS = 7;
export const MAX_HABIT_GOALS = 30;
export const ANY_HABIT = "any";

const MAX_KEPT = 60;
const DAY_MS = 86_400_000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const BRUSHES = ["morning_brush", "bedtime_brush"];
const SNACKS = ["eat_healthy_snack", "healthy_snack", "snack"];

/** The Studio used to save the toys chore under a name that no chore has. */
export const goalHabitId = (habitId) => (habitId === "tidy_toys" ? "clean_toys" : String(habitId || "brush_teeth"));

const habitKey = (id) => (SNACKS.includes(id) ? SNACKS[0] : canonicalTaskId(id));

/** @param {string} activityId for a brushing battle, the brush it stands for */
export function countsForGoal(habitId, activityType, activityId) {
  const isBattle = activityType === "toothbrush_battle";
  if (!isBattle && activityType !== "habit" && activityType !== "task") return false;
  const wanted = goalHabitId(habitId);
  if (wanted === ANY_HABIT) return activityType !== "task";
  const done = habitKey(activityId);
  // "Brush teeth" is either brush; brush_teeth_am or _pm is that one.
  return wanted === "brush_teeth" ? BRUSHES.includes(done) : habitKey(wanted) === done;
}

const dayBefore = (day) => new Date(Date.parse(`${day}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
const daysOf = (kid) => (Array.isArray(kid?.days) ? kid.days : []);

/** Days in a row up to `last`. The days in `open` don't count, and don't end the row either. */
function rowUpTo(kid, last, open) {
  const done = new Set(daysOf(kid));
  const carried = kid?.carried;
  let count = 0;
  for (let day = last; ; day = dayBefore(day)) {
    if (done.has(day)) count += 1;
    // The days from before the goal was taken over join on here, and this day is never a missed one.
    if (day === carried?.day) return count + (Number(carried.count) || 0);
    if (!done.has(day) && !open.includes(day)) return count;
  }
}

/** What a kid sees. Today not done yet, and a day that waits for a parent, are not missed days. */
export function daysInARow(kid, targetDays, today) {
  if (kid?.reachedAt) return targetDays;
  const row = rowUpTo(kid, today, [today, ...Object.values(kid?.waiting || {})]);
  return Math.max(0, Math.min(row, targetDays - 1));
}

/** Only days that surely count, so a day that still waits can't close a gap. */
export const isGoalReached = (kid, targetDays) => daysOf(kid).some((day) => rowUpTo(kid, day, []) >= targetDays);

/** A goal is for one kid, or for all of them when it names nobody. */
export const isGoalFor = (goal, heroId) => Boolean(goal) && (!goal.heroId || goal.heroId === heroId);

/**
 * The kid's part after a day was done. With a `requestId` it first waits for a parent.
 * @param {object | null | undefined} kid
 * @param {{ day: string, requestId?: string | null }} done
 * @param {number} targetDays
 * @param {string} nowIso
 */
export function withDay(kid, { day, requestId = null }, targetDays, nowIso) {
  const before = kid || {};
  if (requestId) {
    const waiting = Object.entries({ ...before.waiting, [requestId]: day }).sort((a, b) => (a[1] < b[1] ? -1 : 1));
    return { ...before, days: daysOf(before), waiting: Object.fromEntries(waiting.slice(-MAX_KEPT)) };
  }
  const after = { ...before, days: [...new Set([...daysOf(before), day])].sort().slice(-MAX_KEPT) };
  if (!after.reachedAt && isGoalReached(after, targetDays)) after.reachedAt = nowIso;
  return after;
}

/** The kid's part after a parent's answer, or null when this request isn't one of its days. */
export function withAnswer(kid, requestId, isApproved, targetDays, nowIso) {
  const day = kid?.waiting?.[requestId];
  if (!day) return null;
  const after = { ...kid, waiting: { ...kid.waiting } };
  delete after.waiting[requestId];
  return isApproved ? withDay(after, { day }, targetDays, nowIso) : after;
}

const STUDIO_LISTS = ["parentCustomWeapons", "parentCustomGear", "parentCustomFurniture", "parentCustomToys", "parentCustomFood"];
export const GOAL_ITEM_ID = /^(?!__)[A-Za-z0-9_-]{1,120}$/;

/**
 * The goals from before the server counted (stateSnapshot.pendingBounties), once for each family. Devices can
 * write that list, so carried days alone never reach a goal, and only kids of the family and things a parent
 * made are taken. A kid who had reached a goal for all kids never got the gift, and gets it now.
 */
export function takeOverGoals(household, heroIds, today, nowIso) {
  const snapshot = household?.stateSnapshot || {};
  const made = new Set(STUDIO_LISTS.flatMap((list) => [household?.[list], snapshot[list]])
    .flatMap((items) => (Array.isArray(items) ? items : [])).map((item) => item?.id));
  const goals = {};
  for (const old of Array.isArray(snapshot.pendingBounties) ? snapshot.pendingBounties : []) {
    const item = old?.item;
    const itemId = item?.id;
    const target = old?.targetChildProfile || "all";
    if (typeof itemId !== "string" || !GOAL_ITEM_ID.test(itemId) || !made.has(itemId) || goals[itemId]) continue;
    if (target !== "all" && !heroIds.includes(target)) continue;
    if (Object.keys(goals).length >= MAX_HABIT_GOALS) break;
    const targetDays = Math.min(MAX_GOAL_DAYS, Math.max(1, Math.trunc(Number(old.targetStreakDays)) || 1));
    const kids = {};
    for (const heroId of target === "all" ? heroIds : [target]) {
      if (Array.isArray(old.completedHeroIds) && old.completedHeroIds.includes(heroId)) {
        kids[heroId] = { days: [], reachedAt: nowIso };
        continue;
      }
      const count = Math.min(targetDays - 1, Math.max(0, Math.trunc(Number(old.progressByHero?.[heroId])) || 0));
      if (count === 0) continue;
      // A day that the old count has already is not counted again.
      const isDoneToday = old.lastProgressDate?.[heroId] === today;
      kids[heroId] = { days: isDoneToday ? [today] : [], carried: { count: isDoneToday ? count - 1 : count, day: today } };
    }
    goals[itemId] = {
      itemId,
      kind: old.category === "furniture" ? "hq_furniture" : "studio_item",
      title: String(item.name || item.title || itemId).slice(0, 120),
      habitId: goalHabitId(old.habitId),
      targetDays,
      heroId: target === "all" ? null : target,
      createdAt: DAY.test(String(old.createdAt).slice(0, 10)) ? String(old.createdAt).slice(0, 40) : nowIso,
      takenOver: true,
      ...(old.category === "food" ? { servings: Math.min(100, Math.max(1, Math.trunc(Number(item.quantityPerPurchase)) || 1)) } : {}),
      kids
    };
  }
  return goals;
}
