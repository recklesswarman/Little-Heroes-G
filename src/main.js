import './styles/index.css';
import { store } from './state/store.js';
import { captureFieldDrafts, restoreFieldDrafts } from './utils/fieldDrafts.js';
import { initTactileSoundEngine } from './audio/sfx.js';
import { bootstrapCloudServices } from './services/cloudBootstrap.js';
import { preloadDeferredCatalogs } from './state/storeCatalogs.js';

// Layout Components (always-visible shell only; modals & widgets load lazily via modalRegistry)
import { renderTopHeader, attachTopHeaderListeners } from './components/TopHeader.js';
import { renderBottomNav, attachBottomNavListeners } from './components/BottomNav.js';
import {
  loadedModal,
  loadModal,
  requestModal,
  modalLoadFailed,
  initLazyModalEventBridges,
  renderLiveRexShellPlaceholder,
  attachLiveRexShellListener
} from './components/modalRegistry.js';
import { stopRex, warmUpVoiceEngine } from './services/voiceService.js';
import { ensureModelViewerIfUsed } from './utils/modelViewerLoader.js';
import { ensureAndikaIfUsed, ensureAtkinsonHyperlegible } from './utils/readingFontLoader.js';
import { applyModelTints } from './utils/modelViewerTint.js';

// Views
import { renderDashboardView, attachDashboardListeners } from './views/DashboardView.js';
// Every other screen loads on first use (see views/viewRegistry.js).
import { loadedView, loadView, viewLoadFailed, renderViewLoading } from './views/viewRegistry.js';
import { FRIDGE_VIEW_NAMES } from './views/fridgeViewNames.js';
import { isFridgeMode } from './services/fridgeModeService.js';
import { startFamilyCalendarSync } from './services/familyCalendarService.js';
import { registerServiceWorker } from './pwa/registerServiceWorker.js';
import { destroyActiveCanvas } from './utils/activeViewCanvasRegistry.js';
import { isExistingActiveHousehold } from './utils/householdHeuristics.js';

const app = document.getElementById('app');

let lastActiveViewForBattleCleanup = null;
let lastActiveViewForDancePartyCleanup = null;
let lastActiveViewForDinoWorkoutCleanup = null;
let lastActiveViewForPetSanctuaryCleanup = null;

// 'pet_sanctuary' is reached under several aliases (see the view switch below) --
// keep this list in sync with that case so the leave-check doesn't false-positive.
const PET_SANCTUARY_VIEW_NAMES = ['pet_sanctuary', 'pet-sanctuary', 'pet_pen', 'pet-pen', 'evolution'];
const DANCE_PARTY_VIEW_NAMES = ['dance_party', 'teamwork-preview', 'teamwork_preview', '/teamwork-preview', '/teamwork_preview'];
const BATTLE_VIEW_NAMES = ['battle', 'ar_battle', 'dental_battle', 'boost', '/boost'];

// Every view/modal is a full app.innerHTML replace with no DOM diffing, so a
// re-render triggered by anything unrelated to the field the user is
// actively editing (a remote household sync, a background timer, another
// button elsewhere on the same screen) would otherwise destroy and recreate
// the focused <input>/<textarea> from its static template value, silently
// discarding whatever the user had just typed and dropping focus. Capture
// the in-progress edit before the replace and restore it into the freshly
// rendered element (by id) afterward so typing survives any re-render that
// happens to land mid-edit.
function escapeAttrSelectorValue(value) {
  const str = String(value);
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(str);
  }
  return str.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function buildDeterministicControlSelector(el) {
  const attrs = el.attributes ? Array.from(el.attributes) : [];
  const dataAttrs = attrs
    .filter((a) => a.name.startsWith('data-') && a.name !== 'data-aria-tab-keyboard-bound')
    .sort((a, b) => a.name.localeCompare(b.name));
  if (dataAttrs.length === 0) return null;
  const tag = (el.tagName || '').toLowerCase();
  const attrParts = dataAttrs
    .map((a) => `[${a.name}="${escapeAttrSelectorValue(a.value)}"]`)
    .join('');
  return `${tag}${attrParts}`;
}

function isAriaControlElement(el) {
  if (!el || typeof el.getAttribute !== 'function') return false;
  const role = el.getAttribute('role');
  if (role === 'tab' || role === 'switch') return true;
  if (el.hasAttribute('aria-pressed') || el.hasAttribute('aria-current')) return true;
  if (el.hasAttribute('data-nav-id')) return true;
  return false;
}

