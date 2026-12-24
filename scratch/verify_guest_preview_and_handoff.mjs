import './setup_mock_env.js';
import fs from 'fs';
import { store, KID_AVATARS, STORAGE_KEY } from '../src/state/store.js';
import {
  renderLandingAuthModal,
  attachLandingAuthModalListeners,
  resetCreateHouseholdDraft
} from '../src/components/LandingAuthModal.js';
import { renderBottomNav, attachBottomNavListeners } from '../src/components/BottomNav.js';
import {
  renderPreviewBanner,
  attachPreviewBannerListeners,
  renderPreviewSignUpSheet,
  attachPreviewSignUpSheetListeners
} from '../src/components/PreviewOverlay.js';
import {
  isIosSafariBrowser,
  getInstallPromptState,
  __setMockInstallPrompt
} from '../src/pwa/installPrompt.js';
import {
  LIVE_REGION_POLITE_ID,
  LIVE_REGION_ASSERTIVE_ID,
  initLiveRegions
} from '../src/utils/ariaControls.js';
import {
  resolveCanonicalView,
  formatDocumentTitle,
  resolveRouteFromLocation
} from '../src/routing/routeManifest.js';

let passed = 0;
let failed = 0;

function check(condition, message) {
  if (condition) {
    console.log(`  ✅ PASS: ${message}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${message}`);
    failed++;
  }
}

console.log('\n🚀 === Guest Preview Mode & Post-Setup Family Handoff Verification === 🚀\n');

// ---------------------------------------------------------------------------
// 1. Pre-boot shell in index.html
// ---------------------------------------------------------------------------
console.log('--- 1. Pre-boot shell in index.html ---');
const indexHtml = fs.readFileSync('index.html', 'utf8');
check(indexHtml.includes('Little Hero Adventures'), 'index.html displays app title');
check(
  indexHtml.includes('Turn daily habits into playful 3D adventures'),
  'index.html displays concise product tagline'
);
check(
  indexHtml.includes('2-Minute Toothbrush Battles') &&
  indexHtml.includes('Daily Chores &amp; 3D Companion Pets') &&
  indexHtml.includes('Multi-Device Family Sync'),
  'index.html displays three core family habit highlights'
);
check(
  indexHtml.includes('Loading your hero headquarters...'),
  'index.html preserves diagnostic loading text for 3.5s stale-cache check'
);

// ---------------------------------------------------------------------------
// 2. Welcome Auth Modal -> Try Interactive Preview (read-only, no Firestore)
// ---------------------------------------------------------------------------
console.log('\n--- 2. Try Interactive Preview & Read-Only Isolation ---');
localStorage.clear();
store.state.isAuthenticated = false;
store.state.isHouseholdConfigured = false;
store.state.isPreviewMode = false;
store.state.previewSignUpPrompt = null;
store.state.householdSetupStep = 'auth';
store.state.activeView = 'dashboard';

let syncPushCalls = 0;
let syncStartCalls = 0;
store.setSyncService({
  startSync: () => { syncStartCalls++; },
  pushStateToCloud: () => { syncPushCalls++; },
  broadcastState: () => {},
  joinHousehold: async () => ({ success: true })
});
if (store.persistentLinkService) {
  store.persistentLinkService.establishPersistentLink = async () => ({ success: true });
}

document.body.setMockHtml(renderLandingAuthModal());
attachLandingAuthModalListeners();

const tryPreviewBtn = document.getElementById('auth-try-preview-btn');
check(Boolean(tryPreviewBtn), 'Welcome modal renders #auth-try-preview-btn');
tryPreviewBtn.click();

check(store.state.isPreviewMode === true, 'Clicking Try Interactive Preview sets isPreviewMode=true');
check(store.state.activeView === 'adventures_map', 'Clicking Try Interactive Preview opens adventures_map');
check(syncPushCalls === 0 && syncStartCalls === 0, 'Guest preview never starts or writes to Firestore sync');

