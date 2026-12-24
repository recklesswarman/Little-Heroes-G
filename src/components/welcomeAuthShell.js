import { store } from '../state/store.js';
import { Sound } from '../audio/soundFacade.js';
import { trackEventLazy } from '../services/analyticsLazy.js';
import { renderIcon } from '../utils/icon.js';
import { modalDialogAttrs } from '../utils/modalDialogA11y.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { usableHouseholdCode } from '../utils/householdHeuristics.js';
import {
  renderParentAuthPanel,
  attachParentAuthPanelListeners
} from './parentAuthPanel.js';

export const LANDING_AUTH_PANEL_IDS = {
  tablistId: 'auth-method-tablist',
  googleTabId: 'auth-tab-google',
  emailTabId: 'auth-tab-email',
  googlePanelId: 'auth-tabpanel-google',
  emailPanelId: 'auth-tabpanel-email',
  googleBtnId: 'auth-google-signin-btn',
  emailFormId: 'auth-email-form',
  emailInputId: 'auth-email-input',
  passwordInputId: 'auth-password-input',
  togglePasswordBtnId: 'auth-toggle-password-btn',
  submitBtnId: 'auth-email-submit-btn',
  modeSignUpBtnId: 'auth-mode-signup-btn',
  modeResetBtnId: 'auth-mode-reset-btn',
  modeSignInBtnId: 'auth-mode-signin-btn',
  errorBannerId: 'auth-error-banner'
};

let authErrorMessage = '';
let authErrorCode = '';
let authSuccessMessage = '';
let isAuthLoading = false;
let lastTrackedOnboardingStep = null;
let activeAuthTab = 'google'; // 'google' | 'email'
let emailAuthMode = 'signin'; // 'signin' | 'signup' | 'reset'
let draftEmail = '';
// Typed drafts belong to whoever was signed in; forget them once that parent signs out.
let lastDraftOwnerUid = null;

// Optional hooks registered by the lazy post-login onboarding module when loaded.
let postLoginDraftResetter = null;
let postLoginJoinErrorClearer = null;

export function registerPostLoginOnboardingHooks({ resetDrafts, clearJoinError } = {}) {
  if (typeof resetDrafts === 'function') postLoginDraftResetter = resetDrafts;
  if (typeof clearJoinError === 'function') postLoginJoinErrorClearer = clearJoinError;
}

function resetPostLoginDraftsIfLoaded(options = {}) {
  if (typeof postLoginDraftResetter === 'function') {
    postLoginDraftResetter(options);
    return;
  }
  if (!options.preserveRecovery && typeof store.clearPendingJoinRecovery === 'function') {
    store.clearPendingJoinRecovery();
  }
}

export function getEffectiveOnboardingStep(state) {
  if (state.isHouseholdConfigured && (state.pendingHouseholdHandoff === true || state.householdSetupStep === 'handoff')) {
    return 'handoff';
  }
  return (!state.isAuthenticated || !state.isHouseholdConfigured) && state.householdSetupStep === 'ready'
    ? 'auth'
    : (state.householdSetupStep || 'auth');
}

export function getIsDeviceRevoked(state) {
  const myDeviceId = (typeof localStorage !== 'undefined') ? localStorage.getItem('stitch_device_id') : null;
  return Boolean(
    state.isDeviceRevoked === true ||
    (myDeviceId && (
      state.devices?.[myDeviceId]?.revoked === true ||
      (Array.isArray(state.revokedDeviceIds) && state.revokedDeviceIds.includes(myDeviceId))
    ))
  );
}

export function resetOnboardingStepTracking() {
  lastTrackedOnboardingStep = null;
}

export function trackOnboardingStepIfChanged(currentStep, isRevoked) {
  if (currentStep !== lastTrackedOnboardingStep) {
    trackEventLazy('onboarding_step_viewed', {
      step: currentStep,
      ...(lastTrackedOnboardingStep ? { previous_step: lastTrackedOnboardingStep } : {}),
      is_revoked: isRevoked
    });
    lastTrackedOnboardingStep = currentStep;
  }
}

export function syncDraftOwnerUid(state) {
  const draftOwnerUid = state.household?.parentUser?.uid || null;
  const ownerChanged = Boolean(lastDraftOwnerUid && draftOwnerUid !== lastDraftOwnerUid);
  if (ownerChanged) {
    draftEmail = '';
    resetPostLoginDraftsIfLoaded({ preserveRecovery: true });
  }
  lastDraftOwnerUid = draftOwnerUid;
  return ownerChanged;
}

