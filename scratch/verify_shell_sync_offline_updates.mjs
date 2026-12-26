// Verifies unified shell sync status pill + popover, safe offline chunk/preload
// recovery, and prompted PWA updates (Update ready with Update Now / Later).
// Run: node scratch/verify_shell_sync_offline_updates.mjs
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

import { store } from '../src/state/store.js';
import {
  renderTopHeader,
  attachTopHeaderListeners,
  getShellSyncStatus,
  setSyncStatusPopoverOpen,
  closeSyncStatusPopover,
  isSyncStatusPopoverOpen,
  renderParentTopHeader,
  attachParentTopHeaderListeners
} from '../src/components/TopHeader.js';
import {
  renderUpdateReadyPrompt,
  attachUpdateReadyPromptListeners
} from '../src/components/UpdateReadyPrompt.js';
import {
  notifyUpdateReady,
  dismissPendingUpdate,
  applyPendingUpdate,
  isPwaUpdatePromptVisible,
  isPwaUpdateDismissed,
  getPwaUpdateState,
  isSafeUpdateIdleBoundary,
  tryApplyPendingUpdateAtSafeBoundary,
  resetPwaUpdateStateForTest
} from '../src/pwa/pwaUpdateState.js';
import { renderSecuritySection, bindSettingsTab } from '../src/views/SettingsTabPanel.js';
import { LAZY_MODAL_KEYS } from '../src/components/modalRegistry.js';
import { walletService } from '../src/services/walletService.js';

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

function setOnline(value) {
  Object.defineProperty(globalThis, 'navigator', {
    value: { ...(globalThis.navigator || {}), onLine: value },
    writable: true,
    configurable: true
  });
}

console.log('\n--- Unified Shell Sync Status, Offline Recovery & Prompted Updates ---');

await test('index.html handleChunkOrCacheError preserves SW/Cache when offline and refreshes when online', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  const openTag = '<script>';
  const closeTag = '</script>';
  const scriptStart = html.indexOf(openTag);
  const scriptEnd = scriptStart >= 0 ? html.indexOf(closeTag, scriptStart + openTag.length) : -1;
  assert.ok(scriptStart >= 0 && scriptEnd > scriptStart, 'index.html inline bootstrap script must exist');
  const inlineScript = html.slice(scriptStart + openTag.length, scriptEnd);

  // Execute the inline script in a lightweight VM sandbox to test offline vs online behavior
  const createSandbox = (onLine) => {
    const listeners = {};
    let hardRefreshCalls = 0;
    let swUnregistered = 0;
    let cachesDeleted = 0;
    const sessionStore = new Map();
    const sandbox = {
      console: { warn: () => {}, log: () => {}, error: () => {} },
      Date,
      Number,
      String,
      Boolean,
      URL,
      setTimeout: () => 0,
      clearTimeout: () => {},
      sessionStorage: {
        getItem: (k) => (sessionStore.has(k) ? sessionStore.get(k) : null),
        setItem: (k, v) => sessionStore.set(k, String(v)),
        removeItem: (k) => sessionStore.delete(k)
      },
      navigator: {
        onLine,
        serviceWorker: {
          getRegistrations: async () => [{ unregister: async () => { swUnregistered++; } }]
        }
      },
      caches: {
        keys: async () => ['workbox-precache-v2', 'lh-app-chunks'],
        delete: async () => { cachesDeleted++; }
      },
      document: {
        getElementById: () => null,
        createElement: () => ({ style: {}, setAttribute: () => {}, remove: () => {} }),
        body: { appendChild: () => {} }
      },
      window: {
        location: { href: 'https://littleheroes.example/', replace: () => {} },
        addEventListener: (type, fn) => {
          if (!listeners[type]) listeners[type] = [];
          listeners[type].push(fn);
        }
      }
    };
    sandbox.window.caches = sandbox.caches;
    vm.runInNewContext(inlineScript, sandbox);
    assert.equal(typeof sandbox.window.forceAppHardRefresh, 'function', 'manual forceAppHardRefresh escape hatch must remain');
    const origHardRefresh = sandbox.window.forceAppHardRefresh;
    sandbox.window.forceAppHardRefresh = () => {
      hardRefreshCalls++;
      return origHardRefresh();
    };
    return {
      listeners,
      getCounts: () => ({ hardRefreshCalls, swUnregistered, cachesDeleted })
    };
  };

  // Offline: dynamic import failure must NOT purge SW or caches
  const offlineBox = createSandbox(false);
  for (const fn of offlineBox.listeners.unhandledrejection || []) {
    fn({ reason: new TypeError('Failed to fetch dynamically imported module: /assets/ShopView-abc.js') });
  }
  assert.equal(offlineBox.getCounts().hardRefreshCalls, 0, 'offline chunk error must not call forceAppHardRefresh');
  assert.equal(offlineBox.getCounts().swUnregistered, 0, 'offline chunk error must not unregister SW');
  assert.equal(offlineBox.getCounts().cachesDeleted, 0, 'offline chunk error must not delete Cache Storage');

  // Online: stale chunk error still triggers auto-refresh recovery
  const onlineBox = createSandbox(true);
  for (const fn of onlineBox.listeners.unhandledrejection || []) {
    fn({ reason: new TypeError('Failed to fetch dynamically imported module: /assets/ShopView-old.js') });
  }
  assert.equal(onlineBox.getCounts().hardRefreshCalls, 1, 'online stale chunk error should still trigger recovery');
});

