import { store, KID_AVATARS } from '../state/store.js';
import { PETS_DATABASE } from '../data/petsData.js';
import { renderToggleGroup } from '../utils/ariaControls.js';
import { firebaseAuth } from '../services/firebaseAuthService.js';
import { Sound } from '../audio/sfx.js';
import { speakRex } from '../services/voiceService.js';
import { modalDialogAttrs } from '../utils/modalDialogA11y.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import {
  DEFAULT_STARTER_FOCUS_HABITS,
  HERO_LEARNING_TIERS,
  READING_LEVEL_OPTIONS,
  mapDifficultyToReadingLevel,
  sanitizeReadingLevel,
  sanitizeFocusHabits,
  sanitizeInterests
} from '../../shared/heroPersonalization.js';
import {
  renderHeroPersonalizationPanel,
  attachHeroPersonalizationPanelListeners
} from './HeroPersonalizationPanel.js';
import { usableHouseholdCode } from '../utils/householdHeuristics.js';
const AVATAR_BTN_BASE_CLASS = 'landing-avatar-btn relative rounded-2xl p-1 border-3 transition-all active:scale-95 min-h-xl flex items-center justify-center';
const AVATAR_BTN_SELECTED_CLASS = 'border-primary bg-primary/20 scale-105 shadow-md ring-2 ring-primary/50';
const AVATAR_BTN_UNSELECTED_CLASS = 'border-surface-container-highest bg-surface-container-high hover:border-surface-bright';
const SELECTED_AVATAR_CLASSES = AVATAR_BTN_SELECTED_CLASS.split(' ');
const UNSELECTED_AVATAR_CLASSES = AVATAR_BTN_UNSELECTED_CLASS.split(' ');

let selectedAvatar = KID_AVATARS[0].url;
let authErrorMessage = '';
let authSuccessMessage = '';
let isAuthLoading = false;
let activeAuthTab = 'google'; // 'google' | 'email'
let emailAuthMode = 'signin'; // 'signin' | 'signup' | 'reset'
let draftEmail = '';
let joinErrorMessage = '';
let isJoinLoading = false;
let familyNameDraft = null;
let childNameDraft = '';
let joinCodeDraft = '';
let createWizardStep = 1; // 1: Family & Hero, 2: Tier & Personalization, 3: Companion & Launch
let createSelectedPetId = String(PETS_DATABASE[0]?.id || '1');
let createPersonalizationDraft = createDefaultPersonalizationDraft();

function createDefaultPersonalizationDraft() {
  return {
    gameDifficulty: 'medium',
    readingLevel: mapDifficultyToReadingLevel('medium'),
    readingLevelCustomized: false,
    focusHabits: [...DEFAULT_STARTER_FOCUS_HABITS],
    interests: [],
    showCustomInterestInput: false,
    customInterestDraft: ''
  };
}

export function setLandingAuthUiState(next = {}) {
  if (typeof next.activeAuthTab === 'string') activeAuthTab = next.activeAuthTab;
  if (typeof next.emailAuthMode === 'string') emailAuthMode = next.emailAuthMode;
  if (typeof next.authErrorMessage === 'string') authErrorMessage = next.authErrorMessage;
  if (typeof next.authSuccessMessage === 'string') authSuccessMessage = next.authSuccessMessage;
  if (typeof next.draftEmail === 'string') draftEmail = next.draftEmail;
  if (typeof next.isAuthLoading === 'boolean') isAuthLoading = next.isAuthLoading;
  if (typeof next.createWizardStep === 'number' && [1, 2, 3].includes(next.createWizardStep)) {
    createWizardStep = next.createWizardStep;
  }
}

function resetOnboardingDrafts() {
  familyNameDraft = null;
  childNameDraft = '';
  joinCodeDraft = '';
  joinErrorMessage = '';
  isJoinLoading = false;
  createWizardStep = 1;
  createSelectedPetId = String(PETS_DATABASE[0]?.id || '1');
  createPersonalizationDraft = createDefaultPersonalizationDraft();
}

// Typed drafts belong to whoever was signed in; forget them once that parent signs out.
let lastDraftOwnerUid = null;