export function getWelcomeAuthUiState() {
  return {
    activeAuthTab,
    emailAuthMode,
    authErrorMessage,
    authErrorCode,
    authSuccessMessage,
    draftEmail,
    isAuthLoading
  };
}

export function setWelcomeAuthUiState(next = {}) {
  if (typeof next.activeAuthTab === 'string') activeAuthTab = next.activeAuthTab;
  if (typeof next.emailAuthMode === 'string') emailAuthMode = next.emailAuthMode;
  if (typeof next.authErrorMessage === 'string') authErrorMessage = next.authErrorMessage;
  if (typeof next.authErrorCode === 'string') authErrorCode = next.authErrorCode;
  if (typeof next.authSuccessMessage === 'string') authSuccessMessage = next.authSuccessMessage;
  if (typeof next.draftEmail === 'string') draftEmail = next.draftEmail;
  if (typeof next.isAuthLoading === 'boolean') isAuthLoading = next.isAuthLoading;
}

const ERR_BTN_PRIMARY_CLASS = 'flex-1 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-400/40 rounded-xl px-3 min-h-[48px] text-xs font-black transition-colors cursor-pointer';
const ERR_BTN_SECONDARY_CLASS = 'flex-1 bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/40 rounded-xl px-3 min-h-[48px] text-xs font-black transition-colors cursor-pointer';

function renderErrorRecoveryPair(leftId, leftLabel, rightId, rightLabel) {
  return `<div class="flex items-center gap-2 pt-0.5"><button type="button" id="${leftId}" class="${ERR_BTN_PRIMARY_CLASS}">${leftLabel}</button><button type="button" id="${rightId}" class="${ERR_BTN_SECONDARY_CLASS}">${rightLabel}</button></div>`;
}

export function renderEmailErrorRecoveryButtons(errorCode) {
  const code = String(errorCode || '').toLowerCase();
  if (code === 'auth/email-already-in-use') {
    return renderErrorRecoveryPair('auth-error-signin-instead-btn', 'Sign In Instead', 'auth-error-forgot-password-btn', 'Forgot Password');
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/invalid-login-credentials' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return renderErrorRecoveryPair('auth-error-forgot-password-btn', 'Forgot Password', 'auth-error-create-account-btn', 'Create Account');
  }
  return renderErrorRecoveryPair('auth-error-email-retry-btn', 'Try Again', 'auth-error-use-code-btn', 'Use Sync Code');
}

const WELCOME_FEATURE_PILLARS = [
  ['bg-primary/20 text-primary border-primary/25', '🛡️', 'Private & Isolated Family Cloud', 'No stranger data. Your family habits stay private.'],
  ['bg-sky-500/20 text-sky-300 border-sky-400/25', '📱', 'Real-Time Multi-Device Sync', "Parents' phones and kids' tablets update together."],
  ['bg-amber-400/20 text-amber-300 border-amber-400/25', '🪥', 'Dentist-Approved Fun', '2-minute AR tooth timer, chore bounties & dino workouts.']
];

const WELCOME_PANEL_COPY = {
  googleButtonLabel: 'Continue with Google',
  googleSubtitle: 'Works on mobile browsers and installed home-screen apps',
  signupSubmitLabel: 'Create Account',
  resetPromptText: 'Enter your parent email address and we will send you a password reset link.'
};

const WELCOME_PANEL_CLASSES = {
  tablistClass: 'w-full bg-surface-container-lowest border border-surface-container-highest/80 rounded-full p-1 grid grid-cols-2 gap-1',
  tabClass: 'min-h-[48px] rounded-full text-sm font-headline transition-all cursor-pointer',
  activeTabClass: 'bg-primary text-slate-950 font-black shadow-sm',
  inactiveTabClass: 'text-slate-300 hover:text-white font-bold',
  googleBtnClass: 'w-full bg-white hover:bg-slate-100 text-slate-900 font-headline text-base sm:text-lg font-black py-3.5 px-6 min-h-[56px] rounded-2xl shadow-xl flex items-center justify-center gap-3 border-b-4 border-slate-300 active:translate-y-1 active:border-b-0 transition-all cursor-pointer',
  googleIconClass: 'w-6 h-6 shrink-0',
  formClass: 'flex flex-col gap-2.5',
  resetPromptClass: 'text-xs text-slate-300 font-semibold text-left px-1',
  emailInputClass: 'w-full bg-surface-container-lowest border rounded-xl px-4 py-3 min-h-[48px] text-sm font-semibold text-white placeholder-slate-400 focus:ring-2 focus:ring-primary/30 transition-all',
  passwordInputClass: 'w-full bg-surface-container-lowest border rounded-xl pl-4 pr-12 py-3 min-h-[48px] text-sm font-semibold text-white placeholder-slate-400 focus:ring-2 focus:ring-primary/30 transition-all',
  togglePasswordBtnClass: 'absolute inset-y-0 right-0 min-w-[48px] min-h-[48px] flex items-center justify-center text-slate-400 hover:text-white transition-colors cursor-pointer',
  submitBtnClass: 'w-full bg-primary hover:brightness-110 text-slate-950 font-headline text-base font-black py-3 px-6 min-h-[50px] rounded-xl shadow-lg border-b-4 border-emerald-700 active:translate-y-0.5 active:border-b-2 transition-all cursor-pointer',
  modeRowClass: 'flex items-center justify-center gap-4 text-xs text-slate-300 font-semibold',
  modeBtnClass: 'min-h-[48px] px-2 hover:text-primary transition-colors cursor-pointer'
};

