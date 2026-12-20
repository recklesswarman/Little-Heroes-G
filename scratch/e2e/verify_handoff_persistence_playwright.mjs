/**
 * scratch/e2e/verify_handoff_persistence_playwright.mjs
 *
 * End-to-end Playwright verification for post-setup family handoff persistence.
 * Runs against a live Vite dev server with real `src/main.js`, `src/state/store.js`,
 * `src/services/firebaseAuthService.js`, `src/services/firestoreSyncService.js`,
 * and `src/components/LandingAuthModal.js`.
 *
 * Verifies:
 *  1. Completing the Create Household wizard and clicking `#btn-launch-family`
 *     displays `#handoff-sync-code` and hides the child dashboard.
 *  2. Triggering `onAuthStateChanged` / `firebaseAuth.handleAuthUser` (anonymous
 *     session and parent session) after `#btn-launch-family` does NOT dismiss the
 *     handoff screen.
 *  3. Reloading the page (`page.reload()`) while `pendingHouseholdHandoff === true`
 *     restores the handoff screen with the saved sync code and hero chip.
 *  4. Clicking `#handoff-to-child-btn`, `#handoff-to-parent-btn`, and
 *     `#handoff-skip-btn` clears `pendingHouseholdHandoff` to `false` and routes
 *     to `dashboard` or `parent_portal`.
 *
 * Usage:
 *   node scratch/e2e/verify_handoff_persistence_playwright.mjs
 *   SAVE_SCREENSHOTS=1 node scratch/e2e/verify_handoff_persistence_playwright.mjs
 */
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';

