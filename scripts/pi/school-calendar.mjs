#!/usr/bin/env node
// Yearly school calendar refresh, run on the Pi by little-heroes-school-calendar.timer
// (July 1 and August 1, plus once at install). Reads the district calendar page for the
// coming school year, parses the no-school days with shared/schoolCalendar.js and saves them
// to SCHOOL_CALENDAR_FILE (default ~/apps/little-heroes-school-calendar.json). The server
// (server/schoolCalendarService.js) picks the file up without a restart and hands it to every
// device through the calendar plan. Until the district posts the new year, the bundled year
// in shared/schoolCalendar.js keeps working.
//
// Usage: node scripts/pi/school-calendar.mjs [--year 2027-2028] [--dry-run]
import { writeFileSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { parseDistrictCalendar, districtCalendarUrl, schoolYearFor, isSchoolCalendar } from '../../shared/schoolCalendar.js';
import { schoolCalendarFile } from '../../server/schoolCalendarService.js';
import { dayKey, DEFAULT_TIME_ZONE } from '../../shared/familyInsights.js';

export function yearsToTry(today, yearArg = '') {
  if (/^\d{4}-\d{4}$/.test(yearArg || '')) return [yearArg];
  const current = schoolYearFor(today);
  const start = Number(current.slice(0, 4));
  // From May on, try next year's page first (it is usually posted in the spring).
  const next = `${start + 1}-${start + 2}`;
  return Number(today.slice(5, 7)) >= 5 && Number(today.slice(5, 7)) < 7 ? [next, current] : [current, next];
}

export async function runSchoolCalendar({
  env = process.env,
  dryRun = false,
  yearArg = '',
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  writeFile = writeFileSync,
  rename = renameSync,
  calendarFile = () => schoolCalendarFile(env)
} = {}) {
  const today = dayKey(now(), env.REPORT_TIME_ZONE || DEFAULT_TIME_ZONE);
  const candidates = yearsToTry(today, yearArg);
  const errors = [];
  for (const year of candidates) {
    const url = districtCalendarUrl(year);
    let html;
    try {
      const res = await fetchImpl(url, { headers: { 'User-Agent': 'little-heroes-family-pi', Accept: 'text/html' }, signal: AbortSignal.timeout(20000) });
      if (!res.ok) {
        const msg = `${year}: ${url} returned ${res.status}`;
        console.warn(msg);
        errors.push(msg);
        continue;
      }
      html = await res.text();
    } catch (err) {
      const msg = `${year}: could not reach ${url} (${err.message || err})`;
      console.warn(msg);
      errors.push(msg);
      continue;
    }
    const parsed = parseDistrictCalendar(html);
    const cal = { district: 'Worcester Public Schools', year, source: url, fetchedAt: new Date(now()).toISOString(), ...parsed };
    if (!isSchoolCalendar(cal) || cal.days.length < 5) {
      const msg = `${year}: the page did not have a full calendar yet (first ${cal.firstDay || '?'}, last ${cal.lastDay || '?'}, ${cal.days.length} days off)`;
      console.warn(msg);
      errors.push(msg);
      continue;
    }
    console.log(`${year}: school ${cal.firstDay} to ${cal.lastDay}, ${cal.days.length} no-school days`);
    if (dryRun) {
      console.log(JSON.stringify(cal, null, 2));
      return { ok: true, dryRun: true, year, cal };
    }
    const file = calendarFile();
    writeFile(`${file}.tmp`, JSON.stringify(cal, null, 2));
    rename(`${file}.tmp`, file);
    console.log(`Saved ${file}`);
    return { ok: true, saved: true, year, file, cal };
  }
  console.error(`No valid school calendar found for candidate year(s) ${candidates.join(', ')}; the app keeps using the year it has.`);
  return { ok: false, tried: candidates, errors };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const yearIdx = args.indexOf('--year');
  const yearArg = yearIdx !== -1 ? args[yearIdx + 1] : '';
  runSchoolCalendar({ dryRun, yearArg })
    .then((result) => process.exit(result.ok ? 0 : 1))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