/**
 * Screen 1: Welcome Auth Wall
 * High-conversion, friendly Google 1-click login wall + Interactive Guest Preview
 */
export function renderWelcomeAuthScreen() {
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

  const isDeviceRevoked = getIsDeviceRevoked(state);
  const hasExistingHousehold = Boolean(!isDeviceRevoked && (existingCode || hasParent || hasCustomHeroes));
  // Without a household code of its own, Resume keeps this device's heroes local-only.
  const displayCode = existingCode || 'this device only';
  const activeAuthError = authErrorMessage || store.getAuthError();

  const pillarsHtml = WELCOME_FEATURE_PILLARS.map(([badgeClass, emoji, title, desc]) =>
    `<div class="flex items-center gap-3"><div class="w-8 h-8 rounded-full ${badgeClass} border flex items-center justify-center shrink-0 text-base">${emoji}</div><div class="flex flex-col min-w-0"><span class="font-headline text-xs font-black text-white leading-tight">${title}</span><span class="text-[11px] text-slate-400 font-medium leading-snug">${desc}</span></div></div>`
  ).join('');

  return `<div class="flex flex-col items-center text-center gap-2"><div class="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-linear-to-br from-emerald-400 via-primary to-teal-500 p-1 shadow-lg shadow-primary/30 flex items-center justify-center"><span class="text-3xl sm:text-4xl select-none" role="img" aria-label="Rex">🦖</span></div><span class="inline-block bg-amber-400 text-slate-950 font-headline font-black text-[10px] tracking-wider uppercase px-3 py-0.5 rounded-full shadow-sm">FAMILY SAFE</span><div class="flex flex-col gap-1"><h1 id="landing-auth-modal-title" class="font-headline text-2xl sm:text-3xl font-black text-white tracking-tight leading-tight">Little Hero Adventures</h1><p class="text-xs sm:text-sm text-slate-300 font-semibold max-w-xs mx-auto leading-snug">Gamified habits, 3D companion pets, and real-time cross-device sync for your household.</p></div></div><div class="grid grid-cols-1 gap-2 bg-surface-container-high/70 p-3 rounded-2xl border border-surface-container-highest/60 text-left">${pillarsHtml}</div>${isDeviceRevoked ? `<div class="bg-amber-500/20 border-2 border-amber-500/50 rounded-2xl p-3 text-amber-300 text-xs font-bold flex items-center gap-2.5">${renderIcon('phonelink_erase', { className: 'text-xl shrink-0' })}<span><strong class="font-headline font-black">Device Logged Out by Parent:</strong> This device was logged out of the household by a parent. Please enter your family sync code below or sign in to reconnect.</span></div>` : ''}${activeAuthError ? `<div id="auth-error-banner" role="alert" class="bg-secondary/10 border border-secondary/40 rounded-2xl p-3.5 text-secondary-fixed text-xs font-bold flex flex-col gap-2.5 text-left"><div class="flex items-start justify-between gap-3"><div class="flex items-start gap-2.5 min-w-0 flex-1">${renderIcon('warning', { className: 'text-base text-secondary shrink-0 mt-0.5' })}<span data-auth-error-message="true" class="leading-relaxed break-words"></span></div>${activeAuthTab === 'google' ? `<button id="btn-auth-retry" type="button" class="shrink-0 px-3 py-1.5 rounded-xl border border-secondary/50 text-secondary-fixed font-headline text-xs font-black hover:bg-secondary/15 active:scale-95 transition-all cursor-pointer ${isAuthLoading ? 'opacity-60 pointer-events-none' : ''}" ${isAuthLoading ? 'disabled' : ''}>Retry</button>` : ''}</div>${activeAuthTab === 'google' ? renderErrorRecoveryPair('auth-error-try-email-btn', 'Try Email Sign-In', 'auth-error-use-code-btn', 'Use Sync Code') : renderEmailErrorRecoveryButtons(authErrorCode)}</div>` : ''}${authSuccessMessage ? `<div role="status" class="bg-emerald-500/20 border-2 border-emerald-400/50 rounded-2xl p-3 text-emerald-200 text-xs font-bold flex items-start gap-2 text-left">${renderIcon('check_circle', { className: 'text-base text-emerald-300 shrink-0 mt-0.5' })}<span data-auth-success-message="true" class="leading-snug"></span></div>` : ''}${hasExistingHousehold ? `<button id="auth-resume-household-btn" class="w-full bg-linear-to-r from-emerald-500 via-teal-500 to-primary hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-headline text-base font-black py-3.5 px-5 min-h-[52px] rounded-2xl shadow-xl flex items-center justify-center gap-2 border-b-4 border-emerald-700 active:translate-y-1 active:border-b-0 transition-all cursor-pointer ring-2 ring-emerald-400/40"><span class="text-lg">🏠</span><span>Resume ${escapeHtml(existingName)} (${escapeHtml(displayCode)})</span><span class="text-lg">➔</span></button><div class="flex items-center gap-3"><div class="h-px bg-surface-container-highest/80 flex-1"></div><span class="text-[10px] uppercase font-black tracking-wider text-slate-400">or parent sign in</span><div class="h-px bg-surface-container-highest/80 flex-1"></div></div>` : ''}<div class="flex flex-col gap-3">${renderParentAuthPanel({
    activeTab: activeAuthTab,
    emailMode: emailAuthMode,
    draftEmail,
    isLoading: isAuthLoading,
    hasAuthError: Boolean(activeAuthError),
    ids: LANDING_AUTH_PANEL_IDS,
    tabDataAttr: 'data-auth-tab',
    eyeOpenAttr: 'data-password-eye-open',
    eyeClosedAttr: 'data-password-eye-closed',
    ariaLabel: 'Parent sign-in method',
    copy: WELCOME_PANEL_COPY,
    classes: WELCOME_PANEL_CLASSES
  })}<button id="auth-try-preview-btn" type="button" class="w-full bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 hover:text-emerald-200 font-headline text-sm sm:text-base font-extrabold py-3.5 px-4 min-h-[50px] rounded-2xl border-2 border-emerald-400/50 hover:border-emerald-400 flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-98"><span>✨</span><span>Try Interactive Preview</span></button><div class="flex items-center gap-3"><div class="h-px bg-surface-container-highest/80 flex-1"></div><span class="text-[10px] uppercase font-black tracking-widest text-slate-400">or</span><div class="h-px bg-surface-container-highest/80 flex-1"></div></div><button id="auth-enter-code-direct-btn" type="button" class="w-full bg-transparent hover:bg-secondary/10 text-secondary hover:text-amber-300 font-headline text-sm sm:text-base font-bold py-3 px-4 min-h-[48px] rounded-2xl border border-secondary/60 hover:border-secondary flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-98"><svg class="w-4 h-4 shrink-0 text-slate-300" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" stroke-linecap="round" stroke-linejoin="round"></path></svg><span>I Have a Family Sync Code (HERO-XXXX)</span></button></div>`;
}

