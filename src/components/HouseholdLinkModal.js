import { store } from '../state/store.js';
import { PARENT_INVITES_ENABLED } from '../config/parentInvites.js';
import { Sound } from '../audio/sfx.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import {
  announceStatus,
  statusLiveRegionAttrs,
  alertLiveRegionAttrs
} from '../utils/ariaControls.js';
import { firebaseAuth } from '../services/firebaseAuthService.js';
import { firestoreSync, isQuotaExhaustedGlobal } from '../services/firestoreSyncService.js';
import { persistentLink } from '../services/persistentLinkService.js';
import { reportError } from '../services/telemetryService.js';
import { ledgerClient } from '../services/ledgerClient.js';
import { renderIcon, renderIconButton } from '../utils/icon.js';
import { modalDialogAttrs } from '../utils/modalDialogA11y.js';
import { renderFormField } from '../utils/formFieldHelpers.js';
import { usableHouseholdCode } from '../utils/householdHeuristics.js';
import { attachTwoTapConfirm } from '../utils/twoTapConfirm.js';
import {
  renderParentAuthPanel,
  attachParentAuthPanelListeners
} from './parentAuthPanel.js';
import { INVITE_COPY } from '../utils/userFacingCopy.js';

const HOUSEHOLD_AUTH_PANEL_IDS = {
  tablistId: 'household-auth-tablist',
  googleTabId: 'household-tab-google',
  emailTabId: 'household-tab-email',
  googlePanelId: 'household-tabpanel-google',
  emailPanelId: 'household-tabpanel-email',
  googleBtnId: 'auth-google-signin-btn',
  emailFormId: 'household-email-form',
  emailInputId: 'household-email-input',
  passwordInputId: 'household-password-input',
  togglePasswordBtnId: 'household-toggle-password-btn',
  submitBtnId: 'household-email-submit-btn',
  modeSignUpBtnId: 'household-mode-signup-btn',
  modeResetBtnId: 'household-mode-reset-btn',
  modeSignInBtnId: 'household-mode-signin-btn',
  errorBannerId: 'household-auth-error'
};

let isHouseholdModalOpen = false;
let activeInviteState = null; // { token, expiresAtMs, error, status }
let householdAuthTab = 'google'; // 'google' | 'email'
let householdEmailMode = 'signin'; // 'signin' | 'signup' | 'reset'
let householdAuthError = '';
let householdAuthSuccess = '';
let householdDraftEmail = '';
let isHouseholdAuthLoading = false;
let isCreateHouseholdOpen = false;
let createHouseholdDraftName = '';
let isCreateHouseholdLoading = false;
let createHouseholdError = '';
let createHouseholdSuccess = '';
let householdVerifyFeedback = '';
let householdVerifyTone = 'info'; // 'info' | 'success' | 'error'
let isHouseholdVerifyLoading = false;
let isRetryingCloudLink = false;
// Keeps the "Switch or Create Household" disclosure as the user left it across re-renders.
let switchCreateDisclosureOpen = false;

export function setHouseholdLinkModalState(next = {}) {
  if (typeof next.isOpen === 'boolean') isHouseholdModalOpen = next.isOpen;
  if (typeof next.authTab === 'string') householdAuthTab = next.authTab;
  if (typeof next.emailMode === 'string') householdEmailMode = next.emailMode;
  if (typeof next.authError === 'string') householdAuthError = next.authError;
  if (typeof next.authSuccess === 'string') householdAuthSuccess = next.authSuccess;
  if (typeof next.draftEmail === 'string') householdDraftEmail = next.draftEmail;
  if (typeof next.isLoading === 'boolean') isHouseholdAuthLoading = next.isLoading;
  if (typeof next.isCreateOpen === 'boolean') isCreateHouseholdOpen = next.isCreateOpen;
  if (typeof next.createDraftName === 'string') createHouseholdDraftName = next.createDraftName;
  if (typeof next.isCreateLoading === 'boolean') isCreateHouseholdLoading = next.isCreateLoading;
  if (typeof next.createError === 'string') createHouseholdError = next.createError;
  if (typeof next.createSuccess === 'string') createHouseholdSuccess = next.createSuccess;
  if (typeof next.verifyFeedback === 'string') householdVerifyFeedback = next.verifyFeedback;
  if (typeof next.verifyTone === 'string') householdVerifyTone = next.verifyTone;
  if (typeof next.isVerifyLoading === 'boolean') isHouseholdVerifyLoading = next.isVerifyLoading;
}

