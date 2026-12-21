import { store } from '../state/store.js';
import { PARENT_INVITES_ENABLED } from '../config/parentInvites.js';
import { Sound } from '../audio/sfx.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { announceStatus, renderTabList, renderTabPanel, bindTabList } from '../utils/ariaControls.js';
import { firebaseAuth } from '../services/firebaseAuthService.js';
import { firestoreSync, isQuotaExhaustedGlobal } from '../services/firestoreSyncService.js';
import { persistentLink } from '../services/persistentLinkService.js';
import { reportError } from '../services/telemetryService.js';
import { ledgerClient } from '../services/ledgerClient.js';
import { renderIcon, renderIconButton } from '../utils/icon.js';
import { modalDialogAttrs } from '../utils/modalDialogA11y.js';
import { usableHouseholdCode } from '../utils/householdHeuristics.js';
import { renderFormField, setFieldError } from '../utils/formFieldHelpers.js';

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

  const emailSubmitLabel = isHouseholdAuthLoading
    ? (householdEmailMode === 'signup' ? 'Creating Account...' : householdEmailMode === 'reset' ? 'Sending Reset Link...' : 'Signing In...')
    : (householdEmailMode === 'signup' ? 'Create Account & Link' : householdEmailMode === 'reset' ? 'Send Reset Link' : 'Sign In with Email');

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

        <!-- Parent Account Status / Firebase Auth Section -->
        <div class="bg-surface-container-high p-4 rounded-2xl border border-surface-container-highest flex flex-col gap-3">
          <div class="flex justify-between items-center">
            <span class="text-xs font-black uppercase text-secondary">Firebase Parent Account</span>
            ${
              isPersistentLinked
                ? `<span class="bg-primary/20 text-primary text-[9px] font-black uppercase px-2 py-0.5 rounded-full border border-primary/40 flex items-center gap-1">
                     <span class="w-1.5 h-1.5 rounded-full bg-primary animate-pulse"></span>
                     Persistent Link Active
                   </span>`
                : `<span class="bg-surface-container-lowest text-on-surface-variant text-[9px] font-bold px-2 py-0.5 rounded-full">
                     Standard Mode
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

              <!-- Automatic Stay-Signed-In Status Badge -->
              <div class="bg-surface-container-lowest p-2.5 rounded-xl border border-primary/30 flex flex-col gap-1 text-[10px]">
                <div class="flex items-center justify-between text-primary font-black">
                  <span class="flex items-center gap-1">
                    ${renderIcon('verified_user', { className: 'text-xs' })}
                    Automatic Stay-Signed-In
                  </span>
                  <span class="text-on-surface-variant font-mono text-[9px]">Auto-Renew</span>
                </div>
                <p class="text-on-surface-variant text-[9px] font-medium leading-tight">
                  This device stays linked across brief Wi-Fi drops and page refreshes, renewing automatically whenever your family uses the app.
                </p>
                ${
                  linkSession?.expiresAt
                    ? `<span class="text-[9px] text-on-surface-variant font-bold">
                         Stay Signed In Through: <strong class="text-primary">${new Date(linkSession.expiresAt).toLocaleDateString()}</strong>
                       </span>`
                    : ''
                }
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
              ${renderTabList({
                id: 'household-auth-tablist',
                ariaLabel: 'Household parent sign-in method',
                className: 'w-full bg-surface-container-lowest border border-surface-container-highest rounded-full p-1 grid grid-cols-2 gap-1',
                items: [
                  {
                    id: 'household-tab-google',
                    controls: 'household-tabpanel-google',
                    selected: householdAuthTab === 'google',
                    dataAttrs: { 'data-household-auth-tab': 'google' },
                    className: `min-h-[48px] rounded-full text-xs font-headline transition-all cursor-pointer ${householdAuthTab === 'google' ? 'bg-primary text-slate-950 font-black shadow-sm' : 'text-on-surface-variant hover:text-white font-bold'}`,
                    content: 'Google'
                  },
                  {
                    id: 'household-tab-email',
                    controls: 'household-tabpanel-email',
                    selected: householdAuthTab === 'email',
                    dataAttrs: { 'data-household-auth-tab': 'email' },
                    className: `min-h-[48px] rounded-full text-xs font-headline transition-all cursor-pointer ${householdAuthTab === 'email' ? 'bg-primary text-slate-950 font-black shadow-sm' : 'text-on-surface-variant hover:text-white font-bold'}`,
                    content: 'Email'
                  }
                ]
              })}

              ${renderTabPanel({
                id: `household-tabpanel-${householdAuthTab}`,
                labelledBy: `household-tab-${householdAuthTab}`,
                className: 'w-full',
                content: householdAuthTab === 'google' ? `
                <!-- Google Sign In Button -->
                <button
                  id="auth-google-signin-btn"
                  type="button"
                  class="w-full bg-[#ffffff] hover:bg-[#f1f5f9] text-[#1e293b] font-headline text-xs font-black py-3 min-h-[48px] rounded-xl flex items-center justify-center gap-2 shadow-xs border border-[#cbd5e1] active:scale-98 transition-all cursor-pointer ${isHouseholdAuthLoading ? 'opacity-60 pointer-events-none' : ''}"
                  ${isHouseholdAuthLoading ? 'disabled' : ''}
                >
                  <svg class="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                    <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                    <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
                    <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
                  </svg>
                  <span>${isHouseholdAuthLoading ? 'Connecting to Google...' : 'Sign in with Google'}</span>
                </button>
              ` : `
                <!-- Email Sign-In / Sign-Up / Reset Form -->
                <form id="household-email-form" class="flex flex-col gap-2" novalidate>
                  ${householdEmailMode === 'reset' ? `
                    <p class="text-[11px] text-on-surface-variant font-semibold">
                      Enter your parent email and we will send a password reset link.
                    </p>
                  ` : ''}
                  <div>
                    ${renderFormField({
                      id: 'household-email-input',
                      label: 'Parent email address',
                      srOnlyLabel: true,
                      wrapperClass: null,
                      invalid: Boolean(activeAuthError),
                      errorId: 'household-auth-error',
                      required: true,
                      controlHtml: `<input
                      id="household-email-input"
                      type="email"
                      autocomplete="email"
                      value="${escapeHtml(householdDraftEmail)}"
                      placeholder="Parent email address"
                      required
                      class="w-full bg-surface-container-lowest border ${activeAuthError ? 'border-error' : 'border-surface-container-highest focus:border-primary'} rounded-xl px-3.5 py-2.5 min-h-[48px] text-xs font-bold text-inverse-surface placeholder-on-surface-variant"
                    />`
                    })}
                  </div>
                  ${householdEmailMode !== 'reset' ? `
                    <div class="relative">
                      ${renderFormField({
                        id: 'household-password-input',
                        label: 'Password',
                        srOnlyLabel: true,
                        wrapperClass: null,
                        invalid: Boolean(activeAuthError),
                        errorId: 'household-auth-error',
                        required: true,
                        controlHtml: `<input
                        id="household-password-input"
                        type="password"
                        autocomplete="${householdEmailMode === 'signup' ? 'new-password' : 'current-password'}"
                        placeholder="${householdEmailMode === 'signup' ? 'Create password (8+ characters)' : 'Password'}"
                        required
                        class="w-full bg-surface-container-lowest border ${activeAuthError ? 'border-error' : 'border-surface-container-highest focus:border-primary'} rounded-xl pl-3.5 pr-12 py-2.5 min-h-[48px] text-xs font-bold text-inverse-surface placeholder-on-surface-variant"
                      />`
                      })}
                      <button
                        id="household-toggle-password-btn"
                        type="button"
                        aria-label="Show password"
                        class="absolute inset-y-0 right-0 min-w-[48px] min-h-[48px] flex items-center justify-center text-on-surface-variant hover:text-white cursor-pointer"
                      >
                        <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true" data-household-eye-open="true">
                          <path d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" stroke-linecap="round" stroke-linejoin="round"></path>
                          <path d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" stroke-linecap="round" stroke-linejoin="round"></path>
                        </svg>
                        <svg class="w-4 h-4 hidden" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true" data-household-eye-closed="true">
                          <path d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M3 3l18 18" stroke-linecap="round" stroke-linejoin="round"></path>
                        </svg>
                      </button>
                    </div>
                  ` : ''}
                  <button
                    id="household-email-submit-btn"
                    type="submit"
                    class="w-full bg-primary hover:brightness-110 text-slate-950 font-headline text-xs font-black py-3 min-h-[48px] rounded-xl border-b-4 border-emerald-700 active:translate-y-0.5 transition-all cursor-pointer ${isHouseholdAuthLoading ? 'opacity-60 pointer-events-none' : ''}"
                    ${isHouseholdAuthLoading ? 'disabled' : ''}
                  >
                    ${emailSubmitLabel}
                  </button>
                  <div class="flex items-center justify-center gap-4 text-[11px] text-on-surface-variant font-bold">
                    ${householdEmailMode === 'signin' ? `
                      <button id="household-mode-signup-btn" type="button" class="min-h-[48px] px-2 hover:text-primary cursor-pointer">
                        Create account
                      </button>
                      <button id="household-mode-reset-btn" type="button" class="min-h-[48px] px-2 hover:text-primary cursor-pointer">
                        Forgot password?
                      </button>
                    ` : `
                      <button id="household-mode-signin-btn" type="button" class="min-h-[48px] px-2 hover:text-primary cursor-pointer">
                        ${householdEmailMode === 'signup' ? 'Already have an account? Sign in' : 'Back to Sign In'}
                      </button>
                    `}
                  </div>
                </form>
              `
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

          <!-- Household Sync Code Box -->
          <div class="flex flex-col items-center text-center gap-3 py-1">
            <div class="w-full bg-surface-container-lowest p-3.5 rounded-2xl border-2 border-primary/40 flex flex-col items-center gap-1 shadow-inner">
              <span class="text-[10px] font-black uppercase text-secondary tracking-widest">${escapeHtml(household.name)} Sync Code</span>
              ${activeSyncCode ? `
                <span class="font-headline text-2xl font-black text-primary tracking-widest">${escapeHtml(activeSyncCode)}</span>
                <span class="text-[10px] text-on-surface-variant font-bold">Use on other family tablets or phones to sync this household</span>
              ` : `
                <span class="font-headline text-lg font-black text-amber-300 tracking-wide">Not linked yet</span>
                <span class="text-[10px] text-on-surface-variant font-bold">Heroes are saved on this device only. Create a household or join one with your family's code to sync.</span>
              `}
            </div>

            ${isQuotaExhaustedGlobal() ? `
              <div class="w-full bg-amber-500/15 border border-amber-500/40 rounded-xl p-2.5 text-[11px] text-amber-200 flex items-start gap-2">
                ${renderIcon('shield', { className: 'text-sm text-amber-400 shrink-0 mt-0.5' })}
                <span><strong>Local Mode Active:</strong> Cloud daily free write limit reached. All hero progress, coins, chores, and pets are safely preserved on this device.</span>
              </div>
            ` : ''}

            <!-- Connected Devices Status & Manual Sync Trigger -->
            <div class="w-full bg-surface-container-high p-3 rounded-xl border border-surface-container-highest flex items-center justify-between text-xs font-bold">
              <span class="text-on-surface-variant flex items-center gap-1.5">
                ${renderIcon('devices', { className: 'text-sm text-primary' })}
                ${Number(household.linkedDevices) || 1} Family Devices
              </span>
              
              <div class="flex items-center gap-2">
                <button id="household-force-sync-btn" type="button" class="bg-surface-container-lowest hover:bg-surface-bright text-secondary border border-secondary/30 font-headline text-[10px] font-black px-2.5 py-1 rounded-lg flex items-center gap-1 active:scale-95 transition-all shadow-xs">
                  ${renderIcon('refresh', { className: 'text-xs' })}
                  Sync Now
                </button>
                <span class="${isQuotaExhaustedGlobal() ? 'text-amber-400' : 'text-primary'} flex items-center gap-1 text-[11px]">
                  <span class="w-2 h-2 rounded-full ${isQuotaExhaustedGlobal() ? 'bg-amber-400' : 'bg-primary animate-ping'}"></span>
                  ${isQuotaExhaustedGlobal() ? 'Local Mode (Quota Safe)' : escapeHtml(household.lastSync || 'Cloud Synced')}
                </span>
              </div>
            </div>

            ${PARENT_INVITES_ENABLED ? `<!-- Parent Device Pairing Invite Token Generator -->
            <div class="w-full bg-surface-container-high p-3 rounded-2xl border border-surface-container-highest flex flex-col gap-2 text-left">
              <div class="flex items-center justify-between gap-2">
                <span class="text-[10px] font-black uppercase text-secondary tracking-wider flex items-center gap-1">
                  ${renderIcon('key', { className: 'text-sm normal-case shrink-0' })}
                  Pair New Device (15m Invite)
                </span>
                <div class="flex items-center gap-1.5 shrink-0">
                  <button id="household-generate-invite-btn" type="button" class="bg-primary/20 hover:bg-primary/30 text-primary border border-primary/40 font-headline text-[10px] font-black px-2.5 py-1 rounded-lg active:scale-95 transition-all whitespace-nowrap">
                    Generate Invite
                  </button>
                  <button id="household-revoke-invites-btn" type="button" class="bg-error/15 hover:bg-error/25 text-error border border-error/30 font-headline text-[10px] font-black px-2 py-1 rounded-lg active:scale-95 transition-all whitespace-nowrap" title="Invalidate all active invite tokens">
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
                    <button id="household-copy-invite-btn" type="button" class="bg-surface-container-highest hover:bg-surface-bright text-inverse-surface font-headline text-[10px] font-black px-2.5 py-1 rounded-lg shrink-0 active:scale-95">
                      Copy Token
                    </button>
                  </div>
                  <span class="text-[9px] text-on-surface-variant font-bold">
                    Single-use token · expires at ${new Date(activeInviteState.expiresAtMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
              `
                  : activeInviteState?.error
                    ? `<span class="text-[10px] text-error font-bold">${escapeHtml(activeInviteState.error)}</span>`
                    : activeInviteState?.status
                      ? `<span class="text-[10px] text-primary font-bold">${escapeHtml(activeInviteState.status)}</span>`
                      : `<span class="text-[10px] text-on-surface-variant font-medium">Unlock Parent Portal or sign in with Google to generate a single-use invite token for a new family tablet.</span>`
              }
            </div>` : ''}

            <!-- Join Existing Household Option -->
            <div class="w-full bg-surface-container-lowest p-3 rounded-2xl border border-surface-container-highest flex flex-col gap-2">
              <label for="household-join-input" class="text-[10px] font-black uppercase text-on-surface-variant tracking-wider text-left">Join Another Household</label>
              <div class="flex flex-col gap-2">
                <input type="text" id="household-join-input" placeholder="Household Code (e.g. HERO-1234)" class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl px-3 py-2 text-xs font-black uppercase tracking-wider text-inverse-surface focus:border-secondary" />
                <div class="flex gap-2">
                  ${PARENT_INVITES_ENABLED ? `<label for="household-join-invite-input" class="sr-only">Parent Invite Token</label>
                  <input type="text" id="household-join-invite-input" placeholder="Parent Invite Token (new device)" class="flex-1 bg-surface-container-high border border-surface-container-highest rounded-xl px-3 py-2 text-xs font-mono font-bold text-inverse-surface focus:border-secondary" />` : ''}
                  <button id="household-join-btn" type="button" class="bg-secondary hover:brightness-110 text-on-secondary font-headline text-xs font-black px-3 py-2 rounded-xl chunky-btn-sm active:scale-95">
                    Join
                  </button>
                </div>
              </div>
            </div>
          </div>

          <!-- Action Buttons -->
          <div class="flex gap-2">
            <button id="household-create-fresh-btn" type="button" class="bg-surface-container-highest hover:bg-surface-bright text-secondary font-headline text-xs font-black py-3 px-3 rounded-xl border border-surface-container-highest chunky-btn-sm flex items-center gap-1 cursor-pointer" title="Generate a brand new household and code">
              ${renderIcon('add_home', { className: 'text-sm' })}
              New
            </button>
            <button id="household-copy-btn" type="button" class="flex-1 bg-surface-container-highest hover:bg-surface-bright text-inverse-surface font-headline text-xs font-black py-3 rounded-xl border border-surface-container-low chunky-btn-sm cursor-pointer">
              Copy Code
            </button>
            <button id="household-close-action-btn" type="button" class="flex-1 bg-primary text-on-primary font-headline text-xs font-black py-3 rounded-xl chunky-btn border-primary-container cursor-pointer">
              Done
            </button>
          </div>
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
    store.notify();
  });

  window.addEventListener('close-household-modal', () => {
    closeHouseholdModal();
  });
}

