/**
 * What the Android fridge widget relies on in POST /api/calendar/plan (HouseholdFridge.kt): a kids' tablet
 * may ask, and the answer tells a kid's own events, everyone's and a parent's own appointments apart.
 */
import assert from 'node:assert/strict';
import { createCalendarService } from '../server/calendarService.js';
import { parseOpenMeteo } from '../shared/weather.js';

const NOW = Date.parse('2026-12-25T18:00:00Z');
const event = (uid, title) => `BEGIN:VEVENT\r\nUID:${uid}\r\nSUMMARY:${title}\r\nDTSTART;TZID=America/New_York:20261226T163000\r\nEND:VEVENT\r\n`;
const ics = `BEGIN:VCALENDAR\r\n${event('1', 'Juniper swim lesson')}${event('2', 'Otis dentist')}${event('3', 'Family game night')}${event('4', 'Tax appointment')}END:VCALENDAR\r\n`;
const schoolCalendar = {
  firstDay: '2026-08-31', lastDay: '2027-06-15',
  days: [{ date: '2026-12-28', label: 'Winter recess' }, { date: '2026-12-29', label: 'Pre-K day off', groups: ['prek_k'] }]
};
const weather = parseOpenMeteo({
  current: { temperature_2m: 38.2, weather_code: 3 },
  daily: { time: ['2026-12-25'], weather_code: [3], temperature_2m_max: [41.4], temperature_2m_min: [28.9], precipitation_probability_max: [10] }
});
const relayToken = 'r'.repeat(32);
const code = 'TESTFAM1';

const pi = createCalendarService({
  env: { GOOGLE_CALENDAR_ICS_URL: 'https://calendar.example/basic.ics', HOUSEHOLD_CODES: code, LOCAL_AI_RELAY_TOKEN: relayToken },
  fetchImpl: async () => ({ ok: true, text: async () => ics }),
  now: () => NOW, weather: { get: async () => weather }, schoolCalendar: async () => schoolCalendar
});

const answerOf = async (handler, headers, body) => {
  const res = { statusCode: 200, setHeader() {}, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await handler({ method: 'POST', url: '/api/calendar/plan', headers: { 'x-forwarded-for': '203.0.113.9', ...headers }, socket: { remoteAddress: '203.0.113.9' }, body }, res);
  return res;
};

// The hosted server, with a tablet that joined with the code: a member, but no parent.
const docs = { [`households/${code}`]: { revokedUids: ['uid_lost'] }, [`households/${code}/members/uid_tablet`]: { role: 'device' }, [`households/${code}/members/uid_lost`]: { role: 'device' } };
const ref = (path) => ({
  collection: (name) => ({ doc: (id) => ref(`${path}/${name}/${id}`) }),
  get: async () => ({ exists: path in docs, data: () => docs[path] })
});
let relayed = 0;
const hosted = createCalendarService({
  env: { PI_RELAY_URL: 'https://pi.example.ts.net/pi-voice', PI_RELAY_TOKEN: relayToken },
  getAdminDbImpl: async () => ({ collection: (name) => ({ doc: (id) => ref(`${name}/${id}`) }) }),
  verifyIdTokenImpl: async (token) => ({ uid: token }),
  fetchImpl: async (url, init) => {
    relayed += 1;
    const res = await answerOf(pi.handleLocalRelayRequest, { authorization: init.headers.Authorization }, JSON.parse(init.body));
    return { ok: res.statusCode === 200, status: res.statusCode, json: async () => res.body };
  }
});

const heroes = [
  { id: 'hero_1', name: 'Juniper', gameDifficulty: 'medium', age: 8, schoolGroup: '' },
  { id: 'hero_2', name: 'Otis', gameDifficulty: 'easy', age: 5, schoolGroup: '' }
];
const ask = (uid) => answerOf(hosted.handlePlanRequest, { authorization: `Bearer ${uid}` }, { householdCode: code, days: 7, heroes });

for (const uid of ['uid_lost', 'uid_stranger']) {
  assert.equal((await ask(uid)).statusCode, 403, `${uid} is refused`);
}
assert.equal(relayed, 0, 'nobody who is refused reaches the Pi');

const { statusCode, body } = await ask('uid_tablet');
assert.equal(statusCode, 200, "a kids' tablet may ask");
assert.equal(body.configured, true);
assert.deepEqual(
  Object.fromEntries(body.events.map((e) => [e.title, [e.day, e.time, e.heroIds, e.school === true]])),
  {
    'Juniper swim lesson': ['2026-12-26', '4:30 PM', ['hero_1'], false],
    'Otis dentist': ['2026-12-26', '4:30 PM', ['hero_2'], false],
    'Family game night': ['2026-12-26', '4:30 PM', ['hero_1', 'hero_2'], false],
    'Tax appointment': ['2026-12-26', '4:30 PM', [], false],
    'No school: Winter recess': ['2026-12-28', '', [], true],
    'No school: Pre-K day off': ['2026-12-29', '', ['hero_2'], true]
  },
  'HouseholdFridge.kt reads an empty heroIds as everyone only on a day without school, or with isFamily'
);
assert.ok(body.events.every((e) => e.school || e.isFamily === false), 'a calendar without the name Family');
assert.equal(body.weather.current.temp, 38);
const [today] = body.weather.days;
assert.deepEqual([today.date, today.label, today.high, today.low, today.rainChance], ['2026-12-25', 'Cloudy', 41, 29, 10]);
console.log('✅ The calendar plan is what the Android fridge widget expects');
