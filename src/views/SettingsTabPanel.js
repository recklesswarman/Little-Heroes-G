// Domain-owned Parent Portal settings panels (Security & Access, Rex Companion,
// Kid Learning Controls, Common Core Mastery, Dental Routines, and Bedtime
// Narrator). Listeners live in ParentPortalView.js and bindSettingsTab().
import { store, KID_AVATARS, MAX_COMPANION_PHRASES } from '../state/store.js';
import { bedtimeText } from '../services/householdBedtime.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { renderToggleButton, renderToggleGroup, renderProgressBar } from '../utils/ariaControls.js';
import { getBuildLabel } from '../components/TopHeader.js';
import { renderAccessibleImage } from '../utils/formFieldHelpers.js';
import { isPasskeySupported, getCurrentRpId } from '../services/passkeyClient.js';
import { walletService } from '../services/walletService.js';
import { PETS_DATABASE, PET_ARCHETYPES } from '../data/petsData.js';
import { customPetsForHero } from '../state/customPets.js';
import { normalizePetArchetype, sanitizeAvatarUrl } from '../state/petProfileResolver.js';
import { GRADE_LEVEL_GAMES, getStandardsForGame } from '../data/gradeLevelSkillsData.js';
import { resolveHeroPersonalization } from '../../shared/heroPersonalization.js';
import { REX_VOICE_PERSONAS, getRexVoicePersona } from '../data/rexVoicePersonas.js';
import {
  SETTINGS_SECTIONS, getSettingSchema, settingsInSection, parseOptionValue
} from '../data/parentSettingsSchema.js';
import { cloudFunctionsService } from '../services/cloudFunctionsService.js';
import { Sound } from '../audio/sfx.js';
import { renderIcon, renderIconButton } from '../utils/icon.js';
import { renderAsyncErrorBanner } from '../utils/parentPortalAsyncHelpers.js';
import { describeLastSeen } from '../utils/describeLastSeen.js';
import { VOICE_COPY } from '../utils/userFacingCopy.js';
import {
  getPwaUpdateState,
  isPwaUpdateDismissed,
  applyPendingUpdate
} from '../pwa/pwaUpdateState.js';
import {
  MAX_BATTLE_VIDEOS, STARTER_BATTLE_VIDEOS, lookUpYouTubeVideo, parseYouTubeVideoId, resolveBattleVideos
} from '../data/battleVideos.js';

// The long Companion Phrases card starts closed and stays as the parent left it.
let phrasesSectionOpen = false;

const TONE_CLASSES = {
  primary: ['bg-primary text-on-primary border-primary-container shadow-xs', 'bg-surface-container hover:bg-surface-bright text-on-surface-variant border-surface-container-highest'],
  secondary: ['bg-secondary text-on-secondary border-secondary-container shadow-xs', 'bg-surface-container hover:bg-surface-bright text-on-surface-variant border-surface-container-highest']
};
const GRID_COLS = { 2: 'grid-cols-2', 3: 'grid-cols-3', 4: 'grid-cols-4' };

function currentValue(entry) {
  if (entry.key === 'rexAutoWake') return Boolean(store.getRexAutoWake());
  return store.getParentSetting(entry.key);
}

/**
 * Draws one schema setting: a switch, a button group or a set of tags.
 * Buttons keep their existing classes and data-* attributes.
 */
export function renderSettingControl(key, settings, { hideLabel = false } = {}) {
  const entry = getSettingSchema(key);
  if (!entry) return '';
  const value = currentValue(entry);
  const label = hideLabel ? '' : `<span class="text-xs font-black text-inverse-surface">${escapeHtml(entry.label)}</span>`;
  const hint = entry.hint ? `<span class="text-[10px] text-on-surface-variant">${escapeHtml(entry.hint)}</span>` : '';

  if (entry.type === 'toggle') {
    const ui = entry.ui || {};
    return `
      <div class="flex items-center justify-between gap-3" data-setting-key="${entry.key}">
        <div class="flex flex-col gap-0.5">${label}${hint}</div>
        ${renderToggleButton({
          id: ui.id,
          role: 'switch',
          checked: Boolean(value),
          ariaLabel: entry.label,
          dataAttrs: { 'data-setting-toggle': entry.key },
          className: `setting-toggle-btn px-3.5 py-1.5 rounded-full text-xs font-black uppercase transition-all chunky-btn-sm ${
            value ? 'bg-primary text-on-primary border-primary-container shadow-xs' : 'bg-surface-container-lowest text-on-surface-variant border-surface-container'
          }`,
          content: escapeHtml(value ? (ui.on || 'On') : (ui.off || 'Off'))
        })}
      </div>`;
  }

  const ui = entry.ui || {};
  const [onCls, offCls] = TONE_CLASSES[ui.tone || 'primary'];
  const cols = GRID_COLS[ui.columns] || 'grid-cols-3';
  const isMulti = entry.type === 'multi';
  const items = (entry.options || []).map((o) => {
    const selected = isMulti ? value.includes(o.value) : value === o.value;
    return {
      pressed: selected,
      dataAttrs: { [ui.dataAttr || `data-setting-${entry.key}`]: String(o.value), 'data-setting-key': entry.key },
      className: `${ui.className || ''} setting-option-btn p-2 rounded-xl text-xs font-headline font-black border flex ${o.desc ? 'flex-col items-start text-left gap-0.5' : 'items-center justify-center'} transition-all ${
        isMulti
          ? (selected ? 'bg-primary/20 text-primary border-primary/50 shadow-xs justify-between' : 'bg-surface-container text-on-surface-variant border-surface-container-highest opacity-70 justify-between')
          : (selected ? onCls : offCls)
      }`,
      content: `<span>${escapeHtml(o.label)}</span>${o.desc ? `<span class="text-[9px] font-bold opacity-90">${escapeHtml(o.desc)}</span>` : ''}${isMulti ? `<span class="text-xs">${selected ? '✓' : '+'}</span>` : ''}`
    };
  });
  return `
      <div class="flex flex-col gap-1.5" data-setting-key="${entry.key}">
        ${label}
        ${renderToggleGroup({ ariaLabel: entry.label, className: `grid ${cols} gap-2`, items })}
        ${hint}
      </div>`;
}

// Rex's bedtime and the household's are separate settings; show both together.
function renderBedtimeNote() {
  return `<span class="text-[10px] text-on-surface-variant">Bedtime for games (set in the Screen Time tab): ${bedtimeText(store.bedtime)}</span>`;
}

