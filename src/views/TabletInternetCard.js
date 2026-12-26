// Parent Portal > Screen Time: the kids' tablet internet, through the family Pi's Pi-hole
// (server/netGuardService.js). Status and on/off buttons for each tablet, YouTube Restricted Mode
// and SafeSearch settings, and adding a tablet from the devices Pi-hole has seen.
// Bedtime off time = the kid's Bedtime Curfew (the setting below this card); morning time is per tablet.
import { store } from '../state/store.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { renderFormField } from '../utils/formFieldHelpers.js';
import { netGuardRequest } from '../services/netGuardClient.js';
import { formatTime, REASON_TEXT, MAX_TABLETS, DEFAULT_MORNING } from '../../shared/netGuard.js';
import { renderIcon } from '../utils/icon.js';
import { renderAsyncErrorBanner, createRetryableCache } from '../utils/parentPortalAsyncHelpers.js';
import { isControlBusy } from '../utils/asyncControlA11y.js';
import { announceStatus } from '../utils/liveAnnouncer.js';
import { attachTwoTapConfirm, ARMED_DELETE_PILL_CLASS } from '../utils/twoTapConfirm.js';
import { formatHomeHubError } from '../utils/userFacingCopy.js';
import { bindDirtyFormFields, clearParentPortalFormDirty } from '../utils/parentPortalDirtyState.js';

const STALE_MS = 30 * 1000;
const statusCache = createRetryableCache({ staleMs: STALE_MS, retryMs: STALE_MS });
let view = { loading: false, loadedAt: 0, data: null, busy: '', message: '', error: false, confirmRemoveAll: false };
let addDraft = { device: '', heroId: '', name: '', client: '' };
let addFormDraftVersion = 0;
let settingsDraftVersion = 0;

function resetAddTabletDraft() {
  addDraft = { device: '', heroId: '', name: '', client: '' };
  addFormDraftVersion += 1;
}

export function clearTabletInternetDrafts() {
  resetAddTabletDraft();
  settingsDraftVersion += 1;
  clearParentPortalFormDirty('tablet-internet');
}

function heroes() {
  return store.getState?.().heroes || [];
}

function curfewFor(heroId) {
  const hero = heroes().find((h) => h.id === heroId);
  return hero && typeof hero.bedtimeCurfew === 'string' ? hero.bedtimeCurfew : '';
}

