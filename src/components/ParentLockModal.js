import { store } from '../state/store.js';
import { Sound } from '../audio/sfx.js';
import {
  isPlatformPasskeyAvailable,
  authenticateWithPasskey,
  listPasskeys,
  getCurrentRpId
} from '../services/passkeyClient.js';
import { ledgerClient } from '../services/ledgerClient.js';
import { isLegacyLedger } from '../services/walletService.js';
import { speakRex } from '../services/voiceService.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { renderTabList, attachTabListKeyboard } from '../utils/ariaControls.js';
import { renderFormField } from '../utils/formFieldHelpers.js';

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

export function resolveParentLockGates(settings = {}, passkeyAvailable = false) {
  const biometricsEnabled = Boolean(settings.biometricsEnabled);
  const allowFingerprint = Boolean(passkeyAvailable) && biometricsEnabled;
  const pinEnabled = settings.pinLockEnabled !== false;
  // WebAuthn passkeys require authoritative mode, HTTPS, and an enrolled passkey; otherwise fall back to PIN to avoid lockout.
  const allowPin = pinEnabled || !allowFingerprint;
  const pinFallbackActive = !allowFingerprint && (!pinEnabled || biometricsEnabled);
  return { allowFingerprint, allowPin, pinFallbackActive };
}