function captureFocusedFieldState() {
  const el = document.activeElement;
  if (!el || !app.contains(el)) return null;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') {
    if (!el.id) return null;
    return {
      kind: 'field',
      id: el.id,
      value: el.value,
      selectionStart: el.selectionStart,
      selectionEnd: el.selectionEnd
    };
  }
  if (isAriaControlElement(el)) {
    if (el.id) {
      return { kind: 'control', id: el.id };
    }
    const selector = buildDeterministicControlSelector(el);
    if (selector) {
      return { kind: 'control', selector };
    }
  }
  return null;
}

function restoreFocusedFieldState(saved) {
  if (!saved) return;
  if (saved.kind === 'control') {
    let target = null;
    if (saved.id) {
      target = document.getElementById(saved.id);
    } else if (saved.selector) {
      try {
        target = app.querySelector(saved.selector);
      } catch {
        target = null;
      }
    }
    if (!target || target.disabled) return;
    try {
      target.focus({ preventScroll: true });
    } catch {
      target.focus();
    }
    return;
  }

  const el = document.getElementById(saved.id);
  if (!el || (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA')) return;
  el.value = saved.value;
  try {
    el.setSelectionRange(saved.selectionStart, saved.selectionEnd);
  } catch {
    // Some input types (e.g. number, email) don't support selection ranges
  }
  el.focus();
}

// Fetches a screen's script, then renders again (whatever screen is current by then). A failed
// fetch renders the retry card from renderViewLoading().
const viewsAwaitingRender = new Set();
function requestView(key) {
  if (viewLoadFailed(key) || viewsAwaitingRender.has(key)) return;
  viewsAwaitingRender.add(key);
  loadView(key)
    .then(
      () => {
        try { sessionStorage.removeItem('lh_preload_reload'); } catch {}
      },
      (err) => console.warn(`Couldn't load the ${key} screen:`, err)
    )
    .finally(() => {
      viewsAwaitingRender.delete(key);
      renderApp();
    });
}

if (app) {
  app.addEventListener('click', (e) => {
    const retry = e.target?.closest?.('[data-view-retry]');
    if (!retry) return;
    const key = retry.getAttribute('data-view-retry');
    loadView(key).catch(() => {}); // clears the failure, so the render below waits for it
    renderApp();
  });
}

// After a new release, a tab still running the old build can ask for a screen file that no
// longer exists. Vite reports that here; reload once to pick up the new build.
window.addEventListener('vite:preloadError', (event) => {
  try {
    if (sessionStorage.getItem('lh_preload_reload') === '1') return;
    sessionStorage.setItem('lh_preload_reload', '1');
  } catch {
    return;
  }
  event.preventDefault();
  window.location.reload();
});

function renderApp() {
  try {
    _renderAppInternal();
  } catch (renderErr) {
    console.error('Fatal renderApp error:', renderErr);
    if (app) {
      app.innerHTML = `
        <div class="min-h-screen bg-slate-950 flex flex-col items-center justify-center p-6 text-center select-none font-body text-white">
          <div class="text-5xl mb-4">🦖</div>
          <h2 class="text-xl font-black mb-2">Rex Needs a Quick Breath!</h2>
          <p class="text-sm text-slate-400 mb-4 max-w-sm">Something stumbled while loading this screen. Tap below to reload.</p>
          <div class="flex gap-3">
            <button onclick="window.location.reload()" class="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black px-4 py-2 rounded-xl text-sm cursor-pointer">
              Reload Screen
            </button>
            <button onclick="window.forceAppHardRefresh()" class="bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold px-4 py-2 rounded-xl text-sm border border-slate-700 cursor-pointer">
              Clear Cache & Reset
            </button>
          </div>
        </div>
      `;
    }
  }
}

function _renderAppInternal() {
  // Capture once per render, before any of the branches below replace
  // app.innerHTML -- there are three separate replacement points (the auth
  // splash, the landing/auth wall, and the main app shell) and any of them
  // can fire while the user is mid-edit on a text field (e.g. typing a
  // household join code on the landing screen while Firebase auth state
  // resolves in the background).
  const savedFocusedField = captureFocusedFieldState();
  const savedFieldDrafts = captureFieldDrafts(app);

  // Stop any canvas-backed view's requestAnimationFrame loop from the
  // previous render before tearing down/rebuilding app.innerHTML below --
  // innerHTML alone removes the DOM node but not the running RAF loop.
  destroyActiveCanvas();

  const state = store.getState();
  const activeView = state.activeView;

  // Fridge Display (#fridge): a full-screen family board with its own refresh loop. It
  // needs no sign-in on the Pi (it reads /api/fridge/snapshot), so it comes before the
  // auth wall, and it is not rebuilt on every store change.
  if (FRIDGE_VIEW_NAMES.includes(activeView)) {
    const fridge = loadedView('fridge');
    if (!fridge) {
      app.innerHTML = renderViewLoading('fridge');
      requestView('fridge');
    } else if (!document.getElementById('fridge-display-root')) {
      app.innerHTML = fridge.renderFridgeDisplayView();
      fridge.attachFridgeDisplayListeners();
    }
    return;
  }
  loadedView('fridge')?.stopFridgeDisplay();

  // The AR Toothbrush Battle keeps its countdown timer, rhythm music and
  // camera/mic sensors running in module-level state that isn't tied to the
  // Battle view's DOM (see BattleView.js's stopBattleSensorsAndTimers). If the
  // player navigates away without tapping Quit, none of that stops on its
  // own -- the timer keeps ticking and the music keeps playing behind
  // whatever screen they're now on. Catch that the instant we're about to
  // render a different view.
  const wasOnBattleView = BATTLE_VIEW_NAMES.includes(lastActiveViewForBattleCleanup);
  const isLeavingBattleView = wasOnBattleView && !BATTLE_VIEW_NAMES.includes(activeView);
  if (isLeavingBattleView) {
    loadedView('battle')?.abandonBattleIfRunning();
  }
  lastActiveViewForBattleCleanup = activeView;

  // Same problem as the Battle view above, for the other views that run
  // their own setInterval timers (and in Dance Party's case, music/sound)
  // outside the destroyActiveCanvas() registry: left running, they either
  // waste CPU behind the new screen or -- for the expedition timer -- fire
  // a surprise store.notify() (full app re-render) while the player is
  // somewhere else entirely.
  const wasOnDancePartyView = DANCE_PARTY_VIEW_NAMES.includes(lastActiveViewForDancePartyCleanup);
  const isLeavingDancePartyView = wasOnDancePartyView && !DANCE_PARTY_VIEW_NAMES.includes(activeView);
  if (isLeavingDancePartyView) {
    loadedView('dance_party')?.abandonDancePartyIfRunning();
  }
  lastActiveViewForDancePartyCleanup = activeView;

  const isLeavingDinoWorkoutView = lastActiveViewForDinoWorkoutCleanup === 'dino_workout' && activeView !== 'dino_workout';
  if (isLeavingDinoWorkoutView) {
    loadedView('dino_workout')?.abandonDinoWorkoutIfRunning();
  }
  lastActiveViewForDinoWorkoutCleanup = activeView;

  const wasOnPetSanctuaryView = PET_SANCTUARY_VIEW_NAMES.includes(lastActiveViewForPetSanctuaryCleanup);
  const isLeavingPetSanctuaryView = wasOnPetSanctuaryView && !PET_SANCTUARY_VIEW_NAMES.includes(activeView);
  if (isLeavingPetSanctuaryView) {
    loadedView('pet_sanctuary')?.abandonPetSanctuaryExpeditionIfRunning();
  }
  lastActiveViewForPetSanctuaryCleanup = activeView;

  // Check if this device has been revoked by a household parent
  const myDeviceId = (typeof localStorage !== 'undefined') ? localStorage.getItem('stitch_device_id') : null;
  const isRevoked = Boolean(
    state.isDeviceRevoked === true ||
    (myDeviceId && (
      state.devices?.[myDeviceId]?.revoked === true ||
      (Array.isArray(state.revokedDeviceIds) && state.revokedDeviceIds.includes(myDeviceId))
    ))
  );

  // Auto-heal active household devices if valid household signals exist locally AND not revoked
  const isExistingHouseholdDevice = !isRevoked && isExistingActiveHousehold(state);
  const isInOnboardingFlow = state.householdSetupStep === 'choice' || state.householdSetupStep === 'create' || state.householdSetupStep === 'join';

  if ((!state.isAuthenticated || !state.isHouseholdConfigured) && isExistingHouseholdDevice && !isInOnboardingFlow) {
    state.isAuthenticated = true;
    state.isHouseholdConfigured = true;
    state.householdSetupStep = 'ready';
    if (!state.household.syncCode || state.household.syncCode.trim().length < 4) {
      state.household.syncCode = (state.household?.syncCode || '').trim().toUpperCase() || 'HERO-8842';
    }
  } else if (isRevoked) {
    state.isAuthenticated = false;
    state.isHouseholdConfigured = false;
    state.householdSetupStep = 'auth';
    state.isDeviceRevoked = true;
    if (state.household) {
      state.household.syncCode = '';
    }
  }

  // Auth Readiness Gate:
  // If user is unauthenticated and Firebase Auth is still asynchronously checking cached
  // Google sessions / redirect results, display a momentary Rex loading splash instead of
  // prematurely flashing the Google Login landing modal.
  if ((!state.isAuthenticated || !state.isHouseholdConfigured) && !state.isAuthReady && isCloudAuthExpected) {
    // Prefetch LandingAuthModal in the background so it renders immediately when isAuthReady flips
    loadModal('landing_auth').catch(() => {});
    app.innerHTML = `
      <div class="min-h-screen bg-slate-950 flex flex-col items-center justify-center p-6 text-center select-none animate-fade-in font-body">
        <div class="relative mb-5">
          <div class="w-20 h-20 sm:w-24 sm:h-24 rounded-3xl bg-linear-to-br from-primary via-emerald-500 to-teal-400 p-1 shadow-xl shadow-primary/30 flex items-center justify-center animate-bounce">
            <span class="text-4xl sm:text-5xl" role="img" aria-label="Rex">🦖</span>
          </div>
          <span class="absolute -bottom-2 -right-2 bg-amber-400 text-slate-950 font-headline font-black text-[10px] px-2.5 py-0.5 rounded-full border-2 border-slate-900 shadow-sm">
            CONNECTING
          </span>
        </div>
        <h2 class="font-headline text-xl sm:text-2xl font-black text-white tracking-tight">
          Opening Little Hero Adventures...
        </h2>
        <p class="text-xs sm:text-sm text-slate-400 mt-1 font-bold max-w-xs">
          Waking up Rex and restoring your family headquarters...
        </p>
        <div class="mt-6 w-32 h-1.5 bg-surface-container-highest rounded-full overflow-hidden">
          <div class="h-full bg-linear-to-r from-primary to-emerald-400 rounded-full animate-pulse w-full"></div>
        </div>
      </div>
    `;
    restoreFocusedFieldState(savedFocusedField);
    return;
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
    activeView === 'learn' ||
    activeView === '/learn' ||
    DANCE_PARTY_VIEW_NAMES.includes(activeView)
  );

  if ((!state.isAuthenticated || !state.isHouseholdConfigured) && !isDirectPreview) {
    const landingAuth = loadedModal('landing_auth');
    if (!landingAuth) {
      // The sign-in screen is its own file. If it can't be fetched (offline on a device
      // that never loaded it), say so instead of spinning forever.
      const landingFailed = modalLoadFailed('landing_auth');
      app.innerHTML = `
        <div class="min-h-screen bg-slate-950 flex flex-col items-center justify-center p-6 text-center select-none animate-fade-in font-body">
          <div class="text-5xl mb-3 ${landingFailed ? '' : 'animate-bounce'}" role="img" aria-label="Rex">🦖</div>
          <h2 class="font-headline text-xl font-black text-white tracking-tight">${landingFailed ? "Can't open sign-in right now" : 'Opening Little Hero Adventures...'}</h2>
          ${landingFailed ? `
            <p class="text-sm text-slate-300 mt-2 max-w-xs">Check the internet connection. Sign-in opens by itself when the connection is back.</p>
            <button id="landing-retry-btn" type="button" class="mt-4 min-h-[44px] px-5 py-2 rounded-xl bg-primary text-on-primary font-headline font-black text-sm">Try again</button>
          ` : ''}
        </div>
      `;
      document.getElementById('landing-retry-btn')?.addEventListener('click', () => {
        window.location.reload();
      });
      requestModal('landing_auth', renderApp);
      restoreFocusedFieldState(savedFocusedField);
      return;
    }
    app.innerHTML = `
      <div class="min-h-screen bg-background text-on-surface flex flex-col font-body selection:bg-primary selection:text-on-primary">
        ${landingAuth.renderLandingAuthModal()}
      </div>
    `;
    landingAuth.attachLandingAuthModalListeners();
    restoreFocusedFieldState(savedFocusedField);
    return;
  }

  let mainContent = '';
  let attachViewListeners = () => {};
  ensureViewDataListeners(activeView);
  // A screen that isn't loaded yet shows a loading card and renders again when it arrives.
  const lazyView = (key, renderName, attachName) => {
    const mod = loadedView(key);
    if (mod) return { mainContent: mod[renderName](), attachViewListeners: mod[attachName] };
    requestView(key);
    return { mainContent: renderViewLoading(key), attachViewListeners: () => {} };
  };

  switch (activeView) {
    case 'dashboard':
      mainContent = renderDashboardView();
      attachViewListeners = attachDashboardListeners;
      break;
    case 'quest_map':
    case 'adventures_map':
    case 'world_map':
    case 'adventure_map':
    case 'learn':
    case '/learn':
      ({ mainContent, attachViewListeners } = lazyView('world_map', 'renderWorldAdventureMapView', 'attachWorldAdventureMapListeners'));
      break;
    case 'pet_sanctuary':
    case 'pet-sanctuary':
    case 'pet_pen':
    case 'pet-pen':
      ({ mainContent, attachViewListeners } = lazyView('pet_sanctuary', 'renderPetSanctuaryView', 'attachPetSanctuaryListeners'));
      break;
    case 'dino_workout':
      ({ mainContent, attachViewListeners } = lazyView('dino_workout', 'renderDinoWorkoutView', 'attachDinoWorkoutListeners'));
      break;
    case 'pet_roster':
      store.state.activeView = 'pet_sanctuary';
      store.getPetSanctuaryState().activeDrawer = 'roster';
      ({ mainContent, attachViewListeners } = lazyView('pet_sanctuary', 'renderPetSanctuaryView', 'attachPetSanctuaryListeners'));
      break;
    case 'pet_detail':
      ({ mainContent, attachViewListeners } = lazyView('pet_detail', 'renderPetDetailView', 'attachPetDetailListeners'));
      break;
    case 'pet_bath':
      store.state.activeView = 'pet_sanctuary';
      store.getPetSanctuaryState().activeDrawer = 'bath';
      ({ mainContent, attachViewListeners } = lazyView('pet_sanctuary', 'renderPetSanctuaryView', 'attachPetSanctuaryListeners'));
      break;
    case 'pet_locker':
      store.state.activeView = 'pet_sanctuary';
      store.getPetSanctuaryState().activeDrawer = 'wardrobe';
      ({ mainContent, attachViewListeners } = lazyView('pet_sanctuary', 'renderPetSanctuaryView', 'attachPetSanctuaryListeners'));
      break;
    case 'shop':
      ({ mainContent, attachViewListeners } = lazyView('shop', 'renderShopView', 'attachShopListeners'));
      break;
    case 'battle':
    case 'ar_battle':
    case 'dental_battle':
    case 'boost':
    case '/boost':
      ({ mainContent, attachViewListeners } = lazyView('battle', 'renderBattleView', 'attachBattleListeners'));
      break;
    case 'evolution':
      ({ mainContent, attachViewListeners } = lazyView('pet_sanctuary', 'renderPetSanctuaryView', 'attachPetSanctuaryListeners'));
      break;
    case 'dance_party':
    case 'teamwork_preview':
    case 'teamwork-preview':
    case '/teamwork-preview':
    case '/teamwork_preview':
      ({ mainContent, attachViewListeners } = lazyView('dance_party', 'renderDancePartyView', 'attachDancePartyListeners'));
      break;
    case 'profile':
      ({ mainContent, attachViewListeners } = lazyView('profile', 'renderProfileView', 'attachProfileListeners'));
      break;
    case 'hero_hq':
    case 'hero_forge':
    case 'hero-forge':
      ({ mainContent, attachViewListeners } = lazyView('hero_hq', 'renderHeroHQView', 'attachHeroHQListeners'));
      break;
    case 'parent_portal':
      if (!store.isParentUnlocked()) {
        store.state.activeView = 'dashboard';
        mainContent = renderDashboardView();
        attachViewListeners = attachDashboardListeners;
      } else {
        ({ mainContent, attachViewListeners } = lazyView('parent_portal', 'renderParentPortalView', 'attachParentPortalListeners'));
      }
      break;
    case 'bedtime_sanctuary':
    case 'bedtime-sanctuary':
    case 'bedtime_story':
    case 'bedtime-story':
    case 'storybook':
      ({ mainContent, attachViewListeners } = lazyView('bedtime_story', 'renderBedtimeStoryView', 'setupBedtimeStoryListeners'));
      break;
    case 'letters':
    case 'letter_sounds':
      ({ mainContent, attachViewListeners } = lazyView('letter_sounds', 'renderLetterSoundsView', 'attachLetterSoundsListeners'));
      break;
    case 'math_lab':
      ({ mainContent, attachViewListeners } = lazyView('math_lab', 'renderMathLabView', 'attachMathLabListeners'));
      break;
    case 'story_library':
    case 'picture_books':
      ({ mainContent, attachViewListeners } = lazyView('story_library', 'renderStoryLibraryView', 'attachStoryLibraryListeners'));
      break;
    default:
      mainContent = renderDashboardView();
      attachViewListeners = attachDashboardListeners;
      break;
  }

  // Lazy Modal & Widget Resolution (load each modal chunk only when open or triggered)
  const renderLazyModal = (key, isNeeded, renderFnName) => {
    const mod = loadedModal(key);
    if (mod) return mod[renderFnName]();
    if (isNeeded) requestModal(key, renderApp);
    return '';
  };

  const currentHeroId = state.selectedHero?.id || 'hero_1';
  const hasPendingGiftCrate =
    activeView !== 'parent_portal' &&
    typeof store.getGiftCratesForHero === 'function' &&
    store.getGiftCratesForHero(currentHeroId).length > 0;
  const needsGiftCrate = hasPendingGiftCrate || Boolean(state.activeUnboxingCrateId);

  const rewardModalHtml = renderLazyModal('reward', Boolean(state.rewardModal) && activeView !== 'parent_portal', 'renderRewardModal');
  const parentLockHtml = loadedModal('parent_lock')?.renderParentLockModal() || '';
  const householdLinkHtml = loadedModal('household_link')?.renderHouseholdLinkModal() || '';
  const petSelectionHtml = renderLazyModal('pet_selection', Boolean(state.petSelectionModal?.isOpen), 'renderPetSelectionModal');
  const needsOnboardingWizard = !isDirectPreview && Boolean(state.selectedHero) && state.selectedHero.hasCompletedOnboarding !== true;
  const onboardingWizardHtml = isDirectPreview
    ? ''
    : renderLazyModal('onboarding_wizard', needsOnboardingWizard, 'renderOnboardingWizardModal');
  const petLockerHtml = renderLazyModal('pet_locker', Boolean(state.petLockerModal?.isOpen), 'renderPetLockerModal');
  const mysterySurpriseHtml = renderLazyModal('mystery_surprise', Boolean(state.mysterySurprise?.isOpen), 'renderMysterySurpriseModal');
  const hygieneReminderHtml = renderLazyModal('hygiene_reminder', Boolean(state.activeHygieneReminder?.type), 'renderHygieneReminderModal');

  const liveRexMod = loadedModal('live_rex');
  if (!liveRexMod && state.liveRex?.isOpen) {
    requestModal('live_rex', renderApp);
  }
  const isDockedFirstQuestLiveRex = activeView === 'dashboard' && Boolean(store.isOnboardingFirstQuest?.());
  const liveRexHtml = isDockedFirstQuestLiveRex
    ? ''
    : liveRexMod
      ? liveRexMod.renderLiveRexWidget()
      : renderLiveRexShellPlaceholder();

  const giftCrateMod = loadedModal('gift_crate');
  if (!giftCrateMod && needsGiftCrate) {
    requestModal('gift_crate', renderApp);
  }
  const giftCrateWidgetHtml = giftCrateMod ? giftCrateMod.renderGiftCrateWidget() : '';
  const giftCrateModalHtml = giftCrateMod ? giftCrateMod.renderGiftCrateModal() : '';

  // Render Full Application Shell
  app.innerHTML = `
    <div class="min-h-screen bg-background text-on-surface flex flex-col font-body selection:bg-primary selection:text-on-primary">
      ${renderTopHeader()}
      <main class="flex-1 w-full max-w-7xl mx-auto">
        ${mainContent}
      </main>
      ${renderBottomNav()}
      ${rewardModalHtml}
      ${parentLockHtml}
      ${householdLinkHtml}
      ${petSelectionHtml}
      ${onboardingWizardHtml}
      ${petLockerHtml}
      ${mysterySurpriseHtml}
      ${hygieneReminderHtml}
      ${liveRexHtml}
      ${giftCrateWidgetHtml}
      ${giftCrateModalHtml}
    </div>
  `;

  // Attach All Component Listeners (only for loaded modals)
  attachTopHeaderListeners();
  attachBottomNavListeners();
  loadedModal('reward')?.attachRewardModalListeners();
  loadedModal('parent_lock')?.attachParentLockListeners();
  loadedModal('household_link')?.attachHouseholdLinkModalListeners();
  loadedModal('pet_selection')?.attachPetSelectionModalListeners();
  if (!isDirectPreview) loadedModal('onboarding_wizard')?.attachOnboardingWizardModalListeners();
  loadedModal('pet_locker')?.attachPetLockerModalListeners();
  loadedModal('mystery_surprise')?.attachMysterySurpriseModalListeners();
  loadedModal('hygiene_reminder')?.attachHygieneReminderModalListeners();
  if (liveRexMod) {
    liveRexMod.attachLiveRexWidgetListeners();
  } else {
    attachLiveRexShellListener(renderApp);
  }
  loadedModal('gift_crate')?.attachGiftCrateListeners();
  attachViewListeners();
  restoreFieldDrafts(savedFieldDrafts);
  restoreFocusedFieldState(savedFocusedField);
  ensureModelViewerIfUsed(app);
  ensureAndikaIfUsed(app);
  applyModelTints(app);
}

const INVENTORY_VIEWS = new Set([
  'shop', 'pet_sanctuary', 'pet-sanctuary', 'pet_pen', 'pet-pen',
  'pet_roster', 'pet_detail', 'pet_bath', 'pet_locker', 'evolution',
  'hero_hq', 'hero_forge', 'hero-forge', 'profile'
]);
const STORY_VIEWS = new Set([
  'bedtime_sanctuary', 'bedtime-sanctuary', 'bedtime_story', 'bedtime-story',
  'storybook', 'story_library', 'picture_books'
]);
const LOG_VIEWS = new Set([
  'parent_portal', 'hero_hq', 'hero_forge', 'hero-forge', 'profile'
]);

function ensureViewDataListeners(activeView) {
  if (!activeView) return;
  if (INVENTORY_VIEWS.has(activeView)) {
    import('./services/walletService.js')
      .then(({ walletService }) => walletService?.ensureInventory?.())
      .catch(() => {});
  }
  if (STORY_VIEWS.has(activeView)) {
    import('./services/domainSyncService.js')
      .then(({ domainSyncService }) => domainSyncService?.ensureDomain?.('bedtime_stories'))
      .catch(() => {});
  }
  if (LOG_VIEWS.has(activeView)) {
    import('./services/domainSyncService.js')
      .then(({ domainSyncService }) => domainSyncService?.ensureDomain?.('task_logs'))
      .catch(() => {});
  }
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
  } catch {}
}

function flushStateUpdate() {
  applyReadingFontMode();
  const currentView = store.getState().activeView;
  const isViewChange = lastRenderedView !== null && lastRenderedView !== currentView;
  lastRenderedView = currentView;

  // Only animate top-level full-screen view transitions (e.g. Dashboard <-> Quests <-> Pet Sanctuary)
  // For standard reactive state updates (coins, streak, ticks, modal toggles), render directly
  if (
    isViewChange &&
    typeof document.startViewTransition === 'function' &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    // If a previous view transition is still in progress, skip it safely
    if (activeTransition && typeof activeTransition.skipTransition === 'function') {
      try {
        activeTransition.skipTransition();
      } catch {
        // Ignore skip errors
      }
    }

    try {
      const transition = document.startViewTransition(() => {
        renderApp();
      });
      activeTransition = transition;

      // Handle transition promises to catch "Transition was skipped" rejections gracefully
      if (transition) {
        if (transition.ready) {
          transition.ready.catch(() => {
            // Handled: Transition was skipped or aborted
          });
        }
        if (transition.finished) {
          transition.finished
            .catch(() => {
              // Handled: Transition was skipped or superseded by a newer transition
            })
            .finally(() => {
              if (activeTransition === transition) {
                activeTransition = null;
              }
            });
        }
      }
      return;
    } catch {
      // Fallback to direct render if startViewTransition throws
    }
  }

  renderApp();
}

function handleStateUpdate() {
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

// Global Keyboard Escape handler for modals (Modern Web Baseline)
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    store.closeReward();
    window.dispatchEvent(new CustomEvent('close-parent-lock'));
    window.dispatchEvent(new CustomEvent('close-household-modal'));
    if (store.getState().liveRex?.isOpen) {
      store.toggleLiveRexModal(false);
      stopRex();
      // Only load/stop Live Rex audio engines if the Live Rex widget was active
      Promise.all([
        import('./services/geminiLiveService.js'),
        import('./services/rexCompanionEngine.js')
      ]).then(([{ geminiLiveService }, { rexEngine }]) => {
        if (geminiLiveService.isActive) {
          geminiLiveService.disconnect();
        }
        rexEngine.stop();
      }).catch(() => {});
    }
  }
});