export function renderLandingAuthModal() {
  const state = store.getState();
  const draftOwnerUid = state.household?.parentUser?.uid || null;
  if (lastDraftOwnerUid && draftOwnerUid !== lastDraftOwnerUid) {
    draftEmail = '';
    joinCodeDraft = '';
    childNameDraft = '';
    familyNameDraft = null;
    joinErrorMessage = '';
    createWizardStep = 1;
    createSelectedPetId = String(PETS_DATABASE[0]?.id || '1');
    createPersonalizationDraft = createDefaultPersonalizationDraft();
  }
  lastDraftOwnerUid = draftOwnerUid;
  const step = (!state.isAuthenticated || !state.isHouseholdConfigured) && state.householdSetupStep === 'ready'
    ? 'auth'
    : (state.householdSetupStep || 'auth');
  const parentUser = state.household?.parentUser && !state.household.parentUser.isAnonymous ? state.household.parentUser : null;
  const parentDisplayName = parentUser?.displayName || 'Parent';
  const isWideCreateStep = step === 'create';
  const modalCardClass = isWideCreateStep
    ? `relative w-full ${createWizardStep === 1 ? 'max-w-2xl' : 'max-w-[1040px]'} bg-surface-container border border-primary/25 rounded-2xl shadow-2xl flex flex-col my-auto overflow-hidden`
    : 'relative w-full max-w-lg bg-surface-container border-4 border-surface-container-highest/80 rounded-3xl p-5 sm:p-8 card-shadow-lg shadow-2xl flex flex-col gap-5 my-auto overflow-hidden';

  return `
    <div id="landing-auth-modal-root" class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/90 backdrop-blur-xl overflow-y-auto select-none animate-fade-in">
      
      <!-- Background Ambient Lighting Glows -->
      <div class="fixed -top-20 -left-20 w-96 h-96 rounded-full bg-primary/20 blur-3xl pointer-events-none"></div>
      <div class="fixed -bottom-20 -right-20 w-96 h-96 rounded-full bg-secondary/20 blur-3xl pointer-events-none"></div>

      <div ${modalDialogAttrs('landing-auth', 'landing-auth-modal-title')} class="${modalCardClass}">
        
        ${step === 'auth' ? renderWelcomeAuthScreen() : ''}
        ${step === 'choice' ? renderHouseholdChoiceScreen(parentDisplayName) : ''}
        ${step === 'create' ? renderCreateHouseholdScreen(parentDisplayName) : ''}
        ${step === 'join' ? renderJoinHouseholdScreen() : ''}

      </div>
    </div>
  `;
}

/**
 * Screen 1: Welcome Auth Wall
 * High-conversion, friendly Google 1-click login wall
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
        <span class="material-symbols-outlined text-xl shrink-0">phonelink_erase</span>
        <span><strong class="font-headline font-black">Device Logged Out by Parent:</strong> This device was logged out of the household by a parent. Please enter your family sync code below or sign in to reconnect.</span>
      </div>
    ` : ''}

    <!-- Inline Error Notice (Explorer Color Palette: Solar Amber) -->
    ${activeAuthError ? `
      <div id="auth-error-banner" role="alert" class="bg-secondary/10 border border-secondary/40 rounded-2xl p-3.5 text-secondary-fixed text-xs font-bold flex flex-col gap-2.5 text-left">
        <div class="flex items-start justify-between gap-3">
          <div class="flex items-start gap-2.5 min-w-0 flex-1">
            <span class="material-symbols-outlined text-base text-secondary shrink-0 mt-0.5">warning</span>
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
        ` : ''}
      </div>
    ` : ''}

    <!-- Inline Success Notice (e.g. Password Reset Sent) -->
    ${authSuccessMessage ? `
      <div role="status" class="bg-emerald-500/20 border-2 border-emerald-400/50 rounded-2xl p-3 text-emerald-200 text-xs font-bold flex items-start gap-2 text-left">
        <span class="material-symbols-outlined text-base text-emerald-300 shrink-0 mt-0.5">check_circle</span>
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
      <div
        role="tablist"
        aria-label="Parent sign-in method"
        class="w-full bg-surface-container-lowest border border-surface-container-highest/80 rounded-full p-1 grid grid-cols-2 gap-1"
      >
        <button
          id="auth-tab-google"
          type="button"
          role="tab"
          aria-selected="${activeAuthTab === 'google' ? 'true' : 'false'}"
          class="min-h-[48px] rounded-full text-sm font-headline transition-all cursor-pointer ${activeAuthTab === 'google' ? 'bg-primary text-slate-950 font-black shadow-sm' : 'text-slate-300 hover:text-white font-bold'}"
        >
          Google
        </button>
        <button
          id="auth-tab-email"
          type="button"
          role="tab"
          aria-selected="${activeAuthTab === 'email' ? 'true' : 'false'}"
          class="min-h-[48px] rounded-full text-sm font-headline transition-all cursor-pointer ${activeAuthTab === 'email' ? 'bg-primary text-slate-950 font-black shadow-sm' : 'text-slate-300 hover:text-white font-bold'}"
        >
          Email
        </button>
      </div>

      ${activeAuthTab === 'google' ? `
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
            <label for="auth-email-input" class="sr-only">Parent email address</label>
            <input
              id="auth-email-input"
              type="email"
              autocomplete="email"
              value="${escapeHtml(draftEmail)}"
              placeholder="Parent email address"
              required
              class="w-full bg-surface-container-lowest border border-surface-container-highest focus:border-primary rounded-xl px-4 py-3 min-h-[48px] text-sm font-semibold text-white placeholder-slate-400 focus:ring-2 focus:ring-primary/30 transition-all"
            />
          </div>

          ${emailAuthMode !== 'reset' ? `
            <div class="relative">
              <label for="auth-password-input" class="sr-only">Password</label>
              <input
                id="auth-password-input"
                type="password"
                autocomplete="${emailAuthMode === 'signup' ? 'new-password' : 'current-password'}"
                placeholder="${emailAuthMode === 'signup' ? 'Create password (8+ characters)' : 'Password'}"
                required
                class="w-full bg-surface-container-lowest border border-surface-container-highest focus:border-primary rounded-xl pl-4 pr-12 py-3 min-h-[48px] text-sm font-semibold text-white placeholder-slate-400 focus:ring-2 focus:ring-primary/30 transition-all"
              />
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
      `}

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

/**
 * Screen 2: Household Choice Screen (New Google Account)
 * 2-Card Choice: Create New Family vs Join Existing Household
 */