const SAVE_SCREENSHOTS = process.env.SAVE_SCREENSHOTS === '1';
const CHROME_PATH = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const STORAGE_KEY = 'little_heroes_adventure_master_v10';

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function waitForServer(url, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for Vite server at ${url}`);
}

async function startDevServer() {
  if (process.env.TEST_URL) {
    return { url: process.env.TEST_URL, stop: () => {} };
  }
  const port = await getFreePort();
  const url = `http://127.0.0.1:${port}`;
  const child = spawn(
    'npx',
    ['--no-install', 'vite', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { stdio: 'ignore', env: { ...process.env, GITHUB_ACTIONS: '' } }
  );
  await waitForServer(url);
  return {
    url,
    stop: () => {
      try {
        child.kill('SIGKILL');
      } catch {
        // Already exited
      }
    }
  };
}

let server = null;
let browser = null;

try {
  server = await startDevServer();
  browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });

  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }
  });
  const page = await context.newPage();

  console.log('\n🎭 === Playwright E2E: Family Handoff Persistence === 🎭\n');

  // 1. Open fresh app & start Create Household flow via Choice screen
  await page.goto(server.url, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#landing-auth-modal-root', { timeout: 20000 });

  await page.evaluate(async () => {
    const { firebaseAuth } = await import('/src/services/firebaseAuthService.js');
    const { persistentLink } = await import('/src/services/persistentLinkService.js');
    // Test browsers wire Firestore to unreachable 127.0.0.1:1; stub cloud write so
    // initNewHousehold does not hang awaiting the offline emulator.
    persistentLink.syncPersistentLinkToCloud = async () => {};
    firebaseAuth.simulateLocalParentAuth('Alex Parent');
  });

  await page.waitForSelector('#choice-create-new-btn', { timeout: 10000 });
  await page.click('#choice-create-new-btn');

  // Step 1: Family name & child name
  await page.waitForSelector('#new-household-form', { timeout: 10000 });
  await page.fill('#input-family-name', 'The Starlight Family');
  await page.fill('#input-child-name', 'Leo');
  await page.locator('#new-household-form button[type="submit"]').click();

  // Step 2: Personalization -> Next
  await page.waitForSelector('#btn-create-step2-next', { timeout: 10000 });
  await page.click('#btn-create-step2-next');

  // Step 3: Launch Family HQ
  await page.waitForSelector('#btn-launch-family', { timeout: 10000 });
  await page.click('#btn-launch-family');

  // 2. Verify handoff screen appears and survives auth callbacks
  await page.waitForSelector('#handoff-sync-code', { timeout: 15000 });
  const initialSyncCode = (await page.locator('#handoff-sync-code').textContent() || '').trim();
  assert.match(initialSyncCode, /^HERO-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/, `Expected valid sync code, got "${initialSyncCode}"`);
  console.log(`  ✅ PASS: Handoff screen displayed after #btn-launch-family (${initialSyncCode})`);

  // Explicitly fire live handleAuthUser (anonymous + parent) to simulate onAuthStateChanged race
  await page.evaluate(async () => {
    const { firebaseAuth } = await import('/src/services/firebaseAuthService.js');
    await firebaseAuth.handleAuthUser({ uid: 'anon_race_1', isAnonymous: true });
    await firebaseAuth.handleAuthUser({
      uid: 'parent_race_1',
      email: 'alex@example.com',
      displayName: 'Alex Parent',
      isAnonymous: false
    });
  });

  // Allow any async auth/render microtasks to settle
  await page.waitForTimeout(500);

  const visibleAfterAuth = await page.locator('#handoff-sync-code').isVisible();
  assert.equal(visibleAfterAuth, true, '#handoff-sync-code must remain visible after handleAuthUser');
  const dashboardHiddenAfterAuth = (await page.locator('[data-nav-id="dashboard"]').count()) === 0;
  assert.equal(dashboardHiddenAfterAuth, true, 'Child dashboard must remain hidden during handoff');
  console.log('  ✅ PASS: Handoff screen survived anonymous & parent handleAuthUser callbacks');

  if (SAVE_SCREENSHOTS) {
    await page.screenshot({ path: '/tmp/handoff_after_launch.png', fullPage: true });
  }

  // 3. Reload the browser and verify handoff screen persists with sync code & hero chips
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#handoff-sync-code', { timeout: 15000 });

  const reloadedSyncCode = (await page.locator('#handoff-sync-code').textContent() || '').trim();
  assert.equal(reloadedSyncCode, initialSyncCode, 'Reloaded handoff screen must preserve the exact sync code');
  const modalText = await page.locator('#landing-auth-modal-root').textContent();
  assert.ok(modalText && modalText.includes('Leo'), 'Reloaded handoff screen must display created hero chip Leo');

  const storedBeforeFinish = await page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  }, STORAGE_KEY);
  assert.equal(storedBeforeFinish?.pendingHouseholdHandoff, true, 'localStorage must persist pendingHouseholdHandoff=true');
  console.log('  ✅ PASS: Handoff screen survived page reload with saved sync code and hero chip');

  if (SAVE_SCREENSHOTS) {
    await page.screenshot({ path: '/tmp/handoff_after_reload.png', fullPage: true });
  }

  // 4. Complete handoff via #handoff-to-child-btn -> routes to dashboard & clears flag
  await page.click('#handoff-to-child-btn');
  await page.waitForSelector('#handoff-sync-code', { state: 'detached', timeout: 10000 });
  const afterChildState = await page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  }, STORAGE_KEY);
  assert.equal(afterChildState?.pendingHouseholdHandoff, false, '#handoff-to-child-btn must clear pendingHouseholdHandoff');
  assert.equal(afterChildState?.activeView, 'dashboard', '#handoff-to-child-btn must route to dashboard');
  console.log('  ✅ PASS: #handoff-to-child-btn cleared pendingHouseholdHandoff and routed to dashboard');

  if (SAVE_SCREENSHOTS) {
    await page.screenshot({ path: '/tmp/handoff_after_complete.png', fullPage: true });
  }

  // 5. Verify #handoff-to-parent-btn routes to parent_portal and clears flag
  await page.evaluate(async () => {
    const { store } = await import('/src/state/store.js');
    store.state.pendingHouseholdHandoff = true;
    store.state.householdSetupStep = 'handoff';
    store.saveState();
  });
  await page.waitForSelector('#handoff-to-parent-btn', { timeout: 10000 });
  await page.click('#handoff-to-parent-btn');
  await page.waitForSelector('#handoff-sync-code', { state: 'detached', timeout: 10000 });
  const afterParentState = await page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  }, STORAGE_KEY);
  assert.equal(afterParentState?.pendingHouseholdHandoff, false, '#handoff-to-parent-btn must clear pendingHouseholdHandoff');
  assert.equal(afterParentState?.activeView, 'parent_portal', '#handoff-to-parent-btn must route to parent_portal');
  console.log('  ✅ PASS: #handoff-to-parent-btn cleared pendingHouseholdHandoff and routed to parent_portal');

  // 6. Verify #handoff-skip-btn routes to dashboard and clears flag
  await page.evaluate(async () => {
    const { store } = await import('/src/state/store.js');
    store.state.pendingHouseholdHandoff = true;
    store.state.householdSetupStep = 'handoff';
    store.saveState();
  });
  await page.waitForSelector('#handoff-skip-btn', { timeout: 10000 });
  await page.click('#handoff-skip-btn');
  await page.waitForSelector('#handoff-sync-code', { state: 'detached', timeout: 10000 });
  const afterSkipState = await page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  }, STORAGE_KEY);
  assert.equal(afterSkipState?.pendingHouseholdHandoff, false, '#handoff-skip-btn must clear pendingHouseholdHandoff');
  assert.equal(afterSkipState?.activeView, 'dashboard', '#handoff-skip-btn must route to dashboard');
  console.log('  ✅ PASS: #handoff-skip-btn cleared pendingHouseholdHandoff and routed to dashboard');

  console.log('\n🎉 ALL PLAYWRIGHT HANDOFF PERSISTENCE E2E CHECKS PASSED!\n');
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) server.stop();
}

process.exit(0);