// Attempt saveState during guest preview -> must NOT write to localStorage or Firestore
store.saveState(true);
check(
  localStorage.getItem(STORAGE_KEY) === null && syncPushCalls === 0,
  'saveState() during guest preview does not write to localStorage or Firestore'
);

// Render Preview Banner
document.body.setMockHtml(renderPreviewBanner());
attachPreviewBannerListeners();
const bannerHtml = document.body.innerHTML;
check(bannerHtml.includes('Guest Preview'), 'Preview banner renders Guest Preview badge');
check(bannerHtml.includes('preview-create-account-btn'), 'Preview banner renders Create Family Account button');
check(bannerHtml.includes('header-motion-btn'), 'Preview banner renders Calm Motion toggle');
check(bannerHtml.includes('header-sound-btn'), 'Preview banner renders Sound toggle');

// ---------------------------------------------------------------------------
// 3. BottomNav in Preview Mode: 3-tab preview switcher with zero locked tabs
// ---------------------------------------------------------------------------
console.log('\n--- 3. BottomNav Preview Switching & Zero Locked Tabs ---');
document.body.setMockHtml(renderBottomNav());
attachBottomNavListeners();
const previewNavHtml = document.body.innerHTML;

check(!previewNavHtml.includes('data-preview-gated="true"'), 'Preview BottomNav renders zero locked tabs');
check(!previewNavHtml.includes('data-nav-id="dashboard"'), 'Preview BottomNav hides gated Quests tab');
check(!previewNavHtml.includes('data-nav-id="pet_sanctuary"'), 'Preview BottomNav hides gated Sanctuary tab');
check(!previewNavHtml.includes('data-nav-id="shop"'), 'Preview BottomNav hides gated Shop tab');

// Tap Arcade (dance_party) -> switches cleanly without clearing preview
const arcadeBtn = document.querySelector('[data-nav-id="dance_party"]');
check(Boolean(arcadeBtn), 'BottomNav renders Arcade tab');
arcadeBtn.click();
check(
  store.state.activeView === 'dance_party' && store.state.isPreviewMode === true,
  'Tapping Arcade in preview navigates to dance_party while preserving preview mode'
);

// Tap Toothbrush Battle (battle) -> switches cleanly to battle while preserving preview
document.body.setMockHtml(renderBottomNav());
attachBottomNavListeners();
const battleBtn = document.querySelector('[data-nav-id="battle"]');
check(Boolean(battleBtn), 'BottomNav renders Toothbrush Battle tab');
battleBtn.click();
check(
  store.state.activeView === 'battle' && store.state.isPreviewMode === true,
  'Tapping Toothbrush Battle in preview navigates to battle while preserving preview mode'
);

// Tap Adventures (quest_map) -> switches cleanly to adventures_map
store.enterPreviewMode('dance_party');
document.body.setMockHtml(renderBottomNav());
attachBottomNavListeners();
const mapBtn = document.querySelector('[data-nav-id="quest_map"]');
check(Boolean(mapBtn), 'BottomNav renders Adventures tab');
mapBtn.click();
check(
  store.state.activeView === 'adventures_map' && store.state.isPreviewMode === true,
  'Tapping Adventures in preview navigates to adventures_map while preserving preview mode'
);

// Direct inline sign-up sheet still renders & dismisses cleanly when opened programmatically
store.openPreviewSignUpPrompt('Parent Portal');
document.body.setMockHtml(renderPreviewSignUpSheet());
attachPreviewSignUpSheetListeners();
check(
  document.body.innerHTML.includes('Unlock Parent Portal'),
  'Inline sign-up sheet displays requested feature title'
);
const dismissBtn = document.getElementById('preview-signup-dismiss-btn');
dismissBtn.click();
check(
  store.state.previewSignUpPrompt === null && store.state.isPreviewMode === true,
  'Dismissing sign-up sheet preserves guest preview context'
);

// ---------------------------------------------------------------------------
// 4. Multi-Child Household Creation (1 to 4 children) -> `handoff` step
// ---------------------------------------------------------------------------
console.log('\n--- 4. Multi-Child Household Creation & Handoff Transition ---');
resetCreateHouseholdDraft();
store.exitPreviewMode('create');
check(store.state.isPreviewMode === false, 'exitPreviewMode clears isPreviewMode');

