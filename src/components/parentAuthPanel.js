import { store } from '../state/store.js';
import { Sound } from '../audio/soundFacade.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { renderTabList, renderTabPanel, bindTabList } from '../utils/ariaControls.js';
import { renderFormField, setFieldError } from '../utils/formFieldHelpers.js';
import { ignoreExpectedError } from '../services/telemetryService.js';

let cachedFirebaseAuth = null;
let firebaseAuthLoadPromise = null;

export function getLoadedFirebaseAuthSync() {
  if (cachedFirebaseAuth) return cachedFirebaseAuth;
  // Vite statically defines import.meta.env in browser builds, so this
  // Node-only fallback is dead-code eliminated during `vite build`.
  if (typeof import.meta.env !== 'undefined') return null;
  if (!globalThis.process?.versions?.node) return null;
  if (typeof import.meta?.url !== 'string' || !import.meta.url.startsWith('file:')) return null;
  try {
    const modBuiltin = globalThis.process.getBuiltinModule?.('module');
    if (!modBuiltin?.createRequire) return null;
    const req = modBuiltin.createRequire(import.meta.url);
    const loaded = req('../services/firebaseAuthService.js');
    if (loaded?.firebaseAuth) {
      cachedFirebaseAuth = loaded.firebaseAuth;
      return cachedFirebaseAuth;
    }
  } catch (err) {
    ignoreExpectedError('Node createRequire unavailable for firebaseAuthService', err);
  }
  return null;
}

/**
 * Loads firebaseAuthService on demand so the sign-in modal stays decoupled from
 * firebase-auth and firebase-firestore until a parent initiates authentication.
 */
export async function loadFirebaseAuth() {
  const existing = getLoadedFirebaseAuthSync();
  if (existing) return existing;
  if (!firebaseAuthLoadPromise) {
    firebaseAuthLoadPromise = import('../services/firebaseAuthService.js')
      .then((mod) => {
        if (!mod?.firebaseAuth) {
          throw new Error('Could not load sign-in service. Please check your internet connection and try again.');
        }
        cachedFirebaseAuth = mod.firebaseAuth;
        return cachedFirebaseAuth;
      })
      .catch((err) => {
        firebaseAuthLoadPromise = null;
        const loadErr = new Error('Could not connect to sign-in right now. Check your internet connection and try again.');
        loadErr.cause = err;
        throw loadErr;
      });
  }
  return firebaseAuthLoadPromise;
}

const DEFAULT_RESET_PROMPT_TEXT = 'Enter your parent email address and we will send you a password reset link.';

/**
 * Renders the shared Google | Email segmented parent authentication panel.
 * Preserves modal-specific DOM IDs, data attributes, ARIA labels, copy, and
 * Tailwind variant classes passed via config.
 */