/**
 * Renders the complete Welcome Auth Shell modal frame for step === 'auth'.
 * Imported directly by src/main.js so unauthenticated cold loads render in wave 1.
 */
export function renderWelcomeAuthShell() {
  const state = store.getState();
  syncDraftOwnerUid(state);
  const modalCardClass = 'relative w-full max-w-lg bg-surface-container border-4 border-surface-container-highest/80 rounded-[32px] p-5 sm:p-7 card-shadow-lg shadow-2xl border flex flex-col gap-5 my-auto overflow-hidden';

  return `<div id="landing-auth-modal-root" class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/90 backdrop-blur-xl overflow-y-auto select-none animate-fade-in"><div class="fixed -top-20 -left-20 w-96 h-96 rounded-full bg-primary/20 blur-3xl pointer-events-none"></div><div class="fixed -bottom-20 -right-20 w-96 h-96 rounded-full bg-secondary/20 blur-3xl pointer-events-none"></div><div ${modalDialogAttrs('landing-auth', 'landing-auth-modal-title')} class="${modalCardClass}">${renderWelcomeAuthScreen()}</div></div>`;
}

/**
 * Fallback Escape handler when the lazy post-login onboarding module is not loaded.
 * Keeps mandatory auth/choice gates open, and steps back cleanly if create/join
 * was requested before the lazy chunk finished loading.
 */
