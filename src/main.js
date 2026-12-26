import './styles/index.css';
import { store } from './state/store.js';
import { captureFieldDrafts, restoreFieldDrafts } from './utils/fieldDrafts.js';
import { initTactileSoundEngine } from './audio/soundFacade.js';
import { bootstrapCloudServices, shouldAutoBootstrapCloudServices } from './services/cloudBootstrap.js';

// Layout Components (always-visible shell only; modals & widgets load lazily via modalRegistry)
import { renderAppShell, attachAppShellListeners, announceRouteChange, focusMainHeading, ensureRouteAnnouncer } from './components/AppShell.js';
import { observeStickyTopChrome, disconnectStickyTopOffsetObserver } from './utils/stickyChromeOffset.js';
import { mountAppShell, getAppShellSlots, setMainSlotContent } from './components/AppShell.js';
import {
  renderTopHeader,
  attachTopHeaderListeners,
  renderParentTopHeader,
  attachParentTopHeaderListeners,
  closeSyncStatusPopover,
  isSyncStatusPopoverOpen
} from './components/TopHeader.js';
import {
  renderUpdateReadyPrompt,
  attachUpdateReadyPromptListeners
} from './components/UpdateReadyPrompt.js';
import {
  subscribePwaUpdate,
  getPwaUpdateState,
  tryApplyPendingUpdateAtSafeBoundary
} from './pwa/pwaUpdateState.js';
import { hasDirtyParentPortalForms } from './utils/parentPortalDirtyState.js';
import {
  renderBottomNav,
  attachBottomNavListeners,
  renderPreviewBottomNav,
  attachPreviewBottomNavListeners
} from './components/BottomNav.js';
import { isPreviewableView, isGuestPreviewSession } from './components/previewableViews.js';
import {
  loadedModal,
  requestModal,
  retryModal,
  dismissModalFallback,
  noteModalNotNeeded,
  getActiveModalFallback,
  modalLoadFailed,
  initLazyModalEventBridges,
  attachLiveRexShellListener
} from './components/modalRegistry.js';
import { isOnboardingWizardAllowedView } from './components/onboardingWizardViews.js';
import {
  renderWelcomeAuthShell,
  attachWelcomeAuthShellListeners,
  getEffectiveOnboardingStep,
  handleWelcomeAuthEscape
} from './components/welcomeAuthShell.js';
import { stopRex } from './services/voiceFacade.js';
import { isOAuthRedirectPending, clearOAuthRedirectPending } from './utils/oauthRedirectPending.js';
import { ensureModelViewerIfUsed } from './utils/modelViewerLoader.js';
import { ensureAndikaIfUsed, ensureAtkinsonHyperlegible } from './utils/readingFontLoader.js';

// Views
import {
  renderDashboardView,
  attachDashboardListeners,
  ensureDashboardPetGearCatalog
} from './views/DashboardView.js';
// Every other screen loads on first use (see views/viewRegistry.js).
import { loadedView, loadView, viewLoadFailed, renderViewLoading, getViewTitle, abandonViewSession, hasViewLifecycle } from './views/viewRegistry.js';
import { FRIDGE_VIEW_NAMES } from './views/fridgeViewNames.js';
import { resolveRouteFromLocation, resolveCanonicalView, formatDocumentTitle, shouldHideBottomNav } from './routing/routeManifest.js';
import { isFridgeMode } from './services/fridgeModeService.js';
import { startFamilyCalendarSync } from './services/familyCalendarService.js';
import {
  deferAnalyticsUntilPostPaint,
  enableAndLoadAnalytics,
  trackViewPageViewLazy,
  syncOnboardingRouteLazy
} from './services/analyticsLazy.js';
import { reportError, flushQueuedErrors, ignoreExpectedError } from './services/telemetryService.js';
import { markPerformance, measurePerformance, queueRumMetric, queueRumEvent } from './utils/rumQueue.js';
import { destroyActiveCanvas } from './utils/activeViewCanvasRegistry.js';
import { resolveHouseholdReadiness, isActiveOnboardingStep, isExistingActiveHousehold } from './utils/householdHeuristics.js';
import {
  modalDialogAttrs,
  initModalDialogA11y,
  captureFocusBeforeRender,
  syncModalDialogA11y,
  registerModalDismissHandler,
  setFallbackEscapeHandler
} from './utils/modalDialogA11y.js';
import { announceStatus, cancelPendingAnnouncement } from './utils/liveAnnouncer.js';
import { escapeHtml } from './utils/escapeHtml.js';
import { prefersReducedMotion, applyCalmMotionClass, watchOsReducedMotion, subscribeCalmMotion } from './utils/reducedMotion.js';
import { syncModelViewerMotion } from './utils/modelViewerMotion.js';

const app = document.getElementById('app');

let lastCanonicalView = null;
let isHandlingPopState = false;
let isColdLoadWindow = true;

function markUserInteractedForUpdateBoundary() {
  isColdLoadWindow = false;
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('pointerdown', markUserInteractedForUpdateBoundary, { once: true, passive: true });
  window.addEventListener('keydown', markUserInteractedForUpdateBoundary, { once: true, passive: true });
}

// Persistent standard shell slot state (mounted once, updated per-slot)
let mountedViewKey = null;
let mountedViewMod = null;
let lastHeaderHtml = null;
let lastNavHtml = null;
let lastModalsHtml = null;
let lastMainHtml = null;
let attachedLiveRexMod = null;

const SHELL_ONLY_SLICES = new Set([
  'header',
  'sync',
  'connectivity',
  'reducedMotion',
  'pwa',
  'modals',
  'navigation',
  'shell'
]);

function isShellOnlyUpdate(changedSlices) {
  if (!(changedSlices instanceof Set) || changedSlices.size === 0) return false;
  for (const s of changedSlices) {
    if (!SHELL_ONLY_SLICES.has(s)) return false;
  }
  return true;
}

function teardownStandardShellMount() {
  if (mountedViewMod && typeof mountedViewMod.unmount === 'function') {
    try {
      mountedViewMod.unmount();
    } catch (err) {
      console.warn('Failed to unmount active view:', err);
    }
  }
  mountedViewMod = null;
  mountedViewKey = null;
  lastHeaderHtml = null;
  lastNavHtml = null;
  lastModalsHtml = null;
  lastMainHtml = null;
  attachedLiveRexMod = null;
  destroyActiveCanvas();
  loadedModal('live_rex')?.cleanupLiveRexWidget?.();
  disconnectStickyTopOffsetObserver();
}

const DANCE_PARTY_VIEW_NAMES = ['dance_party', 'teamwork-preview', 'teamwork_preview', '/teamwork-preview', '/teamwork_preview'];
const BATTLE_VIEW_NAMES = ['battle', 'ar_battle', 'dental_battle', 'boost', '/boost'];

// Focus capture and restoration across full app.innerHTML replacements (in-progress
// <input>/<textarea> edits, ARIA tab/switch/pressed controls, and active modal dialog
// controls/openers) is coordinated by src/utils/modalDialogA11y.js.

// Fetches a screen's script, then renders again (whatever screen is current by then). A failed
// fetch renders the retry card from renderViewLoading().
const viewsAwaitingRender = new Set();
function requestView(key) {
  if (viewLoadFailed(key) || viewsAwaitingRender.has(key)) return;
  viewsAwaitingRender.add(key);
  loadView(key)
    .then(
      () => {
        try { sessionStorage.removeItem('lh_preload_reload'); } catch (err) { ignoreExpectedError('session_storage_clear', err); }
      },
      (err) => {
        console.warn(`Couldn't load the ${key} screen:`, err);
        reportError(err, { service: 'main', op: `loadView:${key}` });
      }
    )
    .finally(() => {
      viewsAwaitingRender.delete(key);
      // Only a screen the user navigated to (not one opened by the first page load) moves
      // focus and is announced when its file arrives -- or when it fails, so the retry card is.
      const focusRoute = routeFocusAwaitingView === key;
      if (focusRoute) routeFocusAwaitingView = null;
      renderApp({ isViewChange: focusRoute });
    });
}

let activeFallbackModalKey = null;
let activeFallbackModalStatus = null;
let lastAnnouncedFallbackLoadingMessage = null;

function syncModalFallbackAnnouncement(modalFallback) {
  const prevKey = activeFallbackModalKey;
  const prevStatus = activeFallbackModalStatus;
  const nextKey = modalFallback ? modalFallback.key : null;
  const nextStatus = modalFallback ? modalFallback.status : null;

  activeFallbackModalKey = nextKey;
  activeFallbackModalStatus = nextStatus;

  if (nextStatus === 'loading') {
    if (prevStatus !== 'loading' || prevKey !== nextKey) {
      const message = `Opening ${modalFallback.label}…`;
      lastAnnouncedFallbackLoadingMessage = message;
      announceStatus(message, { politeness: 'polite' });
    }
    return;
  }

  if (prevStatus === 'loading' && lastAnnouncedFallbackLoadingMessage) {
    cancelPendingAnnouncement({ politeness: 'polite', message: lastAnnouncedFallbackLoadingMessage });
    lastAnnouncedFallbackLoadingMessage = null;
  }
}

function resetStoreStateForDismissedModal(key) {
  switch (key) {
    case 'reward':
      store.closeReward();
      break;
    case 'feedback_notice':
      store.closeNotice();
      break;
    case 'pet_selection':
      store.closePetSelectionModal();
      break;
    case 'pet_locker':
      store.closePetLockerModal();
      break;
    case 'mystery_surprise':
      store.closeMysterySurprise();
      break;
    case 'live_rex':
      if (store.getState().liveRex?.isOpen) {
        store.toggleLiveRexModal(false);
      }
      break;
    case 'gift_crate':
      if (store.state.activeUnboxingCrateId) {
        store.state.activeUnboxingCrateId = null;
      }
      break;
    default:
      break;
  }
}