let isCloudAuthExpected = true;

// Safety timeout for Stage-2 Auth Readiness Gate: ensures isAuthReady flips within 1200ms
// even if the deferred cloud bootstrap chunk or network hangs on an unauthenticated cold visit.
setTimeout(() => {
  const state = store.getState();
  if (!state.isAuthReady) {
    state.isAuthReady = true;
    store.notify();
  }
}, 1200);

// Initial Listeners & Store Subscription
initTactileSoundEngine();
initLazyModalEventBridges(renderApp);
store.subscribe(handleStateUpdate);
applyReadingFontMode();

// Non-critical post-paint startup services (deferred out of cold-start entry chunk)
Promise.all([
  import('./services/rewardAnimationService.js').then(({ initRewardAnimations }) => initRewardAnimations()),
  import('./services/parentNotifyService.js').then(({ initParentNotifications }) => initParentNotifications()),
  import('./services/analyticsService.js').then(({ initAnalytics }) => initAnalytics())
]).catch(() => {});

// Route Resolver for /learn, /boost, and /teamwork-preview shortcuts
function resolveRouteFromUrl() {
  if (typeof window === 'undefined') return null;

  // 1. Path normalization: decode percent-encoding, strip repo base, normalize slashes
  let rawPath = (window.location.pathname || '').toLowerCase();
  try {
    rawPath = decodeURIComponent(rawPath);
  } catch (e) {}

  if (rawPath.startsWith('/little-heroes-g')) {
    rawPath = rawPath.slice('/little-heroes-g'.length);
  }
  let path = rawPath.replace(/\/+/g, '/').replace(/\/+$/, '');
  if (!path.startsWith('/')) {
    path = '/' + path;
  }

  // 2. Hash normalization: decode percent-encoding, strip leading '#/' and query strings/anchors
  let rawHash = (window.location.hash || '').toLowerCase();
  try {
    rawHash = decodeURIComponent(rawHash);
  } catch (e) {}

  rawHash = rawHash.replace(/^#+/, '').replace(/^\/+/, '');
  const hash = rawHash.split('?')[0].split('&')[0].split('#')[0].replace(/\/+$/, '');

  if (path === '/fridge' || hash === 'fridge' || hash === 'fridge-display' || hash === 'kiosk') {
    return 'fridge';
  }
  // Parent alert deep link (ntfy "Open Action Inbox"): the parent PIN opens the portal on its Action Inbox.
  if (path === '/approvals' || hash === 'approvals' || hash === 'parent-approvals') {
    return 'parent_portal';
  }
  if (path === '/learn' || path === 'learn' || hash === 'learn') {
    return 'adventures_map';
  }
  if (path === '/boost' || path === 'boost' || hash === 'boost') {
    return 'battle';
  }
  if (
    path === '/teamwork-preview' ||
    path === 'teamwork-preview' ||
    path === '/teamwork_preview' ||
    path === 'teamwork_preview' ||
    hash === 'teamwork-preview' ||
    hash === 'teamwork_preview'
  ) {
    return 'dance_party';
  }
  return null;
}

// A tablet switched to fridge mode (header 🧊 button) opens straight to the Fridge Display.
const initialRoute = resolveRouteFromUrl() || (isFridgeMode() ? 'fridge' : null);
if (initialRoute && store.getState().activeView !== initialRoute) {
  store.navigate(initialRoute);
}

window.addEventListener('popstate', () => {
  const route = resolveRouteFromUrl();
  if (route && store.getState().activeView !== route) {
    store.navigate(route);
  }
});

// Stage 1: Initial Shell / Dashboard Render (from localStorage, before cloud SDKs download)
cancelScheduledRender();
lastRenderedView = store.getState().activeView;
renderApp();

// Deferred catalogs (bosses, gear, furniture, learning games, workouts...) load right after
// the first paint: Dashboard actions use them too, so they can't wait for their screens.
const scheduleIdle = typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function'
  ? (fn) => window.requestIdleCallback(fn, { timeout: 2000 })
  : (fn) => setTimeout(fn, 0);
scheduleIdle(() => {
  preloadDeferredCatalogs().catch(() => {});
});

// Stage 2: Post-Paint Async Cloud Bootstrap (Firebase Auth + Firestore Real-Time Sync)
Promise.resolve().then(() => {
  bootstrapCloudServices().then((cloud) => {
    if (cloud && cloud.isFirebaseAvailable === false) {
      isCloudAuthExpected = false;
    }
  });
});

// Offline support: vite-plugin-pwa service worker (see vite.config.js).
registerServiceWorker();

// Family calendar "get ready" chores (shared/calendarPrep.js), refreshed every 30 minutes.
startFamilyCalendarSync();

// Initialize client-side voice synthesis so voices are populated and ready instantly.
warmUpVoiceEngine();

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