const initResult = await store.initNewHousehold({
  familyName: 'The Warman Family',
  children: [
    { name: 'Leo', avatar: KID_AVATARS[0].url },
    { name: 'Maya', avatar: KID_AVATARS[1].url }
  ]
});

check(initResult.success === true, 'initNewHousehold succeeds with 2 children');
check(/^HERO-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/.test(initResult.syncCode), `initNewHousehold returns valid 13-char HERO-XXXXXXXX sync code (${initResult.syncCode})`);
check(store.state.heroes.length === 2, 'store.state.heroes contains both created children');
check(
  store.state.heroes[0].name === 'Leo' && store.state.heroes[1].name === 'Maya',
  'Created heroes match submitted names Leo and Maya'
);
check(
  store.state.heroes[0].avatar === KID_AVATARS[0].url && store.state.heroes[1].avatar === KID_AVATARS[1].url,
  'Created heroes preserve selected starter avatars'
);
check(store.state.householdSetupStep === 'handoff', 'initNewHousehold transitions householdSetupStep to handoff');

// Cap at 4 children even if 6 passed
const cappedRes = await store.initNewHousehold({
  familyName: 'Big Crew',
  children: [
    { name: 'Kid 1' },
    { name: 'Kid 2' },
    { name: 'Kid 3' },
    { name: 'Kid 4' },
    { name: 'Kid 5' },
    { name: 'Kid 6' }
  ]
});
check(cappedRes.success && store.state.heroes.length === 4, 'initNewHousehold caps initial setup at 4 children');

// Restore 2-child household for handoff UI checks
const handoffRes = await store.initNewHousehold({
  familyName: 'The Hero Family',
  children: [
    { name: 'Leo', avatar: KID_AVATARS[0].url },
    { name: 'Maya', avatar: KID_AVATARS[1].url }
  ]
});

// ---------------------------------------------------------------------------
// 5. Post-Setup Family Handoff UI: Sync Code, Copy/Share, Install Card, Actions
// ---------------------------------------------------------------------------
console.log('\n--- 5. Post-Setup Family Handoff Screen ---');
let promptCalled = false;
__setMockInstallPrompt({
  prompt: async () => { promptCalled = true; },
  userChoice: Promise.resolve({ outcome: 'accepted' })
});

let copiedText = '';
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    userAgent: 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36',
    clipboard: {
      writeText: async (text) => { copiedText = text; }
    }
  }
});

document.body.setMockHtml(renderLandingAuthModal());
attachLandingAuthModalListeners();
const handoffHtml = document.body.innerHTML;

check(handoffHtml.includes('Your Family HQ is Ready!'), 'Handoff screen renders ready headline');
check(handoffHtml.includes(handoffRes.syncCode), `Handoff screen renders exact sync code ${handoffRes.syncCode}`);
check(handoffHtml.includes('Leo') && handoffHtml.includes('Maya'), 'Handoff screen renders created child chips');
check(handoffHtml.includes('Install on Home Screen'), 'Handoff screen renders Install App card');
check(
  isIosSafariBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1') === true,
  'iOS Safari detector accurately identifies iOS Safari for manual Add to Home Screen guidance'
);

// Copy Code button copies exact sync code & announces politely
initLiveRegions();
const flushLiveRegion = () => new Promise((resolve) => setTimeout(resolve, 30));

const copyBtn = document.getElementById('handoff-copy-code-btn');
check(Boolean(copyBtn), 'Handoff screen renders Copy Code button');
await copyBtn.click();
await flushLiveRegion();
document.body.setMockHtml(renderLandingAuthModal());
attachLandingAuthModalListeners();
check(copiedText === handoffRes.syncCode, `Copy Code button copies exact sync code (${copiedText})`);
check(
  document.body.innerHTML.includes('Copied!'),
  'Copy Code button shows Copied! label on clipboard success'
);
check(
  document.getElementById(LIVE_REGION_POLITE_ID)?.textContent === 'Family sync code copied.',
  'Copy Code success announces politely via announceStatus'
);

