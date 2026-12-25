import { store } from '../state/store.js';
import { parentPinProblem } from '../../shared/ledger/parentPin.js';
import { Sound } from '../audio/sfx.js';
import {
  isPlatformPasskeyAvailable,
  authenticateWithPasskey,
  fetchPasskeys,
  getCurrentRpId
} from '../services/passkeyClient.js';
import { ledgerClient } from '../services/ledgerClient.js';
import { isLegacyLedger } from '../services/walletService.js';
import { speakRex } from '../services/voiceService.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { renderIcon, renderIconButton } from '../utils/icon.js';
import { modalDialogAttrs } from '../utils/modalDialogA11y.js';
import { renderTabList, attachTabListKeyboard, alertLiveRegionAttrs } from '../utils/ariaControls.js';
import { renderFormField, setFieldError } from '../utils/formFieldHelpers.js';

let isOpen = false;
let activeAuthTab = 'pin'; // 'fingerprint' | 'pin'
let hasPasskey = false;
let hasEnrolledPasskey = false;
let passkeyStatusMsg = '';
let pinErrorMsg = '';
let isVerifying = false;
// Ledger mode with no PIN saved yet: the PIN tab asks for a new PIN instead.
let needsFirstPin = false;
let lockNotice = '';
let isCheckingStatus = false;
let statusCheckNotice = '';
let openRequestSeq = 0;

const STATUS_CHECK_TIMEOUT_MS = 6000;

function withStatusTimeout(promise, fallbackValue) {
  let timer = null;
  const timeoutPromise = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ timedOut: true, value: fallbackValue }), STATUS_CHECK_TIMEOUT_MS);
    if (typeof timer?.unref === 'function') timer.unref();
  });
  return Promise.race([
    promise.then((value) => ({ timedOut: false, value })),
    timeoutPromise
  ]).finally(() => {
    if (timer !== null) clearTimeout(timer);
  });
}

const LOCK_NOTICES = {
  idle: 'Locked after 10 minutes without use. Enter your PIN to continue.',
  expired: 'Your parent session ended. Enter your PIN to continue.'
};

