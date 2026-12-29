/** The calendar called "Family", and a second address for one: whose events are everyone's, once each, and no secrets in logs. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCalendarService } from '../server/calendarService.js';

const NOW = Date.parse('2026-12-25T18:00:00Z');
const OWN = 'https://calendar.example/ical/own-SECRET1/basic.ics';
const FAMILY = 'https://calendar.example/ical/family-SECRET2/basic.ics';
const CODE = 'TESTFAM1';
const heroes = [{ id: 'hero_1', name: 'Juniper' }, { id: 'hero_2', name: 'Otis' }];

const event = (uid, title, day = '20261226', more = '') => `BEGIN:VEVENT\r\nUID:${uid}\r\nSUMMARY:${title}\r\nDTSTART;TZID=America/New_York:${day}T163000\r\n${more}END:VEVENT\r\n`;
const feed = (name, ...events) => `BEGIN:VCALENDAR\r\n${name ? `X-WR-CALNAME:${name}\r\n` : ''}${events.join('')}END:VCALENDAR\r\n`;
const DINNER = event('d', "Dinner at Grandma's");
const SWIM = event('s', 'Juniper swim lesson');
const TAX = event('t', 'Tax appointment');

const logged = [];
for (const out of [process.stdout, process.stderr]) {
  const write = out.write.bind(out);
  out.write = (text, ...rest) => { logged.push(String(text)); return write(text, ...rest); };
}

/** `feeds`: address -> text, or an Error. Answers as the Pi does for a device at home. */
async function ask(feeds, env = { GOOGLE_CALENDAR_ICS_URL: OWN, GOOGLE_FAMILY_CALENDAR_ICS_URL: FAMILY }) {
  const service = createCalendarService({
    env: { ...env, HOUSEHOLD_CODES: CODE }, now: () => NOW, weather: null, schoolCalendar: async () => null,
    fetchImpl: async (url) => {
      if (feeds[url] instanceof Error) throw feeds[url];
      return { ok: true, text: async () => feeds[url] };
    }
  });
  const res = { statusCode: 200, setHeader() {}, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await service.handlePlanRequest({ method: 'POST', headers: {}, socket: { remoteAddress: '192.168.1.20' }, body: { householdCode: CODE, heroes } }, res);
  return res;
}
const shown = ({ body }) => Object.fromEntries(body.events.map((e) => [e.title, [e.isFamily, e.heroIds]]));
const one = { GOOGLE_CALENDAR_ICS_URL: OWN };

// One calendar: its name decides.
for (const name of ['Family', ' family ']) {
  assert.deepEqual(shown(await ask({ [OWN]: feed(name, DINNER, SWIM) }, one)), {
    "Dinner at Grandma's": [true, []], 'Juniper swim lesson': [true, ['hero_1']]
  }, 'heroIds stay as they were');
}
for (const name of ['Dana', 'Family budget', '']) {
  assert.deepEqual(shown(await ask({ [OWN]: feed(name, DINNER) }, one)), { "Dinner at Grandma's": [false, []] }, `"${name}" isn't the family's`);
}
const named = await ask({ [OWN]: feed('Dana', event('x', 'X-WR-CALNAME:Family')) }, one);
assert.equal(named.body.events[0].isFamily, false, 'an event cannot name the calendar');

// Both together, whatever the second one is called. What is in both shows once, with the first one's chore.
const alone = await ask({ [OWN]: feed('Dana', TAX, SWIM) }, one);
const both = await ask({ [OWN]: feed('Dana', TAX, SWIM), [FAMILY]: feed('Our home', DINNER, SWIM, event('other-id', 'tax appointment', '20261227')) });
assert.deepEqual(both.body.events.map((e) => [e.title, e.day, e.isFamily]), [
  ['Tax appointment', '2026-12-26', false], ['Juniper swim lesson', '2026-12-26', true],
  ["Dinner at Grandma's", '2026-12-26', true], ['tax appointment', '2026-12-27', true]
]);
assert.deepEqual(both.body.prepTasks, alone.body.prepTasks);
assert.equal(both.body.prepTasks.length, 1);
const copied = await ask({ [OWN]: feed('Dana', SWIM), [FAMILY]: feed('Family', event('copy', 'Juniper Swim Lesson')) });
assert.equal(copied.body.events.length, 1, 'the same event with another ID is still the same');
assert.deepEqual(copied.body.prepTasks, alone.body.prepTasks);
const moved = await ask({
  [OWN]: feed('Dana', event('w', 'Pizza night', '20261226', 'RRULE:FREQ=DAILY;COUNT=2\r\n')),
  [FAMILY]: feed('Family', event('w', 'Pizza night', '20261226', 'RRULE:FREQ=DAILY;COUNT=2\r\n'), event('w', 'Pizza night', '20261229', 'RECURRENCE-ID;TZID=America/New_York:20261227T163000\r\n'))
});
assert.deepEqual(moved.body.events.map((e) => e.day), ['2026-12-26', '2026-12-29'], 'a day that was moved in the family calendar moves');
assert.equal((await ask({ [FAMILY]: feed('', DINNER) }, { GOOGLE_FAMILY_CALENDAR_ICS_URL: FAMILY })).body.events.length, 1, 'only the second');

// One that fails leaves the other, and no list of chores, so devices keep the ones they have.
const down = (url) => new TypeError(`Failed to parse URL from ${url}`);
const noFamily = await ask({ [OWN]: feed('Dana', TAX), [FAMILY]: down(FAMILY) });
const noOwn = await ask({ [OWN]: down(OWN), [FAMILY]: feed('Family', DINNER) });
assert.deepEqual(shown(noFamily), { 'Tax appointment': [false, []] });
assert.deepEqual(shown(noOwn), { "Dinner at Grandma's": [true, []] });
for (const { statusCode, body } of [noFamily, noOwn]) {
  assert.equal(statusCode, 200);
  assert.equal(body.configured, true);
  assert.ok(!('prepTasks' in body));
}
const neither = await ask({ [OWN]: down(OWN), [FAMILY]: down(FAMILY) });
assert.equal(neither.statusCode, 502);

assert.ok(logged.some((line) => line.includes('calendar_feed_error')) && logged.some((line) => line.includes('calendar_read_error')));
const everything = logged.join('\n') + JSON.stringify([both.body, noFamily.body, neither.body]);
assert.doesNotMatch(everything, /SECRET|calendar\.example/, 'no address in a log or an answer');
assert.doesNotMatch(logged.join('\n'), /Tax|Dinner|swim/i, 'no title in a log');

// The Pi's setup script, with stand-ins for the internet and the service.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-calendar-'));
try {
  const stub = (name, body) => fs.writeFileSync(path.join(dir, name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
  stub('curl', 'while [[ $# -gt 0 ]]; do [[ "$1" == "-o" ]] && printf "BEGIN:VCALENDAR\\n" > "$2"; url="$1"; shift; done\n[[ "$url" == *missing* ]] && printf 404 || printf 200');
  stub('systemctl', ':');
  stub('node', ':');
  const file = path.join(dir, 'little-heroes.env');
  fs.writeFileSync(file, 'NTFY_TOPIC=x\n');
  const run = (...typed) => {
    try {
      return execFileSync('bash', ['scripts/pi/set-calendar.sh'], {
        input: typed.map((line) => `${line}\n`).join(''), encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, ENV_FILE: file, APP_DIR: dir }
      });
    } catch (err) {
      return err.status;
    }
  };
  const saved = () => fs.readFileSync(file, 'utf8');
  const outputs = [run(OWN, '')];
  assert.equal(saved(), `NTFY_TOPIC=x\nGOOGLE_CALENDAR_ICS_URL=${OWN}\nGOOGLE_FAMILY_CALENDAR_ICS_URL=\n`);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  outputs.push(run('', FAMILY));
  const complete = `NTFY_TOPIC=x\nGOOGLE_CALENDAR_ICS_URL=${OWN}\nGOOGLE_FAMILY_CALENDAR_ICS_URL=${FAMILY}\n`;
  assert.equal(saved(), complete, 'an empty answer keeps what is there');
  outputs.push(run('', ''));
  assert.equal(saved(), complete);
  assert.equal(run('', 'https://calendar.example/missing.ics'), 1);
  assert.equal(run('hello', ''), 1);
  assert.equal(saved(), complete, 'a wrong address changes nothing');
  outputs.push(run('', 'none'));
  assert.match(saved(), /GOOGLE_FAMILY_CALENDAR_ICS_URL=\n/);
  assert.doesNotMatch(outputs.join('\n'), /SECRET/, 'the script never shows an address');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('✅ Family calendar verified');