// Copy Code failure shows error label and announces assertively
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    userAgent: 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36',
    clipboard: {
      writeText: async () => { throw new Error('Clipboard denied'); }
    }
  }
});
document.getElementById(LIVE_REGION_ASSERTIVE_ID).textContent = '';
await document.getElementById('handoff-copy-code-btn').click();
await flushLiveRegion();
document.body.setMockHtml(renderLandingAuthModal());
attachLandingAuthModalListeners();
check(
  document.body.innerHTML.includes('Copy Failed') && !document.body.innerHTML.includes('Copied!'),
  'Copy Code failure shows Copy Failed label instead of Copied!'
);
check(
  (document.getElementById(LIVE_REGION_ASSERTIVE_ID)?.textContent || '').includes('Could not copy sync code'),
  'Copy Code failure announces assertively via announceStatus'
);

// Share Code via navigator.share success announces politely
let shareCalled = false;
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    userAgent: 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36',
    share: async () => { shareCalled = true; },
    clipboard: {
      writeText: async (text) => { copiedText = text; }
    }
  }
});
document.getElementById(LIVE_REGION_POLITE_ID).textContent = '';
await document.getElementById('handoff-share-code-btn').click();
await flushLiveRegion();
document.body.setMockHtml(renderLandingAuthModal());
attachLandingAuthModalListeners();
check(shareCalled === true, 'Share button invokes navigator.share when available');
check(document.body.innerHTML.includes('Shared!'), 'Share success shows Shared! label');
check(
  document.getElementById(LIVE_REGION_POLITE_ID)?.textContent === 'Family sync invite shared.',
  'Share success announces politely via announceStatus'
);

// Share Code AbortError returns silently without feedback or announcement
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    userAgent: 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36',
    share: async () => {
      const err = new Error('User cancelled');
      err.name = 'AbortError';
      throw err;
    },
    clipboard: {
      writeText: async (text) => { copiedText = text; }
    }
  }
});
document.getElementById(LIVE_REGION_POLITE_ID).textContent = '';
document.getElementById(LIVE_REGION_ASSERTIVE_ID).textContent = '';
await document.getElementById('handoff-share-code-btn').click();
await flushLiveRegion();
check(
  document.getElementById(LIVE_REGION_POLITE_ID)?.textContent === '' &&
  document.getElementById(LIVE_REGION_ASSERTIVE_ID)?.textContent === '',
  'Share AbortError returns silently without live region announcements'
);

// Share Code clipboard fallback success & failure
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    userAgent: 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36',
    clipboard: {
      writeText: async (text) => { copiedText = text; }
    }
  }
});
await document.getElementById('handoff-share-code-btn').click();
await flushLiveRegion();
document.body.setMockHtml(renderLandingAuthModal());
attachLandingAuthModalListeners();
check(document.body.innerHTML.includes('Invite Copied!'), 'Share clipboard fallback shows Invite Copied! on success');
check(
  document.getElementById(LIVE_REGION_POLITE_ID)?.textContent === 'Family sync invite copied.',
  'Share clipboard fallback success announces politely via announceStatus'
);

Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    userAgent: 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36',
    clipboard: {
      writeText: async () => { throw new Error('Clipboard denied'); }
    }
  }
});
document.getElementById(LIVE_REGION_ASSERTIVE_ID).textContent = '';
await document.getElementById('handoff-share-code-btn').click();
await flushLiveRegion();
document.body.setMockHtml(renderLandingAuthModal());
attachLandingAuthModalListeners();
check(
  document.body.innerHTML.includes('id="handoff-share-label">Copy Failed<'),
  'Share clipboard fallback failure shows Copy Failed label'
);
check(
  (document.getElementById(LIVE_REGION_ASSERTIVE_ID)?.textContent || '').includes('Could not copy family sync invite'),
  'Share clipboard fallback failure announces assertively via announceStatus'
);

