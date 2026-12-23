import { store, KID_AVATARS } from '../state/store.js';
import { PARENT_INVITES_ENABLED } from '../config/parentInvites.js';
import { PETS_DATABASE, STARTER_COMPANION_IDS, getVisibleStarterPets } from '../data/petsData.js';
import { renderToggleGroup, announceStatus } from '../utils/ariaControls.js';
import { firebaseAuth } from '../services/firebaseAuthService.js';
import { persistentLink } from '../services/persistentLinkService.js';
import { Sound } from '../audio/sfx.js';
import { speakRex } from '../services/voiceService.js';
import { trackEvent } from '../services/analyticsService.js';
import { renderIcon } from '../utils/icon.js';
import { modalDialogAttrs } from '../utils/modalDialogA11y.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import {
  mapDifficultyToReadingLevel,
  sanitizeReadingLevel,
  sanitizeFocusHabits,
  sanitizeInterests
} from '../../shared/heroPersonalization.js';
import {
  DEFAULT_STARTER_FOCUS_HABITS,
  HERO_LEARNING_TIERS,
  READING_LEVEL_OPTIONS
} from '../../shared/heroPersonalizationPresets.js';
import {
  renderHeroPersonalizationPanel,
  attachHeroPersonalizationPanelListeners
} from './HeroPersonalizationPanel.js';
import {
  renderParentAuthPanel,
  attachParentAuthPanelListeners
} from './parentAuthPanel.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { getInstallPromptState, promptPwaInstall, subscribeInstallPrompt } from '../pwa/installPrompt.js';
import { usableHouseholdCode } from '../utils/householdHeuristics.js';
import { ignoreExpectedError } from '../services/telemetryService.js';
import { renderFormField, setFieldError } from '../utils/formFieldHelpers.js';

const AVATAR_BTN_BASE_CLASS = 'landing-avatar-btn relative rounded-2xl p-1 border-3 transition-all active:scale-95 min-h-[54px] flex items-center justify-center cursor-pointer';
const AVATAR_BTN_SELECTED_CLASS = 'border-primary bg-primary/20 scale-105 shadow-md ring-2 ring-primary/50';
const AVATAR_BTN_UNSELECTED_CLASS = 'border-surface-container-highest bg-surface-container-high hover:border-surface-bright';
const SELECTED_AVATAR_CLASSES = AVATAR_BTN_SELECTED_CLASS.split(' ');
const UNSELECTED_AVATAR_CLASSES = AVATAR_BTN_UNSELECTED_CLASS.split(' ');

const CHILD_ROW_BASE_CLASS = 'flex items-center gap-2 p-2 rounded-2xl border-2 transition-all';
const CHILD_ROW_ACTIVE_CLASS = 'bg-primary/10 border-primary/60';
const CHILD_ROW_INACTIVE_CLASS = 'bg-surface-container-low border-outline-variant/60';
const ACTIVE_CHILD_ROW_CLASSES = CHILD_ROW_ACTIVE_CLASS.split(' ');
const INACTIVE_CHILD_ROW_CLASSES = CHILD_ROW_INACTIVE_CLASS.split(' ');

const CHILD_THUMB_BTN_BASE_CLASS = 'landing-select-child-btn relative w-11 h-11 rounded-xl overflow-hidden border-2 shrink-0 cursor-pointer transition-transform active:scale-95';
const CHILD_THUMB_BTN_ACTIVE_CLASS = 'border-primary ring-2 ring-primary/40';
const CHILD_THUMB_BTN_INACTIVE_CLASS = 'border-outline-variant';
const ACTIVE_CHILD_THUMB_CLASSES = CHILD_THUMB_BTN_ACTIVE_CLASS.split(' ');
const INACTIVE_CHILD_THUMB_CLASSES = CHILD_THUMB_BTN_INACTIVE_CLASS.split(' ');

const MAX_SETUP_CHILDREN = 4;