await test('main.js guards vite:preloadError offline, avoids uncaught startup heroAgentService import, and notifies store on offline/online', () => {
  const mainSrc = fs.readFileSync('src/main.js', 'utf8');
  assert.match(
    mainSrc,
    /window\.addEventListener\('vite:preloadError',\s*\(event\)\s*=>\s*\{\s*if\s*\(typeof navigator !== 'undefined' && navigator\.onLine === false\)\s*return;/,
    'vite:preloadError must bail out when navigator.onLine === false'
  );
  assert.ok(
    !/^import\('\.\/services\/heroAgentService\.js'\)/m.test(mainSrc),
    'main.js must not perform an eager top-level startup import of heroAgentService.js'
  );
  assert.match(
    mainSrc,
    /window\.addEventListener\('offline',\s*\(\)\s*=>\s*\{\s*store\.notify\([^)]*\);/,
    'main.js must listen for offline events and notify store'
  );
  assert.match(
    mainSrc,
    /window\.addEventListener\('online',\s*\(\)\s*=>\s*\{\s*store\.notify\([^)]*\);/,
    'main.js must notify store immediately on online events'
  );
});

await test('TopHeader unified status pill reflects offline, paused, error, reconnecting, and healthy states with plain copy', () => {
  const origSyncService = store.syncService;
  const origLedgerMode = walletService.getLedgerMode();
  try {
    walletService.setLedgerMode('legacy');
    closeSyncStatusPopover({ notify: false });

    // 1. Healthy online
    setOnline(true);
    store.setSyncService({ getSyncHealth: () => ({ mode: 'ok' }) });
    assert.equal(getShellSyncStatus(), null, 'healthy online state should hide status pill');
    const healthyHtml = renderParentTopHeader();
    assert.ok(!healthyHtml.includes('id="header-sync-status-pill"'), 'healthy header must omit status pill');

    // 2. Offline
    setOnline(false);
    const offlineStatus = getShellSyncStatus();
    assert.equal(offlineStatus?.kind, 'offline');
    const offlineHtml = renderParentTopHeader();
    assert.ok(offlineHtml.includes('id="header-sync-status-pill"'), 'offline header must render status pill');
    assert.ok(offlineHtml.includes('Offline · Saved on device'), 'offline pill must show plain-language copy');

    // 3. Sync paused (quota)
    setOnline(true);
    store.setSyncService({ getSyncHealth: () => ({ mode: 'paused', error: 'quota', lastErrorCode: 'resource-exhausted' }) });
    const pausedHtml = renderParentTopHeader();
    assert.ok(pausedHtml.includes('Sync paused'), 'paused pill must show Sync paused');
    assert.ok(!pausedHtml.includes('resource-exhausted'), 'must not leak raw Firestore error codes');

    // 4. Sync error (hides raw code)
    store.setSyncService({
      getSyncHealth: () => ({
        mode: 'error',
        error: 'permission-denied: Missing or insufficient permissions',
        lastErrorCode: 'permission-denied'
      })
    });
    const errorHtml = renderParentTopHeader();
    assert.ok(errorHtml.includes('Saved on device'), 'error pill must show calm plain-language copy');
    assert.ok(!errorHtml.includes('permission-denied'), 'error pill must hide raw Firestore error codes');

    setSyncStatusPopoverOpen(true, { notify: false });
    const popoverHtml = renderParentTopHeader();
    assert.ok(popoverHtml.includes('id="shell-sync-status-popover"'), 'status popover must render when open');
    assert.ok(popoverHtml.includes('id="shell-sync-retry-btn"'), 'status popover must include Retry Sync button');
    assert.ok(popoverHtml.includes('Retry Sync'), 'Retry Sync label must be visible');
    assert.ok(!popoverHtml.includes('permission-denied'), 'popover must hide raw Firestore error codes');
    closeSyncStatusPopover({ notify: false });

    // 5. Wallet reconnecting (non-legacy)
    store.setSyncService({ getSyncHealth: () => ({ mode: 'ok' }) });
    walletService.setLedgerMode('authoritative');
    const reconnectingStatus = getShellSyncStatus();
    assert.equal(reconnectingStatus?.kind, 'reconnecting', 'non-live authoritative wallet should show reconnecting');
  } finally {
    setOnline(true);
    walletService.setLedgerMode(origLedgerMode);
    store.setSyncService(origSyncService);
    closeSyncStatusPopover({ notify: false });
  }
});

await test('Tapping Retry Sync in the status popover calls firestoreSync.syncNow() and clears the warning pill on recovery', async () => {
  const origSyncService = store.syncService;
  const origGetElementById = document.getElementById;
  try {
    setOnline(true);
    let currentMode = 'error';
    let syncNowCalls = 0;
    store.setSyncService({
      getSyncHealth: () => ({ mode: currentMode, error: currentMode === 'error' ? 'unavailable' : null }),
      syncNow: async () => {
        syncNowCalls++;
        currentMode = 'ok';
        store.notify();
        return { success: true, verified: true };
      }
    });

    setSyncStatusPopoverOpen(true, { notify: false });
    assert.equal(isSyncStatusPopoverOpen(), true);
    assert.ok(renderParentTopHeader().includes('id="shell-sync-retry-btn"'));

    const clickHandlers = new Map();
    document.getElementById = (id) => ({
      id,
      addEventListener: (evt, fn) => {
        if (evt === 'click') clickHandlers.set(id, fn);
      }
    });

    attachParentTopHeaderListeners();
    const retryHandler = clickHandlers.get('shell-sync-retry-btn');
    assert.equal(typeof retryHandler, 'function', 'Retry Sync click handler must be attached');

    await retryHandler();
    assert.equal(syncNowCalls, 1, 'Retry Sync must invoke syncService.syncNow()');
    assert.equal(isSyncStatusPopoverOpen(), false, 'popover must close once sync recovers');
    assert.equal(getShellSyncStatus(), null, 'shell status must clear once sync recovers');
    assert.ok(!renderParentTopHeader().includes('id="header-sync-status-pill"'), 'warning pill must clear on recovery');
  } finally {
    document.getElementById = origGetElementById;
    store.setSyncService(origSyncService);
    closeSyncStatusPopover({ notify: false });
  }
});

await test('vite.config.js uses registerType prompt without skipWaiting/clientsClaim and UpdateReadyPrompt is eagerly bundled', () => {
  const viteCfg = fs.readFileSync('vite.config.js', 'utf8');
  assert.ok(viteCfg.includes("registerType: 'prompt'"), 'vite.config.js must use registerType: prompt');
  assert.ok(!viteCfg.includes("registerType: 'autoUpdate'"), 'vite.config.js must not use registerType: autoUpdate');
  assert.ok(!viteCfg.includes('skipWaiting: true'), 'vite.config.js must omit skipWaiting: true');
  assert.ok(!viteCfg.includes('clientsClaim: true'), 'vite.config.js must omit clientsClaim: true');

  const swRegSrc = fs.readFileSync('src/pwa/registerServiceWorker.js', 'utf8');
  assert.ok(swRegSrc.includes('onNeedRefresh()'), 'registerServiceWorker.js must wire onNeedRefresh');
  assert.ok(swRegSrc.includes('notifyUpdateReady'), 'onNeedRefresh must notify update prompt state');

  assert.ok(!LAZY_MODAL_KEYS.includes('update_ready_prompt'), 'UpdateReadyPrompt must not be lazy-loaded in modalRegistry.js');
  const mainSrc = fs.readFileSync('src/main.js', 'utf8');
  assert.match(mainSrc, /from '\.\/components\/UpdateReadyPrompt\.js'/, 'src/main.js must eagerly import UpdateReadyPrompt.js');
  assert.ok(mainSrc.includes('tryApplyPendingUpdateAtSafeBoundary'), 'src/main.js must wire safe idle-boundary auto-apply');
});

await test('Safe idle-boundary check defers during active routines, timers, modals, dirty forms, or offline and applies on safe routes', async () => {
  resetPwaUpdateStateForTest();
  let applyCalls = 0;
  notifyUpdateReady(async (reloadPage) => {
    if (reloadPage) applyCalls++;
  });

  // Blocked states: active views, timer, routine, modal, dirty form, onboarding, offline
  assert.equal(isSafeUpdateIdleBoundary({ activeView: 'battle', isOnline: true }), false, 'battle cockpit must defer update');
  assert.equal(isSafeUpdateIdleBoundary({ activeView: 'bedtime_story', isOnline: true }), false, 'bedtime story must defer update');
  assert.equal(isSafeUpdateIdleBoundary({ activeView: 'dino_workout', isOnline: true }), false, 'dino workout must defer update');
  assert.equal(isSafeUpdateIdleBoundary({ activeView: 'dance_party', isOnline: true }), false, 'arcade view must defer update');
  assert.equal(isSafeUpdateIdleBoundary({ activeView: 'dashboard', hasActiveTimer: true, isOnline: true }), false, 'active timer must defer update');
  assert.equal(isSafeUpdateIdleBoundary({ activeView: 'dashboard', hasActiveRoutine: true, isOnline: true }), false, 'active routine must defer update');
  assert.equal(isSafeUpdateIdleBoundary({ activeView: 'dashboard', hasOpenModal: true, isOnline: true }), false, 'open modal must defer update');
  assert.equal(isSafeUpdateIdleBoundary({ activeView: 'parent_portal', hasDirtyForm: true, isOnline: true }), false, 'dirty parent form must defer update');
  assert.equal(isSafeUpdateIdleBoundary({ activeView: 'dashboard', isInOnboarding: true, isOnline: true }), false, 'onboarding must defer update');
  assert.equal(isSafeUpdateIdleBoundary({ activeView: 'dashboard', isOnline: false }), false, 'offline must defer update');

  assert.equal(await tryApplyPendingUpdateAtSafeBoundary({ activeView: 'battle', isOnline: true }), false);
  assert.equal(await tryApplyPendingUpdateAtSafeBoundary({ activeView: 'parent_portal', hasDirtyForm: true, isOnline: true }), false);
  assert.equal(applyCalls, 0, 'unsafe boundaries must never invoke updateSW(true)');

  // Even after tapping Later, navigating to a safe idle route applies the waiting update
  dismissPendingUpdate();
  assert.equal(isPwaUpdateDismissed(), true);
  assert.equal(isSafeUpdateIdleBoundary({ activeView: 'dashboard', isOnline: true }), true, 'clean dashboard is a safe idle route');
  assert.equal(isSafeUpdateIdleBoundary({ activeView: 'parent_portal', hasDirtyForm: false, isOnline: true }), true, 'clean parent portal is a safe idle route');
  const applied = await tryApplyPendingUpdateAtSafeBoundary({ activeView: 'dashboard', isOnline: true });
  assert.equal(applied, true, 'safe idle route transition must apply waiting update');
  assert.equal(applyCalls, 1, 'safe idle boundary must invoke updateSW(true) once');

  resetPwaUpdateStateForTest();
});

await test('UpdateReadyPrompt renders bottom-floating toast with 44px buttons, inline error retry, offline safety, and post-dismissal recovery', async () => {
  resetPwaUpdateStateForTest();
  setOnline(true);
  assert.equal(isPwaUpdatePromptVisible(), false);
  assert.equal(renderUpdateReadyPrompt(), '', 'prompt must be hidden before onNeedRefresh');

  let appliedArg = null;
  let shouldReject = false;
  notifyUpdateReady(async (reloadPage) => {
    if (shouldReject) throw new Error('activation failed');
    appliedArg = reloadPage;
  });

  assert.equal(isPwaUpdatePromptVisible(), true, 'prompt must appear after onNeedRefresh');
  assert.equal(appliedArg, null, 'tab must not reload before user taps Update Now');

  // Kid screen positioning (above bottom nav) & 44px buttons with 12-14px labels
  const kidPromptHtml = renderUpdateReadyPrompt({ hasBottomNav: true });
  assert.ok(kidPromptHtml.includes('id="pwa-update-prompt"'), 'prompt must render #pwa-update-prompt');
  assert.ok(kidPromptHtml.includes('bottom-safe-20'), 'kid screen prompt must anchor above bottom nav');
  assert.ok(!kidPromptHtml.includes('top-safe-18'), 'prompt must not overlap top-right sync popover');
  assert.ok(kidPromptHtml.includes('Update ready'), 'prompt must display Update ready heading');
  assert.match(kidPromptHtml, /id="pwa-update-now-btn"[^>]*class="[^"]*min-h-\[44px\][^"]*text-xs sm:text-sm/, 'Update Now must be >=44px with 12-14px text');
  assert.match(kidPromptHtml, /id="pwa-update-later-btn"[^>]*class="[^"]*min-h-\[44px\][^"]*text-xs sm:text-sm/, 'Later must be >=44px with 12-14px text');

  // Parent screen positioning (above bottom safe area)
  const parentPromptHtml = renderUpdateReadyPrompt({ hasBottomNav: false });
  assert.ok(parentPromptHtml.includes('bottom-safe-4'), 'parent screen prompt must anchor above bottom safe area');

  // Error recovery: rejected applyPendingUpdate surfaces inline error & Try again
  shouldReject = true;
  const failedApply = await applyPendingUpdate();
  assert.equal(failedApply, false, 'failed update must return false');
  assert.equal(getPwaUpdateState().isApplying, false, 'busy state must clear on failure');
  assert.equal(isPwaUpdatePromptVisible(), true, 'prompt must stay open on failure');
  const errorPromptHtml = renderUpdateReadyPrompt({ hasBottomNav: true });
  assert.ok(errorPromptHtml.includes('id="pwa-update-error"'), 'prompt must render inline error message');
  assert.ok(errorPromptHtml.includes('Try again'), 'primary button must switch to Try again on error');
  assert.ok(!/service worker|cache|chunk/i.test(errorPromptHtml), 'error copy must avoid technical jargon');

  // Offline guard: applyPendingUpdate must not reload while offline
  shouldReject = false;
  setOnline(false);
  const offlineApply = await applyPendingUpdate();
  assert.equal(offlineApply, false, 'applyPendingUpdate must refuse to reload while offline');
  assert.equal(appliedArg, null, 'offline apply must not invoke updateSW');
  assert.ok(renderUpdateReadyPrompt().includes('offline'), 'offline apply must show plain-language offline notice');
  setOnline(true);

  // Later dismisses toast and reveals persistent recovery chip in Parent Portal header & Settings panel (not kid header)
  dismissPendingUpdate();
  assert.equal(isPwaUpdatePromptVisible(), false, 'Later must dismiss prompt');
  assert.equal(isPwaUpdateDismissed(), true, 'dismissed state must be tracked');
  assert.equal(renderUpdateReadyPrompt(), '', 'dismissed prompt must not render');

  const kidHeaderHtml = renderTopHeader();
  assert.ok(!kidHeaderHtml.includes('id="parent-header-update-ready-chip"'), 'kid header must stay clean without update chip');

  const parentHeaderHtml = renderParentTopHeader();
  assert.ok(parentHeaderHtml.includes('id="parent-header-update-ready-chip"'), 'Parent Portal header must render Update ready recovery chip after dismissal');
  assert.ok(parentHeaderHtml.includes('Update ready'), 'recovery chip must show Update ready label');

  const settingsHtml = renderSecuritySection({ settings: store.getState().parentSettings || {} });
  assert.ok(settingsHtml.includes('id="settings-update-ready-card"'), 'Settings panel must render inline Update ready card after dismissal');
  assert.ok(settingsHtml.includes('id="settings-apply-update-btn"'), 'Settings panel must render Update Now button');

  // Tapping Parent Portal header recovery chip triggers applyPendingUpdate()
  const origGetElementById = document.getElementById;
  const origQuerySelectorAll = document.querySelectorAll;
  const clickHandlers = new Map();
  try {
    document.getElementById = (id) => ({
      id,
      addEventListener: (evt, fn) => {
        if (evt === 'click') clickHandlers.set(id, fn);
      }
    });
    document.querySelectorAll = () => [];
    attachParentTopHeaderListeners();
    assert.equal(typeof clickHandlers.get('parent-header-update-ready-chip'), 'function', 'header recovery chip click listener must be attached');
    await clickHandlers.get('parent-header-update-ready-chip')();
    assert.equal(appliedArg, true, 'tapping Parent Portal header Update ready chip must invoke updateSW(true)');

    // Also verify Settings inline button listener
    resetPwaUpdateStateForTest();
    appliedArg = null;
    notifyUpdateReady(async (reloadPage) => { appliedArg = reloadPage; });
    dismissPendingUpdate();
    clickHandlers.clear();
    bindSettingsTab();
    assert.equal(typeof clickHandlers.get('settings-apply-update-btn'), 'function', 'Settings inline update button listener must be attached');
    await clickHandlers.get('settings-apply-update-btn')();
    assert.equal(appliedArg, true, 'tapping Settings inline Update Now button must invoke updateSW(true)');

    // Also verify toast Update Now listener
    resetPwaUpdateStateForTest();
    appliedArg = null;
    notifyUpdateReady(async (reloadPage) => { appliedArg = reloadPage; });
    clickHandlers.clear();
    attachUpdateReadyPromptListeners();
    await clickHandlers.get('pwa-update-now-btn')();
    assert.equal(appliedArg, true, 'Update Now in toast must invoke updateSW(true)');
  } finally {
    document.getElementById = origGetElementById;
    document.querySelectorAll = origQuerySelectorAll;
    setOnline(true);
    resetPwaUpdateStateForTest();
  }
});

console.log(`\nTEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
process.exit(failed ? 1 : 0);