export function attachHouseholdLinkModalListeners() {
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

  bindTabList('household-auth-tablist', {
    onSelect: (tabEl) => {
      const nextTab = tabEl.getAttribute('data-household-auth-tab');
      if (!nextTab || householdAuthTab === nextTab) return;
      Sound.click();
      householdAuthTab = nextTab;
      householdAuthError = '';
      householdAuthSuccess = '';
      store.clearAuthError();
      store.notify();
    }
  });

  const modeSignUpBtn = document.getElementById('household-mode-signup-btn');
  if (modeSignUpBtn) {
    modeSignUpBtn.addEventListener('click', () => {
      Sound.click();
      const emailInput = document.getElementById('household-email-input');
      if (emailInput) householdDraftEmail = emailInput.value.trim();
      householdEmailMode = 'signup';
      householdAuthError = '';
      householdAuthSuccess = '';
      store.clearAuthError();
      store.notify();
    });
  }

  const modeResetBtn = document.getElementById('household-mode-reset-btn');
  if (modeResetBtn) {
    modeResetBtn.addEventListener('click', () => {
      Sound.click();
      const emailInput = document.getElementById('household-email-input');
      if (emailInput) householdDraftEmail = emailInput.value.trim();
      householdEmailMode = 'reset';
      householdAuthError = '';
      householdAuthSuccess = '';
      store.clearAuthError();
      store.notify();
    });
  }

  const modeSignInBtn = document.getElementById('household-mode-signin-btn');
  if (modeSignInBtn) {
    modeSignInBtn.addEventListener('click', () => {
      Sound.click();
      const emailInput = document.getElementById('household-email-input');
      if (emailInput) householdDraftEmail = emailInput.value.trim();
      householdEmailMode = 'signin';
      householdAuthError = '';
      householdAuthSuccess = '';
      store.clearAuthError();
      store.notify();
    });
  }

  const togglePasswordBtn = document.getElementById('household-toggle-password-btn');
  if (togglePasswordBtn) {
    togglePasswordBtn.addEventListener('click', () => {
      const passwordInput = document.getElementById('household-password-input');
      if (!passwordInput) return;
      const isHidden = passwordInput.type === 'password';
      passwordInput.type = isHidden ? 'text' : 'password';
      togglePasswordBtn.setAttribute('aria-label', isHidden ? 'Hide password' : 'Show password');
      const eyeOpen = togglePasswordBtn.querySelector('[data-household-eye-open]');
      const eyeClosed = togglePasswordBtn.querySelector('[data-household-eye-closed]');
      if (eyeOpen) eyeOpen.classList.toggle('hidden', isHidden);
      if (eyeClosed) eyeClosed.classList.toggle('hidden', !isHidden);
    });
  }

  const householdEmailInputEl = document.getElementById('household-email-input');
  const householdPasswordInputEl = document.getElementById('household-password-input');
  const clearHouseholdAuthFieldError = () => {
    if (householdAuthError || store.getAuthError() || householdEmailInputEl?.getAttribute?.('aria-invalid') === 'true' || householdPasswordInputEl?.getAttribute?.('aria-invalid') === 'true') {
      householdAuthError = '';
      store.clearAuthError();
      const bannerEl = document.getElementById('household-auth-error');
      setFieldError(householdEmailInputEl, bannerEl, '');
      setFieldError(householdPasswordInputEl, bannerEl, '');
    }
  };
  householdEmailInputEl?.addEventListener('input', clearHouseholdAuthFieldError);
  householdPasswordInputEl?.addEventListener('input', clearHouseholdAuthFieldError);

  const emailForm = document.getElementById('household-email-form');
  if (emailForm) {
    emailForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (isHouseholdAuthLoading) return;

      const emailInput = document.getElementById('household-email-input');
      const passwordInput = document.getElementById('household-password-input');
      const email = emailInput?.value?.trim() || '';
      const password = passwordInput?.value || '';
      householdDraftEmail = email;

      Sound.click();
      isHouseholdAuthLoading = true;
      householdAuthError = '';
      householdAuthSuccess = '';
      store.clearAuthError();
      store.notify();

      try {
        if (householdEmailMode === 'reset') {
          await firebaseAuth.sendPasswordReset(email);
          householdAuthSuccess = `Password reset email sent to ${email}. Check your inbox, then sign in with your new password.`;
          householdEmailMode = 'signin';
        } else if (householdEmailMode === 'signup') {
          await firebaseAuth.signUpWithEmail(email, password);
        } else {
          await firebaseAuth.signInWithEmail(email, password);
        }
      } catch (err) {
        console.warn('Household email auth error:', err);
        householdAuthError = err?.message || 'Could not complete email sign-in. Please try again.';
      } finally {
        isHouseholdAuthLoading = false;
        store.notify();
      }
    });
  }

  const googleBtn = document.getElementById('auth-google-signin-btn');
  if (googleBtn) {
    googleBtn.addEventListener('click', async () => {
      if (isHouseholdAuthLoading) return;
      Sound.click();
      isHouseholdAuthLoading = true;
      householdAuthError = '';
      householdAuthSuccess = '';
      store.clearAuthError();
      store.notify();

      try {
        await firebaseAuth.signInWithGoogle();
      } catch (err) {
        console.warn('Household Google sign-in error:', err);
        householdAuthError = err?.message || 'Google sign-in could not be completed. Please try again.';
      } finally {
        isHouseholdAuthLoading = false;
        store.notify();
      }
    });
  }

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
          Local Mode Active
        `;
        store.showNotice({
          title: 'Local Mode Active',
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
          copyBtn.textContent = 'Copied!';
          announceStatus('Household code copied', { politeness: 'polite' });
          setTimeout(() => {
            copyBtn.textContent = 'Copy Code';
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
          error: err?.message || 'Unlock Parent Portal (PIN) or sign in with Google to generate an invite token.',
          status: null
        };
      } finally {
        store.notify();
      }
    });
  }

  const revokeInvitesBtn = document.getElementById('household-revoke-invites-btn');
  if (revokeInvitesBtn) {
    revokeInvitesBtn.addEventListener('click', async () => {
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
          status: 'All active invite tokens have been revoked.'
        };
      } catch (err) {
        Sound.hit();
        activeInviteState = {
          token: null,
          expiresAtMs: null,
          error: err?.message || 'Could not revoke invite tokens.',
          status: null
        };
      } finally {
        store.notify();
      }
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
        announceStatus('Could not copy invite token automatically', { politeness: 'polite' });
        return;
      }
      Promise.resolve(clipboard.writeText(token))
        .then(() => {
          Sound.fanfare();
          copyInviteBtn.textContent = 'Copied!';
          announceStatus('Invite token copied', { politeness: 'polite' });
          setTimeout(() => {
            copyInviteBtn.textContent = 'Copy Token';
          }, 1500);
        })
        .catch((err) => {
          reportError(err, { service: 'HouseholdLinkModal', op: 'copyInviteToken' });
          Sound.hit();
          announceStatus('Could not copy invite token automatically', { politeness: 'polite' });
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
            message: res?.error || 'Please check the code and invite token and try again.',
            tone: 'error',
            icon: 'error'
          });
        }
      }
    });
  }
}