// The server's answer when this household has no PIN yet (functions-ledger auth.ts).
export function isPinNotConfiguredError(err) {
  const code = String(err?.code || '').replace(/^functions\//, '');
  const msg = String(err?.message || '').toLowerCase();
  return msg.includes('not configured') && (code === '' || code === 'failed-precondition');
}

function isFirstTimePinSetup(settings = {}) {
  if (settings.pinConfigured === true) return false;
  // Ledger mode: the PIN lives on the server and is never kept on this device, so a missing or
  // false local flag says nothing (an upgraded device or a new device in an existing household).
  // Show the normal Enter-PIN form; a server "not configured" answer opens setup (needsFirstPin).
  if (!isLegacyLedger()) return false;
  if (settings.pinConfigured === false) return true;
  // Backward compatibility if pinConfigured wasn't explicitly set yet
  if (isLegacyLedger()) {
    const savedPin = String(settings.pin ?? '').trim();
    if (savedPin === '1234') return true;
  }
  return false;
}

export function resolveParentLockGates(settings = {}, passkeyAvailable = false) {
  const biometricsEnabled = Boolean(settings.biometricsEnabled);
  const allowFingerprint = Boolean(passkeyAvailable) && biometricsEnabled;
  const pinEnabled = settings.pinLockEnabled !== false;
  // Fingerprint passkeys require a synced family account, a secure connection, and an enrolled device; otherwise fall back to PIN to avoid lockout.
  const allowPin = pinEnabled || !allowFingerprint;
  const pinFallbackActive = !allowFingerprint && (!pinEnabled || biometricsEnabled);
  return { allowFingerprint, allowPin, pinFallbackActive };
}

export function renderParentLockModal() {
  if (!isOpen) return '';

  const settings = store.getState().parentSettings || {};
  const firstTimeSetup = isFirstTimePinSetup(settings);
  const showPinSetup = firstTimeSetup || needsFirstPin;
  const passkeyUsable = !isLegacyLedger() && hasPasskey && hasEnrolledPasskey;
  const { allowFingerprint, allowPin, pinFallbackActive } = resolveParentLockGates(settings, passkeyUsable);

  const enabledTabs = [];
  if (allowFingerprint) enabledTabs.push({ id: 'fingerprint', label: 'Fingerprint', icon: 'fingerprint' });
  if (allowPin) enabledTabs.push({ id: 'pin', label: showPinSetup ? 'Set PIN' : 'PIN', icon: 'pin' });

  if (enabledTabs.length > 0 && !enabledTabs.some((t) => t.id === activeAuthTab)) {
    activeAuthTab = enabledTabs[0].id;
  }

  const tabGridClass = enabledTabs.length === 2 ? 'grid-cols-2' : 'grid-cols-1';

  return `
    <div id="parent-modal-backdrop" class="fixed inset-0 bg-background/85 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-fade-in select-none">
      <div ${modalDialogAttrs('parent-lock', 'parent-lock-modal-title')} class="bg-surface-container border-4 border-secondary/50 rounded-3xl p-6 sm:p-7 max-w-md w-full max-h-[90vh] overflow-y-auto my-auto card-shadow-lg flex flex-col gap-5 relative">

        <!-- Header -->
        <div class="flex justify-between items-center border-b-2 border-surface-container-highest pb-3">
          <div class="flex items-center gap-2.5">
            <div class="w-10 h-10 rounded-2xl bg-secondary/20 text-secondary border border-secondary/40 flex items-center justify-center text-xl shadow-xs">
              ${renderIcon('shield_person', { filled: true })}
            </div>
            <div>
              <h2 id="parent-lock-modal-title" class="font-headline text-lg sm:text-xl font-black text-inverse-surface">${showPinSetup && allowPin ? 'Parent Portal Setup' : 'Parent Security Gate'}</h2>
              <p class="text-[11px] text-on-surface-variant font-bold">${showPinSetup && allowPin ? 'Create a parent PIN to protect adult controls' : 'Adult verification required for dashboard'}</p>
            </div>
          </div>
          ${renderIconButton({ icon: 'close', label: 'Close Parent Security Gate', id: 'parent-modal-close', className: 'w-11 h-11 min-w-[44px] min-h-[44px] rounded-2xl flex items-center justify-center text-on-surface-variant hover:text-error text-2xl active:scale-95 transition-transform', title: 'Close Gate' })}
        </div>

        <!-- Two-tab selector: Fingerprint & PIN (hidden while checking status) -->
        ${
          isCheckingStatus
            ? `
          <div class="bg-surface-container-high p-1.5 rounded-2xl border border-surface-container-highest grid grid-cols-2 gap-2" aria-hidden="true">
            <div class="min-h-[44px] rounded-xl bg-surface-container-highest/70 motion-safe:animate-pulse"></div>
            <div class="min-h-[44px] rounded-xl bg-secondary/20 motion-safe:animate-pulse"></div>
          </div>
        `
            : enabledTabs.length > 1
              ? renderTabList({
                  id: 'parent-auth-tab-bar',
                  ariaLabel: 'Parent verification methods',
                  className: `grid ${tabGridClass} gap-2 bg-surface-container-high p-1.5 rounded-2xl border border-surface-container-highest`,
                  items: enabledTabs.map((tab) => ({
                    id: `parent-auth-tab-${tab.id}`,
                    controls: `parent-auth-tabpanel-${tab.id}`,
                    selected: activeAuthTab === tab.id,
                    dataAttrs: { 'data-auth-tab': tab.id },
                    className: `parent-auth-tab-btn min-h-[44px] flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl font-headline text-xs font-black transition-all ${
                      activeAuthTab === tab.id
                        ? 'bg-secondary text-on-secondary shadow-xs'
                        : 'text-on-surface-variant hover:text-secondary'
                    }`,
                    content: `
                ${renderIcon(tab.icon, { className: 'text-base' })}
                <span>${tab.label}</span>
              `
                  }))
                })
              : `
          <div class="flex flex-col gap-2.5">
            <div class="bg-surface-container-high py-2 px-4 rounded-full border border-surface-container-highest text-center">
              <span class="text-[11px] font-black uppercase tracking-wider text-secondary flex items-center justify-center gap-1.5">
                ${renderIcon(enabledTabs[0].icon, { className: 'text-sm' })}
                ${showPinSetup && enabledTabs[0].id === 'pin' ? 'First-Time Setup: Create Parent PIN' : `Active Verification: ${enabledTabs[0].label}`}
              </span>
            </div>
            ${
              pinFallbackActive
                ? `
              <div id="parent-pin-fallback-notice" role="status" class="w-full rounded-xl bg-secondary/10 border border-secondary/30 px-3.5 py-2 flex items-center gap-2.5 text-left">
                ${renderIcon('info', { className: 'text-base text-secondary shrink-0' })}
                <p class="text-[11.5px] font-semibold text-inverse-surface/90 leading-snug">Fingerprint is unavailable on this device. PIN fallback is active.</p>
              </div>
            `
                : ''
            }
          </div>
        `
        }

        <!-- Reserved-height modal body to prevent layout shift from loading to ready -->
        <div class="min-h-[268px] flex flex-col justify-between">
        ${
          isCheckingStatus
            ? `
          <div id="parent-lock-loading-state" role="status" aria-live="polite" aria-busy="true" class="flex-1 flex flex-col justify-between gap-4 py-1 text-center animate-fade-in">
            <div class="flex flex-col items-center gap-2 pt-2" aria-hidden="true">
              <div class="h-5 w-40 rounded-lg bg-surface-container-highest motion-safe:animate-pulse"></div>
              <div class="h-3.5 w-52 rounded-lg bg-surface-container-high motion-safe:animate-pulse"></div>
            </div>

            <div class="flex flex-col gap-3 w-full" aria-hidden="true">
              <div class="h-[58px] w-full rounded-2xl bg-surface-container-high border-2 border-surface-container-highest motion-safe:animate-pulse"></div>
              <div class="h-[48px] w-full rounded-2xl bg-secondary/20 border border-secondary/30 motion-safe:animate-pulse"></div>
            </div>

            <div id="parent-lock-checking-pill" class="w-full rounded-xl bg-surface-container-low border border-surface-container-highest px-3.5 py-2.5 flex flex-col gap-2 text-left">
              <div class="flex items-center gap-2.5">
                <span class="w-2 h-2 rounded-full bg-primary motion-safe:animate-pulse shrink-0" aria-hidden="true"></span>
                <p class="text-xs font-semibold text-on-surface-variant">${
                  settings.biometricsEnabled
                    ? 'Checking Fingerprint availability on this device…'
                    : 'Checking parent security options…'
                }</p>
              </div>
              <div class="w-full h-1 bg-surface-container-lowest rounded-full overflow-hidden" aria-hidden="true">
                <div class="w-1/2 h-full bg-primary/70 rounded-full motion-safe:animate-pulse"></div>
              </div>
            </div>

            <p class="text-[11px] text-on-surface-variant font-medium">Manage PIN and Fingerprint anytime in Safety &amp; Screen Time -&gt; Security &amp; Access.</p>
          </div>
        `
            : ''
        }

        <!-- TAB 1: FINGERPRINT / PASSKEY AUTHENTICATION -->
        ${
          !isCheckingStatus && activeAuthTab === 'fingerprint' && allowFingerprint
            ? `
          <div${enabledTabs.length > 1 ? ' id="parent-auth-tabpanel-fingerprint" role="tabpanel" aria-labelledby="parent-auth-tab-fingerprint"' : ''} class="flex flex-col items-center gap-4 py-2 text-center animate-fade-in">
            <div class="w-20 h-20 rounded-full bg-secondary/15 text-secondary border-3 border-secondary/40 flex items-center justify-center text-4xl shadow-inner animate-pulse-glow">
              ${renderIcon('fingerprint', { className: 'text-5xl' })}
            </div>

            <div>
              <h3 class="font-headline text-base font-black text-inverse-surface">Fingerprint / Passkey Unlock</h3>
              <p class="text-xs text-on-surface-variant mt-1">Verify with Touch ID, Face ID, fingerprint, or Windows Hello.</p>
            </div>

            <button id="parent-biometric-trigger-btn" ${isVerifying ? 'disabled' : ''} class="w-full bg-linear-to-r from-secondary to-primary text-on-secondary font-headline text-sm font-black py-4 px-6 rounded-2xl chunky-btn border-secondary-container shadow-md hover:brightness-110 active:scale-95 flex items-center justify-center gap-2.5 disabled:opacity-60">
              ${renderIcon('fingerprint', { className: 'text-2xl' })}
              <span>${isVerifying ? 'Verifying…' : 'Scan Fingerprint / Face ID'}</span>
            </button>

            ${
              passkeyStatusMsg
                ? `<p ${alertLiveRegionAttrs()} class="text-xs font-bold text-error bg-error/10 border border-error/30 rounded-xl py-2 px-3 w-full">${escapeHtml(passkeyStatusMsg)}</p>`
                : lockNotice
                  ? `<p role="status" class="text-xs text-secondary font-bold bg-secondary/10 border border-secondary/30 rounded-xl py-1.5 px-3 w-full">${escapeHtml(lockNotice)}</p>`
                  : `<p class="text-[11px] text-on-surface-variant font-medium">Manage PIN and Fingerprint anytime in Safety &amp; Screen Time -&gt; Security &amp; Access.</p>`
            }
          </div>
        `
            : ''
        }

        <!-- TAB 2: PIN CODE GATE -->
        ${
          !isCheckingStatus && activeAuthTab === 'pin' && allowPin && showPinSetup
            ? `
          <div${enabledTabs.length > 1 ? ' id="parent-auth-tabpanel-pin" role="tabpanel" aria-labelledby="parent-auth-tab-pin"' : ''} class="flex flex-col items-center gap-4 py-1 text-center animate-fade-in">
            <div>
              <h3 class="font-headline text-base font-black text-inverse-surface">${needsFirstPin ? 'Create a Parent PIN' : 'Set Your Parent PIN'}</h3>
              <p class="text-xs text-on-surface-variant mt-1">${
                needsFirstPin
                  ? "Your family doesn't have a parent PIN yet. Choose 4 to 8 digits to protect chores, rewards, and parent settings across all devices."
                  : 'Choose a 4 to 8 digit PIN to secure parent settings, or continue with the default PIN below.'
              }</p>
            </div>

            <div class="flex flex-col gap-2.5 w-full max-w-xs">
              ${renderFormField({
                id: 'parent-pin-setup-input',
                label: 'New Parent PIN',
                hint: '4 to 8 digits',
                invalid: Boolean(pinErrorMsg),
                errorId: 'parent-pin-setup-error-msg',
                controlHtml: `<input id="parent-pin-setup-input" type="password" inputmode="numeric" pattern="[0-9]*" autocomplete="new-password" maxlength="8" placeholder="••••" class="bg-surface-container-high border-2 ${
                  pinErrorMsg ? 'border-error ring-2 ring-error/50' : 'border-surface-container-highest focus:border-secondary'
                } rounded-2xl px-4 py-3 text-center text-xl font-headline tracking-widest text-inverse-surface w-full transition-all shadow-inner" autofocus />`
              })}

              ${renderFormField({
                id: 'parent-pin-confirm-input',
                label: 'Confirm Parent PIN',
                invalid: Boolean(pinErrorMsg),
                errorId: 'parent-pin-setup-error-msg',
                controlHtml: `<input id="parent-pin-confirm-input" type="password" inputmode="numeric" pattern="[0-9]*" autocomplete="new-password" maxlength="8" placeholder="••••" class="bg-surface-container-high border-2 ${
                  pinErrorMsg ? 'border-error ring-2 ring-error/50' : 'border-surface-container-highest focus:border-secondary'
                } rounded-2xl px-4 py-3 text-center text-xl font-headline tracking-widest text-inverse-surface w-full transition-all shadow-inner" />`
              })}

              <button id="parent-pin-setup-submit" ${isVerifying ? 'disabled' : ''} class="w-full min-h-[44px] bg-secondary text-on-secondary font-headline text-sm font-black py-3.5 rounded-2xl chunky-btn border-secondary-container shadow-md hover:brightness-110 active:scale-95 flex items-center justify-center gap-2 disabled:opacity-60">
                ${renderIcon('lock_open', { className: 'text-lg' })}
                <span>${isVerifying ? 'Saving…' : 'Save PIN & Unlock'}</span>
              </button>

              ${
                !needsFirstPin
                  ? `
              <button id="parent-pin-use-default-btn" type="button" ${isVerifying ? 'disabled' : ''} class="w-full min-h-[44px] bg-surface-container-high hover:bg-surface-bright text-on-surface-variant hover:text-inverse-surface font-headline text-xs font-black py-2.5 px-3 rounded-xl border border-surface-container-highest active:scale-95 transition-all disabled:opacity-60">
                Use default PIN 1234 for now
              </button>
              `
                  : ''
              }
            </div>

            ${
              pinErrorMsg
                ? `<p id="parent-pin-setup-error-msg" role="alert" class="text-xs text-error font-bold bg-error/10 border border-error/30 rounded-xl py-1.5 px-3">${escapeHtml(pinErrorMsg)}</p>`
                : `<p class="text-[11px] text-on-surface-variant font-medium">You can change your PIN anytime in Safety &amp; Screen Time -&gt; Security &amp; Access.</p>`
            }
          </div>
        `
            : !isCheckingStatus && activeAuthTab === 'pin' && allowPin
              ? `
          <div${enabledTabs.length > 1 ? ' id="parent-auth-tabpanel-pin" role="tabpanel" aria-labelledby="parent-auth-tab-pin"' : ''} class="flex flex-col items-center gap-4 py-1 text-center animate-fade-in">
            <div>
              <h3 class="font-headline text-base font-black text-inverse-surface">Enter Parent PIN</h3>
              <p class="text-xs text-on-surface-variant mt-1">Enter your parent security code.</p>
            </div>

            <div class="flex flex-col gap-3 w-full">
              ${renderFormField({
                id: 'parent-pin-input',
                label: 'Parent PIN',
                invalid: Boolean(pinErrorMsg),
                errorId: 'parent-pin-error-msg',
                controlHtml: `<input id="parent-pin-input" type="password" inputmode="numeric" pattern="[0-9]*" autocomplete="off" maxlength="8" placeholder="••••" class="bg-surface-container-high border-2 ${
                  pinErrorMsg ? 'border-error ring-2 ring-error/50' : 'border-secondary/60 focus:border-secondary'
                } rounded-2xl px-4 py-3.5 text-center text-2xl font-headline tracking-widest text-inverse-surface w-full transition-all shadow-inner" autofocus />`
              })}

              <button id="parent-pin-submit" ${isVerifying ? 'disabled' : ''} class="w-full bg-secondary text-on-secondary font-headline text-sm font-black py-3.5 rounded-2xl chunky-btn border-secondary-container shadow-md hover:brightness-110 active:scale-95 flex items-center justify-center gap-2 disabled:opacity-60">
                ${renderIcon('lock_open', { className: 'text-lg' })}
                <span>${isVerifying ? 'Checking…' : 'Verify & Unlock'}</span>
              </button>
            </div>

            ${
              pinErrorMsg
                ? `<p id="parent-pin-error-msg" role="alert" class="text-xs text-error font-bold bg-error/10 border border-error/30 rounded-xl py-2 px-3 w-full">${escapeHtml(pinErrorMsg)}</p>`
                : lockNotice
                  ? `<p role="status" class="text-xs text-secondary font-bold bg-secondary/10 border border-secondary/30 rounded-xl py-1.5 px-3 w-full">${escapeHtml(lockNotice)}</p>`
                  : statusCheckNotice
                    ? `<p id="parent-lock-status-fallback-note" role="status" class="text-xs text-on-surface-variant font-semibold bg-surface-container-low border border-surface-container-highest rounded-xl py-1.5 px-3 w-full">${escapeHtml(statusCheckNotice)}</p>`
                    : ''
            }

            <p class="text-[11px] text-on-surface-variant font-medium">Manage PIN and Fingerprint anytime in Safety &amp; Screen Time -&gt; Security &amp; Access.</p>

            <aside id="parent-pin-recovery-help" class="w-full rounded-xl bg-surface-container-lowest/85 border border-surface-container-highest px-3.5 py-3 text-left">
              ${
                allowFingerprint
                  ? `
                <button id="parent-pin-forgot-fingerprint-btn" type="button" class="w-full min-h-[40px] rounded-xl bg-secondary/15 hover:bg-secondary/25 border border-secondary/35 text-secondary font-headline text-xs font-black px-3 py-2 flex items-center justify-center gap-1.5 active:scale-95 transition-all">
                  ${renderIcon('fingerprint', { className: 'text-base' })}
                  <span>Forgot PIN? Unlock with Fingerprint</span>
                </button>
              `
                  : `
                <div class="flex items-center gap-1.5 text-secondary">
                  ${renderIcon('help', { className: 'text-sm' })}
                  <p class="text-xs font-bold leading-snug">Forgot PIN?</p>
                </div>
                <p class="text-[11px] text-on-surface-variant leading-relaxed mt-1">Need to reset your PIN? Use Fingerprint on a linked parent device or open Security &amp; Access from another signed-in device.</p>
              `
              }
            </aside>
          </div>
        `
              : ''
        }
        </div>

      </div>
    </div>
  `;
}

export function closeParentModal() {
  openRequestSeq++;
  isOpen = false;
  isCheckingStatus = false;
  statusCheckNotice = '';
  pinErrorMsg = '';
  passkeyStatusMsg = '';
  isVerifying = false;
  needsFirstPin = false;
  lockNotice = '';
  if (typeof store.clearPendingParentIntent === 'function') {
    store.clearPendingParentIntent();
  }
  const activeView = store.getState().activeView;
  if ((activeView === 'parent_portal' || activeView === 'parent_studio') && !store.isParentUnlocked()) {
    store.state.activeView = 'dashboard';
    store.saveState();
  }
  store.notify();
}

export function initParentLockModal() {
  window.addEventListener('open-parent-modal', async (ev) => {
    const reqId = ++openRequestSeq;
    if (typeof store.setPendingParentIntent === 'function') {
      store.setPendingParentIntent(ev?.detail || null);
    }
    const settings = store.getState().parentSettings || {};
    const isAuthoritative = !isLegacyLedger();
    const biometricsOn = Boolean(settings.biometricsEnabled);
    const householdCode = String(
      store.getState().household?.syncCode || ledgerClient.getActiveHouseholdCode() || ''
    ).trim().toUpperCase();

    hasPasskey = false;
    hasEnrolledPasskey = false;
    pinErrorMsg = '';
    passkeyStatusMsg = '';
    isVerifying = false;
    needsFirstPin = false;
    statusCheckNotice = '';
    lockNotice = LOCK_NOTICES[store.parentLockReason] || '';
    store.parentLockReason = null;
    let serverPinConfigured = null;
    let statusCheckFailed = false;

    if (isAuthoritative) {
      // Mount immediately with an inline checking state so tapping the header lock button responds on the first frame.
      activeAuthTab = 'pin';
      isOpen = true;
      isCheckingStatus = true;
      store.notify();

      const pinStatusPromise = (async () => {
        try {
          let res;
          try {
            res = await ledgerClient.run('getParentPinStatus', {}, {
              code: householdCode || undefined,
              queueOnNetworkError: false,
              silent: true
            });
          } catch (firstErr) {
            const msg = String(firstErr?.message || '').toLowerCase();
            if (
              householdCode &&
              typeof ledgerClient.joinHouseholdOnStart === 'function' &&
              (msg.includes('not a household member') || msg.includes('household member'))
            ) {
              await ledgerClient.joinHouseholdOnStart(householdCode);
              res = await ledgerClient.run('getParentPinStatus', {}, {
                code: householdCode,
                queueOnNetworkError: false,
                silent: true
              });
            } else {
              throw firstErr;
            }
          }
          return {
            ok: true,
            pinConfigured: typeof res?.pinConfigured === 'boolean' ? res.pinConfigured : null
          };
        } catch {
          return { ok: false, pinConfigured: null };
        }
      })();

      const passkeyPromise = biometricsOn
        ? (async () => {
            try {
              const platformAvail = await isPlatformPasskeyAvailable();
              if (!platformAvail) return { ok: true, platformAvail: false, enrolled: false };
              // Any parent's passkey for this site can unlock here (not only this device user's own).
              const { householdPasskeyCount } = await fetchPasskeys({
                rpId: getCurrentRpId(),
                code: householdCode || undefined
              });
              return { ok: true, platformAvail: true, enrolled: householdPasskeyCount > 0 };
            } catch {
              return { ok: false, platformAvail: false, enrolled: false };
            }
          })()
        : Promise.resolve({ ok: true, platformAvail: false, enrolled: false });

      const [pinStatusResult, passkeyResult] = await Promise.all([
        withStatusTimeout(pinStatusPromise, { ok: false, pinConfigured: null }),
        withStatusTimeout(passkeyPromise, { ok: false, platformAvail: false, enrolled: false })
      ]);
      if (reqId !== openRequestSeq || !isOpen) return;

      const pinStatus = pinStatusResult.value;
      const passkeyStatus = passkeyResult.value;
      serverPinConfigured = pinStatus.pinConfigured;
      hasPasskey = passkeyStatus.platformAvail;
      hasEnrolledPasskey = passkeyStatus.enrolled;
      statusCheckFailed =
        pinStatusResult.timedOut ||
        passkeyResult.timedOut ||
        !pinStatus.ok ||
        !passkeyStatus.ok;

      if (
        serverPinConfigured === true &&
        settings.pinConfigured !== true &&
        typeof store.updateParentSettings === 'function'
      ) {
        store.updateParentSettings({ pinConfigured: true });
      }
    }

    if (reqId !== openRequestSeq) return;

    const latestSettings = store.getState().parentSettings || settings;
    const { allowFingerprint, allowPin } = resolveParentLockGates(
      latestSettings,
      isAuthoritative && hasPasskey && hasEnrolledPasskey
    );
    const firstTimeSetup = isFirstTimePinSetup(latestSettings);
    needsFirstPin = isAuthoritative && serverPinConfigured === false;
    const showPinSetup = firstTimeSetup || needsFirstPin;

    activeAuthTab = showPinSetup && allowPin ? 'pin' : (allowFingerprint ? 'fingerprint' : 'pin');
    isOpen = true;
    isCheckingStatus = false;
    statusCheckNotice = statusCheckFailed && !showPinSetup
      ? 'Could not reach cloud security check. You can still unlock with your Parent PIN.'
      : '';
    // Neutral wording: it's usually the grown-up opening this, not a kid.
    if (showPinSetup && allowPin) {
      speakRex('Parent Portal Setup. Create a parent PIN to protect adult controls.');
    } else {
      speakRex(lockNotice ? 'The Parent Panel locked itself. Enter the parent PIN to keep going.' : 'Parent Panel. Enter the parent PIN to continue.');
    }
    store.notify();
  });

  window.addEventListener('close-parent-lock', () => {
    closeParentModal();
  });
}

export function attachParentLockListeners() {
  if (!isOpen) return;

  const closeBtn = document.getElementById('parent-modal-close');
  if (closeBtn) {
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      Sound.click();
      closeParentModal();
    });
  }

  const backdrop = document.getElementById('parent-modal-backdrop');
  if (backdrop) {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        Sound.click();
        closeParentModal();
      }
    });
  }

  const selectAuthTab = (tab) => {
    if (tab) {
      activeAuthTab = tab;
      pinErrorMsg = '';
      passkeyStatusMsg = '';
      Sound.click();
      store.notify();
    }
  };

  document.querySelectorAll('.parent-auth-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectAuthTab(btn.getAttribute('data-auth-tab'));
    });
  });

  attachTabListKeyboard('parent-auth-tab-bar', (tabEl) => {
    selectAuthTab(tabEl.getAttribute('data-auth-tab'));
  });

  const forgotFingerprintBtn = document.getElementById('parent-pin-forgot-fingerprint-btn');
  if (forgotFingerprintBtn) {
    forgotFingerprintBtn.addEventListener('click', () => {
      activeAuthTab = 'fingerprint';
      pinErrorMsg = '';
      passkeyStatusMsg = '';
      Sound.click();
      store.notify();
    });
  }

  // FINGERPRINT / PASSKEY AUTH TRIGGER
  const bioTriggerBtn = document.getElementById('parent-biometric-trigger-btn');
  if (bioTriggerBtn) {
    bioTriggerBtn.addEventListener('click', async () => {
      if (isVerifying) return;
      Sound.click();
      isVerifying = true;
      passkeyStatusMsg = '';
      store.notify();
      try {
        const householdCode = String(
          store.getState().household?.syncCode || ledgerClient.getActiveHouseholdCode() || ''
        ).trim().toUpperCase();
        const result = await authenticateWithPasskey({ code: householdCode || undefined });
        if (result && result.unlocked) {
          Sound.fanfare();
          isOpen = false;
          isVerifying = false;
          store.unlockParentSession(result.expiresAtMs);
        } else {
          throw new Error('Passkey verification did not return an unlocked session.');
        }
      } catch (err) {
        console.warn('Passkey auth error:', err);
        Sound.hit();
        isVerifying = false;
        const { allowPin } = resolveParentLockGates(
          store.getState().parentSettings || {},
          !isLegacyLedger() && hasPasskey && hasEnrolledPasskey
        );
        passkeyStatusMsg = err?.message || (allowPin ? 'Fingerprint scan failed or was cancelled. Try your PIN.' : 'Fingerprint scan failed or was cancelled. Try again.');
        store.notify();
      }
    });
  }

  // PIN SUBMISSION
  const pinInput = document.getElementById('parent-pin-input');
  const pinSubmit = document.getElementById('parent-pin-submit');
  if (pinSubmit && pinInput) {
    const handlePinCheck = async () => {
      if (isVerifying) return;
      const val = pinInput.value.trim();
      if (!val) {
        Sound.hit();
        pinErrorMsg = 'Please enter your PIN.';
        store.notify();
        return;
      }

      if (isLegacyLedger()) {
        if (store.verifyParentPin(val)) {
          Sound.fanfare();
          isOpen = false;
          pinErrorMsg = '';
          store.unlockParentSession();
        } else {
          Sound.hit();
          pinErrorMsg = 'Incorrect PIN. Try again.';
          store.notify();
        }
        return;
      }

      isVerifying = true;
      pinErrorMsg = '';
      store.notify();
      const householdCode = String(
        store.getState().household?.syncCode || ledgerClient.getActiveHouseholdCode() || ''
      ).trim().toUpperCase();
      try {
        let res;
        try {
          res = await ledgerClient.run('verifyParentPin', { pin: val }, { code: householdCode, queueOnNetworkError: false });
        } catch (firstErr) {
          const msg = String(firstErr?.message || '').toLowerCase();
          if (householdCode && (msg.includes('not a household member') || msg.includes('household member'))) {
            // Ensure this device's membership doc is registered on the server, then retry once
            await ledgerClient.joinHouseholdOnStart(householdCode);
            res = await ledgerClient.run('verifyParentPin', { pin: val }, { code: householdCode, queueOnNetworkError: false });
          } else {
            throw firstErr;
          }
        }
        if (res && res.unlocked) {
          Sound.fanfare();
          isOpen = false;
          isVerifying = false;
          store.unlockParentSession(res.expiresAtMs);
        } else {
          throw new Error('Incorrect PIN.');
        }
      } catch (err) {
        isVerifying = false;
        if (isPinNotConfiguredError(err)) {
          // No PIN on the server yet: offer to create one instead of a dead end.
          needsFirstPin = true;
          pinErrorMsg = '';
          lockNotice = '';
          store.notify();
          return;
        }
        Sound.hit();
        pinErrorMsg = err?.message || 'Incorrect PIN. Try again.';
        store.notify();
      }
    };

    pinSubmit.addEventListener('click', handlePinCheck);
    pinInput.addEventListener('input', () => {
      if (pinErrorMsg || pinInput.getAttribute?.('aria-invalid') === 'true') {
        pinErrorMsg = '';
        pinInput.classList?.remove?.('ring-2', 'ring-error/50');
        setFieldError(pinInput, document.getElementById('parent-pin-error-msg'), '');
      }
    });
    pinInput.addEventListener('keyup', (e) => {
      if (e.key === 'Enter') handlePinCheck();
    });
  }

  // FIRST-TIME PIN SETUP SUBMISSION (legacy or ledger mode, including when server has no PIN yet)
  const setupPinInput = document.getElementById('parent-pin-setup-input');
  const setupConfirmInput = document.getElementById('parent-pin-confirm-input');
  const setupSubmitBtn = document.getElementById('parent-pin-setup-submit');
  if (setupSubmitBtn && setupPinInput && setupConfirmInput) {
    const handleSetupPin = async () => {
      if (isVerifying) return;
      const newPin = String(setupPinInput.value || '').trim();
      const confirmPin = String(setupConfirmInput.value || '').trim();
      const problem = parentPinProblem(newPin);
      if (problem) {
        Sound.hit();
        pinErrorMsg = problem;
        store.notify();
        return;
      }
      if (newPin !== confirmPin) {
        Sound.hit();
        pinErrorMsg = 'PINs do not match. Please enter the same PIN twice.';
        store.notify();
        return;
      }

      if (isLegacyLedger()) {
        const res = await store.setParentPin(newPin);
        if (res && res.success) {
          Sound.fanfare();
          isOpen = false;
          pinErrorMsg = '';
          needsFirstPin = false;
          store.unlockParentSession();
        } else {
          Sound.hit();
          pinErrorMsg = res?.error || 'Could not save PIN. Try again.';
          store.notify();
        }
        return;
      }

      isVerifying = true;
      pinErrorMsg = '';
      store.notify();
      const householdCode = String(
        store.getState().household?.syncCode || ledgerClient.getActiveHouseholdCode() || ''
      ).trim().toUpperCase();
      try {
        let expiresAtMs = null;
        if (needsFirstPin) {
          // Server has no PIN yet: any family device can set the first PIN directly.
          await ledgerClient.run('setParentPin', { newPin }, { code: householdCode, queueOnNetworkError: false });
          const verifyNew = await ledgerClient.run('verifyParentPin', { pin: newPin }, { code: householdCode, queueOnNetworkError: false });
          if (!verifyNew || !verifyNew.unlocked) throw new Error('PIN saved. Enter it again to unlock.');
          expiresAtMs = verifyNew.expiresAtMs || null;
        } else {
          let noServerPinYet = false;
          let verifyRes;
          try {
            verifyRes = await ledgerClient.run('verifyParentPin', { pin: '1234' }, { code: householdCode, queueOnNetworkError: false });
          } catch (firstErr) {
            const msg = String(firstErr?.message || '').toLowerCase();
            if (isPinNotConfiguredError(firstErr)) {
              noServerPinYet = true;
            } else if (householdCode && (msg.includes('not a household member') || msg.includes('household member'))) {
              await ledgerClient.joinHouseholdOnStart(householdCode);
              try {
                verifyRes = await ledgerClient.run('verifyParentPin', { pin: '1234' }, { code: householdCode, queueOnNetworkError: false });
              } catch (retryErr) {
                if (isPinNotConfiguredError(retryErr)) {
                  noServerPinYet = true;
                } else {
                  throw retryErr;
                }
              }
            } else {
              throw firstErr;
            }
          }
          await ledgerClient.run('setParentPin', { newPin }, { code: householdCode, queueOnNetworkError: false });
          if (noServerPinYet) {
            const verifyNew = await ledgerClient.run('verifyParentPin', { pin: newPin }, { code: householdCode, queueOnNetworkError: false });
            if (!verifyNew || !verifyNew.unlocked) throw new Error('PIN saved. Enter it again to unlock.');
            expiresAtMs = verifyNew.expiresAtMs || null;
          } else {
            expiresAtMs = verifyRes?.expiresAtMs || null;
          }
        }
        store.updateParentSettings({ pinLockEnabled: true, pinConfigured: true });
        Sound.fanfare();
        isOpen = false;
        isVerifying = false;
        needsFirstPin = false;
        store.unlockParentSession(expiresAtMs);
      } catch (err) {
        Sound.hit();
        isVerifying = false;
        pinErrorMsg = err?.message || 'Could not save PIN. Try again.';
        store.notify();
      }
    };

    setupSubmitBtn.addEventListener('click', handleSetupPin);
    const clearSetupPinError = () => {
      if (pinErrorMsg || setupPinInput.getAttribute?.('aria-invalid') === 'true' || setupConfirmInput.getAttribute?.('aria-invalid') === 'true') {
        pinErrorMsg = '';
        const errEl = document.getElementById('parent-pin-setup-error-msg');
        setupPinInput.classList?.remove?.('ring-2', 'ring-error/50');
        setupConfirmInput.classList?.remove?.('ring-2', 'ring-error/50');
        setFieldError(setupPinInput, errEl, '');
        setFieldError(setupConfirmInput, errEl, '');
      }
    };
    setupPinInput.addEventListener('input', clearSetupPinError);
    setupConfirmInput.addEventListener('input', clearSetupPinError);
    setupPinInput.addEventListener('keyup', (e) => {
      if (e.key === 'Enter') setupConfirmInput.focus();
    });
    setupConfirmInput.addEventListener('keyup', (e) => {
      if (e.key === 'Enter') handleSetupPin();
    });
  }

  // FIRST-TIME FALLBACK: CONTINUE WITH DEFAULT PIN 1234
  const useDefaultBtn = document.getElementById('parent-pin-use-default-btn');
  if (useDefaultBtn) {
    useDefaultBtn.addEventListener('click', async () => {
      if (isVerifying) return;
      if (isLegacyLedger()) {
        if (store.verifyParentPin('1234')) {
          Sound.fanfare();
          isOpen = false;
          pinErrorMsg = '';
          store.unlockParentSession();
        } else {
          Sound.hit();
          pinErrorMsg = 'Default PIN is no longer active. Please enter your custom PIN.';
          store.notify();
        }
        return;
      }

      isVerifying = true;
      pinErrorMsg = '';
      store.notify();
      const householdCode = String(
        store.getState().household?.syncCode || ledgerClient.getActiveHouseholdCode() || ''
      ).trim().toUpperCase();
      try {
        let res;
        try {
          res = await ledgerClient.run('verifyParentPin', { pin: '1234' }, { code: householdCode, queueOnNetworkError: false });
        } catch (firstErr) {
          const msg = String(firstErr?.message || '').toLowerCase();
          if (householdCode && (msg.includes('not a household member') || msg.includes('household member'))) {
            await ledgerClient.joinHouseholdOnStart(householdCode);
            res = await ledgerClient.run('verifyParentPin', { pin: '1234' }, { code: householdCode, queueOnNetworkError: false });
          } else {
            throw firstErr;
          }
        }
        if (res && res.unlocked) {
          Sound.fanfare();
          isOpen = false;
          isVerifying = false;
          store.unlockParentSession(res.expiresAtMs);
        } else {
          throw new Error('Could not unlock with default PIN.');
        }
      } catch (err) {
        isVerifying = false;
        if (isPinNotConfiguredError(err)) {
          needsFirstPin = true;
          pinErrorMsg = '';
          lockNotice = '';
          store.notify();
          return;
        }
        Sound.hit();
        pinErrorMsg = err?.message || 'Could not unlock with default PIN.';
        store.notify();
      }
    });
  }
}