function _formatPasskeyDate(iso) {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  try {
    return 'Added ' + new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

function _passkeyDeviceIcon(label) {
  const lower = String(label || '').toLowerCase();
  if (lower.includes('iphone') || lower.includes('android') || lower.includes('phone') || lower.includes('mobile')) {
    return 'smartphone';
  }
  if (lower.includes('ipad') || lower.includes('tablet')) {
    return 'tablet';
  }
  if (lower.includes('mac') || lower.includes('windows') || lower.includes('linux') || lower.includes('desktop') || lower.includes('laptop') || lower.includes('chrome')) {
    return 'laptop';
  }
  return 'fingerprint';
}

export function isDevBuild() {
  return Boolean(typeof import.meta !== 'undefined' && import.meta.env?.DEV);
}

export function renderSecuritySection({
  settings = {},
  enrolledPasskeys = [],
  enrolledPasskeysLoading = false,
  enrolledPasskeysError = '',
  passkeyActionFeedback = null,
  showDeveloperPreview = isDevBuild()
} = {}) {
  const isLegacy = walletService.isLegacyLedger();
  const passkeySupported = isPasskeySupported();
  const canEnrollPasskey = !isLegacy && passkeySupported;
  const currentRpId = getCurrentRpId();
  const enrolledForCurrentRp = (Array.isArray(enrolledPasskeys) ? enrolledPasskeys : []).filter(
    (pk) => String(pk.rpId || '').toLowerCase() === currentRpId
  );
  const hasEnrolledForCurrentRp = enrolledForCurrentRp.length > 0;
  const isPasskeyActive = canEnrollPasskey && Boolean(settings.biometricsEnabled) && hasEnrolledForCurrentRp;
  const deviceCount = enrolledForCurrentRp.length;
  const statusBadgeLabel = isPasskeyActive
    ? `PIN + Fingerprint (${deviceCount} ${deviceCount === 1 ? 'device' : 'devices'})`
    : 'PIN only';
  const cardBorderClass = isPasskeyActive
    ? 'border-primary/60 bg-primary/5 shadow-xs'
    : 'border-surface-container-highest';
  const defaultHelperText = isLegacy
    ? 'Sync your family account to enable fingerprint unlock'
    : !passkeySupported
      ? 'Unavailable on this connection (use your PIN on this device)'
      : 'Saved privately for this device and web address';
  const feedbackText = passkeyActionFeedback?.text || defaultHelperText;
  const feedbackClass = passkeyActionFeedback
    ? (passkeyActionFeedback.isError ? 'text-[10px] font-bold text-error text-center' : 'text-[10px] font-black text-primary text-center')
    : 'text-[10px] font-bold text-on-surface-variant text-center';
  return `
        <section id="security-access-section" class="flex flex-col gap-6 animate-fade-in">
          <!-- Parental Security & Biometric Locking Settings -->
          <div class="bg-surface-container rounded-3xl p-6 border-2 border-secondary-container card-shadow flex flex-col gap-5">
            <div class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-4 border-b border-surface-container-highest">
              <div class="flex items-center gap-3">
                <div class="w-12 h-12 shrink-0 rounded-2xl bg-secondary/20 text-secondary border border-secondary/40 flex items-center justify-center text-2xl shadow-xs">
                  ${renderIcon('verified_user', { filled: true })}
                </div>
                <div>
                  <h3 class="font-headline text-base sm:text-lg font-black text-inverse-surface">Parent Dashboard Security & Lock Settings</h3>
                  <p class="text-xs text-on-surface-variant font-bold">The PIN always unlocks the Parent Panel. Fingerprint is an optional faster way in. The panel locks itself after 10 minutes without use.</p>
                </div>
              </div>

              <!-- Quick Status Badge -->
              <span id="security-status-badge" class="shrink-0 text-[11px] font-black px-3.5 py-1.5 rounded-full ${
                isPasskeyActive
                  ? 'bg-primary/15 text-primary border border-primary/35'
                  : 'bg-secondary/15 text-secondary border border-secondary/30'
              } flex items-center gap-1.5 shadow-xs">
                <span class="w-2 h-2 rounded-full ${isPasskeyActive ? 'bg-primary animate-pulse' : 'bg-secondary'}"></span>
                ${escapeHtml(statusBadgeLabel)}
              </span>
            </div>

            <!-- 2 Lock Options Grid (Fingerprint Passkey & PIN) -->
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">

              <!-- OPTION 1: Fingerprint / Passkey -->
              <div class="bg-surface-container-high rounded-2xl p-5 border-2 ${cardBorderClass} flex flex-col justify-between gap-4 transition-all">
                <div class="flex flex-col gap-3">
                  <div class="flex items-center justify-between gap-2">
                    <span class="font-headline text-sm font-black text-inverse-surface flex items-center gap-2">
                      <span class="w-8 h-8 rounded-full bg-primary/15 border border-primary/30 text-primary flex items-center justify-center shrink-0">
                        ${renderIcon('fingerprint', { className: 'text-base' })}
                      </span>
                      Fingerprint / Passkey
                    </span>

                    ${
                      isLegacy
                        ? `<span class="px-3 py-1 rounded-full text-[10px] font-black uppercase bg-surface-container-lowest text-on-surface-variant border border-surface-container-highest">Sync required</span>`
                        : !passkeySupported
                          ? `<span class="px-3 py-1 rounded-full text-[10px] font-black uppercase bg-surface-container-lowest text-on-surface-variant border border-surface-container-highest">Secure link required</span>`
                          : !hasEnrolledForCurrentRp
                            ? `<span class="px-3 py-1 rounded-full text-[10px] font-black uppercase bg-surface-container-lowest text-on-surface-variant border border-surface-container-highest">Not set up</span>`
                            : renderToggleButton({
                                role: 'switch',
                                checked: Boolean(settings.biometricsEnabled),
                                dataAttrs: { 'data-lock-toggle': 'biometrics' },
                                ariaLabel: 'Fingerprint / Passkey unlock',
                                className: `lock-option-toggle-btn px-3 py-1 rounded-full text-[10px] font-black uppercase transition-all chunky-btn-sm ${
                                  settings.biometricsEnabled
                                    ? 'bg-primary text-on-primary border-primary-container shadow-xs'
                                    : 'bg-surface-container-lowest text-on-surface-variant border-surface-container'
                                }`,
                                content: settings.biometricsEnabled ? '✓ Active' : 'Off'
                              })
                    }
                  </div>
                  <p class="text-xs text-on-surface-variant">Server-verified Touch ID, Face ID, fingerprint, or Windows Hello passkey.</p>

                  ${
                    isLegacy
                      ? `
                    <div class="bg-surface-container rounded-xl border border-surface-container-highest p-3 flex items-start gap-2.5">
                      ${renderIcon('info', { className: 'text-secondary text-base shrink-0 mt-0.5' })}
                      <p class="text-[11px] text-on-surface-variant leading-relaxed">Fingerprint unlock requires a synced family account. This device is currently using local-only mode, so Parent PIN unlock is used instead.</p>
                    </div>
                  `
                      : !passkeySupported
                        ? `
                    <div class="bg-surface-container rounded-xl border border-surface-container-highest p-3 flex items-start gap-2.5">
                      ${renderIcon('lock', { className: 'text-secondary text-base shrink-0 mt-0.5' })}
                      <p class="text-[11px] text-on-surface-variant leading-relaxed">Fingerprint unlock requires a secure connection. Open Little Hero Adventures from a secure address to set up or use fingerprint unlock.</p>
                    </div>
                  `
                        : `
                    <div class="mt-1 flex flex-col gap-2">
                      <div class="text-[11px] font-black uppercase tracking-wider text-on-surface-variant">Enrolled Passkeys</div>
                      <div id="enrolled-passkeys-list" class="flex flex-col gap-2">
                        ${
                          enrolledPasskeysError
                            ? `${renderAsyncErrorBanner({
                                id: 'enrolled-passkeys-error',
                                title: 'Could not load enrolled passkeys',
                                message: enrolledPasskeysError,
                                retryButtonId: 'retry-enrolled-passkeys-btn',
                                retryLabel: enrolledPasskeysLoading ? 'Retrying...' : 'Retry',
                                retryDisabled: enrolledPasskeysLoading,
                                retryFocusKey: 'retry-enrolled-passkeys-btn',
                                retryFocusFallback: '#enrolled-passkeys-list'
                              })}${
                                enrolledPasskeys.length > 0
                                  ? enrolledPasskeys.map((pk) => {
                                      const dateText = _formatPasskeyDate(pk.createdAt);
                                      const metaLine = [pk.rpId, dateText].filter(Boolean).join(' · ');
                                      return `
                                        <div class="passkey-row flex flex-wrap items-center justify-between gap-3 bg-surface-container rounded-xl border border-surface-container-highest px-3.5 py-2.5">
                                          <div class="flex items-center gap-2.5 min-w-0 flex-1">
                                            ${renderIcon(_passkeyDeviceIcon(pk.label), { className: 'text-primary text-lg shrink-0' })}
                                            <div class="min-w-0">
                                              <div class="text-xs font-black text-inverse-surface truncate">${escapeHtml(pk.label || 'Parent Device')}</div>
                                              <div class="text-[10px] text-on-surface-variant truncate">${escapeHtml(metaLine)}</div>
                                            </div>
                                          </div>
                                          <div class="flex flex-wrap items-center gap-2">
                                            <button type="button" data-passkey-id="${escapeHtml(pk.id)}" aria-label="Remove passkey ${escapeHtml(pk.label || 'Parent Device')}" class="remove-passkey-btn touch-target-min shrink-0 px-3 py-1 rounded-full border border-error/40 text-error hover:bg-error/10 text-[10px] font-black transition-colors active:scale-95">
                                              Remove
                                            </button>
                                          </div>
                                        </div>
                                      `;
                                    }).join('')
                                  : ''
                              }`
                            : enrolledPasskeysLoading && enrolledPasskeys.length === 0
                              ? `<div class="text-xs text-on-surface-variant bg-surface-container rounded-xl border border-surface-container-highest px-3.5 py-2.5">Checking enrolled passkeys…</div>`
                              : enrolledPasskeys.length === 0
                                ? `<div class="text-xs text-on-surface-variant bg-surface-container rounded-xl border border-surface-container-highest px-3.5 py-2.5">No passkeys enrolled yet. Add this device below to unlock with fingerprint or Face ID.</div>`
                                : enrolledPasskeys.map((pk) => {
                                    const dateText = _formatPasskeyDate(pk.createdAt);
                                    const metaLine = [pk.rpId, dateText].filter(Boolean).join(' · ');
                                    return `
                                      <div class="passkey-row flex flex-wrap items-center justify-between gap-3 bg-surface-container rounded-xl border border-surface-container-highest px-3.5 py-2.5">
                                        <div class="flex items-center gap-2.5 min-w-0 flex-1">
                                          ${renderIcon(_passkeyDeviceIcon(pk.label), { className: 'text-primary text-lg shrink-0' })}
                                          <div class="min-w-0">
                                            <div class="text-xs font-black text-inverse-surface truncate">${escapeHtml(pk.label || 'Parent Device')}</div>
                                            <div class="text-[10px] text-on-surface-variant truncate">${escapeHtml(metaLine)}</div>
                                          </div>
                                        </div>
                                        <div class="flex flex-wrap items-center gap-2">
                                          <button type="button" data-passkey-id="${escapeHtml(pk.id)}" aria-label="Remove passkey ${escapeHtml(pk.label || 'Parent Device')}" class="remove-passkey-btn touch-target-min shrink-0 px-3 py-1 rounded-full border border-error/40 text-error hover:bg-error/10 text-[10px] font-black transition-colors active:scale-95">
                                            Remove
                                          </button>
                                        </div>
                                      </div>
                                    `;
                                  }).join('')
                        }
                      </div>
                    </div>
                  `
                  }
                </div>

                <div class="flex flex-col gap-2 pt-3 border-t border-surface-container-highest/60">
                  <button id="test-biometric-btn" ${!canEnrollPasskey ? 'disabled' : ''} class="w-full ${
                    canEnrollPasskey
                      ? 'bg-primary hover:brightness-110 text-on-primary border-primary-container active:scale-95 shadow-sm'
                      : 'bg-surface-container-lowest text-on-surface-variant/40 border-transparent cursor-not-allowed'
                  } font-headline text-xs font-black py-3 px-4 rounded-full border flex items-center justify-center gap-1.5 transition-all">
                    ${renderIcon('fingerprint', { className: 'text-base' })}
                    Set up fingerprint on this device
                  </button>
                  <span id="biometric-test-feedback" class="${feedbackClass}">${escapeHtml(feedbackText)}</span>
                </div>
              </div>

              <!-- OPTION 2: Security PIN -->
              <div class="bg-surface-container-high rounded-2xl p-5 border-2 border-secondary/60 bg-secondary/5 shadow-xs flex flex-col justify-between gap-4 transition-all">
                <div class="flex flex-col gap-3">
                  <div class="flex items-center justify-between gap-2">
                    <span class="font-headline text-sm font-black text-inverse-surface flex items-center gap-2">
                      <span class="w-8 h-8 rounded-full bg-secondary/15 border border-secondary/30 text-secondary flex items-center justify-center shrink-0">
                        ${renderIcon('pin', { className: 'text-base' })}
                      </span>
                      Parent PIN Gate
                    </span>

                    <span class="px-3 py-1 rounded-full text-[10px] font-black uppercase bg-secondary/15 text-secondary border border-secondary/35 shadow-xs">● Always on</span>
                  </div>
                  <p class="text-xs text-on-surface-variant">Require entering your secret 4–8 digit PIN code to unlock the Parent Portal.</p>
                  <div class="bg-surface-container rounded-xl border border-surface-container-highest p-3 flex items-start gap-2.5">
                    ${renderIcon('info', { className: 'text-secondary text-base shrink-0 mt-0.5' })}
                    <p class="text-[11px] text-on-surface-variant leading-relaxed">Your Parent PIN acts as the master fallback if biometric verification is unavailable on a device.</p>
                  </div>
                  ${
                    !passkeySupported
                      ? `<p id="pin-http-fallback-note" class="text-[10px] font-bold text-secondary bg-secondary/10 border border-secondary/30 rounded-xl px-2.5 py-1.5 leading-snug">${
                          settings.pinLockEnabled === false
                            ? 'PIN unlock stays active on this device because fingerprint unlock requires a secure connection.'
                            : 'This device uses your Parent PIN when fingerprint unlock is unavailable.'
                        }</p>`
                      : ''
                  }
                </div>

                <div class="flex flex-col gap-2 pt-3 border-t border-surface-container-highest/60">
                  <label for="parent-setting-pin-input" class="text-[11px] font-black uppercase tracking-wider text-on-surface-variant">Update Parent PIN</label>
                  <div class="flex items-center gap-2">
                    <input type="password" inputmode="numeric" pattern="[0-9]*" autocomplete="new-password" aria-label="New parent PIN (4 to 8 digits)" id="parent-setting-pin-input" maxlength="8" placeholder="New 4–8 digit PIN" value="" class="w-full bg-surface-container border-2 border-surface-container-highest rounded-full px-4 py-2.5 text-sm font-headline font-black text-secondary tracking-widest text-center focus:border-secondary" />
                    <button id="save-parent-pin-btn" class="bg-secondary text-on-secondary border-secondary-container active:scale-95 font-headline text-xs font-black px-4 py-2.5 rounded-full chunky-btn-sm whitespace-nowrap">
                      Save PIN
                    </button>
                  </div>
                  <span id="pin-save-feedback" class="text-[9px] font-bold text-primary text-center hidden">✓ PIN updated!</span>
                  <span id="pin-save-error" class="text-[9px] font-bold text-error text-center hidden"></span>
                </div>
              </div>

            </div>

            ${(() => {
              if (typeof walletService.ensureMembers === 'function') {
                walletService.ensureMembers();
              }
              const members = typeof walletService.getMembers === 'function' ? walletService.getMembers() : [];
              const devicesMap = store.getState()?.devices || {};
              const activeDeviceCount = members.length
                || Object.values(devicesMap).filter((d) => d && !d.revoked).length
                || 1;
              return `
                <div id="security-household-devices-summary" class="mt-2 pt-4 border-t border-surface-container-highest flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div class="flex items-center gap-3 min-w-0">
                    <div class="w-10 h-10 rounded-xl bg-primary/15 text-primary border border-primary/30 flex items-center justify-center shrink-0">
                      ${renderIcon('devices', { className: 'text-lg', filled: true })}
                    </div>
                    <div class="min-w-0">
                      <h4 class="font-headline text-xs font-black uppercase tracking-wider text-inverse-surface">Household Devices</h4>
                      <p class="text-xs text-on-surface-variant font-bold">${activeDeviceCount} active ${activeDeviceCount === 1 ? 'device' : 'devices'} connected to this household</p>
                    </div>
                  </div>
                  <button id="security-manage-devices-btn" type="button" class="touch-target-min shrink-0 min-h-[44px] bg-surface-container-high hover:bg-surface-bright text-inverse-surface font-headline text-xs font-black px-4 py-2.5 rounded-xl border border-surface-container-highest flex items-center justify-center gap-1.5 active:scale-95 transition-colors">
                    ${renderIcon('devices', { className: 'text-sm text-primary' })}
                    <span>Manage Household Devices</span>
                  </button>
                </div>
              `;
            })()}
          </div>

          <!-- Fridge Display mode (per-device kiosk board) -->
          <div id="security-fridge-display-card" class="bg-surface-container rounded-3xl p-5 sm:p-6 border-2 border-surface-container-highest card-shadow flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div class="flex items-center gap-3 min-w-0">
              <div class="w-11 h-11 rounded-2xl bg-surface-container-high text-cyan-300 border border-cyan-400/30 flex items-center justify-center shrink-0">
                ${renderIcon('kitchen', { filled: true })}
              </div>
              <div class="min-w-0">
                <h3 class="font-headline text-sm sm:text-base font-black text-inverse-surface">Fridge Display</h3>
                <p class="text-xs text-on-surface-variant font-bold">Turn this device into the family Fridge Display board. Saved on this device only.</p>
              </div>
            </div>
            <button id="parent-fridge-mode-btn" type="button" class="shrink-0 bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-400/40 font-headline text-xs font-black px-4 py-2.5 min-h-[44px] rounded-2xl chunky-btn-sm flex items-center justify-center gap-1.5 active:scale-95">
              ${renderIcon('kitchen', { className: 'text-base', filled: true })} Turn on Fridge Mode
            </button>
          </div>

          ${(() => {
            if (!isPwaUpdateDismissed()) return '';
            const { isApplying } = getPwaUpdateState();
            return `
          <!-- Inline Update Ready recovery card (visible when update is waiting and toast was dismissed) -->
          <div id="settings-update-ready-card" class="bg-surface-container rounded-3xl p-5 sm:p-6 border-2 border-primary/50 card-shadow flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div class="flex items-center gap-3 min-w-0">
              <div class="w-11 h-11 rounded-2xl bg-primary-container/20 text-primary border border-primary/40 flex items-center justify-center shrink-0">
                ${renderIcon('auto_awesome', { filled: true })}
              </div>
              <div class="min-w-0">
                <h3 class="font-headline text-sm sm:text-base font-black text-inverse-surface">Update ready</h3>
                <p class="text-xs text-on-surface-variant font-bold">New improvements are ready for this device. Refresh now or keep going until you finish.</p>
              </div>
            </div>
            <button id="settings-apply-update-btn" type="button" ${isApplying ? 'disabled aria-busy="true"' : ''} class="shrink-0 bg-primary hover:bg-primary-fixed text-on-primary font-headline text-xs sm:text-sm font-black px-5 py-2.5 min-h-[44px] rounded-2xl chunky-btn-sm flex items-center justify-center gap-1.5 active:scale-95 cursor-pointer disabled:opacity-60">
              ${renderIcon('system_update', { className: 'text-base' })}
              <span>${isApplying ? 'Updating…' : 'Update Now'}</span>
            </button>
          </div>
            `;
          })()}

          <!-- Collapsed Troubleshooting & App Info disclosure -->
          <details id="troubleshooting-app-info-section" class="group bg-surface-container rounded-3xl border-2 border-surface-container-highest card-shadow overflow-hidden">
            <summary id="troubleshooting-app-info-summary" class="list-none [&::-webkit-details-marker]:hidden cursor-pointer px-5 sm:px-6 py-4 min-h-[44px] flex items-center justify-between gap-3 select-none hover:bg-surface-container-high/50 transition-colors">
              <div class="flex items-center gap-3 min-w-0">
                <div class="w-10 h-10 rounded-2xl bg-surface-container-high text-on-surface-variant border border-surface-container-highest flex items-center justify-center shrink-0">
                  ${renderIcon('build', { className: 'text-lg' })}
                </div>
                <div class="min-w-0">
                  <span class="font-headline text-sm sm:text-base font-black text-inverse-surface block">Troubleshooting &amp; App Info</span>
                  <span class="text-[11px] text-on-surface-variant font-bold block">App version, refresh controls, stuck badge reset &amp; credits</span>
                </div>
              </div>
              ${renderIcon('expand_more', { className: 'text-xl text-on-surface-variant shrink-0 transition-transform duration-200 group-open:rotate-180' })}
            </summary>

            <div class="px-5 sm:px-6 pb-5 pt-2 border-t border-surface-container-highest flex flex-col gap-4">
              <!-- App version + clean reload -->
              <div class="bg-surface-container-high rounded-2xl p-4 border border-surface-container-highest flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div class="flex items-center gap-3 min-w-0">
                  <div class="w-10 h-10 rounded-2xl bg-surface-container text-primary flex items-center justify-center shrink-0">
                    ${renderIcon('system_update')}
                  </div>
                  <div class="min-w-0">
                    <h4 class="font-headline text-sm font-black text-inverse-surface">App version <span id="parent-app-version-label" class="text-primary">${escapeHtml(getBuildLabel())}</span></h4>
                    <p class="text-[11px] text-on-surface-variant font-bold">Not seeing the newest quests or features? Refresh the app to load the latest update.</p>
                  </div>
                </div>
                <button id="parent-reload-latest-btn" type="button" class="shrink-0 bg-primary text-on-primary font-headline text-xs font-black px-4 py-2.5 min-w-[44px] min-h-[44px] rounded-2xl chunky-btn-sm flex items-center justify-center gap-1.5 active:scale-95">
                  ${renderIcon('refresh', { className: 'text-base' })} Reload latest
                </button>
              </div>

              <!-- Reset stuck approval badges -->
              <div class="bg-surface-container-high rounded-2xl p-4 border border-surface-container-highest flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div class="flex items-center gap-3 min-w-0">
                  <div class="w-10 h-10 rounded-2xl bg-secondary/20 text-secondary border border-secondary/30 flex items-center justify-center shrink-0">
                    ${renderIcon('cleaning_services', { filled: true })}
                  </div>
                  <div class="min-w-0">
                    <h4 class="font-headline text-sm font-black text-inverse-surface">Reset stuck approval badges</h4>
                    <p class="text-[11px] text-on-surface-variant font-bold">Clears stuck pending approval badges off habit and chore buttons across child accounts.</p>
                  </div>
                </div>
                <button id="admin-settings-clear-pending-btn" type="button" class="shrink-0 bg-error text-on-error font-headline text-xs font-black px-4 py-2.5 min-h-[44px] rounded-xl chunky-btn-sm active:scale-95 whitespace-nowrap shadow-xs flex items-center justify-center gap-1.5 hover:brightness-110">
                  ${renderIcon('mop', { className: 'text-base' })}
                  <span>Reset stuck approval badges</span>
                </button>
              </div>

              ${
                showDeveloperPreview
                  ? `
              <!-- Development-only Preview disclosure for Simulate Battle -->
              <details id="developer-preview-section" class="bg-surface-container-high rounded-2xl p-4 border border-surface-container-highest">
                <summary class="cursor-pointer min-h-[44px] font-headline text-sm font-black text-inverse-surface select-none flex items-center gap-2">
                  ${renderIcon('smart_toy', { className: 'text-fuchsia-300', filled: true })} Developer Preview
                </summary>
                <div class="mt-3 pt-3 border-t border-surface-container-highest flex flex-col gap-3">
                  <div>
                    <h4 class="font-headline text-sm font-black text-inverse-surface">Simulate Battle</h4>
                    <p class="text-[11px] text-on-surface-variant font-bold">Watch a full boss battle auto-play, sound on — no toothbrush or camera needed.</p>
                  </div>
                  <button id="parent-simulate-battle-btn" type="button" class="self-start bg-fuchsia-500/20 hover:bg-fuchsia-500/30 text-fuchsia-300 border border-fuchsia-400/40 font-headline text-xs font-black px-4 py-2.5 min-h-[44px] rounded-2xl chunky-btn-sm flex items-center justify-center gap-1.5 active:scale-95">
                    ${renderIcon('play_circle', { className: 'text-base', filled: true })} Simulate Battle
                  </button>
                </div>
              </details>
              `
                  : ''
              }

              <!-- Credits for third-party art, models and sounds -->
              <details id="credits-section" class="bg-surface-container-high rounded-2xl p-4 border border-surface-container-highest">
                <summary class="cursor-pointer min-h-[44px] font-headline text-sm font-black text-inverse-surface select-none flex items-center gap-2">
                  ${renderIcon('favorite', { className: 'text-primary' })} Credits
                </summary>
                <ul class="mt-3 text-[11px] text-on-surface-variant font-bold list-disc pl-5 flex flex-col gap-1">
                  <li>Icons by game-icons.net (Lorc, Delapouite), CC BY 3.0</li>
                  <li>Emoji art by OpenMoji, CC BY-SA 4.0</li>
                  <li>3D viewer: Google model-viewer (Apache 2.0)</li>
                  <li>3D models: Kenney (kenney.nl, CC0) and Quaternius (quaternius.com, CC0 and Quaternius Asset License)</li>
                  <li>Studio, Sunny, Cozy and Forest lighting: Poly Haven HDRIs (polyhaven.com, CC0)</li>
                  <li>3D models you pick in the Studio show their own credit line on the item</li>
                </ul>
              </details>
            </div>
          </details>
        </section>
  `;
}

/**
 * Per-child learning controls (Auto-Adaptive Mode, manual difficulty tier, Easy Font)
 * rendered directly on each child's card in Family & Habits -> Kids & Household.
 */
export function renderKidLearningControls(h, settings = store.getState()?.parentSettings) {
  const currentDiff = resolveHeroPersonalization(h, settings).gameDifficulty || 'medium';
  const autoAdaptive = store.isHeroAutoAdaptive(h?.id);
  const mathTier = store.getEffectiveDifficulty(h?.id, 'math');
  const readingTier = store.getEffectiveDifficulty(h?.id, 'reading');
  const generalTier = store.getEffectiveDifficulty(h?.id, 'general');
  const tierPillClass = (tier) => (
    tier === 'easy'
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
      : tier === 'hard'
        ? 'bg-cyan-500/15 text-cyan-300 border-cyan-400/40'
        : 'bg-amber-500/15 text-amber-300 border-amber-400/40'
  );
  const tierLabel = (tier) => (tier === 'easy' ? 'Easy' : tier === 'hard' ? 'Hard' : 'Medium');
  return `
                  <div class="flex flex-col gap-2.5 pt-2 border-t border-surface-container-highest" data-kid-learning-controls="${escapeHtml(h?.id)}">
                    <!-- Auto-Adaptive Mode Toggle -->
                    <div class="flex items-center justify-between gap-2.5 bg-surface-container-high rounded-xl p-2.5 border border-surface-container-highest">
                      <div class="min-w-0">
                        <div class="flex items-center gap-1.5">
                          <span class="font-headline text-xs font-black text-inverse-surface">Auto-Adaptive Mode</span>
                          <span class="text-[9px] font-extrabold uppercase px-2 py-0.5 rounded-full ${autoAdaptive ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-400/40' : 'bg-surface-container-lowest text-on-surface-variant border border-surface-container-highest'}">
                            ${autoAdaptive ? 'ON' : 'MANUAL'}
                          </span>
                        </div>
                        <p class="text-[10px] text-on-surface-variant font-semibold mt-0.5">
                          ${autoAdaptive ? 'Promotes stretch challenges after 3 first-try wins &amp; reviews weak skills.' : 'Stays strictly on the manual tier floor below.'}
                        </p>
                      </div>
                      <button
                        type="button"
                        data-kid-id="${escapeHtml(h?.id)}"
                        data-adaptive-enabled="${autoAdaptive ? 'off' : 'on'}"
                        aria-pressed="${autoAdaptive ? 'true' : 'false'}"
                        class="kid-adaptive-toggle-btn shrink-0 px-3 py-1.5 rounded-xl font-headline text-[11px] font-black border-2 transition-all active:scale-95 cursor-pointer ${
                          autoAdaptive
                            ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                            : 'bg-surface-container text-inverse-surface border-surface-container-highest hover:border-cyan-400/50'
                        }"
                      >
                        ${autoAdaptive ? 'Auto-Adaptive On' : 'Enable Adaptive'}
                      </button>
                    </div>

                    ${autoAdaptive ? `
                    <!-- Active Domain Tiers Summary & Reset -->
                    <div class="flex flex-wrap items-center justify-between gap-2 bg-[#0b121e] rounded-xl px-3 py-2.5 border border-slate-800" data-kid-active-tiers="${escapeHtml(h?.id)}">
                      <div class="flex flex-wrap items-center gap-1.5">
                        <span class="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 mr-1">Active Tiers:</span>
                        <span data-domain-tier="math" class="text-[10px] font-black px-2 py-0.5 rounded-full border ${tierPillClass(mathTier)}">Math: ${tierLabel(mathTier)}</span>
                        <span data-domain-tier="reading" class="text-[10px] font-black px-2 py-0.5 rounded-full border ${tierPillClass(readingTier)}">Reading: ${tierLabel(readingTier)}</span>
                        <span data-domain-tier="general" class="text-[10px] font-black px-2 py-0.5 rounded-full border ${tierPillClass(generalTier)}">General: ${tierLabel(generalTier)}</span>
                      </div>
                      <div class="inline-flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          data-kid-id="${escapeHtml(h?.id)}"
                          class="kid-reset-adaptive-tiers-btn shrink-0 min-h-[44px] px-2.5 py-1.5 rounded-lg font-headline text-[10px] font-black bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 hover:border-cyan-400/50 transition-all active:scale-95 cursor-pointer"
                        >
                          Reset adaptive tiers
                        </button>
                      </div>
                    </div>
                    ` : ''}

                    <!-- 3 Manual Tier Floor Toggle Buttons for this Child -->
                    ${renderToggleGroup({
                      ariaLabel: `Difficulty level for ${h?.name || 'Hero'}`,
                      className: 'grid grid-cols-3 gap-2 text-center',
                      items: [
                        {
                          pressed: currentDiff === 'easy',
                          dataAttrs: { 'data-kid-id': h?.id, 'data-diff-level': 'easy' },
                          className: `kid-diff-btn rounded-xl p-2 flex flex-col items-center justify-center gap-0.5 border-2 transition-all ${
                            currentDiff === 'easy' ? 'bg-emerald-500 text-slate-950 border-emerald-400 shadow-xs font-black' : 'bg-surface-container-high hover:bg-surface-bright text-on-surface-variant border-surface-container-highest'
                          }`,
                          content: `
                        <span class="text-xs font-headline font-black">Easy</span>
                        <span class="text-[9px] leading-tight ${currentDiff === 'easy' ? 'text-slate-900' : 'text-on-surface-variant'}">Pre-K &amp; K</span>
                      `
                        },
                        {
                          pressed: currentDiff === 'medium',
                          dataAttrs: { 'data-kid-id': h?.id, 'data-diff-level': 'medium' },
                          className: `kid-diff-btn rounded-xl p-2 flex flex-col items-center justify-center gap-0.5 border-2 transition-all ${
                            currentDiff === 'medium' ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-xs font-black' : 'bg-surface-container-high hover:bg-surface-bright text-on-surface-variant border-surface-container-highest'
                          }`,
                          content: `
                        <span class="text-xs font-headline font-black">Medium</span>
                        <span class="text-[9px] leading-tight ${currentDiff === 'medium' ? 'text-slate-900' : 'text-on-surface-variant'}">Kindergarten</span>
                      `
                        },
                        {
                          pressed: currentDiff === 'hard',
                          dataAttrs: { 'data-kid-id': h?.id, 'data-diff-level': 'hard' },
                          className: `kid-diff-btn rounded-xl p-2 flex flex-col items-center justify-center gap-0.5 border-2 transition-all ${
                            currentDiff === 'hard' ? 'bg-cyan-400 text-slate-950 border-cyan-300 shadow-xs font-black' : 'bg-surface-container-high hover:bg-surface-bright text-on-surface-variant border-surface-container-highest'
                          }`,
                          content: `
                        <span class="text-xs font-headline font-black">Hard</span>
                        <span class="text-[9px] leading-tight ${currentDiff === 'hard' ? 'text-slate-900' : 'text-on-surface-variant'}">2nd Grade</span>
                      `
                        }
                      ]
                    })}

                    <div class="flex items-center justify-between gap-2">
                      <p class="text-[10px] text-on-surface-variant italic">
                        ${currentDiff === 'easy' ? '✨ Toddler voice narration.' : currentDiff === 'hard' ? '🧠 Advanced math &amp; logic.' : '📚 Phonics &amp; counting.'}
                      </p>
                      <button type="button" data-kid-id="${escapeHtml(h?.id)}" data-reading-font="${h?.readingFont ? 'off' : 'on'}" class="kid-reading-font-btn touch-target-min ${h?.readingFont ? 'bg-primary text-on-primary border-primary-container' : 'bg-surface-container-high hover:bg-surface-bright text-primary border-surface-container-highest'} font-headline text-[10px] font-black px-2.5 py-1 rounded-lg border flex items-center gap-1 active:scale-95" title="Easy-reading font (Atkinson Hyperlegible)" aria-pressed="${h?.readingFont ? 'true' : 'false'}">
                        ${renderIcon('format_size', { className: 'text-xs' })} ${h?.readingFont ? 'Easy Font On' : 'Easy Font'}
                      </button>
                    </div>
                  </div>
  `;
}

/**
 * 35-standard Common Core Mastery Breakdown per child, rendered under Insights.
 */
export function renderCommonCoreMasterySection({ heroes = [], selectedKidId = 'all' } = {}) {
  const visibleHeroes = (heroes || []).filter((h) => selectedKidId === 'all' || h?.id === selectedKidId);
  const renderStandardRow = (std) => {
    const barColor = std.mastery >= 80 ? 'bg-emerald-400' : std.mastery >= 60 ? 'bg-cyan-400' : std.attempts > 0 ? 'bg-amber-400' : 'bg-slate-600';
    const pctColor = std.mastery >= 80 ? 'text-emerald-400' : std.mastery >= 60 ? 'text-cyan-400' : std.attempts > 0 ? 'text-amber-400' : 'text-slate-400';
    return `
      <div class="flex flex-col gap-1 py-1.5 border-b border-slate-800/70 last:border-b-0" data-standard-code="${escapeHtml(std.code)}">
        <div class="flex items-center justify-between gap-2 text-[11px]">
          <div class="min-w-0 flex items-center gap-1.5">
            <span class="font-mono font-extrabold text-cyan-300 shrink-0">${escapeHtml(std.code)}</span>
            <span class="text-slate-300 truncate" title="${escapeHtml(std.description)}">${escapeHtml(std.description)}</span>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            ${std.isDue ? `<span class="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/30">Due</span>` : ''}
            <span class="font-extrabold ${pctColor}">${std.mastery}%</span>
          </div>
        </div>
        ${renderProgressBar({
          value: std.mastery,
          min: 0,
          max: 100,
          ariaLabel: `${std.code} mastery`,
          valueText: std.isDue ? `${Math.max(0, Math.min(100, Number(std.mastery) || 0))}%, due for review` : undefined,
          trackClassName: 'w-full h-1.5 bg-slate-800 rounded-full overflow-hidden',
          fillClassName: `h-full ${barColor} rounded-full`
        })}
      </div>
    `;
  };
  return `
          <!-- Common Core Academic Mastery Breakdown (All 35 Standards, Reading & Math) -->
          <div id="insights-common-core-mastery" class="bg-surface-container rounded-3xl p-6 border-2 border-secondary-container card-shadow flex flex-col gap-5">
            <div class="flex items-center gap-3">
              <div class="w-12 h-12 rounded-2xl bg-secondary text-on-secondary flex items-center justify-center text-2xl shadow-sm shrink-0">
                ${renderIcon('psychology', { filled: true })}
              </div>
              <div>
                <h3 class="font-headline text-base sm:text-lg font-black text-inverse-surface">Common Core Mastery Breakdown</h3>
                <p class="text-xs text-on-surface-variant font-bold">Track all 35 Reading Foundations and Math &amp; Operations standards across Quest Map mini-games.</p>
              </div>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
              ${visibleHeroes.map((h) => {
                const currentDiff = h?.gameDifficulty || 'medium';
                const breakdown = store.getStandardsBreakdownForHero(h?.id);
                const tierStandardCount = [...new Set(
                  GRADE_LEVEL_GAMES.flatMap((g) => getStandardsForGame(g, currentDiff))
                )].length;
                return `
                  <div class="bg-[#121c2e] rounded-2xl p-4 border-2 border-slate-800 flex flex-col gap-3">
                    <div class="flex items-center justify-between gap-2">
                      <div class="flex items-center gap-2.5">
                        ${renderAccessibleImage({
                          src: h?.avatar,
                          fallbackSrc: KID_AVATARS[0].url,
                          decorative: true,
                          className: 'w-10 h-10 rounded-full border-2 border-emerald-400 object-cover'
                        })}
                        <div class="flex flex-col">
                          <span class="font-headline text-sm font-black text-white">${escapeHtml(h?.name)}</span>
                          <span class="text-[10px] text-slate-400 font-bold">${escapeHtml(h?.role)}</span>
                        </div>
                      </div>
                      <span class="text-[10px] font-black uppercase px-2.5 py-1 rounded-full ${
                        currentDiff === 'easy' ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40' :
                        currentDiff === 'hard' ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-400/40' :
                        'bg-amber-500/15 text-amber-300 border border-amber-400/40'
                      }">
                        ${currentDiff === 'easy' ? '🟢 Easy' : currentDiff === 'hard' ? '🔵 Hard' : '🟡 Medium'}
                      </span>
                    </div>

                    <details class="bg-[#0b121e] rounded-xl border border-slate-800 p-3" data-kid-standards-breakdown="${escapeHtml(h?.id)}">
                      <summary class="cursor-pointer list-none flex items-center justify-between gap-2 text-xs font-headline font-black text-white">
                        <span class="flex items-center gap-1.5">
                          ${renderIcon('monitoring', { className: 'text-base text-emerald-400' })}
                          Common Core Mastery (${breakdown.masteredCount}/${breakdown.totalCount} mastered)
                        </span>
                        <span class="text-[10px] font-bold text-cyan-300">${tierStandardCount} active in tier · View all ${breakdown.totalCount}</span>
                      </summary>
                      <div class="mt-3 grid grid-cols-1 gap-3 max-h-72 overflow-y-auto pr-1">
                        <div>
                          <div class="text-[10px] font-extrabold uppercase tracking-wider text-cyan-300 mb-1">
                            Reading Foundations (${breakdown.reading.length})
                          </div>
                          ${breakdown.reading.map(renderStandardRow).join('')}
                        </div>
                        <div>
                          <div class="text-[10px] font-extrabold uppercase tracking-wider text-amber-300 mb-1">
                            Math &amp; Operations (${breakdown.math.length})
                          </div>
                          ${breakdown.math.map(renderStandardRow).join('')}
                        </div>
                      </div>
                    </details>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
  `;
}

export function renderRexSection({ settings = {}, editingCompanionPhraseId = null } = {}) {
  const phrasesOpen = phrasesSectionOpen || Boolean(editingCompanionPhraseId);
  return `
        <section id="rex-companion-section" class="flex flex-col gap-6 animate-fade-in">
          <!-- Rex AI Companion Voice Persona -->
          <div class="bg-surface-container rounded-3xl p-6 border-2 border-primary/30 card-shadow flex flex-col gap-5">
            <div class="flex items-center gap-3">
              <div class="w-12 h-12 rounded-2xl bg-primary/20 text-primary border border-primary/40 flex items-center justify-center text-2xl shadow-xs">
                🦖
              </div>
              <div>
                <h3 class="font-headline text-base sm:text-lg font-black text-inverse-surface">Rex AI Companion Voice Persona</h3>
                <p class="text-xs text-on-surface-variant font-bold">Pick Rex's voice. Tap ▶ to hear it. Used everywhere Rex speaks and in Live Rex.</p>
              </div>
            </div>

            <div id="rex-voice-persona-grid" class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-3">
              ${(() => {
                const currentVoice = getRexVoicePersona(settings.rexVoice).id;
                return REX_VOICE_PERSONAS.map((v) => {
                  const isSelected = currentVoice === v.id;
                  return `
                  <div class="relative">
                    <button type="button" data-voice-id="${v.id}" aria-pressed="${isSelected}" class="rex-voice-select-btn w-full rounded-2xl p-3 flex flex-col items-center justify-center gap-1.5 border-2 transition-all active:scale-95 ${
                      isSelected ? 'bg-primary text-on-primary border-primary-container shadow-xs font-black' : 'bg-surface-container-high hover:bg-surface-bright text-inverse-surface border-surface-container-highest'
                    }">
                      ${renderIcon(v.icon, { className: 'text-2xl' })}
                      <span class="font-headline text-xs font-black">${v.label}</span>
                      <span class="text-[9px] text-center leading-tight ${isSelected ? 'text-on-primary/90' : 'text-on-surface-variant'}">${v.desc}</span>
                    </button>
                    <button type="button" data-rex-voice-preview="${v.id}" aria-label="Preview ${v.label} voice" title="Preview ${v.label}" class="rex-voice-preview-btn absolute top-1.5 right-1.5 w-7 h-7 rounded-full bg-surface-container-lowest/90 text-primary border border-primary/40 flex items-center justify-center text-xs font-black active:scale-90">▶</button>
                  </div>
                `;
                }).join('');
              })()}
            </div>
            <p class="text-[10px] text-on-surface-variant">${VOICE_COPY.OFFLINE_VOICE_HELP}</p>
          </div>

          <!-- Rex the Dino: chat rules, voice check (rules reach the server on their own) -->
          <div class="bg-surface-container rounded-3xl p-6 border-2 border-primary/40 card-shadow flex flex-col gap-5">
            <div class="flex items-center justify-between gap-3">
              <div class="flex items-center gap-3">
                <div class="w-12 h-12 rounded-2xl bg-primary/20 text-primary border-2 border-primary flex items-center justify-center text-2xl shadow-sm">🦖</div>
                <div>
                  <h3 class="font-headline text-base sm:text-lg font-black text-inverse-surface">Rex's Chat Rules</h3>
                  <p class="text-xs text-on-surface-variant font-bold">Rex checks these before every chat. Each change saves right away.</p>
                </div>
              </div>
              <span id="companion-rules-feedback" role="status" class="text-[10px] font-bold text-primary hidden"></span>
            </div>

            ${renderSettingControl('companionEnabled', settings)}
            ${renderSettingControl('rexAutoWake', settings)}

            <div class="bg-surface-container-high rounded-2xl p-5 border-2 border-secondary-container/60 flex flex-col gap-4">
              <div class="flex flex-col gap-1.5">
                ${renderSettingControl('bedtimeHour', settings)}
                ${renderBedtimeNote()}
              </div>
              <div class="pt-2 border-t border-surface-container-highest">${renderSettingControl('tone', settings)}</div>
              <div class="pt-2 border-t border-surface-container-highest">${renderSettingControl('maxDailyTurns', settings)}</div>
              <div class="pt-2 border-t border-surface-container-highest">${renderSettingControl('focusAreas', settings)}</div>

              <!-- 5. Link to single Household Blocked Topics editor in Story Controls -->
              <div id="rex-blocked-topics-callout" class="pt-2 border-t border-surface-container-highest">
                <div class="rounded-xl bg-surface-container border border-surface-container-highest px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div class="flex items-center gap-2.5 text-xs text-on-surface-variant font-bold">
                    ${renderIcon('info', { className: 'text-base text-secondary shrink-0' })}
                    <span>Household Blocked Topics are managed in Story Controls</span>
                  </div>
                  <button id="rex-open-story-controls-btn" type="button" class="px-3.5 py-2 min-h-[36px] rounded-xl bg-surface-container-high hover:bg-surface-bright border border-surface-container-highest hover:border-secondary/60 text-inverse-surface hover:text-secondary font-headline text-xs font-black transition-all active:scale-95">
                    Open Story Controls
                  </button>
                </div>
              </div>
            </div>

            <!-- Diagnostics / Test Button -->
            <div class="flex items-center justify-between pt-1">
              <span class="text-[11px] text-on-surface-variant italic">Test bidirectional voice audio to ensure microphone and speakers are functioning.</span>
              <button id="admin-test-rex-voice-btn" class="bg-secondary/20 hover:bg-secondary/30 text-secondary border border-secondary/40 font-headline text-xs font-black px-4 py-2.5 rounded-xl flex items-center gap-1.5 chunky-btn-sm active:scale-95 shadow-xs">
                ${renderIcon('record_voice_over', { className: 'text-base' })}
                <span>Test Live Rex Voice</span>
              </button>
            </div>
          </div>

          <details id="companion-phrases-section" class="group" ${phrasesOpen ? 'open' : ''}>
            <summary class="cursor-pointer select-none font-headline text-sm font-black text-inverse-surface flex items-center gap-2 bg-surface-container rounded-3xl p-4 border-2 border-surface-container-highest card-shadow">
              ${renderIcon('record_voice_over', { className: 'text-primary' })} Companion Phrases
              <span class="text-[10px] font-bold text-on-surface-variant">(tap to open)</span>
            </summary>
            <div class="mt-3">
          <!-- Companion Phrases Manager (Zero-Lag Tap-to-Speak Rotation) -->
          ${(() => {
            const companionPhrases = store.getCompanionPhrases ? store.getCompanionPhrases() : [];
            return `
              <div id="parent-companion-phrases-section" class="bg-surface-container rounded-3xl p-6 border-2 border-[#00d2d3]/40 card-shadow flex flex-col gap-5">
                <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div class="flex items-center gap-3">
                    <div class="w-12 h-12 rounded-2xl bg-[#00d2d3]/15 text-[#00d2d3] border border-[#00d2d3]/40 flex items-center justify-center text-2xl shadow-xs">
                      💬
                    </div>
                    <div>
                      <h3 class="font-headline text-base sm:text-lg font-black text-inverse-surface">Companion Phrases</h3>
                      <p class="text-xs text-on-surface-variant font-bold">Edit or add preset phrases spoken instantly when your child taps their floating companion widget. Use <code class="text-[#00d2d3]">{name}</code> to insert your child's name.</p>
                    </div>
                  </div>

                  <div class="flex flex-wrap items-center gap-2">
                    <span class="px-3 py-1 rounded-full text-[11px] font-headline font-black bg-[#10b981]/15 text-[#10b981] border border-[#10b981]/30">
                      ${companionPhrases.length} Active Phrases
                    </span>
                    <button id="parent-precache-phrases-btn" type="button" class="px-3 py-2 min-h-[44px] rounded-xl text-[11px] font-headline font-black bg-[#0f2334] hover:bg-[#16324a] text-[#00d2d3] border border-[#00d2d3]/40 flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer">
                      ${renderIcon('download', { className: 'text-sm' })}
                      <span>${VOICE_COPY.DOWNLOAD_OFFLINE_VOICES}</span>
                    </button>
                    <button id="parent-reset-phrases-btn" type="button" class="px-3 py-1.5 rounded-xl text-[11px] font-headline font-black bg-surface-container-high hover:bg-surface-bright text-on-surface-variant border border-surface-container-highest flex items-center gap-1 active:scale-95 transition-all cursor-pointer">
                      ${renderIcon('restart_alt', { className: 'text-sm' })}
                      <span>Reset Defaults</span>
                    </button>
                  </div>
                </div>

                <!-- Add New Phrase Form -->
                <div class="bg-surface-container-high rounded-2xl p-3.5 border border-surface-container-highest flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                  <select id="parent-new-phrase-category" aria-label="Phrase Category" class="bg-surface-container-lowest text-inverse-surface text-xs font-bold rounded-xl px-3 py-2.5 border border-surface-container-highest focus:border-[#00d2d3]">
                    <option value="encouragement">Encouragement</option>
                    <option value="playful">Playful</option>
                    <option value="hygiene">Hygiene</option>
                    <option value="habits">Habits</option>
                    <option value="kindness">Kindness</option>
                    <option value="calm">Calm</option>
                    <option value="custom">Custom</option>
                  </select>
                  <input
                    id="parent-new-phrase-input"
                    type="text"
                    aria-label="New companion phrase"
                    maxlength="220"
                    placeholder="Type a new companion phrase (e.g. Awesome job today, {name}!)..."
                    class="flex-1 bg-surface-container-lowest text-inverse-surface text-xs sm:text-sm font-semibold rounded-xl px-3.5 py-2.5 border border-surface-container-highest focus:border-[#00d2d3]"
                  />
                  <button
                    id="parent-add-phrase-btn"
                    type="button"
                    ${(store.getCompanionPhrases?.() || []).length >= MAX_COMPANION_PHRASES ? `disabled title="The list is full (${MAX_COMPANION_PHRASES} phrases). Delete one to add another." aria-disabled="true"` : ''}
                    class="disabled:opacity-50 px-4 py-2.5 rounded-xl bg-primary text-on-primary font-headline text-xs font-black border border-primary-container shadow-xs flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer"
                  >
                    ${renderIcon('add_circle', { className: 'text-sm' })}
                    <span>Add Phrase</span>
                  </button>
                </div>

                <!-- Scrollable Phrase List -->
                <div id="parent-phrases-list" class="max-h-80 overflow-y-auto pr-1 flex flex-col gap-2">
                  ${companionPhrases.map((phrase) => {
                    const isEditing = editingCompanionPhraseId === phrase.id;
                    return `
                      <div data-phrase-row="${escapeHtml(phrase.id)}" class="bg-surface-container-high rounded-2xl px-3.5 py-2.5 border border-surface-container-highest flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        ${isEditing ? `
                          <div class="flex-1 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                            <input
                              id="parent-edit-phrase-input"
                              type="text"
                              aria-label="Edit companion phrase"
                              maxlength="220"
                              value="${escapeHtml(phrase.text)}"
                              class="flex-1 bg-surface-container-lowest text-inverse-surface text-xs sm:text-sm font-semibold rounded-xl px-3 py-2 border border-[#00d2d3]"
                            />
                            <div class="flex items-center gap-1.5">
                              <button id="parent-save-edit-phrase-btn" data-phrase-id="${escapeHtml(phrase.id)}" type="button" class="px-3 py-1.5 rounded-xl bg-[#10b981] text-slate-950 font-headline text-xs font-black active:scale-95 cursor-pointer">
                                Save
                              </button>
                              <button id="parent-cancel-edit-phrase-btn" type="button" class="px-3 py-1.5 rounded-xl bg-surface-container-lowest text-on-surface-variant font-headline text-xs font-bold border border-surface-container-highest active:scale-95 cursor-pointer">
                                Cancel
                              </button>
                            </div>
                          </div>
                        ` : `
                          <div class="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
                            <span class="px-2 py-0.5 rounded-lg text-[10px] font-black uppercase bg-[#09141e] text-[#ffb961] border border-[#ffb961]/30 shrink-0">
                              ${escapeHtml(phrase.category || 'phrase')}
                            </span>
                            <span class="text-xs sm:text-sm font-semibold text-inverse-surface break-words">
                              ${escapeHtml(phrase.text)}
                            </span>
                          </div>
                          <div class="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                            ${renderIconButton({
                              icon: 'volume_up',
                              label: `Preview phrase: ${String(phrase.text || '').slice(0, 60)}`,
                              title: 'Preview Voice',
                              className: 'parent-preview-phrase-btn w-8 h-8 rounded-xl bg-[#09141e] hover:bg-[#0f2334] text-[#00d2d3] border border-[#00d2d3]/30 flex items-center justify-center active:scale-95 transition-all cursor-pointer',
                              attrs: { 'data-phrase-text': phrase.text },
                              iconClass: 'text-sm'
                            })}
                            ${renderIconButton({
                              icon: 'edit',
                              label: `Edit phrase: ${String(phrase.text || '').slice(0, 60)}`,
                              title: 'Edit Phrase',
                              className: 'parent-edit-phrase-btn w-8 h-8 rounded-xl bg-surface-container-lowest hover:bg-surface-bright text-inverse-surface border border-surface-container-highest flex items-center justify-center active:scale-95 transition-all cursor-pointer',
                              attrs: { 'data-phrase-id': phrase.id },
                              iconClass: 'text-sm'
                            })}
                            ${renderIconButton({
                              icon: 'delete',
                              label: `Delete phrase: ${String(phrase.text || '').slice(0, 60)}`,
                              title: 'Delete Phrase',
                              className: 'parent-delete-phrase-btn w-8 h-8 rounded-xl bg-surface-container-lowest hover:bg-red-500/20 text-amber-400 hover:text-red-400 border border-surface-container-highest flex items-center justify-center active:scale-95 transition-all cursor-pointer',
                              attrs: { 'data-phrase-id': phrase.id },
                              iconClass: 'text-sm'
                            })}
                          </div>
                        `}
                      </div>
                    `;
                  }).join('')}
                </div>
              </div>
            `;
          })()}
            </div>
          </details>
        </section>
  `;
}