const LANDING_AUTH_PANEL_IDS = {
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

let familyNameDraft = null;
let draftChildren = [{ name: '', avatar: KID_AVATARS[0].url }];
let activeChildAvatarIndex = 0;
let authErrorMessage = '';
let authErrorCode = '';
let authSuccessMessage = '';
let isAuthLoading = false;
let lastTrackedOnboardingStep = null;
let activeAuthTab = 'google'; // 'google' | 'email'
let emailAuthMode = 'signin'; // 'signin' | 'signup' | 'reset'
let draftEmail = '';
let joinErrorMessage = '';
let isJoinLoading = false;
let joinAttemptToken = 0;
let joinCodeDraft = '';
let joinInviteTokenDraft = '';
let verificationFeedbackMessage = '';
let verificationFeedbackTone = 'info'; // 'info' | 'success' | 'error'
let isVerificationActionLoading = false;
let isChoiceSignOutLoading = false;
let choiceSignOutError = '';
let createWizardStep = 1; // 1: Family & Hero, 2: Tier & Personalization, 3: Companion & Launch
let createSelectedPetId = String(PETS_DATABASE[0]?.id || '1');
let createShowAllPets = false;
let createPersonalizationDraft = createDefaultPersonalizationDraft();
let handoffCopiedFeedback = '';
let handoffShareFeedback = '';
let handoffCopiedTimer = null;
let handoffShareTimer = null;
let handoffShowManualInstall = false;
let handoffInstallMessage = '';
let handoffShowQuickAdd = false;
let isLaunchFamilyLoading = false;
let launchFamilyError = '';
let isHandoffLinkRetrying = false;

subscribeInstallPrompt(() => {
  const st = store.getState();
  if (st?.pendingHouseholdHandoff === true || st?.householdSetupStep === 'handoff') {
    store.notify();
  }
});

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

function getAvatarPickerHeadingText() {
  ensureDraftChildrenValid();
  const activeChild = draftChildren[activeChildAvatarIndex] || draftChildren[0];
  const childLabel = (activeChild?.name || '').trim() || `Child ${activeChildAvatarIndex + 1}`;
  return `Choose Starter Avatar for ${childLabel}`;
}

function syncAvatarPickerHeadingUi() {
  const headingEl = document.getElementById?.('landing-avatar-picker-heading');
  if (headingEl) {
    headingEl.textContent = getAvatarPickerHeadingText();
  }
}

function syncAvatarButtonsUi(selectedAvatarUrl, buttons = document.querySelectorAll?.('.landing-avatar-btn') || []) {
  buttons.forEach((otherBtn) => {
    const isNowSelected = Boolean(selectedAvatarUrl) && otherBtn.getAttribute?.('data-avatar-url') === selectedAvatarUrl;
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
}

function syncActiveChildAvatarUi() {
  ensureDraftChildrenValid();
  const activeChild = draftChildren[activeChildAvatarIndex] || draftChildren[0];
  const selectedAvatarUrl = activeChild?.avatar || KID_AVATARS[0].url;

  const childRows = document.querySelectorAll?.('[data-child-row-index]') || [];
  childRows.forEach((row) => {
    const rowIdx = Number(row.getAttribute?.('data-child-row-index'));
    const isActiveRow = rowIdx === activeChildAvatarIndex;
    if (row.classList && typeof row.classList.add === 'function' && typeof row.classList.remove === 'function') {
      if (isActiveRow) {
        row.classList.remove(...INACTIVE_CHILD_ROW_CLASSES);
        row.classList.add(...ACTIVE_CHILD_ROW_CLASSES);
      } else {
        row.classList.remove(...ACTIVE_CHILD_ROW_CLASSES);
        row.classList.add(...INACTIVE_CHILD_ROW_CLASSES);
      }
    }
    if (typeof row.className === 'string') {
      row.className = `${CHILD_ROW_BASE_CLASS} ${isActiveRow ? CHILD_ROW_ACTIVE_CLASS : CHILD_ROW_INACTIVE_CLASS}`;
    }
  });

  const thumbButtons = document.querySelectorAll?.('.landing-select-child-btn') || [];
  thumbButtons.forEach((btn) => {
    const btnIdx = Number(btn.getAttribute?.('data-select-child-index'));
    const isActiveRow = btnIdx === activeChildAvatarIndex;
    if (btn.classList && typeof btn.classList.add === 'function' && typeof btn.classList.remove === 'function') {
      if (isActiveRow) {
        btn.classList.remove(...INACTIVE_CHILD_THUMB_CLASSES);
        btn.classList.add(...ACTIVE_CHILD_THUMB_CLASSES);
      } else {
        btn.classList.remove(...ACTIVE_CHILD_THUMB_CLASSES);
        btn.classList.add(...INACTIVE_CHILD_THUMB_CLASSES);
      }
    }
    if (typeof btn.className === 'string') {
      btn.className = `${CHILD_THUMB_BTN_BASE_CLASS} ${isActiveRow ? CHILD_THUMB_BTN_ACTIVE_CLASS : CHILD_THUMB_BTN_INACTIVE_CLASS}`;
    }
  });

  syncAvatarPickerHeadingUi();
  syncAvatarButtonsUi(selectedAvatarUrl);
}

function getEffectiveOnboardingStep(state) {
  if (state.isHouseholdConfigured && (state.pendingHouseholdHandoff === true || state.householdSetupStep === 'handoff')) {
    return 'handoff';
  }
  return (!state.isAuthenticated || !state.isHouseholdConfigured) && state.householdSetupStep === 'ready'
    ? 'auth'
    : (state.householdSetupStep || 'auth');
}

function getIsDeviceRevoked(state) {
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

export function setLandingAuthUiState(next = {}) {
  if (typeof next.activeAuthTab === 'string') activeAuthTab = next.activeAuthTab;
  if (typeof next.emailAuthMode === 'string') emailAuthMode = next.emailAuthMode;
  if (typeof next.authErrorMessage === 'string') authErrorMessage = next.authErrorMessage;
  if (typeof next.authErrorCode === 'string') authErrorCode = next.authErrorCode;
  if (typeof next.authSuccessMessage === 'string') authSuccessMessage = next.authSuccessMessage;
  if (typeof next.draftEmail === 'string') draftEmail = next.draftEmail;
  if (typeof next.isAuthLoading === 'boolean') isAuthLoading = next.isAuthLoading;
  if (typeof next.joinCodeDraft === 'string') joinCodeDraft = next.joinCodeDraft;
  if (typeof next.joinErrorMessage === 'string') joinErrorMessage = next.joinErrorMessage;
  if (typeof next.verificationFeedbackMessage === 'string') verificationFeedbackMessage = next.verificationFeedbackMessage;
  if (typeof next.verificationFeedbackTone === 'string') verificationFeedbackTone = next.verificationFeedbackTone;
  if (typeof next.isVerificationActionLoading === 'boolean') isVerificationActionLoading = next.isVerificationActionLoading;
  if (typeof next.isChoiceSignOutLoading === 'boolean') isChoiceSignOutLoading = next.isChoiceSignOutLoading;
  if (typeof next.choiceSignOutError === 'string') choiceSignOutError = next.choiceSignOutError;
  if (typeof next.createWizardStep === 'number' && [1, 2, 3].includes(next.createWizardStep)) {
    createWizardStep = next.createWizardStep;
  }
  if (typeof next.createShowAllPets === 'boolean') {
    createShowAllPets = next.createShowAllPets;
  }
  if (typeof next.isLaunchFamilyLoading === 'boolean') {
    isLaunchFamilyLoading = next.isLaunchFamilyLoading;
  }
  if (typeof next.launchFamilyError === 'string') {
    launchFamilyError = next.launchFamilyError;
  }
}

function resetOnboardingDrafts({ preserveRecovery = false } = {}) {
  joinAttemptToken += 1;
  familyNameDraft = null;
  draftChildren = [{ name: '', avatar: KID_AVATARS[0].url }];
  activeChildAvatarIndex = 0;
  joinCodeDraft = '';
  joinInviteTokenDraft = '';
  joinErrorMessage = '';
  isJoinLoading = false;
  isLaunchFamilyLoading = false;
  launchFamilyError = '';
  isHandoffLinkRetrying = false;
  choiceSignOutError = '';
  if (!preserveRecovery && typeof store.clearPendingJoinRecovery === 'function') {
    store.clearPendingJoinRecovery();
  }
  createWizardStep = 1;
  createSelectedPetId = String(PETS_DATABASE[0]?.id || '1');
  createShowAllPets = false;
  createPersonalizationDraft = createDefaultPersonalizationDraft();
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
    resetOnboardingDrafts({ preserveRecovery: true });
    verificationFeedbackMessage = '';
    verificationFeedbackTone = 'info';
    isChoiceSignOutLoading = false;
    choiceSignOutError = '';
  }
  lastDraftOwnerUid = draftOwnerUid;
  const pendingRecovery = typeof store.consumePendingJoinRecovery === 'function'
    ? store.consumePendingJoinRecovery()
    : null;
  if (pendingRecovery) {
    if (pendingRecovery.code) joinCodeDraft = pendingRecovery.code;
    if (pendingRecovery.error) joinErrorMessage = pendingRecovery.error;
    isJoinLoading = false;
  }
  const step = getEffectiveOnboardingStep(state);
  const parentUser = state.household?.parentUser && !state.household.parentUser.isAnonymous ? state.household.parentUser : null;
  const parentDisplayName = parentUser?.displayName || 'Parent';
  const isWideCreateStep = step === 'create';
  const isHandoff = step === 'handoff';
  const modalCardClass = isWideCreateStep
    ? `relative w-full ${createWizardStep === 1 ? 'max-w-2xl' : 'max-w-[1040px]'} bg-surface-container border border-primary/25 rounded-2xl shadow-2xl flex flex-col my-auto overflow-hidden`
    : isHandoff
      ? 'relative w-full max-w-[410px] bg-[#0d1522] border-slate-800/90 rounded-[32px] p-5 sm:p-7 card-shadow-lg shadow-2xl border flex flex-col gap-5 my-auto overflow-hidden'
      : 'relative w-full max-w-lg bg-surface-container border-4 border-surface-container-highest/80 rounded-[32px] p-5 sm:p-7 card-shadow-lg shadow-2xl border flex flex-col gap-5 my-auto overflow-hidden';

  return `
    <div id="landing-auth-modal-root" class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/90 backdrop-blur-xl overflow-y-auto select-none animate-fade-in">
      
      <!-- Background Ambient Lighting Glows -->
      <div class="fixed -top-20 -left-20 w-96 h-96 rounded-full bg-primary/20 blur-3xl pointer-events-none"></div>
      <div class="fixed -bottom-20 -right-20 w-96 h-96 rounded-full bg-secondary/20 blur-3xl pointer-events-none"></div>

      <div ${modalDialogAttrs('landing-auth', 'landing-auth-modal-title')} class="${modalCardClass}">
        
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
          <span class="text-[11px] text-slate-400 font-medium leading-snug">No stranger data. Your family habits stay private.</span>
        </div>
      </div>

      <div class="flex items-center gap-3">
        <div class="w-8 h-8 rounded-full bg-sky-500/20 text-sky-300 border border-sky-400/25 flex items-center justify-center shrink-0 text-base">
          📱
        </div>
        <div class="flex flex-col min-w-0">
          <span class="font-headline text-xs font-black text-white leading-tight">Real-Time Multi-Device Sync</span>
          <span class="text-[11px] text-slate-400 font-medium leading-snug">Parents' phones and kids' tablets update together.</span>
        </div>
      </div>

      <div class="flex items-center gap-3">
        <div class="w-8 h-8 rounded-full bg-amber-400/20 text-amber-300 border border-amber-400/25 flex items-center justify-center shrink-0 text-base">
          🪥
        </div>
        <div class="flex flex-col min-w-0">
          <span class="font-headline text-xs font-black text-white leading-tight">Dentist-Approved Fun</span>
          <span class="text-[11px] text-slate-400 font-medium leading-snug">2-minute AR tooth timer, chore bounties & dino workouts.</span>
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
      ${renderParentAuthPanel({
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
        copy: {
          googleButtonLabel: 'Continue with Google',
          googleSubtitle: 'Works on mobile browsers and installed home-screen apps',
          signupSubmitLabel: 'Create Account',
          resetPromptText: 'Enter your parent email address and we will send you a password reset link.'
        },
        classes: {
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
        }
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
  const rawAccountIdentity = (parentUser?.email || '').trim() || (parentDisplayName || '').trim() || 'Signed-in account';
  const safeAccountIdentity = escapeHtml(rawAccountIdentity);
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

    <div
      id="choice-account-bar"
      class="bg-surface-container-low/80 border border-surface-container-highest rounded-2xl px-3.5 py-2.5 flex flex-col gap-2 text-left"
    >
      <div class="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5">
        <div class="flex flex-col min-w-0 flex-1">
          <span class="text-[11px] font-bold text-slate-400 leading-tight">Signed in as</span>
          <span data-choice-account-identity="true" class="text-xs font-bold text-white break-all leading-snug">
            ${safeAccountIdentity}
          </span>
        </div>
        <button
          id="choice-signout-btn"
          type="button"
          class="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-500/50 bg-surface-container-high hover:bg-surface-bright hover:border-slate-400/70 text-slate-100 font-headline text-xs font-black active:scale-[0.98] transition-all shrink-0 cursor-pointer ${isChoiceSignOutLoading ? 'opacity-60 pointer-events-none' : ''}"
          ${isChoiceSignOutLoading ? 'disabled aria-busy="true"' : ''}
        >
          ${isChoiceSignOutLoading ? 'Signing out...' : 'Sign out'}
        </button>
      </div>
      ${choiceSignOutError ? `
        <p role="status" data-choice-signout-error="true" class="text-xs font-bold leading-snug text-secondary-fixed">
          ${escapeHtml(choiceSignOutError)}
        </p>
      ` : ''}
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
                ${isCompleted ? renderIcon('check', { className: 'text-[15px]' }) : s.num}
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

function formatSiblingList(names) {
  if (names.length === 0) return '';
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`;
}

function renderSiblingDeferralNotice(childDisplayName) {
  if (!Array.isArray(draftChildren) || draftChildren.length <= 1) return '';
  const remainingNames = draftChildren
    .slice(1)
    .map((child, idx) => (child?.name || '').trim() || `Child ${idx + 2}`);
  const siblingSummary = formatSiblingList(remainingNames);
  return `
    <div
      id="landing-sibling-deferral-notice"
      class="bg-surface-container-low border border-outline-variant/60 rounded-xl px-3.5 py-2.5 flex items-start gap-2.5 text-left"
    >
      ${renderIcon('info', { className: 'text-[18px] text-on-surface-variant shrink-0 mt-0.5' })}
      <p class="text-xs text-on-surface-variant leading-snug">
        Setting up <span class="font-bold text-on-surface">${escapeHtml(childDisplayName)}</span> first. ${escapeHtml(siblingSummary)} will pick their own tier and companion when you switch profiles.
      </p>
    </div>
  `;
}

/**
 * Screen 3: Unified 3-Step Family Setup Flow (Supports 1 to 4 child heroes)
 * Step 1: Family & Hero Basics
 * Step 2: Learning Tier, Reading Level, Focus Habits & Adventure Interests
 * Step 3: Starter Companion & Launch
 */
function renderCreateHouseholdScreen(parentDisplayName) {
  ensureDraftChildrenValid();
  const defaultFamilyName = `The ${parentDisplayName.split(' ')[0] || 'Hero'} Family`;
  const currentFamilyName = familyNameDraft !== null ? familyNameDraft : defaultFamilyName;
  const activeChild = draftChildren[activeChildAvatarIndex] || draftChildren[0];
  const selectedAvatar = activeChild.avatar || KID_AVATARS[0].url;
  const canAddMore = draftChildren.length < MAX_SETUP_CHILDREN;
  const childDisplayName = (draftChildren[0]?.name || '').trim() || 'Your Hero';
  const selectedPet = PETS_DATABASE.find((p) => String(p.id) === String(createSelectedPetId)) || PETS_DATABASE[0];
  const visiblePets = getVisibleStarterPets({
    expanded: createShowAllPets,
    selectedPetId: createSelectedPetId
  });
  const remainingPetsCount = Math.max(0, PETS_DATABASE.length - STARTER_COMPANION_IDS.length);
  const selectedTierObj = HERO_LEARNING_TIERS.find((t) => t.id === createPersonalizationDraft.gameDifficulty) || HERO_LEARNING_TIERS[1];
  const selectedReadingObj = READING_LEVEL_OPTIONS.find((r) => r.id === createPersonalizationDraft.readingLevel) || READING_LEVEL_OPTIONS[1];
  const activeHabitsCount = sanitizeFocusHabits(createPersonalizationDraft.focusHabits).length;
  const siblingNoticeHtml = renderSiblingDeferralNotice(childDisplayName);

  const topBackId = createWizardStep === 1 ? 'auth-back-to-choice-btn' : 'btn-create-step-back-top';

  return `
    <!-- Top Bar -->
    <header class="flex items-center justify-between px-5 sm:px-8 py-3.5 bg-surface-container-low/80 border-b border-outline-variant/60">
      <button type="button" id="${topBackId}" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors text-xs sm:text-sm font-bold min-h-[44px] min-w-[44px] active:scale-95 cursor-pointer">
        ${renderIcon('arrow_back', { className: 'text-[18px]' })}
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
              Add up to ${MAX_SETUP_CHILDREN} kids now. We'll personalize quests and Rex coaching next.
            </p>
          </div>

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

          <!-- Field 2: Child Heroes (1 to 4) -->
          <div class="flex flex-col gap-2 text-left">
            <div class="flex items-center justify-between">
              <label for="input-child-name" class="font-headline text-xs font-black text-on-surface">
                Child Heroes (${draftChildren.length}/${MAX_SETUP_CHILDREN})
              </label>
              ${canAddMore ? `
                <button
                  type="button"
                  id="btn-add-setup-child"
                  class="inline-flex items-center justify-center min-h-[44px] min-w-[44px] text-xs font-headline font-black text-primary hover:text-primary/80 bg-primary-container/15 hover:bg-primary-container/25 border border-primary/40 rounded-full px-3 py-1 transition-all cursor-pointer active:scale-95"
                >
                  + Add Sibling
                </button>
              ` : `
                <span class="text-[10px] font-bold text-on-surface-variant">Max ${MAX_SETUP_CHILDREN} during setup</span>
              `}
            </div>

            <div class="flex flex-col gap-2">
              ${draftChildren.map((child, idx) => {
                const isActiveRow = idx === activeChildAvatarIndex;
                const inputId = idx === 0 ? 'input-child-name' : `input-child-name-${idx}`;
                return `
                  <div data-child-row-index="${idx}" class="${CHILD_ROW_BASE_CLASS} ${
                    isActiveRow
                      ? CHILD_ROW_ACTIVE_CLASS
                      : CHILD_ROW_INACTIVE_CLASS
                  }">
                    <button
                      type="button"
                      data-select-child-index="${idx}"
                      title="Pick avatar for Child ${idx + 1}"
                      class="${CHILD_THUMB_BTN_BASE_CLASS} ${
                        isActiveRow ? CHILD_THUMB_BTN_ACTIVE_CLASS : CHILD_THUMB_BTN_INACTIVE_CLASS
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
                      placeholder="${idx === 0 ? 'e.g. Maya or Leo' : idx === 1 ? 'e.g. Leo' : `Child ${idx + 1} name`}"
                      ${idx === 0 ? 'required' : ''}
                      class="landing-child-name-input flex-1 min-w-0 bg-surface-container-low border border-outline-variant/70 focus:border-primary rounded-xl px-3 py-2.5 text-sm font-bold text-on-surface transition-all min-h-[44px]"
                    />
                    ${draftChildren.length > 1 ? `
                      <button
                        type="button"
                        data-remove-child-index="${idx}"
                        aria-label="Remove child ${idx + 1}"
                        class="landing-remove-child-btn w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-surface-container-high hover:bg-amber-500/20 text-on-surface-variant hover:text-amber-300 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                      >
                        ${renderIcon('close', { className: 'text-base' })}
                      </button>
                    ` : ''}
                  </div>
                `;
              }).join('')}
            </div>
          </div>

          <!-- Field 3: Child Avatar Selection -->
          <div class="flex flex-col gap-2 text-left">
            <span id="landing-avatar-picker-heading" class="font-headline text-xs font-black text-on-surface">
              ${escapeHtml(getAvatarPickerHeadingText())}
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
            ${renderIcon('arrow_forward', { className: 'text-[18px]' })}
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

        ${siblingNoticeHtml}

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
          ${renderIcon('arrow_back', { className: 'text-[18px]' })}
          <span>Back</span>
        </button>
        <button
          type="button"
          id="btn-create-step2-next"
          class="inline-flex items-center gap-2 px-5 sm:px-6 py-2.5 min-h-[44px] rounded-xl bg-primary-container hover:bg-primary text-on-primary-container font-headline text-sm font-black transition-all shadow-[0_0_20px_rgba(16,185,129,0.2)] active:scale-95 cursor-pointer"
        >
          <span>Next: Companion &amp; Launch</span>
          ${renderIcon('arrow_forward', { className: 'text-[18px]' })}
        </button>
      </footer>
    ` : ''}

    ${createWizardStep === 3 ? `
      <!-- Step 3: Starter Companion & Launch -->
      <div id="landing-step3-scroll" class="px-4 sm:px-8 py-3.5 sm:py-4 flex flex-col gap-3 sm:gap-3.5 max-h-[72vh] overflow-y-auto">
        <div class="text-center max-w-xl mx-auto">
          <h2 id="landing-auth-modal-title" class="font-headline text-[22px] sm:text-3xl font-black text-on-surface leading-snug">
            Choose ${escapeHtml(childDisplayName)}'s First Companion
          </h2>
          <p class="text-xs sm:text-sm text-on-surface-variant font-medium mt-1">
            Pick a Stage 1 starter companion. They'll hatch and grow as ${escapeHtml(childDisplayName)} completes daily quests!
          </p>
        </div>

        <!-- Compact Setup Summary Pill -->
        <div class="flex flex-wrap items-center justify-center gap-2 p-2.5 sm:p-3 rounded-2xl bg-surface-container-low border border-outline-variant/60 text-[11px] sm:text-xs font-bold text-on-surface-variant">
          <span class="px-2.5 py-1 rounded-full bg-surface-container-high text-on-surface">${escapeHtml(currentFamilyName)}</span>
          <span class="px-2.5 py-1 rounded-full bg-primary-container/15 text-primary border border-primary/30">${escapeHtml(selectedTierObj.label)}</span>
          <span class="px-2.5 py-1 rounded-full bg-secondary-container/20 text-secondary border border-secondary/35">Reading: ${escapeHtml(selectedReadingObj.label)}</span>
          <span class="px-2.5 py-1 rounded-full bg-tertiary/15 text-tertiary border border-tertiary/35">${activeHabitsCount} focus ${activeHabitsCount === 1 ? 'habit' : 'habits'}</span>
        </div>

        ${siblingNoticeHtml}

        <div id="landing-pets-grid" class="grid grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-3" role="group" aria-label="Choose starter companion">
          ${visiblePets.map((pet) => {
            const isSelected = String(pet.id) === String(createSelectedPetId);
            return `
              <button
                type="button"
                data-landing-pet-id="${escapeHtml(String(pet.id))}"
                aria-pressed="${isSelected ? 'true' : 'false'}"
                class="landing-pet-card relative flex flex-col items-center text-center rounded-2xl p-3 sm:p-3.5 min-h-[124px] transition-all cursor-pointer ${
                  isSelected
                    ? 'border-2 border-primary bg-primary-container/15 shadow-[0_0_16px_rgba(16,185,129,0.18)]'
                    : 'border border-outline-variant/70 bg-surface-container-low hover:border-primary/40'
                }"
              >
                ${isSelected
                  ? `<span class="absolute top-2 right-2 w-5 h-5 rounded-full bg-primary-container text-on-primary-container flex items-center justify-center shrink-0">${renderIcon('check', { className: 'text-[14px]' })}</span>`
                  : ''
                }
                <div class="w-14 h-14 rounded-xl bg-surface-container-lowest border border-outline-variant/60 flex items-center justify-center p-1 mb-2 shrink-0 overflow-hidden">
                  <img src="${escapeHtml(pet.avatar)}" alt="${escapeHtml(pet.name)}" class="w-full h-full object-contain" onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='flex';" />
                  <span class="hidden w-full h-full items-center justify-center text-2xl select-none">${escapeHtml(pet.emoji || '🦖')}</span>
                </div>
                <div class="text-xs sm:text-sm font-bold text-on-surface leading-tight">${escapeHtml(pet.name)}</div>
                <div class="text-[10px] sm:text-[11px] font-medium mt-0.5 leading-tight ${isSelected ? 'text-primary' : 'text-on-surface-variant'}">${escapeHtml(pet.title)}</div>
              </button>
            `;
          }).join('')}
        </div>

        <button
          type="button"
          id="btn-landing-toggle-all-pets"
          aria-expanded="${createShowAllPets ? 'true' : 'false'}"
          class="w-full min-h-[44px] py-2.5 px-4 rounded-xl border border-outline-variant/80 bg-surface-container-low/70 hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
        >
          <span>${createShowAllPets
            ? `Show top ${STARTER_COMPANION_IDS.length} starters`
            : `See all ${PETS_DATABASE.length} companions (${remainingPetsCount} more)`
          }</span>
          ${renderIcon('expand_more', { className: `text-[18px] transition-transform ${createShowAllPets ? 'rotate-180' : ''}` })}
        </button>
      </div>

      ${launchFamilyError ? `
        <div id="launch-family-error" role="alert" class="mx-5 sm:mx-8 mb-3 flex items-start gap-2.5 p-3 rounded-2xl bg-secondary/15 border border-secondary/45 text-secondary-fixed text-xs font-bold text-left">
          ${renderIcon('warning', { className: 'text-base text-secondary shrink-0 mt-0.5' })}
          <span class="leading-snug">${escapeHtml(launchFamilyError)}</span>
        </div>
      ` : ''}

      <footer class="flex items-center justify-between px-5 sm:px-8 py-4 bg-surface-container-low/90 border-t border-outline-variant/60">
        <button
          type="button"
          id="btn-create-step-back"
          ${isLaunchFamilyLoading ? 'disabled' : ''}
          class="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl bg-surface-container-high text-on-surface hover:bg-surface-bright transition-colors text-sm font-bold active:scale-95 cursor-pointer ${isLaunchFamilyLoading ? 'opacity-60 pointer-events-none' : ''}"
        >
          ${renderIcon('arrow_back', { className: 'text-[18px]' })}
          <span>Back</span>
        </button>
        <button
          type="button"
          id="btn-launch-family"
          aria-busy="${isLaunchFamilyLoading ? 'true' : 'false'}"
          ${isLaunchFamilyLoading ? 'disabled' : ''}
          class="inline-flex items-center gap-2 px-5 sm:px-6 py-2.5 min-h-[48px] rounded-xl bg-primary-container hover:bg-primary text-on-primary-container font-headline text-sm sm:text-base font-black transition-all shadow-[0_0_24px_rgba(16,185,129,0.22)] active:scale-95 cursor-pointer ${isLaunchFamilyLoading ? 'opacity-80 pointer-events-none' : ''}"
        >
          ${isLaunchFamilyLoading
            ? `${renderIcon('sync', { className: 'text-[18px] animate-spin' })}<span>Setting up Family HQ...</span>`
            : `<span>Launch with ${escapeHtml(selectedPet?.shortName || selectedPet?.name || 'Companion')}!</span>${renderIcon('rocket_launch', { className: 'text-[18px]' })}`
          }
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

      ${PARENT_INVITES_ENABLED ? `<div class="flex flex-col gap-1.5 text-left">
        <label for="input-join-invite-token" class="font-headline text-xs font-black text-slate-200">
          Parent Invite Token:
        </label>
        <input 
          id="input-join-invite-token" 
          type="text" 
          value="${escapeHtml(joinInviteTokenDraft)}"
          placeholder="Paste 15-min invite token from Parent Portal" 
          autocomplete="off"
          spellcheck="false"
          class="bg-surface-container-high border-2 border-surface-container-highest focus:border-secondary rounded-2xl px-4 py-3 text-center text-sm font-mono font-bold text-white w-full transition-all shadow-inner min-h-[48px]"
        />
        <p class="text-[11px] text-slate-400 font-medium text-center mt-0.5">
          Required for new devices. Generate in Household Cloud Sync on a parent device.
        </p>
      </div>` : ''}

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
  const linkService = store.persistentLinkService || persistentLink;
  const linkSyncState = typeof linkService?.getLinkSyncState === 'function'
    ? linkService.getLinkSyncState()
    : null;
  const hasSignedInParent = Boolean(
    state.household?.parentUser &&
    state.household.parentUser.isAnonymous !== true &&
    state.household.parentUser.uid &&
    !String(state.household.parentUser.uid).startsWith('parent_')
  );
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  const cloudSyncStatus = isHandoffLinkRetrying
    ? 'pending'
    : (linkSyncState?.status === 'pending' || linkSyncState?.status === 'failed' || linkSyncState?.status === 'linked'
        ? linkSyncState.status
        : (hasSignedInParent ? (isOffline ? 'pending' : (linkService?.isLinked?.() ? 'linked' : 'pending')) : 'local'));
  const isManualInstallToggle = !installState.canPrompt || showIosSteps;

  return `
    <!-- Subtle top emerald radial ambient glow -->
    <div aria-hidden="true" class="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-72 h-72 bg-emerald-400/15 rounded-full blur-3xl"></div>

    <!-- One-tap Skip for single-device parents -->
    <div class="flex items-center justify-end relative z-10 -mb-3">
      <button
        id="handoff-skip-btn"
        type="button"
        class="inline-flex items-center justify-center min-h-[44px] min-w-[44px] text-xs font-headline font-bold text-slate-400 hover:text-white px-2.5 py-1 rounded-full hover:bg-slate-800/80 transition-colors cursor-pointer"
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
          aria-expanded="${handoffShowQuickAdd ? 'true' : 'false'}"${handoffShowQuickAdd ? ' aria-controls="handoff-quick-add-form"' : ''}
          class="flex items-center justify-center gap-1 min-h-[44px] min-w-[44px] bg-[#131d2e]/60 hover:bg-[#1b283e] border border-dashed border-slate-600 rounded-full py-1.5 px-3 text-xs font-headline font-semibold text-slate-300 transition-colors cursor-pointer"
        >
          <span>+ Add</span>
        </button>
      ` : ''}
    </section>

    ${handoffShowQuickAdd && canAddMoreChildren ? `
      <form id="handoff-quick-add-form" class="flex items-end gap-2 bg-[#131d2e] border border-slate-700 rounded-2xl p-2 relative z-10">
        ${renderFormField({
          id: 'handoff-quick-add-name',
          label: "Sibling's name",
          wrapperClass: 'flex-1 min-w-0',
          required: true,
          controlHtml: `<input
            id="handoff-quick-add-name"
            type="text"
            placeholder="e.g. Maya"
            required
            class="w-full min-h-[44px] bg-[#090e17] border border-slate-700 focus:border-emerald-400 rounded-xl px-3 py-2 text-xs font-bold text-white"
          />`
        })}
        <button type="submit" class="inline-flex items-center justify-center min-h-[44px] min-w-[44px] bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-headline text-xs font-black px-3.5 py-2 rounded-xl cursor-pointer shrink-0">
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
          class="flex items-center justify-center gap-2 min-h-[44px] min-w-[44px] bg-[#1b283e] hover:bg-slate-700 active:scale-[0.98] text-white text-xs font-headline font-bold py-2.5 px-4 rounded-full border border-slate-600/80 transition-all cursor-pointer"
        >
          ${handoffCopiedFeedback === 'Copied!'
            ? renderIcon('check', { className: 'text-base text-emerald-400' })
            : `<svg class="w-4 h-4 text-emerald-400 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" stroke-linecap="round" stroke-linejoin="round"></path></svg>`
          }
          <span id="handoff-copy-label">${escapeHtml(handoffCopiedFeedback || 'Copy Code')}</span>
        </button>

        <button
          id="handoff-share-code-btn"
          type="button"
          class="flex items-center justify-center gap-2 min-h-[44px] min-w-[44px] bg-[#1b283e] hover:bg-slate-700 active:scale-[0.98] text-white text-xs font-headline font-bold py-2.5 px-4 rounded-full border border-slate-600/80 transition-all cursor-pointer"
        >
          ${renderIcon('share', { className: 'text-base text-emerald-400' })}
          <span id="handoff-share-label">${escapeHtml(handoffShareFeedback || 'Share')}</span>
        </button>
      </div>

      ${cloudSyncStatus !== 'local' ? `
        <div
          id="handoff-cloud-sync-pill"
          role="status"
          data-cloud-link-status="${escapeHtml(cloudSyncStatus)}"
          class="mt-3.5 px-3 py-2 rounded-2xl border flex items-center justify-between gap-2 text-left text-[11px] font-bold ${
            cloudSyncStatus === 'linked'
              ? 'bg-emerald-500/10 border-emerald-400/35 text-emerald-200'
              : cloudSyncStatus === 'failed'
                ? 'bg-secondary/15 border-secondary/45 text-secondary-fixed'
                : 'bg-amber-500/10 border-amber-400/35 text-amber-200'
          }"
        >
          <span class="flex items-center gap-1.5 min-w-0">
            ${cloudSyncStatus === 'linked'
              ? renderIcon('check_circle', { className: 'text-sm text-emerald-300 shrink-0' })
              : cloudSyncStatus === 'failed'
                ? renderIcon('warning', { className: 'text-sm text-secondary shrink-0' })
                : renderIcon('sync', { className: 'text-sm text-amber-300 shrink-0 animate-spin' })
            }
            <span class="leading-snug">
              ${cloudSyncStatus === 'linked'
                ? 'Cloud account linked'
                : cloudSyncStatus === 'failed'
                  ? 'Saved on device · Cloud linking paused'
                  : (isOffline ? 'Saved on device · Will link when online' : 'Saved on device · Linking cloud...')
              }
            </span>
          </span>
          ${cloudSyncStatus !== 'linked' ? `
            <button
              id="handoff-retry-cloud-link-btn"
              type="button"
              ${isHandoffLinkRetrying ? 'disabled' : ''}
              class="inline-flex items-center justify-center min-h-[44px] min-w-[44px] shrink-0 px-2.5 py-1 rounded-lg border border-current/40 hover:bg-white/10 active:scale-95 text-[11px] font-headline font-black transition-all cursor-pointer ${isHandoffLinkRetrying ? 'opacity-60 pointer-events-none' : ''}"
            >
              ${isHandoffLinkRetrying ? 'Retrying...' : 'Retry'}
            </button>
          ` : ''}
        </div>
      ` : ''}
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
            type="button"${isManualInstallToggle ? `
            aria-expanded="${showIosSteps ? 'true' : 'false'}"` : ''}${showIosSteps ? `
            aria-controls="handoff-ios-install-steps"` : ''}
            class="inline-flex items-center justify-center min-h-[44px] min-w-[44px] shrink-0 bg-amber-400 hover:bg-amber-300 active:scale-[0.97] text-slate-950 font-headline text-xs font-black py-2 px-3.5 rounded-xl transition-all cursor-pointer"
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
  if (!text) return false;
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (err) {
      ignoreExpectedError('clipboard writeText failed; sync code remains visible for manual copy', err);
    }
  }
  return false;
}

