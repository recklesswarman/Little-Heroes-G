import { store, KID_AVATARS } from '../state/store.js';
import { renderTabList, renderTabPanel, renderToggleGroup, bindTabList } from '../utils/ariaControls.js';
import { firebaseAuth } from '../services/firebaseAuthService.js';
import { Sound } from '../audio/sfx.js';
import { speakRex } from '../services/voiceService.js';
import { renderIcon } from '../utils/icon.js';
import { modalDialogAttrs } from '../utils/modalDialogA11y.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { getInstallPromptState, promptPwaInstall, subscribeInstallPrompt } from '../pwa/installPrompt.js';
import { usableHouseholdCode } from '../utils/householdHeuristics.js';
import { renderFormField, setFieldError } from '../utils/formFieldHelpers.js';

const AVATAR_BTN_BASE_CLASS = 'landing-avatar-btn relative rounded-2xl p-1 border-3 transition-all active:scale-95 min-h-[54px] flex items-center justify-center cursor-pointer';
const AVATAR_BTN_SELECTED_CLASS = 'border-primary bg-primary/20 scale-105 shadow-md ring-2 ring-primary/50';
const AVATAR_BTN_UNSELECTED_CLASS = 'border-surface-container-highest bg-surface-container-high hover:border-surface-bright';
const SELECTED_AVATAR_CLASSES = AVATAR_BTN_SELECTED_CLASS.split(' ');
const UNSELECTED_AVATAR_CLASSES = AVATAR_BTN_UNSELECTED_CLASS.split(' ');

const MAX_SETUP_CHILDREN = 4;

let familyNameDraft = null;
let draftChildren = [{ name: '', avatar: KID_AVATARS[0].url }];
let activeChildAvatarIndex = 0;
let authErrorMessage = '';
let authErrorCode = '';
let authSuccessMessage = '';
let isAuthLoading = false;
let activeAuthTab = 'google'; // 'google' | 'email'
let emailAuthMode = 'signin'; // 'signin' | 'signup' | 'reset'
let draftEmail = '';
let joinErrorMessage = '';
let isJoinLoading = false;
let joinCodeDraft = '';
let verificationFeedbackMessage = '';
let verificationFeedbackTone = 'info'; // 'info' | 'success' | 'error'
let isVerificationActionLoading = false;
let handoffCopiedFeedback = false;
let handoffShareFeedback = '';
let handoffShowManualInstall = false;
let handoffInstallMessage = '';
let handoffShowQuickAdd = false;

subscribeInstallPrompt(() => {
  if (store.getState()?.householdSetupStep === 'handoff') {
    store.notify();
  }
});

function ensureDraftChildrenValid() {
  if (!Array.isArray(draftChildren) || draftChildren.length === 0) {
    draftChildren = [{ name: '', avatar: KID_AVATARS[0].url }];
  }
  if (draftChildren.length > MAX_SETUP_CHILDREN) {
    draftChildren = draftChildren.slice(0, MAX_SETUP_CHILDREN);
  }
  if (activeChildAvatarIndex < 0 || activeChildAvatarIndex >= draftChildren.length) {
    activeChildAvatarIndex = 0;
  }
}

export function setLandingAuthUiState(next = {}) {
  if (typeof next.activeAuthTab === 'string') activeAuthTab = next.activeAuthTab;
  if (typeof next.emailAuthMode === 'string') emailAuthMode = next.emailAuthMode;
  if (typeof next.authErrorMessage === 'string') authErrorMessage = next.authErrorMessage;
  if (typeof next.authErrorCode === 'string') authErrorCode = next.authErrorCode;
  if (typeof next.authSuccessMessage === 'string') authSuccessMessage = next.authSuccessMessage;
  if (typeof next.draftEmail === 'string') draftEmail = next.draftEmail;
  if (typeof next.isAuthLoading === 'boolean') isAuthLoading = next.isAuthLoading;
  if (typeof next.verificationFeedbackMessage === 'string') verificationFeedbackMessage = next.verificationFeedbackMessage;
  if (typeof next.verificationFeedbackTone === 'string') verificationFeedbackTone = next.verificationFeedbackTone;
  if (typeof next.isVerificationActionLoading === 'boolean') isVerificationActionLoading = next.isVerificationActionLoading;
}

function resetOnboardingDrafts() {
  familyNameDraft = null;
  draftChildren = [{ name: '', avatar: KID_AVATARS[0].url }];
  activeChildAvatarIndex = 0;
  joinCodeDraft = '';
  joinErrorMessage = '';
  isJoinLoading = false;
}

export function resetCreateHouseholdDraft() {
  resetOnboardingDrafts();
}

// Typed drafts belong to whoever was signed in; forget them once that parent signs out.
let lastDraftOwnerUid = null;

export function renderLandingAuthModal() {
  const state = store.getState();
  const draftOwnerUid = state.household?.parentUser?.uid || null;
  if (lastDraftOwnerUid && draftOwnerUid !== lastDraftOwnerUid) {
    draftEmail = '';
    resetOnboardingDrafts();
    verificationFeedbackMessage = '';
    verificationFeedbackTone = 'info';
  }
  lastDraftOwnerUid = draftOwnerUid;
  const step = (!state.isAuthenticated || !state.isHouseholdConfigured) && state.householdSetupStep === 'ready'
    ? 'auth'
    : (state.householdSetupStep || 'auth');
  const parentUser = state.household?.parentUser && !state.household.parentUser.isAnonymous ? state.household.parentUser : null;
  const parentDisplayName = parentUser?.displayName || 'Parent';

  const isHandoff = step === 'handoff';
  const cardWidthClass = isHandoff ? 'max-w-[410px] bg-[#0d1522] border-slate-800/90' : 'max-w-lg bg-surface-container border-4 border-surface-container-highest/80';

  return `
    <div id="landing-auth-modal-root" class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/90 backdrop-blur-xl overflow-y-auto select-none animate-fade-in">
      
      <!-- Background Ambient Lighting Glows -->
      <div class="fixed -top-20 -left-20 w-96 h-96 rounded-full bg-primary/20 blur-3xl pointer-events-none"></div>
      <div class="fixed -bottom-20 -right-20 w-96 h-96 rounded-full bg-secondary/20 blur-3xl pointer-events-none"></div>

      <div ${modalDialogAttrs('landing-auth', 'landing-auth-modal-title')} class="relative w-full ${cardWidthClass} rounded-[32px] p-5 sm:p-7 card-shadow-lg shadow-2xl border flex flex-col gap-5 my-auto overflow-hidden">
        
        ${step === 'auth' ? renderWelcomeAuthScreen() : ''}
        ${step === 'choice' ? renderHouseholdChoiceScreen(parentDisplayName, parentUser) : ''}
        ${step === 'create' ? renderCreateHouseholdScreen(parentDisplayName) : ''}
        ${step === 'join' ? renderJoinHouseholdScreen() : ''}
        ${step === 'handoff' ? renderHouseholdHandoffScreen() : ''}

      </div>
    </div>
  `;
}

/**
 * Screen 1: Welcome Auth Wall
 * High-conversion, friendly Google 1-click login wall + Interactive Guest Preview
 */