export function renderHouseholdLinkModal() {
  if (!isHouseholdModalOpen || !store.isParentUnlocked()) {
    isHouseholdModalOpen = false;
    return '';
  }

  const state = store.getState();
  const household = state.household;
  const parentUser = household.parentUser && !household.parentUser.isAnonymous ? household.parentUser : null;
  const hasLinkedParentAccount = Boolean(parentUser);
  const isParentEmailUnverified = Boolean(parentUser?.email && parentUser?.emailVerified === false);
  const linkSession = persistentLink.getSession();
  const isPersistentLinked = persistentLink.isLinked();
  const linkSyncState = typeof persistentLink.getLinkSyncState === 'function'
    ? persistentLink.getLinkSyncState()
    : null;
  const sessionSyncStatus = linkSession?.cloudSyncStatus || null;
  const effectiveLinkSyncStatus = isRetryingCloudLink
    ? 'pending'
    : (sessionSyncStatus === 'pending' || sessionSyncStatus === 'failed'
        ? sessionSyncStatus
        : (!isPersistentLinked && linkSyncState?.status === 'failed'
            ? 'failed'
            : (isPersistentLinked ? 'linked' : 'idle')));
  const effectiveLinkSyncError = linkSession?.cloudSyncError || (effectiveLinkSyncStatus === 'failed' ? linkSyncState?.error : '') || '';
  const activeAuthError = householdAuthError || store.getAuthError();
  const heroes = Array.isArray(state.heroes) ? state.heroes : [];
  const heroCount = heroes.length;
  const heroNames = heroes.map((h) => h?.name).filter(Boolean);
  const heroNamesSummary = heroNames.length > 0
    ? ` (${escapeHtml(heroNames.slice(0, 4).join(', '))}${heroNames.length > 4 ? ', ...' : ''})`
    : '';
  const heroCountPhrase = `${heroCount} local ${heroCount === 1 ? 'hero' : 'heroes'}${heroNamesSummary}`;
  const parentDisplayName = parentUser ? (parentUser.displayName || parentUser.email || 'Parent Admin') : '';
  const activeSyncCode = usableHouseholdCode(household.syncCode);
  const resolvedCreateDraftName = createHouseholdDraftName || household.name || 'The Hero Family';

  return `
    <div id="household-modal-backdrop" class="fixed inset-0 bg-background/85 backdrop-blur-md z-50 flex items-center justify-center p-4 overflow-y-auto animate-fade-in select-none">
      <div ${modalDialogAttrs('household-link', 'household-link-modal-title')} class="bg-surface-container border-4 border-primary rounded-3xl p-5 sm:p-6 max-w-md w-full max-h-[90vh] overflow-y-auto card-shadow-lg flex flex-col gap-4 relative my-auto">
        
        <!-- Header -->
        <div class="flex justify-between items-center border-b-2 border-surface-container-highest pb-3">
          <div class="flex items-center gap-2">
            ${renderIcon('sync', { className: 'text-primary text-2xl', filled: true })}
            <h2 id="household-link-modal-title" class="font-headline text-xl font-black text-inverse-surface">Household Cloud Sync</h2>
          </div>
          ${renderIconButton({ icon: 'close', label: 'Close Household Cloud Sync', id: 'household-modal-close', className: 'text-on-surface-variant hover:text-error text-2xl p-1' })}
        </div>

        <!-- Parent Account Section -->
        <div class="bg-surface-container-high p-4 rounded-2xl border border-surface-container-highest flex flex-col gap-3">
          <div class="flex justify-between items-center">
            <span class="text-xs font-black uppercase text-secondary">Parent Account</span>
            ${
              effectiveLinkSyncStatus === 'linked'
                ? `<span class="bg-primary/20 text-primary text-[9px] font-black uppercase px-2 py-0.5 rounded-full border border-primary/40 flex items-center gap-1">
                     <span class="w-1.5 h-1.5 rounded-full bg-primary animate-pulse"></span>
                     Auto-Synced
                   </span>`
                : effectiveLinkSyncStatus === 'pending'
                  ? `<span class="bg-amber-500/20 text-amber-300 text-[9px] font-black uppercase px-2 py-0.5 rounded-full border border-amber-400/40 flex items-center gap-1">
                       ${renderIcon('sync', { className: 'text-[11px] animate-spin' })}
                       Linking...
                     </span>`
                  : effectiveLinkSyncStatus === 'failed'
                    ? `<span class="bg-rose-500/20 text-rose-300 text-[9px] font-black uppercase px-2 py-0.5 rounded-full border border-rose-400/40 flex items-center gap-1">
                         ${renderIcon('warning', { className: 'text-[11px]' })}
                         Link Paused
                       </span>`
                    : `<span class="bg-surface-container-lowest text-on-surface-variant text-[9px] font-bold px-2 py-0.5 rounded-full">
                         This Device
                       </span>`
            }
          </div>
          
          ${
            hasLinkedParentAccount
              ? `
            <div class="flex flex-col gap-2.5">
              <div class="flex items-center justify-between">
                <div class="flex items-center gap-3">
                  <div class="w-10 h-10 rounded-full overflow-hidden border-2 border-primary shadow-xs shrink-0">
                    ${
                      parentUser.photoURL
                        ? `<img class="w-full h-full object-cover" src="${escapeHtml(safeImageUrl(parentUser.photoURL))}" alt="User Avatar" />`
                        : `<div class="w-full h-full bg-primary text-on-primary flex items-center justify-center font-black">${escapeHtml((parentUser.displayName || 'P')[0])}</div>`
                    }
                  </div>
                  <div class="flex flex-col truncate">
                    <span class="font-headline text-xs font-black text-inverse-surface truncate">${escapeHtml(parentUser.displayName || 'Parent Admin')}</span>
                    <span class="text-[10px] text-on-surface-variant font-bold truncate">${escapeHtml(parentUser.email || 'Cloud Account Linked')}</span>
                  </div>
                </div>

                <button id="auth-signout-btn" type="button" class="bg-surface-container-lowest text-error font-headline text-[10px] font-bold px-3 py-1.5 rounded-lg border border-error/30 hover:bg-error/10 active:scale-95 shrink-0">
                  Sign Out
                </button>
              </div>

              ${isParentEmailUnverified ? `
                <div
                  id="household-email-verification-banner"
                  class="bg-secondary/10 border border-secondary/40 rounded-xl p-3 flex flex-col gap-2 text-left"
                >
                  <div class="flex items-start gap-2">
                    <div aria-hidden="true" class="mt-0.5 shrink-0 text-secondary">
                      <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" viewBox="0 0 24 24">
                        <rect height="16" rx="2" width="20" x="2" y="4"></rect>
                        <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"></path>
                      </svg>
                    </div>
                    <div class="flex-1 min-w-0">
                      <span class="font-headline text-[11px] font-black text-inverse-surface block leading-snug">Email verification pending</span>
                      <p class="text-[10px] text-on-surface-variant font-medium leading-snug mt-0.5">
                        Verify <strong class="text-inverse-surface break-all">${escapeHtml(parentUser.email)}</strong> to enable account recovery and multi-device lookup.
                      </p>
                    </div>
                  </div>
                  ${householdVerifyFeedback ? `
                    <p role="status" data-household-verify-feedback="true" class="text-[10px] font-bold leading-snug ${householdVerifyTone === 'success' ? 'text-emerald-200' : householdVerifyTone === 'error' ? 'text-secondary-fixed' : 'text-on-surface-variant'}">
                      ${escapeHtml(householdVerifyFeedback)}
                    </p>
                  ` : ''}
                  <div class="grid grid-cols-2 gap-2">
                    <button
                      id="household-resend-verification-btn"
                      type="button"
                      class="w-full py-2 px-2.5 min-h-[40px] rounded-lg border border-secondary/60 bg-transparent text-secondary font-headline text-[11px] font-black hover:bg-secondary/10 active:scale-95 transition-all cursor-pointer ${isHouseholdVerifyLoading ? 'opacity-60 pointer-events-none' : ''}"
                      ${isHouseholdVerifyLoading ? 'disabled' : ''}
                    >
                      Resend Email
                    </button>
                    <button
                      id="household-check-verification-btn"
                      type="button"
                      class="w-full py-2 px-2.5 min-h-[40px] rounded-lg bg-primary text-slate-950 font-headline text-[11px] font-black hover:brightness-110 active:scale-95 transition-all cursor-pointer ${isHouseholdVerifyLoading ? 'opacity-60 pointer-events-none' : ''}"
                      ${isHouseholdVerifyLoading ? 'disabled' : ''}
                    >
                      Check Status
                    </button>
                  </div>
                </div>
              ` : (householdVerifyFeedback && householdVerifyTone === 'success' ? `
                <div role="status" class="bg-emerald-500/20 border border-emerald-400/50 rounded-xl p-2.5 text-emerald-200 text-[11px] font-bold flex items-start gap-2">
                  ${renderIcon('check_circle', { className: 'text-sm text-emerald-300 shrink-0 mt-0.5' })}
                  <span data-household-verify-feedback="true" class="leading-snug">${escapeHtml(householdVerifyFeedback)}</span>
                </div>
              ` : '')}

              <!-- Stays Signed In Info Box -->
              <div class="bg-surface-container-lowest p-2.5 rounded-xl border border-primary/30 flex items-start gap-2 text-[11px]">
                ${renderIcon('verified_user', { className: 'text-base text-primary shrink-0 mt-0.5' })}
                <p class="text-on-surface-variant font-medium leading-snug">
                  <strong class="text-inverse-surface font-black">Stays Signed In:</strong>
                  ${
                    linkSession?.expiresAt
                      ? `Renews automatically while your family uses the app; if unused past <strong class="text-primary">${escapeHtml(new Date(linkSession.expiresAt).toLocaleDateString())}</strong>, simply sign in again.`
                      : 'Renews automatically while your family uses the app.'
                  }
                </p>
              </div>
            </div>
          `
              : `
            <div class="flex flex-col gap-2.5">
              <p class="text-[11px] text-on-surface-variant font-semibold">
                Sign in with Google or Email to protect your Parent Portal and sync your kids' chore progress across all family devices in real time.
              </p>

              ${activeAuthError ? `
                <div id="household-auth-error" role="alert" class="bg-rose-500/20 border border-rose-500/50 rounded-xl p-2.5 text-rose-200 text-xs font-bold flex items-start gap-2">
                  ${renderIcon('warning', { className: 'text-base text-rose-300 shrink-0 mt-0.5' })}
                  <span data-household-auth-error="true" class="leading-snug"></span>
                </div>
              ` : ''}

              ${householdAuthSuccess ? `
                <div role="status" class="bg-emerald-500/20 border border-emerald-400/50 rounded-xl p-2.5 text-emerald-200 text-xs font-bold flex items-start gap-2">
                  ${renderIcon('check_circle', { className: 'text-base text-emerald-300 shrink-0 mt-0.5' })}
                  <span data-household-auth-success="true" class="leading-snug"></span>
                </div>
              ` : ''}

              <!-- Segmented Google | Email Switcher -->
              ${renderParentAuthPanel({
                activeTab: householdAuthTab,
                emailMode: householdEmailMode,
                draftEmail: householdDraftEmail,
                isLoading: isHouseholdAuthLoading,
                hasAuthError: Boolean(activeAuthError),
                ids: HOUSEHOLD_AUTH_PANEL_IDS,
                tabDataAttr: 'data-household-auth-tab',
                eyeOpenAttr: 'data-household-eye-open',
                eyeClosedAttr: 'data-household-eye-closed',
                ariaLabel: 'Household parent sign-in method',
                copy: {
                  googleButtonLabel: 'Sign in with Google',
                  signupSubmitLabel: 'Create Account & Link',
                  resetPromptText: 'Enter your parent email and we will send a password reset link.'
                },
                classes: {
                  tablistClass: 'w-full bg-surface-container-lowest border border-surface-container-highest rounded-full p-1 grid grid-cols-2 gap-1',
                  tabClass: 'min-h-[48px] rounded-full text-xs font-headline transition-all cursor-pointer',
                  activeTabClass: 'bg-primary text-slate-950 font-black shadow-sm',
                  inactiveTabClass: 'text-on-surface-variant hover:text-white font-bold',
                  tabPanelClass: 'w-full',
                  googleBtnClass: 'w-full bg-[#ffffff] hover:bg-[#f1f5f9] text-[#1e293b] font-headline text-xs font-black py-3 min-h-[48px] rounded-xl flex items-center justify-center gap-2 shadow-xs border border-[#cbd5e1] active:scale-98 transition-all cursor-pointer',
                  googleIconClass: 'w-4 h-4',
                  formClass: 'flex flex-col gap-2',
                  resetPromptClass: 'text-[11px] text-on-surface-variant font-semibold',
                  emailInputClass: 'w-full bg-surface-container-lowest border rounded-xl px-3.5 py-2.5 min-h-[48px] text-xs font-bold text-inverse-surface placeholder-on-surface-variant',
                  passwordInputClass: 'w-full bg-surface-container-lowest border rounded-xl pl-3.5 pr-12 py-2.5 min-h-[48px] text-xs font-bold text-inverse-surface placeholder-on-surface-variant',
                  togglePasswordBtnClass: 'absolute inset-y-0 right-0 min-w-[48px] min-h-[48px] flex items-center justify-center text-on-surface-variant hover:text-white cursor-pointer',
                  submitBtnClass: 'w-full bg-primary hover:brightness-110 text-slate-950 font-headline text-xs font-black py-3 min-h-[48px] rounded-xl border-b-4 border-emerald-700 active:translate-y-0.5 transition-all cursor-pointer',
                  modeRowClass: 'flex items-center justify-center gap-4 text-[11px] text-on-surface-variant font-bold',
                  modeBtnClass: 'min-h-[48px] px-2 hover:text-primary cursor-pointer'
                }
              })}
            </div>
          `
          }
        </div>

        ${isCreateHouseholdOpen ? `
          <!-- Inline Create New Household Panel -->
          <section id="household-create-panel" class="bg-surface-container-high rounded-2xl p-4 sm:p-5 border-2 border-secondary/80 flex flex-col gap-3.5">
            <div class="flex flex-col gap-1">
              <h3 class="font-headline text-base sm:text-lg font-black text-inverse-surface">Create New Household</h3>
              <p class="text-xs text-on-surface-variant font-semibold leading-relaxed">
                ${hasLinkedParentAccount
                  ? `Your signed-in parent account (<strong class="text-inverse-surface">${escapeHtml(parentDisplayName)}</strong>) and ${heroCountPhrase} will stay linked to this new cloud household.`
                  : `Your ${heroCountPhrase} will stay saved in this new household on this device. Sign in above anytime to enable cloud sync.`
                }
              </p>
            </div>

            ${createHouseholdError ? `
              <div id="household-create-error" role="alert" class="bg-rose-500/20 border border-rose-500/50 rounded-xl p-2.5 text-rose-200 text-xs font-bold flex items-start gap-2">
                ${renderIcon('warning', { className: 'text-base text-rose-300 shrink-0 mt-0.5' })}
                <span class="leading-snug">${escapeHtml(createHouseholdError)}</span>
              </div>
            ` : ''}

            <form id="household-create-form" class="flex flex-col gap-3.5" novalidate>
              <div class="flex flex-col gap-1.5">
                <label for="household-create-name-input" class="text-[11px] font-black uppercase text-on-surface-variant tracking-wider">
                  Family Household Name
                </label>
                <input
                  id="household-create-name-input"
                  type="text"
                  value="${escapeHtml(resolvedCreateDraftName)}"
                  placeholder="e.g. The Miller Family"
                  ${isCreateHouseholdLoading ? 'disabled' : ''}
                  class="w-full bg-surface-container-lowest border border-surface-container-highest focus:border-primary rounded-xl px-4 py-3 text-sm font-bold text-inverse-surface placeholder-on-surface-variant/60 transition-colors ${isCreateHouseholdLoading ? 'opacity-60' : ''}"
                />
              </div>

              <div class="flex items-center gap-2.5 pt-1">
                <button
                  id="household-create-cancel-btn"
                  type="button"
                  ${isCreateHouseholdLoading ? 'disabled' : ''}
                  class="flex-1 bg-surface-container-highest hover:bg-surface-bright text-inverse-surface font-headline text-xs font-black py-3 px-4 rounded-xl border border-surface-container-low chunky-btn-sm active:scale-95 transition-all cursor-pointer ${isCreateHouseholdLoading ? 'opacity-60 pointer-events-none' : ''}"
                >
                  Cancel
                </button>
                <button
                  id="household-create-submit-btn"
                  type="submit"
                  ${isCreateHouseholdLoading ? 'disabled' : ''}
                  class="flex-1 bg-secondary hover:brightness-110 text-on-secondary font-headline text-xs font-black py-3 px-4 rounded-xl chunky-btn border-secondary-container active:scale-95 transition-all cursor-pointer flex items-center justify-center gap-1.5 ${isCreateHouseholdLoading ? 'opacity-75 pointer-events-none' : ''}"
                >
                  ${isCreateHouseholdLoading
                    ? `${renderIcon('sync', { className: 'text-sm animate-spin' })} Creating &amp; Linking...`
                    : 'Create &amp; Link Household'
                  }
                </button>
              </div>
            </form>
          </section>

          <!-- Muted Status Strip & Footer Done Button -->
          <div class="flex flex-col gap-3">
            <div class="bg-surface-container-lowest/70 rounded-xl px-3.5 py-2.5 flex items-center gap-2 text-on-surface-variant text-xs font-semibold border border-surface-container-highest">
              ${renderIcon(activeSyncCode ? 'cloud' : 'wifi_off', { className: 'text-base text-on-surface-variant shrink-0' })}
              <span>${activeSyncCode ? `Current code: ${escapeHtml(activeSyncCode)}` : 'Not linked yet'} &middot; ${heroCount} local ${heroCount === 1 ? 'hero' : 'heroes'} on this device</span>
            </div>
            <button id="household-close-action-btn" type="button" ${isCreateHouseholdLoading ? 'disabled' : ''} class="w-full bg-primary text-on-primary font-headline text-xs font-black py-3 rounded-xl chunky-btn border-primary-container cursor-pointer ${isCreateHouseholdLoading ? 'opacity-60 pointer-events-none' : ''}">
              Done
            </button>
          </div>
        ` : `
          ${createHouseholdSuccess ? `
            <div id="household-create-success" role="status" class="bg-emerald-500/20 border border-emerald-400/50 rounded-xl p-2.5 text-emerald-200 text-xs font-bold flex items-start gap-2">
              ${renderIcon('check_circle', { className: 'text-base text-emerald-300 shrink-0 mt-0.5' })}
              <span class="leading-snug">${escapeHtml(createHouseholdSuccess)}</span>
            </div>
          ` : ''}

          ${createHouseholdError ? `
            <div id="household-create-error" role="alert" class="bg-rose-500/20 border border-rose-500/50 rounded-xl p-2.5 text-rose-200 text-xs font-bold flex items-start gap-2">
              ${renderIcon('warning', { className: 'text-base text-rose-300 shrink-0 mt-0.5' })}
              <span class="leading-snug">${escapeHtml(createHouseholdError)}</span>
            </div>
          ` : ''}

          ${(effectiveLinkSyncStatus === 'pending' || effectiveLinkSyncStatus === 'failed') ? `
            <div
              id="household-cloud-link-status"
              role="${effectiveLinkSyncStatus === 'failed' ? 'alert' : 'status'}"
              data-cloud-link-status="${escapeHtml(effectiveLinkSyncStatus)}"
              class="rounded-xl p-2.5 text-xs font-bold flex items-center justify-between gap-2.5 border ${
                effectiveLinkSyncStatus === 'failed'
                  ? 'bg-rose-500/15 border-rose-500/45 text-rose-200'
                  : 'bg-amber-500/15 border-amber-400/40 text-amber-200'
              }"
            >
              <div class="flex items-start gap-2 min-w-0">
                ${effectiveLinkSyncStatus === 'failed'
                  ? renderIcon('warning', { className: 'text-base text-rose-300 shrink-0 mt-0.5' })
                  : renderIcon('sync', { className: 'text-base text-amber-300 shrink-0 mt-0.5 animate-spin' })
                }
                <span class="leading-snug">
                  ${effectiveLinkSyncStatus === 'failed'
                    ? escapeHtml(effectiveLinkSyncError || 'Cloud account linking could not complete. Your household is saved on this device.')
                    : 'Cloud linking is continuing in the background.'
                  }
                </span>
              </div>
              <button
                id="household-retry-cloud-link-btn"
                type="button"
                ${isRetryingCloudLink ? 'disabled' : ''}
                class="inline-flex items-center justify-center min-h-[44px] min-w-[44px] shrink-0 px-3 py-1.5 rounded-lg border border-current/40 hover:bg-white/10 active:scale-95 font-headline text-[11px] font-black transition-all cursor-pointer ${isRetryingCloudLink ? 'opacity-60 pointer-events-none' : ''}"
              >
                ${isRetryingCloudLink ? 'Retrying...' : 'Retry Link'}
              </button>
            </div>
          ` : ''}

          <!-- Family Sync Section -->
          <div class="flex flex-col items-center text-center gap-3 py-0.5">
            <div class="w-full bg-surface-container-lowest p-4 rounded-2xl border-2 border-primary/40 flex flex-col items-center gap-1.5 shadow-inner">
              <span class="text-[10px] font-black uppercase text-secondary tracking-widest">${escapeHtml(household.name)} Sync Code</span>
              ${activeSyncCode ? `
                <span class="font-headline text-2xl font-black text-primary tracking-widest">${escapeHtml(activeSyncCode)}</span>
                <span class="text-[11px] text-on-surface-variant font-semibold max-w-[260px]">Use on other family tablets or phones to sync this household</span>
              ` : `
                <span class="font-headline text-lg font-black text-amber-300 tracking-wide">Not linked yet</span>
                <span class="text-[11px] text-on-surface-variant font-semibold max-w-[260px]">Heroes are saved on this device only. Create a household or join one with your family's code to sync.</span>
              `}
              <button id="household-copy-btn" type="button" class="mt-2 bg-surface-container-high hover:bg-surface-bright text-inverse-surface font-headline text-xs font-black py-2 px-4 rounded-xl border border-surface-container-highest inline-flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer">
                ${renderIcon('content_copy', { className: 'text-base text-primary' })}
                <span data-copy-label="true">Copy Code</span>
              </button>
            </div>

            ${isQuotaExhaustedGlobal() ? `
              <div class="w-full bg-amber-500/15 border border-amber-500/40 rounded-xl p-2.5 text-[11px] text-amber-200 flex items-start gap-2 text-left">
                ${renderIcon('shield', { className: 'text-sm text-amber-400 shrink-0 mt-0.5' })}
                <span><strong>Saved on Device:</strong> Cloud sync is paused for today. All hero progress, coins, chores, and pets are safely preserved on this device.</span>
              </div>
            ` : ''}

            <!-- Connected Devices Status & Manual Sync Trigger -->
            <div class="w-full px-1 pt-0.5 flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
              <span class="text-on-surface-variant flex items-center gap-1.5 whitespace-nowrap">
                ${renderIcon('devices', { className: 'text-sm text-primary shrink-0' })}
                ${Number(household.linkedDevices) || 1} Family Devices
              </span>
              
              <div class="flex items-center gap-2 ml-auto">
                <button id="household-force-sync-btn" type="button" class="touch-target-min bg-surface-container-high hover:bg-surface-bright text-secondary border border-secondary/30 font-headline text-[10px] font-black px-2.5 py-1 rounded-lg flex items-center gap-1 whitespace-nowrap active:scale-95 transition-all shadow-xs cursor-pointer">
                  ${renderIcon('refresh', { className: 'text-xs shrink-0' })}
                  Sync Now
                </button>
                <span class="${isQuotaExhaustedGlobal() ? 'text-amber-400' : 'text-primary'} flex items-center gap-1 text-[11px] whitespace-nowrap">
                  <span class="w-1.5 h-1.5 rounded-full shrink-0 ${isQuotaExhaustedGlobal() ? 'bg-amber-400' : 'bg-primary animate-ping'}"></span>
                  ${isQuotaExhaustedGlobal() ? 'Saved on Device' : escapeHtml(household.lastSync || 'Auto-Synced')}
                </span>
              </div>
            </div>

            ${PARENT_INVITES_ENABLED ? `<!-- Parent Device Pairing Invite Code Generator -->
            <div class="w-full bg-surface-container-high p-3 rounded-2xl border border-surface-container-highest flex flex-col gap-2 text-left">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-[10px] font-black uppercase text-secondary tracking-wider flex items-center gap-1">
                  ${renderIcon('key', { className: 'text-sm normal-case shrink-0' })}
                  Pair New Device (15m Invite)
                </span>
                <div class="flex flex-wrap items-center gap-2">
                  <button id="household-generate-invite-btn" type="button" class="touch-target-min bg-primary/20 hover:bg-primary/30 text-primary border border-primary/40 font-headline text-[10px] font-black px-2.5 py-1 rounded-lg active:scale-95 transition-all whitespace-nowrap">
                    Generate Invite
                  </button>
                  <button id="household-revoke-invites-btn" type="button" class="touch-target-min bg-error/15 hover:bg-error/25 text-error border border-error/30 font-headline text-[10px] font-black px-2 py-1 rounded-lg active:scale-95 transition-all whitespace-nowrap" title="Invalidate all active invite codes">
                    Revoke
                  </button>
                </div>
              </div>
              ${
                activeInviteState?.token
                  ? `
                <div class="bg-surface-container-lowest p-2.5 rounded-xl border border-primary/40 flex flex-col gap-1.5">
                  <div class="flex items-center justify-between gap-2">
                    <code id="household-active-invite-code" class="font-mono text-xs font-black text-primary break-all select-all">${escapeHtml(activeInviteState.token)}</code>
                    <button id="household-copy-invite-btn" type="button" class="touch-target-min bg-surface-container-highest hover:bg-surface-bright text-inverse-surface font-headline text-[10px] font-black px-2.5 py-1 rounded-lg shrink-0 active:scale-95">
                      ${INVITE_COPY.COPY_CODE_LABEL}
                    </button>
                  </div>
                  <span class="text-[9px] text-on-surface-variant font-bold">
                    Single-use invite · expires at ${new Date(activeInviteState.expiresAtMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
              `
                  : activeInviteState?.error
                    ? `<span ${alertLiveRegionAttrs()} class="text-[10px] text-error font-bold">${escapeHtml(activeInviteState.error)}</span>`
                    : activeInviteState?.status
                      ? `<span ${statusLiveRegionAttrs()} class="text-[10px] text-primary font-bold">${escapeHtml(activeInviteState.status)}</span>`
                      : `<span class="text-[10px] text-on-surface-variant font-medium">Generate a single-use invite code to pair a new family tablet or phone.</span>`
              }
            </div>` : ''}

            <!-- Secondary Workflows: Switch or Create Household -->
            <details id="household-switch-create-disclosure" ${switchCreateDisclosureOpen ? 'open' : ''} class="group w-full bg-surface-container-high rounded-2xl border border-surface-container-highest overflow-hidden text-left">
              <summary class="list-none [&::-webkit-details-marker]:hidden cursor-pointer px-4 py-3 flex items-center justify-between gap-2 text-xs font-headline font-black text-inverse-surface hover:bg-surface-bright/60 transition-colors">
                <span>Switch or Create Household</span>
                ${renderIcon('chevron_right', { className: 'text-lg text-on-surface-variant transition-transform group-open:rotate-90' })}
              </summary>
              <div class="px-3.5 pb-3.5 pt-2.5 flex flex-col gap-3 border-t border-surface-container-highest/60">
                <!-- Join Another Household -->
                <div class="w-full bg-surface-container-lowest p-3 rounded-xl border border-surface-container-highest flex flex-col gap-2">
                  <label for="household-join-input" class="text-[10px] font-black uppercase text-on-surface-variant tracking-wider text-left">Join Another Household</label>
                  <div class="flex flex-col gap-2">
                    <input type="text" id="household-join-input" placeholder="Household Code (e.g. HERO-1234)" class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl px-3 py-2 text-xs font-black uppercase tracking-wider text-inverse-surface focus:border-secondary" />
                    <div class="flex items-end gap-2">
                      ${PARENT_INVITES_ENABLED ? renderFormField({
                        id: 'household-join-invite-input',
                        label: 'Parent Invite Code',
                        labelClass: 'text-[10px] font-black uppercase text-on-surface-variant tracking-wider text-left',
                        wrapperClass: 'flex-1',
                        controlHtml: '<input type="text" id="household-join-invite-input" placeholder="e.g. INV-8K4M9P" class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl px-3 py-2 text-xs font-mono font-bold text-inverse-surface focus:border-secondary" />'
                      }) : ''}
                      <button id="household-join-btn" type="button" class="bg-secondary hover:brightness-110 text-on-secondary font-headline text-xs font-black px-4 py-2 rounded-xl chunky-btn-sm active:scale-95 cursor-pointer">
                        Join
                      </button>
                    </div>
                  </div>
                </div>

                <!-- Create New Household Trigger -->
                <button id="household-create-fresh-btn" type="button" class="w-full bg-surface-container-highest hover:bg-surface-bright text-secondary font-headline text-xs font-black py-2.5 px-3 rounded-xl border border-surface-container-highest chunky-btn-sm flex items-center justify-center gap-1.5 cursor-pointer" title="Create a brand new household and code">
                  ${renderIcon('add_home', { className: 'text-base' })}
                  Create New Household
                </button>
              </div>
            </details>
          </div>

          <!-- Footer Action Button -->
          <button id="household-close-action-btn" type="button" class="w-full bg-primary text-on-primary font-headline text-xs font-black py-3 rounded-xl chunky-btn border-primary-container cursor-pointer">
            Done
          </button>
        `}

      </div>
    </div>
  `;
}

export function closeHouseholdModal() {
  if (!isHouseholdModalOpen || isCreateHouseholdLoading) return false;
  isHouseholdModalOpen = false;
  isCreateHouseholdOpen = false;
  createHouseholdError = '';
  createHouseholdSuccess = '';
  householdVerifyFeedback = '';
  store.notify();
  return true;
}

export function initHouseholdModal() {
  window.addEventListener('open-household-modal', () => {
    if (!store.isParentUnlocked()) return;
    isHouseholdModalOpen = true;
    switchCreateDisclosureOpen = false;
    store.notify();
  });

  window.addEventListener('close-household-modal', () => {
    closeHouseholdModal();
  });
}

export function attachHouseholdLinkModalListeners() {
  // Background sync re-renders the modal; keep the disclosure as the user left it.
  const disclosure = document.getElementById('household-switch-create-disclosure');
  disclosure?.addEventListener?.('toggle', () => {
    switchCreateDisclosureOpen = Boolean(disclosure.open);
  });

  const activeAuthError = householdAuthError || store.getAuthError();
  const errorEl = document.querySelector('[data-household-auth-error]');
  if (errorEl) errorEl.textContent = activeAuthError;

  const successEl = document.querySelector('[data-household-auth-success]');
  if (successEl) successEl.textContent = householdAuthSuccess;

  const closeBtn = document.getElementById('household-modal-close');
  if (closeBtn) {
    closeBtn.addEventListener('click', () => {
      if (isCreateHouseholdLoading) return;
      isHouseholdModalOpen = false;
      isCreateHouseholdOpen = false;
      householdAuthError = '';
      householdAuthSuccess = '';
      createHouseholdError = '';
      createHouseholdSuccess = '';
      householdVerifyFeedback = '';
      Sound.click();
      store.notify();
    });
  }

  const closeActionBtn = document.getElementById('household-close-action-btn');
  if (closeActionBtn) {
    closeActionBtn.addEventListener('click', () => {
      if (isCreateHouseholdLoading) return;
      isHouseholdModalOpen = false;
      isCreateHouseholdOpen = false;
      householdAuthError = '';
      householdAuthSuccess = '';
      createHouseholdError = '';
      createHouseholdSuccess = '';
      householdVerifyFeedback = '';
      Sound.click();
      store.notify();
    });
  }

  attachParentAuthPanelListeners({
    ids: HOUSEHOLD_AUTH_PANEL_IDS,
    tabDataAttr: 'data-household-auth-tab',
    eyeOpenAttr: 'data-household-eye-open',
    eyeClosedAttr: 'data-household-eye-closed',
    getActiveTab: () => householdAuthTab,
    setActiveTab: (nextTab) => {
      householdAuthTab = nextTab;
    },
    getEmailMode: () => householdEmailMode,
    setEmailMode: (nextMode) => {
      householdEmailMode = nextMode;
    },
    setDraftEmail: (nextEmail) => {
      householdDraftEmail = nextEmail;
    },
    getIsLoading: () => isHouseholdAuthLoading,
    setIsLoading: (loading) => {
      isHouseholdAuthLoading = loading;
    },
    getAuthError: () => householdAuthError,
    setAuthError: (message) => {
      householdAuthError = message;
    },
    clearAuthError: () => {
      householdAuthError = '';
    },
    setAuthSuccess: (message) => {
      householdAuthSuccess = message;
    },
    clearFeedback: () => {
      householdAuthError = '';
      householdAuthSuccess = '';
    },
    emailErrorLogLabel: 'Household email auth error:',
    googleErrorLogLabel: 'Household Google sign-in error:'
  });

  const signOutBtn = document.getElementById('auth-signout-btn');
  if (signOutBtn) {
    signOutBtn.addEventListener('click', () => {
      householdVerifyFeedback = '';
      firebaseAuth.signOut();
    });
  }

  const resendVerifyBtn = document.getElementById('household-resend-verification-btn');
  if (resendVerifyBtn) {
    resendVerifyBtn.addEventListener('click', async () => {
      if (isHouseholdVerifyLoading) return;
      Sound.click();
      isHouseholdVerifyLoading = true;
      householdVerifyFeedback = '';
      store.notify();
      try {
        const res = await firebaseAuth.resendVerificationEmail();
        if (res?.alreadyVerified) {
          householdVerifyTone = 'success';
          householdVerifyFeedback = 'Your email is already verified!';
        } else {
          householdVerifyTone = 'success';
          householdVerifyFeedback = `Verification link resent to ${res?.email || 'your email'}.`;
        }
      } catch (err) {
        householdVerifyTone = 'error';
        householdVerifyFeedback = err?.message || 'Could not resend verification email right now. Please try again in a minute.';
      } finally {
        isHouseholdVerifyLoading = false;
        store.notify();
      }
    });
  }

  const checkVerifyBtn = document.getElementById('household-check-verification-btn');
  if (checkVerifyBtn) {
    checkVerifyBtn.addEventListener('click', async () => {
      if (isHouseholdVerifyLoading) return;
      Sound.click();
      isHouseholdVerifyLoading = true;
      householdVerifyFeedback = '';
      store.notify();
      try {
        const res = await firebaseAuth.refreshEmailVerification();
        if (res?.verified) {
          Sound.fanfare();
          householdVerifyTone = 'success';
          householdVerifyFeedback = 'Email verified! Recovery and multi-device lookup are now enabled.';
        } else {
          householdVerifyTone = 'info';
          householdVerifyFeedback = 'Still waiting for verification. Open the link in your inbox, then tap Check Status.';
        }
      } catch (err) {
        householdVerifyTone = 'error';
        householdVerifyFeedback = err?.message || 'Could not check verification status right now. Please try again.';
      } finally {
        isHouseholdVerifyLoading = false;
        store.notify();
      }
    });
  }

  const forceSyncBtn = document.getElementById('household-force-sync-btn');
  if (forceSyncBtn) {
    forceSyncBtn.addEventListener('click', async () => {
      forceSyncBtn.disabled = true;
      forceSyncBtn.innerHTML = `
        ${renderIcon('sync', { className: 'text-xs animate-spin' })}
        Verifying...
      `;
      const res = await firestoreSync.syncNow({ force: true });
      forceSyncBtn.disabled = false;

      if (res && res.verified) {
        Sound.fanfare();
        forceSyncBtn.innerHTML = `
          ${renderIcon('check_circle', { className: 'text-xs text-primary' })}
          Verified & In Sync!
        `;
        store.showNotice({
          title: 'Verified In Sync!',
          message: res.message || 'All family devices connected',
          tone: 'success',
          icon: 'check_circle'
        });
      } else {
        Sound.hit();
        forceSyncBtn.innerHTML = `
          ${renderIcon('shield', { className: 'text-xs text-amber-400' })}
          Saved on Device
        `;
        store.showNotice({
          title: 'Saved on Device',
          message: res?.message || res?.error || 'All hero progress is saved safely on this device',
          tone: 'warning',
          icon: 'shield'
        });
      }

      setTimeout(() => {
        forceSyncBtn.innerHTML = `
          ${renderIcon('refresh', { className: 'text-xs' })}
          Sync Now
        `;
      }, 3000);
    });
  }

  const copyBtn = document.getElementById('household-copy-btn');
  if (copyBtn) {
    copyBtn.addEventListener('click', () => {
      const code = usableHouseholdCode(store.getState().household.syncCode);
      if (!code) {
        Sound.hit();
        announceStatus('This device has no household code yet. Create a household or join one first.', { politeness: 'polite' });
        return;
      }
      const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : null;
      if (!clipboard || typeof clipboard.writeText !== 'function') {
        reportError(new Error('Clipboard API unavailable'), { service: 'HouseholdLinkModal', op: 'copyHouseholdCode' });
        Sound.hit();
        announceStatus('Could not copy household code automatically', { politeness: 'polite' });
        return;
      }
      Promise.resolve(clipboard.writeText(code))
        .then(() => {
          Sound.fanfare();
          const copyLabel = copyBtn.querySelector?.('[data-copy-label]') || copyBtn;
          copyLabel.textContent = 'Copied!';
          announceStatus('Household code copied', { politeness: 'polite' });
          setTimeout(() => {
            copyLabel.textContent = 'Copy Code';
          }, 1500);
        })
        .catch((err) => {
          reportError(err, { service: 'HouseholdLinkModal', op: 'copyHouseholdCode' });
          Sound.hit();
          announceStatus('Could not copy household code automatically', { politeness: 'polite' });
        });
    });
  }

  const createFreshBtn = document.getElementById('household-create-fresh-btn');
  if (createFreshBtn) {
    createFreshBtn.addEventListener('click', () => {
      Sound.click();
      isCreateHouseholdOpen = true;
      createHouseholdDraftName = store.getState().household?.name || 'The Hero Family';
      createHouseholdError = '';
      createHouseholdSuccess = '';
      store.notify();
      document.getElementById('household-create-name-input')?.focus?.();
    });
  }

  const createNameInput = document.getElementById('household-create-name-input');
  if (createNameInput) {
    createNameInput.addEventListener('input', (e) => {
      createHouseholdDraftName = e.target.value;
      if (createHouseholdError) {
        createHouseholdError = '';
      }
    });
    createNameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !isCreateHouseholdLoading) {
        e.preventDefault();
        e.stopPropagation();
        isCreateHouseholdOpen = false;
        createHouseholdError = '';
        store.notify();
      }
    });
  }

  const createCancelBtn = document.getElementById('household-create-cancel-btn');
  if (createCancelBtn) {
    createCancelBtn.addEventListener('click', () => {
      if (isCreateHouseholdLoading) return;
      Sound.click();
      isCreateHouseholdOpen = false;
      createHouseholdError = '';
      store.notify();
    });
  }

  const createForm = document.getElementById('household-create-form');
  if (createForm) {
    createForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (isCreateHouseholdLoading) return;

      const nameInput = document.getElementById('household-create-name-input');
      const familyName = (nameInput?.value || '').trim();
      if (!familyName) {
        Sound.hit();
        createHouseholdDraftName = '';
        createHouseholdError = 'Please enter a household name.';
        announceStatus(createHouseholdError, { politeness: 'assertive' });
        store.notify();
        document.getElementById('household-create-name-input')?.focus?.();
        return;
      }
      createHouseholdDraftName = familyName;

      Sound.click();
      isCreateHouseholdLoading = true;
      createHouseholdError = '';
      createHouseholdSuccess = '';
      store.notify();

      try {
        const res = await store.createNewHousehold(familyName);
        isCreateHouseholdOpen = false;
        if (res?.offline) {
          createHouseholdSuccess = `Household "${res.householdName}" created locally (${res.syncCode}). Cloud linking will complete automatically when you're back online.`;
        } else if (res?.persistentLinkError) {
          createHouseholdError = `Household "${res.householdName}" created (${res.syncCode}), but cloud account linking could not complete: ${res.persistentLinkError}`;
        } else if (res?.persistentLinkStatus === 'pending') {
          createHouseholdSuccess = `Household "${res.householdName}" saved on this device (${res.syncCode}). Cloud linking is continuing in the background.`;
        } else {
          createHouseholdSuccess = `Household "${res?.householdName || familyName}" created and linked (${res?.syncCode || ''})!`;
        }
        announceStatus(createHouseholdSuccess || createHouseholdError, { politeness: 'polite' });
      } catch (err) {
        console.warn('Could not create household:', err);
        createHouseholdError = err?.message || 'Could not create household right now. Please try again.';
        announceStatus(createHouseholdError, { politeness: 'assertive' });
      } finally {
        isCreateHouseholdLoading = false;
        store.notify();
      }
    });
  }

  const retryCloudLinkBtn = document.getElementById('household-retry-cloud-link-btn');
  if (retryCloudLinkBtn) {
    retryCloudLinkBtn.addEventListener('click', async () => {
      if (isRetryingCloudLink || typeof persistentLink.retryPendingCloudLink !== 'function') return;
      Sound.click();
      isRetryingCloudLink = true;
      store.notify();
      try {
        await persistentLink.retryPendingCloudLink({ force: true });
      } catch (err) {
        console.warn('Could not retry cloud link from HouseholdLinkModal:', err);
      } finally {
        isRetryingCloudLink = false;
        store.notify();
      }
    });
  }

  const generateInviteBtn = document.getElementById('household-generate-invite-btn');
  if (generateInviteBtn) {
    generateInviteBtn.addEventListener('click', async () => {
      const code = store.getState().household.syncCode;
      if (!code) return;
      generateInviteBtn.disabled = true;
      generateInviteBtn.textContent = 'Generating...';
      try {
        const res = await ledgerClient.createInviteToken(code);
        Sound.fanfare();
        activeInviteState = {
          token: res.inviteToken,
          expiresAtMs: res.expiresAtMs,
          error: null,
          status: null
        };
      } catch (err) {
        Sound.hit();
        activeInviteState = {
          token: null,
          expiresAtMs: null,
          error: err?.message || 'Sign in with your parent account or try again to generate an invite code.',
          status: null
        };
      } finally {
        store.notify();
      }
    });
  }

  const revokeInvitesBtn = document.getElementById('household-revoke-invites-btn');
  if (revokeInvitesBtn) {
    attachTwoTapConfirm(revokeInvitesBtn, async () => {
      const code = store.getState().household.syncCode;
      if (!code) return;
      revokeInvitesBtn.disabled = true;
      try {
        await ledgerClient.revokeInviteTokens(code);
        Sound.click();
        activeInviteState = {
          token: null,
          expiresAtMs: null,
          error: null,
          status: INVITE_COPY.INVITES_REVOKED
        };
      } catch (err) {
        Sound.hit();
        activeInviteState = {
          token: null,
          expiresAtMs: null,
          error: err?.message || INVITE_COPY.INVITES_REVOKE_FAILED,
          status: null
        };
      } finally {
        store.notify();
      }
    }, {
      armedLabel: 'Confirm revoke all invites',
      armedTitle: 'Tap again to revoke all active invite codes',
      armedClass: 'bg-error-container! text-on-error-container! border-error!',
      armedAnnouncement: 'Revoke all active household invites armed. Activate again to confirm, or press Cancel or Escape.'
    });
  }

  const copyInviteBtn = document.getElementById('household-copy-invite-btn');
  if (copyInviteBtn) {
    copyInviteBtn.addEventListener('click', () => {
      const token = activeInviteState?.token || '';
      if (!token) return;
      const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : null;
      if (!clipboard || typeof clipboard.writeText !== 'function') {
        reportError(new Error('Clipboard API unavailable'), { service: 'HouseholdLinkModal', op: 'copyInviteToken' });
        Sound.hit();
        announceStatus(INVITE_COPY.INVITE_CODE_COPY_FAILED, { politeness: 'polite' });
        return;
      }
      Promise.resolve(clipboard.writeText(token))
        .then(() => {
          Sound.fanfare();
          copyInviteBtn.textContent = INVITE_COPY.COPIED_LABEL;
          announceStatus(INVITE_COPY.INVITE_CODE_COPIED, { politeness: 'polite' });
          setTimeout(() => {
            copyInviteBtn.textContent = INVITE_COPY.COPY_CODE_LABEL;
          }, 1500);
        })
        .catch((err) => {
          reportError(err, { service: 'HouseholdLinkModal', op: 'copyInviteToken' });
          Sound.hit();
          announceStatus(INVITE_COPY.INVITE_CODE_COPY_FAILED, { politeness: 'polite' });
        });
    });
  }

  const joinBtn = document.getElementById('household-join-btn');
  if (joinBtn) {
    joinBtn.addEventListener('click', async () => {
      const input = document.getElementById('household-join-input');
      const inviteInput = document.getElementById('household-join-invite-input');
      const code = input?.value?.trim().toUpperCase();
      const inviteToken = inviteInput?.value?.trim() || '';
      if (code) {
        joinBtn.disabled = true;
        joinBtn.textContent = 'Linking...';
        const res = await firestoreSync.joinHousehold(code, inviteToken);
        joinBtn.disabled = false;
        joinBtn.textContent = 'Join';

        if (res?.success && !res.isNew) {
          Sound.fanfare();
          store.showNotice({
            title: 'Household Linked!',
            message: `Successfully linked to Household ${code}! Synced all kids and family data.`,
            tone: 'success',
            icon: 'check_circle'
          });
          isHouseholdModalOpen = false;
          store.notify();
        } else {
          Sound.hit();
          store.showNotice({
            title: 'Could Not Link',
            message: res?.error || (PARENT_INVITES_ENABLED
              ? 'Please check the household code and invite code and try again.'
              : 'Please check the household code and try again.'),
            tone: 'error',
            icon: 'error'
          });
        }
      }
    });
  }
}