// Quick-add disclosure ARIA transitions on #handoff-add-child-chip-btn
const addChildBtnCollapsed = document.getElementById('handoff-add-child-chip-btn');
check(
  addChildBtnCollapsed?.getAttribute('aria-expanded') === 'false' &&
  addChildBtnCollapsed?.getAttribute('aria-controls') === null,
  'Collapsed #handoff-add-child-chip-btn exposes aria-expanded="false" and omits aria-controls'
);
addChildBtnCollapsed.click();
document.body.setMockHtml(renderLandingAuthModal());
attachLandingAuthModalListeners();
const addChildBtnExpanded = document.getElementById('handoff-add-child-chip-btn');
check(
  addChildBtnExpanded?.getAttribute('aria-expanded') === 'true' &&
  addChildBtnExpanded?.getAttribute('aria-controls') === 'handoff-quick-add-form' &&
  Boolean(document.getElementById('handoff-quick-add-form')),
  'Expanded #handoff-add-child-chip-btn exposes aria-expanded="true" and aria-controls="handoff-quick-add-form"'
);
addChildBtnExpanded.click();
document.body.setMockHtml(renderLandingAuthModal());
attachLandingAuthModalListeners();
const addChildBtnRecollapsed = document.getElementById('handoff-add-child-chip-btn');
check(
  addChildBtnRecollapsed?.getAttribute('aria-expanded') === 'false' &&
  addChildBtnRecollapsed?.getAttribute('aria-controls') === null &&
  !document.getElementById('handoff-quick-add-form'),
  'Re-collapsed #handoff-add-child-chip-btn returns to aria-expanded="false" without aria-controls'
);

// Install App button invokes deferred beforeinstallprompt & announces politely
const installBtn = document.getElementById('handoff-install-app-btn');
check(Boolean(installBtn), 'Handoff screen renders Install App button');
check(
  installBtn.getAttribute('aria-expanded') === null && installBtn.getAttribute('aria-controls') === null,
  'Install App button omits disclosure ARIA while native beforeinstallprompt is active and manual steps are hidden'
);
document.getElementById(LIVE_REGION_POLITE_ID).textContent = '';
await installBtn.click();
await flushLiveRegion();
check(promptCalled === true, 'Install App button triggers captured beforeinstallprompt event');
check(
  document.getElementById(LIVE_REGION_POLITE_ID)?.textContent === 'App installed! Look for Little Hero Adventures on your Home Screen.',
  'Accepted install prompt announces confirmation politely via announceStatus'
);

// Manual install disclosure ARIA transitions when canPrompt is false
__setMockInstallPrompt(null);
document.body.setMockHtml(renderLandingAuthModal());
attachLandingAuthModalListeners();
check(
  document.body.innerHTML.includes('App installed! Look for Little Hero Adventures on your Home Screen.') &&
  !/<[^>]*role="status"[^>]*>\s*App installed!/.test(document.body.innerHTML),
  'Install confirmation paragraph renders without duplicate role="status"'
);
const installBtnManualCollapsed = document.getElementById('handoff-install-app-btn');
check(
  installBtnManualCollapsed?.getAttribute('aria-expanded') === 'false' &&
  installBtnManualCollapsed?.getAttribute('aria-controls') === null,
  'Manual Install App button starts with aria-expanded="false" and omits aria-controls'
);
document.getElementById(LIVE_REGION_POLITE_ID).textContent = '';
await installBtnManualCollapsed.click();
await flushLiveRegion();
document.body.setMockHtml(renderLandingAuthModal());
attachLandingAuthModalListeners();
const installBtnManualExpanded = document.getElementById('handoff-install-app-btn');
check(
  installBtnManualExpanded?.getAttribute('aria-expanded') === 'true' &&
  installBtnManualExpanded?.getAttribute('aria-controls') === 'handoff-ios-install-steps' &&
  Boolean(document.getElementById('handoff-ios-install-steps')),
  'Expanded Install App button exposes aria-expanded="true" and aria-controls="handoff-ios-install-steps"'
);
check(
  document.getElementById(LIVE_REGION_POLITE_ID)?.textContent === 'Manual Add to Home Screen steps shown.',
  'Opening manual install steps announces politely via announceStatus'
);
await installBtnManualExpanded.click();
document.body.setMockHtml(renderLandingAuthModal());
attachLandingAuthModalListeners();
const installBtnManualRecollapsed = document.getElementById('handoff-install-app-btn');
check(
  installBtnManualRecollapsed?.getAttribute('aria-expanded') === 'false' &&
  installBtnManualRecollapsed?.getAttribute('aria-controls') === null &&
  !document.getElementById('handoff-ios-install-steps'),
  'Collapsed Install App button returns to aria-expanded="false" without aria-controls'
);