export function renderParentLockModal() {
  if (!isOpen) return '';

  const settings = store.getState().parentSettings || {};
  const passkeyUsable = !isLegacyLedger() && hasPasskey && hasEnrolledPasskey;
  const { allowFingerprint, allowPin, pinFallbackActive } = resolveParentLockGates(settings, passkeyUsable);

  const enabledTabs = [];
  if (allowFingerprint) enabledTabs.push({ id: 'fingerprint', label: 'Fingerprint', icon: 'fingerprint' });
  if (allowPin) enabledTabs.push({ id: 'pin', label: 'PIN', icon: 'pin' });

  if (enabledTabs.length > 0 && !enabledTabs.some((t) => t.id === activeAuthTab)) {
    activeAuthTab = enabledTabs[0].id;
  }

  const tabGridClass = enabledTabs.length === 2 ? 'grid-cols-2' : 'grid-cols-1';

  return `
    <div id="parent-modal-backdrop" class="fixed inset-0 bg-background/85 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-fade-in select-none">
      <div class="bg-surface-container border-4 border-secondary/50 rounded-3xl p-6 sm:p-7 max-w-md w-full max-h-[90vh] overflow-y-auto my-auto card-shadow-lg flex flex-col gap-5 relative">

        <!-- Header -->
        <div class="flex justify-between items-center border-b-2 border-surface-container-highest pb-3">
          <div class="flex items-center gap-2.5">
            <div class="w-10 h-10 rounded-2xl bg-secondary/20 text-secondary border border-secondary/40 flex items-center justify-center text-xl shadow-xs">
              <span class="material-symbols-outlined" style="font-variation-settings: 'FILL' 1;">shield_person</span>
            </div>
            <div>
              <h2 class="font-headline text-lg sm:text-xl font-black text-inverse-surface">Parent Security Gate</h2>
              <p class="text-[11px] text-on-surface-variant font-bold">Adult verification required for dashboard</p>
            </div>
          </div>
          <button id="parent-modal-close" class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-2xl flex items-center justify-center text-on-surface-variant hover:text-error text-2xl active:scale-95 transition-transform" title="Close Gate">
            <span class="material-symbols-outlined">close</span>
          </button>
        </div>

        <!-- Two-tab selector: Fingerprint & PIN -->
        ${
          enabledTabs.length > 1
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
                <span class="material-symbols-outlined text-base">${tab.icon}</span>
                <span>${tab.label}</span>
              `
                }))
              })
            : `
          <div class="flex flex-col gap-2.5">
            <div class="bg-surface-container-high py-2 px-4 rounded-full border border-surface-container-highest text-center">
              <span class="text-[11px] font-black uppercase tracking-wider text-secondary flex items-center justify-center gap-1.5">
                <span class="material-symbols-outlined text-sm">${enabledTabs[0].icon}</span>
                Active Verification: ${enabledTabs[0].label}
              </span>
            </div>
            ${
              pinFallbackActive
                ? `
              <div id="parent-pin-fallback-notice" role="status" class="w-full rounded-xl bg-secondary/10 border border-secondary/30 px-3.5 py-2 flex items-center gap-2.5 text-left">
                <span class="material-symbols-outlined text-base text-secondary shrink-0">info</span>
                <p class="text-[11.5px] font-semibold text-inverse-surface/90 leading-snug">Fingerprint is unavailable on this device. PIN fallback is active.</p>
              </div>
            `
                : ''
            }
          </div>
        `
        }

        <!-- TAB 1: FINGERPRINT / PASSKEY AUTHENTICATION -->
        ${
          activeAuthTab === 'fingerprint' && allowFingerprint
            ? `
          <div${enabledTabs.length > 1 ? ' id="parent-auth-tabpanel-fingerprint" role="tabpanel" aria-labelledby="parent-auth-tab-fingerprint"' : ''} class="flex flex-col items-center gap-4 py-2 text-center animate-fade-in">
            <div class="w-20 h-20 rounded-full bg-secondary/15 text-secondary border-3 border-secondary/40 flex items-center justify-center text-4xl shadow-inner animate-pulse-glow">
              <span class="material-symbols-outlined text-5xl">fingerprint</span>
            </div>

            <div>
              <h3 class="font-headline text-base font-black text-inverse-surface">Fingerprint / Passkey Unlock</h3>
              <p class="text-xs text-on-surface-variant mt-1">Verify with Touch ID, Face ID, fingerprint, or Windows Hello.</p>
            </div>

            <button id="parent-biometric-trigger-btn" ${isVerifying ? 'disabled' : ''} class="w-full bg-linear-to-r from-secondary to-primary text-on-secondary font-headline text-sm font-black py-4 px-6 rounded-2xl chunky-btn border-secondary-container shadow-md hover:brightness-110 active:scale-95 flex items-center justify-center gap-2.5 disabled:opacity-60">
              <span class="material-symbols-outlined text-2xl">fingerprint</span>
              <span>${isVerifying ? 'Verifying…' : 'Scan Fingerprint / Face ID'}</span>
            </button>

            ${
              passkeyStatusMsg
                ? `<p class="text-xs font-bold text-error bg-error/10 border border-error/30 rounded-xl py-2 px-3 w-full">${escapeHtml(passkeyStatusMsg)}</p>`
                : lockNotice
                  ? `<p role="status" class="text-xs text-secondary font-bold bg-secondary/10 border border-secondary/30 rounded-xl py-1.5 px-3 w-full">${escapeHtml(lockNotice)}</p>`
                  : `<p class="text-[11px] text-on-surface-variant font-medium">Server-verified WebAuthn passkey (set up in Parent Portal Settings)</p>`
            }
          </div>
        `
            : ''
        }

        <!-- TAB 2: PIN CODE GATE -->
        ${
          activeAuthTab === 'pin' && allowPin && needsFirstPin
            ? `
          <div${enabledTabs.length > 1 ? ' id="parent-auth-tabpanel-pin" role="tabpanel" aria-labelledby="parent-auth-tab-pin"' : ''} class="flex flex-col items-center gap-4 py-2 text-center animate-fade-in">
            <div>
              <h3 class="font-headline text-base font-black text-inverse-surface">Create a Parent PIN</h3>
              <p class="text-xs text-on-surface-variant mt-1">Your family doesn't have a parent PIN yet. Choose 4 to 8 digits.</p>
            </div>

            <div class="flex flex-col gap-2 w-full max-w-xs">
              <input id="parent-new-pin-input" type="password" inputmode="numeric" pattern="[0-9]*" autocomplete="new-password" maxlength="8" placeholder="New PIN" aria-label="New parent PIN (4 to 8 digits)" class="bg-surface-container-high border-2 border-surface-container-highest focus:border-secondary rounded-2xl px-4 py-3 text-center text-xl font-headline tracking-widest text-inverse-surface w-full focus:outline-hidden shadow-inner" autofocus />
              <input id="parent-new-pin-confirm" type="password" inputmode="numeric" pattern="[0-9]*" autocomplete="new-password" maxlength="8" placeholder="Type it again" aria-label="Type the new PIN again" class="bg-surface-container-high border-2 border-surface-container-highest focus:border-secondary rounded-2xl px-4 py-3 text-center text-xl font-headline tracking-widest text-inverse-surface w-full focus:outline-hidden shadow-inner" />

              <button id="parent-create-pin-submit" ${isVerifying ? 'disabled' : ''} class="w-full bg-secondary text-on-secondary font-headline text-sm font-black py-3.5 rounded-2xl chunky-btn border-secondary-container shadow-md hover:brightness-110 active:scale-95 flex items-center justify-center gap-2 disabled:opacity-60">
                <span class="material-symbols-outlined text-lg">lock</span>
                <span>${isVerifying ? 'Saving…' : 'Save PIN & Unlock'}</span>
              </button>
            </div>

            ${
              pinErrorMsg
                ? `<p role="alert" class="text-xs text-error font-bold bg-error/10 border border-error/30 rounded-xl py-1.5 px-3">${escapeHtml(pinErrorMsg)}</p>`
                : ''
            }
          </div>
        `
            : activeAuthTab === 'pin' && allowPin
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
                srOnlyLabel: true,
                wrapperClass: null,
                controlHtml: `<input id="parent-pin-input" type="password" inputmode="numeric" pattern="[0-9]*" autocomplete="off" maxlength="8" placeholder="••••" class="bg-surface-container-high border-2 ${
                  pinErrorMsg ? 'border-error ring-2 ring-error/50' : 'border-secondary/60 focus:border-secondary'
                } rounded-2xl px-4 py-3.5 text-center text-2xl font-headline tracking-widest text-inverse-surface w-full focus:outline-hidden transition-all shadow-inner" autofocus />`
              })}

              <button id="parent-pin-submit" ${isVerifying ? 'disabled' : ''} class="w-full bg-secondary text-on-secondary font-headline text-sm font-black py-3.5 rounded-2xl chunky-btn border-secondary-container shadow-md hover:brightness-110 active:scale-95 flex items-center justify-center gap-2 disabled:opacity-60">
                <span class="material-symbols-outlined text-lg">lock_open</span>
                <span>${isVerifying ? 'Checking…' : 'Verify & Unlock'}</span>
              </button>
            </div>

            ${
              pinErrorMsg
                ? `<p id="parent-pin-error-msg" role="alert" class="text-xs text-error font-bold bg-error/10 border border-error/30 rounded-xl py-2 px-3 w-full">${escapeHtml(pinErrorMsg)}</p>`
                : lockNotice
                  ? `<p role="status" class="text-xs text-secondary font-bold bg-secondary/10 border border-secondary/30 rounded-xl py-1.5 px-3 w-full">${escapeHtml(lockNotice)}</p>`
                  : ''
            }

            <aside id="parent-pin-recovery-help" class="w-full rounded-xl bg-surface-container-lowest/85 border border-surface-container-highest px-3.5 py-3 text-left">
              ${
                allowFingerprint
                  ? `
                <button id="parent-pin-forgot-fingerprint-btn" type="button" class="w-full min-h-[40px] rounded-xl bg-secondary/15 hover:bg-secondary/25 border border-secondary/35 text-secondary font-headline text-xs font-black px-3 py-2 flex items-center justify-center gap-1.5 active:scale-95 transition-all">
                  <span class="material-symbols-outlined text-base">fingerprint</span>
                  <span>Forgot PIN? Unlock with Fingerprint</span>
                </button>
              `
                  : `
                <p class="text-xs font-bold text-secondary leading-snug">Forgot PIN?</p>
                <p class="text-[11px] text-on-surface-variant leading-relaxed mt-1">Unlock with Fingerprint on a linked HTTPS device to set a new PIN, or clear site data in browser settings for a local-only profile.</p>
              `
              }
            </aside>
          </div>
        `
            : ''
        }

      </div>
    </div>
  `;
}