export function handleWelcomeAuthEscape() {
  const state = store.getState();
  const step = getEffectiveOnboardingStep(state);
  if (step === 'create' || step === 'join') {
    Sound.click();
    resetPostLoginDraftsIfLoaded();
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
 * Attaches interactive event listeners for the Welcome Auth Screen (step === 'auth').
 */
export function attachWelcomeAuthShellListeners({ trackStep = true } = {}) {
  const state = store.getState();
  if (trackStep) {
    const currentStep = getEffectiveOnboardingStep(state);
    const isRevoked = getIsDeviceRevoked(state);
    trackOnboardingStepIfChanged(currentStep, isRevoked);
  }

  const activeAuthError = authErrorMessage || store.getAuthError();
  const authErrorMessageEl = document.querySelector('[data-auth-error-message]');
  if (authErrorMessageEl) authErrorMessageEl.textContent = activeAuthError;

  const authSuccessMessageEl = document.querySelector('[data-auth-success-message]');
  if (authSuccessMessageEl) authSuccessMessageEl.textContent = authSuccessMessage;

  // 1. Resume Household Button (Instant 1-click restore)
  const resumeBtn = document.getElementById('auth-resume-household-btn');
  if (resumeBtn) {
    resumeBtn.addEventListener('click', () => {
      Sound.fanfare();
      trackEventLazy('onboarding_resume_clicked', {
        step: 'auth',
        method: 'resume_local',
        outcome: 'success'
      });
      lastTrackedOnboardingStep = null;
      resetPostLoginDraftsIfLoaded();
      const currentState = store.getState();
      currentState.isPreviewMode = false;
      currentState.previewSignUpPrompt = null;
      currentState.isAuthenticated = true;
      currentState.isHouseholdConfigured = true;
      currentState.pendingHouseholdHandoff = false;
      currentState.householdSetupStep = 'ready';
      // No usable code: resume local-only. Never assign a default household code.
      currentState.household.syncCode = usableHouseholdCode(currentState.household.syncCode);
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
      trackEventLazy('onboarding_setup_choice_selected', {
        step: 'auth',
        method: 'sync_code_direct'
      });
      resetPostLoginDraftsIfLoaded();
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
      if (typeof postLoginJoinErrorClearer === 'function') {
        postLoginJoinErrorClearer();
      }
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

  // 2c-3. Shared Parent Auth Panel (Google | Email tabs, mode switchers, password toggle, email form, Google sign-in)
  const { runGoogleSignIn } = attachParentAuthPanelListeners({
    ids: LANDING_AUTH_PANEL_IDS,
    tabDataAttr: 'data-auth-tab',
    eyeOpenAttr: 'data-password-eye-open',
    eyeClosedAttr: 'data-password-eye-closed',
    getActiveTab: () => activeAuthTab,
    setActiveTab: (nextTab) => {
      activeAuthTab = nextTab;
    },
    getEmailMode: () => emailAuthMode,
    setEmailMode: (nextMode) => {
      emailAuthMode = nextMode;
    },
    setDraftEmail: (nextEmail) => {
      draftEmail = nextEmail;
    },
    getIsLoading: () => isAuthLoading,
    setIsLoading: (loading) => {
      isAuthLoading = loading;
    },
    getAuthError: () => authErrorMessage,
    setAuthError: (message, code = '') => {
      authErrorMessage = message;
      if (code !== undefined) authErrorCode = code;
    },
    clearAuthError: () => {
      authErrorMessage = '';
    },
    setAuthSuccess: (message) => {
      authSuccessMessage = message;
    },
    clearFeedback: () => {
      authErrorMessage = '';
      authErrorCode = '';
      authSuccessMessage = '';
    },
    emailErrorLogLabel: 'Email auth error:',
    googleErrorLogLabel: 'Sign-in error:',
    onGoogleSignInStart: () => {
      trackEventLazy('auth_google_signin_started', {
        step: 'auth',
        method: 'google'
      });
    },
    onGoogleSignInError: (err) => {
      trackEventLazy('auth_google_signin_error', {
        step: 'auth',
        method: 'google',
        outcome: 'error',
        error_code: err?.code || 'signin_failed'
      });
    }
  });

  // 3b. Auth Error Retry Button
  const authRetryBtn = document.getElementById('btn-auth-retry');
  if (authRetryBtn) {
    authRetryBtn.addEventListener('click', runGoogleSignIn);
  }
}