function renderWelcomeAuthScreen() {
  const state = store.getState();
  // The retired shared code counts as no code: it is never shown or resumed.
  const existingCode = usableHouseholdCode(state.household?.syncCode);
  const existingName = state.household?.name || 'My Family';
  const hasParent = Boolean(
    (state.household?.parentUser &&
      !state.household.parentUser.isAnonymous &&
      (state.household.parentUser.uid || state.household.parentUser.email)) ||
    (state.household?.parents && state.household.parents.length > 0) ||
    (state.household?.parentEmails && state.household.parentEmails.length > 0)
  );
  const hasCustomHeroes = Array.isArray(state.heroes) && (
    state.heroes.length > 1 ||
    state.heroes.some(h => (
      (h.name && h.name !== 'Little Hero') ||
      (h.points && Number(h.points) > 0) ||
      (h.coins && Number(h.coins) > 0) ||
      (h.level && Number(h.level) > 1)
    ))
  );

  const myDeviceId = (typeof localStorage !== 'undefined') ? localStorage.getItem('stitch_device_id') : null;
  const isDeviceRevoked = Boolean(
    state.isDeviceRevoked === true ||
    (myDeviceId && (
      state.devices?.[myDeviceId]?.revoked === true ||
      (Array.isArray(state.revokedDeviceIds) && state.revokedDeviceIds.includes(myDeviceId))
    ))
  );

  const hasExistingHousehold = Boolean(!isDeviceRevoked && (existingCode || hasParent || hasCustomHeroes));
  // Without a household code of its own, Resume keeps this device's heroes local-only.
  const displayCode = existingCode || 'this device only';
  const activeAuthError = authErrorMessage || store.getAuthError();

  const emailSubmitLabel = isAuthLoading
    ? (emailAuthMode === 'signup' ? 'Creating Account...' : emailAuthMode === 'reset' ? 'Sending Reset Link...' : 'Signing In...')
    : (emailAuthMode === 'signup' ? 'Create Account' : emailAuthMode === 'reset' ? 'Send Reset Link' : 'Sign In with Email');

  return `
    <!-- Top Mascot & Title -->
    <div class="flex flex-col items-center text-center gap-2">
      <div class="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-linear-to-br from-emerald-400 via-primary to-teal-500 p-1 shadow-lg shadow-primary/30 flex items-center justify-center">
        <span class="text-3xl sm:text-4xl select-none" role="img" aria-label="Rex">🦖</span>
      </div>
      <span class="inline-block bg-amber-400 text-slate-950 font-headline font-black text-[10px] tracking-wider uppercase px-3 py-0.5 rounded-full shadow-sm">
        FAMILY SAFE
      </span>

      <div class="flex flex-col gap-1">
        <h1 id="landing-auth-modal-title" class="font-headline text-2xl sm:text-3xl font-black text-white tracking-tight leading-tight">
          Little Hero Adventures
        </h1>
        <p class="text-xs sm:text-sm text-slate-300 font-semibold max-w-xs mx-auto leading-snug">
          Gamified habits, 3D companion pets, and real-time cross-device sync for your household.
        </p>
      </div>
    </div>

    <!-- Feature Pillars (compact for 390x844 mobile viewports) -->
    <div class="grid grid-cols-1 gap-2 bg-surface-container-high/70 p-3 rounded-2xl border border-surface-container-highest/60 text-left">
      <div class="flex items-center gap-3">
        <div class="w-8 h-8 rounded-full bg-primary/20 text-primary border border-primary/25 flex items-center justify-center shrink-0 text-base">
          🛡️
        </div>
        <div class="flex flex-col min-w-0">
          <span class="font-headline text-xs font-black text-white leading-tight">Private & Isolated Family Cloud</span>
          <span class="text-[11px] text-slate-400 font-medium truncate">No stranger data. Your family habits stay private.</span>
        </div>
      </div>

      <div class="flex items-center gap-3">
        <div class="w-8 h-8 rounded-full bg-sky-500/20 text-sky-300 border border-sky-400/25 flex items-center justify-center shrink-0 text-base">
          📱
        </div>
        <div class="flex flex-col min-w-0">
          <span class="font-headline text-xs font-black text-white leading-tight">Real-Time Multi-Device Sync</span>
          <span class="text-[11px] text-slate-400 font-medium truncate">Parents' phones and kids' tablets update together.</span>
        </div>
      </div>

      <div class="flex items-center gap-3">
        <div class="w-8 h-8 rounded-full bg-amber-400/20 text-amber-300 border border-amber-400/25 flex items-center justify-center shrink-0 text-base">
          🪥
        </div>
        <div class="flex flex-col min-w-0">
          <span class="font-headline text-xs font-black text-white leading-tight">Dentist-Approved Fun</span>
          <span class="text-[11px] text-slate-400 font-medium truncate">2-minute AR tooth timer, chore bounties & dino workouts.</span>
        </div>
      </div>
    </div>

    <!-- Revocation Notice if device was logged out by parent -->
    ${isDeviceRevoked ? `
      <div class="bg-amber-500/20 border-2 border-amber-500/50 rounded-2xl p-3 text-amber-300 text-xs font-bold flex items-center gap-2.5">
        ${renderIcon('phonelink_erase', { className: 'text-xl shrink-0' })}
        <span><strong class="font-headline font-black">Device Logged Out by Parent:</strong> This device was logged out of the household by a parent. Please enter your family sync code below or sign in to reconnect.</span>
      </div>
    ` : ''}

    <!-- Inline Error Notice (Explorer Color Palette: Solar Amber) -->
    ${activeAuthError ? `
      <div id="auth-error-banner" role="alert" class="bg-secondary/10 border border-secondary/40 rounded-2xl p-3.5 text-secondary-fixed text-xs font-bold flex flex-col gap-2.5 text-left">
        <div class="flex items-start justify-between gap-3">
          <div class="flex items-start gap-2.5 min-w-0 flex-1">
            ${renderIcon('warning', { className: 'text-base text-secondary shrink-0 mt-0.5' })}
            <span data-auth-error-message="true" class="leading-relaxed break-words"></span>
          </div>
          ${activeAuthTab === 'google' ? `
            <button
              id="btn-auth-retry"
              type="button"
              class="shrink-0 px-3 py-1.5 rounded-xl border border-secondary/50 text-secondary-fixed font-headline text-xs font-black hover:bg-secondary/15 active:scale-95 transition-all cursor-pointer ${isAuthLoading ? 'opacity-60 pointer-events-none' : ''}"
              ${isAuthLoading ? 'disabled' : ''}
            >
              Retry
            </button>
          ` : ''}
        </div>
        ${activeAuthTab === 'google' ? `
          <div class="flex items-center gap-2 pt-0.5">
            <button
              type="button"
              id="auth-error-try-email-btn"
              class="flex-1 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-400/40 rounded-xl px-3 min-h-[48px] text-xs font-black transition-colors cursor-pointer"
            >
              Try Email Sign-In
            </button>
            <button
              type="button"
              id="auth-error-use-code-btn"
              class="flex-1 bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/40 rounded-xl px-3 min-h-[48px] text-xs font-black transition-colors cursor-pointer"
            >
              Use Sync Code
            </button>
          </div>
        ` : renderEmailErrorRecoveryButtons(authErrorCode)}
      </div>
    ` : ''}

    <!-- Inline Success Notice (e.g. Password Reset Sent) -->
    ${authSuccessMessage ? `
      <div role="status" class="bg-emerald-500/20 border-2 border-emerald-400/50 rounded-2xl p-3 text-emerald-200 text-xs font-bold flex items-start gap-2 text-left">
        ${renderIcon('check_circle', { className: 'text-base text-emerald-300 shrink-0 mt-0.5' })}
        <span data-auth-success-message="true" class="leading-snug"></span>
      </div>
    ` : ''}

    ${hasExistingHousehold ? `
      <!-- Active Household Detected: 1-Click Resume Button -->
      <button 
        id="auth-resume-household-btn" 
        class="w-full bg-linear-to-r from-emerald-500 via-teal-500 to-primary hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-headline text-base font-black py-3.5 px-5 min-h-[52px] rounded-2xl shadow-xl flex items-center justify-center gap-2 border-b-4 border-emerald-700 active:translate-y-1 active:border-b-0 transition-all cursor-pointer ring-2 ring-emerald-400/40"
      >
        <span class="text-lg">🏠</span>
        <span>Resume ${escapeHtml(existingName)} (${escapeHtml(displayCode)})</span>
        <span class="text-lg">➔</span>
      </button>

      <div class="flex items-center gap-3">
        <div class="h-px bg-surface-container-highest/80 flex-1"></div>
        <span class="text-[10px] uppercase font-black tracking-wider text-slate-400">or parent sign in</span>
        <div class="h-px bg-surface-container-highest/80 flex-1"></div>
      </div>
    ` : ''}

    <!-- Parent Sign-In Section (Google | Email Segmented Control) -->
    <div class="flex flex-col gap-3">
      ${renderTabList({
        id: 'auth-method-tablist',
        ariaLabel: 'Parent sign-in method',
        className: 'w-full bg-surface-container-lowest border border-surface-container-highest/80 rounded-full p-1 grid grid-cols-2 gap-1',
        items: [
          {
            id: 'auth-tab-google',
            controls: 'auth-tabpanel-google',
            selected: activeAuthTab === 'google',
            dataAttrs: { 'data-auth-tab': 'google' },
            className: `min-h-[48px] rounded-full text-sm font-headline transition-all cursor-pointer ${activeAuthTab === 'google' ? 'bg-primary text-slate-950 font-black shadow-sm' : 'text-slate-300 hover:text-white font-bold'}`,
            content: 'Google'
          },
          {
            id: 'auth-tab-email',
            controls: 'auth-tabpanel-email',
            selected: activeAuthTab === 'email',
            dataAttrs: { 'data-auth-tab': 'email' },
            className: `min-h-[48px] rounded-full text-sm font-headline transition-all cursor-pointer ${activeAuthTab === 'email' ? 'bg-primary text-slate-950 font-black shadow-sm' : 'text-slate-300 hover:text-white font-bold'}`,
            content: 'Email'
          }
        ]
      })}

      ${renderTabPanel({
        id: `auth-tabpanel-${activeAuthTab}`,
        labelledBy: `auth-tab-${activeAuthTab}`,
        content: activeAuthTab === 'google' ? `
        <div class="flex flex-col gap-2">
          <button 
            id="auth-google-signin-btn" 
            type="button"
            class="w-full bg-white hover:bg-slate-100 text-slate-900 font-headline text-base sm:text-lg font-black py-3.5 px-6 min-h-[56px] rounded-2xl shadow-xl flex items-center justify-center gap-3 border-b-4 border-slate-300 active:translate-y-1 active:border-b-0 transition-all cursor-pointer ${isAuthLoading ? 'opacity-60 pointer-events-none' : ''}"
            ${isAuthLoading ? 'disabled' : ''}
          >
            <!-- Official Google 'G' SVG Logo -->
            <svg class="w-6 h-6 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
              <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
              <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
              <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
            </svg>
            <span>${isAuthLoading ? 'Connecting to Google...' : 'Continue with Google'}</span>
          </button>
          <p class="text-[11px] text-slate-400 text-center font-medium">
            Works on mobile browsers and installed home-screen apps
          </p>
        </div>
      ` : `
        <form id="auth-email-form" class="flex flex-col gap-2.5" novalidate>
          ${emailAuthMode === 'reset' ? `
            <p class="text-xs text-slate-300 font-semibold text-left px-1">
              Enter your parent email address and we will send you a password reset link.
            </p>
          ` : ''}
          <div>
            ${renderFormField({
              id: 'auth-email-input',
              label: 'Parent email address',
              srOnlyLabel: true,
              wrapperClass: null,
              invalid: Boolean(activeAuthError),
              errorId: 'auth-error-banner',
              required: true,
              controlHtml: `<input
              id="auth-email-input"
              type="email"
              autocomplete="email"
              value="${escapeHtml(draftEmail)}"
              placeholder="Parent email address"
              required
              class="w-full bg-surface-container-lowest border ${activeAuthError ? 'border-error' : 'border-surface-container-highest focus:border-primary'} rounded-xl px-4 py-3 min-h-[48px] text-sm font-semibold text-white placeholder-slate-400 focus:ring-2 focus:ring-primary/30 transition-all"
            />`
            })}
          </div>

          ${emailAuthMode !== 'reset' ? `
            <div class="relative">
              ${renderFormField({
                id: 'auth-password-input',
                label: 'Password',
                srOnlyLabel: true,
                wrapperClass: null,
                invalid: Boolean(activeAuthError),
                errorId: 'auth-error-banner',
                required: true,
                controlHtml: `<input
                id="auth-password-input"
                type="password"
                autocomplete="${emailAuthMode === 'signup' ? 'new-password' : 'current-password'}"
                placeholder="${emailAuthMode === 'signup' ? 'Create password (8+ characters)' : 'Password'}"
                required
                class="w-full bg-surface-container-lowest border ${activeAuthError ? 'border-error' : 'border-surface-container-highest focus:border-primary'} rounded-xl pl-4 pr-12 py-3 min-h-[48px] text-sm font-semibold text-white placeholder-slate-400 focus:ring-2 focus:ring-primary/30 transition-all"
              />`
              })}
              <button
                id="auth-toggle-password-btn"
                type="button"
                aria-label="Show password"
                class="absolute inset-y-0 right-0 min-w-[48px] min-h-[48px] flex items-center justify-center text-slate-400 hover:text-white transition-colors cursor-pointer"
              >
                <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true" data-password-eye-open="true">
                  <path d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" stroke-linecap="round" stroke-linejoin="round"></path>
                  <path d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" stroke-linecap="round" stroke-linejoin="round"></path>
                </svg>
                <svg class="w-4 h-4 hidden" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true" data-password-eye-closed="true">
                  <path d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M3 3l18 18" stroke-linecap="round" stroke-linejoin="round"></path>
                </svg>
              </button>
            </div>
          ` : ''}

          <button
            id="auth-email-submit-btn"
            type="submit"
            class="w-full bg-primary hover:brightness-110 text-slate-950 font-headline text-base font-black py-3 px-6 min-h-[50px] rounded-xl shadow-lg border-b-4 border-emerald-700 active:translate-y-0.5 active:border-b-2 transition-all cursor-pointer ${isAuthLoading ? 'opacity-60 pointer-events-none' : ''}"
            ${isAuthLoading ? 'disabled' : ''}
          >
            ${emailSubmitLabel}
          </button>

          <div class="flex items-center justify-center gap-4 text-xs text-slate-300 font-semibold">
            ${emailAuthMode === 'signin' ? `
              <button id="auth-mode-signup-btn" type="button" class="min-h-[48px] px-2 hover:text-primary transition-colors cursor-pointer">
                Create account
              </button>
              <button id="auth-mode-reset-btn" type="button" class="min-h-[48px] px-2 hover:text-primary transition-colors cursor-pointer">
                Forgot password?
              </button>
            ` : `
              <button id="auth-mode-signin-btn" type="button" class="min-h-[48px] px-2 hover:text-primary transition-colors cursor-pointer">
                ${emailAuthMode === 'signup' ? 'Already have an account? Sign in' : 'Back to Sign In'}
              </button>
            `}
          </div>
        </form>
      `
      })}

      <!-- 1-Tap Read-Only Interactive Guest Preview -->
      <button
        id="auth-try-preview-btn"
        type="button"
        class="w-full bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 hover:text-emerald-200 font-headline text-sm sm:text-base font-extrabold py-3.5 px-4 min-h-[50px] rounded-2xl border-2 border-emerald-400/50 hover:border-emerald-400 flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-98"
      >
        <span>✨</span>
        <span>Try Interactive Preview</span>
      </button>

      <div class="flex items-center gap-3">
        <div class="h-px bg-surface-container-highest/80 flex-1"></div>
        <span class="text-[10px] uppercase font-black tracking-widest text-slate-400">or</span>
        <div class="h-px bg-surface-container-highest/80 flex-1"></div>
      </div>

      <!-- Gold-Outlined Family Sync Code Button -->
      <button 
        id="auth-enter-code-direct-btn"
        type="button"
        class="w-full bg-transparent hover:bg-secondary/10 text-secondary hover:text-amber-300 font-headline text-sm sm:text-base font-bold py-3 px-4 min-h-[48px] rounded-2xl border border-secondary/60 hover:border-secondary flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-98"
      >
        <svg class="w-4 h-4 shrink-0 text-slate-300" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" stroke-linecap="round" stroke-linejoin="round"></path>
        </svg>
        <span>I Have a Family Sync Code (HERO-XXXX)</span>
      </button>
    </div>
  `;
}

