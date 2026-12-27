import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_BEDTIME, bedtimeEndsAt, isBedtimeAt, minutesInTimeZone, minutesOfTime, normalizeBedtime } from "../src/core/bedtime.js";
import { plan } from "../src/core/core.js";

const at = (time) => minutesOfTime(time);

test("bedtime runs overnight from the start minute up to the end minute", () => {
  assert.equal(isBedtimeAt(null, at("20:59")), false);
  assert.equal(isBedtimeAt(null, at("21:00")), true);
  assert.equal(isBedtimeAt(null, at("00:00")), true);
  assert.equal(isBedtimeAt(null, at("06:59")), true);
  assert.equal(isBedtimeAt(null, at("07:00")), false);
  assert.equal(isBedtimeAt({ enabled: false }, at("23:00")), false);
  const nap = { start: "13:00", end: "14:30" };
  assert.deepEqual(["12:59", "13:00", "14:29", "14:30"].map((t) => isBedtimeAt(nap, at(t))), [false, true, true, false]);
});

test("unreadable saved values fall back to the default", () => {
  assert.deepEqual(normalizeBedtime({ start: "9pm", end: "25:00" }), DEFAULT_BEDTIME);
  assert.deepEqual(normalizeBedtime({ start: "07:00", end: "07:00", enabled: false }), { ...DEFAULT_BEDTIME, enabled: false });
  assert.deepEqual(["24:00", "7:00", "", null, 2100].map(minutesOfTime), [null, null, null, null, null]);
});

test("the household's clock follows its time zone and daylight saving", () => {
  assert.equal(minutesInTimeZone(Date.parse("2026-12-26T02:00:00Z"), "America/New_York"), at("21:00"));
  assert.equal(minutesInTimeZone(Date.parse("2026-07-26T02:00:00Z"), "America/New_York"), at("22:00"));
  assert.equal(minutesInTimeZone(Date.parse("2026-12-26T05:00:00Z"), "America/New_York"), 0);
});

test("bedtime ends at the set time, also on nights the clocks change", () => {
  const ends = (iso, bedtime = null) => {
    const ms = bedtimeEndsAt(bedtime, Date.parse(iso), "America/New_York");
    return ms === null ? null : new Date(ms).toISOString();
  };
  assert.equal(ends("2026-12-26T01:59:59Z"), null);
  assert.equal(ends("2026-12-26T02:00:30Z"), "2026-12-26T12:00:00.000Z");
  assert.equal(ends("2026-12-26T11:59:59Z"), "2026-12-26T12:00:00.000Z");
  assert.equal(ends("2026-12-26T12:00:00Z"), null);
  assert.equal(ends("2027-03-14T03:00:00Z"), "2027-03-14T11:00:00.000Z", "clocks go forward");
  assert.equal(ends("2027-11-07T03:00:00Z"), "2027-11-07T12:00:00.000Z", "clocks go back");
  assert.equal(ends("2026-12-26T03:00:00Z", { enabled: false }), null);
});

test("a late chore counts toward the newer day's cap instead of resetting it", () => {
  const wallet = {
    heroId: "h", version: 1, archived: false, heroLevel: 1, pets: {}, needsRedo: {}, held: { GOLD_POINTS: 0 },
    balances: { GOLD_POINTS: 0, HABIT_TOKENS: 0, HERO_XP: 0 },
    activityCounts: { task: { day: "2026-12-25", count: 4 } }
  };
  const run = (w, day) => plan("recordActivity", {
    wallet: w, rule: { tokens: 1, dailyCap: 5 }, activityType: "task", activityId: "dishes",
    cycleId: `c_${day}`, day, now: "2026-12-25T12:00:00.000Z", actor: { uid: "u" }
  });
  const late = run(wallet, "2026-12-24");
  assert.deepEqual(late.walletAfter.activityCounts.task, { day: "2026-12-25", count: 5 });
  assert.match(run(late.walletAfter, "2026-12-25").error, /daily cap/);
  assert.match(run(late.walletAfter, "2026-12-24").error, /daily cap/);
  assert.deepEqual(run(late.walletAfter, "2026-12-26").walletAfter.activityCounts.task, { day: "2026-12-26", count: 1 });
});