function closeModalFallback(key) {
  const targetKey = key || activeFallbackModalKey;
  if (!targetKey) return false;
  dismissModalFallback(targetKey);
  if (activeFallbackModalStatus === 'loading' && lastAnnouncedFallbackLoadingMessage) {
    cancelPendingAnnouncement({ politeness: 'polite', message: lastAnnouncedFallbackLoadingMessage });
    lastAnnouncedFallbackLoadingMessage = null;
  }
  activeFallbackModalKey = null;
  activeFallbackModalStatus = null;
  resetStoreStateForDismissedModal(targetKey);
  renderApp();
  return true;
}

function renderModalFallbackDialog(fallback) {
  if (!fallback) return '';
  const { key, status, label } = fallback;
  const safeKey = escapeHtml(key);
  const safeLabel = escapeHtml(label);
  const isFailed = status === 'failed';
  return `
    <div id="lazy-modal-fallback-backdrop" data-modal-fallback-backdrop="${safeKey}" class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4 font-body">
      <div ${modalDialogAttrs('lazy-modal-fallback', 'lazy-modal-fallback-title')} data-modal-fallback="${safeKey}" data-modal-fallback-status="${escapeHtml(status)}" class="w-full max-w-sm rounded-3xl bg-surface-container-high border border-outline-variant p-6 text-center shadow-2xl">
        <div class="text-4xl mb-3 ${isFailed ? '' : 'animate-bounce'}" aria-hidden="true">🦖</div>
        <h2 id="lazy-modal-fallback-title" class="font-headline text-lg font-black text-on-surface tracking-tight">
          ${isFailed ? `Couldn't open ${safeLabel}` : `Opening ${safeLabel}…`}
        </h2>
        ${isFailed ? `
          <p role="alert" class="text-sm text-on-surface-variant mt-2">
            Check the internet connection, then try again.
          </p>
          <div class="mt-5 flex flex-wrap items-center justify-center gap-3">
            <button type="button" data-modal-fallback-retry="${safeKey}" class="min-h-[44px] px-5 py-2.5 rounded-xl bg-primary text-on-primary font-headline font-black text-sm cursor-pointer">
              Try again
            </button>
            <button type="button" data-modal-fallback-close="${safeKey}" class="min-h-[44px] px-5 py-2.5 rounded-xl bg-surface-container-highest text-on-surface font-bold text-sm border border-outline-variant cursor-pointer">
              Close
            </button>
          </div>
        ` : `
          <p aria-busy="true" class="text-sm text-on-surface-variant mt-2">
            Just a moment while Rex gets things ready.
          </p>
          <div class="mt-5 flex items-center justify-center">
            <button type="button" data-modal-fallback-close="${safeKey}" class="min-h-[44px] px-5 py-2.5 rounded-xl bg-surface-container-highest text-on-surface font-bold text-sm border border-outline-variant cursor-pointer">
              Close
            </button>
          </div>
        `}
      </div>
    </div>
  `;
}

if (app) {
  app.addEventListener('click', (e) => {
    const retry = e.target?.closest?.('[data-view-retry]');
    if (retry) {
      const key = retry.getAttribute('data-view-retry');
      loadView(key).catch((err) => reportError(err, { service: 'main', op: `retryView:${key}` })); // clears the failure, so the render below waits for it
      renderApp();
      return;
    }

    const modalRetry = e.target?.closest?.('[data-modal-fallback-retry]');
    if (modalRetry) {
      const key = modalRetry.getAttribute('data-modal-fallback-retry');
      retryModal(key, renderApp);
      renderApp();
      return;
    }

    const modalClose = e.target?.closest?.('[data-modal-fallback-close]');
    if (modalClose) {
      const key = modalClose.getAttribute('data-modal-fallback-close');
      closeModalFallback(key);
      return;
    }

    if (e.target?.hasAttribute?.('data-modal-fallback-backdrop')) {
      const key = e.target.getAttribute('data-modal-fallback-backdrop');
      closeModalFallback(key);
    }
  });
}

// After a new release, a tab still running the old build can ask for a screen file that no
// longer exists. Vite reports that here; reload to pick up the new build (never offline).
window.addEventListener('vite:preloadError', (event) => {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  try {
    // Once a minute at most: a missing file must not loop, but a tab that stays open
    // across several releases has to be able to recover from each of them.
    if (Date.now() - Number(sessionStorage.getItem('lh_preload_reload') || 0) < 60_000) return;
    sessionStorage.setItem('lh_preload_reload', String(Date.now()));
  } catch {
    return;
  }
  event.preventDefault();
  window.location.reload();
});

// Route focus & announcements are owned here (AppShell); the URL and document.title are owned
// by the route manifest + store._syncBrowserRoute (syncUrlAndTitleWithView below).
let pendingRouteFocusTitle = null;
// A lazy screen the user navigated to that was still loading: focus/announce once it renders.
let routeFocusAwaitingView = null;
// Whether the last full render included an open modal (they render '' while closed).
let modalOpenInLastRender = false;

function isModalOpen() {
  if (modalOpenInLastRender) return true;
  // Dialogs that mount themselves on <body> (arcade games, chore photo proof, onboarding).
  try {
    return Boolean(document.querySelector('#arcade-modal-root, [aria-modal="true"]'));
  } catch {
    return false;
  }
}

function getPwaUpdateBoundaryContext(state, { canonicalView, isInOnboarding = false } = {}) {
  const activeView = canonicalView || resolveCanonicalView(state?.activeView || 'dashboard');
  const hasActiveBattle = Boolean(state?.bossColosseum?.isBattleActive);
  const hasOpenModal = isModalOpen() || isSyncStatusPopoverOpen();
  const hasDirtyForm = hasDirtyParentPortalForms();
  return {
    isOnline: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
    activeView,
    hasActiveTimer: hasActiveBattle,
    hasActiveRoutine: hasActiveBattle,
    hasOpenModal,
    hasDirtyForm,
    isInOnboarding: Boolean(isInOnboarding)
  };
}

function focusMainContentAndAnnounce(pageTitle) {
  announceRouteChange(pageTitle);
  // An open dialog (e.g. the Parent Portal PIN lock Back/Forward reopens) keeps focus.
  if (isModalOpen()) return;
  focusMainHeading(document);
}

let authReadyMetricRecorded = false;

function recordAuthReadyMetric(timedOut = false) {
  if (authReadyMetricRecorded) return;
  authReadyMetricRecorded = true;
  const endMark = timedOut ? 'lh:auth_timeout' : 'lh:auth_ready';
  markPerformance(endMark);
  const measured = measurePerformance('lh:auth_readiness', 'lh:boot_start', endMark);
  const durationMs = measured !== null
    ? measured
    : (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : 0);
  queueRumMetric('auth_ready_ms', durationMs, { outcome: timedOut ? 'timeout' : 'success' });
  if (timedOut) {
    queueRumEvent('auth_timeout_hit', { outcome: 'timeout' });
  }
}

function renderApp(options = {}) {
  try {
    _renderAppInternal(options);
    if (typeof window !== 'undefined') {
      const wasMounted = Boolean(window.__lhAppMounted);
      window.__lhAppMounted = true;
      if (!wasMounted) {
        markPerformance('lh:stage1_mounted');
        const measured = measurePerformance('lh:stage1_mount', 'lh:boot_start', 'lh:stage1_mounted');
        const durationMs = measured !== null
          ? measured
          : (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : 0);
        queueRumMetric('stage1_mount_ms', durationMs, { outcome: 'success' });
      }
    }
    syncUrlAndTitleWithView();
  } catch (renderErr) {
    console.error('Fatal renderApp error:', renderErr);
    reportError(renderErr, { service: 'main', op: 'renderApp', fatal: true, severity: 'fatal' });
    teardownStandardShellMount();
    if (app) {
      app.innerHTML = renderAppShell({
        mode: 'standalone',
        rootClass: 'min-h-screen bg-slate-950 flex flex-col font-body text-white select-none',
        mainClass: 'flex-1 flex flex-col items-center justify-center p-6 text-center',
        showSkipLink: false,
        pageTitle: 'Rex Needs a Quick Breath!',
        srOnlyHeading: false,
        content: `
          <div class="text-5xl mb-4" aria-hidden="true">🦖</div>
          <h1 class="text-xl font-black mb-2">Rex Needs a Quick Breath!</h1>
          <p class="text-sm text-slate-400 mb-4 max-w-sm">Something stumbled while loading this screen. Tap below to reload.</p>
          <div class="flex gap-3">
            <button onclick="window.location.reload()" class="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black px-4 py-2 rounded-xl text-sm cursor-pointer">
              Reload Screen
            </button>
            <button onclick="window.forceAppHardRefresh()" class="bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold px-4 py-2 rounded-xl text-sm border border-slate-700 cursor-pointer">
              Clear Cache & Reset
            </button>
          </div>
        `
      });
    }
  }
}

function _renderAppInternal({ isViewChange = false, deferRouteFocus = false, changedSlices = null } = {}) {
  const state = store.getState();
  const activeView = state.activeView;

  const createFinalizeFocus = (beforeRenderFocus) => (pageTitle, loadingKey = null) => {
    syncModalDialogA11y({ appRoot: app, beforeRenderFocus });
    const savedFocusedField = beforeRenderFocus?.isTextInput ? beforeRenderFocus : null;
    if (savedFocusedField) {
      return;
    }
    if (isViewChange) {
      routeFocusAwaitingView = null;
      if (loadingKey) {
        // Wait for the screen itself; requestView() renders again when it arrives.
        routeFocusAwaitingView = loadingKey;
      } else if (deferRouteFocus) {
        pendingRouteFocusTitle = pageTitle;
      } else {
        focusMainContentAndAnnounce(pageTitle);
      }
    }
  };

  // Fridge Display (#fridge): a full-screen family board with its own refresh loop. It
  // needs no sign-in on the Pi (it reads /api/fridge/snapshot), so it comes before the
  // auth wall, and it is not rebuilt on every store change.
  if (FRIDGE_VIEW_NAMES.includes(activeView)) {
    if (lastCanonicalView && lastCanonicalView !== 'fridge') {
      teardownStandardShellMount();
      abandonViewSession(lastCanonicalView);
    }
    lastCanonicalView = 'fridge';
    trackViewPageViewLazy('fridge');
    const fridge = loadedView('fridge');
    const fridgeTitle = getViewTitle('fridge');
    if (!fridge) {
      const beforeRenderFocus = captureFocusBeforeRender(app);
      modalOpenInLastRender = false;
      app.innerHTML = renderAppShell({
        mode: 'standalone',
        content: renderViewLoading('fridge'),
        pageTitle: fridgeTitle,
        srOnlyHeading: true,
        showSkipLink: false
      });
      attachAppShellListeners(app);
      requestView('fridge');
      createFinalizeFocus(beforeRenderFocus)(fridgeTitle, viewLoadFailed('fridge') ? null : 'fridge');
    } else if (!document.getElementById('fridge-display-root')) {
      const beforeRenderFocus = captureFocusBeforeRender(app);
      modalOpenInLastRender = false;
      app.innerHTML = fridge.renderFridgeDisplayView();
      attachAppShellListeners(app);
      fridge.attachFridgeDisplayListeners();
      createFinalizeFocus(beforeRenderFocus)(fridgeTitle);
    }
    return;
  }
  loadedView('fridge')?.stopFridgeDisplay();

  // Centralized leave-view cleanup: whenever the canonical view changes,
  // tear down timers, microphones, speech audio, active canvases, and active mini-games
  // for the outgoing screen (covers world_map, dance_party, math_lab, letter_sounds,
  // battle, dino_workout, pet_sanctuary, hero_hq, parent_studio, parent_portal).
  const canonicalActiveView = resolveCanonicalView(activeView);
  const isCanonicalTransition = lastCanonicalView !== null && lastCanonicalView !== canonicalActiveView;
  if (isCanonicalTransition) {
    isColdLoadWindow = false;
    if (getPwaUpdateState().updateReady) {
      const boundaryCtx = getPwaUpdateBoundaryContext(state, {
        canonicalView: canonicalActiveView,
        isInOnboarding: isActiveOnboardingStep(state.householdSetupStep)
      });
      tryApplyPendingUpdateAtSafeBoundary(boundaryCtx);
    }
    if (mountedViewMod && typeof mountedViewMod.unmount === 'function') {
      try {
        mountedViewMod.unmount();
      } catch (err) {
        console.warn(`Failed to unmount view "${lastCanonicalView}":`, err);
      }
      mountedViewMod = null;
    }
    abandonViewSession(lastCanonicalView);
    destroyActiveCanvas();
    mountedViewKey = null;
  }
  lastCanonicalView = canonicalActiveView;

  // Classify device readiness via the shared resolver (revoked -> existing -> active parent onboarding -> visitor)
  const myDeviceId = (typeof localStorage !== 'undefined') ? localStorage.getItem('stitch_device_id') : null;
  const readiness = resolveHouseholdReadiness(state, {
    deviceId: myDeviceId,
    hasConfirmedAuthSession: true,
    preserveUnlinkedOnboarding: true
  });
  const isPendingHandoff = Boolean(state.isHouseholdConfigured) && (state.pendingHouseholdHandoff === true || state.householdSetupStep === 'handoff');
  const isInOnboardingFlow = isActiveOnboardingStep(state.householdSetupStep) || isPendingHandoff;

  if (readiness.status === 'revoked') {
    state.isAuthenticated = false;
    state.isHouseholdConfigured = false;
    state.pendingHouseholdHandoff = false;
    state.householdSetupStep = 'auth';
    state.isDeviceRevoked = true;
    if (state.household) {
      state.household.syncCode = '';
    }
  } else if (readiness.status === 'existing_household' && (!state.isAuthenticated || !state.isHouseholdConfigured) && !isInOnboardingFlow) {
    state.isAuthenticated = readiness.isAuthenticated;
    state.isHouseholdConfigured = readiness.isHouseholdConfigured;
    state.pendingHouseholdHandoff = readiness.pendingHouseholdHandoff;
    state.householdSetupStep = readiness.householdSetupStep;
    // No usable code (none, or the retired shared one): run local-only with the
    // device's own heroes. Never assign a default household code.
    state.household.syncCode = readiness.syncCode;
  }

  // Strict Auth Wall Gate:
  // If user is unauthenticated OR household has not been configured/joined yet,
  // strictly render the Landing Auth Wall so that NO stranger's data is displayed!
  // Exception: Direct preview shortcuts (/teamwork-preview, /boost, /learn) bypass
  // the wall to allow instant demonstration of gross-motor routines, battles, and maps.
  const isDirectPreview = Boolean(
    activeView === 'dance_party' ||
    activeView === 'battle' ||
    activeView === 'boost' ||
    activeView === '/boost' ||
    activeView === 'adventures_map' ||
    (activeView === 'quest_map' && state.isPreviewMode) ||
    activeView === 'world_map' ||
    activeView === 'learn' ||
    activeView === '/learn' ||
    DANCE_PARTY_VIEW_NAMES.includes(activeView)
  );

  // Only show a sign-in progress screen when actively returning from an OAuth redirect.
  if ((!state.isAuthenticated || !state.isHouseholdConfigured) && !isDirectPreview && isOAuthRedirectPending()) {
    const beforeRenderFocus = captureFocusBeforeRender(app);
    modalOpenInLastRender = false;
    teardownStandardShellMount();
    app.innerHTML = renderAppShell({
      mode: 'standalone',
      rootClass: 'min-h-screen bg-slate-950 flex flex-col select-none animate-fade-in font-body',
      mainClass: 'flex-1 flex flex-col items-center justify-center p-6 text-center',
      showSkipLink: false,
      pageTitle: 'Little Hero Adventures',
      srOnlyHeading: false,
      content: `
        <div class="relative mb-5">
          <div class="w-20 h-20 sm:w-24 sm:h-24 rounded-3xl bg-linear-to-br from-primary via-emerald-500 to-teal-400 p-1 shadow-xl shadow-primary/30 flex items-center justify-center animate-bounce">
            <span class="text-4xl sm:text-5xl" role="img" aria-label="Rex">🦖</span>
          </div>
          <span class="absolute -bottom-2 -right-2 bg-amber-400 text-slate-950 font-headline font-black text-[10px] px-2.5 py-0.5 rounded-full border-2 border-slate-900 shadow-sm">
            SIGNING IN
          </span>
        </div>
        <h1 class="font-headline text-xl sm:text-2xl font-black text-white tracking-tight">
          Completing Google Sign-In...
        </h1>
        <p class="text-xs sm:text-sm text-slate-400 mt-1 font-bold max-w-xs">
          Linking your family headquarters...
        </p>
      `
    });
    attachAppShellListeners(app);
    createFinalizeFocus(beforeRenderFocus)('Little Hero Adventures');
    return;
  }

  if (((!state.isAuthenticated || !state.isHouseholdConfigured) && !isDirectPreview) || isPendingHandoff) {
    const beforeRenderFocus = captureFocusBeforeRender(app);
    modalOpenInLastRender = false;
    teardownStandardShellMount();
    const onboardingStep = isPendingHandoff
      ? 'handoff'
      : (((!state.isAuthenticated || !state.isHouseholdConfigured) && state.householdSetupStep === 'ready')
        ? 'auth'
        : (state.householdSetupStep || 'auth'));
    syncOnboardingRouteLazy(onboardingStep, { replace: isHandlingPopState });
    if (onboardingStep === 'auth') {
      noteModalNotNeeded('landing_auth');
      app.innerHTML = renderAppShell({
        mode: 'standalone',
        content: renderWelcomeAuthShell(),
        pageTitle: 'Little Hero Adventures',
        srOnlyHeading: 'auto',
        showSkipLink: false
      });
      attachAppShellListeners(app);
      attachWelcomeAuthShellListeners();
      createFinalizeFocus(beforeRenderFocus)('Little Hero Adventures');
      scheduleCloudBootstrap();
      // The welcome screen never loads landing_auth, so ask for the deferred fonts here.
      scheduleAfterFirstPaint(scheduleDeferredGoogleFonts);
      return;
    }
    const landingAuth = loadedModal('landing_auth');
    if (!landingAuth) {
      requestModal('landing_auth', () => {
        renderApp();
        if (loadedModal('landing_auth') || modalLoadFailed('landing_auth')) {
          scheduleCloudBootstrap();
          scheduleAfterFirstPaint(scheduleDeferredGoogleFonts);
        }
      });
      const landingFailed = modalLoadFailed('landing_auth');
      const landingFallback = getActiveModalFallback(['landing_auth']);
      const hasMountedAuthShell = Boolean(document.getElementById('landing-auth-modal-root'));
      // When transitioning from the wave-1 welcome auth shell into a post-login step,
      // keep the current screen visible unless loading exceeds 250ms or fails.
      if (!landingFailed && !landingFallback && hasMountedAuthShell) {
        return;
      }
      // Post-login onboarding screens live in their own lazy chunk. If it can't be fetched
      // (offline on a device that never loaded it), say so instead of spinning forever.
      const landingLoadingTitle = landingFailed ? "Can't open setup right now" : 'Little Hero Adventures';
      app.innerHTML = renderAppShell({
        mode: 'standalone',
        rootClass: 'min-h-screen bg-slate-950 flex flex-col select-none animate-fade-in font-body',
        mainClass: 'flex-1 flex flex-col items-center justify-center p-6 text-center',
        showSkipLink: false,
        pageTitle: landingLoadingTitle,
        srOnlyHeading: false,
        content: `
          <div class="text-5xl mb-3 ${landingFailed ? '' : 'animate-bounce'}" role="img" aria-label="Rex">🦖</div>
          <h1 class="font-headline text-xl font-black text-white tracking-tight">${landingFailed ? "Can't open setup right now" : 'Opening Little Hero Adventures...'}</h1>
          ${landingFailed ? `
            <p class="text-sm text-slate-300 mt-2 max-w-xs">Check the internet connection. Setup opens by itself when the connection is back.</p>
            <button id="landing-retry-btn" type="button" class="mt-4 min-h-[44px] px-5 py-2 rounded-xl bg-primary text-on-primary font-headline font-black text-sm cursor-pointer">Try again</button>
          ` : ''}
        `
      });
      attachAppShellListeners(app);
      document.getElementById('landing-retry-btn')?.addEventListener('click', () => {
        retryModal('landing_auth', () => {
          renderApp();
          if (loadedModal('landing_auth') || modalLoadFailed('landing_auth')) {
            scheduleCloudBootstrap();
            scheduleAfterFirstPaint(scheduleDeferredGoogleFonts);
          }
        });
      });
      createFinalizeFocus(beforeRenderFocus)(landingLoadingTitle);
      return;
    }
    app.innerHTML = renderAppShell({
      mode: 'standalone',
      content: landingAuth.renderLandingAuthModal(),
      pageTitle: 'Little Hero Adventures',
      srOnlyHeading: 'auto',
      showSkipLink: false
    });
    attachAppShellListeners(app);
    landingAuth.attachLandingAuthModalListeners();
    createFinalizeFocus(beforeRenderFocus)('Little Hero Adventures');
    scheduleCloudBootstrap();
    return;
  }

  if (state.isHouseholdConfigured && state.household?.syncCode) {
    startFamilyCalendarSync();
  }

  // Resolve the active screen descriptor without eagerly building HTML so
  // unrelated background notifications skip view rendering in O(1) time.
  ensureViewDataListeners(activeView);
  let isLoadingView = false;
  let loadingViewKey = null;
  const lazyView = (key, renderName, attachName) => {
    const mod = loadedView(key);
    if (mod) {
      return {
        viewMod: mod,
        renderFn: () => mod[renderName](),
        attachFn: mod[attachName]
      };
    }
    isLoadingView = true;
    if (!viewLoadFailed(key)) loadingViewKey = key;
    requestView(key);
    return {
      viewMod: null,
      renderFn: () => renderViewLoading(key),
      attachFn: () => {}
    };
  };

  let viewSpec;
  switch (activeView) {
    case 'dashboard':
      viewSpec = { viewMod: null, renderFn: renderDashboardView, attachFn: attachDashboardListeners };
      break;
    case 'quest_map':
    case 'adventures_map':
    case 'world_map':
    case 'adventure_map':
    case 'learn':
    case '/learn':
      viewSpec = lazyView('world_map', 'renderWorldAdventureMapView', 'attachWorldAdventureMapListeners');
      break;
    case 'pet_sanctuary':
    case 'pet-sanctuary':
    case 'pet_pen':
    case 'pet-pen':
      viewSpec = lazyView('pet_sanctuary', 'renderPetSanctuaryView', 'attachPetSanctuaryListeners');
      break;
    case 'dino_workout':
      viewSpec = lazyView('dino_workout', 'renderDinoWorkoutView', 'attachDinoWorkoutListeners');
      break;
    case 'pet_roster':
    case 'pet_detail':
      store.state.activeView = 'pet_sanctuary';
      store.getPetSanctuaryState().activeDrawer = 'roster';
      viewSpec = lazyView('pet_sanctuary', 'renderPetSanctuaryView', 'attachPetSanctuaryListeners');
      break;
    case 'pet_bath':
      store.state.activeView = 'pet_sanctuary';
      store.getPetSanctuaryState().activeDrawer = 'bath';
      viewSpec = lazyView('pet_sanctuary', 'renderPetSanctuaryView', 'attachPetSanctuaryListeners');
      break;
    case 'pet_locker':
      store.state.activeView = 'pet_sanctuary';
      store.getPetSanctuaryState().activeDrawer = 'wardrobe';
      viewSpec = lazyView('pet_sanctuary', 'renderPetSanctuaryView', 'attachPetSanctuaryListeners');
      break;
    case 'shop':
      viewSpec = lazyView('shop', 'renderShopView', 'attachShopListeners');
      break;
    case 'battle':
    case 'ar_battle':
    case 'dental_battle':
    case 'boost':
    case '/boost':
      viewSpec = lazyView('battle', 'renderBattleView', 'attachBattleListeners');
      break;
    case 'evolution':
      viewSpec = lazyView('pet_sanctuary', 'renderPetSanctuaryView', 'attachPetSanctuaryListeners');
      break;
    case 'dance_party':
    case 'teamwork_preview':
    case 'teamwork-preview':
    case '/teamwork-preview':
    case '/teamwork_preview':
      viewSpec = lazyView('dance_party', 'renderDancePartyView', 'attachDancePartyListeners');
      break;
    case 'profile':
      viewSpec = lazyView('profile', 'renderProfileView', 'attachProfileListeners');
      break;
    case 'hero_hq':
    case 'hero_forge':
    case 'hero-forge':
      viewSpec = lazyView('hero_hq', 'renderHeroHQView', 'attachHeroHQListeners');
      break;
    case 'parent_portal':
      if (!store.isParentUnlocked()) {
        store.state.activeView = 'dashboard';
        viewSpec = { viewMod: null, renderFn: renderDashboardView, attachFn: attachDashboardListeners };
      } else {
        viewSpec = lazyView('parent_portal', 'renderParentPortalView', 'attachParentPortalListeners');
      }
      break;
    case 'parent_studio':
      if (!store.isParentUnlocked()) {
        store.state.activeView = 'dashboard';
        viewSpec = { viewMod: null, renderFn: renderDashboardView, attachFn: attachDashboardListeners };
      } else {
        viewSpec = lazyView('parent_studio', 'renderParentStudioView', 'attachParentStudioListeners');
      }
      break;
    case 'bedtime_sanctuary':
    case 'bedtime-sanctuary':
    case 'bedtime_story':
    case 'bedtime-story':
    case 'storybook':
      viewSpec = lazyView('bedtime_story', 'renderBedtimeStoryView', 'setupBedtimeStoryListeners');
      break;
    case 'letters':
    case 'letter_sounds':
      viewSpec = lazyView('letter_sounds', 'renderLetterSoundsView', 'attachLetterSoundsListeners');
      break;
    case 'math_lab':
      viewSpec = lazyView('math_lab', 'renderMathLabView', 'attachMathLabListeners');
      break;
    case 'story_library':
    case 'picture_books':
      viewSpec = lazyView('story_library', 'renderStoryLibraryView', 'attachStoryLibraryListeners');
      break;
    default:
      viewSpec = { viewMod: null, renderFn: renderDashboardView, attachFn: attachDashboardListeners };
      break;
  }

  // Emit virtual page view for the active app view (browser URL & title are synced by routeManifest)
  trackViewPageViewLazy(state.activeView);

  const resolvedView = store.getState().activeView;
  const resolvedCanonicalView = resolveCanonicalView(resolvedView);
  const isGuestPreview = isGuestPreviewSession(store.getState());
  const isParentView = resolvedView === 'parent_portal' || resolvedView === 'parent_studio';
  const pageTitle = getViewTitle(resolvedView);
  const needsSrOnlyHeading = isLoadingView || BATTLE_VIEW_NAMES.includes(resolvedView);
  const srOnlyHeadingMode = needsSrOnlyHeading ? true : 'auto';

  // Mount persistent shell skeleton ONCE; subsequent updates patch individual slots
  // without ever overwriting app.innerHTML.
  const existingSlots = getAppShellSlots(app);
  const isInitialShellMount = !existingSlots;
  const slots = existingSlots || mountAppShell(app);
  if (!slots) return;

  const effectiveViewKey = isLoadingView
    ? `__loading__:${loadingViewKey || resolvedCanonicalView}`
    : resolvedCanonicalView;
  const isMainViewMount = isInitialShellMount || isCanonicalTransition || mountedViewKey !== effectiveViewKey;

  // Determine whether #main-content needs a DOM update before capturing focus/drafts.
  // A tagged change the view does not subscribe to (sync, wallet, connectivity...) still
  // re-renders when the view's markup would differ, so nothing on screen goes stale.
  let nextMainHtml = null;
  let shouldUpdateMain = isMainViewMount || changedSlices == null;
  let viewIgnoresChange = false;
  if (!shouldUpdateMain) {
    const usesLifecycle = typeof mountedViewMod?.update === 'function';
    const viewSlices = mountedViewMod?.subscribedSlices;
    const subscribed = usesLifecycle
      ? (!viewSlices || viewSlices.some((s) => changedSlices.has(s)))
      : !isShellOnlyUpdate(changedSlices);
    if (subscribed) {
      shouldUpdateMain = true;
    } else {
      nextMainHtml = viewSpec.renderFn();
      shouldUpdateMain = nextMainHtml !== lastMainHtml;
      viewIgnoresChange = usesLifecycle && shouldUpdateMain;
    }
  }

  // Capture focus/drafts before any slot is rewritten
  const beforeRenderFocus = captureFocusBeforeRender(app);
  const savedFieldDrafts = captureFieldDrafts(app);

  const previewOverlayMod = loadedModal('preview_overlay');
  const needsPreviewOverlay = Boolean(
    state.previewSignUpPrompt ||
    ((!state.isAuthenticated || !state.isHouseholdConfigured) && (state.isPreviewMode || isPreviewableView(activeView)))
  );
  if (!previewOverlayMod && needsPreviewOverlay) {
    requestModal('preview_overlay', renderApp);
  }
  const liveRexMod = loadedModal('live_rex');
  const hasBottomNav = isGuestPreview || (!isParentView && !shouldHideBottomNav(resolvedView));

  // 1. Header slot update (independent of #main-content)
  let didUpdateHeader = false;
  {
    const previewBannerHtml = previewOverlayMod ? previewOverlayMod.renderPreviewBanner() : '';
    const updateReadyPromptHtml = renderUpdateReadyPrompt({ hasBottomNav });
    const headerHtml = isGuestPreview
      ? `${previewBannerHtml}${updateReadyPromptHtml}`
      : `${isParentView ? renderParentTopHeader() : renderTopHeader()}${updateReadyPromptHtml}`;
    // Parent screens show notices as an in-flow banner under the header, not as a modal.
    const bannerHtml = isParentView ? (loadedModal('feedback_notice')?.renderFeedbackNoticeModal() || '') : '';
    const headerSlotHtml = bannerHtml.trim()
      ? `${headerHtml}<div id="app-banner-slot" class="w-full min-w-0">${bannerHtml}</div>`
      : headerHtml;
    if (headerSlotHtml !== lastHeaderHtml) {
      slots.headerSlot.innerHTML = headerSlotHtml;
      lastHeaderHtml = headerSlotHtml;
      // The header node was replaced, so measure and observe the new one.
      observeStickyTopChrome(app);
      if (isParentView) loadedModal('feedback_notice')?.attachFeedbackNoticeModalListeners();
      didUpdateHeader = true;
      if (isGuestPreview) {
        if (previewOverlayMod) {
          previewOverlayMod.attachPreviewBannerListeners();
        }
      } else if (isParentView) {
        attachParentTopHeaderListeners();
      } else {
        attachTopHeaderListeners();
      }
      attachUpdateReadyPromptListeners();
      if (liveRexMod) {
        liveRexMod.attachLiveRexWidgetListeners();
        attachedLiveRexMod = liveRexMod;
      } else {
        attachLiveRexShellListener(renderApp);
      }
    } else if (liveRexMod && attachedLiveRexMod !== liveRexMod) {
      // The widget's chunk arrived without changing the header markup.
      liveRexMod.attachLiveRexWidgetListeners();
      attachedLiveRexMod = liveRexMod;
    }
  }

  // 2. Navigation slot update (independent of #main-content)
  let didUpdateNav = false;
  {
    const navHtml = isGuestPreview ? renderPreviewBottomNav() : (isParentView ? '' : renderBottomNav());
    if (navHtml !== lastNavHtml) {
      slots.navSlot.innerHTML = navHtml;
      lastNavHtml = navHtml;
      didUpdateNav = true;
      if (isGuestPreview) {
        attachPreviewBottomNavListeners();
      } else if (!isParentView) {
        attachBottomNavListeners();
      }
    }
  }

  // 3. Modals slot update (independent of #main-content)
  let didUpdateModals = false;
  {
    const neededStateModals = [];
    const renderLazyModal = (key, isNeeded, renderFnName) => {
      const mod = loadedModal(key);
      if (mod) return mod[renderFnName]();
      if (isNeeded) {
        neededStateModals.push(key);
        requestModal(key, renderApp);
      } else {
        noteModalNotNeeded(key);
      }
      return '';
    };

    const currentHeroId = state.selectedHero?.id || 'hero_1';
    const hasPendingGiftCrate =
      resolvedView !== 'parent_portal' &&
      typeof store.getGiftCratesForHero === 'function' &&
      store.getGiftCratesForHero(currentHeroId).length > 0;
    const needsGiftCrate = hasPendingGiftCrate || Boolean(state.activeUnboxingCrateId);

    const rewardModalHtml = renderLazyModal('reward', Boolean(state.rewardModal) && !isParentView, 'renderRewardModal');
    const feedbackNoticeHtml = renderLazyModal('feedback_notice', Boolean(state.feedbackNotice), 'renderFeedbackNoticeModal');
    const feedbackNoticeIsModal = !isParentView && typeof feedbackNoticeHtml === 'string' && feedbackNoticeHtml.trim() !== '';
    const parentLockHtml = loadedModal('parent_lock')?.renderParentLockModal() || '';
    const householdLinkHtml = isParentView ? '' : (loadedModal('household_link')?.renderHouseholdLinkModal() || '');
    const petSelectionHtml = renderLazyModal('pet_selection', Boolean(state.petSelectionModal?.isOpen), 'renderPetSelectionModal');
    const canShowOnboardingWizard = !isDirectPreview && isOnboardingWizardAllowedView(resolvedView);
    const needsOnboardingWizard = canShowOnboardingWizard && Boolean(state.selectedHero) && state.selectedHero.hasCompletedOnboarding !== true;
    const onboardingWizardHtml = canShowOnboardingWizard
      ? renderLazyModal('onboarding_wizard', needsOnboardingWizard, 'renderOnboardingWizardModal')
      : (noteModalNotNeeded('onboarding_wizard'), '');
    const petLockerHtml = renderLazyModal('pet_locker', Boolean(state.petLockerModal?.isOpen), 'renderPetLockerModal');
    const mysterySurpriseHtml = renderLazyModal('mystery_surprise', Boolean(state.mysterySurprise?.isOpen), 'renderMysterySurpriseModal');

    if (!liveRexMod) {
      if (state.liveRex?.isOpen) {
        neededStateModals.push('live_rex');
        requestModal('live_rex', renderApp);
      } else {
        noteModalNotNeeded('live_rex');
      }
    }

    const giftCrateMod = loadedModal('gift_crate');
    if (!giftCrateMod) {
      if (needsGiftCrate) {
        neededStateModals.push('gift_crate');
        requestModal('gift_crate', renderApp);
      } else {
        noteModalNotNeeded('gift_crate');
      }
    }
    const giftCrateWidgetHtml = giftCrateMod ? giftCrateMod.renderGiftCrateWidget() : '';
    const giftCrateModalHtml = giftCrateMod ? giftCrateMod.renderGiftCrateModal() : '';
    const previewSignUpSheetHtml = previewOverlayMod ? previewOverlayMod.renderPreviewSignUpSheet() : '';
    const modalFallback = getActiveModalFallback(neededStateModals);
    syncModalFallbackAnnouncement(modalFallback);
    const modalFallbackHtml = renderModalFallbackDialog(modalFallback);
    modalOpenInLastRender =
      feedbackNoticeIsModal ||
      [previewSignUpSheetHtml, rewardModalHtml, parentLockHtml, householdLinkHtml, petSelectionHtml, onboardingWizardHtml,
        petLockerHtml, mysterySurpriseHtml, giftCrateModalHtml, modalFallbackHtml]
        .some((html) => typeof html === 'string' && html.trim() !== '') ||
      Boolean(state.liveRex?.isOpen);

    const modalsHtml = `
      ${previewSignUpSheetHtml}
      ${rewardModalHtml}
      ${isParentView ? '' : feedbackNoticeHtml}
      ${parentLockHtml}
      ${householdLinkHtml}
      ${petSelectionHtml}
      ${onboardingWizardHtml}
      ${petLockerHtml}
      ${mysterySurpriseHtml}
      ${giftCrateWidgetHtml}
      ${giftCrateModalHtml}
      ${modalFallbackHtml}
    `;

    if (modalsHtml !== lastModalsHtml) {
      slots.modalsSlot.innerHTML = modalsHtml;
      lastModalsHtml = modalsHtml;
      didUpdateModals = true;
      if (previewOverlayMod) {
        previewOverlayMod.attachPreviewSignUpSheetListeners();
      }
      loadedModal('reward')?.attachRewardModalListeners();
      if (!isParentView) loadedModal('feedback_notice')?.attachFeedbackNoticeModalListeners();
      loadedModal('parent_lock')?.attachParentLockListeners();
      if (!isParentView) loadedModal('household_link')?.attachHouseholdLinkModalListeners();
      loadedModal('pet_selection')?.attachPetSelectionModalListeners();
      if (canShowOnboardingWizard) loadedModal('onboarding_wizard')?.attachOnboardingWizardModalListeners();
      loadedModal('pet_locker')?.attachPetLockerModalListeners();
      loadedModal('mystery_surprise')?.attachMysterySurpriseModalListeners();
      if (liveRexMod && !didUpdateHeader) {
        liveRexMod.attachLiveRexWidgetListeners();
        attachedLiveRexMod = liveRexMod;
      }
      loadedModal('gift_crate')?.attachGiftCrateListeners();
    }
  }

  // 4. Main slot update (mount on route transition, incremental update on same-view)
  let didReplaceMainHtml = false;
  const setMainContent = (html) => {
    didReplaceMainHtml = true;
    lastMainHtml = html;
    // Stop the outgoing markup's animation loop, as a full re-render always did.
    destroyActiveCanvas();
    setMainSlotContent(slots.mainSlot, {
      content: html,
      pageTitle,
      srOnlyHeading: srOnlyHeadingMode
    });
  };
  const viewCtx = { state, pageTitle, srOnlyHeading: srOnlyHeadingMode, setMainContent };

  if (isMainViewMount) {
    if (!isLoadingView && hasViewLifecycle(viewSpec.viewMod)) {
      mountedViewMod = viewSpec.viewMod;
      viewSpec.viewMod.mount(slots.mainSlot, viewCtx);
    } else {
      mountedViewMod = null;
      setMainContent(viewSpec.renderFn());
      viewSpec.attachFn();
    }
    mountedViewKey = effectiveViewKey;
  } else if (shouldUpdateMain) {
    if (mountedViewMod && typeof mountedViewMod.update === 'function') {
      mountedViewMod.update(state, viewIgnoresChange ? null : changedSlices, slots.mainSlot, viewCtx);
      // Patched in place (charts): remember the markup this state renders to.
      if (!didReplaceMainHtml) lastMainHtml = nextMainHtml ?? viewSpec.renderFn();
    } else {
      const renderedMainHtml = nextMainHtml ?? viewSpec.renderFn();
      if (renderedMainHtml !== lastMainHtml) {
        setMainContent(renderedMainHtml);
        viewSpec.attachFn();
      }
    }
  }

  if (resolvedCanonicalView === 'dashboard' && state.isAuthReady) {
    ensureDashboardPetGearCatalog(state);
  }

  if (didReplaceMainHtml || didUpdateModals) {
    restoreFieldDrafts(savedFieldDrafts);
  }
  if (didReplaceMainHtml || didUpdateModals || isViewChange) {
    createFinalizeFocus(beforeRenderFocus)(pageTitle, loadingViewKey);
  } else if (didUpdateHeader || didUpdateNav) {
    syncModalDialogA11y({ appRoot: app, beforeRenderFocus });
  }

  if (didReplaceMainHtml || didUpdateModals) {
    ensureModelViewerIfUsed(app);
    ensureAndikaIfUsed(app);
    if (app?.querySelector?.('model-viewer[data-tint]')) {
      import('./utils/modelViewerTint.js')
        .then(({ applyModelTints }) => applyModelTints(app))
        .catch((err) => ignoreExpectedError('lazy modelViewerTint load', err));
    }
  }
}

function ensureViewDataListeners(activeView) {
  if (!activeView || activeView === 'dashboard') return;
  import('./services/domainSyncService.js')
    .then(({ ensureViewDataListeners: ensure }) => ensure?.(activeView))
    .catch((err) => reportError(err, { service: 'main', op: 'ensureViewDataListeners' }));
}

const BOOT_COALESCE_DELAY_MS = 200;
const BOOT_COALESCE_WINDOW_MS = 2000;
const bootCoalesceDeadline = Date.now() + BOOT_COALESCE_WINDOW_MS;
let bootCoalesceActive = true;
let bootCoalesceTimerId = null;

let lastRenderedView = null;
let activeTransition = null;
let renderScheduled = false;
let renderRafId = null;
let pendingChangedSlices = undefined;

function cancelScheduledRender() {
  if (bootCoalesceTimerId !== null) {
    clearTimeout(bootCoalesceTimerId);
    bootCoalesceTimerId = null;
  }
  if (renderRafId !== null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(renderRafId);
  }
  renderRafId = null;
  renderScheduled = false;
}

function endBootCoalescingAndFlush() {
  bootCoalesceActive = false;
  if (bootCoalesceTimerId !== null) {
    clearTimeout(bootCoalesceTimerId);
    bootCoalesceTimerId = null;
    renderScheduled = false;
    flushStateUpdate();
  }
}

function applyReadingFontMode() {
  try {
    const on = Boolean(store.getState().selectedHero?.readingFont);
    document.documentElement?.classList?.toggle('reading-font-mode', on);
    if (on) ensureAtkinsonHyperlegible();
  } catch (err) {
    ignoreExpectedError('documentElement or reading font toggle unavailable in non-DOM env', err);
  }
}

function flushStateUpdate() {
  const changedSlices = pendingChangedSlices === undefined ? null : pendingChangedSlices;
  pendingChangedSlices = undefined;
  applyReadingFontMode();
  applyCalmMotionClass();
  const currentView = store.getState().activeView;
  const isViewChange = lastRenderedView !== null && lastRenderedView !== currentView;
  lastRenderedView = currentView;

  // Only animate top-level full-screen view transitions (e.g. Dashboard <-> Quests <-> Pet Sanctuary)
  // For standard reactive state updates (coins, streak, ticks, modal toggles), render directly
  if (
    isViewChange &&
    typeof document.startViewTransition === 'function' &&
    !prefersReducedMotion()
  ) {
    // If a previous view transition is still in progress, skip it safely
    if (activeTransition && typeof activeTransition.skipTransition === 'function') {
      try {
        activeTransition.skipTransition();
      } catch (err) {
        ignoreExpectedError('view transition already finished or skipped', err);
      }
    }

    try {
      pendingRouteFocusTitle = null;
      const transition = document.startViewTransition(() => {
        renderApp({ isViewChange: true, deferRouteFocus: true, changedSlices });
      });
      activeTransition = transition;

      const flushDeferredRouteFocus = () => {
        if (pendingRouteFocusTitle) {
          const titleToAnnounce = pendingRouteFocusTitle;
          pendingRouteFocusTitle = null;
          focusMainContentAndAnnounce(titleToAnnounce);
        }
      };

      // Handle transition promises to catch "Transition was skipped" rejections gracefully
      if (transition) {
        if (transition.updateCallbackDone) {
          transition.updateCallbackDone.then(flushDeferredRouteFocus, flushDeferredRouteFocus);
        } else {
          flushDeferredRouteFocus();
        }
        if (transition.ready) {
          transition.ready.catch((err) => {
            ignoreExpectedError('view transition ready rejected when skipped or aborted', err);
          });
        }
        if (transition.finished) {
          transition.finished
            .catch((err) => {
              ignoreExpectedError('view transition finished rejected when superseded', err);
            })
            .finally(() => {
              if (activeTransition === transition) {
                activeTransition = null;
              }
            });
        }
      }
      return;
    } catch (err) {
      ignoreExpectedError('startViewTransition unsupported or aborted; using direct render', err);
    }
  }

  renderApp({ isViewChange, changedSlices });
}

let entryStylesReady = true;
let initialRenderCompleted = false;
let cloudBootstrapTriggered = false;
let deferredBackgroundServicesScheduled = false;
let recordedAppMountMs = null;

function ensureCloudBootstrapTriggered() {
  if (cloudBootstrapTriggered) return;
  cloudBootstrapTriggered = true;
  bootstrapCloudServices();
}

function scheduleAfterFirstPaint(fn) {
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        fn();
      });
    });
  } else {
    setTimeout(fn, 0);
  }
}

function scheduleOnIdle(fn, timeoutMs = 2000) {
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(() => fn(), { timeout: timeoutMs });
  } else {
    setTimeout(fn, 0);
  }
}

function scheduleOnLoadOrIdle(fn) {
  if (typeof window === 'undefined') {
    setTimeout(fn, 0);
    return;
  }
  if (typeof document !== 'undefined' && document.readyState === 'complete') {
    scheduleOnIdle(fn, 2000);
  } else {
    window.addEventListener('load', () => scheduleOnIdle(fn, 2000), { once: true });
  }
}

function mergePendingSlices(changedSlices) {
  if (changedSlices == null) {
    pendingChangedSlices = null;
    return;
  }
  if (pendingChangedSlices === null) return;
  if (!(pendingChangedSlices instanceof Set)) {
    pendingChangedSlices = new Set();
  }
  for (const s of changedSlices) {
    pendingChangedSlices.add(s);
  }
}

function handleStateUpdate(_state, changedSlices = null) {
  mergePendingSlices(changedSlices);
  const currentState = store.getState();
  if (!authReadyMetricRecorded && currentState.isAuthReady) {
    recordAuthReadyMetric(false);
  }
  if (initialRenderCompleted && !cloudBootstrapTriggered && shouldAutoBootstrapCloudServices(currentState)) {
    ensureCloudBootstrapTriggered();
  }
  if (!entryStylesReady) return;
  if (typeof requestAnimationFrame !== 'function') {
    flushStateUpdate();
    return;
  }

  const currentView = store.getState().activeView;
  const isViewChange = lastRenderedView !== null && lastRenderedView !== currentView;

  if (isViewChange) {
    // Never delay view navigation: end boot coalescing and render on the next frame immediately.
    bootCoalesceActive = false;
    if (bootCoalesceTimerId !== null) {
      clearTimeout(bootCoalesceTimerId);
      bootCoalesceTimerId = null;
      renderScheduled = false;
    }
  }

  // Merge cross-frame startup snapshot notifications into one render during the initial boot window.
  if (bootCoalesceActive && Date.now() < bootCoalesceDeadline) {
    if (bootCoalesceTimerId !== null) {
      clearTimeout(bootCoalesceTimerId);
    }
    renderScheduled = true;
    bootCoalesceTimerId = setTimeout(() => {
      bootCoalesceTimerId = null;
      renderScheduled = false;
      if (typeof requestAnimationFrame === 'function') {
        renderRafId = requestAnimationFrame(() => {
          renderRafId = null;
          flushStateUpdate();
        });
      } else {
        flushStateUpdate();
      }
    }, BOOT_COALESCE_DELAY_MS);
    return;
  }

  bootCoalesceActive = false;
  if (renderScheduled) return;
  renderScheduled = true;
  renderRafId = requestAnimationFrame(() => {
    renderScheduled = false;
    renderRafId = null;
    flushStateUpdate();
  });
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('pointerdown', endBootCoalescingAndFlush, { passive: true, capture: true });
  window.addEventListener('keydown', endBootCoalescingAndFlush, { passive: true, capture: true });
}

// Unified ARIA modal dialog keyboard & Escape stack controller
registerModalDismissHandler('preview-signup', () => {
  store.closePreviewSignUpPrompt();
  return true;
});
registerModalDismissHandler('landing-auth', () => {
  const mod = loadedModal('landing_auth');
  return mod?.handleLandingAuthEscape ? mod.handleLandingAuthEscape() : handleWelcomeAuthEscape();
});
registerModalDismissHandler('reward', () => {
  const mod = loadedModal('reward');
  if (mod?.dismissRewardModal) return mod.dismissRewardModal();
  store.closeReward();
  return true;
});
registerModalDismissHandler('feedback-notice', () => {
  const mod = loadedModal('feedback_notice');
  if (mod?.dismissFeedbackNoticeModal) return mod.dismissFeedbackNoticeModal();
  store.closeNotice();
  return true;
});
registerModalDismissHandler('parent-lock', () => {
  const mod = loadedModal('parent_lock');
  if (mod?.closeParentModal) {
    mod.closeParentModal();
  } else {
    window.dispatchEvent(new CustomEvent('close-parent-lock'));
  }
  return true;
});
registerModalDismissHandler('household-link', () => {
  const mod = loadedModal('household_link');
  if (mod?.closeHouseholdModal) return mod.closeHouseholdModal();
  window.dispatchEvent(new CustomEvent('close-household-modal'));
  return true;
});
registerModalDismissHandler('pet-selection', () => {
  const modal = store.getState().petSelectionModal;
  if (!modal || !modal.isOpen || modal.type === 'starter') {
    return false;
  }
  store.closePetSelectionModal();
  return true;
});
registerModalDismissHandler('pet-locker', () => {
  store.closePetLockerModal();
  return true;
});
registerModalDismissHandler('mystery-surprise', () => {
  store.closeMysterySurprise();
  return true;
});
registerModalDismissHandler('gift-crate', () => {
  if (typeof window.closeGiftCrateModal === 'function') {
    window.closeGiftCrateModal();
  } else {
    store.state.activeUnboxingCrateId = null;
    store.notify();
  }
  return true;
});
registerModalDismissHandler('lazy-modal-fallback', () => closeModalFallback(activeFallbackModalKey));
setFallbackEscapeHandler(() => {
  closeSyncStatusPopover();
  if (store.getState().liveRex?.isOpen) {
    store.toggleLiveRexModal(false);
    stopRex();
  }
});
initModalDialogA11y();

// Initial Listeners & Store Subscription
// Capture early beforeinstallprompt/appinstalled synchronously so deferring
// installPrompt.js past first paint never drops browser install eligibility.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('beforeinstallprompt', (event) => {
    if (window.__lhInstallPromptInitialized) return;
    if (typeof event?.preventDefault === 'function') {
      event.preventDefault();
    }
    window.__lhEarlyInstallPromptEvent = event;
  });
  window.addEventListener('appinstalled', () => {
    if (window.__lhInstallPromptInitialized) return;
    window.__lhEarlyInstallPromptEvent = null;
    window.__lhEarlyAppInstalled = true;
  });
}
deferAnalyticsUntilPostPaint();
store.setCloudBootstrapHandler(() => {
  cloudBootstrapTriggered = true;
  return bootstrapCloudServices();
});
flushQueuedErrors();
initTactileSoundEngine();
function recordAppMounted() {
  let appMountMs = 0;
  if (typeof window !== 'undefined') {
    window.__LH_APP_MOUNTED__ = true;
    if (window.__LH_STALL_TIMER__) {
      clearTimeout(window.__LH_STALL_TIMER__);
      window.__LH_STALL_TIMER__ = null;
    }
    const now = window.performance?.now?.();
    appMountMs = Number.isFinite(now) ? Math.round(now) : 0;
  }
  recordedAppMountMs = appMountMs;
}
function initDeferredBackgroundServices() {
  if (deferredBackgroundServicesScheduled) return;
  deferredBackgroundServicesScheduled = true;

  import('./pwa/installPrompt.js')
    .then(({ initInstallPromptCapture }) => initInstallPromptCapture())
    .catch((err) => ignoreExpectedError('pwa_install_prompt_lazy_load_failed', err));

  enableAndLoadAnalytics().then((mod) => {
    mod?.initAnalytics?.();
    mod?.initStartupTelemetry?.();
    if (recordedAppMountMs !== null) {
      mod?.markAppMounted?.({ appMountMs: recordedAppMountMs });
    }
  });

  Promise.all([
    import('./services/rewardAnimationService.js').then(({ initRewardAnimations }) => initRewardAnimations()),
    import('./services/parentNotifyService.js').then(({ initParentNotifications }) => initParentNotifications()),
    import('./services/rumService.js').then(({ initRum }) => initRum())
  ]).catch((err) => {
    reportError(err, { service: 'main', op: 'initDeferredServices' });
  });

  // Offline support: vite-plugin-pwa service worker (see vite.config.js).
  import('./pwa/registerServiceWorker.js')
    .then(({ registerServiceWorker }) => registerServiceWorker())
    .catch((err) => ignoreExpectedError('pwa_sw_register_lazy_load_failed', err));
}
window.addEventListener('open-household-modal', (ev) => {
  if (!store.isParentUnlocked()) return;
  ev.stopImmediatePropagation?.();
  if (store.getState().activeView !== 'admin') {
    store.navigate('admin');
  }
  import('./views/ParentPortalView.js')
    .then(({ focusHouseholdDevicesHub }) => {
      if (typeof focusHouseholdDevicesHub === 'function') {
        focusHouseholdDevicesHub();
      }
    })
    .catch((err) => {
      reportError(err, { service: 'main', op: 'focusHouseholdDevicesHub' });
    });
});
initLazyModalEventBridges(renderApp);
store.subscribe(handleStateUpdate);
subscribePwaUpdate((pwaState) => {
  if (isColdLoadWindow && pwaState?.updateReady && !pwaState.dismissed && !pwaState.isApplying && !pwaState.error) {
    const state = store.getState();
    const boundaryCtx = getPwaUpdateBoundaryContext(state, {
      canonicalView: resolveCanonicalView(state?.activeView || 'dashboard'),
      isInOnboarding: isActiveOnboardingStep(state?.householdSetupStep)
    });
    tryApplyPendingUpdateAtSafeBoundary(boundaryCtx);
  }
  handleStateUpdate(store.getState(), new Set(['pwa', 'header']));
});
applyReadingFontMode();
// Calm Motion is per device: the OS setting by default, the header toggle overrides it.
applyCalmMotionClass();
subscribeCalmMotion((reduced) => syncModelViewerMotion(app, reduced));
watchOsReducedMotion(() => store.notify(['reducedMotion', 'header']));

// Immediately notify the shell when browser connectivity changes so the header sync pill updates right away.
window.addEventListener('offline', () => {
  store.notify(['connectivity', 'sync', 'header']);
});

window.addEventListener('online', () => {
  store.notify(['connectivity', 'sync', 'header']);
});

// Flush any coalesced localStorage write immediately on tab backgrounding/unload,
// even if Stage-2 cloudBootstrap has not finished loading yet or the device is offline.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    store.flushPendingLocalSave();
  }
});

window.addEventListener('pagehide', () => {
  store.flushPendingLocalSave();
});

function hasStaleOnboardingHash(hash = (typeof window !== 'undefined' ? window.location?.hash : '')) {
  let rawHash = String(hash || '').trim().toLowerCase();
  if (!rawHash) return false;
  try {
    rawHash = decodeURIComponent(rawHash);
  } catch (err) {
    ignoreExpectedError('malformed URI component in location hash', err);
  }
  const normalized = rawHash.replace(/^#+/, '').replace(/^\/+/, '');
  return normalized === 'onboarding' ||
    normalized.startsWith('onboarding/') ||
    normalized.startsWith('onboarding?') ||
    normalized.startsWith('onboarding&');
}

// Some flows set store.state.activeView directly (sign-out, household setup, the locked
// portal fallback in the render switch) instead of calling store.navigate(). After each
// render, bring the address bar and document.title back in line with the screen shown,
// replacing the history entry so Back doesn't revisit a screen that was never shown.
function syncUrlAndTitleWithView() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const state = store.getState();
  const activeView = state.activeView;
  const isDirectPreview = isPreviewableView(activeView) || DANCE_PARTY_VIEW_NAMES.includes(activeView);
  if ((!state.isAuthenticated || !state.isHouseholdConfigured) && !FRIDGE_VIEW_NAMES.includes(activeView) && !isDirectPreview) {
    return;
  }
  const isPendingHandoff = Boolean(state.isHouseholdConfigured) && (state.pendingHouseholdHandoff === true || state.householdSetupStep === 'handoff');
  if (state.householdSetupStep === 'handoff' || isPendingHandoff) {
    return;
  }
  const canonical = resolveCanonicalView(activeView);
  if (
    resolveRouteFromUrl() !== canonical ||
    document.title !== formatDocumentTitle(canonical) ||
    hasStaleOnboardingHash(window.location?.hash)
  ) {
    store._syncBrowserRoute(activeView, { historyMode: 'replace' });
  }
}

// Centralized Route Resolver for all 16 canonical paths and legacy shortcuts
function resolveRouteFromUrl() {
  if (typeof window === 'undefined') return null;
  return resolveRouteFromLocation(window.location.pathname || '', window.location.hash || '');
}

function resolveOnboardingStepFromUrl() {
  if (typeof window === 'undefined') return null;
  let rawHash = (window.location.hash || '').toLowerCase();
  try {
    rawHash = decodeURIComponent(rawHash);
  } catch (err) {
    ignoreExpectedError('malformed URI component in location hash', err);
  }
  rawHash = rawHash.replace(/^#+/, '').replace(/^\/+/, '');
  const hash = rawHash.split('?')[0].split('&')[0].split('#')[0].replace(/\/+$/, '');
  if (hash === 'onboarding/auth') return 'auth';
  if (hash === 'onboarding/choice') return 'choice';
  if (hash === 'onboarding/create') return 'create';
  if (hash === 'onboarding/join') return 'join';
  return null;
}

// A tablet switched to fridge mode (Parent Portal setting) opens straight to the Fridge Display when landing on /.
const initialOnboardingStep = resolveOnboardingStepFromUrl();
const initialRoute = (isFridgeMode() && resolveRouteFromUrl() === 'dashboard')
  ? 'fridge'
  : (resolveRouteFromUrl() || (isFridgeMode() ? 'fridge' : null));
if (initialRoute && !initialOnboardingStep) {
  const st = store.getState();
  if ((!st.isAuthenticated || !st.isHouseholdConfigured) && isPreviewableView(initialRoute)) {
    store.enterPreviewMode(initialRoute);
    store._syncBrowserRoute(store.getState().activeView, { historyMode: 'replace' });
  } else {
    store.navigate(initialRoute, { historyMode: 'replace' });
  }
} else if (!initialOnboardingStep) {
  store._syncBrowserRoute(store.getState().activeView, { historyMode: 'replace' });
}

window.addEventListener('popstate', () => {
  isHandlingPopState = true;
  try {
    const state = store.getState();
    const onboardingStep = resolveOnboardingStepFromUrl();
    if (onboardingStep && (!state.isAuthenticated || !state.isHouseholdConfigured)) {
      const hasParent = Boolean(state.household?.parentUser?.uid);
      const safeStep = (onboardingStep === 'choice' || onboardingStep === 'create') && !hasParent
        ? 'auth'
        : onboardingStep;
      if (state.householdSetupStep !== safeStep) {
        store.setHouseholdSetupStep(safeStep);
      }
      return;
    }
    const route = resolveRouteFromUrl();
    if (route) {
      store.navigate(route, { historyMode: 'none' });
    }
  } finally {
    isHandlingPopState = false;
  }
});

function getPendingEntryStylesheet() {
  if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return null;
  const link = document.querySelector('link[data-lh-entry-css], link[rel="stylesheet"][href*="assets/index-"][href$=".css"]');
  if (!link || link.media !== 'print') return null;
  if (link.sheet) {
    link.media = 'all';
    return null;
  }
  return link;
}

function waitForEntryStylesheet(link, timeoutMs = 2500) {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      link.removeEventListener('load', done);
      link.removeEventListener('error', done);
      if (link.media === 'print') link.media = 'all';
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    link.addEventListener('load', done, { once: true });
    link.addEventListener('error', done, { once: true });
    if (link.media !== 'print' || link.sheet) done();
  });
}

const DEFERRED_GOOGLE_FONT_SPECS = [
  { metaName: 'lh-google-fonts-text', linkId: 'lh-google-fonts-text-css' },
  { metaName: 'lh-google-fonts-icons', linkId: 'lh-google-fonts-icons-css' }
];
let deferredGoogleFontsInjected = false;
let deferredGoogleFontsScheduled = false;

/** Injects Google Fonts stylesheets once from deferred <meta> tags after initial mount and load. */
function loadDeferredGoogleFonts() {
  if (typeof document === 'undefined' || !document.head) return false;
  if (deferredGoogleFontsInjected) return true;
  let injectedAny = false;
  for (const { metaName, linkId } of DEFERRED_GOOGLE_FONT_SPECS) {
    if (document.getElementById(linkId)) {
      injectedAny = true;
      continue;
    }
    const meta = document.querySelector?.(`meta[name="${metaName}"]`);
    const href = meta?.getAttribute?.('content')?.trim();
    if (!href || href.startsWith('%')) continue;
    try {
      const link = document.createElement('link');
      link.id = linkId;
      link.rel = 'stylesheet';
      link.href = href;
      document.head.appendChild(link);
      injectedAny = true;
    } catch (err) {
      console.warn('[fonts] could not inject deferred Google Fonts:', err?.message || err);
    }
  }
  if (injectedAny) {
    deferredGoogleFontsInjected = true;
  }
  return injectedAny;
}

function scheduleDeferredGoogleFonts() {
  if (deferredGoogleFontsScheduled) return;
  deferredGoogleFontsScheduled = true;
  scheduleOnLoadOrIdle(() => loadDeferredGoogleFonts());
}

function onInitialRenderComplete() {
  initialRenderCompleted = true;
  scheduleAfterFirstPaint(() => {
    // Stage 2: Post-Paint Session-Gated Cloud Bootstrap (Firebase Auth + Firestore Real-Time Sync)
    if (isOAuthRedirectPending()) {
      ensureCloudBootstrapTriggered();
    } else if (shouldAutoBootstrapCloudServices(store.getState())) {
      scheduleOnIdle(() => ensureCloudBootstrapTriggered(), 200);
    }

    // Defer non-critical background services until after first paint and window.load/idle
    scheduleOnLoadOrIdle(() => initDeferredBackgroundServices());

    // Defer Google Fonts until after mount/load (and after LandingAuthModal settles on unauthenticated loads)
    if (!deferCloudBootstrapForLandingAuth || loadedModal('landing_auth') || modalLoadFailed('landing_auth')) {
      scheduleDeferredGoogleFonts();
    }
  });
}

// Stage 1: Initial Shell / Dashboard Render (from localStorage, before cloud SDKs download)
// The shared live regions (polite + assertive, src/utils/liveAnnouncer.js) go in first, so
// they are already in the page when the first announcement is written (screen readers ignore
// text put into a region inserted at the same moment).
// Signed-out visitors get cloud services once the sign-in UI is on screen, so a
// Google tap is never held up by a download (which would block the popup).
function scheduleCloudBootstrap() {
  scheduleAfterFirstPaint(ensureCloudBootstrapTriggered);
}

const startupState = store.getState();
const startupOnboardingStep = getEffectiveOnboardingStep(startupState);
const deferCloudBootstrapForLandingAuth = !isOAuthRedirectPending() &&
  (!startupState.isAuthenticated || !startupState.isHouseholdConfigured) &&
  !isExistingActiveHousehold(startupState) &&
  !FRIDGE_VIEW_NAMES.includes(startupState.activeView) &&
  !isPreviewableView(startupState.activeView) &&
  !DANCE_PARTY_VIEW_NAMES.includes(startupState.activeView);
const needsPostLoginOnboardingAtBoot = (
  deferCloudBootstrapForLandingAuth ||
  (startupState.isHouseholdConfigured && startupState.pendingHouseholdHandoff === true)
) && startupOnboardingStep !== 'auth';

ensureRouteAnnouncer();
lastRenderedView = startupState.activeView;
cancelScheduledRender();
const pendingEntryCss = getPendingEntryStylesheet();
if (pendingEntryCss) {
  entryStylesReady = false;
  if (needsPostLoginOnboardingAtBoot) {
    requestModal('landing_auth', () => {
      if (entryStylesReady) {
        renderApp();
        if (loadedModal('landing_auth') || modalLoadFailed('landing_auth')) {
          scheduleCloudBootstrap();
          scheduleAfterFirstPaint(scheduleDeferredGoogleFonts);
        }
      }
    });
  }
  waitForEntryStylesheet(pendingEntryCss).then(() => {
    entryStylesReady = true;
    cancelScheduledRender();
    lastRenderedView = store.getState().activeView;
    renderApp();
    recordAppMounted();
    onInitialRenderComplete();
  });
} else {
  entryStylesReady = true;
  renderApp();
  recordAppMounted();
  onInitialRenderComplete();
}

// A returning Google redirect normally settles in a second or two (firebaseAuthService clears
// the flag). If the network hangs, don't leave a parent on "Completing Google Sign-In..." for
// the flag's whole 5-minute lifetime: after 20 seconds go back to the sign-in screen.
if (isOAuthRedirectPending()) {
  setTimeout(() => {
    if (isOAuthRedirectPending()) {
      clearOAuthRedirectPending();
      store.notify();
    }
  }, 20000);
}

// Family calendar "get ready" chores (shared/calendarPrep.js), refreshed every 30 minutes
// once a household is configured with a sync code.
if (startupState.isHouseholdConfigured && startupState.household?.syncCode) {
  startFamilyCalendarSync();
}

// Expose Live Rex Companion Service & Firebase Storage Service on window via lazy proxies
// so console helpers work without pulling heroAgentService or firebase/storage into cold start.
if (typeof window !== 'undefined') {
  window.talkToRex = async (...args) => {
    const { talkToRex } = await import('./services/heroAgentService.js');
    return talkToRex(...args);
  };
  window.playRexVoice = async (...args) => {
    const { playRexVoice } = await import('./services/heroAgentService.js');
    return playRexVoice(...args);
  };

  let storageServiceCache = null;
  window.firebaseStorage = new Proxy({}, {
    get(_target, prop) {
      if (storageServiceCache) {
        const val = storageServiceCache[prop];
        return typeof val === 'function' ? val.bind(storageServiceCache) : val;
      }
      if (prop === 'then') return undefined;
      return async (...args) => {
        const { firebaseStorageService } = await import('./services/firebaseStorageService.js');
        storageServiceCache = firebaseStorageService;
        const fn = firebaseStorageService[prop];
        if (typeof fn === 'function') return fn.apply(firebaseStorageService, args);
        return fn;
      };
    }
  });
}