function clockText(ms) {
  if (!ms) return '';
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function seenText(lastQuery, nowMs) {
  if (!lastQuery) return '<span class="text-amber-400">Not connected to the Family Internet Filter yet. See "Set up a tablet" below.</span>';
  const mins = Math.max(0, Math.round((nowMs / 1000 - lastQuery) / 60));
  if (mins > 24 * 60) return '<span class="text-amber-400">Hasn\'t checked in with the Family Internet Filter for over a day.</span>';
  return `Last seen ${mins < 1 ? 'just now' : `${mins} min ago`}`;
}

function statusChip(t) {
  if (t.online) {
    const extra = t.reason === 'extra-time' || t.reason === 'parent-on' ? ` (${REASON_TEXT[t.reason]} until ${clockText(t.until)})` : '';
    return `<span class="text-emerald-400">🟢 Internet on${escapeHtml(extra)}</span>`;
  }
  const icon = t.reason === 'parent-off' ? '⛔' : '🌙';
  return `<span class="text-sky-300">${icon} Internet off: ${escapeHtml(REASON_TEXT[t.reason] || 'bedtime')}, back at ${escapeHtml(clockText(t.until))}</span>`;
}

function tabletRow(t, nowMs) {
  const hero = heroes().find((h) => h.id === t.heroId);
  const busy = view.busy === t.id;
  const btn = (action, icon, label) => `<button data-netguard-action="${action}" data-tablet-id="${escapeHtml(t.id)}" class="bg-surface-container-high text-inverse-surface font-headline text-[11px] font-black px-3 py-2 rounded-xl border border-surface-container-highest flex items-center gap-1 active:scale-95 min-h-[40px] ${busy ? 'opacity-60' : ''}" ${busy ? 'disabled' : ''}>${renderIcon(icon, { className: 'text-sm' })}${label}</button>`;
  return `
    <div class="rounded-2xl bg-surface-container-high/60 border border-surface-container-highest p-3 flex flex-col gap-2">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div class="font-headline font-black text-sm text-inverse-surface">${escapeHtml(t.name)}${hero ? ` <span class="text-on-surface-variant font-bold">· ${escapeHtml(hero.name || '')}</span>` : ''}</div>
          <div class="text-xs font-bold">${statusChip(t)}</div>
          <div class="text-[11px] text-on-surface-variant font-bold">
            Off at ${t.offAt ? escapeHtml(formatTime(t.offAt)) : 'Bedtime Sanctuary only (no curfew set)'} · on at ${escapeHtml(formatTime(t.onAt))} · ${seenText(t.lastQuery, nowMs)}
          </div>
        </div>
        <div class="flex flex-wrap gap-1.5">
          ${t.online ? btn('off', 'wifi_off', 'Turn off now') : btn('on', 'wifi', 'Turn on now')}
          ${btn('extend', 'more_time', '+15 min')}
          ${t.reason === 'parent-on' || t.reason === 'parent-off' || t.reason === 'extra-time' ? btn('auto', 'schedule', 'Back to schedule') : ''}
          <button type="button" data-netguard-remove="${escapeHtml(t.id)}" class="text-red-300 font-headline text-[11px] font-black px-2 py-2 rounded-xl min-h-[44px]" title="Stop managing this tablet">Remove</button>
        </div>
      </div>
      <label class="text-[11px] font-bold text-on-surface-variant flex items-center gap-2">
        Internet back on at
        <input type="time" id="netguard-morning-${escapeHtml(t.id)}" data-keep-draft="netguard-morning-${escapeHtml(t.id)}-${settingsDraftVersion}" data-netguard-morning="${escapeHtml(t.id)}" value="${escapeHtml(t.onAt)}" class="bg-surface-container-lowest border-2 border-surface-container-highest rounded-xl px-2 py-1 text-xs font-bold text-inverse-surface" />
      </label>
    </div>`;
}

function addTabletForm(data) {
  const used = new Set((data.tablets || []).map((t) => t.client));
  const devices = (data.devices || []).filter((d) => !used.has(d.client));
  if ((data.tablets || []).length >= MAX_TABLETS) return '';
  const options = devices.map((d) => {
    const label = [d.name || d.vendor || 'Device', d.ip, d.lastQuery ? `seen ${clockText(d.lastQuery * 1000)}` : ''].filter(Boolean).join(' · ');
    return `<option value="${escapeHtml(d.client)}" ${addDraft.device === d.client ? 'selected' : ''}>${escapeHtml(label)}</option>`;
  }).join('');
  const heroOptions = heroes().map((h) => `<option value="${escapeHtml(h.id)}" ${addDraft.heroId === h.id ? 'selected' : ''}>${escapeHtml(h.name || 'Hero')}</option>`).join('');
  const addDraftKey = `netguard-add-${addFormDraftVersion}`;
  return `
    <div class="rounded-2xl border border-dashed border-surface-container-highest p-3 flex flex-col gap-2">
      <div class="font-headline font-black text-xs text-inverse-surface">Add a kid's tablet</div>
      <div class="grid grid-cols-1 sm:grid-cols-4 gap-2 items-end">
        ${renderFormField({
          id: 'netguard-add-device',
          label: 'Tablet device',
          wrapperClass: 'sm:col-span-2',
          controlHtml: `<select id="netguard-add-device" data-keep-draft="${addDraftKey}" class="w-full bg-surface-container-lowest border-2 border-surface-container-highest rounded-xl px-2 py-2 text-xs font-bold text-inverse-surface">
          ${options || '<option value="">No devices yet. Open the app on the tablet, then refresh.</option>'}
        </select>`
        })}
        ${renderFormField({
          id: 'netguard-add-hero',
          label: 'Child profile',
          controlHtml: `<select id="netguard-add-hero" data-keep-draft="${addDraftKey}" class="w-full bg-surface-container-lowest border-2 border-surface-container-highest rounded-xl px-2 py-2 text-xs font-bold text-inverse-surface">${heroOptions}</select>`
        })}
        ${renderFormField({
          id: 'netguard-add-name',
          label: 'Tablet name',
          controlHtml: `<input id="netguard-add-name" data-keep-draft="${addDraftKey}" maxlength="30" value="${escapeHtml(addDraft.name)}" placeholder="e.g. Kids iPad" class="w-full bg-surface-container-lowest border-2 border-surface-container-highest rounded-xl px-2 py-2 text-xs font-bold text-inverse-surface" />`
        })}
      </div>
      <div class="flex flex-wrap items-end gap-2">
        ${renderFormField({
          id: 'netguard-add-client',
          label: 'Tablet IP or MAC address',
          wrapperClass: 'flex-1 min-w-[180px]',
          controlHtml: `<input id="netguard-add-client" data-keep-draft="${addDraftKey}" maxlength="17" value="${escapeHtml(addDraft.client)}" placeholder="or type its IP / MAC" class="w-full bg-surface-container-lowest border-2 border-surface-container-highest rounded-xl px-2 py-2 text-xs font-bold text-inverse-surface" />`
        })}
        <button id="netguard-add-btn" class="bg-secondary text-on-secondary font-headline text-xs font-black px-4 py-2.5 rounded-xl chunky-btn-sm active:scale-95">Add tablet</button>
        <button id="netguard-refresh-btn" class="text-on-surface-variant font-headline text-xs font-black px-3 py-2.5 rounded-xl">Refresh devices</button>
      </div>
    </div>`;
}

function settingsForm(s) {
  const settingsDraftKey = `netguard-settings-${settingsDraftVersion}`;
  return `
    <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 items-center">
      <label class="text-xs font-black text-inverse-surface flex flex-col gap-1">YouTube Restricted Mode
        <select id="netguard-youtube" data-keep-draft="${settingsDraftKey}" class="bg-surface-container-lowest border-2 border-surface-container-highest rounded-xl px-2 py-2 text-xs font-bold text-inverse-surface">
          <option value="strict" ${s.youtube === 'strict' ? 'selected' : ''}>Strict (hides the most)</option>
          <option value="moderate" ${s.youtube === 'moderate' ? 'selected' : ''}>Moderate</option>
          <option value="off" ${s.youtube === 'off' ? 'selected' : ''}>Off</option>
        </select>
      </label>
      <label class="text-xs font-black text-inverse-surface flex items-center gap-2"><input type="checkbox" id="netguard-safesearch" data-keep-draft="${settingsDraftKey}" ${s.safeSearch ? 'checked' : ''} class="accent-sky-400" />SafeSearch on Google, Bing, DuckDuckGo</label>
      <label class="text-xs font-black text-inverse-surface flex items-center gap-2"><input type="checkbox" id="netguard-alerts" data-keep-draft="${settingsDraftKey}" ${s.alerts ? 'checked' : ''} class="accent-sky-400" />Phone alert when it goes off / on</label>
    </div>`;
}

export function renderTabletInternetCard() {
  const data = view.data;
  const nowMs = data?.now || Date.now();
  let body;
  if (!data) {
    body = `<p class="text-xs text-on-surface-variant font-bold">${view.loading ? 'Checking your Family Internet Filter...' : ''}</p>`;
  } else if (!data.configured) {
    const formatted = formatHomeHubError(data.error);
    body = renderAsyncErrorBanner({
      id: 'netguard-status-error',
      title: 'Family Internet Filter unavailable',
      message: formatted.message,
      supportDetails: formatted.supportDetails,
      retryButtonId: 'netguard-retry-btn',
      retryLabel: view.loading ? 'Checking...' : 'Retry',
      retryDisabled: view.loading,
      retryFocusKey: 'netguard-retry-btn',
      retryFocusFallback: '#tablet-internet-card h3'
    });
  } else {
    const dnsIp = typeof data.dnsServerIp === 'string' ? data.dnsServerIp.trim() : '';
    const dnsStepHtml = dnsIp
      ? `Settings › Wi-Fi › your network › Edit › Advanced › IP settings: <strong>Static</strong>, DNS 1: <strong>${escapeHtml(dnsIp)}</strong>, DNS 2: <strong>${escapeHtml(dnsIp)}</strong>.`
      : `Settings › Wi-Fi › your network › Edit › Advanced › IP settings: <strong>Static</strong>, and set DNS 1 and DNS 2 to your home network's Family Internet Filter address.`;
    body = `
      ${data.error ? `<p class="text-xs text-red-400 font-bold" role="alert">Family Internet Filter problem: ${escapeHtml(data.error)}</p>` : ''}
      ${(data.skipped || []).length ? `<p class="text-xs text-amber-400 font-bold">Couldn't look up the safe address for: ${escapeHtml(data.skipped.join(', '))}. Your home hub will try again.</p>` : ''}
      ${(data.tablets || []).map((t) => tabletRow(t, nowMs)).join('') || '<p class="text-xs text-on-surface-variant font-bold">No tablets yet. Add each kid\'s tablet below.</p>'}
      ${settingsForm(data.settings || {})}
      <div class="flex justify-end"><button id="netguard-save-btn" class="bg-secondary text-on-secondary font-headline text-xs font-black px-5 py-2.5 rounded-xl chunky-btn-sm active:scale-95 ${view.busy ? 'opacity-60' : ''}" ${view.busy ? 'disabled' : ''}>Save tablet settings</button></div>
      ${addTabletForm(data)}
      <details class="text-xs text-on-surface-variant font-bold"${view.confirmRemoveAll ? ' open' : ''}>
        <summary class="cursor-pointer text-inverse-surface">Set up a tablet (once, on each tablet)</summary>
        <ol class="list-decimal ml-5 mt-2 flex flex-col gap-1">
          <li>Settings › Network &amp; internet › Private DNS: <strong>Off</strong>.</li>
          <li>${dnsStepHtml}</li>
          <li>Chrome › Settings › Privacy and security › Use secure DNS: <strong>Off</strong>.</li>
          <li>Open the Little Heroes app on the tablet, tap "Refresh devices" here and add it.</li>
        </ol>
        <p class="mt-2">Apps that are already playing can keep going for a few minutes after the internet goes off. Phone data or another Wi-Fi gets around this, so it only works on home Wi-Fi.</p>
        ${
          view.confirmRemoveAll
            ? `<div id="netguard-remove-all-confirm-panel" class="mt-3 rounded-2xl border border-rose-500/35 bg-rose-500/10 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3" role="alert">
                <div class="text-xs text-rose-200 font-bold">
                  Remove all tablet rules from the Family Internet Filter? Kids' tablets will no longer be filtered or paused at bedtime.
                </div>
                <div class="flex flex-wrap items-center gap-2 shrink-0">
                  <button id="netguard-remove-all-confirm-btn" type="button" class="min-h-[44px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-headline text-xs font-black active:scale-95 cursor-pointer ${view.busy ? 'opacity-60 cursor-not-allowed' : ''}" ${view.busy ? 'disabled' : ''}>Yes, remove all rules</button>
                  <button id="netguard-remove-all-cancel-btn" type="button" class="min-h-[44px] px-4 py-2 rounded-xl bg-surface-container-high hover:bg-surface-bright text-inverse-surface border border-surface-container-highest font-headline text-xs font-black active:scale-95 cursor-pointer">Cancel</button>
                </div>
              </div>`
            : `<button id="netguard-remove-all-btn" type="button" class="mt-2 min-h-[44px] px-3 py-2 rounded-xl border border-red-400/30 hover:bg-red-500/10 text-red-300 font-headline text-[11px] font-black cursor-pointer">Remove all tablet rules from the Family Internet Filter</button>`
        }
      </details>`;
  }
  return `
    <div id="tablet-internet-card" class="bg-surface-container rounded-3xl p-5 border-2 border-sky-500/30 card-shadow flex flex-col gap-3">
      <div>
        <h3 class="font-headline font-black text-base text-inverse-surface flex items-center gap-2">${renderIcon('router', { className: 'text-sky-400' })}Kids' tablet internet</h3>
        <p class="text-xs text-on-surface-variant font-bold">Managed by your Family Internet Filter. YouTube Restricted Mode and SafeSearch stay on all day. Internet turns off when the Bedtime Sanctuary opens in the evening, or at the Bedtime Curfew at the latest. The Little Heroes app keeps working.</p>
      </div>
      ${body}
      ${view.message ? `<p id="netguard-action-message" class="text-xs font-bold ${view.error ? 'text-red-400' : 'text-emerald-400'}" role="${view.error ? 'alert' : 'status'}">${escapeHtml(view.message)}</p>` : ''}
    </div>`;
}

function currentTablets() {
  return (view.data?.tablets || []).map((t) => {
    const morning = document.querySelector(`[data-netguard-morning="${CSS.escape(t.id)}"]`);
    return { id: t.id, name: t.name, heroId: t.heroId, client: t.client, offAt: curfewFor(t.heroId), onAt: morning?.value || t.onAt, bedtime: t.bedtime };
  });
}

function currentSettings() {
  const s = view.data?.settings || {};
  return {
    youtube: document.getElementById('netguard-youtube')?.value || s.youtube,
    safeSearch: document.getElementById('netguard-safesearch')?.checked ?? s.safeSearch,
    alerts: document.getElementById('netguard-alerts')?.checked ?? s.alerts
  };
}

function handleParentAuthExpired(data) {
  if (!data?.authRequired) return false;
  view.error = true;
  view.message = data.error || 'Parent session expired. Please re-enter your PIN.';
  store.lockParentSession?.();
  // lockParentSession() leaves the Parent Portal, which unmounts this card (and view.message);
  // the PIN modal shows this reason instead.
  store.parentLockReason = 'expired';
  if (typeof globalThis.window?.dispatchEvent === 'function' && typeof globalThis.CustomEvent === 'function') {
    globalThis.window.dispatchEvent(new globalThis.CustomEvent('open-parent-modal'));
  }
  return true;
}

async function run(
  action,
  payload,
  { busy = 'all', message = '', slices = ['parent_portal'], clearAddDraftOnSuccess = false, clearSettingsDraftOnSuccess = false } = {}
) {
  view.busy = busy;
  view.message = '';
  view.error = false;
  view.confirmRemoveAll = false;
  store.notify?.(slices);
  let data;
  try {
    data = await netGuardRequest(action, payload);
  } catch (err) {
    data = { ok: false, error: err?.message || 'Could not reach the Family Internet Filter.' };
  } finally {
    view.busy = '';
  }
  if (handleParentAuthExpired(data)) {
    store.notify?.(['parent_portal']);
    return data;
  }
  if (data && (data.configured !== undefined || data.tablets)) {
    const devices = data.devices || view.data?.devices;
    view.data = { ...data, devices };
    if (data.configured !== false && !data.error) {
      const entry = statusCache.recordSuccess('status', view.data);
      view.loadedAt = entry.loadedAt;
    }
  }
  view.error = Boolean(data?.error || data?.ok === false);
  view.message = view.error
    ? (typeof data?.error === 'string' && data.error.trim()
        ? data.error.trim()
        : 'Could not update tablet internet settings. Please try again.')
    : message;
  if (!view.error) {
    if (clearAddDraftOnSuccess) {
      resetAddTabletDraft();
    }
    if (clearSettingsDraftOnSuccess) {
      settingsDraftVersion += 1;
    }
    if (clearAddDraftOnSuccess || clearSettingsDraftOnSuccess || action === 'remove-all') {
      clearParentPortalFormDirty('tablet-internet');
    }
  }
  store.notify?.(slices);
  return data;
}

async function load(force = false) {
  if (view.loading || !statusCache.shouldFetch('status', { force })) return;
  const notifySlices = force ? ['parent_portal'] : ['devices'];
  view.loading = true;
  statusCache.begin('status');
  if (force) {
    announceStatus('Checking your Family Internet Filter...', { politeness: 'polite' });
  }
  store.notify?.(notifySlices);
  let data;
  try {
    data = await netGuardRequest('status', { includeDevices: true });
  } catch (err) {
    const formatted = formatHomeHubError(err);
    data = { configured: false, error: formatted.supportDetails || 'home-hub-unreachable' };
  } finally {
    view.loading = false;
    statusCache.end('status');
  }
  if (handleParentAuthExpired(data)) {
    store.notify?.(['parent_portal']);
    return;
  }
  view.data = data;
  if (data?.configured) {
    const entry = statusCache.recordSuccess('status', data);
    view.loadedAt = entry.loadedAt;
    if (force) {
      announceStatus('Family Internet Filter connected.', { politeness: 'polite' });
    }
  } else {
    const formatted = formatHomeHubError(data?.error);
    statusCache.recordFailure('status', formatted.supportDetails || formatted.message);
    announceStatus(formatted.message, { politeness: 'assertive' });
  }
  store.notify?.(notifySlices);
  // Keep each tablet's bedtime in step with its kid's Bedtime Curfew.
  if (data?.configured && (data.tablets || []).some((t) => t.offAt !== curfewFor(t.heroId))) {
    const tablets = data.tablets.map((t) => ({ ...t, offAt: curfewFor(t.heroId) }));
    await run('save', { settings: data.settings, tablets }, { slices: notifySlices });
  }
}

function newTabletId(heroId) {
  return `${String(heroId || 'tablet').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20) || 'tablet'}-${Date.now().toString(36).slice(-5)}`;
}

export function bindTabletInternetCard() {
  const card = document.getElementById('tablet-internet-card');
  if (!card) return;
  load();
  const addDeviceSelect = document.getElementById('netguard-add-device');
  const addHeroSelect = document.getElementById('netguard-add-hero');
  const addNameInput = document.getElementById('netguard-add-name');
  const addClientInput = document.getElementById('netguard-add-client');
  const youtubeSelect = document.getElementById('netguard-youtube');
  const safeSearchCheck = document.getElementById('netguard-safesearch');
  const alertsCheck = document.getElementById('netguard-alerts');
  const morningInputs = Array.from(card.querySelectorAll('[data-netguard-morning]') || []);
  bindDirtyFormFields('tablet-internet', [
    addDeviceSelect,
    addHeroSelect,
    addNameInput,
    addClientInput,
    youtubeSelect,
    safeSearchCheck,
    alertsCheck,
    ...morningInputs
  ]);
  addDeviceSelect?.addEventListener?.('change', () => {
    addDraft.device = addDeviceSelect.value || '';
  });
  addHeroSelect?.addEventListener?.('change', () => {
    addDraft.heroId = addHeroSelect.value || '';
  });
  addNameInput?.addEventListener?.('input', () => {
    addDraft.name = addNameInput.value || '';
  });
  addClientInput?.addEventListener?.('input', () => {
    addDraft.client = addClientInput.value || '';
  });
  card.querySelectorAll('[data-netguard-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const action = btn.getAttribute('data-netguard-action');
      const tabletId = btn.getAttribute('data-tablet-id');
      const msg = { off: 'Internet turned off.', on: 'Internet turned on until bedtime.', extend: '15 more minutes.', auto: 'Back to the schedule.' }[action] || '';
      run(action, { tabletId }, { busy: tabletId, message: msg });
    });
  });
  card.querySelectorAll('[data-netguard-remove]').forEach((btn) => {
    const id = btn.getAttribute('data-netguard-remove');
    attachTwoTapConfirm(btn, () => {
      run('save', { settings: currentSettings(), tablets: currentTablets().filter((t) => t.id !== id) }, { message: 'Tablet removed.', clearSettingsDraftOnSuccess: true });
    }, {
      armedLabel: 'Confirm remove',
      armedTitle: 'Tap again to remove tablet',
      armedClass: ARMED_DELETE_PILL_CLASS
    });
  });
  document.getElementById('netguard-save-btn')?.addEventListener('click', () => {
    run('save', { settings: currentSettings(), tablets: currentTablets() }, { message: 'Saved. The Family Internet Filter is updated.', clearSettingsDraftOnSuccess: true });
  });
  const retryBtn = document.getElementById('netguard-retry-btn');
  retryBtn?.addEventListener('click', () => {
    if (isControlBusy(retryBtn)) return;
    load(true);
  });
  document.getElementById('netguard-refresh-btn')?.addEventListener('click', () => load(true));
  document.getElementById('netguard-add-btn')?.addEventListener('click', () => {
    addDraft.device = addDeviceSelect?.value ?? addDraft.device;
    addDraft.heroId = addHeroSelect?.value ?? addDraft.heroId;
    addDraft.name = addNameInput?.value ?? addDraft.name;
    addDraft.client = addClientInput?.value ?? addDraft.client;
    const typed = String(addDraft.client || '').trim();
    const client = typed || addDraft.device || '';
    const heroId = addDraft.heroId || '';
    const hero = heroes().find((h) => h.id === heroId);
    const name = String(addDraft.name || '').trim() || `${hero?.name || 'Kid'}'s tablet`;
    if (!client) {
      view.error = true;
      view.message = 'Pick a device or type its IP or MAC address.';
      store.notify?.(['parent_portal']);
      return;
    }
    const tablet = { id: newTabletId(heroId), name, heroId, client, offAt: curfewFor(heroId), onAt: DEFAULT_MORNING, bedtime: true };
    run('save', { settings: currentSettings(), tablets: [...currentTablets(), tablet] }, {
      message: `${name} added. YouTube Restricted Mode and SafeSearch are on for it now.`,
      clearAddDraftOnSuccess: true,
      clearSettingsDraftOnSuccess: true
    });
  });
  document.getElementById('netguard-remove-all-btn')?.addEventListener('click', () => {
    view.confirmRemoveAll = true;
    store.notify?.(['parent_portal']);
  });
  document.getElementById('netguard-remove-all-cancel-btn')?.addEventListener('click', () => {
    view.confirmRemoveAll = false;
    store.notify?.(['parent_portal']);
  });
  document.getElementById('netguard-remove-all-confirm-btn')?.addEventListener('click', () => {
    view.confirmRemoveAll = false;
    run('remove-all', {}, { message: 'All tablet rules were removed from the Family Internet Filter.', clearAddDraftOnSuccess: true, clearSettingsDraftOnSuccess: true });
  });
}

/** Re-read the Pi now (e.g. after a Bedtime Curfew change, which load() then syncs to the Pi). */
export function refreshTabletInternetCard() {
  return load(true);
}

/** Tests only. */
export function _handleParentAuthExpiredForTests(data) {
  return handleParentAuthExpired(data);
}

/** Tests only. */
export function _getTabletInternetViewForTest() {
  return { ...view };
}

/** Tests only. */
export function _resetTabletInternetCard(data = null) {
  statusCache.clearAll();
  let loadedAt = 0;
  if (data?.configured) {
    loadedAt = statusCache.recordSuccess('status', data).loadedAt;
  } else if (data) {
    statusCache.recordFailure('status', data.error || 'Family Internet Filter unavailable');
  }
  view = { loading: false, loadedAt, data, busy: '', message: '', error: false, confirmRemoveAll: false };
  addDraft = { device: '', heroId: '', name: '', client: '' };
  addFormDraftVersion = 0;
  settingsDraftVersion = 0;
  clearParentPortalFormDirty('tablet-internet');
}