// Kept across the panel's full re-renders: what the parent typed, and the last answer.
let battleVideoDraft = '';
let battleVideoNote = null; // { text, bad }
let battleVideoChecking = false;

// The brushing song videos: add a YouTube link, or take a song off the list.
function renderBattleVideoList(settings) {
  const videos = resolveBattleVideos(settings.battleVideos);
  const full = videos.length >= MAX_BATTLE_VIDEOS;
  const missingStarter = STARTER_BATTLE_VIDEOS.some((s) => !videos.some((v) => v.id === s.id));
  const note = battleVideoNote;
  return `
              <div id="battle-video-list-section" class="flex flex-col gap-3">
                <div class="flex flex-col gap-0.5">
                  <h4 class="text-xs font-black text-inverse-surface">Brushing songs (${videos.length} of ${MAX_BATTLE_VIDEOS})</h4>
                  <p class="text-xs text-on-surface-variant">Each battle plays one of these at random, and not the same one twice in a row.</p>
                </div>
                ${videos.length ? `
                <ul class="flex flex-col gap-2">
                  ${videos.map((v) => `
                  <li class="flex items-center gap-3 bg-surface-container-high rounded-2xl p-2 border border-surface-container-highest">
                    <img src="https://i.ytimg.com/vi/${v.id}/mqdefault.jpg" alt="" loading="lazy" width="80" height="45" class="w-20 h-[45px] rounded-xl object-cover bg-surface-container-lowest shrink-0" />
                    <a href="https://www.youtube.com/watch?v=${v.id}" target="_blank" rel="noopener noreferrer" class="flex-1 min-w-0 min-h-[44px] flex items-center text-xs font-bold text-inverse-surface hover:underline break-words">${escapeHtml(v.title)}<span class="sr-only"> (opens YouTube)</span></a>
                    ${renderIconButton({
                      icon: 'delete',
                      label: `Remove ${v.title}`,
                      title: 'Remove song',
                      className: 'battle-video-remove-btn w-11 h-11 rounded-xl shrink-0 bg-surface-container-lowest hover:bg-red-500/20 text-on-surface-variant hover:text-red-400 border border-surface-container-highest flex items-center justify-center active:scale-95 transition-all cursor-pointer',
                      attrs: { 'data-battle-video-id': v.id },
                      iconClass: 'text-lg'
                    })}
                  </li>`).join('')}
                </ul>` : '<p class="text-xs font-bold text-on-surface-variant bg-surface-container-high rounded-2xl p-3">No songs on the list. Battles play the built-in beat.</p>'}
                <form id="battle-video-add-form" class="flex flex-col gap-1.5">
                  <label for="battle-video-link" class="text-xs font-black text-inverse-surface">Add a YouTube link</label>
                  <div class="flex gap-2">
                    <input id="battle-video-link" type="text" inputmode="url" autocomplete="off" maxlength="300" placeholder="https://youtu.be/..." value="${escapeHtml(battleVideoDraft)}" aria-describedby="battle-video-note" ${note?.bad ? 'aria-invalid="true"' : ''} ${full ? 'disabled' : ''} class="flex-1 min-w-0 min-h-[44px] bg-surface-container-lowest border-2 border-surface-container-highest focus:border-primary rounded-xl px-3 text-sm font-bold text-inverse-surface disabled:opacity-50" />
                    <button id="battle-video-add-btn" type="submit" ${full || battleVideoChecking ? 'disabled' : ''} class="min-h-[44px] px-4 rounded-xl bg-primary text-on-primary font-headline text-sm font-black chunky-btn-sm active:scale-95 disabled:opacity-50">${battleVideoChecking ? 'Checking...' : 'Add song'}</button>
                  </div>
                  <p id="battle-video-note" role="status" class="text-xs font-bold ${note?.bad ? 'text-rose-300' : 'text-primary'}">${escapeHtml(note?.text || (full ? 'The list is full. Remove a song to add another.' : ''))}</p>
                </form>
                ${missingStarter && !full ? '<button id="battle-video-starters-btn" type="button" class="self-start min-h-[44px] px-4 rounded-xl bg-surface-container-high hover:bg-surface-bright border border-surface-container-highest text-inverse-surface font-headline text-xs font-black active:scale-95">Put the starter songs back</button>' : ''}
                <p class="text-xs text-on-surface-variant">Watch a video yourself before you add it. If a tablet has YouTube Restricted Mode on, YouTube may block some videos there. The battle then tries the next song.</p>
              </div>`;
}

