import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { reminderDay } = createRequire(import.meta.url)("../lib/spellingReminder.js");
const at = (iso) => Date.parse(iso);

test("the reminder is due from 6 to 7 PM on Monday, on the family's clock", () => {
  for (const [zone, start] of [
    ["America/New_York", "2026-12-28T23:00:00Z"],
    ["America/New_York", "2026-07-27T22:00:00Z"], // daylight saving
    ["Pacific/Honolulu", "2026-12-29T04:00:00Z"], // Tuesday in UTC
    ["Pacific/Auckland", "2026-12-28T05:00:00Z"],
    ["Pacific/Kiritimati", "2026-12-28T04:00:00Z"], // the first Monday on Earth
    ["Etc/GMT+12", "2026-12-29T06:00:00Z"] // the last one
  ]) {
    const day = reminderDay(zone, at(start));
    assert.match(String(day), /^2026-\d\d-\d\d$/, zone);
    assert.equal(reminderDay(zone, at(start) + 59 * 60_000), day);
    assert.equal(reminderDay(zone, at(start) - 1), null);
    assert.equal(reminderDay(zone, at(start) + 60 * 60_000), null);
    assert.equal(reminderDay(zone, at(start) + 86_400_000), null);
  }
  assert.equal(reminderDay("Pacific/Honolulu", at("2026-12-29T04:00:00Z")), "2026-12-28");
});

test("a zone half an hour off gets it once, on the hourly run", () => {
  const runs = Array.from({ length: 48 }, (_, i) => at("2026-12-28T00:00:00Z") + i * 3_600_000);
  for (const zone of ["Asia/Kolkata", "Asia/Kathmandu", "America/New_York"]) {
    assert.equal(runs.filter((run) => reminderDay(zone, run)).length, 1, zone);
  }
});

test("a missing or unknown time zone counts as New York", () => {
  for (const zone of [undefined, "", "Mars/Base"]) assert.equal(reminderDay(zone, at("2026-12-28T23:00:00Z")), "2026-12-28");
});
