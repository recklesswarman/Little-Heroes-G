/** Reads the family's record of each day's screen minutes. Only Progress loads this file. */
import { ledgerClient } from './ledgerClient.js';
import { isLegacyLedger } from './walletService.js';
import { ignoreExpectedError } from './telemetryService.js';

const FRESH_MS = 60 * 1000;

async function readFromServer(code) {
  const [fs, { db, isFirebaseAvailable }] = await Promise.all([import('firebase/firestore'), import('../config/firebase.js')]);
  if (!isFirebaseAvailable || !db) throw new Error('No connection to the family account');
  const snap = await fs.getDoc(fs.doc(db, 'households', code, 'ledger_config', 'screenMinutes'));
  return snap.data()?.kids ?? {};
}

let read = readFromServer;
let record = null;
let readAt = -Infinity;

export function setScreenMinutesReaderForTest(reader = null) {
  read = reader || readFromServer;
  record = null;
  readAt = -Infinity;
}

/** The record that has arrived for this household: kids by id, or null. It is a new object after each change. */
export function screenMinutesRecord() {
  return record && record.code === ledgerClient.getActiveHouseholdCode() ? record.kids : null;
}

/** What all devices counted on this day (YYYY-MM-DD), or null when no record was kept yet. */
export function screenMinutesOn(heroId, day, kids = screenMinutesRecord()) {
  const kid = kids && Object.hasOwn(kids, heroId) ? kids[heroId] : null;
  if (!kid?.from || day < kid.from) return null;
  return Object.values(kid.days?.[day] || {}).reduce((sum, minutes) => sum + (Number(minutes) || 0), 0);
}

/** Asks for the record, at most once a minute. screenMinutesRecord() is another object after a change. */
export async function refreshScreenMinutes(now = Date.now()) {
  const code = ledgerClient.getActiveHouseholdCode();
  if (!code || isLegacyLedger() || (record?.code === code && now - readAt < FRESH_MS)) return;
  try {
    const kids = await read(code);
    readAt = now;
    if (record?.code !== code || JSON.stringify(record.kids) !== JSON.stringify(kids)) record = { code, kids };
  } catch (err) {
    ignoreExpectedError('screen minutes record not loaded', err);
  }
}