export function renderParentAuthPanel({
  activeTab = 'google',
  emailMode = 'signin',
  draftEmail = '',
  isLoading = false,
  hasAuthError = false,
  ids,
  tabDataAttr,
  eyeOpenAttr,
  eyeClosedAttr,
  ariaLabel,
  copy = {},
  classes = {}
}) {
  const {
    tablistId,
    googleTabId,
    emailTabId,
    googlePanelId,
    emailPanelId,
    googleBtnId = 'auth-google-signin-btn',
    emailFormId,
    emailInputId,
    passwordInputId,
    togglePasswordBtnId,
    submitBtnId,
    modeSignUpBtnId,
    modeResetBtnId,
    modeSignInBtnId,
    errorBannerId
  } = ids;

  const {
    googleButtonLabel = 'Continue with Google',
    googleSubtitle = '',
    signupSubmitLabel = 'Create Account',
    resetPromptText = DEFAULT_RESET_PROMPT_TEXT
  } = copy;

  const {
    tablistClass = '',
    tabClass = '',
    activeTabClass = '',
    inactiveTabClass = '',
    tabPanelClass = '',
    googleBtnClass = '',
    googleIconClass = 'w-4 h-4',
    formClass = 'flex flex-col gap-2.5',
    resetPromptClass = 'text-xs text-slate-300 font-semibold text-left px-1',
    emailInputClass = '',
    passwordInputClass = '',
    togglePasswordBtnClass = '',
    submitBtnClass = '',
    modeRowClass = '',
    modeBtnClass = ''
  } = classes;

  const emailSubmitLabel = isLoading
    ? (emailMode === 'signup' ? 'Creating Account...' : emailMode === 'reset' ? 'Sending Reset Link...' : 'Signing In...')
    : (emailMode === 'signup' ? signupSubmitLabel : emailMode === 'reset' ? 'Send Reset Link' : 'Sign In with Email');

  const activePanelId = activeTab === 'google' ? googlePanelId : emailPanelId;
  const activeTabId = activeTab === 'google' ? googleTabId : emailTabId;
  const inputBorderClass = hasAuthError
    ? 'border-error'
    : 'border-surface-container-highest focus:border-primary';

  const googleButtonHtml = `
    <button
      id="${escapeHtml(googleBtnId)}"
      type="button"
      class="${googleBtnClass} ${isLoading ? 'opacity-60 pointer-events-none' : ''}"
      ${isLoading ? 'disabled' : ''}
    >
      <svg class="${googleIconClass}" viewBox="0 0 24 24" aria-hidden="true">
        <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
        <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
        <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
        <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
      </svg>
      <span>${isLoading ? 'Connecting to Google...' : escapeHtml(googleButtonLabel)}</span>
    </button>
  `;

  const googlePanelContent = googleSubtitle
    ? `
      <div class="flex flex-col gap-2">
        ${googleButtonHtml}
        <p class="text-[11px] text-slate-400 text-center font-medium">
          ${escapeHtml(googleSubtitle)}
        </p>
      </div>
    `
    : googleButtonHtml;

  const emailPanelContent = `
    <form id="${escapeHtml(emailFormId)}" class="${formClass}" novalidate>
      ${emailMode === 'reset' ? `
        <p class="${resetPromptClass}">
          ${escapeHtml(resetPromptText)}
        </p>
      ` : ''}
      ${renderFormField({
        id: emailInputId,
        label: 'Parent email address',
        invalid: Boolean(hasAuthError),
        errorId: errorBannerId,
        required: true,
        controlHtml: `<input
          id="${escapeHtml(emailInputId)}"
          type="email"
          autocomplete="email"
          value="${escapeHtml(draftEmail)}"
          placeholder="parent@example.com"
          required
          class="${emailInputClass} ${inputBorderClass}"
        />`
      })}

      ${emailMode !== 'reset' ? `
        ${renderFormField({
          id: passwordInputId,
          label: 'Password',
          hint: emailMode === 'signup' ? 'Use 8+ characters' : '',
          hintId: `${passwordInputId}-hint`,
          invalid: Boolean(hasAuthError),
          errorId: errorBannerId,
          required: true,
          controlHtml: `<div class="relative">
            <input
              id="${escapeHtml(passwordInputId)}"
              type="password"
              autocomplete="${emailMode === 'signup' ? 'new-password' : 'current-password'}"
              placeholder="${emailMode === 'signup' ? 'Create a password' : 'Enter password'}"
              required
              class="${passwordInputClass} ${inputBorderClass}"
            />
            <button
              id="${escapeHtml(togglePasswordBtnId)}"
              type="button"
              aria-label="Show password"
              class="${togglePasswordBtnClass}"
            >
              <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true" ${eyeOpenAttr}="true">
                <path d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" stroke-linecap="round" stroke-linejoin="round"></path>
                <path d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" stroke-linecap="round" stroke-linejoin="round"></path>
              </svg>
              <svg class="w-4 h-4 hidden" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true" ${eyeClosedAttr}="true">
                <path d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M3 3l18 18" stroke-linecap="round" stroke-linejoin="round"></path>
              </svg>
            </button>
          </div>`
        })}
      ` : ''}

      <button
        id="${escapeHtml(submitBtnId)}"
        type="submit"
        class="${submitBtnClass} ${isLoading ? 'opacity-60 pointer-events-none' : ''}"
        ${isLoading ? 'disabled' : ''}
      >
        ${escapeHtml(emailSubmitLabel)}
      </button>

      <div class="${modeRowClass}">
        ${emailMode === 'signin' ? `
          <button id="${escapeHtml(modeSignUpBtnId)}" type="button" class="${modeBtnClass}">
            Create account
          </button>
          <button id="${escapeHtml(modeResetBtnId)}" type="button" class="${modeBtnClass}">
            Forgot password?
          </button>
        ` : `
          <button id="${escapeHtml(modeSignInBtnId)}" type="button" class="${modeBtnClass}">
            ${emailMode === 'signup' ? 'Already have an account? Sign in' : 'Back to Sign In'}
          </button>
        `}
      </div>
    </form>
  `;

  return `
    ${renderTabList({
      id: tablistId,
      ariaLabel,
      className: tablistClass,
      items: [
        {
          id: googleTabId,
          controls: googlePanelId,
          selected: activeTab === 'google',
          dataAttrs: { [tabDataAttr]: 'google' },
          className: `${tabClass} ${activeTab === 'google' ? activeTabClass : inactiveTabClass}`,
          content: 'Google'
        },
        {
          id: emailTabId,
          controls: emailPanelId,
          selected: activeTab === 'email',
          dataAttrs: { [tabDataAttr]: 'email' },
          className: `${tabClass} ${activeTab === 'email' ? activeTabClass : inactiveTabClass}`,
          content: 'Email'
        }
      ]
    })}

    ${renderTabPanel({
      id: activePanelId,
      labelledBy: activeTabId,
      ...(tabPanelClass ? { className: tabPanelClass } : {}),
      content: activeTab === 'google' ? googlePanelContent : emailPanelContent
    })}
  `;
}

