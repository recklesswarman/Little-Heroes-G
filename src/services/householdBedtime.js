/**
 * The household's one bedtime (ledger_config/household on the server, 9 PM to 7 AM until a
 * parent changes it). Keeps store.bedtime current, and remembers it for a start without internet.
 */
import { normalizeBedtime } from '../../shared/ledger/bedtime.js';
import { formatTime } from '../../shared/netGuard.js';
import { isLegacyLedger } from './walletService.js';
import { ignoreExpectedError } from './telemetryService.js';

const CACHE_KEY = 'little_heroes_household_bedtime';

export function applyBedtime(store, raw) {
  const next = normalizeBedtime(raw);
  if (JSON.stringify(next) === JSON.stringify(store.bedtime)) return false;
  store.bedtime = next;
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(next));
  } catch (err) {
    ignoreExpectedError('bedtime cache unavailable', err);
  }
  store.notify?.();
  return true;
}

export function loadCachedBedtime(store) {
  try {
    const saved = localStorage.getItem(CACHE_KEY);
    if (saved) store.bedtime = normalizeBedtime(JSON.parse(saved));
  } catch (err) {
    ignoreExpectedError('bedtime cache unreadable', err);
  }
}

/** Saves the bedtime for every kid. The server checks that a parent is asking. */
export async function saveBedtime(store, ledgerClient, bedtime) {
  // Without the ledger there is no server setting: keep it on this device.
  if (isLegacyLedger()) {
    applyBedtime(store, bedtime);
    return;
  }
  const res = await ledgerClient.run('setBedtime', bedtime, { queueOnNetworkError: false, silent: true });
  applyBedtime(store, res?.bedtime || bedtime);
}

/** "9:00 PM to 7:00 AM", or "Off". */
export function bedtimeText({ enabled, start, end }) {
  return enabled ? `${formatTime(start)} to ${formatTime(end)}` : 'Off';
}
