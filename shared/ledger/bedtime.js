/**
 * The household's one bedtime: games lock and alerts wait between start and end.
 * Stored on ledger_config/household as { enabled, start: "21:00", end: "07:00" }
 * in the household's own time zone.
 */

export const DEFAULT_BEDTIME = Object.freeze({ enabled: true, start: "21:00", end: "07:00" });

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Minutes after midnight for "HH:MM", or null when it isn't a time. */
export function minutesOfTime(time) {
  const match = TIME_PATTERN.exec(String(time ?? ""));
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** The saved bedtime, with the default filling in anything missing or unreadable. */
export function normalizeBedtime(raw) {
  const start = minutesOfTime(raw?.start) === null ? DEFAULT_BEDTIME.start : raw.start;
  const end = minutesOfTime(raw?.end) === null ? DEFAULT_BEDTIME.end : raw.end;
  if (start === end) return { ...DEFAULT_BEDTIME, enabled: raw?.enabled !== false };
  return { enabled: raw?.enabled !== false, start, end };
}

/** True from the start minute up to, but not including, the end minute. */
export function isBedtimeAt(bedtime, minutesNow) {
  const { enabled, start, end } = normalizeBedtime(bedtime);
  if (!enabled) return false;
  const from = minutesOfTime(start);
  const to = minutesOfTime(end);
  return from < to
    ? minutesNow >= from && minutesNow < to
    : minutesNow >= from || minutesNow < to;
}

/** Minutes after midnight on the clock in `timeZone`. */
export function minutesInTimeZone(nowMs, timeZone) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(new Date(nowMs));
  const part = (type) => Number(parts.find((p) => p.type === type).value);
  return part("hour") * 60 + part("minute");
}

/** The moment (ms) the bedtime going on at `nowMs` ends, or null when it isn't bedtime. */
export function bedtimeEndsAt(bedtime, nowMs, timeZone) {
  const minutesNow = minutesInTimeZone(nowMs, timeZone);
  if (!isBedtimeAt(bedtime, minutesNow)) return null;
  const end = minutesOfTime(normalizeBedtime(bedtime).end);
  const minuteStart = nowMs - (nowMs % 60000);
  const guess = minuteStart + ((end - minutesNow + 1440) % 1440) * 60000;
  // The clocks may change in between: move back or forward to the end time on that day.
  const off = ((minutesInTimeZone(guess, timeZone) - end + 720 + 1440) % 1440) - 720;
  return guess - off * 60000;
}