export function closeParentModal() {
  isOpen = false;
  pinErrorMsg = '';
  passkeyStatusMsg = '';
  isVerifying = false;
  needsFirstPin = false;
  lockNotice = '';
  if (store.getState().activeView === 'parent_portal' && !store.isParentUnlocked()) {
    store.state.activeView = 'dashboard';
    store.saveState();
  }
  store.notify();
}

export function initParentLockModal() {
  window.addEventListener('open-parent-modal', async () => {
    const settings = store.getState().parentSettings || {};
    const isAuthoritative = !isLegacyLedger();
    const biometricsOn = Boolean(settings.biometricsEnabled);
    hasPasskey = isAuthoritative && biometricsOn ? await isPlatformPasskeyAvailable() : false;
    hasEnrolledPasskey = false;

    if (isAuthoritative && biometricsOn && hasPasskey) {
      const householdCode = String(
        store.getState().household?.syncCode || ledgerClient.getActiveHouseholdCode() || ''
      ).trim().toUpperCase();
      try {
        const enrolled = await listPasskeys({ rpId: getCurrentRpId(), code: householdCode || undefined });
        hasEnrolledPasskey = Array.isArray(enrolled) && enrolled.length > 0;
      } catch {
        hasEnrolledPasskey = false;
      }
    }

    const { allowFingerprint } = resolveParentLockGates(settings, isAuthoritative && hasPasskey && hasEnrolledPasskey);

    activeAuthTab = allowFingerprint ? 'fingerprint' : 'pin';
    isOpen = true;
    pinErrorMsg = '';
    passkeyStatusMsg = '';
    isVerifying = false;
    needsFirstPin = false;
    lockNotice = LOCK_NOTICES[store.parentLockReason] || '';
    store.parentLockReason = null;
    // Neutral wording: it's usually the grown-up opening this, not a kid.
    speakRex(lockNotice ? 'The Parent Panel locked itself. Enter the parent PIN to keep going.' : 'Parent Panel. Enter the parent PIN to continue.');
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
    pinInput.addEventListener('keyup', (e) => {
      if (e.key === 'Enter') handlePinCheck();
    });
  }

  // FIRST PIN (ledger mode, no PIN saved yet). The server lets any family device
  // set the first PIN; changing it later needs the current one.
  const newPinInput = document.getElementById('parent-new-pin-input');
  const newPinConfirm = document.getElementById('parent-new-pin-confirm');
  const createPinBtn = document.getElementById('parent-create-pin-submit');
  if (createPinBtn && newPinInput && newPinConfirm) {
    const handleCreatePin = async () => {
      if (isVerifying) return;
      const pin = String(newPinInput.value || '').trim();
      const again = String(newPinConfirm.value || '').trim();
      if (!/^\d{4,8}$/.test(pin)) {
        Sound.hit();
        pinErrorMsg = 'PIN must be 4 to 8 digits (numbers only).';
        store.notify();
        return;
      }
      if (pin !== again) {
        Sound.hit();
        pinErrorMsg = 'The two PINs don\'t match.';
        store.notify();
        return;
      }
      isVerifying = true;
      pinErrorMsg = '';
      store.notify();
      const householdCode = String(
        store.getState().household?.syncCode || ledgerClient.getActiveHouseholdCode() || ''
      ).trim().toUpperCase();
      try {
        await ledgerClient.run('setParentPin', { newPin: pin }, { code: householdCode, queueOnNetworkError: false });
        const res = await ledgerClient.run('verifyParentPin', { pin }, { code: householdCode, queueOnNetworkError: false });
        if (!res || !res.unlocked) throw new Error('PIN saved. Enter it again to unlock.');
        Sound.fanfare();
        isOpen = false;
        isVerifying = false;
        needsFirstPin = false;
        store.unlockParentSession(res.expiresAtMs);
      } catch (err) {
        Sound.hit();
        isVerifying = false;
        pinErrorMsg = err?.message || 'Could not save the PIN. Try again.';
        store.notify();
      }
    };
    createPinBtn.addEventListener('click', handleCreatePin);
    newPinConfirm.addEventListener('keyup', (e) => {
      if (e.key === 'Enter') handleCreatePin();
    });
  }
}