// Dismissed native beforeinstallprompt falls back to manual install steps & announces politely
__setMockInstallPrompt({
  prompt: async () => {},
  userChoice: Promise.resolve({ outcome: 'dismissed' })
});
document.body.setMockHtml(renderLandingAuthModal());
attachLandingAuthModalListeners();
document.getElementById(LIVE_REGION_POLITE_ID).textContent = '';
await document.getElementById('handoff-install-app-btn').click();
await flushLiveRegion();
document.body.setMockHtml(renderLandingAuthModal());
attachLandingAuthModalListeners();
const installBtnAfterDismiss = document.getElementById('handoff-install-app-btn');
check(
  installBtnAfterDismiss?.getAttribute('aria-expanded') === 'true' &&
  installBtnAfterDismiss?.getAttribute('aria-controls') === 'handoff-ios-install-steps' &&
  Boolean(document.getElementById('handoff-ios-install-steps')),
  'Dismissed native install prompt opens manual steps with aria-expanded="true" and aria-controls'
);
check(
  document.getElementById(LIVE_REGION_POLITE_ID)?.textContent === 'Manual Add to Home Screen steps shown.',
  'Dismissed native install prompt announces manual steps politely via announceStatus'
);

// Hand to Child -> dashboard
store.state.householdSetupStep = 'handoff';
document.body.setMockHtml(renderLandingAuthModal());
attachLandingAuthModalListeners();
const toChildBtn = document.getElementById('handoff-to-child-btn');
check(Boolean(toChildBtn), 'Handoff screen renders Hand to Child button');
toChildBtn.click();
check(
  store.state.householdSetupStep === 'ready' && store.state.activeView === 'dashboard',
  'Hand to Child completes handoff and routes to dashboard'
);

// Continue as Parent -> parent_portal (unlocked)
store.state.householdSetupStep = 'handoff';
document.body.setMockHtml(renderLandingAuthModal());
attachLandingAuthModalListeners();
const toParentBtn = document.getElementById('handoff-to-parent-btn');
check(Boolean(toParentBtn), 'Handoff screen renders Continue as Parent button');
toParentBtn.click();
check(
  store.state.householdSetupStep === 'ready' &&
  store.state.activeView === 'parent_portal' &&
  store.isParentUnlocked() === true,
  'Continue as Parent completes handoff, unlocks parent session, and routes to parent_portal'
);

// Check installPrompt state cleared after acceptance
check(getInstallPromptState().canPrompt === false, 'Install prompt state clears after acceptance');

// ---------------------------------------------------------------------------
// 6. Onboarding Hash Cleanup on Handoff Exit, Household Join, & Route Sync
// ---------------------------------------------------------------------------
console.log('\n--- 6. Onboarding Hash Cleanup on Handoff Exit, Join & Route Sync ---');

