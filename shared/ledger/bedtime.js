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