/**
 * Handles Escape key in LandingAuthModal: steps back from create/join sub-steps,
 * while keeping mandatory auth/choice gates open.
 */
export function handleLandingAuthEscape() {
  const state = store.getState();
  const step = getEffectiveOnboardingStep(state);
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
  const state = store.getState();
  const currentStep = getEffectiveOnboardingStep(state);
  const isRevoked = getIsDeviceRevoked(state);
  if (currentStep !== lastTrackedOnboardingStep) {
    trackEvent('onboarding_step_viewed', {
      step: currentStep,
      ...(lastTrackedOnboardingStep ? { previous_step: lastTrackedOnboardingStep } : {}),
      is_revoked: isRevoked
    });
    lastTrackedOnboardingStep = currentStep;
  }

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
      trackEvent('onboarding_resume_clicked', {
        step: 'auth',
        method: 'resume_local',
        outcome: 'success'
      });
      lastTrackedOnboardingStep = null;
      resetOnboardingDrafts();
      const state = store.getState();
      state.isPreviewMode = false;
      state.previewSignUpPrompt = null;
      state.isAuthenticated = true;
      state.isHouseholdConfigured = true;
      state.pendingHouseholdHandoff = false;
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
      trackEvent('onboarding_setup_choice_selected', {
        step: 'auth',
        method: 'sync_code_direct'
      });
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
      trackEvent('auth_google_signin_started', {
        step: 'auth',
        method: 'google'
      });
    },
    onGoogleSignInError: (err) => {
      trackEvent('auth_google_signin_error', {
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

  // 4. Choice Buttons (Create vs Join), Account Sign-Out & Email Verification Controls
  const choiceSignOutBtn = document.getElementById('choice-signout-btn');
  if (choiceSignOutBtn) {
    choiceSignOutBtn.addEventListener('click', async () => {
      if (isChoiceSignOutLoading) return;
      Sound.click();
      isChoiceSignOutLoading = true;
      choiceSignOutError = '';
      store.notify();
      try {
        await firebaseAuth.signOut();
      } catch (err) {
        choiceSignOutError = err?.message || 'Could not sign out right now. Please try again.';
      } finally {
        isChoiceSignOutLoading = false;
        store.notify();
      }
    });
  }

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
        if (res?.stale) {
          return;
        }
        if (res?.verified) {
          if (res.householdJoined) {
            Sound.fanfare();
            verificationFeedbackMessage = '';
          } else if (res.recoveryRequired) {
            verificationFeedbackMessage = '';
          } else {
            Sound.fanfare();
            verificationFeedbackTone = 'success';
            verificationFeedbackMessage = 'Email verified! No pending household invite was found. You can create a new household or join with a family code.';
          }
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
      trackEvent('onboarding_setup_choice_selected', {
        step: 'choice',
        method: 'create_household'
      });
      resetOnboardingDrafts();
      store.setHouseholdSetupStep('create');
    });
  }

  const choiceJoinBtn = document.getElementById('choice-join-existing-btn');
  if (choiceJoinBtn) {
    choiceJoinBtn.addEventListener('click', () => {
      Sound.click();
      trackEvent('onboarding_setup_choice_selected', {
        step: 'choice',
        method: 'join_household'
      });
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
      const targetStep = (parentUser && !parentUser.isAnonymous && parentUser.uid) ? 'choice' : 'auth';
      trackEvent('onboarding_back_clicked', {
        step: targetStep,
        previous_step: currentStep
      });
      store.setHouseholdSetupStep(targetStep);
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
        if (idx === activeChildAvatarIndex) {
          syncAvatarPickerHeadingUi();
        }
      }
    });
    input.addEventListener('focus', () => {
      ensureDraftChildrenValid();
      if (!Number.isInteger(idx) || !draftChildren[idx]) return;
      if (activeChildAvatarIndex !== idx) {
        activeChildAvatarIndex = idx;
        syncActiveChildAvatarUi();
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
      syncAvatarButtonsUi(avatarUrl, avatarButtons);
      const activeThumb = document.querySelector?.(`[data-select-child-index="${activeChildAvatarIndex}"] img`);
      if (activeThumb && avatarUrl) {
        activeThumb.src = avatarUrl;
      }
    });
  });

  // 8. Unified 3-Step Create Household Flow Listeners (1 to 4 children -> transitions to `handoff`)
  const newHouseholdForm = document.getElementById('new-household-form');
  if (newHouseholdForm) {
    newHouseholdForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (newHouseholdForm.dataset?.submitting === '1') return;
      ensureDraftChildrenValid();
      const famInput = document.getElementById('input-family-name');
      if (famInput) familyNameDraft = famInput.value;

      const domChildInputs = Array.from(document.querySelectorAll('.landing-child-name-input'));
      const firstChildInput = document.getElementById('input-child-name');
      if (firstChildInput && !domChildInputs.includes(firstChildInput)) {
        domChildInputs.unshift(firstChildInput);
      }
      domChildInputs.forEach((input, idx) => {
        if (draftChildren[idx]) {
          draftChildren[idx].name = input.value;
        }
      });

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

  const toggleAllPetsBtn = document.getElementById('btn-landing-toggle-all-pets');
  if (toggleAllPetsBtn) {
    toggleAllPetsBtn.addEventListener('click', () => {
      createShowAllPets = !createShowAllPets;
      Sound.click();
      store.notify();
    });
  }

  const launchFamilyBtn = document.getElementById('btn-launch-family');
  if (launchFamilyBtn) {
    launchFamilyBtn.addEventListener('click', async () => {
      if (isLaunchFamilyLoading || launchFamilyBtn.dataset?.submitting === '1') return;
      ensureDraftChildrenValid();
      const state = store.getState();
      const parentUser = state.household?.parentUser && !state.household.parentUser.isAnonymous
        ? state.household.parentUser
        : null;
      const defaultFamilyName = `The ${(parentUser?.displayName || 'Parent').split(' ')[0] || 'Hero'} Family`;
      const familyName = (familyNameDraft !== null ? familyNameDraft : defaultFamilyName).trim() || 'The Hero Family';

      const childrenPayload = draftChildren
        .map((child, idx) => ({
          name: (child.name || '').trim(),
          avatar: child.avatar || KID_AVATARS[idx % KID_AVATARS.length].url
        }))
        .filter((child) => child.name.length > 0)
        .slice(0, MAX_SETUP_CHILDREN);

      if (childrenPayload.length === 0) {
        childrenPayload.push({
          name: 'Little Hero',
          avatar: draftChildren[0]?.avatar || KID_AVATARS[0].url
        });
      }

      trackEvent('onboarding_create_submitted', {
        step: 'create',
        method: 'create_household'
      });

      const payload = {
        familyName,
        childName: childrenPayload[0].name,
        avatar: childrenPayload[0].avatar,
        children: childrenPayload,
        gameDifficulty: createPersonalizationDraft.gameDifficulty,
        readingLevel: sanitizeReadingLevel(
          createPersonalizationDraft.readingLevel,
          mapDifficultyToReadingLevel(createPersonalizationDraft.gameDifficulty)
        ),
        focusHabits: sanitizeFocusHabits(createPersonalizationDraft.focusHabits),
        interests: sanitizeInterests(createPersonalizationDraft.interests),
        petId: String(createSelectedPetId || PETS_DATABASE[0]?.id || '1'),
        hasCompletedOnboarding: true
      };

      isLaunchFamilyLoading = true;
      launchFamilyError = '';
      if (launchFamilyBtn.dataset) launchFamilyBtn.dataset.submitting = '1';
      launchFamilyBtn.disabled = true;
      launchFamilyBtn.setAttribute?.('aria-busy', 'true');
      store.notify();
      try {
        handoffCopiedFeedback = '';
        handoffShareFeedback = '';
        if (handoffCopiedTimer) {
          clearTimeout(handoffCopiedTimer);
          handoffCopiedTimer = null;
        }
        if (handoffShareTimer) {
          clearTimeout(handoffShareTimer);
          handoffShareTimer = null;
        }
        handoffShowManualInstall = false;
        handoffInstallMessage = '';
        handoffShowQuickAdd = false;

        await store.initNewHousehold(payload);
        lastTrackedOnboardingStep = null;
        resetCreateHouseholdDraft();
        Sound.fanfare();
        const namesLabel = childrenPayload.map((c) => c.name).join(' and ');
        speakRex(`*Happy roar!* Welcome to Little Hero Adventures, ${namesLabel}! Your Family HQ is ready!`);
      } catch (err) {
        console.warn('Could not launch family household:', err);
        launchFamilyError = err?.message || 'Could not finish setting up your household right now. Please try again.';
        Sound.hit();
        isLaunchFamilyLoading = false;
        if (launchFamilyBtn.dataset) delete launchFamilyBtn.dataset.submitting;
        launchFamilyBtn.disabled = false;
        launchFamilyBtn.setAttribute?.('aria-busy', 'false');
        store.notify();
      } finally {
        isLaunchFamilyLoading = false;
        if (launchFamilyBtn.dataset) delete launchFamilyBtn.dataset.submitting;
        launchFamilyBtn.disabled = false;
        launchFamilyBtn.setAttribute?.('aria-busy', 'false');
      }
    });
  }

  // Shared join submission handler (used by form submit and Retry button)
  const submitJoinCode = async () => {
    if (isJoinLoading) return;
    const codeInput = document.getElementById('input-join-code');
    const inviteInput = document.getElementById('input-join-invite-token');
    const rawCode = codeInput ? codeInput.value : joinCodeDraft;
    const syncCode = (rawCode || '').trim().replace(/\s+/g, '').toUpperCase();
    const inviteToken = (inviteInput ? inviteInput.value : joinInviteTokenDraft || '').trim();
    joinCodeDraft = syncCode;
    joinInviteTokenDraft = inviteToken;

    if (!syncCode || syncCode.length < 4) {
      joinErrorMessage = 'Please enter a valid household sync code (e.g. HERO-8K4M9P2X or HERO-1234).';
      store.notify();
      return;
    }

    trackEvent('onboarding_join_submitted', {
      step: 'join',
      method: 'sync_code'
    });

    Sound.click();
    const attemptToken = ++joinAttemptToken;
    isJoinLoading = true;
    joinErrorMessage = '';
    const joinBtn = document.getElementById('btn-join-family');
    if (joinBtn) joinBtn.disabled = true;
    store.notify();

    try {
      const result = await store.joinExistingHousehold(syncCode, inviteToken);
      if (attemptToken !== joinAttemptToken) return;
      if (result?.success) {
        lastTrackedOnboardingStep = null;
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
      if (attemptToken !== joinAttemptToken) return;
      console.warn('Join household error:', err);
      isJoinLoading = false;
      joinErrorMessage = err?.message || 'Could not connect right now. Check your internet connection and tap Retry.';
      Sound.hit();
      store.notify();
    }
  };

  const joinInviteInput = document.getElementById('input-join-invite-token');
  if (joinInviteInput) {
    joinInviteInput.addEventListener('input', (e) => {
      joinInviteTokenDraft = e.target?.value || '';
    });
  }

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
        avatar: KID_AVATARS[heroes.length % KID_AVATARS.length].url,
        hasCompletedOnboarding: false,
        onboardingTierConfigured: false,
        switchToHero: false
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
      const copied = await copyTextToClipboard(code);
      if (copied) {
        handoffCopiedFeedback = 'Copied!';
        announceStatus('Family sync code copied.', { politeness: 'polite' });
      } else {
        handoffCopiedFeedback = 'Copy Failed';
        announceStatus('Could not copy sync code. Select the code to copy it manually.', { politeness: 'assertive' });
      }
      store.notify();
      if (handoffCopiedTimer) clearTimeout(handoffCopiedTimer);
      handoffCopiedTimer = setTimeout(() => {
        handoffCopiedTimer = null;
        if (handoffCopiedFeedback) {
          handoffCopiedFeedback = '';
          if (store.getState().pendingHouseholdHandoff === true || store.getState().householdSetupStep === 'handoff') {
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
          announceStatus('Family sync invite shared.', { politeness: 'polite' });
          store.notify();
          if (handoffShareTimer) clearTimeout(handoffShareTimer);
          handoffShareTimer = setTimeout(() => {
            handoffShareTimer = null;
            handoffShareFeedback = '';
            if (store.getState().pendingHouseholdHandoff === true || store.getState().householdSetupStep === 'handoff') store.notify();
          }, 2000);
          return;
        } catch (err) {
          if (err?.name === 'AbortError') return;
        }
      }

      const copied = await copyTextToClipboard(`${shareText}${shareUrl ? ` ${shareUrl}` : ''}`);
      if (copied) {
        handoffShareFeedback = 'Invite Copied!';
        announceStatus('Family sync invite copied.', { politeness: 'polite' });
      } else {
        handoffShareFeedback = 'Copy Failed';
        announceStatus('Could not copy family sync invite. Select the code to copy it manually.', { politeness: 'assertive' });
      }
      store.notify();
      if (handoffShareTimer) clearTimeout(handoffShareTimer);
      handoffShareTimer = setTimeout(() => {
        handoffShareTimer = null;
        handoffShareFeedback = '';
        if (store.getState().pendingHouseholdHandoff === true || store.getState().householdSetupStep === 'handoff') store.notify();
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
          announceStatus(handoffInstallMessage, { politeness: 'polite' });
        } else {
          handoffShowManualInstall = true;
          announceStatus('Manual Add to Home Screen steps shown.', { politeness: 'polite' });
        }
        store.notify();
        return;
      }
      handoffShowManualInstall = !handoffShowManualInstall;
      if (handoffShowManualInstall) {
        announceStatus('Manual Add to Home Screen steps shown.', { politeness: 'polite' });
      }
      store.notify();
    });
  }

  const retryCloudLinkBtn = document.getElementById('handoff-retry-cloud-link-btn');
  if (retryCloudLinkBtn) {
    retryCloudLinkBtn.addEventListener('click', async () => {
      if (isHandoffLinkRetrying) return;
      const linkService = store.persistentLinkService || persistentLink;
      if (!linkService || typeof linkService.retryPendingCloudLink !== 'function') return;
      Sound.click();
      isHandoffLinkRetrying = true;
      store.notify();
      try {
        await linkService.retryPendingCloudLink({ force: true });
      } catch (err) {
        console.warn('Could not retry cloud link from handoff screen:', err);
      } finally {
        isHandoffLinkRetrying = false;
        store.notify();
      }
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
