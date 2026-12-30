/**
 * Counts the minutes each kid plays on this device, by day, and sends them to the family's record
 * (saveScreenMinutes). The limit and the minutes a kid has left are store.consumeScreenTime's.
 *
 * The device keeps its own total of a day and always sends the whole total, so sending twice or
 * days late counts once. The ledger's outbox isn't used, because it gives up after a day.
 */
import { walletFacade } from './ledgerFacade.js';
import { ignoreExpectedError, reportError } from './telemetryService.js';

/** ledgerClient.js looks for this key before it loads this file. */
export const SCREEN_MINUTES_KEY = 'screen_minutes_v1';
const KEEP_DAYS = 35;
const SEND_EVERY_MS = 5 * 60 * 1000;
const MAX_ENTRIES = 100;

let sending = null;
let lastSendAt = -Infinity;
/** Set after the server refused a call, so that it isn't asked again right away. */
let waitUntil = -Infinity;

const loadClient = () => import('./ledgerClient.js').then((mod) => mod.ledgerClient);

/** YYYY-MM-DD where this device is. */
export function localDay(date = new Date()) {
  const two = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** { [household]: { counter, days: { [heroId]: { [day]: { total, sent } } } } } */
function readAll() {
  try {
    const saved = JSON.parse(localStorage.getItem(SCREEN_MINUTES_KEY));
    return saved && typeof saved === 'object' ? saved : {};
  } catch (err) {
    ignoreExpectedError('screen minutes not readable', err);
    return {};
  }
}

function writeAll(all) {
  try {
    localStorage.setItem(SCREEN_MINUTES_KEY, JSON.stringify(all));
  } catch (err) {
    ignoreExpectedError('screen minutes not saved on this device', err);
  }
}

const newCounter = () => globalThis.crypto?.randomUUID?.() || `web_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;

/** Adds a minute to the kid's day, and now and then sends the totals. */
export async function countScreenMinute(heroId, now = new Date()) {
  try {
    const code = (await loadClient()).getActiveHouseholdCode();
    if (!code || !heroId) return;
    const all = readAll();
    const mine = (all[code] ??= { counter: newCounter(), days: {} });
    const oldest = localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - KEEP_DAYS));
    for (const days of Object.values(mine.days)) {
      for (const day of Object.keys(days)) if (day < oldest) delete days[day];
    }
    const entry = ((mine.days[heroId] ??= {})[localDay(now)] ??= { total: 0, sent: 0 });
    entry.total += 1;
    writeAll(all);
    if (now.getTime() - lastSendAt >= SEND_EVERY_MS) await sendScreenMinutes(now);
  } catch (err) {
    ignoreExpectedError('screen minute not counted', err);
  }
}

const unsent = (mine) => Object.entries(mine?.days || {}).flatMap(([heroId, days]) => Object.entries(days)
  .filter(([, { total, sent }]) => total > sent)
  .map(([day, { total }]) => ({ heroId, day, minutes: Math.min(total, 24 * 60) })));

async function sendAll() {
  const client = await loadClient();
  const code = client.getActiveHouseholdCode();
  if (!code || walletFacade.isLegacyLedger()) return;
  for (;;) {
    const mine = readAll()[code];
    const days = unsent(mine).slice(0, MAX_ENTRIES);
    if (!days.length) return;
    await client.run('saveScreenMinutes', { counter: mine.counter, days }, { code, silent: true });
    // Also what the server named in `refused`: it won't take that later either. Read again, because
    // a minute may have been added while this was on its way.
    const all = readAll();
    for (const { heroId, day } of days) {
      const entry = all[code]?.days?.[heroId]?.[day];
      if (entry) entry.sent = Math.max(entry.sent, mine.days[heroId][day].total);
    }
    writeAll(all);
  }
}

/** Sends the totals the server doesn't have yet. What can't be sent stays for the next time. */
export function sendScreenMinutes(now = new Date()) {
  if (sending) return sending;
  if (now.getTime() < waitUntil) return Promise.resolve();
  lastSendAt = now.getTime();
  sending = sendAll().catch((err) => {
    if (globalThis.navigator?.onLine === false || /unavailable|deadline|network/.test(String(err?.code))) {
      ignoreExpectedError('screen minutes wait for a connection', err);
      return;
    }
    waitUntil = now.getTime() + SEND_EVERY_MS;
    reportError(err, { service: 'screenMinutes', op: 'send', severity: 'warning', code: err?.code });
  }).finally(() => { sending = null; });
  return sending;
}

export function _resetScreenMinutesForTest() {
  sending = null;
  lastSendAt = -Infinity;
  waitUntil = -Infinity;
}