const replaceStateCalls = [];
const pushStateCalls = [];
function installMockHistoryLocation({ pathname = '/', search = '', hash = '' } = {}) {
  replaceStateCalls.length = 0;
  pushStateCalls.length = 0;
  const applyTargetUrl = (url) => {
    const parsed = new URL(String(url), 'http://localhost');
    window.location.pathname = parsed.pathname;
    window.location.search = parsed.search;
    window.location.hash = parsed.hash;
    window.location.href = parsed.href;
  };
  window.location = {
    pathname,
    search,
    hash,
    href: `http://localhost${pathname}${search}${hash}`
  };
  window.history = {
    replaceState(stateObj, title, url) {
      replaceStateCalls.push({ stateObj, title, url });
      applyTargetUrl(url);
    },
    pushState(stateObj, title, url) {
      pushStateCalls.push({ stateObj, title, url });
      applyTargetUrl(url);
    }
  };
}

// 6a. #handoff-to-child-btn clears #/onboarding/handoff and preserves query string
installMockHistoryLocation({ pathname: '/', search: '?tab=today', hash: '#/onboarding/handoff' });
document.title = formatDocumentTitle('dashboard');
store.state.isAuthenticated = true;
store.state.isHouseholdConfigured = true;
store.state.pendingHouseholdHandoff = true;
store.state.householdSetupStep = 'handoff';
document.body.setMockHtml(renderLandingAuthModal());
attachLandingAuthModalListeners();
document.getElementById('handoff-to-child-btn').click();
check(
  replaceStateCalls.length === 1 &&
  replaceStateCalls[0].url === '/?tab=today' &&
  pushStateCalls.length === 0 &&
  window.location.hash === '',
  '#handoff-to-child-btn replaces #/onboarding/handoff with clean /?tab=today without pushing history'
);

// 6b. #handoff-skip-btn clears #/onboarding/handoff and preserves GitHub Pages base path + search
installMockHistoryLocation({ pathname: '/Little-Heroes-G/', search: '?hero=leo', hash: '#/onboarding/handoff' });
document.title = formatDocumentTitle('dashboard');
store.state.pendingHouseholdHandoff = true;
store.state.householdSetupStep = 'handoff';
document.body.setMockHtml(renderLandingAuthModal());
attachLandingAuthModalListeners();
const skipBtn = document.getElementById('handoff-skip-btn');
check(Boolean(skipBtn), 'Handoff screen renders #handoff-skip-btn');
skipBtn.click();
check(
  replaceStateCalls.length === 1 &&
  replaceStateCalls[0].url === '/Little-Heroes-G/?hero=leo' &&
  pushStateCalls.length === 0 &&
  window.location.hash === '',
  '#handoff-skip-btn replaces #/onboarding/handoff with clean /Little-Heroes-G/?hero=leo'
);

// 6c. #handoff-to-parent-btn clears #/onboarding/handoff and navigates to /parent-portal
installMockHistoryLocation({ pathname: '/', search: '', hash: '#/onboarding/handoff' });
store.state.pendingHouseholdHandoff = true;
store.state.householdSetupStep = 'handoff';
document.body.setMockHtml(renderLandingAuthModal());
attachLandingAuthModalListeners();
document.getElementById('handoff-to-parent-btn').click();
check(
  replaceStateCalls.length === 1 &&
  replaceStateCalls[0].url === '/parent-portal' &&
  pushStateCalls.length === 0 &&
  window.location.hash === '',
  '#handoff-to-parent-btn replaces #/onboarding/handoff with clean /parent-portal'
);

// 6d. joinExistingHousehold clears #/onboarding/join even when document.title already matches Dashboard
installMockHistoryLocation({ pathname: '/', search: '?invite=1', hash: '#/onboarding/join' });
document.title = formatDocumentTitle('dashboard');
store.state.isAuthenticated = false;
store.state.isHouseholdConfigured = false;
store.state.householdSetupStep = 'join';
store.state.activeView = 'dashboard';
store.setSyncService({
  startSync: () => {},
  pushStateToCloud: () => {},
  broadcastState: () => {},
  joinHousehold: async () => ({ success: true, ledgerJoined: true, householdName: 'Joined Family' })
});
const joinRes = await store.joinExistingHousehold('HERO-9K4M2P7X');
check(
  joinRes.success === true &&
  store.state.householdSetupStep === 'ready' &&
  store.state.activeView === 'dashboard' &&
  replaceStateCalls.length === 1 &&
  replaceStateCalls[0].url === '/?invite=1' &&
  pushStateCalls.length === 0 &&
  window.location.hash === '',
  'joinExistingHousehold replaces #/onboarding/join with clean /?invite=1'
);