function renderEmailErrorRecoveryButtons(errorCode) {
  const code = String(errorCode || '').toLowerCase();

  if (code === 'auth/email-already-in-use') {
    return `
      <div class="flex items-center gap-2 pt-0.5">
        <button
          type="button"
          id="auth-error-signin-instead-btn"
          class="flex-1 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-400/40 rounded-xl px-3 min-h-[48px] text-xs font-black transition-colors cursor-pointer"
        >
          Sign In Instead
        </button>
        <button
          type="button"
          id="auth-error-forgot-password-btn"
          class="flex-1 bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/40 rounded-xl px-3 min-h-[48px] text-xs font-black transition-colors cursor-pointer"
        >
          Forgot Password
        </button>
      </div>
    `;
  }

  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/invalid-login-credentials' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return `
      <div class="flex items-center gap-2 pt-0.5">
        <button
          type="button"
          id="auth-error-forgot-password-btn"
          class="flex-1 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-400/40 rounded-xl px-3 min-h-[48px] text-xs font-black transition-colors cursor-pointer"
        >
          Forgot Password
        </button>
        <button
          type="button"
          id="auth-error-create-account-btn"
          class="flex-1 bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/40 rounded-xl px-3 min-h-[48px] text-xs font-black transition-colors cursor-pointer"
        >
          Create Account
        </button>
      </div>
    `;
  }

  return `
    <div class="flex items-center gap-2 pt-0.5">
      <button
        type="button"
        id="auth-error-email-retry-btn"
        class="flex-1 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-400/40 rounded-xl px-3 min-h-[48px] text-xs font-black transition-colors cursor-pointer"
      >
        Try Again
      </button>
      <button
        type="button"
        id="auth-error-use-code-btn"
        class="flex-1 bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/40 rounded-xl px-3 min-h-[48px] text-xs font-black transition-colors cursor-pointer"
      >
        Use Sync Code
      </button>
    </div>
  `;
}

/**
 * Screen 2: Household Choice Screen (New Parent Account)
 * 2-Card Choice: Create New Family vs Join Existing Household
 */
function renderHouseholdChoiceScreen(parentDisplayName, parentUser = null) {
  const safeParentName = escapeHtml(parentDisplayName);
  const isEmailUnverified = Boolean(
    parentUser &&
    !parentUser.isAnonymous &&
    parentUser.email &&
    parentUser.emailVerified === false
  );
  const feedbackColorClass = verificationFeedbackTone === 'success'
    ? 'text-emerald-200'
    : verificationFeedbackTone === 'error'
      ? 'text-secondary-fixed'
      : 'text-slate-200';
  return `
    <div class="flex flex-col items-center text-center gap-2">
      <div class="w-14 h-14 rounded-2xl bg-secondary/20 text-secondary border border-secondary/40 flex items-center justify-center text-2xl shadow-xs">
        👋
      </div>
      <h2 id="landing-auth-modal-title" class="font-headline text-xl sm:text-2xl font-black text-white">
        Welcome, ${safeParentName}!
      </h2>
      <p class="text-xs sm:text-sm text-slate-300 font-bold max-w-sm mx-auto">
        ${isEmailUnverified
          ? 'Your account is created. Verify your email to enable recovery and multi-device lookup.'
          : 'Your account is verified. How would you like to set up your family devices?'
        }
      </p>
    </div>

    ${isEmailUnverified ? `
      <section
        id="choice-email-verification-banner"
        aria-labelledby="choice-verification-title"
        class="bg-secondary/10 border border-secondary/40 rounded-2xl p-4 text-left flex flex-col gap-3"
      >
        <div class="flex items-start gap-3">
          <div aria-hidden="true" class="mt-0.5 shrink-0 text-secondary">
            <svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" viewBox="0 0 24 24">
              <rect height="16" rx="2" width="20" x="2" y="4"></rect>
              <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"></path>
            </svg>
          </div>
          <div class="flex-1 min-w-0">
            <h3 id="choice-verification-title" class="font-headline text-sm font-black text-white leading-snug">
              Email verification pending
            </h3>
            <p class="mt-1 text-xs leading-relaxed text-slate-300 font-medium">
              We sent a link to <span class="text-white font-bold break-all">${escapeHtml(parentUser.email)}</span>. Check your inbox or spam folder.
            </p>
          </div>
        </div>
        ${verificationFeedbackMessage ? `
          <p role="status" data-choice-verification-feedback="true" class="text-xs font-bold leading-snug ${feedbackColorClass}">
            ${escapeHtml(verificationFeedbackMessage)}
          </p>
        ` : ''}
        <div class="grid grid-cols-2 gap-2.5">
          <button
            id="choice-resend-verification-btn"
            type="button"
            class="w-full py-2.5 px-3 min-h-[44px] rounded-xl border border-secondary/60 bg-transparent text-secondary font-headline text-xs font-black hover:bg-secondary/10 active:scale-[0.98] transition-all cursor-pointer ${isVerificationActionLoading ? 'opacity-60 pointer-events-none' : ''}"
            ${isVerificationActionLoading ? 'disabled' : ''}
          >
            Resend Email
          </button>
          <button
            id="choice-check-verification-btn"
            type="button"
            class="w-full py-2.5 px-3 min-h-[44px] rounded-xl bg-primary text-slate-950 font-headline text-xs font-black hover:brightness-110 active:scale-[0.98] transition-all shadow-sm cursor-pointer ${isVerificationActionLoading ? 'opacity-60 pointer-events-none' : ''}"
            ${isVerificationActionLoading ? 'disabled' : ''}
          >
            I've Verified
          </button>
        </div>
      </section>
    ` : (verificationFeedbackMessage && verificationFeedbackTone === 'success' ? `
      <div role="status" class="bg-emerald-500/20 border border-emerald-400/50 rounded-2xl p-3 text-emerald-200 text-xs font-bold flex items-start gap-2 text-left">
        ${renderIcon('check_circle', { className: 'text-base text-emerald-300 shrink-0 mt-0.5' })}
        <span data-choice-verification-feedback="true" class="leading-snug">${escapeHtml(verificationFeedbackMessage)}</span>
      </div>
    ` : '')}

    <!-- 2 Setup Choices -->
    <div class="grid grid-cols-1 gap-4 pt-2">
      
      <!-- Option A: Create New Household -->
      <button 
        id="choice-create-new-btn"
        type="button"
        class="bg-surface-container-high hover:bg-surface-bright border-2 border-primary/50 hover:border-primary rounded-3xl p-4 sm:p-5 flex items-center gap-4 text-left transition-all active:scale-98 group card-shadow cursor-pointer min-h-[90px]"
      >
        <div class="w-14 h-14 rounded-2xl bg-primary/20 text-primary flex items-center justify-center text-3xl shrink-0 group-hover:scale-105 transition-transform border border-primary/30">
          🏰
        </div>
        <div class="flex flex-col min-w-0 flex-1">
          <div class="flex items-center justify-between">
            <span class="font-headline text-base sm:text-lg font-black text-white group-hover:text-primary transition-colors">
              Create New Household
            </span>
            <span class="bg-primary/20 text-primary text-[10px] font-black uppercase px-2 py-0.5 rounded-full border border-primary/30">
              NEW FAMILY
            </span>
          </div>
          <p class="text-xs text-slate-300 font-medium mt-1">
            Set up a fresh family account, add your child heroes, and get your unique sync code.
          </p>
        </div>
      </button>

      <!-- Option B: Join Existing Household -->
      <button 
        id="choice-join-existing-btn"
        type="button"
        class="bg-surface-container-high hover:bg-surface-bright border-2 border-secondary/50 hover:border-secondary rounded-3xl p-4 sm:p-5 flex items-center gap-4 text-left transition-all active:scale-98 group card-shadow cursor-pointer min-h-[90px]"
      >
        <div class="w-14 h-14 rounded-2xl bg-secondary/20 text-secondary flex items-center justify-center text-3xl shrink-0 group-hover:scale-105 transition-transform border border-secondary/30">
          🔗
        </div>
        <div class="flex flex-col min-w-0 flex-1">
          <div class="flex items-center justify-between">
            <span class="font-headline text-base sm:text-lg font-black text-white group-hover:text-secondary transition-colors">
              Join Existing Household
            </span>
            <span class="bg-secondary/20 text-secondary text-[10px] font-black uppercase px-2 py-0.5 rounded-full border border-secondary/30">
              I HAVE A CODE
            </span>
          </div>
          <p class="text-xs text-slate-300 font-medium mt-1">
            Already have a family code on another phone or tablet? Enter your HERO-XXXX code to sync.
          </p>
        </div>
      </button>

    </div>
  `;
}

/**
 * Screen 3: Create New Household Form (Supports 1 to 4 child heroes)
 */
function renderCreateHouseholdScreen(parentDisplayName) {
  ensureDraftChildrenValid();
  const defaultFamilyName = `The ${parentDisplayName.split(' ')[0] || 'Hero'} Family`;
  const currentFamilyName = familyNameDraft !== null ? familyNameDraft : defaultFamilyName;
  const activeChild = draftChildren[activeChildAvatarIndex] || draftChildren[0];
  const selectedAvatar = activeChild.avatar || KID_AVATARS[0].url;
  const canAddMore = draftChildren.length < MAX_SETUP_CHILDREN;

  return `
    <!-- Top Back and Header -->
    <div class="flex items-center justify-between border-b border-surface-container-highest pb-3">
      <button id="auth-back-to-choice-btn" type="button" class="text-on-surface-variant hover:text-white font-headline text-xs font-black flex items-center gap-1 min-h-[44px] px-2 active:scale-95 cursor-pointer">
        ${renderIcon('arrow_back', { className: 'text-base' })} Back
      </button>
      <span class="text-[11px] font-black uppercase tracking-wider text-primary">Step 2 of 3 · Family Setup</span>
      <div class="w-10"></div>
    </div>

    <div class="flex flex-col gap-1 text-center">
      <h2 id="landing-auth-modal-title" class="font-headline text-xl sm:text-2xl font-black text-white">
        Name Your Household 🏰
      </h2>
      <p class="text-xs text-slate-300 font-bold">
        Add up to ${MAX_SETUP_CHILDREN} kids now — you can add more anytime in the Parent Portal.
      </p>
    </div>

    <form id="new-household-form" class="flex flex-col gap-4">
      
      <!-- Field 1: Family Name -->
      <div class="flex flex-col gap-1.5 text-left">
        <label for="input-family-name" class="font-headline text-xs font-black text-slate-200">
          Family Name:
        </label>
        <input 
          id="input-family-name" 
          type="text" 
          value="${escapeHtml(currentFamilyName)}" 
          placeholder="e.g. The Hero Family"
          required
          class="bg-surface-container-high border-2 border-surface-container-highest focus:border-primary rounded-2xl px-4 py-3 text-sm font-bold text-white w-full transition-all shadow-inner min-h-[50px]"
        />
      </div>

      <!-- Field 2: Child Heroes (1 to 4) -->
      <div class="flex flex-col gap-2 text-left">
        <div class="flex items-center justify-between">
          <label for="input-child-name" class="font-headline text-xs font-black text-slate-200">
            Child Heroes (${draftChildren.length}/${MAX_SETUP_CHILDREN}):
          </label>
          ${canAddMore ? `
            <button
              type="button"
              id="btn-add-setup-child"
              class="text-xs font-headline font-black text-emerald-400 hover:text-emerald-300 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/40 rounded-full px-3 py-1 transition-all cursor-pointer active:scale-95"
            >
              + Add Sibling
            </button>
          ` : `
            <span class="text-[10px] font-bold text-slate-400">Max ${MAX_SETUP_CHILDREN} during setup</span>
          `}
        </div>

        <div class="flex flex-col gap-2">
          ${draftChildren.map((child, idx) => {
            const isActiveRow = idx === activeChildAvatarIndex;
            const inputId = idx === 0 ? 'input-child-name' : `input-child-name-${idx}`;
            return `
              <div class="flex items-center gap-2 p-2 rounded-2xl border-2 transition-all ${
                isActiveRow
                  ? 'bg-primary/10 border-primary/60'
                  : 'bg-surface-container-high/70 border-surface-container-highest'
              }">
                <button
                  type="button"
                  data-select-child-index="${idx}"
                  title="Pick avatar for Child ${idx + 1}"
                  class="landing-select-child-btn relative w-11 h-11 rounded-xl overflow-hidden border-2 shrink-0 cursor-pointer transition-transform active:scale-95 ${
                    isActiveRow ? 'border-primary ring-2 ring-primary/40' : 'border-slate-600'
                  }"
                >
                  <img src="${escapeHtml(safeImageUrl(child.avatar, KID_AVATARS[0].url))}" alt="Child ${idx + 1} avatar" class="w-full h-full object-cover" />
                </button>
                <input
                  id="${inputId}"
                  data-child-index="${idx}"
                  type="text"
                  aria-label="Child ${idx + 1} name"
                  value="${escapeHtml(child.name)}"
                  placeholder="${idx === 0 ? 'e.g. Leo' : idx === 1 ? 'e.g. Maya' : `Child ${idx + 1} name`}"
                  ${idx === 0 ? 'required' : ''}
                  class="landing-child-name-input flex-1 min-w-0 bg-surface-container-high border border-surface-container-highest focus:border-primary rounded-xl px-3 py-2.5 text-sm font-bold text-white transition-all min-h-[44px]"
                />
                ${draftChildren.length > 1 ? `
                  <button
                    type="button"
                    data-remove-child-index="${idx}"
                    aria-label="Remove child ${idx + 1}"
                    class="landing-remove-child-btn w-9 h-9 rounded-xl bg-slate-800/80 hover:bg-amber-500/20 text-slate-400 hover:text-amber-300 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                  >
                    ${renderIcon('close', { className: 'text-base' })}
                  </button>
                ` : ''}
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <!-- Field 3: Child Avatar Selection (for active child row) -->
      <div class="flex flex-col gap-2 text-left">
        <label class="font-headline text-xs font-black text-slate-200">
          Choose Starter Avatar for ${escapeHtml(activeChild.name.trim() || `Child ${activeChildAvatarIndex + 1}`)}:
        </label>
        ${renderToggleGroup({
          ariaLabel: 'Choose starter hero avatar',
          className: 'grid grid-cols-4 sm:grid-cols-5 gap-2',
          items: KID_AVATARS.map((av) => {
            const isSelected = selectedAvatar === av.url;
            return {
              pressed: isSelected,
              dataAttrs: { 'data-avatar-url': av.url },
              title: av.label,
              ariaLabel: av.label,
              className: `${AVATAR_BTN_BASE_CLASS} ${isSelected ? AVATAR_BTN_SELECTED_CLASS : AVATAR_BTN_UNSELECTED_CLASS}`,
              content: `
                <img src="${av.url}" alt="${escapeHtml(av.label)}" class="w-11 h-11 rounded-xl object-cover" />
                <div data-avatar-check="true" class="landing-avatar-check absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-primary text-slate-950 flex items-center justify-center text-xs font-black shadow-sm ${isSelected ? '' : 'hidden'}">
                  ✓
                </div>
              `
            };
          })
        })}
      </div>

      <!-- Included Starter Pack Preview -->
      <div class="bg-primary/10 border border-primary/30 rounded-2xl p-3 text-left flex flex-col gap-1 text-[11px] font-bold text-slate-300">
        <span class="text-primary font-black uppercase text-[10px] tracking-wider">🌟 Included Starter Habits:</span>
        <div class="flex items-center gap-1.5 text-slate-200">
          <span>✓ 🪥 Morning & Bedtime Toothbrushing</span>
        </div>
        <div class="flex items-center gap-1.5 text-slate-200">
          <span>✓ 🧸 Clean Up Toys & Bed</span>
        </div>
        <div class="flex items-center gap-1.5 text-slate-200">
          <span>✓ 💧 Hydration & Healthy Habits</span>
        </div>
      </div>

      <!-- Submit Action Button -->
      <button 
        type="submit" 
        id="btn-launch-family"
        class="w-full bg-linear-to-r from-primary to-emerald-500 hover:from-primary/90 hover:to-emerald-400 text-slate-950 font-headline text-base sm:text-lg font-black py-4 px-6 min-h-[56px] rounded-2xl shadow-xl flex items-center justify-center gap-2 border-b-4 border-emerald-600 active:translate-y-1 active:border-b-0 transition-all cursor-pointer mt-1"
      >
        <span>Launch Family HQ</span>
        <span class="text-xl">🚀</span>
      </button>

    </form>
  `;
}

/**
 * Screen 4: Join Existing Household Form
 */
function renderJoinHouseholdScreen() {
  return `
    <!-- Top Back and Header -->
    <div class="flex items-center justify-between border-b border-surface-container-highest pb-3">
      <button id="auth-back-to-choice-btn" type="button" class="text-on-surface-variant hover:text-white font-headline text-xs font-black flex items-center gap-1 min-h-[44px] px-2 active:scale-95 cursor-pointer">
        ${renderIcon('arrow_back', { className: 'text-base' })} Back
      </button>
      <span class="text-[11px] font-black uppercase tracking-widest text-tertiary-container">Device Link</span>
      <div class="w-10"></div>
    </div>

    <div class="flex flex-col gap-1.5 text-center">
      <h2 id="landing-auth-modal-title" class="font-headline text-2xl sm:text-3xl font-black text-white tracking-tight">
        Enter Family Sync Code
      </h2>
      <p class="text-xs sm:text-sm text-slate-300 font-bold max-w-sm mx-auto">
        Find this in your family's Parent Portal on any linked device.
      </p>
    </div>

    <form id="join-household-form" class="flex flex-col gap-4 pt-2" novalidate>
      
      <div class="flex flex-col gap-2 text-left">
        ${renderFormField({
          id: 'input-join-code',
          label: 'Family Sync Code',
          labelClass: 'font-headline text-xs font-black text-slate-200',
          wrapperClass: null,
          describedBy: 'input-join-code-hint',
          invalid: Boolean(joinErrorMessage),
          errorId: 'join-error-banner',
          required: true,
          controlHtml: `<input 
          id="input-join-code" 
          type="text" 
          value="${escapeHtml(joinCodeDraft)}"
          placeholder="HERO-XXXXXXXX" 
          required
          maxlength="20"
          autocomplete="off"
          spellcheck="false"
          class="bg-surface-container-lowest border-2 ${joinErrorMessage ? 'border-error' : 'border-surface-container-highest focus:border-tertiary-container'} focus:ring-2 focus:ring-tertiary-container/25 rounded-2xl px-4 py-3 text-center text-xl sm:text-2xl font-headline tracking-widest font-black text-tertiary-container uppercase w-full transition-all shadow-inner min-h-[60px]"
        />`
        })}
        <p id="input-join-code-hint" class="text-xs text-slate-400 font-medium leading-relaxed">
          Supports 13-character codes (<span class="text-tertiary font-bold font-mono">HERO-8K4M9P2X</span>) and older short codes (<span class="text-tertiary font-bold font-mono">HERO-1234</span>).
        </p>
      </div>

      ${joinErrorMessage ? `
        <div id="join-error-banner" role="alert" class="flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-secondary/10 border border-secondary/40">
          <div class="flex items-start gap-2.5 min-w-0 flex-1 text-left">
            ${renderIcon('warning', { className: 'text-secondary shrink-0 mt-0.5 text-lg' })}
            <p data-join-error-message="true" class="text-xs font-bold text-secondary-fixed leading-relaxed">${escapeHtml(joinErrorMessage)}</p>
          </div>
          <button
            id="btn-join-retry"
            type="button"
            class="shrink-0 px-3.5 py-1.5 rounded-xl border border-secondary/50 text-secondary-fixed font-headline text-xs font-black hover:bg-secondary/15 active:scale-95 transition-all cursor-pointer ${isJoinLoading ? 'opacity-60 pointer-events-none' : ''}"
            ${isJoinLoading ? 'disabled' : ''}
          >
            Retry
          </button>
        </div>
      ` : ''}

      <!-- Submit Action Button -->
      <button 
        type="submit" 
        id="btn-join-family"
        class="w-full bg-linear-to-r from-secondary to-tertiary-container hover:brightness-110 text-surface-container-lowest font-headline text-base sm:text-lg font-black py-4 px-6 min-h-[56px] rounded-2xl shadow-xl flex items-center justify-center gap-2 active:scale-[0.99] transition-all cursor-pointer mt-1 ${isJoinLoading ? 'opacity-70 pointer-events-none' : ''}"
        ${isJoinLoading ? 'disabled' : ''}
      >
        ${isJoinLoading
          ? `${renderIcon('sync', { className: 'text-lg animate-spin' })}<span>Connecting...</span>`
          : '<span>Connect &amp; Sync Device</span>'
        }
      </button>

    </form>
  `;
}

/**
 * Screen 5: Post-Setup Family Handoff Wizard (Step 3 of 3)
 * Adapted from approved Stitch design (43d14ec3885d4f3e9d9462b29fd30f5b).
 */
function renderHouseholdHandoffScreen() {
  const state = store.getState();
  const syncCode = escapeHtml(usableHouseholdCode(state.household?.syncCode) || '');
  const householdName = escapeHtml(state.household?.name || 'The Hero Family');
  const heroes = Array.isArray(state.heroes) ? state.heroes : [];
  const installState = getInstallPromptState();
  const canAddMoreChildren = heroes.length < MAX_SETUP_CHILDREN;
  const showIosSteps = installState.isIosSafari || handoffShowManualInstall;

  return `
    <!-- Subtle top emerald radial ambient glow -->
    <div aria-hidden="true" class="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-72 h-72 bg-emerald-400/15 rounded-full blur-3xl"></div>

    <!-- One-tap Skip for single-device parents -->
    <div class="flex items-center justify-end relative z-10 -mb-3">
      <button
        id="handoff-skip-btn"
        type="button"
        class="text-xs font-headline font-bold text-slate-400 hover:text-white px-2.5 py-1 rounded-full hover:bg-slate-800/80 transition-colors cursor-pointer"
      >
        Skip →
      </button>
    </div>

    <!-- Top Header Section -->
    <header class="flex flex-col items-center text-center relative z-10" data-purpose="handoff-header">
      <div class="w-16 h-16 rounded-full bg-[#131d2e] border-2 border-emerald-400/50 flex items-center justify-center mb-3 shadow-[0_8px_30px_-6px_rgba(74,222,128,0.2)]">
        <span class="text-3xl select-none" role="img" aria-label="Rex Mascot">🦖</span>
      </div>
      <p class="text-[11px] font-headline font-bold uppercase tracking-widest text-emerald-400 mb-1">
        Step 3 of 3 · Family Handoff
      </p>
      <h1 id="landing-auth-modal-title" class="font-headline text-2xl font-black tracking-tight text-white">
        Your Family HQ is Ready!
      </h1>
    </header>

    <!-- Created Child Hero Chips -->
    <section aria-label="Created Child Heroes" class="flex flex-wrap items-center justify-center gap-2 relative z-10" data-purpose="child-hero-chips">
      ${heroes.map((hero) => `
        <div class="flex items-center gap-2 bg-[#131d2e] border border-slate-700/80 rounded-full py-1 pl-1.5 pr-3.5 shadow-sm">
          <img
            src="${escapeHtml(safeImageUrl(hero.avatar, KID_AVATARS[0].url))}"
            alt="${escapeHtml(hero.name)}"
            class="w-7 h-7 rounded-full object-cover border border-emerald-400/50 bg-slate-900"
          />
          <span class="text-xs font-headline font-bold text-slate-100">${escapeHtml(hero.name)}</span>
        </div>
      `).join('')}

      ${canAddMoreChildren ? `
        <button
          id="handoff-add-child-chip-btn"
          type="button"
          class="flex items-center gap-1 bg-[#131d2e]/60 hover:bg-[#1b283e] border border-dashed border-slate-600 rounded-full py-1.5 px-3 text-xs font-headline font-semibold text-slate-300 transition-colors cursor-pointer"
        >
          <span>+ Add</span>
        </button>
      ` : ''}
    </section>

    ${handoffShowQuickAdd && canAddMoreChildren ? `
      <form id="handoff-quick-add-form" class="flex items-center gap-2 bg-[#131d2e] border border-slate-700 rounded-2xl p-2 relative z-10">
        <input
          id="handoff-quick-add-name"
          type="text"
          aria-label="Sibling's name"
          placeholder="Sibling's name..."
          required
          class="flex-1 min-w-0 bg-[#090e17] border border-slate-700 focus:border-emerald-400 rounded-xl px-3 py-2 text-xs font-bold text-white"
        />
        <button type="submit" class="bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-headline text-xs font-black px-3.5 py-2 rounded-xl cursor-pointer shrink-0">
          Add Hero
        </button>
      </form>
    ` : ''}

    <!-- Household Sync Code Card -->
    <section class="bg-[#131d2e] border-2 border-emerald-400/70 rounded-3xl p-4 sm:p-5 text-center shadow-[0_8px_30px_-6px_rgba(74,222,128,0.18)] relative z-10" data-purpose="sync-code-card">
      <p class="text-[11px] font-headline font-bold uppercase tracking-widest text-emerald-400 mb-2">
        ${householdName} Sync Code
      </p>

      <div class="bg-[#090e17]/80 border border-slate-800 rounded-2xl py-3.5 px-3 mb-2.5">
        <span id="handoff-sync-code" class="font-headline text-2xl font-black tracking-[0.1em] text-white select-all break-all">
          ${syncCode}
        </span>
      </div>

      <p class="text-xs text-slate-400 font-medium mb-4">
        Enter this code on your child's tablet to sync
      </p>

      <div class="grid grid-cols-2 gap-3">
        <button
          id="handoff-copy-code-btn"
          type="button"
          class="flex items-center justify-center gap-2 bg-[#1b283e] hover:bg-slate-700 active:scale-[0.98] text-white text-xs font-headline font-bold py-2.5 px-4 rounded-full border border-slate-600/80 transition-all cursor-pointer"
        >
          ${handoffCopiedFeedback
            ? renderIcon('check', { className: 'text-base text-emerald-400' })
            : `<svg class="w-4 h-4 text-emerald-400 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" stroke-linecap="round" stroke-linejoin="round"></path></svg>`
          }
          <span id="handoff-copy-label">${handoffCopiedFeedback ? 'Copied!' : 'Copy Code'}</span>
        </button>

        <button
          id="handoff-share-code-btn"
          type="button"
          class="flex items-center justify-center gap-2 bg-[#1b283e] hover:bg-slate-700 active:scale-[0.98] text-white text-xs font-headline font-bold py-2.5 px-4 rounded-full border border-slate-600/80 transition-all cursor-pointer"
        >
          ${renderIcon('share', { className: 'text-base text-emerald-400' })}
          <span id="handoff-share-label">${escapeHtml(handoffShareFeedback || 'Share')}</span>
        </button>
      </div>
    </section>

    <!-- Install on Home Screen Card (PWA) -->
    ${!installState.isInstalled ? `
      <section id="handoff-install-card" class="bg-[#131d2e] border border-slate-700/80 rounded-2xl p-3.5 flex flex-col gap-2.5 relative z-10" data-purpose="install-app-card">
        <div class="flex items-center justify-between gap-3">
          <div class="flex items-center gap-3 min-w-0 text-left">
            <div class="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center shrink-0">
              ${renderIcon('smartphone', { className: 'text-amber-400 text-xl' })}
            </div>
            <div class="min-w-0">
              <h2 class="font-headline text-sm font-bold text-white leading-tight">
                Install on Home Screen
              </h2>
              <p class="text-[11px] text-slate-400 leading-snug mt-0.5">
                Add Little Hero Adventures for 1-tap kid access
              </p>
            </div>
          </div>

          <button
            id="handoff-install-app-btn"
            type="button"
            class="shrink-0 bg-amber-400 hover:bg-amber-300 active:scale-[0.97] text-slate-950 font-headline text-xs font-black py-2 px-3.5 rounded-xl transition-all cursor-pointer"
          >
            Install App
          </button>
        </div>

        ${handoffInstallMessage ? `
          <p class="text-[11px] font-bold text-emerald-300 text-left px-1">${escapeHtml(handoffInstallMessage)}</p>
        ` : ''}

        ${showIosSteps ? `
          <div id="handoff-ios-install-steps" class="bg-[#090e17]/75 border border-amber-400/25 rounded-xl p-3 text-left text-[11px] text-slate-300 leading-relaxed">
            <p class="font-headline font-bold text-amber-300 mb-1">
              ${installState.isIosSafari ? 'iOS Safari · Add to Home Screen:' : 'Add to Home Screen Steps:'}
            </p>
            <ol class="list-decimal list-inside space-y-0.5 text-slate-300">
              <li>Tap the browser <strong>Share</strong> button (or menu ⋮).</li>
              <li>Choose <strong>Add to Home Screen</strong>.</li>
              <li>Tap <strong>Add</strong> for full-screen 1-tap kid launch.</li>
            </ol>
          </div>
        ` : ''}
      </section>
    ` : ''}

    <!-- Stacked Persona Handoff Actions -->
    <footer class="flex flex-col gap-2.5 pt-1 relative z-10" data-purpose="persona-handoff-actions">
      <button
        id="handoff-to-child-btn"
        type="button"
        class="w-full bg-emerald-400 hover:bg-emerald-300 active:scale-[0.99] text-slate-950 font-headline font-black text-sm py-4 px-5 rounded-2xl shadow-[0_0_24px_-4px_rgba(74,222,128,0.45)] transition-all flex items-center justify-center gap-2 cursor-pointer"
      >
        <span>Hand to Child · Start Quests</span>
        ${renderIcon('arrow_forward', { className: 'text-base' })}
      </button>

      <button
        id="handoff-to-parent-btn"
        type="button"
        class="w-full bg-[#131d2e]/90 hover:bg-[#1b283e] active:scale-[0.99] text-slate-200 font-headline font-bold text-sm py-3.5 px-5 rounded-2xl border border-slate-700 transition-all cursor-pointer"
      >
        Continue as Parent · Parent Portal
      </button>
    </footer>
  `;
}

async function copyTextToClipboard(text) {
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

/**
 * Handles Escape key in LandingAuthModal: steps back from create/join sub-steps,
 * while keeping mandatory auth/choice gates open.
 */
export function handleLandingAuthEscape() {
  const state = store.getState();
  const step = (!state.isAuthenticated || !state.isHouseholdConfigured) && state.householdSetupStep === 'ready'
    ? 'auth'
    : (state.householdSetupStep || 'auth');
  if (step === 'create' || step === 'join') {
    Sound.click();
    resetOnboardingDrafts();
    const parentUser = state.household?.parentUser;
    if (parentUser && !parentUser.isAnonymous && parentUser.uid) {
      store.setHouseholdSetupStep('choice');
    } else {
      store.setHouseholdSetupStep('auth');
    }
    return true;
  }
  return false;
}

/**
 * Attach interactive event listeners for all screens
 */
export function attachLandingAuthModalListeners() {
  const activeAuthError = authErrorMessage || store.getAuthError();
  const authErrorMessageEl = document.querySelector('[data-auth-error-message]');
  if (authErrorMessageEl) authErrorMessageEl.textContent = activeAuthError;

  const authSuccessMessageEl = document.querySelector('[data-auth-success-message]');
  if (authSuccessMessageEl) authSuccessMessageEl.textContent = authSuccessMessage;

  const joinErrorMessageEl = document.querySelector('[data-join-error-message]');
  if (joinErrorMessageEl) joinErrorMessageEl.textContent = joinErrorMessage;

  // 1. Resume Household Button (Instant 1-click restore)
  const resumeBtn = document.getElementById('auth-resume-household-btn');
  if (resumeBtn) {
    resumeBtn.addEventListener('click', () => {
      Sound.fanfare();
      resetOnboardingDrafts();
      const state = store.getState();
      state.isPreviewMode = false;
      state.previewSignUpPrompt = null;
      state.isAuthenticated = true;
      state.isHouseholdConfigured = true;
      state.householdSetupStep = 'ready';
      // No usable code: resume local-only. Never assign a default household code.
      state.household.syncCode = usableHouseholdCode(state.household.syncCode);
      store.saveState(true);
      store.notify();
    });
  }

  // 1b. Try Interactive Preview Button (1-tap read-only guest preview)
  const tryPreviewBtn = document.getElementById('auth-try-preview-btn');
  if (tryPreviewBtn) {
    tryPreviewBtn.addEventListener('click', () => {
      Sound.whoosh();
      store.enterPreviewMode('adventures_map');
    });
  }

  // 2. Direct Enter Code Button from Screen 1
  const enterCodeDirectBtn = document.getElementById('auth-enter-code-direct-btn');
  if (enterCodeDirectBtn) {
    enterCodeDirectBtn.addEventListener('click', () => {
      Sound.click();
      resetOnboardingDrafts();
      store.setHouseholdSetupStep('join');
    });
  }

  // 2b. Inline error recovery buttons (Google & Email tabs)
  const errorTryEmailBtn = document.getElementById('auth-error-try-email-btn');
  if (errorTryEmailBtn) {
    errorTryEmailBtn.addEventListener('click', () => {
      Sound.click();
      activeAuthTab = 'email';
      emailAuthMode = 'signin';
      authErrorMessage = '';
      authErrorCode = '';
      authSuccessMessage = '';
      store.clearAuthError();
      store.notify();
    });
  }

  const errorUseCodeBtn = document.getElementById('auth-error-use-code-btn');
  if (errorUseCodeBtn) {
    errorUseCodeBtn.addEventListener('click', () => {
      Sound.click();
      authErrorMessage = '';
      authErrorCode = '';
      authSuccessMessage = '';
      joinErrorMessage = '';
      store.clearAuthError();
      store.setHouseholdSetupStep('join');
    });
  }

  const errorSignInInsteadBtn = document.getElementById('auth-error-signin-instead-btn');
  if (errorSignInInsteadBtn) {
    errorSignInInsteadBtn.addEventListener('click', () => {
      Sound.click();
      const emailInput = document.getElementById('auth-email-input');
      if (emailInput) draftEmail = emailInput.value.trim();
      activeAuthTab = 'email';
      emailAuthMode = 'signin';
      authErrorMessage = '';
      authErrorCode = '';
      authSuccessMessage = '';
      store.clearAuthError();
      store.notify();
    });
  }

  const errorForgotPasswordBtn = document.getElementById('auth-error-forgot-password-btn');
  if (errorForgotPasswordBtn) {
    errorForgotPasswordBtn.addEventListener('click', () => {
      Sound.click();
      const emailInput = document.getElementById('auth-email-input');
      if (emailInput) draftEmail = emailInput.value.trim();
      activeAuthTab = 'email';
      emailAuthMode = 'reset';
      authErrorMessage = '';
      authErrorCode = '';
      authSuccessMessage = '';
      store.clearAuthError();
      store.notify();
    });
  }

  const errorCreateAccountBtn = document.getElementById('auth-error-create-account-btn');
  if (errorCreateAccountBtn) {
    errorCreateAccountBtn.addEventListener('click', () => {
      Sound.click();
      const emailInput = document.getElementById('auth-email-input');
      if (emailInput) draftEmail = emailInput.value.trim();
      activeAuthTab = 'email';
      emailAuthMode = 'signup';
      authErrorMessage = '';
      authErrorCode = '';
      authSuccessMessage = '';
      store.clearAuthError();
      store.notify();
    });
  }

  const errorEmailRetryBtn = document.getElementById('auth-error-email-retry-btn');
  if (errorEmailRetryBtn) {
    errorEmailRetryBtn.addEventListener('click', () => {
      Sound.click();
      const emailInput = document.getElementById('auth-email-input');
      if (emailInput) draftEmail = emailInput.value.trim();
      authErrorMessage = '';
      authErrorCode = '';
      authSuccessMessage = '';
      store.clearAuthError();
      store.notify();
      document.getElementById('auth-email-input')?.focus?.();
    });
  }

  // 2c. Segmented Tab Switcher (Google | Email)
  bindTabList('auth-method-tablist', {
    onSelect: (tabEl) => {
      const nextTab = tabEl.getAttribute('data-auth-tab');
      if (!nextTab || activeAuthTab === nextTab) return;
      Sound.click();
      activeAuthTab = nextTab;
      authErrorMessage = '';
      authErrorCode = '';
      authSuccessMessage = '';
      store.clearAuthError();
      store.notify();
    }
  });

  // 2d. Email mode switchers (Sign In / Create Account / Forgot Password)
  const modeSignUpBtn = document.getElementById('auth-mode-signup-btn');
  if (modeSignUpBtn) {
    modeSignUpBtn.addEventListener('click', () => {
      Sound.click();
      const emailInput = document.getElementById('auth-email-input');
      if (emailInput) draftEmail = emailInput.value.trim();
      emailAuthMode = 'signup';
      authErrorMessage = '';
      authErrorCode = '';
      authSuccessMessage = '';
      store.clearAuthError();
      store.notify();
    });
  }

  const modeResetBtn = document.getElementById('auth-mode-reset-btn');
  if (modeResetBtn) {
    modeResetBtn.addEventListener('click', () => {
      Sound.click();
      const emailInput = document.getElementById('auth-email-input');
      if (emailInput) draftEmail = emailInput.value.trim();
      emailAuthMode = 'reset';
      authErrorMessage = '';
      authErrorCode = '';
      authSuccessMessage = '';
      store.clearAuthError();
      store.notify();
    });
  }

  const modeSignInBtn = document.getElementById('auth-mode-signin-btn');
  if (modeSignInBtn) {
    modeSignInBtn.addEventListener('click', () => {
      Sound.click();
      const emailInput = document.getElementById('auth-email-input');
      if (emailInput) draftEmail = emailInput.value.trim();
      emailAuthMode = 'signin';
      authErrorMessage = '';
      authErrorCode = '';
      authSuccessMessage = '';
      store.clearAuthError();
      store.notify();
    });
  }

  // 2e. Password visibility toggle (in-place DOM toggle so typed input is never lost)
  const togglePasswordBtn = document.getElementById('auth-toggle-password-btn');
  if (togglePasswordBtn) {
    togglePasswordBtn.addEventListener('click', () => {
      const passwordInput = document.getElementById('auth-password-input');
      if (!passwordInput) return;
      const isHidden = passwordInput.type === 'password';
      passwordInput.type = isHidden ? 'text' : 'password';
      togglePasswordBtn.setAttribute('aria-label', isHidden ? 'Hide password' : 'Show password');
      const eyeOpen = togglePasswordBtn.querySelector('[data-password-eye-open]');
      const eyeClosed = togglePasswordBtn.querySelector('[data-password-eye-closed]');
      if (eyeOpen) eyeOpen.classList.toggle('hidden', isHidden);
      if (eyeClosed) eyeClosed.classList.toggle('hidden', !isHidden);
    });
  }

  // 2f. Email Sign-In / Sign-Up / Password Reset Form Submit
  const authEmailInputEl = document.getElementById('auth-email-input');
  const authPasswordInputEl = document.getElementById('auth-password-input');
  const clearLandingAuthFieldError = () => {
    if (authErrorMessage || store.getAuthError() || authEmailInputEl?.getAttribute?.('aria-invalid') === 'true' || authPasswordInputEl?.getAttribute?.('aria-invalid') === 'true') {
      authErrorMessage = '';
      store.clearAuthError();
      const bannerEl = document.getElementById('auth-error-banner');
      setFieldError(authEmailInputEl, bannerEl, '');
      setFieldError(authPasswordInputEl, bannerEl, '');
    }
  };
  authEmailInputEl?.addEventListener('input', clearLandingAuthFieldError);
  authPasswordInputEl?.addEventListener('input', clearLandingAuthFieldError);

  const emailForm = document.getElementById('auth-email-form');
  if (emailForm) {
    emailForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (isAuthLoading) return;

      const emailInput = document.getElementById('auth-email-input');
      const passwordInput = document.getElementById('auth-password-input');
      const email = emailInput?.value?.trim() || '';
      const password = passwordInput?.value || '';
      draftEmail = email;

      Sound.click();
      isAuthLoading = true;
      authErrorMessage = '';
      authErrorCode = '';
      authSuccessMessage = '';
      store.clearAuthError();
      store.notify();

      try {
        if (emailAuthMode === 'reset') {
          await firebaseAuth.sendPasswordReset(email);
          authSuccessMessage = `Password reset email sent to ${email}. Check your inbox and spam folder, then sign in with your new password.`;
          emailAuthMode = 'signin';
        } else if (emailAuthMode === 'signup') {
          await firebaseAuth.signUpWithEmail(email, password);
        } else {
          await firebaseAuth.signInWithEmail(email, password);
        }
      } catch (err) {
        console.warn("Email auth error:", err);
        authErrorMessage = err?.message || 'Could not complete email sign-in. Please try again.';
        authErrorCode = String(err?.code || '').toLowerCase();
      } finally {
        isAuthLoading = false;
        store.notify();
      }
    });
  }

  // Shared Google sign-in runner (used by main Google button and Retry button)
  const runGoogleSignIn = async () => {
    if (isAuthLoading) return;
    Sound.click();
    isAuthLoading = true;
    authErrorMessage = '';
    authSuccessMessage = '';
    store.clearAuthError();
    store.notify();

    try {
      await firebaseAuth.signInWithGoogle();
    } catch (err) {
      console.warn("Sign-in error:", err);
      authErrorMessage = err?.message || 'Google sign-in could not be completed. Please try again.';
    } finally {
      isAuthLoading = false;
      store.notify();
    }
  };

  // 3. Google Sign-In Button
  const googleBtn = document.getElementById('auth-google-signin-btn');
  if (googleBtn) {
    googleBtn.addEventListener('click', runGoogleSignIn);
  }

  // 3b. Auth Error Retry Button
  const authRetryBtn = document.getElementById('btn-auth-retry');
  if (authRetryBtn) {
    authRetryBtn.addEventListener('click', runGoogleSignIn);
  }

  // 4. Choice Buttons (Create vs Join) & Email Verification Controls
  const choiceResendBtn = document.getElementById('choice-resend-verification-btn');
  if (choiceResendBtn) {
    choiceResendBtn.addEventListener('click', async () => {
      if (isVerificationActionLoading) return;
      Sound.click();
      isVerificationActionLoading = true;
      verificationFeedbackMessage = '';
      store.notify();
      try {
        const res = await firebaseAuth.resendVerificationEmail();
        if (res?.alreadyVerified) {
          verificationFeedbackTone = 'success';
          verificationFeedbackMessage = 'Your email is already verified!';
        } else {
          verificationFeedbackTone = 'success';
          verificationFeedbackMessage = `Verification link resent to ${res?.email || 'your email'}. Check your inbox or spam folder.`;
        }
      } catch (err) {
        verificationFeedbackTone = 'error';
        verificationFeedbackMessage = err?.message || 'Could not resend verification email right now. Please try again in a minute.';
      } finally {
        isVerificationActionLoading = false;
        store.notify();
      }
    });
  }

  const choiceCheckVerifyBtn = document.getElementById('choice-check-verification-btn');
  if (choiceCheckVerifyBtn) {
    choiceCheckVerifyBtn.addEventListener('click', async () => {
      if (isVerificationActionLoading) return;
      Sound.click();
      isVerificationActionLoading = true;
      verificationFeedbackMessage = '';
      store.notify();
      try {
        const res = await firebaseAuth.refreshEmailVerification();
        if (res?.verified) {
          Sound.fanfare();
          verificationFeedbackTone = 'success';
          verificationFeedbackMessage = 'Email verified! Account recovery and multi-device lookup are now enabled.';
        } else {
          verificationFeedbackTone = 'info';
          verificationFeedbackMessage = 'Not verified yet. Open the verification link in your inbox, then tap I\'ve Verified again.';
        }
      } catch (err) {
        verificationFeedbackTone = 'error';
        verificationFeedbackMessage = err?.message || 'Could not check verification status right now. Please try again.';
      } finally {
        isVerificationActionLoading = false;
        store.notify();
      }
    });
  }

  const choiceCreateBtn = document.getElementById('choice-create-new-btn');
  if (choiceCreateBtn) {
    choiceCreateBtn.addEventListener('click', () => {
      Sound.click();
      resetOnboardingDrafts();
      store.setHouseholdSetupStep('create');
    });
  }

  const choiceJoinBtn = document.getElementById('choice-join-existing-btn');
  if (choiceJoinBtn) {
    choiceJoinBtn.addEventListener('click', () => {
      Sound.click();
      resetOnboardingDrafts();
      store.setHouseholdSetupStep('join');
    });
  }

  // 5. Back Button (Smart navigation: return to choice if parent logged in, otherwise return to auth)
  const backBtn = document.getElementById('auth-back-to-choice-btn');
  if (backBtn) {
    backBtn.addEventListener('click', () => {
      Sound.click();
      resetOnboardingDrafts();
      const parentUser = store.getState().household?.parentUser;
      if (parentUser && !parentUser.isAnonymous && parentUser.uid) {
        store.setHouseholdSetupStep('choice');
      } else {
        store.setHouseholdSetupStep('auth');
      }
    });
  }

  // 6. Create & Join Forms: Keep draft inputs synced across incidental re-renders
  const familyNameInput = document.getElementById('input-family-name');
  if (familyNameInput) {
    familyNameInput.addEventListener('input', (e) => {
      familyNameDraft = e.target.value;
    });
  }

  const childInputs = Array.from(document.querySelectorAll('.landing-child-name-input'));
  const primaryChildInput = document.getElementById('input-child-name');
  if (primaryChildInput && !childInputs.includes(primaryChildInput)) {
    childInputs.unshift(primaryChildInput);
  }
  childInputs.forEach((input, fallbackIdx) => {
    const attrIdx = input.getAttribute ? input.getAttribute('data-child-index') : null;
    const idx = attrIdx !== null && attrIdx !== '' ? Number(attrIdx) : fallbackIdx;
    input.addEventListener('input', (e) => {
      ensureDraftChildrenValid();
      if (draftChildren[idx]) {
        draftChildren[idx].name = e.target.value;
      }
    });
    input.addEventListener('focus', () => {
      if (activeChildAvatarIndex !== idx) {
        activeChildAvatarIndex = idx;
      }
    });
  });

  const joinCodeInput = document.getElementById('input-join-code');
  if (joinCodeInput) {
    joinCodeInput.addEventListener('input', (e) => {
      joinCodeDraft = e.target.value;
      if (joinErrorMessage || joinCodeInput.getAttribute?.('aria-invalid') === 'true') {
        joinErrorMessage = '';
        setFieldError(joinCodeInput, document.getElementById('join-error-banner'), '');
      }
    });
  }

  document.querySelectorAll('.landing-select-child-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-select-child-index'));
      Sound.click();
      activeChildAvatarIndex = idx;
      store.notify();
    });
  });

  const addChildBtn = document.getElementById('btn-add-setup-child');
  if (addChildBtn) {
    addChildBtn.addEventListener('click', () => {
      ensureDraftChildrenValid();
      if (draftChildren.length >= MAX_SETUP_CHILDREN) return;
      Sound.click();
      const nextAvatar = KID_AVATARS[draftChildren.length % KID_AVATARS.length].url;
      draftChildren.push({ name: '', avatar: nextAvatar });
      activeChildAvatarIndex = draftChildren.length - 1;
      store.notify();
    });
  }

  document.querySelectorAll('.landing-remove-child-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      ensureDraftChildrenValid();
      if (draftChildren.length <= 1) return;
      const idx = Number(btn.getAttribute('data-remove-child-index'));
      Sound.click();
      draftChildren.splice(idx, 1);
      if (activeChildAvatarIndex >= draftChildren.length) {
        activeChildAvatarIndex = draftChildren.length - 1;
      }
      store.notify();
    });
  });

  // 7. Avatar Picker in Create Form (direct DOM update without store.notify() to preserve typed drafts)
  const avatarButtons = document.querySelectorAll('.landing-avatar-btn');
  avatarButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      ensureDraftChildrenValid();
      Sound.click();
      const rawAvatarUrl = btn.getAttribute('data-avatar-url');
      const matchedAvatar = KID_AVATARS.find((av) => av.url === rawAvatarUrl);
      const avatarUrl = matchedAvatar ? matchedAvatar.url : null;
      if (draftChildren[activeChildAvatarIndex] && avatarUrl) {
        draftChildren[activeChildAvatarIndex].avatar = avatarUrl;
      }
      avatarButtons.forEach((otherBtn) => {
        const isNowSelected = Boolean(avatarUrl) && otherBtn.getAttribute('data-avatar-url') === avatarUrl;
        if (typeof otherBtn.setAttribute === 'function') {
          otherBtn.setAttribute('aria-pressed', isNowSelected ? 'true' : 'false');
        }
        if (otherBtn.classList && typeof otherBtn.classList.add === 'function' && typeof otherBtn.classList.remove === 'function') {
          if (isNowSelected) {
            otherBtn.classList.remove(...UNSELECTED_AVATAR_CLASSES);
            otherBtn.classList.add(...SELECTED_AVATAR_CLASSES);
          } else {
            otherBtn.classList.remove(...SELECTED_AVATAR_CLASSES);
            otherBtn.classList.add(...UNSELECTED_AVATAR_CLASSES);
          }
        }
        if (typeof otherBtn.className === 'string') {
          otherBtn.className = `${AVATAR_BTN_BASE_CLASS} ${isNowSelected ? AVATAR_BTN_SELECTED_CLASS : AVATAR_BTN_UNSELECTED_CLASS}`;
        }
        const checkBadge = typeof otherBtn.querySelector === 'function'
          ? (otherBtn.querySelector('.landing-avatar-check') || otherBtn.querySelector('[data-avatar-check]'))
          : null;
        if (checkBadge?.classList) {
          if (isNowSelected) {
            checkBadge.classList.remove('hidden');
          } else {
            checkBadge.classList.add('hidden');
          }
        }
      });
      const activeThumb = document.querySelector?.(`[data-select-child-index="${activeChildAvatarIndex}"] img`);
      if (activeThumb && avatarUrl) {
        activeThumb.src = avatarUrl;
      }
    });
  });

  // 8. Create New Household Form Submit (1 to 4 children -> transitions to `handoff`)
  const newHouseholdForm = document.getElementById('new-household-form');
  if (newHouseholdForm) {
    newHouseholdForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (newHouseholdForm.dataset.submitting === '1') return;
      ensureDraftChildrenValid();
      const submitBtn = newHouseholdForm.querySelector('button[type="submit"]');
      const famInput = document.getElementById('input-family-name');
      const familyName = famInput?.value?.trim() || (familyNameDraft || '').trim() || 'The Hero Family';

      const domChildInputs = Array.from(document.querySelectorAll('.landing-child-name-input'));
      const firstChildInput = document.getElementById('input-child-name');
      if (firstChildInput && !domChildInputs.includes(firstChildInput)) {
        domChildInputs.unshift(firstChildInput);
      }
      const childrenPayload = (domChildInputs.length > 0
        ? domChildInputs.map((input, idx) => ({
            name: input.value?.trim() || '',
            avatar: draftChildren[idx]?.avatar || KID_AVATARS[idx % KID_AVATARS.length].url
          }))
        : draftChildren.map((child, idx) => ({
            name: (child.name || '').trim(),
            avatar: child.avatar || KID_AVATARS[idx % KID_AVATARS.length].url
          }))
      )
        .filter((child) => child.name.length > 0)
        .slice(0, MAX_SETUP_CHILDREN);

      if (childrenPayload.length === 0) {
        childrenPayload.push({
          name: 'Little Hero',
          avatar: draftChildren[0]?.avatar || KID_AVATARS[0].url
        });
      }

      newHouseholdForm.dataset.submitting = '1';
      if (submitBtn) submitBtn.disabled = true;
      try {
        resetOnboardingDrafts();
        handoffCopiedFeedback = false;
        handoffShareFeedback = '';
        handoffShowManualInstall = false;
        handoffInstallMessage = '';
        handoffShowQuickAdd = false;

        await store.initNewHousehold({
          familyName,
          childName: childrenPayload[0].name,
          avatar: childrenPayload[0].avatar,
          children: childrenPayload
        });

        resetCreateHouseholdDraft();
        Sound.fanfare();
        const namesLabel = childrenPayload.map((c) => c.name).join(' and ');
        speakRex(`*Happy roar!* Welcome to Little Hero Adventures, ${namesLabel}! Your Family HQ is ready!`);
      } finally {
        delete newHouseholdForm.dataset.submitting;
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }

  // Shared join submission handler (used by form submit and Retry button)
  const submitJoinCode = async () => {
    if (isJoinLoading) return;
    const codeInput = document.getElementById('input-join-code');
    const rawCode = codeInput ? codeInput.value : joinCodeDraft;
    const syncCode = (rawCode || '').trim().replace(/\s+/g, '').toUpperCase();
    joinCodeDraft = syncCode;

    if (!syncCode || syncCode.length < 4) {
      joinErrorMessage = 'Please enter a valid household sync code (e.g. HERO-8K4M9P2X or HERO-1234).';
      store.notify();
      return;
    }

    Sound.click();
    isJoinLoading = true;
    joinErrorMessage = '';
    const joinBtn = document.getElementById('btn-join-family');
    if (joinBtn) joinBtn.disabled = true;
    store.notify();

    try {
      const result = await store.joinExistingHousehold(syncCode);
      if (result?.success) {
        resetOnboardingDrafts();
        Sound.fanfare();
        store.notify();
        speakRex(`Hooray! Connected to ${result.householdName || 'your household'}! All devices are in sync!`);
      } else {
        isJoinLoading = false;
        joinErrorMessage = result?.error || 'We could not find a household with that code. Check the code in your Parent Portal and try again.';
        Sound.hit();
        store.notify();
      }
    } catch (err) {
      console.warn('Join household error:', err);
      isJoinLoading = false;
      joinErrorMessage = err?.message || 'Could not connect right now. Check your internet connection and tap Retry.';
      Sound.hit();
      store.notify();
    }
  };

  // 9. Join Existing Household Form Submit
  const joinHouseholdForm = document.getElementById('join-household-form');
  if (joinHouseholdForm) {
    joinHouseholdForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      await submitJoinCode();
    });
  }

  // 8b. Join Retry Button
  const joinRetryBtn = document.getElementById('btn-join-retry');
  if (joinRetryBtn) {
    joinRetryBtn.addEventListener('click', async () => {
      const codeInput = document.getElementById('input-join-code');
      const currentVal = (codeInput?.value || joinCodeDraft || '').trim();
      if (!currentVal) {
        codeInput?.focus?.();
        return;
      }
      await submitJoinCode();
    });
  }

  // 10. Post-Setup Family Handoff Listeners
  const skipBtn = document.getElementById('handoff-skip-btn');
  if (skipBtn) {
    skipBtn.addEventListener('click', () => {
      Sound.click();
      store.completeHouseholdHandoff('dashboard');
    });
  }

  const addChildChipBtn = document.getElementById('handoff-add-child-chip-btn');
  if (addChildChipBtn) {
    addChildChipBtn.addEventListener('click', () => {
      Sound.click();
      handoffShowQuickAdd = !handoffShowQuickAdd;
      store.notify();
    });
  }

  const quickAddForm = document.getElementById('handoff-quick-add-form');
  if (quickAddForm) {
    quickAddForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const nameInput = document.getElementById('handoff-quick-add-name');
      const childName = nameInput?.value?.trim();
      const heroes = store.getState().heroes || [];
      if (!childName || heroes.length >= MAX_SETUP_CHILDREN) return;
      Sound.fanfare();
      store.addHero({
        name: childName,
        avatar: KID_AVATARS[heroes.length % KID_AVATARS.length].url
      });
      handoffShowQuickAdd = false;
      store.notify();
    });
  }

  const copyCodeBtn = document.getElementById('handoff-copy-code-btn');
  if (copyCodeBtn) {
    copyCodeBtn.addEventListener('click', async () => {
      const code = (store.getState().household?.syncCode || '').trim().toUpperCase();
      if (!code) return;
      Sound.click();
      await copyTextToClipboard(code);
      handoffCopiedFeedback = true;
      store.notify();
      setTimeout(() => {
        if (handoffCopiedFeedback) {
          handoffCopiedFeedback = false;
          if (store.getState().householdSetupStep === 'handoff') {
            store.notify();
          }
        }
      }, 2000);
    });
  }

  const shareCodeBtn = document.getElementById('handoff-share-code-btn');
  if (shareCodeBtn) {
    shareCodeBtn.addEventListener('click', async () => {
      const state = store.getState();
      const code = (state.household?.syncCode || '').trim().toUpperCase();
      const householdName = state.household?.name || 'our Family HQ';
      if (!code) return;
      Sound.click();

      const shareUrl = typeof window !== 'undefined' ? window.location.origin : '';
      const shareText = `Join ${householdName} on Little Hero Adventures! Enter family sync code ${code} on your child's tablet.`;

      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        try {
          await navigator.share({
            title: 'Little Hero Adventures · Family Sync Code',
            text: shareText,
            url: shareUrl
          });
          handoffShareFeedback = 'Shared!';
          store.notify();
          setTimeout(() => {
            handoffShareFeedback = '';
            if (store.getState().householdSetupStep === 'handoff') store.notify();
          }, 2000);
          return;
        } catch (err) {
          if (err?.name === 'AbortError') return;
        }
      }

      await copyTextToClipboard(`${shareText}${shareUrl ? ` ${shareUrl}` : ''}`);
      handoffShareFeedback = 'Invite Copied!';
      store.notify();
      setTimeout(() => {
        handoffShareFeedback = '';
        if (store.getState().householdSetupStep === 'handoff') store.notify();
      }, 2000);
    });
  }

  const installAppBtn = document.getElementById('handoff-install-app-btn');
  if (installAppBtn) {
    installAppBtn.addEventListener('click', async () => {
      Sound.click();
      const installState = getInstallPromptState();
      if (installState.canPrompt) {
        const res = await promptPwaInstall();
        if (res.outcome === 'accepted') {
          handoffInstallMessage = 'App installed! Look for Little Hero Adventures on your Home Screen.';
        } else {
          handoffShowManualInstall = true;
        }
        store.notify();
        return;
      }
      handoffShowManualInstall = !handoffShowManualInstall;
      store.notify();
    });
  }

  const handToChildBtn = document.getElementById('handoff-to-child-btn');
  if (handToChildBtn) {
    handToChildBtn.addEventListener('click', () => {
      Sound.fanfare();
      store.completeHouseholdHandoff('dashboard');
    });
  }

  const continueParentBtn = document.getElementById('handoff-to-parent-btn');
  if (continueParentBtn) {
    continueParentBtn.addEventListener('click', () => {
      Sound.click();
      store.completeHouseholdHandoff('parent_portal');
    });
  }
}