function renderHouseholdChoiceScreen(parentDisplayName) {
  return `
    <div class="flex flex-col items-center text-center gap-2">
      <div class="w-14 h-14 rounded-2xl bg-secondary/20 text-secondary border border-secondary/40 flex items-center justify-center text-2xl shadow-xs">
        👋
      </div>
      <h2 id="landing-auth-modal-title" class="font-headline text-xl sm:text-2xl font-black text-white">
        Welcome, ${escapeHtml(parentDisplayName)}!
      </h2>
      <p class="text-xs sm:text-sm text-slate-300 font-bold max-w-sm mx-auto">
        Your account is verified. How would you like to set up your family devices?
      </p>
    </div>

    <!-- 2 Setup Choices -->
    <div class="grid grid-cols-1 gap-4 pt-2">
      
      <!-- Option A: Create New Household -->
      <button 
        id="choice-create-new-btn"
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
            Set up a fresh family account, add your first child hero, and get your unique sync code.
          </p>
        </div>
      </button>

      <!-- Option B: Join Existing Household -->
      <button 
        id="choice-join-existing-btn"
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
 * Renders the 3-step horizontal stepper for the unified Family Setup flow.
 */
function renderCreateSetupStepper(activeStep) {
  const steps = [
    { num: 1, label: '1. Family & Hero' },
    { num: 2, label: '2. Tier & Personalization' },
    { num: 3, label: '3. Companion & Launch' }
  ];

  return `
    <nav aria-label="Setup progress" class="px-5 sm:px-8 py-3 bg-surface-container-low/50 border-b border-outline-variant/40">
      <ol class="flex items-center justify-center gap-2 sm:gap-3 max-w-2xl mx-auto">
        ${steps.map((s, idx) => {
          const isCompleted = s.num < activeStep;
          const isCurrent = s.num === activeStep;
          const isLast = idx === steps.length - 1;

          const badgeClass = isCompleted
            ? 'bg-primary-container text-on-primary-container'
            : isCurrent
              ? 'bg-primary-container/20 border-2 border-primary text-primary'
              : 'bg-surface-container-high border border-outline-variant text-on-surface-variant';
          const textClass = isCompleted
            ? 'text-primary'
            : isCurrent
              ? 'text-on-surface'
              : 'text-on-surface-variant';
          const lineClass = isCompleted ? 'bg-primary/50' : 'bg-outline-variant/60';

          return `
            <li ${isCurrent ? 'aria-current="step"' : ''} class="flex items-center gap-2">
              <span class="w-6 h-6 rounded-full ${badgeClass} flex items-center justify-center text-[11px] font-black shrink-0">
                ${isCompleted ? '<span class="material-symbols-outlined text-[15px]">check</span>' : s.num}
              </span>
              <span class="text-xs sm:text-sm font-bold ${textClass} leading-tight">${escapeHtml(s.label)}</span>
            </li>
            ${isLast ? '' : `<li aria-hidden="true" class="hidden sm:block w-8 md:w-12 h-[2px] ${lineClass} rounded-full shrink-0"></li>`}
          `;
        }).join('')}
      </ol>
    </nav>
  `;
}

/**
 * Screen 3: Unified 3-Step Family Setup Flow
 * Step 1: Family & Hero Basics
 * Step 2: Learning Tier, Reading Level, Focus Habits & Adventure Interests
 * Step 3: Starter Companion & Launch
 */
function renderCreateHouseholdScreen(parentDisplayName) {
  const defaultFamilyName = `The ${parentDisplayName.split(' ')[0] || 'Hero'} Family`;
  const currentFamilyName = familyNameDraft !== null ? familyNameDraft : defaultFamilyName;
  const childDisplayName = (childNameDraft || '').trim() || 'Your Hero';
  const selectedPet = PETS_DATABASE.find((p) => String(p.id) === String(createSelectedPetId)) || PETS_DATABASE[0];
  const selectedTierObj = HERO_LEARNING_TIERS.find((t) => t.id === createPersonalizationDraft.gameDifficulty) || HERO_LEARNING_TIERS[1];
  const selectedReadingObj = READING_LEVEL_OPTIONS.find((r) => r.id === createPersonalizationDraft.readingLevel) || READING_LEVEL_OPTIONS[1];
  const activeHabitsCount = sanitizeFocusHabits(createPersonalizationDraft.focusHabits).length;

  const topBackId = createWizardStep === 1 ? 'auth-back-to-choice-btn' : 'btn-create-step-back-top';

  return `
    <!-- Top Bar -->
    <header class="flex items-center justify-between px-5 sm:px-8 py-3.5 bg-surface-container-low/80 border-b border-outline-variant/60">
      <button type="button" id="${topBackId}" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors text-xs sm:text-sm font-bold min-h-[40px] active:scale-95 cursor-pointer">
        <span class="material-symbols-outlined text-[18px]">arrow_back</span>
        <span>Back</span>
      </button>
      <div class="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-primary-container/15 border border-primary/30 text-primary text-xs font-bold">
        <span class="w-2 h-2 rounded-full bg-primary"></span>
        <span>Family Setup</span>
      </div>
      <div aria-hidden="true" class="w-[72px]"></div>
    </header>

    ${renderCreateSetupStepper(createWizardStep)}

    ${createWizardStep === 1 ? `
      <!-- Step 1: Family & Hero Basics -->
      <form id="new-household-form" class="flex flex-col">
        <div class="px-5 sm:px-8 py-6 flex flex-col gap-5">
          <div class="text-center max-w-lg mx-auto">
            <h2 id="landing-auth-modal-title" class="font-headline text-2xl sm:text-3xl font-black text-on-surface">
              Name Your Household &amp; Hero
            </h2>
            <p class="text-xs sm:text-sm text-on-surface-variant font-medium mt-1">
              Enter your family and first child once. We'll personalize quests and Rex coaching next.
            </p>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <!-- Field 1: Family Name -->
            <div class="flex flex-col gap-1.5 text-left">
              <label for="input-family-name" class="font-headline text-xs font-black text-on-surface">
                Family Name
              </label>
              <input 
                id="input-family-name" 
                type="text" 
                value="${escapeHtml(currentFamilyName)}" 
                placeholder="e.g. The Hero Family"
                required
                class="bg-surface-container-low border-2 border-outline-variant/70 focus:border-primary rounded-xl px-4 py-3 text-sm font-bold text-on-surface w-full transition-all min-h-[48px]"
              />
            </div>

            <!-- Field 2: First Child Name -->
            <div class="flex flex-col gap-1.5 text-left">
              <label for="input-child-name" class="font-headline text-xs font-black text-on-surface">
                First Child's Name
              </label>
              <input 
                id="input-child-name" 
                type="text" 
                value="${escapeHtml(childNameDraft)}"
                placeholder="e.g. Maya or Leo" 
                required
                class="bg-surface-container-low border-2 border-outline-variant/70 focus:border-primary rounded-xl px-4 py-3 text-sm font-bold text-on-surface w-full transition-all min-h-[48px]"
              />
            </div>
          </div>

          <!-- Field 3: Child Avatar Selection -->
          <div class="flex flex-col gap-2 text-left">
            <span class="font-headline text-xs font-black text-on-surface">
              Choose Starter Hero Avatar
            </span>
            ${renderToggleGroup({
              ariaLabel: 'Choose starter hero avatar',
              className: 'grid grid-cols-4 sm:grid-cols-5 gap-2.5',
              items: KID_AVATARS.map((av) => {
                const isSelected = selectedAvatar === av.url;
                return {
                  pressed: isSelected,
                  dataAttrs: { 'data-avatar-url': av.url },
                  title: av.label,
                  ariaLabel: av.label,
                  className: `${AVATAR_BTN_BASE_CLASS} ${isSelected ? AVATAR_BTN_SELECTED_CLASS : AVATAR_BTN_UNSELECTED_CLASS}`,
                  content: `
                    <img src="${av.url}" alt="${escapeHtml(av.label)}" class="w-12 h-12 rounded-xl object-cover" />
                    <div data-avatar-check="true" class="landing-avatar-check absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-primary text-slate-950 flex items-center justify-center text-xs font-black shadow-sm ${isSelected ? '' : 'hidden'}">
                      ✓
                    </div>
                  `
                };
              })
            })}
          </div>
        </div>

        <footer class="flex items-center justify-between px-5 sm:px-8 py-4 bg-surface-container-low/90 border-t border-outline-variant/60">
          <span class="text-xs font-medium text-on-surface-variant">Step 1 of 3 · Takes ~30 seconds</span>
          <button
            type="submit"
            id="btn-create-step1-next"
            class="inline-flex items-center gap-2 px-5 sm:px-6 py-2.5 min-h-[44px] rounded-xl bg-primary-container hover:bg-primary text-on-primary-container font-headline text-sm font-black transition-all shadow-[0_0_20px_rgba(16,185,129,0.2)] active:scale-95 cursor-pointer"
          >
            <span>Next: Tier &amp; Personalization</span>
            <span class="material-symbols-outlined text-[18px]">arrow_forward</span>
          </button>
        </footer>
      </form>
    ` : ''}

    ${createWizardStep === 2 ? `
      <!-- Step 2: Learning Tier & Personalization -->
      <div class="px-5 sm:px-8 py-6 flex flex-col gap-5 max-h-[68vh] overflow-y-auto">
        <div class="text-center max-w-xl mx-auto">
          <h2 id="landing-auth-modal-title" class="font-headline text-2xl sm:text-3xl font-black text-on-surface">
            Tailor ${escapeHtml(childDisplayName)}'s Learning &amp; Habits
          </h2>
          <p class="text-xs sm:text-sm text-on-surface-variant font-medium mt-1">
            One quick setup for daily quests, reading level, and Rex coaching.
          </p>
        </div>

        ${renderHeroPersonalizationPanel({
          idPrefix: 'landing-create',
          gameDifficulty: createPersonalizationDraft.gameDifficulty,
          readingLevel: createPersonalizationDraft.readingLevel,
          readingLevelCustomized: createPersonalizationDraft.readingLevelCustomized,
          focusHabits: createPersonalizationDraft.focusHabits,
          interests: createPersonalizationDraft.interests,
          showCustomInterestInput: createPersonalizationDraft.showCustomInterestInput,
          customInterestDraft: createPersonalizationDraft.customInterestDraft,
          showStarterQuestsPreview: true,
          layout: 'two-column'
        })}
      </div>

      <footer class="flex items-center justify-between px-5 sm:px-8 py-4 bg-surface-container-low/90 border-t border-outline-variant/60">
        <button
          type="button"
          id="btn-create-step-back"
          class="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl bg-surface-container-high text-on-surface hover:bg-surface-bright transition-colors text-sm font-bold active:scale-95 cursor-pointer"
        >
          <span class="material-symbols-outlined text-[18px]">arrow_back</span>
          <span>Back</span>
        </button>
        <button
          type="button"
          id="btn-create-step2-next"
          class="inline-flex items-center gap-2 px-5 sm:px-6 py-2.5 min-h-[44px] rounded-xl bg-primary-container hover:bg-primary text-on-primary-container font-headline text-sm font-black transition-all shadow-[0_0_20px_rgba(16,185,129,0.2)] active:scale-95 cursor-pointer"
        >
          <span>Next: Companion &amp; Launch</span>
          <span class="material-symbols-outlined text-[18px]">arrow_forward</span>
        </button>
      </footer>
    ` : ''}

    ${createWizardStep === 3 ? `
      <!-- Step 3: Starter Companion & Launch -->
      <div class="px-5 sm:px-8 py-6 flex flex-col gap-5 max-h-[68vh] overflow-y-auto">
        <div class="text-center max-w-xl mx-auto">
          <h2 id="landing-auth-modal-title" class="font-headline text-2xl sm:text-3xl font-black text-on-surface">
            Choose ${escapeHtml(childDisplayName)}'s First Companion
          </h2>
          <p class="text-xs sm:text-sm text-on-surface-variant font-medium mt-1">
            Pick a Stage 1 starter companion. They'll hatch and grow as ${escapeHtml(childDisplayName)} completes daily quests!
          </p>
        </div>

        <!-- Compact Setup Summary Pill -->
        <div class="flex flex-wrap items-center justify-center gap-2 p-3 rounded-xl bg-surface-container-low border border-outline-variant/60 text-xs font-bold text-on-surface-variant">
          <span class="px-2.5 py-1 rounded-lg bg-surface-container-high text-on-surface">${escapeHtml(currentFamilyName)}</span>
          <span class="px-2.5 py-1 rounded-lg bg-primary-container/15 text-primary border border-primary/30">${escapeHtml(selectedTierObj.label)}</span>
          <span class="px-2.5 py-1 rounded-lg bg-secondary-container/20 text-secondary border border-secondary/35">Reading: ${escapeHtml(selectedReadingObj.label)}</span>
          <span class="px-2.5 py-1 rounded-lg bg-tertiary/15 text-tertiary border border-tertiary/35">${activeHabitsCount} focus ${activeHabitsCount === 1 ? 'habit' : 'habits'}</span>
        </div>

        <div id="landing-pets-grid" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3" role="group" aria-label="Choose starter companion">
          ${PETS_DATABASE.map((pet) => {
            const isSelected = String(pet.id) === String(createSelectedPetId);
            return `
              <button
                type="button"
                data-landing-pet-id="${escapeHtml(String(pet.id))}"
                aria-pressed="${isSelected ? 'true' : 'false'}"
                class="landing-pet-card relative text-left rounded-xl p-3.5 min-h-[108px] flex flex-col gap-2 transition-all cursor-pointer ${
                  isSelected
                    ? 'border-2 border-primary bg-primary-container/15 shadow-[0_0_16px_rgba(16,185,129,0.18)]'
                    : 'border border-outline-variant/70 bg-surface-container-low hover:border-primary/40'
                }"
              >
                <div class="flex items-center justify-between gap-2 w-full">
                  <span class="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-primary-container/20 text-primary border border-primary/30 whitespace-nowrap shrink-0">
                    Stage 1
                  </span>
                  ${isSelected
                    ? '<span class="w-5 h-5 rounded-full bg-primary-container text-on-primary-container flex items-center justify-center shrink-0"><span class="material-symbols-outlined text-[14px]">check</span></span>'
                    : `<span class="text-[10px] font-semibold text-tertiary truncate">${escapeHtml(pet.element)}</span>`
                  }
                </div>
                <div class="flex items-center gap-3">
                  <div class="w-12 h-12 rounded-xl bg-surface-container-lowest border border-outline-variant/60 flex items-center justify-center p-1 shrink-0">
                    <img src="${escapeHtml(pet.avatar)}" alt="${escapeHtml(pet.name)}" class="w-full h-full object-contain" onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='flex';" />
                    <span class="hidden w-full h-full items-center justify-center text-2xl select-none">${escapeHtml(pet.emoji || '🦖')}</span>
                  </div>
                  <div class="min-w-0 flex-1">
                    <div class="text-sm font-bold text-on-surface truncate">${escapeHtml(pet.name)}</div>
                    <div class="text-[11px] font-semibold text-tertiary/90 truncate">${escapeHtml(pet.title)}</div>
                  </div>
                </div>
              </button>
            `;
          }).join('')}
        </div>
      </div>

      <footer class="flex items-center justify-between px-5 sm:px-8 py-4 bg-surface-container-low/90 border-t border-outline-variant/60">
        <button
          type="button"
          id="btn-create-step-back"
          class="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl bg-surface-container-high text-on-surface hover:bg-surface-bright transition-colors text-sm font-bold active:scale-95 cursor-pointer"
        >
          <span class="material-symbols-outlined text-[18px]">arrow_back</span>
          <span>Back</span>
        </button>
        <button
          type="button"
          id="btn-launch-family"
          class="inline-flex items-center gap-2 px-5 sm:px-6 py-2.5 min-h-[48px] rounded-xl bg-primary-container hover:bg-primary text-on-primary-container font-headline text-sm sm:text-base font-black transition-all shadow-[0_0_24px_rgba(16,185,129,0.22)] active:scale-95 cursor-pointer"
        >
          <span>Launch with ${escapeHtml(selectedPet?.shortName || selectedPet?.name || 'Companion')}!</span>
          <span class="material-symbols-outlined text-[18px]">rocket_launch</span>
        </button>
      </footer>
    ` : ''}
  `;
}

/**
 * Screen 4: Join Existing Household Form
 */
function renderJoinHouseholdScreen() {
  return `
    <!-- Top Back and Header -->
    <div class="flex items-center justify-between border-b border-surface-container-highest pb-3">
      <button id="auth-back-to-choice-btn" class="text-on-surface-variant hover:text-white font-headline text-xs font-black flex items-center gap-1 min-h-[44px] px-2 active:scale-95">
        <span class="material-symbols-outlined text-base">arrow_back</span> Back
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
        <label for="input-join-code" class="font-headline text-xs font-black text-slate-200">
          Family Sync Code
        </label>
        <input 
          id="input-join-code" 
          type="text" 
          value="${escapeHtml(joinCodeDraft)}"
          placeholder="HERO-XXXXXXXX" 
          required
          maxlength="20"
          autocomplete="off"
          spellcheck="false"
          class="bg-surface-container-lowest border-2 border-surface-container-highest focus:border-tertiary-container focus:ring-2 focus:ring-tertiary-container/25 rounded-2xl px-4 py-3 text-center text-xl sm:text-2xl font-headline tracking-widest font-black text-tertiary-container uppercase w-full transition-all shadow-inner min-h-[60px]"
        />
        <p class="text-xs text-slate-400 font-medium leading-relaxed">
          Supports 13-character codes (<span class="text-tertiary font-bold font-mono">HERO-8K4M9P2X</span>) and older short codes (<span class="text-tertiary font-bold font-mono">HERO-1234</span>).
        </p>
      </div>

      ${joinErrorMessage ? `
        <div id="join-error-banner" role="alert" class="flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-secondary/10 border border-secondary/40">
          <div class="flex items-start gap-2.5 min-w-0 flex-1 text-left">
            <span class="material-symbols-outlined text-secondary shrink-0 mt-0.5 text-lg">warning</span>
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
          ? '<span class="material-symbols-outlined text-lg animate-spin">sync</span><span>Connecting...</span>'
          : '<span>Connect &amp; Sync Device</span>'
        }
      </button>

    </form>
  `;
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

  // Draft input listeners (preserve typed values across any re-renders)
  const familyNameInput = document.getElementById('input-family-name');
  if (familyNameInput) {
    familyNameInput.addEventListener('input', (e) => {
      familyNameDraft = e.target.value;
    });
  }

  const childNameInput = document.getElementById('input-child-name');
  if (childNameInput) {
    childNameInput.addEventListener('input', (e) => {
      childNameDraft = e.target.value;
    });
  }

  const joinCodeInput = document.getElementById('input-join-code');
  if (joinCodeInput) {
    joinCodeInput.addEventListener('input', (e) => {
      joinCodeDraft = e.target.value;
    });
  }
  // 1. Resume Household Button (Instant 1-click restore)
  const resumeBtn = document.getElementById('auth-resume-household-btn');
  if (resumeBtn) {
    resumeBtn.addEventListener('click', () => {
      Sound.fanfare();
      resetOnboardingDrafts();
      const state = store.getState();
      state.isAuthenticated = true;
      state.isHouseholdConfigured = true;
      state.householdSetupStep = 'ready';
      // No usable code: resume local-only. Never assign a default household code.
      state.household.syncCode = usableHouseholdCode(state.household.syncCode);
      store.saveState(true);
      store.notify();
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

  // 2b. Inline error recovery buttons (Try Email / Use Sync Code)
  const errorTryEmailBtn = document.getElementById('auth-error-try-email-btn');
  if (errorTryEmailBtn) {
    errorTryEmailBtn.addEventListener('click', () => {
      Sound.click();
      activeAuthTab = 'email';
      emailAuthMode = 'signin';
      authErrorMessage = '';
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
      authSuccessMessage = '';
      joinErrorMessage = '';
      store.clearAuthError();
      store.setHouseholdSetupStep('join');
    });
  }

  // 2c. Segmented Tab Switcher (Google | Email)
  const googleTabBtn = document.getElementById('auth-tab-google');
  if (googleTabBtn) {
    googleTabBtn.addEventListener('click', () => {
      if (activeAuthTab === 'google') return;
      Sound.click();
      activeAuthTab = 'google';
      authErrorMessage = '';
      authSuccessMessage = '';
      store.clearAuthError();
      store.notify();
    });
  }

  const emailTabBtn = document.getElementById('auth-tab-email');
  if (emailTabBtn) {
    emailTabBtn.addEventListener('click', () => {
      if (activeAuthTab === 'email') return;
      Sound.click();
      activeAuthTab = 'email';
      authErrorMessage = '';
      authSuccessMessage = '';
      store.clearAuthError();
      store.notify();
    });
  }

  // 2d. Email mode switchers (Sign In / Create Account / Forgot Password)
  const modeSignUpBtn = document.getElementById('auth-mode-signup-btn');
  if (modeSignUpBtn) {
    modeSignUpBtn.addEventListener('click', () => {
      Sound.click();
      const emailInput = document.getElementById('auth-email-input');
      if (emailInput) draftEmail = emailInput.value.trim();
      emailAuthMode = 'signup';
      authErrorMessage = '';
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

  // 4. Choice Buttons (Create vs Join)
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

  // 6. Avatar Picker in Create Form (direct DOM update without store.notify() to preserve typed drafts)
  const avatarButtons = document.querySelectorAll('.landing-avatar-btn');
  avatarButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      Sound.click();
      selectedAvatar = btn.getAttribute('data-avatar-url');
      avatarButtons.forEach((otherBtn) => {
        const isNowSelected = otherBtn.getAttribute('data-avatar-url') === selectedAvatar;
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
    });
  });

  // 7. Unified 3-Step Create Household Flow Listeners
  const newHouseholdForm = document.getElementById('new-household-form');
  if (newHouseholdForm) {
    newHouseholdForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (newHouseholdForm.dataset.submitting === '1') return;
      const submitBtn = newHouseholdForm.querySelector('button[type="submit"]');
      const famInput = document.getElementById('input-family-name');
      const kidInput = document.getElementById('input-child-name');
      if (famInput) familyNameDraft = famInput.value;
      if (kidInput) childNameDraft = kidInput.value;
      createWizardStep = 2;
      Sound.click();
      store.notify();
    });
  }

  // Step 2: Personalization panel listeners
  if (createWizardStep === 2) {
    attachHeroPersonalizationPanelListeners({
      idPrefix: 'landing-create',
      draft: createPersonalizationDraft,
      onChange: () => store.notify()
    });
  }

  // Step navigation: Back (top bar & footer) and Step 2 -> Step 3 Next
  const stepBackButtons = [
    document.getElementById('btn-create-step-back'),
    document.getElementById('btn-create-step-back-top')
  ].filter(Boolean);
  stepBackButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      createWizardStep = Math.max(1, createWizardStep - 1);
      Sound.click();
      store.notify();
    });
  });

  const step2NextBtn = document.getElementById('btn-create-step2-next');
  if (step2NextBtn) {
    step2NextBtn.addEventListener('click', () => {
      createWizardStep = 3;
      Sound.click();
      store.notify();
    });
  }

  // Step 3: Companion picker & final Launch
  document.querySelectorAll('.landing-pet-card').forEach((card) => {
    card.addEventListener('click', () => {
      const petId = card.getAttribute('data-landing-pet-id');
      if (petId) {
        createSelectedPetId = String(petId);
        Sound.click();
        store.notify();
      }
    });
  });

  const launchFamilyBtn = document.getElementById('btn-launch-family');
  if (launchFamilyBtn) {
    launchFamilyBtn.addEventListener('click', async () => {
      if (launchFamilyBtn.dataset?.submitting === '1') return;
      const state = store.getState();
      const parentUser = state.household?.parentUser && !state.household.parentUser.isAnonymous
        ? state.household.parentUser
        : null;
      const defaultFamilyName = `The ${(parentUser?.displayName || 'Parent').split(' ')[0] || 'Hero'} Family`;
      const familyName = (familyNameDraft !== null ? familyNameDraft : defaultFamilyName).trim() || 'The Hero Family';
      const childName = (childNameDraft || '').trim() || 'Little Hero';
      const payload = {
        familyName,
        childName,
        avatar: selectedAvatar,
        gameDifficulty: createPersonalizationDraft.gameDifficulty,
        readingLevel: sanitizeReadingLevel(
          createPersonalizationDraft.readingLevel,
          mapDifficultyToReadingLevel(createPersonalizationDraft.gameDifficulty)
        ),
        focusHabits: sanitizeFocusHabits(createPersonalizationDraft.focusHabits),
        interests: sanitizeInterests(createPersonalizationDraft.interests),
        petId: String(createSelectedPetId || PETS_DATABASE[0]?.id || '1')
      };

      if (launchFamilyBtn.dataset) launchFamilyBtn.dataset.submitting = '1';
      launchFamilyBtn.disabled = true;
      try {
        resetOnboardingDrafts();
        await store.initNewHousehold(payload);
        Sound.fanfare();
        speakRex(`*Happy roar!* Welcome to Little Hero Adventures, ${childName}! Let's be great heroes together!`);
      } finally {
        if (launchFamilyBtn.dataset) delete launchFamilyBtn.dataset.submitting;
        launchFamilyBtn.disabled = false;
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

  // 8. Join Existing Household Form Submit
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
}