const savedBattleVideos = () => resolveBattleVideos(store.getState()?.parentSettings?.battleVideos);

function saveBattleVideos(videos, text) {
  battleVideoNote = { text, bad: false };
  store.updateParentSettings({ battleVideos: resolveBattleVideos(videos) });
}

// Shows the current draft, note and busy state without waiting for a save.
function refreshBattleVideoForm() {
  store.notify(['parent_portal']);
}

async function addBattleVideo(text) {
  if (battleVideoChecking) return;
  battleVideoDraft = text;
  const fail = (message) => {
    battleVideoNote = { text: message, bad: true };
    refreshBattleVideoForm();
  };
  const id = parseYouTubeVideoId(text);
  if (!id) return fail("That isn't a link to a YouTube video. In YouTube, tap Share, then Copy link.");
  if (savedBattleVideos().some((v) => v.id === id)) return fail('That song is already on the list.');
  battleVideoChecking = true;
  battleVideoNote = null;
  refreshBattleVideoForm();
  const found = await lookUpYouTubeVideo(id);
  battleVideoChecking = false;
  if (found.status === 'missing') return fail("YouTube can't find that video. It may be private or deleted.");
  if (found.status === 'blocked') return fail("That video isn't allowed to play inside other apps. Please pick another one.");
  battleVideoDraft = '';
  const title = found.title || 'YouTube video';
  // Read the list again: it may have changed on another device during the check.
  const videos = savedBattleVideos();
  if (videos.length >= MAX_BATTLE_VIDEOS) return fail('The list is full. Remove a song to add another.');
  saveBattleVideos([...videos, { id, title }], found.status === 'ok'
    ? `Added: ${title}`
    : "Added, but YouTube couldn't be reached to check it.");
}