// 6e. syncUrlAndTitleWithView preserves #/onboarding/handoff during handoff and strips stale onboarding hashes after ready
const mainSrc = fs.readFileSync('src/main.js', 'utf8');
const hasStaleMatch = mainSrc.match(/function hasStaleOnboardingHash\([\s\S]*?\n\}/);
const syncFnMatch = mainSrc.match(/function syncUrlAndTitleWithView\([\s\S]*?\n\}/);
check(Boolean(hasStaleMatch && syncFnMatch), 'src/main.js defines hasStaleOnboardingHash and syncUrlAndTitleWithView');

const buildSyncUrlAndTitleWithView = new Function(
  'store',
  'isPreviewableView',
  'DANCE_PARTY_VIEW_NAMES',
  'FRIDGE_VIEW_NAMES',
  'resolveCanonicalView',
  'formatDocumentTitle',
  'resolveRouteFromUrl',
  'ignoreExpectedError',
  `${hasStaleMatch[0]}\n${syncFnMatch[0]}\nreturn { hasStaleOnboardingHash, syncUrlAndTitleWithView };`
);

const { hasStaleOnboardingHash, syncUrlAndTitleWithView } = buildSyncUrlAndTitleWithView(
  store,
  () => false,
  ['dance_party'],
  ['fridge'],
  resolveCanonicalView,
  formatDocumentTitle,
  () => resolveRouteFromLocation(window.location.pathname || '', window.location.hash || ''),
  () => {}
);

check(hasStaleOnboardingHash('#/onboarding/handoff') === true, 'hasStaleOnboardingHash detects #/onboarding/handoff');
check(hasStaleOnboardingHash('#onboarding/join') === true, 'hasStaleOnboardingHash detects #onboarding/join');
check(hasStaleOnboardingHash('#/onboarding') === true, 'hasStaleOnboardingHash detects #/onboarding');
check(hasStaleOnboardingHash('#/battle') === false, 'hasStaleOnboardingHash ignores non-onboarding hashes');

// Keep #/onboarding/handoff while householdSetupStep === 'handoff'
installMockHistoryLocation({ pathname: '/', search: '', hash: '#/onboarding/handoff' });
document.title = formatDocumentTitle('dashboard');
store.state.isAuthenticated = true;
store.state.isHouseholdConfigured = true;
store.state.pendingHouseholdHandoff = true;
store.state.householdSetupStep = 'handoff';
store.state.activeView = 'dashboard';
syncUrlAndTitleWithView();
check(
  replaceStateCalls.length === 0 && window.location.hash === '#/onboarding/handoff',
  'syncUrlAndTitleWithView keeps #/onboarding/handoff while handoff screen is active'
);

// Strip #/onboarding/handoff once householdSetupStep becomes 'ready' and pendingHouseholdHandoff is false
store.state.pendingHouseholdHandoff = false;
store.state.householdSetupStep = 'ready';
syncUrlAndTitleWithView();
check(
  replaceStateCalls.length === 1 &&
  replaceStateCalls[0].url === '/' &&
  window.location.hash === '',
  'syncUrlAndTitleWithView strips stale #/onboarding/handoff once householdSetupStep is ready'
);

// Strip #onboarding/join (without leading slash) on non-onboarding screens
installMockHistoryLocation({ pathname: '/', search: '?mode=kid', hash: '#onboarding/join' });
document.title = formatDocumentTitle('dashboard');
syncUrlAndTitleWithView();
check(
  replaceStateCalls.length === 1 &&
  replaceStateCalls[0].url === '/?mode=kid' &&
  window.location.hash === '',
  'syncUrlAndTitleWithView strips stale #onboarding/join on ready dashboard'
);

console.log(`\n=============================================================`);
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================================\n`);

process.exit(failed > 0 ? 1 : 0);