/**
 * Attaches shared event listeners for the Google | Email parent auth panel.
 * Preserves the exact side-effect order of Sound.click(), loading/error state
 * transitions, store.clearAuthError(), store.notify(), and firebaseAuth calls.
 *
 * Returns `{ runGoogleSignIn }` so callers can wire secondary retry buttons.
 */
export function attachParentAuthPanelListeners({
  ids,
  tabDataAttr,
  eyeOpenAttr,
  eyeClosedAttr,
  getActiveTab,
  setActiveTab,
  getEmailMode,
  setEmailMode,
  setDraftEmail,
  getIsLoading,
  setIsLoading,
  getAuthError,
  setAuthError,
  clearAuthError,
  setAuthSuccess,
  clearFeedback,
  emailErrorLogLabel = 'Email auth error:',
  googleErrorLogLabel = 'Sign-in error:',
  onGoogleSignInStart,
  onGoogleSignInError
}) {
  const {
    tablistId,
    googleBtnId = 'auth-google-signin-btn',
    emailFormId,
    emailInputId,
    passwordInputId,
    togglePasswordBtnId,
    modeSignUpBtnId,
    modeResetBtnId,
    modeSignInBtnId,
    errorBannerId
  } = ids;

  bindTabList(tablistId, {
    onSelect: (tabEl) => {
      const nextTab = tabEl.getAttribute(tabDataAttr);
      if (!nextTab || getActiveTab() === nextTab) return;
      Sound.click();
      setActiveTab(nextTab);
      clearFeedback();
      store.clearAuthError();
      store.notify();
    }
  });

  const bindModeButton = (buttonId, nextMode) => {
    const btn = document.getElementById(buttonId);
    if (!btn) return;
    btn.addEventListener('click', () => {
      Sound.click();
      const emailInput = document.getElementById(emailInputId);
      if (emailInput) setDraftEmail(emailInput.value.trim());
      setEmailMode(nextMode);
      clearFeedback();
      store.clearAuthError();
      store.notify();
    });
  };

  bindModeButton(modeSignUpBtnId, 'signup');
  bindModeButton(modeResetBtnId, 'reset');
  bindModeButton(modeSignInBtnId, 'signin');

  const togglePasswordBtn = document.getElementById(togglePasswordBtnId);
  if (togglePasswordBtn) {
    togglePasswordBtn.addEventListener('click', () => {
      const passwordInput = document.getElementById(passwordInputId);
      if (!passwordInput) return;
      const isHidden = passwordInput.type === 'password';
      passwordInput.type = isHidden ? 'text' : 'password';
      togglePasswordBtn.setAttribute('aria-label', isHidden ? 'Hide password' : 'Show password');
      const eyeOpen = togglePasswordBtn.querySelector(`[${eyeOpenAttr}]`);
      const eyeClosed = togglePasswordBtn.querySelector(`[${eyeClosedAttr}]`);
      if (eyeOpen) eyeOpen.classList.toggle('hidden', isHidden);
      if (eyeClosed) eyeClosed.classList.toggle('hidden', !isHidden);
    });
  }

  const emailInputEl = document.getElementById(emailInputId);
  const passwordInputEl = document.getElementById(passwordInputId);
  const clearAuthFieldError = () => {
    if (
      getAuthError() ||
      store.getAuthError() ||
      emailInputEl?.getAttribute?.('aria-invalid') === 'true' ||
      passwordInputEl?.getAttribute?.('aria-invalid') === 'true'
    ) {
      clearAuthError();
      store.clearAuthError();
      const bannerEl = document.getElementById(errorBannerId);
      setFieldError(emailInputEl, bannerEl, '');
      setFieldError(passwordInputEl, bannerEl, '');
    }
  };
  emailInputEl?.addEventListener('input', clearAuthFieldError);
  passwordInputEl?.addEventListener('input', clearAuthFieldError);

  const emailForm = document.getElementById(emailFormId);
  if (emailForm) {
    emailForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (getIsLoading()) return;

      const emailInput = document.getElementById(emailInputId);
      const passwordInput = document.getElementById(passwordInputId);
      const email = emailInput?.value?.trim() || '';
      const password = passwordInput?.value || '';
      setDraftEmail(email);

      Sound.click();
      setIsLoading(true);
      clearFeedback();
      store.clearAuthError();
      store.notify();

      try {
        const bootstrapPending = store.ensureCloudServicesBootstrapped?.();
        if (bootstrapPending) await bootstrapPending;
        const firebaseAuth = getLoadedFirebaseAuthSync() || await loadFirebaseAuth();
        const mode = getEmailMode();
        if (mode === 'reset') {
          await firebaseAuth.sendPasswordReset(email);
          setAuthSuccess(
            `Password reset email sent to ${email}. Check your inbox and spam folder, then sign in with your new password.`
          );
          setEmailMode('signin');
        } else if (mode === 'signup') {
          await firebaseAuth.signUpWithEmail(email, password);
        } else {
          await firebaseAuth.signInWithEmail(email, password);
        }
      } catch (err) {
        console.warn(emailErrorLogLabel, err);
        setAuthError(
          err?.message || 'Could not complete email sign-in. Please try again.',
          String(err?.code || '').toLowerCase()
        );
      } finally {
        setIsLoading(false);
        store.notify();
      }
    });
  }

  const runGoogleSignIn = async () => {
    if (getIsLoading()) return;
    Sound.click();
    onGoogleSignInStart?.();
    setIsLoading(true);
    clearFeedback();
    store.clearAuthError();
    store.notify();

    try {
      const bootstrapPending = store.ensureCloudServicesBootstrapped?.();
      if (bootstrapPending) await bootstrapPending;
      const firebaseAuth = getLoadedFirebaseAuthSync() || await loadFirebaseAuth();
      await firebaseAuth.signInWithGoogle();
    } catch (err) {
      console.warn(googleErrorLogLabel, err);
      onGoogleSignInError?.(err);
      setAuthError(err?.message || 'Google sign-in could not be completed. Please try again.');
    } finally {
      setIsLoading(false);
      store.notify();
    }
  };

  const googleBtn = document.getElementById(googleBtnId);
  if (googleBtn || (emailFormId && document.getElementById(emailFormId))) {
    // Load sign-in services while the panel is on screen: a download between the tap
    // and signInWithPopup would let the browser block the popup.
    Promise.all([store.ensureCloudServicesBootstrapped?.(), loadFirebaseAuth()]).catch((err) => {
      ignoreExpectedError('Cloud services preload failed; the sign-in tap retries', err);
    });
  }
  if (googleBtn) {
    googleBtn.addEventListener('click', runGoogleSignIn);
  }

  return { runGoogleSignIn };
}