function bindBattleVideoList() {
  const input = document.getElementById('battle-video-link');
  input?.addEventListener('input', () => { battleVideoDraft = input.value; });
  document.getElementById('battle-video-add-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    Sound.click();
    addBattleVideo(input?.value || '');
  });
  document.querySelectorAll('.battle-video-remove-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-battle-video-id');
      const videos = savedBattleVideos();
      const gone = videos.find((v) => v.id === id);
      if (!gone) return;
      Sound.click();
      saveBattleVideos(videos.filter((v) => v.id !== id), `Removed: ${gone.title}`);
    });
  });
  document.getElementById('battle-video-starters-btn')?.addEventListener('click', () => {
    Sound.click();
    saveBattleVideos([...savedBattleVideos(), ...STARTER_BATTLE_VIDEOS], 'The starter songs are back.');
  });
}

/**
 * Dental routine settings (Toothbrush Battle Length, Camera Brushing Sensitivity,
 * Auto-Timers, Brushing Song Video, Song Intro Delay, and Floss & Mouthwash Reminders)
 * rendered inside Family & Habits -> Tasks & Routines.
 */
export function renderDentalRoutinesSection({ heroes = [], settings = {} } = {}) {
  return `
          <!-- Toothbrush AR Battle Duration Slider -->
          <div id="dental-routines-settings" class="bg-surface-container rounded-3xl p-6 border-2 border-surface-container-highest card-shadow flex flex-col gap-5">
            <div class="flex flex-col gap-1">
              <h3 class="font-headline text-base font-black text-inverse-surface">Toothbrush Battle Length</h3>
              <p class="text-xs text-on-surface-variant font-medium">The default for every boss. A boss you craft in the Studio keeps the length you picked for it.</p>
            </div>

            ${renderSettingControl('arBattleDuration', settings, { hideLabel: true })}

            <div class="pt-3 border-t border-surface-container-highest">
              ${renderSettingControl('motionSensitivity', settings)}
            </div>

            <div class="pt-3 border-t border-surface-container-highest">
              ${renderSettingControl('timerMode', settings)}
            </div>

            <div class="pt-3 border-t border-surface-container-highest flex flex-col gap-4">
              ${renderSettingControl('battleVideoEnabled', settings)}
              ${renderSettingControl('battleVideoIntroDelaySec', settings)}
              ${renderBattleVideoList(settings)}
            </div>
          </div>

          <!-- Floss & Mouthwash Daily Reminders (Per Kid) -->
          <div class="bg-surface-container rounded-3xl p-6 border-2 border-surface-container-highest card-shadow flex flex-col gap-5">
            <div class="flex items-center gap-3">
              <div class="w-12 h-12 rounded-2xl bg-primary/20 text-primary border border-primary/40 flex items-center justify-center text-2xl shadow-xs">
                ${renderIcon('health_and_safety', { filled: true })}
              </div>
              <div>
                <h3 class="font-headline text-base sm:text-lg font-black text-inverse-surface">Floss & Mouthwash Reminders</h3>
                <p class="text-xs text-on-surface-variant font-bold">Pick which kids need a reminder today. Floss reminders show before the Toothbrush Battle starts; mouthwash reminders show right after it's won.</p>
              </div>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
              ${heroes.map((h) => {
                const flossOn = store.isHygieneReminderActive(h.id, 'floss');
                const mouthwashOn = store.isHygieneReminderActive(h.id, 'mouthwash');
                return `
                  <div class="bg-surface-container-high rounded-2xl p-4 border-2 border-surface-container-highest flex flex-col gap-3">
                    <div class="flex items-center gap-2.5">
                      ${renderAccessibleImage({
                        src: h.avatar,
                        fallbackSrc: KID_AVATARS[0].url,
                        decorative: true,
                        className: 'w-10 h-10 rounded-full border-2 border-primary object-cover'
                      })}
                      <div class="flex flex-col">
                        <span class="font-headline text-sm font-black text-inverse-surface">${escapeHtml(h.name)}</span>
                        <span class="text-[10px] text-on-surface-variant font-bold">Today's Reminders</span>
                      </div>
                    </div>

                    <div class="grid grid-cols-2 gap-2">
                      ${renderToggleButton({
                        pressed: Boolean(flossOn),
                        dataAttrs: { 'data-kid-id': h.id, 'data-reminder-type': 'floss' },
                        ariaLabel: `Floss reminder for ${h.name}`,
                        className: `hygiene-reminder-toggle-btn rounded-xl p-2.5 flex flex-col items-center justify-center gap-1 border-2 transition-all ${
                          flossOn ? 'bg-primary text-on-primary border-primary-container shadow-xs font-black' : 'bg-surface-container hover:bg-surface-bright text-on-surface-variant border-surface-container-highest'
                        }`,
                        content: `
                        ${renderIcon('health_and_safety', { className: 'text-lg', filled: true })}
                        <span class="text-[11px] font-headline font-black">Floss${flossOn ? ' ✓' : ''}</span>
                      `
                      })}

                      ${renderToggleButton({
                        pressed: Boolean(mouthwashOn),
                        dataAttrs: { 'data-kid-id': h.id, 'data-reminder-type': 'mouthwash' },
                        ariaLabel: `Mouthwash reminder for ${h.name}`,
                        className: `hygiene-reminder-toggle-btn rounded-xl p-2.5 flex flex-col items-center justify-center gap-1 border-2 transition-all ${
                          mouthwashOn ? 'bg-secondary text-on-secondary border-secondary-container shadow-xs font-black' : 'bg-surface-container hover:bg-surface-bright text-on-surface-variant border-surface-container-highest'
                        }`,
                        content: `
                        ${renderIcon('water_drop', { className: 'text-lg', filled: true })}
                        <span class="text-[11px] font-headline font-black">Mouthwash${mouthwashOn ? ' ✓' : ''}</span>
                      `
                      })}
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
  `;
}

let selectedBedtimeNarratorHeroId = null;

export function getSelectedBedtimeNarratorHeroId() {
  return selectedBedtimeNarratorHeroId;
}

export function setSelectedBedtimeNarratorHeroId(heroId) {
  selectedBedtimeNarratorHeroId = heroId ? String(heroId) : null;
}

/**
 * Bedtime AI Storybook Narrator Voice picker, rendered inside Safety & Screen Time -> Story Controls.
 */
export function renderBedtimeNarratorSection({ selectedHeroId = selectedBedtimeNarratorHeroId } = {}) {
  const state = store.getState();
  const heroes = (state.heroes || []).filter((h) => h && h.id);
  const selectedHero = (selectedHeroId ? heroes.find((h) => h.id === selectedHeroId) : null)
    || store.getSelectedHero?.()
    || state.selectedHero
    || heroes[0]
    || null;
  const targetHeroId = selectedHero?.id || '';
  const targetHeroName = selectedHero?.name || '';
  const showChildPicker = heroes.length > 1;
  const selectedVoicePetId = store.getBedtimeNarratorPetId(targetHeroId || null) || '';
  const eligibleCustomPets = customPetsForHero(state.customPets, selectedHero);
  const targetHeroPetId = String(selectedHero?.activePetId || '1');
  const activePet = [...PETS_DATABASE, ...eligibleCustomPets].find((p) => String(p.id) === targetHeroPetId);
  // "Match Active Companion" plays the voice of the pet this child has out now.
  const sampleName = (opt) => (opt.id ? opt.name : activePet?.shortName || activePet?.name || 'Rex');
  const options = [
    { id: '', emoji: '🔄', name: 'Match Active Companion', desc: 'Default' },
    ...PETS_DATABASE.map(p => ({ id: p.id, emoji: p.emoji || '🦖', name: p.shortName || p.name, desc: p.archetype || '' })),
    ...eligibleCustomPets.map(p => {
      const arch = normalizePetArchetype(p);
      const archMeta = PET_ARCHETYPES[arch] || PET_ARCHETYPES.dino;
      return {
        id: String(p.id),
        emoji: p.emoji || archMeta.emoji,
        avatar: sanitizeAvatarUrl(p.avatar),
        name: p.shortName || p.name,
        desc: arch,
        isCustom: true
      };
    })
  ];
  return `
          <!-- Bedtime AI Storybook Narrator Voice -->
          <div id="bedtime-narrator-voice-card" class="bg-surface-container rounded-3xl p-6 border-2 border-primary/30 card-shadow flex flex-col gap-5">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div class="flex items-center gap-3 min-w-0">
                <div class="w-12 h-12 rounded-2xl bg-primary/20 text-primary border border-primary/40 flex items-center justify-center text-2xl shadow-xs shrink-0">
                  📖
                </div>
                <div class="min-w-0">
                  <h3 class="font-headline text-base sm:text-lg font-black text-inverse-surface">Bedtime Storybook Narrator Voice${!showChildPicker && targetHeroName ? ` — ${escapeHtml(targetHeroName)}` : ''}</h3>
                  <p class="text-xs text-on-surface-variant font-bold">Choose which companion voice reads ${targetHeroName ? `${escapeHtml(targetHeroName)}'s` : 'bedtime'} stories aloud, regardless of which pet they currently have active.</p>
                </div>
              </div>
              ${showChildPicker ? `
                <div id="bedtime-narrator-kid-pill-bar" class="flex items-center flex-wrap gap-2 shrink-0" role="group" aria-label="Select child for bedtime narrator voice">
                  ${heroes.map((h) => {
                    const isActive = h.id === targetHeroId;
                    return `
                      <button
                        type="button"
                        data-bedtime-narrator-hero-id="${escapeHtml(h.id)}"
                        aria-pressed="${isActive ? 'true' : 'false'}"
                        class="bedtime-narrator-kid-pill min-h-[44px] px-4 py-2 rounded-full text-xs font-headline transition-all active:scale-95 cursor-pointer ${
                          isActive
                            ? 'bg-primary text-on-primary font-black shadow-xs'
                            : 'bg-surface-container-high hover:bg-surface-bright text-inverse-surface border border-surface-container-highest font-bold'
                        }"
                      >
                        ${escapeHtml(h.name || 'Hero')}
                      </button>
                    `;
                  }).join('')}
                </div>
              ` : ''}
            </div>

            <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
              ${options.map(opt => {
                const isSelected = selectedVoicePetId === opt.id;
                return `
                  <div class="flex flex-col gap-1.5">
                    <button type="button" data-bedtime-voice-pet-id="${escapeHtml(opt.id)}" data-bedtime-voice-hero-id="${escapeHtml(targetHeroId)}" aria-pressed="${isSelected ? 'true' : 'false'}" class="bedtime-voice-select-btn flex-1 min-h-[44px] rounded-2xl p-3 flex flex-col items-center justify-center gap-1 border-2 transition-all active:scale-95 ${
                      isSelected ? 'bg-primary text-on-primary border-primary-container shadow-xs font-black' : 'bg-surface-container-high hover:bg-surface-bright text-inverse-surface border-surface-container-highest'
                    }">
                      ${opt.isCustom && opt.avatar
                        ? `<img src="${escapeHtml(opt.avatar)}" alt="${escapeHtml(opt.name)}" class="w-8 h-8 rounded-full object-cover border border-cyan-400/50" />`
                        : `<span class="text-2xl">${escapeHtml(opt.emoji)}</span>`
                      }
                      <span class="font-headline text-[11px] font-black text-center leading-tight">${escapeHtml(opt.name)}</span>
                      <span class="text-[9px] text-center leading-tight capitalize ${isSelected ? 'text-on-primary/90' : 'text-on-surface-variant'}">${escapeHtml(opt.desc)}</span>
                    </button>
                    <button type="button" data-bedtime-voice-preview="${escapeHtml(opt.id || targetHeroPetId)}" data-voice-name="${escapeHtml(sampleName(opt))}" aria-label="Hear ${escapeHtml(sampleName(opt))}" class="bedtime-voice-preview-btn min-h-[44px] rounded-2xl px-3 flex items-center justify-center gap-1.5 bg-surface-container-highest hover:bg-surface-bright text-inverse-surface text-xs font-black active:scale-95 cursor-pointer">
                      ${renderIcon('volume_up', { className: 'text-base' })}
                      <span data-voice-preview-label>Hear it</span>
                    </button>
                  </div>
                  `;
              }).join('')}
            </div>
          </div>
  `;
}

// ---- listeners -------------------------------------------------------------

let rexRulesTimer = null;
let feedbackFn = null;
let savedLabelFn = () => 'Saved';

/**
 * Sends Rex's chat rules to the server copy (the Cloud Function the chat
 * fallback reads) shortly after a change. Several taps in a row send once.
 */
export function scheduleRexRulesSync({ delayMs = 1500 } = {}) {
  clearTimeout(rexRulesTimer);
  return new Promise((resolve) => {
    rexRulesTimer = setTimeout(async () => {
      rexRulesTimer = null;
      resolve(await syncRexRulesNow());
    }, delayMs);
  });
}

export async function syncRexRulesNow() {
  const state = store.getState();
  const householdCode = state.household?.syncCode || '';
  const heroes = (state.heroes || []).filter((h) => h && h.id);
  const results = await Promise.all(heroes.map((h) =>
    cloudFunctionsService.updateCompanionSettings({
      householdCode,
      heroId: h.id,
      settings: store.getCompanionRules(h.id)
    }).catch(() => null)
  ));
  const anyCloud = results.some((r) => r && r.status === 'success');
  if (feedbackFn) feedbackFn('companion-rules-feedback', anyCloud ? '✓ Rules saved' : `✓ Rules ${savedLabelFn()}`);
  return anyCloud;
}

function saveSchemaSetting(entry, value) {
  Sound.click();
  if (entry.key === 'rexAutoWake') store.setRexAutoWake(value);
  else if (entry.key === 'rexVoice') store.setRexVoicePersona(value);
  else store.updateParentSettings({ [entry.key]: value });
  if (entry.rexRule) scheduleRexRulesSync();
}

/**
 * Binds every schema control currently rendered in the active Parent Portal tab
 * and remembers the Companion Phrases disclosure state.
 * @param {{ flashFeedback?: Function, savedLabel?: Function }} helpers
 */
export function bindSettingsTab({ flashFeedback = null, savedLabel = null } = {}) {
  if (flashFeedback) feedbackFn = flashFeedback;
  if (savedLabel) savedLabelFn = savedLabel;

  const phrases = document.getElementById('companion-phrases-section');
  if (phrases) phrases.addEventListener('toggle', () => { phrasesSectionOpen = phrases.open; });

  const settingsApplyUpdateBtn = document.getElementById('settings-apply-update-btn');
  if (settingsApplyUpdateBtn) {
    settingsApplyUpdateBtn.addEventListener('click', () => {
      Sound.click();
      applyPendingUpdate();
    });
  }

  bindBattleVideoList();

  document.querySelectorAll('[data-setting-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const entry = getSettingSchema(btn.getAttribute('data-setting-toggle'));
      if (!entry) return;
      saveSchemaSetting(entry, !currentValue(entry));
    });
  });

  for (const section of SETTINGS_SECTIONS) {
    for (const entry of settingsInSection(section.id)) {
      if (entry.type === 'toggle' || !entry.ui?.dataAttr) continue;
      document.querySelectorAll(`[${entry.ui.dataAttr}][data-setting-key="${entry.key}"]`).forEach((btn) => {
        btn.addEventListener('click', () => {
          const v = parseOptionValue(entry, btn.getAttribute(entry.ui.dataAttr));
          if (v === undefined) return;
          if (entry.type === 'multi') {
            const cur = currentValue(entry);
            saveSchemaSetting(entry, cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v]);
          } else if (v !== currentValue(entry)) {
            saveSchemaSetting(entry, v);
          }
        });
      });
    }
  }
}

export { describeLastSeen };
